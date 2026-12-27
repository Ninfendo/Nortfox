// SPDX-License-Identifier: AGPL-3.0-only

// Mounts the compatible API on the app (plan 2.3): one catch-all for /3 and
// every path under it, with the same dependencies as /v1, so the same
// runner, keys in flight, turns and reporter serve both. The catch-all
// routes each request itself, by its path as it came (request.ts): Hono's
// router would match a path that it decoded, and answer a HEAD or a method
// it has no route for in its own way. The route guard pins the catch-all
// (api/route-guard.ts). createApp refuses a table with a row whose path is
// not an established path, that comes twice, or whose operation is not in
// the registry, names no scope, or has a path id with no answer for an id
// that names nothing; and one to a list that names no paging variant, or
// whose handler takes no offset.
//
// Beside it, the login's three endpoints. The authorization step, GET
// /oauth-v1/auth (login/authorize.ts; plan 2.13), is a page of the browser's
// way, so it has no CORS headers. Each of its answers, the limit's too,
// carries Cache-Control: no-store, and each request counts in the limit of
// its address for work before sign-in (api/rate-limit.ts; D35). A POST there
// gets a bare 403, whatever it holds. Hono answers a HEAD as the GET, with
// no body, and any other method gets the app's 404. The token step, POST
// /oauth-v1/token (login/token.ts; plan 2.14), and the revoke endpoint, POST
// /oauth-v1/revoke (login/revoke.ts; plan 2.16), are called by programs
// alone, so they have no CORS headers either. They count in no limit, since a
// program that serves many companies asks for all of them from one address
// (D35), and each reads its own body, up to 1 MiB, before it asks for the
// client.

import type { Hono } from "hono";
import type { Handler } from "../../api/operation.ts";
import { noStore } from "../../api/oidc-callbacks.ts";
import { limitRequests } from "../../api/rate-limit.ts";
import { compatibleListProblems, compatibleTableProblems } from "../../api/route-guard.ts";
import type { V1Deps, V1Env } from "../../api/v1.ts";
import { CATALOGUE } from "./errors/catalogue.ts";
import { AUTHORIZATION_PATH, authorizeCompatible, bareForbidden } from "./login/authorize.ts";
import type { SigningKey } from "./login/jwt.ts";
import { REVOKE_PATH, revokeRefreshToken } from "./login/revoke.ts";
import { TOKEN_PATH, giveTokens } from "./login/token.ts";
import { serveCompatible, type Segment, type ServedRoute } from "./request.ts";
import type { CompatibleRoute } from "./route.ts";

/** A path id in a route's path: {name}. */
const PATH_ID = /^\{([A-Za-z]+)\}$/;

/** The segments of a route's path. */
function segmentsOf(path: string): Segment[] {
  return path.split("/").map((text) => {
    const id = PATH_ID.exec(text)?.[1];
    return id === undefined ? { id: false, text } : { id: true, name: id };
  });
}

/** A path's place among the paths: a 0 for each name and a 1 for each path id, so a path with a name where another has an id is tried first. */
function orderOf(segments: readonly Segment[]): string {
  return segments.map((segment) => (segment.id ? "1" : "0")).join("");
}

/** What the compatible API needs: what /v1 does, and the key that signs its login's access tokens. */
export interface CompatibleDeps extends V1Deps {
  readonly signingKey: () => SigningKey;
}

/** Mounts `routes` under /3, each with the handler of its operation, and the login's endpoints. Throws on a table with a problem. */
export function mountCompatible(app: Hono<V1Env>, routes: readonly CompatibleRoute[], handlers: readonly Handler[], deps: CompatibleDeps): void {
  const problems = [
    ...compatibleTableProblems(
      routes,
      handlers.map((handler) => handler.operation),
    ),
    ...compatibleListProblems(routes, handlers),
  ];
  if (problems.length > 0) {
    throw new Error(`The compatible routes have problems:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
  }
  const table: ServedRoute[] = handlers
    .flatMap((handler) =>
      routes
        .filter((route) => route.operation === handler.operation)
        .map((route) => ({ route, handler, segments: segmentsOf(route.path), unknownId: route.unknownId ?? CATALOGUE.systemException })),
    )
    .sort((a, b) => orderOf(a.segments).localeCompare(orderOf(b.segments)));
  const serve = serveCompatible(table, deps);
  app.all("/3", serve);
  app.all("/3/*", serve);
  const limit = limitRequests<V1Env>(deps.limit);
  const login = { database: deps.database, now: deps.now, publicOrigin: deps.services.publicOrigin, signingKey: deps.signingKey };
  app.get(AUTHORIZATION_PATH, noStore, limit, (c) => authorizeCompatible(login, new URL(c.req.url)));
  app.post(AUTHORIZATION_PATH, noStore, limit, bareForbidden);
  app.post(TOKEN_PATH, noStore, (c) => giveTokens(login, c.req.raw));
  app.post(REVOKE_PATH, noStore, (c) => revokeRefreshToken(login, c.req.raw));
}
