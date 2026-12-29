// SPDX-License-Identifier: AGPL-3.0-only

// The names of a compatible request's query (issue #14, Query parameters 1;
// plan 2.8, 2.9, D15). Names are case-sensitive. A route declares the shared
// names whose values it reads, and what it does with every other name: it
// refuses it with 2000588, or ignores it whatever its value, as its
// established endpoint does. A known name in another case, such as Limit, is
// another name. A name sent twice counts with its last value, and only that
// value is read. The query is read as a form is (URLSearchParams): + and %20
// are a space.
//
// A route may also have names of its own, each a whole number, as the
// account list's search by SRU code (issue #294, Compatible endpoints). They
// are known names like the shared ones, and their values are read after
// every shared name's.

import { CATALOGUE, type CatalogueEntry } from "../errors/catalogue.ts";

/** The shared query parameters of the established API, in the order their values are checked (plan 2.8). */
export const SHARED_NAMES = ["limit", "page", "offset", "filter", "sortby", "sortorder", "lastmodified", "financialyeardate", "financialyear"] as const;

export type SharedName = (typeof SHARED_NAMES)[number];

/** What a route does with its query (plan 2.9). */
export interface QueryRules {
  /** The shared names whose values the route checks: those it uses, and those it checks and does not use. */
  readonly names: readonly SharedName[];
  /** Every other name, and a known name in another case: refused with 2000588, or ignored. */
  readonly others: "refuse" | "ignore";
  /** The values that filter takes, on a route that reads it. */
  readonly filters?: readonly string[];
  /** The fields that sortby takes, on a route that reads it. */
  readonly sortFields?: readonly string[];
  /** The route's own names, each a whole number, in the order their values are checked. */
  readonly integers?: readonly string[];
}

/** A request's query: each name, in its exact case, with the last value sent for it. */
export function queryOf(url: URL): ReadonlyMap<string, string> {
  const query = new Map<string, string>();
  for (const [name, value] of url.searchParams) {
    query.set(name, value);
  }
  return query;
}

/** 2000588 when the query holds a name that the route neither reads nor ignores, else undefined. */
export function unknownName(query: ReadonlyMap<string, string>, rules: QueryRules): CatalogueEntry | undefined {
  if (rules.others === "ignore") {
    return undefined;
  }
  const known = new Set<string>([...rules.names, ...(rules.integers ?? [])]);
  return [...query.keys()].every((name) => known.has(name)) ? undefined : CATALOGUE.unknownParameter;
}
