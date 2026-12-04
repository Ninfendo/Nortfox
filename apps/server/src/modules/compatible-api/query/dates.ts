// SPDX-License-Identifier: AGPL-3.0-only

// The calendar of the compatible query's dates: the proleptic Gregorian
// calendar from year 1, which PostgreSQL also reads. A date with a month
// past 12, a day past its month's last, February 29 of a year that is not a
// leap year, and year 0 are impossible: the query refuses them with 2000302.

/** Whether `year` is a leap year in the Gregorian calendar. */
function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

/** Whether year, month and day name a day of the calendar, from year 1. */
export function isCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1 || month < 1 || month > 12 || day < 1) {
    return false;
  }
  const last = month === 2 && isLeapYear(year) ? 29 : (DAYS[month - 1] ?? 0);
  return day <= last;
}

/** A date of the query's form, YYYY-MM-DD, with its three parts. */
export const DATE_FORM = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;
