// SPDX-License-Identifier: AGPL-3.0-only

// Sorting and filters of a compatible list (issue #14, Q5; plan 2.8).
// sortorder takes ascending or descending, lower case, and works without
// sortby; any other value gets 2000866. sortby takes only the fields that
// the route sorts by, else 2000865. filter takes only the route's values,
// else 2000587. Each is case-sensitive, and an empty value is checked like
// any other. paging.db.test.ts shows the order they give on a real list.

import { describe, expect, it } from "vitest";
import type { QueryRules } from "./names.ts";
import { readQuery } from "./read.ts";

const LIST: QueryRules = {
  names: ["limit", "page", "offset", "filter", "sortby", "sortorder", "lastmodified"],
  others: "refuse",
  filters: ["active", "inactive"],
  sortFields: ["number", "description"],
};

function read(search: string, rules: QueryRules = LIST): ReturnType<typeof readQuery> {
  return readQuery(new URL(`https://nortfox.example/3/testaccounts?${search}`), rules);
}

function refusal(code: number, message: string): unknown {
  return { ok: false, answer: { status: 400, body: { ErrorInformation: { error: 1, message, code } } } };
}

const BAD_ORDER = refusal(2000866, "Felaktig sorteringsordning har angivits.");
const BAD_FIELD = refusal(2000865, "Ett felaktigt fält för sortering har använts.");
const BAD_FILTER = refusal(2000587, "Ett ogiltigt filter har använts.");

describe("sortorder", () => {
  it.each(["asc", "desc", "DESCENDING", "Ascending", "", "ascending ", "+ascending", "descend", "ascending,descending"])("refuses %j with 2000866", (value) => {
    expect(read(`sortorder=${encodeURIComponent(value)}`)).toEqual(BAD_ORDER);
  });

  it.each(["ascending", "descending"] as const)("takes %s, also without sortby", (value) => {
    const result = read(`sortorder=${value}`);
    expect(result.ok && result.value.sortOrder).toBe(value);
    expect(result.ok && result.value.sortBy).toBeUndefined();
  });
});

describe("sortby", () => {
  it.each(["nosuch", "Number", "NUMBER", "", "number ", "number,description"])("refuses %j, which the list does not sort by, with 2000865", (value) => {
    expect(read(`sortby=${encodeURIComponent(value)}`)).toEqual(BAD_FIELD);
  });

  it("takes a field that the list sorts by, with or without sortorder", () => {
    const alone = read("sortby=description");
    expect(alone.ok && [alone.value.sortBy, alone.value.sortOrder]).toEqual(["description", undefined]);
    const both = read("sortorder=descending&sortby=number");
    expect(both.ok && [both.value.sortBy, both.value.sortOrder]).toEqual(["number", "descending"]);
  });

  it("refuses every field on a route that names none", () => {
    expect(read("sortby=number", { names: ["sortby"], others: "refuse" })).toEqual(BAD_FIELD);
  });
});

describe("filter", () => {
  it.each(["nosuch", "Active", "ACTIVE", "", "active "])("refuses %j, which the list does not have, with 2000587", (value) => {
    expect(read(`filter=${encodeURIComponent(value)}`)).toEqual(BAD_FILTER);
  });

  it.each(["active", "inactive"])("takes %s", (value) => {
    const result = read(`filter=${value}`);
    expect(result.ok && result.value.filter).toBe(value);
  });

  it("refuses every value on a route that names none", () => {
    expect(read("filter=active", { names: ["filter"], others: "refuse" })).toEqual(BAD_FILTER);
  });
});
