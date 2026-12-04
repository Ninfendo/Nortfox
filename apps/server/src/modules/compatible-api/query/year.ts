// SPDX-License-Identifier: AGPL-3.0-only

// The fiscal year of a compatible request (issue #14, The fiscal year;
// plan 2.8, D13, D52).
//
// The values, checked after lastmodified:
//
// - financialyeardate takes YYYY-MM-DD. Eight digits, a date without its
//   dashes such as 20260615, get 2000690, as seen; any other value that is
//   not such a date gets 2000302. When it comes, financialyear is not read
//   at all.
// - Otherwise financialyear is the year's Id, its number in the company: an
//   integer, else 2000647. One past PostgreSQL's integer, either way, gets
//   1000029, as seen for 11 digits, and never reaches the database.
//
// The existence, a step of its own after every value (request.ts), in a
// short read transaction in the request's company: a number with no year,
// 0 included, gets 2000689; a date in no year 2001415. A date on a year's
// first or last day picks that year. The year maps to the operation's
// input. With neither name, the reader names no year, and the operation
// decides.
//
// A per-year item's @url is an absolute URL on the install's own origin,
// and ends with ?financialyear=<Id>, also when the request named no year.

import type { Queryable } from "../../../db/database.ts";
import { CATALOGUE } from "../errors/catalogue.ts";
import { fails, passes, type Step } from "../step.ts";
import { DATE_FORM, isCalendarDate } from "./dates.ts";

/** The year that a request names: by a date in it, or by its number. */
export type YearAsked = { readonly kind: "date"; readonly date: string } | { readonly kind: "number"; readonly number: number };

/** A fiscal year of the company: its id, and its number, which the established API calls its Id. */
export interface FiscalYearFound {
  readonly id: string;
  readonly number: number;
}

/** A date without its dashes. */
const DIGITS_ONLY = /^[0-9]{8}$/;

const INTEGER = /^-?[0-9]+$/;

/** PostgreSQL's integer. */
const INTEGER_MIN = -(2 ** 31);
const INTEGER_MAX = 2 ** 31 - 1;

/** The most digits that an integer's value has: 2147483647 has 10. */
const INTEGER_DIGITS = 10;

/** financialyeardate's date. */
function readYearDate(value: string): Step<YearAsked> {
  if (DIGITS_ONLY.test(value)) {
    return fails(CATALOGUE.yearDateForm);
  }
  const parts = DATE_FORM.exec(value);
  if (parts === null || !isCalendarDate(Number(parts[1]), Number(parts[2]), Number(parts[3]))) {
    return fails(CATALOGUE.badDate);
  }
  return passes({ kind: "date", date: value });
}

/** financialyear's number. Its digits are counted before it is read. */
function readYearNumber(value: string): Step<YearAsked> {
  if (!INTEGER.test(value)) {
    return fails(CATALOGUE.yearNotNumeric);
  }
  const digits = value.replace(/^-?0*/, "");
  const number = Number(value);
  if (digits.length > INTEGER_DIGITS || number < INTEGER_MIN || number > INTEGER_MAX) {
    return fails(CATALOGUE.internalError);
  }
  return passes({ kind: "number", number });
}

/** The year that the query names, from the names that the route reads, or undefined when it names none. */
export function readYearAsked(query: ReadonlyMap<string, string>, names: readonly string[]): Step<YearAsked | undefined> {
  const date = names.includes("financialyeardate") ? query.get("financialyeardate") : undefined;
  if (date !== undefined) {
    return readYearDate(date);
  }
  const number = names.includes("financialyear") ? query.get("financialyear") : undefined;
  return number === undefined ? passes(undefined) : readYearNumber(number);
}

/** The year that holds a date, its first and last day included. */
const YEAR_BY_DATE = "SELECT id, year_number AS number FROM ledger.fiscal_years WHERE $1::date BETWEEN from_date AND to_date";

/** The year of a number. */
const YEAR_BY_NUMBER = "SELECT id, year_number AS number FROM ledger.fiscal_years WHERE year_number = $1";

/** The company's year that `asked` names, in the request's transaction, which row level security keeps to the company. */
export async function findYear(tx: Queryable, asked: YearAsked): Promise<Step<FiscalYearFound>> {
  const [statement, value, missing] = asked.kind === "date" ? [YEAR_BY_DATE, asked.date, CATALOGUE.noYearForDate] : [YEAR_BY_NUMBER, asked.number, CATALOGUE.yearNotFound];
  const found = await tx.query<FiscalYearFound>(statement, [value]);
  const [year] = found.rows;
  return year === undefined ? fails(missing) : passes(year);
}

/** The @url of an item of a fiscal year: the install's origin, the item's path, and ?financialyear= with the year's Id. */
export function itemUrl(origin: string, path: string, yearNumber: number): string {
  return `${origin}${path}?financialyear=${String(yearNumber)}`;
}
