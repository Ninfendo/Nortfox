// SPDX-License-Identifier: AGPL-3.0-only

// The bearer path of the server's resolver on the compatible API, /3
// (issue #14, Tokens; plan 2.15). /3 takes Authorization: Bearer alone, and
// never reads the session cookie (auth/resolver.ts). Only a compatible
// access token names an actor there: an API token of /v1, an MCP client's
// token and a session's token name none, and get the 401 of a token that
// names nothing (plan D57).
//
// The token is a JWT, but the server reads nothing of what it says and
// checks no signature: it looks the whole token up by its hash, on every
// request, in one lookup transaction before the request's own
// (Database.lookup), as auth/mcp-token.ts does for an MCP client's token:
//
// 1. access.compatible_access_token_by_token gives the token, if it is not
//    revoked, before its end at the server's clock, of a client that is not
//    deleted and of a consent that is not revoked, or that a live one has
//    replaced; with the consent's person and the identity's status and
//    language, the consent, its company and membership, the client, and the
//    token's scopes. A token whose identity is not active names no actor.
// 2. The lookup acts as the consent's person, an integration through the
//    client (decision 2), and the token names an actor only while the one
//    membership function gives the consent's membership as the person's
//    active one in the consent's company. So a deactivated member's token
//    works again once the member is active again, while it lasts.
// 3. The lookup enters the company, and the token's permissions are its
//    person's there now, read on every request.
//
// A value that has not the token's form asks the database nothing. A token
// of a service account comes with part 5 of slice 2e.

import type { Principal } from "../api/context.ts";
import { commit, type Database } from "../db/database.ts";
import { isAccessTokenForm } from "../modules/compatible-api/login/jwt.ts";
import { boundPrincipal, knownScopes, lookedUpLanguage } from "./api-token.ts";
import { tokenHash } from "./tokens.ts";

/** A live compatible access token as access.compatible_access_token_by_token gives it. */
interface AccessTokenRow {
  readonly token_id: string;
  readonly identity_id: string;
  readonly status: string;
  readonly consent_id: string;
  readonly consent_company_id: string;
  readonly membership_id: string;
  readonly compatible_client_id: string;
  readonly client_id: string;
  readonly client_name: string;
  readonly scopes: readonly string[];
  readonly language: string;
}

/**
 * The principal of a compatible access token at `at`, or undefined when
 * `token` names no actor: a value that has not its form, an unknown, an
 * ended or a revoked token, one of a revoked consent or a deleted client, a
 * token whose identity is not active, or one whose consent's membership is
 * not its person's active one in its company.
 */
export async function compatibleTokenPrincipal(database: Database, token: string, at: Date): Promise<Principal | undefined> {
  if (!isAccessTokenForm(token)) {
    return undefined;
  }
  const hash = tokenHash(token);
  return database.lookup("compatible", async (tx) => {
    const found = await tx.query<AccessTokenRow>(
      `SELECT token_id, identity_id, status, consent_id, consent_company_id, membership_id, compatible_client_id, client_id, client_name, scopes, language
       FROM access.compatible_access_token_by_token($1, $2)`,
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
        via: { kind: "compatible-client", id: row.compatible_client_id },
        credential: {
          kind: "compatible-token",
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
