// SPDX-License-Identifier: AGPL-3.0-only

// A route of the compatible surface (plan 2.3): an established method and
// path, the registry operation it calls, and its two mappers, from the
// request to the operation's input and from the operation's output to the
// established answer. A path id is an integer, which the router reads: one
// that is not gets 2004968, and one past PostgreSQL's integer gets the
// route's answer for an id that names nothing, and never reaches the
// operation. The route names the answer of each rule code that its operation
// can refuse with. The table of the routes that the server serves is
// routes.ts.

import type { Operation } from "@nortfox/contract";
import type { OperationCall, OutputOf } from "../../api/operation.ts";
import type { CatalogueEntry } from "./errors/catalogue.ts";

/** The methods of the established API. */
export type CompatibleMethod = "GET" | "POST" | "PUT" | "DELETE";

/** What a route's input mapper gets of the request: each path id by its name, as a number within PostgreSQL's integer. */
export interface RouteRequest {
  readonly ids: Readonly<Record<string, number>>;
}

export interface CompatibleRoute<Op extends Operation = Operation> {
  readonly method: CompatibleMethod;
  /** The established path, from /3/, each path id as {name}. */
  readonly path: string;
  /** The registry operation the route calls. It names a scope (api/route-guard.ts). */
  readonly operation: Op;
  /** The answer for a path id that names nothing: a route with a path id has one. */
  readonly unknownId?: CatalogueEntry;
  /** The answer of each rule code that the operation can refuse with. */
  readonly refusals?: Readonly<Record<string, CatalogueEntry>>;
  /** The operation's input, from the request. */
  readonly input: (request: RouteRequest) => OperationCall["input"];
  /** The established answer, from the operation's output. */
  readonly output: (output: OutputOf<Op>) => unknown;
}

/** A route of an operation, with its mappers typed by the operation, as the table holds it. */
export function compatibleRoute<Op extends Operation>(route: CompatibleRoute<Op>): CompatibleRoute {
  return route;
}
