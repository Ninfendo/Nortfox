// SPDX-License-Identifier: AGPL-3.0-only

// The bearer path of the server's resolver on the compatible API, /3
// (issue #14, Tokens; plan 2.15). /3 takes Authorization: Bearer alone, and
// never reads the session cookie (auth/resolver.ts). Only a compatible
// access token names an actor there: an API token of /v1, an MCP client's
// token and a session's token name none, and get the 401 of a token that
// names nothing (plan D57).
//
// The compatible login, which issues these tokens, comes with part 4b of
// slice 2e. Until then no compatible access token is live, so every bearer
// token names no actor here, and the database is not asked. Part 4b looks
// the token up by its hash, in one lookup transaction, as auth/mcp-token.ts
// does for an MCP client's token.

import type { Principal } from "../api/context.ts";

/** The principal of a compatible access token: none yet, since no compatible token is live before the slice's login. */
export function compatibleTokenPrincipal(): Promise<Principal | undefined> {
  return Promise.resolve(undefined);
}
