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

import { tokenHash, tokenKind } from "../../auth/tokens.ts";
import { commit, type Database } from "../../db/database.ts";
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

/** Takes a client's revocation, and revokes the token when it is the client's. */
export async function revoke(deps: RevokeDeps, params: Params): Promise<OAuthAnswer> {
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
    await deps.database.write({ channel: "rest" }, async (tx) => {
      await tx.query("SELECT kind FROM access.revoke_oauth_token($1, $2, $3)", [tokenHash(token), clientId, deps.now()]);
      return commit(undefined);
    });
  }
  return EMPTY;
}
