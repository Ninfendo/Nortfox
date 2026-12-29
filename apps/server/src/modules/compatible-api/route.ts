// SPDX-License-Identifier: AGPL-3.0-only

// A route of the compatible surface (plan 2.3): an established method and
// path, the registry operation it calls, and its two mappers, from the
// request to the operation's input and from the operation's output to the
// established answer. A path id is an integer, which the router reads: one
// that is not gets 2004968, and one past PostgreSQL's integer gets the
// route's answer for an id that names nothing, and never reaches the
// operation. A route may also name the most characters that its path number
// takes. The route names the shared query names whose values it checks, and
// its own (query/names.ts), a list's paging variant (query/paging.ts), the
// body it reads (body/fields.ts), and the answer of each rule code and each
// field problem that its operation can refuse with. The table of the routes
// that the server serves is routes.ts.

import type { FieldText, Operation } from "@nortfox/contract";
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

/** Where a fact stands among a refusal's facts: each key and each index on the way to it, such as ["accounts", 0, "number"]. */
export type FactPath = readonly (string | number)[];

/** The answer of a rule whose message names facts of the refusal: the row, and where each of the message's values stands among them. A fact that is not there is a fault of the server. */
export interface RuleAnswer {
  readonly entry: CodedEntry;
  readonly values: Readonly<Record<string, FactPath>>;
}

/**
 * The answer of the operation's problems with one field: the established
 * field that the message names, and the row, such as 2000996. A field whose
 * problems have more than one answer names the row of a problem by its text,
 * since two problems may have one code; `entry` is then the row of every
 * other text, and without it such a problem is a fault of the server.
 */
export interface FieldAnswer {
  readonly field: string;
  readonly entry?: CodedEntry;
  readonly texts?: Readonly<Partial<Record<FieldText, CodedEntry>>>;
}

/** The length of a path number: the most characters it takes as sent, sign and leading zeros included, and the answer for a longer one. Its operation takes digits alone, so a negative number names nothing. */
export interface IdLength {
  readonly most: number;
  readonly longer: CatalogueEntry;
}

/** What a route's output mapper gets besides the output: a list's MetaInformation, the install's origin, for an item's @url, and what the body cleared. */
export interface AnswerFacts {
  /** A list's MetaInformation; undefined for a route that is no list. */
  readonly meta: MetaInformation | undefined;
  /** The install's public origin, such as https://nortfox.example, with no trailing slash. */
  readonly origin: string;
  /** The fields that the request's body cleared, by their established names, since the answer to a change may write such a field otherwise than one that was empty before. Empty for a route that reads no body. */
  readonly cleared: ReadonlySet<string>;
}

export interface CompatibleRoute<Op extends Operation = Operation> {
  readonly method: CompatibleMethod;
  /** The established path, from /3/, each path id as {name}. */
  readonly path: string;
  /** The registry operation the route calls. It names a scope (api/route-guard.ts). */
  readonly operation: Op;
  /** The answer for a path id that names nothing: a route with a path id has one. */
  readonly unknownId?: CatalogueEntry;
  /** The length that the route's path number takes; without it, any number within PostgreSQL's integer reaches the operation. */
  readonly idLength?: IdLength;
  /** The answer of each rule code that the operation can refuse with, with the facts that its message names. */
  readonly refusals?: Readonly<Record<string, CatalogueEntry | RuleAnswer>>;
  /** The shared names whose values the route checks, those of its own, and what it does with any other name (plan 2.9). */
  readonly query: QueryRules;
  /** The body that the route reads: its wrapper, its fields in the read answer's order, and whether it creates or changes (plan 2.10). */
  readonly body?: BodyRules;
  /** The answer of a field problem that the operation finds, by the operation's pointer, such as /amount. */
  readonly fieldProblems?: Readonly<Record<string, FieldAnswer>>;
  /** A route to a list pages it by an offset, and answers a page past the last with page 1 again, or refuses it with 2001889 (plan 2.6). */
  readonly paging?: PagingVariant;
  /** The operation's input, from the request. */
  readonly input: (request: RouteRequest) => OperationCall["input"];
  /** The established answer, from the operation's output: NO_BODY (wire/json.ts) for an operation that answers 204. */
  readonly output: (output: OutputOf<Op>, answer: AnswerFacts) => unknown;
}

/** A route of an operation, with its mappers typed by the operation, as the table holds it. */
export function compatibleRoute<Op extends Operation>(route: CompatibleRoute<Op>): CompatibleRoute {
  return route;
}
