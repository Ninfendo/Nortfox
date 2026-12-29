// SPDX-License-Identifier: AGPL-3.0-only

// Reads a compatible request's query (plan 2.8, 2.9; the steps 5 and 6 of
// request.ts): first its names, then the values of the shared names that
// the route reads, in this order: limit, page, offset, filter, sortby,
// sortorder, lastmodified, financialyeardate, financialyear (query/year.ts).
// The names of the route's own come after them, each a whole number by the
// rules of limit, page and offset: any other value gets 2002585 with the
// value as sent, and one past PostgreSQL's bigint 2001357. Every other whole
// number passes, also a negative one, and the route's mapper says what the
// operation gets for it. The first problem is the answer. A name that the
// route ignores is not read, whatever its value.

import { LIMIT } from "@nortfox/contract";
import { fails, passes, type Step } from "../step.ts";
import { readFilter } from "./filter.ts";
import { readLastModified } from "./last-modified.ts";
import { queryOf, unknownName, type QueryRules, type SharedName } from "./names.ts";
import { readInteger, readLimit, readOffset, readPage } from "./paging.ts";
import { readSortBy, readSortOrder, type SortOrder } from "./sorting.ts";
import { readYearAsked, type YearAsked } from "./year.ts";

/** The values of a request's query, as the route's mappers get them. */
export interface QueryValues {
  /** The rows of a page: 1 to 500, and 100 when none was sent. */
  readonly limit: number;
  /** The page, from 1, when one was sent. */
  readonly page: bigint | undefined;
  /** The rows to skip, from 0. */
  readonly offset: bigint;
  readonly filter: string | undefined;
  readonly sortBy: string | undefined;
  readonly sortOrder: SortOrder | undefined;
  /** The instant of lastmodified. */
  readonly modifiedSince: Date | undefined;
  /** The fiscal year that financialyeardate or financialyear names, whose existence a later step checks. */
  readonly year: YearAsked | undefined;
  /** The whole number of each of the route's own names that was sent, or undefined when none was. */
  readonly integers: ReadonlyMap<string, bigint> | undefined;
}

/** The value of `name` that `read` reads, or undefined when the route does not read the name or the query does not hold it. */
function valueOf<T>(query: ReadonlyMap<string, string>, rules: QueryRules, name: SharedName, read: (value: string) => Step<T>): Step<T | undefined> {
  const value = rules.names.includes(name) ? query.get(name) : undefined;
  return value === undefined ? passes(undefined) : read(value);
}

/** The whole numbers of the route's own names `names`, or undefined when the query holds none of them. */
function readIntegers(query: ReadonlyMap<string, string>, names: readonly string[]): Step<ReadonlyMap<string, bigint> | undefined> {
  const integers = new Map<string, bigint>();
  for (const name of names) {
    const value = query.get(name);
    if (value === undefined) {
      continue;
    }
    const read = readInteger(value);
    if (!read.ok) {
      return read;
    }
    integers.set(name, read.value);
  }
  return passes(integers.size === 0 ? undefined : integers);
}

/** The query's values, or the answer of its first problem. */
export function readQuery(url: URL, rules: QueryRules): Step<QueryValues> {
  const query = queryOf(url);
  const unknown = unknownName(query, rules);
  if (unknown !== undefined) {
    return fails(unknown);
  }
  const limit = valueOf(query, rules, "limit", readLimit);
  if (!limit.ok) {
    return limit;
  }
  const page = valueOf(query, rules, "page", readPage);
  if (!page.ok) {
    return page;
  }
  const offset = valueOf(query, rules, "offset", readOffset);
  if (!offset.ok) {
    return offset;
  }
  const filter = valueOf(query, rules, "filter", (value) => readFilter(value, rules.filters ?? []));
  if (!filter.ok) {
    return filter;
  }
  const sortBy = valueOf(query, rules, "sortby", (value) => readSortBy(value, rules.sortFields ?? []));
  if (!sortBy.ok) {
    return sortBy;
  }
  const sortOrder = valueOf(query, rules, "sortorder", readSortOrder);
  if (!sortOrder.ok) {
    return sortOrder;
  }
  const modifiedSince = valueOf(query, rules, "lastmodified", readLastModified);
  if (!modifiedSince.ok) {
    return modifiedSince;
  }
  const year = readYearAsked(query, rules.names);
  if (!year.ok) {
    return year;
  }
  const integers = readIntegers(query, rules.integers ?? []);
  if (!integers.ok) {
    return integers;
  }
  return passes({
    limit: limit.value ?? LIMIT.default,
    page: page.value,
    offset: offset.value ?? 0n,
    filter: filter.value,
    sortBy: sortBy.value,
    sortOrder: sortOrder.value,
    modifiedSince: modifiedSince.value,
    year: year.value,
    integers: integers.value,
  });
}
