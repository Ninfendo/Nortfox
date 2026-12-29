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
//
// The compatible API (slice 2e) serves /3 through one catch-all and
// /oauth-v1 through the endpoints that this file pins, and the guard names
// any other route there. Its route table is checked where createApp mounts
// it: each row calls a registry operation that names a scope, and a row to a
// list names its paging variant and calls a handler that takes an offset.

import type { Operation } from "@nortfox/contract";
import type { CompatibleRoute } from "../modules/compatible-api/route.ts";
import type { Handler } from "./operation.ts";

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

/**
 * The routes of the compatible API (slice 2e; plan 2.3): one catch-all for
 * /3, which routes each established path to its row of the route table
 * (modules/compatible-api/request.ts), and the endpoints of /oauth-v1, the
 * slice's login: the authorization step, a GET, whose path also answers a
 * POST with a bare 403, and the token step and the revoke endpoint, each a
 * POST (modules/compatible-api/login). Each is pinned here, by its exact
 * method and path, so a new one is a change of this list.
 */
export const PINNED_COMPATIBLE_ROUTES: readonly Route[] = [
  { method: "ALL", path: "/3" },
  { method: "ALL", path: "/3/*" },
  { method: "GET", path: "/oauth-v1/auth" },
  { method: "POST", path: "/oauth-v1/auth" },
  { method: "POST", path: "/oauth-v1/token" },
  { method: "POST", path: "/oauth-v1/revoke" },
];

/** The first segment of a route's path. */
function firstSegment(path: string): string {
  return path.replace(/^\//, "").replace(/\/.*$/s, "");
}

/**
 * Each route whose first segment is 3 or oauth-v1 and that is not pinned. A
 * route whose first segment is a parameter or a wildcard could serve a /v1
 * path too, so v1RouteProblems names it.
 */
export function compatibleRouteProblems(routes: readonly Route[]): string[] {
  const pinned = new Set(PINNED_COMPATIBLE_ROUTES.map((route) => `${route.method} ${route.path}`));
  return routes
    .filter((route) => !pinned.has(`${route.method} ${route.path}`))
    .flatMap((route) => {
      switch (firstSegment(route.path)) {
        case "3":
          return [`${route.method} ${route.path} is a route under /3 that is not the compatible API's catch-all.`];
        case "oauth-v1":
          return [`${route.method} ${route.path} is a route under /oauth-v1 that the compatible API does not pin.`];
        default:
          return [];
      }
    });
}

/** An established path: /3, then segments that are each a name in lower case or digits, or a path id, {name}. */
const COMPATIBLE_PATH = /^\/3(\/([a-z0-9]+|\{[A-Za-z]+\}))+$/;

/**
 * What is wrong with a table of compatible routes, for `operations`, the
 * registry the app serves: a row whose path is not an established path, a
 * method and path that come twice, an operation that is not in the
 * registry, one that names no scope, which no token may call, a path id with
 * no answer for an id that names nothing, and a key field of the body whose
 * path id the path does not have. createApp refuses such a table
 * (modules/compatible-api/mount.ts).
 */
export function compatibleTableProblems(table: readonly CompatibleRoute[], operations: readonly Operation[]): string[] {
  const seen = new Set<string>();
  return table.flatMap((row) => {
    const name = `${row.method} ${row.path}`;
    const problems: string[] = [];
    if (!COMPATIBLE_PATH.test(row.path)) {
      problems.push(`The compatible route ${name} is not a path under /3/ with a name or a {name} in each segment.`);
    }
    if (seen.has(name)) {
      problems.push(`The compatible route ${name} comes twice.`);
    }
    seen.add(name);
    if (!operations.includes(row.operation)) {
      problems.push(`The compatible route ${name} calls ${row.operation.operationId}, which is not in the registry.`);
    }
    if (row.operation["x-nortfox"].scope === null) {
      problems.push(`The compatible route ${name} calls ${row.operation.operationId}, which names no scope.`);
    }
    if (row.path.includes("{") && row.unknownId === undefined) {
      problems.push(`The compatible route ${name} has a path id and no answer for an id that names nothing.`);
    }
    for (const [field, rule] of Object.entries(row.body?.fields ?? {})) {
      if ("key" in rule && !row.path.split("/").includes(`{${rule.key}}`)) {
        problems.push(`The compatible route ${name} has the key field ${field}, whose path id ${rule.key} its path does not have.`);
      }
    }
    return problems;
  });
}

/**
 * What is wrong with the rows of a compatible table that page a list (plan
 * 2.6), for the app's handlers: a row to a list that names no paging
 * variant, or whose handler takes no offset, and a row that names a paging
 * variant but calls no list. A row whose operation has no handler is named
 * by compatibleTableProblems. createApp refuses such a table.
 */
export function compatibleListProblems(table: readonly CompatibleRoute[], handlers: readonly Handler[]): string[] {
  return table.flatMap((row) => {
    const name = `${row.method} ${row.path}`;
    const { operationId } = row.operation;
    const handler = handlers.find((candidate) => candidate.operation === row.operation);
    if (handler === undefined) {
      return [];
    }
    if (!row.operation["x-nortfox"].list) {
      return row.paging === undefined ? [] : [`The compatible route ${name} names a paging variant, and ${operationId} is no list.`];
    }
    if (row.paging === undefined) {
      return [`The compatible route ${name} calls ${operationId}, a list, and names no paging variant.`];
    }
    return handler.kind === "list" && handler.offset ? [] : [`The compatible route ${name} calls ${operationId}, a list whose handler takes no offset.`];
  });
}

/** Throws when the app serves a route under /3 or /oauth-v1 that is not the compatible API's. */
export function assertCompatibleRoutes(app: Pick<RoutedApp, "hono">): void {
  const problems = compatibleRouteProblems(app.hono.routes);
  if (problems.length > 0) {
    throw new Error(`The app serves routes under /3 or /oauth-v1 that are not the compatible API's:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
  }
}
