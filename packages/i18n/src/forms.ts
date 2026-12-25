// SPDX-License-Identifier: AGPL-3.0-only

// The other display forms of docs/design/rules.md, section 1 (issue #13):
// an exchange rate with four decimals, a percent with a space before %, an
// account without grouping, an organisation number with the hyphen after
// six digits, an ISO date, a period (2026-11), a range with the word "till",
// a 24-hour time, an instant in Stockholm's time or in a time zone given (of
// the years 0001 to 9999, in four digits), and a voucher number such as
// A142, with an asterisk on a preview (A143*). A number's decimal sign
// follows Talformat; every other form is the same in both. Each takes the
// value as the API gives it, and refuses one of another form. Files and
// exports never call these forms.

import { DECIMAL_SIGNS } from "./amount.ts";
import type { NumberForm } from "./number-form.ts";
import type { Translator } from "./translate.ts";

/** Thrown when a value does not have the form that its display takes. */
export class FormError extends Error {
  override readonly name = "FormError";
}

/** A decimal as the API writes one: digits, then a point and decimals. */
const DECIMAL = /^(-?)(0|[1-9][0-9]*)(?:\.([0-9]+))?$/u;

/** The decimals an exchange rate shows. */
const RATE_DECIMALS = 4;

/** An exchange rate, a decimal of at most four decimals such as "11.4586", with four decimals: 11,4586. */
export function formatRate(rate: string, form: NumberForm): string {
  const match = DECIMAL.exec(rate);
  const notARate = new FormError(`"${rate}" is not an exchange rate: a decimal of 0 or more such as "11.4586", with at most four decimals.`);
  if (match === null) {
    throw notARate;
  }
  const [, sign, whole, fraction = ""] = match as unknown as [string, string, string, string | undefined];
  if (sign !== "" || fraction.length > RATE_DECIMALS) {
    throw notARate;
  }
  return `${whole}${DECIMAL_SIGNS[form]}${fraction.padEnd(RATE_DECIMALS, "0")}`;
}

/** The space before %, the plain space, as between an amount's thousands (amount.ts). */
const PERCENT_SPACE = "\u0020";

/** A percent, a decimal such as "25" or "12.5", with a space before %: 25 %, 12,5 %. */
export function formatPercent(value: string, form: NumberForm): string {
  const match = DECIMAL.exec(value);
  if (match === null) {
    throw new FormError(`"${value}" is not a percent: a decimal such as "25" or "12.5".`);
  }
  const [, sign, whole, fraction] = match as unknown as [string, string, string, string | undefined];
  return `${sign}${whole}${fraction === undefined ? "" : `${DECIMAL_SIGNS[form]}${fraction}`}${PERCENT_SPACE}%`;
}

/** An account's number, with no grouping: 1930. */
export function formatAccount(account: number): string {
  if (!Number.isSafeInteger(account) || account < 0) {
    throw new FormError(`${String(account)} is not an account's number: a whole number of 0 or more.`);
  }
  return String(account);
}

/** An organisation number of ten digits, with or without its hyphen. */
const ORGANISATION_NUMBER = /^([0-9]{6})-?([0-9]{4})$/u;

/** An organisation number, with the hyphen after six digits: 556812-4471. */
export function formatOrganisationNumber(number: string): string {
  const match = ORGANISATION_NUMBER.exec(number);
  if (match === null) {
    throw new FormError(`"${number}" is not an organisation number: ten digits, with or without the hyphen after six.`);
  }
  const [, first, last] = match as unknown as [string, string, string];
  return `${first}-${last}`;
}

/** A date or a month in ISO 8601: the year, the month and, for a date, the day. */
const CALENDAR = /^([0-9]{4})-([0-9]{2})(?:-([0-9]{2}))?$/u;

/** The days of each month of `year`. */
function daysIn(year: number, month: number): number {
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
}

/** The year, the month and the day, if any, of a calendar text that is one; undefined for any other. */
function calendarOf(text: string): { readonly year: string; readonly month: string; readonly day: string | undefined } | undefined {
  const match = CALENDAR.exec(text);
  if (match === null) {
    return undefined;
  }
  const [, year, month, day] = match as unknown as [string, string, string, string | undefined];
  const days = daysIn(Number(year), Number(month));
  return days === 0 || (day !== undefined && (Number(day) < 1 || Number(day) > days)) ? undefined : { year, month, day };
}

/** A date, ISO 8601, always: 2026-11-01. */
export function formatDate(date: string): string {
  const found = calendarOf(date);
  if (found?.day === undefined) {
    throw new FormError(`"${date}" is not a date: ISO 8601, such as 2026-11-01.`);
  }
  return date;
}

/** A period, the year and the month, from a month or a date: 2026-11. */
export function formatPeriod(period: string): string {
  const found = calendarOf(period);
  if (found === undefined) {
    throw new FormError(`"${period}" is not a period: a month such as 2026-11, or a date.`);
  }
  return `${found.year}-${found.month}`;
}

/** A range of dates, with the word "till" in Swedish, never a dash: 2026-01-01 till 2026-12-31. */
export function formatDateRange(texts: Translator, from: string, to: string): string {
  return texts.t("form.date-range", { from: formatDate(from), to: formatDate(to) });
}

/**
 * An instant as the API writes one: a date, a time and its offset from UTC.
 * The hour is 00 to 23, a minute and a second 00 to 59, and the date a day
 * of its month (calendarOf), since Date rolls an impossible one over into
 * another, real instant: 2026-02-31 would show as 2026-03-03.
 */
const INSTANT = /^([0-9]{4}-[0-9]{2}-[0-9]{2})T(?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9](?:\.[0-9]{1,3})?)?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])$/u;

/** A text that is an instant with a day of its month. */
function isInstant(text: string): boolean {
  const date = INSTANT.exec(text)?.[1];
  return date !== undefined && calendarOf(date)?.day !== undefined;
}

/** The time zone of an instant that no other one is given for. */
const STOCKHOLM = "Europe/Stockholm";

/** The clocks that have been read, by their time zone: making one costs far more than reading it. */
const clocks = new Map<string, Intl.DateTimeFormat>();

/**
 * The clock of a time zone: the era, the date and the time of an instant
 * there, 24 hours. Intl writes the year with no padding and counts the
 * years before 1 back from 1 in an era of their own, so 0000 (1 BC) would
 * show as the year 1 without the era.
 */
function clockOf(zone: string): Intl.DateTimeFormat {
  const clock =
    clocks.get(zone) ??
    new Intl.DateTimeFormat("sv-SE", {
      timeZone: zone,
      era: "short",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  clocks.set(zone, clock);
  return clock;
}

/** The parts of a date in a time zone, by their type. */
type InstantParts = Readonly<Record<"era" | "year" | "month" | "day" | "hour" | "minute", string>>;

/** The parts of `date` in a time zone, as its clock writes them. */
function partsOf(date: Date, zone: string): InstantParts {
  return Object.fromEntries(
    clockOf(zone)
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  ) as InstantParts;
}

/** The era of the years from 1 on, as every clock writes it. */
const COMMON_ERA = partsOf(new Date(0), STOCKHOLM).era;

/** The last year that ISO 8601's four digits write. */
const LAST_YEAR = 9999;

/**
 * The parts of an instant in a time zone, with the year in four digits. An
 * instant whose year there is outside 0001 to 9999 is refused: four digits
 * cannot write it, and the year 0000 would show as 1.
 */
function instantParts(instant: Date | string, zone: string): InstantParts {
  const date = typeof instant === "string" && isInstant(instant) ? new Date(instant) : instant;
  const shown = typeof instant === "string" ? `"${instant}"` : "The date";
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new FormError(`${shown} is not an instant: a date and a time with its offset from UTC, such as 2026-11-01T13:05:00Z.`);
  }
  const parts = partsOf(date, zone);
  if (parts.era !== COMMON_ERA || Number(parts.year) > LAST_YEAR) {
    throw new FormError(`${shown} is an instant outside the years 0001 to 9999 in ${zone}.`);
  }
  return { ...parts, year: parts.year.padStart(4, "0") };
}

/** The time of an instant in Stockholm, 24 hours: 14:05. */
export function formatTime(instant: Date | string): string {
  const parts = instantParts(instant, STOCKHOLM);
  return `${parts.hour}:${parts.minute}`;
}

/** The date and the time of an instant, in Stockholm or in the time zone given, such as the browser's: 2026-11-01 14:05. */
export function formatInstant(instant: Date | string, zone = STOCKHOLM): string {
  const parts = instantParts(instant, zone);
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

/** A voucher series' code: 1 to 10 digits and capital letters A to Ö, as the ledger takes it. */
const SERIES = /^[0-9A-ZÅÄÖ]{1,10}$/u;

/** A voucher number: the series and the number, with no space, A142, and a preview's asterisk, A143*. */
export function formatVoucherNumber(series: string, number: number, options: { readonly preview?: boolean } = {}): string {
  if (!SERIES.test(series) || !Number.isSafeInteger(number) || number < 1) {
    throw new FormError(`"${series}" and ${String(number)} are not a voucher number: a series code of 1 to 10 digits and capital letters, and a whole number of 1 or more.`);
  }
  return `${series}${String(number)}${options.preview === true ? "*" : ""}`;
}
