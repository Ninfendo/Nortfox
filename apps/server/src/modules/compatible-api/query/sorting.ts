// SPDX-License-Identifier: AGPL-3.0-only

// Sorting a compatible list (issue #14, Sorting; plan 2.8). sortorder takes
// ascending or descending, lower case, and works without sortby, with the
// route's own meaning: any other value gets 2000866. sortby takes only the
// fields that the route sorts by: any other gets 2000865. Both map to the
// operation's sortBy and sortOrder inputs, so /v1 and MCP get the same
// sorting when a slice adds it there.

import { CATALOGUE } from "../errors/catalogue.ts";
import { fails, passes, type Step } from "../step.ts";

export const SORT_ORDERS = ["ascending", "descending"] as const;

export type SortOrder = (typeof SORT_ORDERS)[number];

/** sortby's field, which must be one of `fields`. */
export function readSortBy(value: string, fields: readonly string[]): Step<string> {
  return fields.includes(value) ? passes(value) : fails(CATALOGUE.badSortField);
}

function isSortOrder(value: string): value is SortOrder {
  return (SORT_ORDERS as readonly string[]).includes(value);
}

/** sortorder's order. */
export function readSortOrder(value: string): Step<SortOrder> {
  return isSortOrder(value) ? passes(value) : fails(CATALOGUE.badSortOrder);
}
