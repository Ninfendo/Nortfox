// SPDX-License-Identifier: AGPL-3.0-only

// The paging values of a compatible request's query (issue #14, Paging, Q2,
// Q4; plan 2.6, D52), as the reader gives them. limit, page and offset are
// integers, else 2002585 with the value as sent. Past PostgreSQL's bigint,
// either way, each gets 2001357. Within it, a limit of 0, below 0 or above
// 500 gives 100, a page below 1 is page 1, and a negative offset counts as
// 0. runPage passes a refusal of the runner on, with no MetaInformation.
// paging.db.test.ts shows the pages they give on a real list.

import { describe, expect, it } from "vitest";
import type { QueryRules } from "./names.ts";
import type { Outcome } from "../../../api/operation.ts";
import { BIGINT_MAX, BIGINT_MIN, readInteger, runPage } from "./paging.ts";
import { readQuery, type QueryValues } from "./read.ts";

const RULES: QueryRules = { names: ["limit", "page", "offset"], others: "refuse" };

function read(search: string): ReturnType<typeof readQuery> {
  return readQuery(new URL(`https://nortfox.example/3/testaccounts?${search}`), RULES);
}

function values(search: string): Pick<QueryValues, "limit" | "page" | "offset"> | undefined {
  const result = read(search);
  return result.ok ? { limit: result.value.limit, page: result.value.page, offset: result.value.offset } : undefined;
}

function refusal(code: number, message: string): unknown {
  return { ok: false, answer: { status: 400, body: { ErrorInformation: { error: 1, message, code } } } };
}

const TOO_LARGE = refusal(2001357, "Värdet har ett för stort värde (9223372036854775807)");

describe("limit", () => {
  it.each([
    ["1", 1],
    ["500", 500],
    ["100", 100],
    ["007", 7],
    ["0", 100],
    ["-1", 100],
    ["501", 100],
    ["9223372036854775807", 100],
    ["-9223372036854775808", 100],
    ["-0", 100],
  ])("takes %s as %i rows", (value, rows) => {
    expect(values(`limit=${value}`)?.limit).toBe(rows);
  });
});

describe("page", () => {
  it.each([
    ["1", 1n],
    ["7", 7n],
    ["0", 1n],
    ["-3", 1n],
    ["-9223372036854775808", 1n],
    ["9223372036854775807", BIGINT_MAX],
    ["0000000000000000000000000000002", 2n],
  ])("takes %s as page %s", (value, page) => {
    expect(values(`page=${value}`)?.page).toBe(page);
  });
});

describe("offset", () => {
  it.each([
    ["0", 0n],
    ["11", 11n],
    ["-1", 0n],
    ["-9223372036854775808", 0n],
    ["9223372036854775807", BIGINT_MAX],
  ])("takes %s as %s rows to skip", (value, offset) => {
    expect(values(`offset=${value}`)?.offset).toBe(offset);
  });
});

describe("a value that is not an integer, or one past PostgreSQL's bigint", () => {
  it.each(["limit", "page", "offset"])("refuses %s that is not an integer with 2002585, naming the value as sent", (name) => {
    for (const value of ["abc", "", "1.5", "+1", "1e3", "0x10", " 1", "1 ", "--1", "٣"]) {
      expect(read(`${name}=${encodeURIComponent(value)}`), value).toEqual(refusal(2002585, `Värdet måste vara ett heltal (${value}).`));
    }
  });

  it.each(["limit", "page", "offset"])("refuses %s of 20 digits, either way, with 2001357", (name) => {
    for (const value of ["99999999999999999999", "-99999999999999999999", "12345678901234567890", "9223372036854775808", "-9223372036854775809", "1".repeat(4000)]) {
      expect(read(`${name}=${value}`), value).toEqual(TOO_LARGE);
    }
  });

  it("reads the bounds themselves, and counts leading zeros as no digit", () => {
    expect(readInteger("9223372036854775807")).toEqual({ ok: true, value: BIGINT_MAX });
    expect(readInteger("-9223372036854775808")).toEqual({ ok: true, value: BIGINT_MIN });
    expect(readInteger(`${"0".repeat(4000)}9223372036854775807`)).toEqual({ ok: true, value: BIGINT_MAX });
    expect(readInteger(`-${"0".repeat(4000)}1`)).toEqual({ ok: true, value: -1n });
  });
});

describe("runPage", () => {
  const REFUSED: Outcome = { ok: false, refusal: { kind: "scope-missing", scope: "bookkeeping" } };

  /** A list of `total` rows whose run records the offsets it was asked for, and refuses from the `refuseFrom`th run on. */
  function list(total: number, refuseFrom = Number.POSITIVE_INFINITY): { readonly offsets: bigint[]; readonly run: (offset: bigint) => Promise<Outcome> } {
    const offsets: bigint[] = [];
    return {
      offsets,
      run: (offset) => {
        offsets.push(offset);
        return Promise.resolve(offsets.length >= refuseFrom ? REFUSED : { ok: true, status: 200, output: { items: [], total } });
      },
    };
  }

  it("passes on a refusal of an offset's page, with no MetaInformation", async () => {
    const { run } = list(12, 1);
    expect(await runPage({ limit: 2, page: undefined, offset: 3n }, "first-page", run)).toEqual({ ok: true, value: { outcome: REFUSED, meta: undefined } });
  });

  it("passes on a refusal of a page, with no MetaInformation", async () => {
    const { run, offsets } = list(12, 1);
    expect(await runPage({ limit: 2, page: 3n, offset: 0n }, "refuse", run)).toEqual({ ok: true, value: { outcome: REFUSED, meta: undefined } });
    expect(offsets).toEqual([4n]);
  });

  it("passes on a refusal of page 1, read anew for a page past the last, with no MetaInformation", async () => {
    const { run, offsets } = list(12, 2);
    expect(await runPage({ limit: 2, page: 7n, offset: 0n }, "first-page", run)).toEqual({ ok: true, value: { outcome: REFUSED, meta: undefined } });
    expect(offsets).toEqual([12n, 0n]);
  });

  it("reads page 1 anew, with no query of the page, for a page whose rows to skip pass bigint", async () => {
    const { run, offsets } = list(12);
    const page = await runPage({ limit: 2, page: BIGINT_MAX, offset: 0n }, "first-page", run);
    expect(page.ok && page.value.meta).toEqual({ "@TotalResources": 12, "@TotalPages": 6, "@CurrentPage": 1 });
    expect(offsets).toEqual([0n]);
  });

  it("refuses such a page with 2001889 on a list that refuses it, and asks nothing", async () => {
    const { run, offsets } = list(12);
    expect(await runPage({ limit: 2, page: BIGINT_MAX, offset: 0n }, "refuse", run)).toEqual(refusal(2001889, `Angiven sida hittades ej (${String(BIGINT_MAX)}).`));
    expect(offsets).toEqual([]);
  });
});
