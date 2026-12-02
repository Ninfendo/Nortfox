// SPDX-License-Identifier: AGPL-3.0-only

// POST /v1/oauth/revoke (RFC 7009; issue 12, OAuth for MCP clients 7): an
// MCP client revokes one of its tokens. The form names the token, the
// client with client_id, and may give a token_type_hint, which the endpoint
// does not need: it finds either kind by its prefix. An access token
// revokes that token. A refresh token revokes its whole grant family: every
// refresh and access token that came from the same code. Each is refused
// from the next request on.
//
// The answer is 200 with no body for any token: one that is unknown, of
// another kind, revoked before, or issued to another client, which stays as
// it is. So the answer tells nothing about a token. A request without a
// token or a client_id, or with a parameter sent twice, is invalid_request.
//
// A revocation that revokes a live token writes an entry in the
// behandlingshistorik of the consent's company (plan 2.12, 2.10): heading
// mcp-token-revoked, about the consent's person, with the consent, the
// client and the kind of token. The endpoint first reads the token's consent
// (access.oauth_token_consent), so the revocation and its entry run in one
// transaction as the consent's person, an integration through the client,
// by REST. The entry is written only while the one membership function
// gives the consent's membership as the person's active one in its company,
// entered from it, as issue 12 (Behandlingshistorik 4) says. A deactivated
// member's revocation still revokes: the token stays refused once the member
// is active again. Whatever the membership's state, the same transaction
// writes the revocation in the person's own Kontoaktivitet, mcp-token-revoked
// (issue 12, The login identity 11): the company, the consent, the client the
// typed way (applicationDetails), the kind of token, and the client's
// address when the server knows it.

import type { RequestFacts } from "../../api/operation.ts";
import { tokenHash, tokenKind } from "../../auth/tokens.ts";
import { commit, type Database } from "../../db/database.ts";
import { addEntry, applicationDetails } from "../audit/entries.ts";
import { addAccountEvent } from "../auth/account-events.ts";
import { resolveActive } from "../memberships/resolve.ts";
import { EMPTY, isClientId, oauthError, type OAuthAnswer, type Params } from "./protocol.ts";

/** What the revocation endpoint needs: the database and the server's clock. */
export interface RevokeDeps {
  readonly database: Database;
  readonly now: () => Date;
}

/** The parameters of the revocation endpoint, each of which may come once. */
const PARAMETERS = ["token", "token_type_hint", "client_id"] as const;

/** The kinds of token that a client may revoke here. */
const REVOCABLE: ReadonlySet<string> = new Set(["mcpAccess", "mcpRefresh"]);

/** The consent of a token of the client, as access.oauth_token_consent gives it. */
interface TokenConsent {
  readonly identity_id: string;
  readonly oauth_client_id: string;
}

/** What access.revoke_oauth_token gives: the kind, how many live tokens it revoked, and the consent's facts for the entry. */
interface Revoked {
  readonly kind: "access" | "refresh";
  readonly revoked: number;
  readonly consent_id: string;
  readonly consent_company_id: string;
  readonly membership_id: string;
  readonly client_name: string;
}

/**
 * Revokes the token of `hash` for the client of `clientId`, and writes its
 * entry: in one transaction as the consent's person, an integration through
 * the client. A token that names no consent of the client changes nothing.
 */
async function revokeWithEntry(database: Database, hash: Buffer, clientId: string, at: Date, request: RequestFacts): Promise<void> {
  const holder = await database.read({ channel: "rest" }, async (tx) => {
    const found = await tx.query<TokenConsent>("SELECT identity_id, oauth_client_id FROM access.oauth_token_consent($1, $2)", [hash, clientId]);
    return commit(found.rows[0]);
  });
  if (holder === undefined) {
    return;
  }
  const actor = { actorId: holder.identity_id, actorKind: "integration", via: { kind: "mcp-client", id: holder.oauth_client_id }, channel: "rest" } as const;
  await database.person("write", actor, async (tx) => {
    const found = await tx.query<Revoked>(
      "SELECT kind, revoked, consent_id, consent_company_id, membership_id, client_name FROM access.revoke_oauth_token($1, $2, $3)",
      [hash, clientId, at],
    );
    const [revoked] = found.rows;
    if (revoked === undefined || revoked.revoked === 0) {
      return commit(undefined);
    }
    const client = applicationDetails({ kind: "mcp-client", clientId, clientName: revoked.client_name });
    await addAccountEvent(tx, holder.identity_id, {
      kind: "mcp-token-revoked",
      details: {
        companyId: revoked.consent_company_id,
        consentId: revoked.consent_id,
        ...client,
        token: revoked.kind,
        ...(request.ipAddress === undefined ? {} : { ipAddress: request.ipAddress }),
      },
    });
    // The function reads the person from the transaction's actor: it gives only the consent's person's membership.
    const membership = await resolveActive(tx, revoked.consent_company_id);
    if (membership?.membershipId !== revoked.membership_id) {
      return commit(undefined);
    }
    await tx.enter(membership);
    await addEntry(tx, {
      program: "users",
      heading: "mcp-token-revoked",
      subjectId: holder.identity_id,
      details: { consentId: revoked.consent_id, clientId, clientName: revoked.client_name, token: revoked.kind },
      at,
    });
    return commit(undefined);
  });
}

/** Takes a client's revocation, and revokes the token when it is the client's. `request` gives the client's address, when the server knows it. */
export async function revoke(deps: RevokeDeps, params: Params, request: RequestFacts): Promise<OAuthAnswer> {
  const repeated = params.repeated(PARAMETERS);
  if (repeated !== undefined) {
    return oauthError("invalid_request", `${repeated} is given more than once.`);
  }
  const token = params.get("token");
  if (token === undefined) {
    return oauthError("invalid_request", "token is required.");
  }
  const clientId = params.get("client_id");
  if (clientId === undefined) {
    return oauthError("invalid_request", "client_id is required: NortFox's MCP clients are public, and name themselves with it.");
  }
  if (REVOCABLE.has(tokenKind(token) ?? "") && isClientId(clientId)) {
    await revokeWithEntry(deps.database, tokenHash(token), clientId, deps.now(), request);
  }
  return EMPTY;
}
