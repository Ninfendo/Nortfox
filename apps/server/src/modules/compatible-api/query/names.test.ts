// SPDX-License-Identifier: AGPL-3.0-only

// The names of a compatible request's query (issue #14, Query parameters 1,
// Q4; plan 2.9, D15). Names are case-sensitive. A route reads its shared
// names, and refuses or ignores every other name, also a known name in
// another case: a refusal is 2000588. A name sent twice counts with its last
// value, and only that value is read. An empty value is checked like any
// other. The names come before the values.

import { describe, expect, it } from "vitest";
import { queryOf, type QueryRules } from "./names.ts";
import { readQuery } from "./read.ts";

/** A list's rules, as the test-only list declares them: every shared name but the year's, and no other. */
const LIST: QueryRules = {
  names: ["limit", "page", "offset", "filter", "sortby", "sortorder", "lastmodified"],
  others: "refuse",
  filters: ["active", "inactive"],
  sortFields: ["number", "description"],
};

/** A list that reads every shared name, the year's too. */
const WITH_YEAR: QueryRules = { ...LIST, names: [...LIST.names, "financialyeardate", "financialyear"] };

/** The company read's rules (plan D43): it checks four values and ignores every other name. */
const IGNORING: QueryRules = { names: ["limit", "page", "offset", "lastmodified"], others: "ignore" };

function read(search: string, rules: QueryRules = LIST): ReturnType<typeof readQuery> {
  return readQuery(new URL(`https://nortfox.example/3/testaccounts${search}`), rules);
}

/** A 400 with lower-case keys. */
function refusal(code: number, message: string): unknown {
  return { ok: false, answer: { status: 400, body: { ErrorInformation: { error: 1, message, code } } } };
}

const UNKNOWN_NAME = refusal(2000588, "Ogiltig parameter i anropet.");

function notAnInteger(value: string): unknown {
  return refusal(2002585, `Värdet måste vara ett heltal (${value}).`);
}

describe("a query's names", () => {
  it("keeps each name in its exact case, with the last value sent for it, decoded as a form is", () => {
    const query = queryOf(new URL("https://nortfox.example/3/x?limit=1&Limit=2&limit=3&a+b=c%20d&e=f+g&h&i="));
    expect([...query]).toEqual([
      ["limit", "3"],
      ["Limit", "2"],
      ["a b", "c d"],
      ["e", "f g"],
      ["h", ""],
      ["i", ""],
    ]);
  });

  it.each(["?Limit=2", "?FinancialYear=1", "?foo=bar", "?LIMIT=1", "?limit=1&Sortorder=ascending", "?=1", "?financialyear=1", "?financialyeardate=2026-06-15"])(
    "refuses %s with 2000588 on a list that takes no other name",
    (search) => {
      expect(read(search)).toEqual(UNKNOWN_NAME);
    },
  );

  it("refuses a shared name that the route does not read, when it takes no other name", () => {
    expect(read("?page=1", { names: ["limit"], others: "refuse" })).toEqual(UNKNOWN_NAME);
  });

  it("checks the names before the values, in either order", () => {
    expect(read("?foo=bar&limit=abc")).toEqual(UNKNOWN_NAME);
    expect(read("?limit=abc&foo=bar")).toEqual(UNKNOWN_NAME);
  });

  it("ignores every other name on a route that ignores them, whatever its value, and checks only its own names' values", () => {
    for (const search of ["?Limit=abc", "?FinancialYear=1", "?foo=bar", "?financialyear=abc", "?financialyeardate=abc", "?sortorder=asc", "?filter=x"]) {
      const result = read(search, IGNORING);
      expect(result.ok, search).toBe(true);
      expect(result.ok && result.value.limit, search).toBe(100);
    }
    expect(read("?limit=abc&foo=bar", IGNORING)).toEqual(notAnInteger("abc"));
  });

  it("counts a name sent twice with its last value only (plan D15)", () => {
    const twice = read("?limit=1&limit=2");
    expect(twice.ok && twice.value.limit).toBe(2);
    const back = read("?limit=2&limit=1");
    expect(back.ok && back.value.limit).toBe(1);
    // The first value is never read, so a bad one there passes.
    const bad = read("?limit=abc&limit=1");
    expect(bad.ok && bad.value.limit).toBe(1);
    expect(read("?limit=1&limit=abc")).toEqual(notAnInteger("abc"));
  });

  it("checks an empty value like any other", () => {
    expect(read("?limit=")).toEqual(notAnInteger(""));
    expect(read("?limit")).toEqual(notAnInteger(""));
    expect(read("?limit=1&limit=")).toEqual(notAnInteger(""));
  });

  it("gives the defaults for a query with no name", () => {
    expect(read("")).toEqual({
      ok: true,
      value: { limit: 100, page: undefined, offset: 0n, filter: undefined, sortBy: undefined, sortOrder: undefined, modifiedSince: undefined },
    });
  });

  it("checks the values in their order: limit, page, offset, filter, sortby, sortorder, lastmodified, financialyeardate, financialyear", () => {
    const all = "limit=a&page=b&offset=c&filter=d&sortby=e&sortorder=f&lastmodified=g&financialyeardate=h&financialyear=i";
    const problems = [
      notAnInteger("a"),
      notAnInteger("b"),
      notAnInteger("c"),
      refusal(2000587, "Ett ogiltigt filter har använts."),
      refusal(2000865, "Ett felaktigt fält för sortering har använts."),
      refusal(2000866, "Felaktig sorteringsordning har angivits."),
      refusal(2000734, "Ogiltig tidstämpel."),
      refusal(2000302, "Failed to format date. Not given in any of the valid formats."),
      refusal(2000647, "Endast numeriskt id är tillåtet."),
    ];
    const pairs = all.split("&");
    for (const [index, problem] of problems.entries()) {
      // The pairs from this one on, sent last first, still give this one's problem.
      expect(read(`?${pairs.slice(index).reverse().join("&")}`, WITH_YEAR)).toEqual(problem);
    }
  });

  it("checks lastmodified before the year's values, in either order of the pairs", () => {
    const badTimestamp = refusal(2000734, "Ogiltig tidstämpel.");
    for (const year of ["financialyeardate=abc", "financialyeardate=20260615", "financialyear=abc", "financialyear=12345678901"]) {
      expect(read(`?lastmodified=abc&${year}`, WITH_YEAR), year).toEqual(badTimestamp);
      expect(read(`?${year}&lastmodified=abc`, WITH_YEAR), year).toEqual(badTimestamp);
    }
    expect(read("?financialyeardate=abc", WITH_YEAR)).toEqual(refusal(2000302, "Failed to format date. Not given in any of the valid formats."));
    expect(read("?financialyear=abc", WITH_YEAR)).toEqual(refusal(2000647, "Endast numeriskt id är tillåtet."));
  });
});
