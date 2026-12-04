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

import type { Hono } from "hono";
import type { Handler } from "../../api/operation.ts";
import { compatibleListProblems, compatibleTableProblems } from "../../api/route-guard.ts";
import type { V1Deps, V1Env } from "../../api/v1.ts";
import { CATALOGUE } from "./errors/catalogue.ts";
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

/** Mounts `routes` under /3, each with the handler of its operation. Throws on a table with a problem. */
export function mountCompatible(app: Hono<V1Env>, routes: readonly CompatibleRoute[], handlers: readonly Handler[], deps: V1Deps): void {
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
}
