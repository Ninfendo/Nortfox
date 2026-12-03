// SPDX-License-Identifier: AGPL-3.0-only

// The bearer path of the server's resolver on /mcp: an MCP client's access
// token (issue 12, OAuth for MCP clients; docs/decisions/0008-authentication.md).
// /mcp takes a bearer token only, and only in NortFox's form for an MCP
// access token, nfo_: any other value, an API token's or a session's too,
// names no actor there (open point 7). It is looked up on every request, by
// its hash, in one lookup transaction before the request's own
// (Database.lookup):
//
// 1. access.oauth_access_token_by_token gives the token, if it is not
//    revoked, before its end at the server's clock, and of a consent that is
//    not revoked, with the consent's person and the identity's status and
//    language, the consent, its company and membership, the client, and the
//    token's scopes. A token whose identity is not active names no actor.
// 2. As for an API token (auth/api-token.ts): the lookup acts as the
//    consent's person, an integration through the MCP client (decision 2),
//    and the token names an actor only while the one membership function
//    gives the consent's membership as the person's active one in the
//    consent's company. So a deactivated member's token works again once the
//    member is active again, while it lasts; a removal, a leave and a
//    disconnect revoke the membership's consents
//    (modules/memberships/members.ts), and a new invitation makes another
//    membership.
// 3. The lookup enters the company, and the token's permissions are its
//    person's there now, read on every request.
//
// The principal is the person, the kind integration, the MCP client as the
// via, by its row's id, which the behandlingshistorik records; the token's
// id, the client's id and name, the consent and the token's scopes; and the
// company with those permissions. An MCP token works on /mcp only: /v1
// never reads it.

import type { Principal } from "../api/context.ts";
import { commit, type Database } from "../db/database.ts";
import { boundPrincipal, knownScopes, lookedUpLanguage } from "./api-token.ts";
import { tokenHash, tokenKind } from "./tokens.ts";

/** A live MCP access token as access.oauth_access_token_by_token gives it. */
interface AccessTokenRow {
  readonly token_id: string;
  readonly identity_id: string;
  readonly status: string;
  readonly consent_id: string;
  readonly consent_company_id: string;
  readonly membership_id: string;
  readonly oauth_client_id: string;
  readonly client_id: string;
  readonly client_name: string;
  readonly scopes: readonly string[];
  readonly language: string;
}

/**
 * The principal of an MCP access token at `at`, or undefined when `token`
 * names no actor: a value that is not an MCP access token's, an unknown, an
 * ended or a revoked token, one of a revoked consent, a token whose identity
 * is not active, or one whose consent's membership is not its person's
 * active one in its company.
 */
export async function mcpTokenPrincipal(database: Database, token: string, at: Date): Promise<Principal | undefined> {
  if (tokenKind(token) !== "mcpAccess") {
    return undefined;
  }
  const hash = tokenHash(token);
  return database.lookup("mcp", async (tx) => {
    const found = await tx.query<AccessTokenRow>(
      `SELECT token_id, identity_id, status, consent_id, consent_company_id, membership_id, oauth_client_id, client_id, client_name, scopes, language
       FROM access.oauth_access_token_by_token($1, $2)`,
      [hash, at],
    );
    const [row] = found.rows;
    if (row?.status !== "active") {
      return commit(undefined);
    }
    const principal = await boundPrincipal(
      tx,
      {
        personId: row.identity_id,
        language: lookedUpLanguage(row.language),
        companyId: row.consent_company_id,
        membershipId: row.membership_id,
        via: { kind: "mcp-client", id: row.oauth_client_id },
        credential: {
          kind: "mcp-token",
          tokenId: row.token_id,
          clientId: row.client_id,
          clientName: row.client_name,
          consentId: row.consent_id,
          scopes: knownScopes(row.scopes),
        },
      },
      at,
    );
    return commit(principal);
  });
}
