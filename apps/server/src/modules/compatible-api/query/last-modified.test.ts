// SPDX-License-Identifier: AGPL-3.0-only

// lastmodified (issue #14, lastmodified; Q6; plan 2.8, D14). It takes
// YYYY-MM-DD, YYYY-MM-DD HH:MM and YYYY-MM-DD HH:MM:SS, with one space before
// the time, in Swedish local time; a date alone means midnight. Any other
// form gets 2000734, and an impossible date or time 2000302. In the hour that
// occurs twice when summer time ends, a time means its first occurrence; in
// the hour that is skipped when it starts, the same wall time an hour later,
// taken and never refused. The instant does not depend on the server's time
// zone. last-modified.db.test.ts shows which rows a value lists.

import { afterEach, describe, expect, it } from "vitest";
import { stockholmInstant } from "./last-modified.ts";
import type { QueryRules } from "./names.ts";
import { readQuery } from "./read.ts";

const RULES: QueryRules = { names: ["lastmodified"], others: "refuse" };

function read(value: string): ReturnType<typeof readQuery> {
  const url = new URL("https://nortfox.example/3/testaccounts");
  url.searchParams.set("lastmodified", value);
  return readQuery(url, RULES);
}

/** The instant that `value` stands for, as an ISO text, or the code of its refusal. */
function instantOf(value: string): string {
  const result = read(value);
  if (result.ok) {
    return result.value.modifiedSince?.toISOString() ?? "none";
  }
  const body = result.answer.body as { ErrorInformation: { code: number; message: string } };
  return `${String(result.answer.status)} ${String(body.ErrorInformation.code)} ${body.ErrorInformation.message}`;
}

const BAD_FORM = "400 2000734 Ogiltig tidstämpel.";
const BAD_DATE = "400 2000302 Failed to format date. Not given in any of the valid formats.";

describe("lastmodified", () => {
  const zone = process.env["TZ"];

  afterEach(() => {
    if (zone === undefined) {
      delete process.env["TZ"];
    } else {
      process.env["TZ"] = zone;
    }
  });

  it.each([
    ["2026-11-01", "2026-10-31T23:00:00.000Z"],
    ["2026-11-01 21:47", "2026-11-01T20:47:00.000Z"],
    ["2026-11-01 21:47:56", "2026-11-01T20:47:56.000Z"],
    ["2026-06-15 12:00:00", "2026-06-15T10:00:00.000Z"],
    ["2026-06-15", "2026-06-14T22:00:00.000Z"],
    ["2028-02-29 23:59:59", "2028-02-29T22:59:59.000Z"],
    ["2000-02-29", "2000-02-28T23:00:00.000Z"],
  ])("takes %s as Swedish local time, %s", (value, instant) => {
    expect(instantOf(value)).toBe(instant);
  });

  it("reads a + in the query as the space before the time", () => {
    const result = readQuery(new URL("https://nortfox.example/3/x?lastmodified=2026-11-01+21:47:56"), RULES);
    expect(result.ok && result.value.modifiedSince?.toISOString()).toBe("2026-11-01T20:47:56.000Z");
  });

  it.each([
    "2026-11-01T21:47:56",
    "2026-11-01T21:47",
    "2026-11-01 21:47:56Z",
    "2026-11-01T21:47:56Z",
    "2026-11-01 21:47:56+01:00",
    "2026-11-01 21:47:56 +0100",
    "2026-11-01 22",
    "20261101",
    "2026-11-01  21:47",
    "2026-1-1",
    "26-11-01",
    "2026-11-01 21:47:56.5",
    "2026-11-01 21:4",
    "2026/11/01",
    " 2026-11-01",
    "abc",
    "",
  ])("refuses the form %j with 2000734", (value) => {
    expect(instantOf(value)).toBe(BAD_FORM);
  });

  it.each([
    "2026-13-45",
    "2026-00-10",
    "2026-02-29",
    "2100-02-29",
    "2026-04-31",
    "2026-11-00",
    "2026-11-01 24:00",
    "2026-11-01 21:60",
    "2026-11-01 21:47:60",
    "0000-01-01",
  ])("refuses the impossible %s with 2000302", (value) => {
    expect(instantOf(value)).toBe(BAD_DATE);
  });

  it("gives the first instant of a time in the hour that occurs twice when summer time ends", () => {
    expect(instantOf("2026-10-25 01:59:59")).toBe("2026-10-24T23:59:59.000Z");
    expect(instantOf("2026-10-25 02:00")).toBe("2026-10-25T00:00:00.000Z");
    expect(instantOf("2026-10-25 02:30")).toBe("2026-10-25T00:30:00.000Z");
    expect(instantOf("2026-10-25 02:59:59")).toBe("2026-10-25T00:59:59.000Z");
    expect(instantOf("2026-10-25 03:00")).toBe("2026-10-25T02:00:00.000Z");
  });

  it("takes a time in the hour that is skipped when summer time starts, as the same wall time an hour later", () => {
    expect(instantOf("2026-03-29 01:59:59")).toBe("2026-03-29T00:59:59.000Z");
    expect(instantOf("2026-03-29 02:00")).toBe("2026-03-29T01:00:00.000Z");
    expect(instantOf("2026-03-29 02:30")).toBe("2026-03-29T01:30:00.000Z");
    expect(instantOf("2026-03-29 02:59:59")).toBe("2026-03-29T01:59:59.000Z");
    expect(instantOf("2026-03-29 03:00")).toBe("2026-03-29T01:00:00.000Z");
    expect(instantOf("2026-03-29 03:30")).toBe("2026-03-29T01:30:00.000Z");
  });

  it.each(["UTC", "America/New_York", "Asia/Kolkata", "Europe/Stockholm"])("gives the same instants when the server runs in %s", (name) => {
    process.env["TZ"] = name;
    expect(instantOf("2026-11-01 21:47:56")).toBe("2026-11-01T20:47:56.000Z");
    expect(instantOf("2026-10-25 02:30")).toBe("2026-10-25T00:30:00.000Z");
    expect(instantOf("2026-03-29 02:30")).toBe("2026-03-29T01:30:00.000Z");
  });

  it("gives an instant for a wall time far back and far ahead", () => {
    expect(stockholmInstant(1, 1, 1, 0, 0, 0).getUTCFullYear()).toBe(0);
    expect(stockholmInstant(9999, 12, 31, 23, 59, 59).toISOString()).toBe("9999-12-31T22:59:59.000Z");
    expect(stockholmInstant(999, 6, 1, 12, 0, 0).getUTCFullYear()).toBe(999);
    expect(instantOf("9999-12-31 23:59:59")).toBe("9999-12-31T22:59:59.000Z");
  });

  it("reads a time before the first instant of year 1 as that instant, which PostgreSQL takes, and before which no row changed", () => {
    // Swedish local time was ahead of UTC then too, by a local mean time that the time zone data gives.
    expect(instantOf("0001-01-01")).toBe("0001-01-01T00:00:00.000Z");
    expect(instantOf("0001-01-01 00:00:01")).toBe("0001-01-01T00:00:00.000Z");
    const noon = instantOf("0001-01-01 12:00");
    expect(noon).toMatch(/^0001-01-01T1[01]:[0-9]{2}:[0-9]{2}\.000Z$/);
  });
});
