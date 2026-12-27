// SPDX-License-Identifier: AGPL-3.0-only

// POST /oauth-v1/revoke: where a program written for the established system
// gives a refresh token back (slice 2e, Tokens; plan 2.16, D37). The program
// proves its client as at the token step (client.ts), and sends `token`, the
// refresh token, with `token_type_hint`, which says refresh_token and is not
// needed: the token is looked for among the client's refresh tokens alone.
//
// A live refresh token of the client's that was not used yet is refused from
// then on. The access tokens that it gave work to the end of their hour, as
// the established ones do; a revoke of the consent stops them at once. Any
// other token stays as it is: one that names nothing, another client's, an
// access token, and one that was used, whose short time to be taken again
// runs out by itself (D23). The answer is the same for all of them, so it
// tells nothing of a token.
//
// It takes one database function, which sets one column. It has no actor and
// writes no entry: the behandlingshistorik keeps who let a program in and
// who ended that, which is the consent.

import { tokenHash } from "../../../auth/tokens.ts";
import { commit } from "../../../db/database.ts";
import { revokedAnswer } from "./answers.ts";
import { answerClient } from "./client.ts";
import type { TokenStepDeps } from "./token.ts";

/** The path of the revoke endpoint, as the established system has it. */
export const REVOKE_PATH = "/oauth-v1/revoke";

/** Takes a program's request to revoke its refresh token, and answers it. */
export function revokeRefreshToken(deps: Pick<TokenStepDeps, "database" | "now">, request: Request): Promise<Response> {
  return answerClient(deps.database, request, async (tx, client, form) => {
    const token = form.get("token");
    if (token !== undefined) {
      await tx.query("SELECT access.revoke_compatible_refresh_token($1, $2, $3)", [tokenHash(token), client.id, deps.now()]);
    }
    return commit(revokedAnswer());
  });
}
