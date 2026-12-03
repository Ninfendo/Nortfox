// SPDX-License-Identifier: AGPL-3.0-only

// The server mounts /v1 from the registry, and beside it only the routes
// that this file pins: the OAuth endpoints of the MCP login
// (docs/decisions/0003-contract-first-rest-and-mcp.md; plan 2.12), and the
// form POSTs of an OIDC provider's answer (plan 2.17). The guard
// reads the finished app's routes and names each one that could serve a /v1
// path but is neither a registry entry's method and path, nor the 405 answer
// at a registry path, nor a pinned route. It runs where the app is served:
// startServer runs it before it listens, and the test app builders run it,
// so a route added after createApp, anywhere, stops the server.

import type { Operation } from "@nortfox/contract";

/** A route as Hono lists it. */
export interface Route {
  readonly method: string;
  readonly path: string;
}

/** An app as it is served: its routes, and the registry it serves under /v1. */
export interface RoutedApp {
  readonly hono: { readonly routes: readonly Route[] };
  readonly registry: readonly Operation[];
}

/**
 * Whether a route could serve a path under /v1: its first segment is v1, or
 * a parameter or a wildcard that could match v1.
 */
function servesV1(path: string): boolean {
  const first = path.replace(/^\//, "").replace(/\/.*$/s, "");
  return first === "v1" || first.startsWith(":") || first.includes("*");
}

/** The routes of one OAuth endpoint: its method, its CORS preflight, and its 405 answer to any other method (api/oauth.ts). */
function endpoint(method: string, path: string): Route[] {
  return [
    { method, path },
    { method: "OPTIONS", path },
    { method: "ALL", path },
  ];
}

/**
 * The routes under /v1 that are not the registry's: the OAuth endpoints of
 * the MCP login (plan 2.12; modules/oauth), and the form POSTs of an OIDC
 * provider that answers by form, as Apple does (plan 2.17;
 * oidc-callbacks.ts). They speak OAuth's own forms, so no operation can
 * describe them. Each is pinned here, by its exact method and path, so a new
 * one is a change of this list. The sign-in's form POST shares
 * completeOidcLogin's path, whose 405 answer is the registry's; the link's
 * has a path, and a 405 answer, of its own, and no preflight: a provider's
 * page posts it as a form, which needs none.
 */
export const PINNED_V1_ROUTES: readonly Route[] = [
  ...endpoint("GET", "/v1/oauth/authorize"),
  ...endpoint("POST", "/v1/oauth/token"),
  ...endpoint("POST", "/v1/oauth/register"),
  ...endpoint("POST", "/v1/oauth/revoke"),
  { method: "POST", path: "/v1/auth/oidc/:provider/callback" },
  { method: "POST", path: "/v1/me/oidc/apple/callback" },
  { method: "ALL", path: "/v1/me/oidc/apple/callback" },
];

/**
 * Each route that could serve a /v1 path, that the registry does not
 * declare, and that is not pinned. A route's path holds a path parameter as
 * :name, as Hono routes the registry's {name}.
 */
export function v1RouteProblems(routes: readonly Route[], operations: readonly Operation[]): string[] {
  const declared = new Set(operations.map((operation) => `${operation.method.toUpperCase()} ${operation.getRoutingPath()}`));
  const paths = new Set(operations.map((operation) => operation.getRoutingPath()));
  const pinned = new Set(PINNED_V1_ROUTES.map((route) => `${route.method} ${route.path}`));
  return routes
    .filter((route) => servesV1(route.path))
    .filter((route) => !declared.has(`${route.method} ${route.path}`) && !(route.method === "ALL" && paths.has(route.path)))
    .filter((route) => !pinned.has(`${route.method} ${route.path}`))
    .map((route) => `${route.method} ${route.path} is a route under /v1 that no operation of the registry declares.`);
}

/** Throws when the app serves a route under /v1 that is not in its registry. */
export function assertV1Routes(app: RoutedApp): void {
  const problems = v1RouteProblems(app.hono.routes, app.registry);
  if (problems.length > 0) {
    throw new Error(`The app serves routes under /v1 that are not in the registry:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
  }
}
