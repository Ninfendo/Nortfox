// SPDX-License-Identifier: AGPL-3.0-only

// A compatible list's filter (issue #14, Filters and search; plan 2.8). It
// takes only the values that the route has, case-sensitive: any other gets
// 2000587. It maps to the operation's filter input, so /v1 and MCP get the
// same filter when a slice adds it there.

import { CATALOGUE } from "../errors/catalogue.ts";
import { fails, passes, type Step } from "../step.ts";

/** filter's value, which must be one of `values`. */
export function readFilter(value: string, values: readonly string[]): Step<string> {
  return values.includes(value) ? passes(value) : fails(CATALOGUE.badFilter);
}
