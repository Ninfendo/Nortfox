// SPDX-License-Identifier: AGPL-3.0-only

// The other display forms of docs/design/rules.md, section 1, each with the
// section's own example (issue #13): an exchange rate with four decimals,
// "25 %", an account without grouping, an organisation number with the
// hyphen, an ISO date, a period, a range with "till", a 24-hour time, an
// instant in Stockholm's time and in a given time zone, and a voucher number
// with its preview.

import { describe, expect, it } from "vitest";
import { en } from "./catalogue/en.ts";
import { sv } from "./catalogue/sv.ts";
import {
  FormError,
  formatAccount,
  formatDate,
  formatDateRange,
  formatInstant,
  formatOrganisationNumber,
  formatPercent,
  formatPeriod,
  formatRate,
  formatTime,
  formatVoucherNumber,
} from "./forms.ts";
import { translator } from "./translate.ts";

const swedish = translator("sv", sv);
const english = translator("en", en);

describe("an exchange rate", () => {
  it("has four decimals: 11,4586", () => {
    expect(formatRate("11.4586", "space-comma")).toBe("11,4586");
    expect(formatRate("11.4586", "comma-point")).toBe("11.4586");
    expect(formatRate("1.5", "space-comma")).toBe("1,5000");
    expect(formatRate("10", "comma-point")).toBe("10.0000");
    expect(formatRate("0.0001", "space-comma")).toBe("0,0001");
  });

  it.each(["11.45861", "-1.5", "1,5", "", "1e3", ".5", "01.5", "abc"])("refuses %j", (rate) => {
    expect(() => formatRate(rate, "space-comma")).toThrow(FormError);
  });
});

describe("a percent", () => {
  it("has a space before %: 25 %", () => {
    expect(formatPercent("25", "space-comma")).toBe("25 %");
    expect(formatPercent("12.5", "space-comma")).toBe("12,5 %");
    expect(formatPercent("12.5", "comma-point")).toBe("12.5 %");
    expect(formatPercent("0", "comma-point")).toBe("0 %");
    expect(formatPercent("-6", "space-comma")).toBe("-6 %");
  });

  it.each(["25%", "12,5", "", "1e2", "+5"])("refuses %j", (value) => {
    expect(() => formatPercent(value, "space-comma")).toThrow(FormError);
  });
});

describe("an account", () => {
  it("has no grouping: 1930", () => {
    expect(formatAccount(1930)).toBe("1930");
    expect(formatAccount(99999)).toBe("99999");
  });

  it.each([19.3, -1930, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53])("refuses %s", (account) => {
    expect(() => formatAccount(account)).toThrow(FormError);
  });
});

describe("an organisation number", () => {
  it("has a hyphen after six digits: 556812-4471", () => {
    expect(formatOrganisationNumber("5568124471")).toBe("556812-4471");
    expect(formatOrganisationNumber("556812-4471")).toBe("556812-4471");
  });

  it.each(["556812447", "55681244711", "556812 4471", "55681-24471", "16556812-4471", ""])("refuses %j", (number) => {
    expect(() => formatOrganisationNumber(number)).toThrow(FormError);
  });
});

describe("a date", () => {
  it("is ISO 8601, always: 2026-11-01", () => {
    expect(formatDate("2026-11-01")).toBe("2026-11-01");
    expect(formatDate("2024-02-29")).toBe("2024-02-29");
    expect(formatDate("2000-02-29")).toBe("2000-02-29");
  });

  it.each(["2026-13-01", "2026-11-1", "2026-02-30", "2025-02-29", "1900-02-29", "2026-00-10", "2026-04-31", "01/11/2026", "2026-11-01T00:00:00Z", ""])("refuses %j", (date) => {
    expect(() => formatDate(date)).toThrow(FormError);
  });
});

describe("a period", () => {
  it("is the year and the month: 2026-11", () => {
    expect(formatPeriod("2026-11")).toBe("2026-11");
    expect(formatPeriod("2026-11-01")).toBe("2026-11");
  });

  it.each(["2026-13", "2026-1", "202611", "2026-11-31"])("refuses %j", (period) => {
    expect(() => formatPeriod(period)).toThrow(FormError);
  });
});

describe("a range", () => {
  it("has the word till, never a dash: 2026-01-01 till 2026-12-31", () => {
    expect(formatDateRange(swedish, "2026-01-01", "2026-12-31")).toBe("2026-01-01 till 2026-12-31");
    expect(formatDateRange(english, "2026-01-01", "2026-12-31")).toBe("2026-01-01 to 2026-12-31");
  });

  it("refuses a date that is not one", () => {
    expect(() => formatDateRange(swedish, "2026-01-01", "2026-12-32")).toThrow(FormError);
  });
});

describe("a time and an instant", () => {
  it("is 24 hours in Stockholm's time: 14:05", () => {
    expect(formatTime(new Date("2026-11-01T13:05:00Z"))).toBe("14:05");
    expect(formatTime("2026-07-01T12:05:00Z")).toBe("14:05");
    expect(formatTime("2026-11-01T23:30:00Z")).toBe("00:30");
    expect(formatTime("2026-11-01T11:00:00Z")).toBe("12:00");
  });

  it("gives the date and the time of an instant in Stockholm's time", () => {
    expect(formatInstant("2026-11-01T13:05:00Z")).toBe("2026-11-01 14:05");
    expect(formatInstant(new Date("2026-12-31T23:30:00Z"))).toBe("2027-01-01 00:30");
    expect(formatInstant("2026-03-29T00:59:00Z")).toBe("2026-03-29 01:59");
    expect(formatInstant("2026-03-29T01:00:00Z")).toBe("2026-03-29 03:00");
    expect(formatInstant("2024-02-29T10:00Z")).toBe("2024-02-29 11:00");
    expect(formatInstant("2026-01-01T23:59:59+23:59")).toBe("2026-01-01 01:00");
  });

  // The server writes every instant with toISOString, so with milliseconds.
  it("reads an instant as the API writes it, with milliseconds", () => {
    const written = new Date("2026-11-01T13:05:00.123Z").toISOString();
    expect(written).toBe("2026-11-01T13:05:00.123Z");
    expect(formatInstant(written)).toBe("2026-11-01 14:05");
    expect(formatTime(written)).toBe("14:05");
    expect(formatInstant("2026-11-01T13:05:00.1+01:00")).toBe("2026-11-01 13:05");
  });

  it.each([
    "",
    "today",
    "2026-11-01",
    "2026-11-01T13:05:00",
    // A day, an hour, a minute or an offset that no clock has: never another, real instant.
    "2026-02-31T10:00Z",
    "2026-04-31T10:00Z",
    "2026-02-30T10:00:00Z",
    "2026-02-29T10:00Z",
    "2026-13-01T10:00Z",
    "2026-01-00T10:00Z",
    "2026-01-01T24:00Z",
    "2026-01-01T23:60Z",
    "2026-01-01T10:00:60Z",
    "2026-01-01T10:00+24:00",
    "2026-01-01T10:00+23:60",
    // A second has at most three decimals, as toISOString writes them.
    "2026-11-01T13:05:00.1234Z",
  ])("refuses %j, which is no instant", (instant) => {
    expect(() => formatTime(instant)).toThrow(FormError);
    expect(() => formatInstant(instant)).toThrow(FormError);
  });

  it("refuses a date that is no time", () => {
    expect(() => formatTime(new Date(Number.NaN))).toThrow(FormError);
  });

  // Before 1900 Stockholm's time is its local mean time, whose minutes come
  // from the time zone data, so these rows pin the date and not the minutes.
  it("writes a year of 0001 to 9999 in Stockholm with four digits", () => {
    expect(formatInstant("0001-06-15T12:00:00Z")).toMatch(/^0001-06-15 1[23]:[0-9]{2}$/u);
    expect(formatInstant("0999-06-15T12:00:00Z")).toMatch(/^0999-06-15 1[23]:[0-9]{2}$/u);
    expect(formatInstant("0000-12-31T23:30:00Z")).toMatch(/^0001-01-01 0[01]:[0-9]{2}$/u);
    expect(formatInstant(new Date("0999-06-15T12:00:00Z"))).toMatch(/^0999-06-15 /u);
    expect(formatInstant("9999-12-31T22:30:00Z")).toBe("9999-12-31 23:30");
  });

  it.each([
    ["the year 0000, which Intl writes as the year 1", "0000-06-15T12:00:00Z"],
    ["the year 0000 at the start of the year", "0000-01-01T00:00:00Z"],
    ["the year 10000 in Stockholm", "9999-12-31T23:30:00Z"],
    ["the year 2 before the year 1", new Date(-62198755200000)],
    ["the year 0000 as a date", new Date("0000-06-15T12:00:00Z")],
    ["the last date that Date holds", new Date(8.64e15)],
  ])("refuses %s, outside the years 0001 to 9999 in Stockholm", (_, instant) => {
    expect(() => formatTime(instant)).toThrow(FormError);
    expect(() => formatInstant(instant)).toThrow(FormError);
  });
});

// Kontoaktivitet writes its events in the browser's time zone (issue #148).
describe("an instant in a given time zone", () => {
  it("formatInstant writes the date and the time of a given zone", () => {
    expect(formatInstant("2026-11-01T13:05:00Z", "America/New_York")).toBe("2026-11-01 08:05");
    expect(formatInstant("2026-11-01T23:30:00.123Z", "Asia/Tokyo")).toBe("2026-11-02 08:30");
    expect(formatInstant(new Date("2026-01-01T03:00:00Z"), "America/New_York")).toBe("2025-12-31 22:00");
    expect(formatInstant("2026-06-01T00:00:00Z", "UTC")).toBe("2026-06-01 00:00");
    // Summer time, in a zone that starts it on another day than Stockholm.
    expect(formatInstant("2026-03-15T12:00:00Z", "America/New_York")).toBe("2026-03-15 08:00");
  });

  it("with no zone it stays Stockholm's", () => {
    formatInstant("2026-11-01T13:05:00Z", "America/New_York");
    expect(formatInstant("2026-11-01T13:05:00Z")).toBe("2026-11-01 14:05");
    expect(formatInstant("2026-11-01T13:05:00Z", "Europe/Stockholm")).toBe("2026-11-01 14:05");
    expect(formatTime("2026-11-01T13:05:00Z")).toBe("14:05");
  });

  it("the 0001 to 9999 guard holds in the given zone", () => {
    // The year 10000 in Stockholm, and still 9999 in New York.
    expect(formatInstant("9999-12-31T23:30:00Z", "America/New_York")).toBe("9999-12-31 18:30");
    expect(() => formatInstant("9999-12-31T22:30:00Z", "Asia/Tokyo")).toThrow("outside the years 0001 to 9999 in Asia/Tokyo");
    // The year 1 in Stockholm, and still 1 BC in New York.
    expect(() => formatInstant("0001-01-01T01:00:00Z", "America/New_York")).toThrow(FormError);
    expect(formatInstant("0001-06-15T12:00:00Z", "UTC")).toBe("0001-06-15 12:00");
  });
});

describe("a voucher number", () => {
  it("is the series and the number, no space: A142, and a preview with an asterisk: A143*", () => {
    expect(formatVoucherNumber("A", 142)).toBe("A142");
    expect(formatVoucherNumber("A", 143, { preview: true })).toBe("A143*");
    expect(formatVoucherNumber("LÖN", 7)).toBe("LÖN7");
  });

  it.each([
    ["", 1],
    ["A", 0],
    ["A", 1.5],
    ["a", 1],
    ["A B", 1],
  ] as const)("refuses %j and %s", (series, number) => {
    expect(() => formatVoucherNumber(series, number)).toThrow(FormError);
  });
});
