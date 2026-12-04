// SPDX-License-Identifier: AGPL-3.0-only

// A route of the compatible surface (plan 2.3): an established method and
// path, the registry operation it calls, and its two mappers, from the
// request to the operation's input and from the operation's output to the
// established answer. A path id is an integer, which the router reads: one
// that is not gets 2004968, and one past PostgreSQL's integer gets the
// route's answer for an id that names nothing, and never reaches the
// operation. The route names the shared query names whose values it checks
// (query/names.ts), a list's paging variant (query/paging.ts), the body it
// reads (body/fields.ts), and the answer of each rule code and each field
// problem that its operation can refuse with. The table of the routes that
// the server serves is routes.ts.

import type { Operation } from "@nortfox/contract";
import type { OperationCall, OutputOf } from "../../api/operation.ts";
import type { BodyRules, BodyValues } from "./body/fields.ts";
import type { CatalogueEntry, CodedEntry } from "./errors/catalogue.ts";
import type { QueryRules } from "./query/names.ts";
import type { MetaInformation, PagingVariant } from "./query/paging.ts";
import type { QueryValues } from "./query/read.ts";
import type { FiscalYearFound } from "./query/year.ts";

/** The methods of the established API. */
export type CompatibleMethod = "GET" | "POST" | "PUT" | "DELETE";

/** What a route's input mapper gets of the request: each path id by its name, as a number within PostgreSQL's integer, the query's values, and the fiscal year that the query names. */
export interface RouteRequest {
  readonly ids: Readonly<Record<string, number>>;
  readonly query: QueryValues;
  /** The company's fiscal year that financialyeardate or financialyear names; undefined when the query names none, and the operation decides. */
  readonly year: FiscalYearFound | undefined;
  /** The body's fields, each set or cleared, for a route that reads a body: a field left out, or one that changes nothing, is absent. */
  readonly body: BodyValues | undefined;
}

/** The answer of a field problem of the operation: the row, such as 2000996, and the established field it names. */
export interface FieldAnswer {
  readonly entry: CodedEntry;
  readonly field: string;
}

/** What a route's output mapper gets besides the output: a list's MetaInformation, and the install's origin, for an item's @url. */
export interface AnswerFacts {
  /** A list's MetaInformation; undefined for a route that is no list. */
  readonly meta: MetaInformation | undefined;
  /** The install's public origin, such as https://nortfox.example, with no trailing slash. */
  readonly origin: string;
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
  /** The shared names whose values the route checks, and what it does with any other name (plan 2.9). */
  readonly query: QueryRules;
  /** The body that the route reads: its wrapper, its fields in the read answer's order, and whether it creates or changes (plan 2.10). */
  readonly body?: BodyRules;
  /** The answer of a field problem that the operation finds, by the operation's pointer, such as /amount. */
  readonly fieldProblems?: Readonly<Record<string, FieldAnswer>>;
  /** A route to a list pages it by an offset, and answers a page past the last with page 1 again, or refuses it with 2001889 (plan 2.6). */
  readonly paging?: PagingVariant;
  /** The operation's input, from the request. */
  readonly input: (request: RouteRequest) => OperationCall["input"];
  /** The established answer, from the operation's output. */
  readonly output: (output: OutputOf<Op>, answer: AnswerFacts) => unknown;
}

/** A route of an operation, with its mappers typed by the operation, as the table holds it. */
export function compatibleRoute<Op extends Operation>(route: CompatibleRoute<Op>): CompatibleRoute {
  return route;
}
