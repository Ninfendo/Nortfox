// SPDX-License-Identifier: AGPL-3.0-only

// The calendar of the compatible query's dates: the proleptic Gregorian
// calendar from year 1, which PostgreSQL also reads. A date with a month
// past 12, a day past its month's last, February 29 of a year that is not a
// leap year, and year 0 are impossible: the query refuses them with 2000302.

/** Whether `year` is a leap year in the Gregorian calendar. */
function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

/** The months of 30 days. */
const THIRTY_DAYS: readonly number[] = [4, 6, 9, 11];

/** The last day of a month of a year. */
function lastDay(year: number, month: number): number {
  if (month === 2) {
    return isLeapYear(year) ? 29 : 28;
  }
  return THIRTY_DAYS.includes(month) ? 30 : 31;
}

/** Whether year, month and day name a day of the calendar, from year 1. */
export function isCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1 || month < 1 || month > 12 || day < 1) {
    return false;
  }
  return day <= lastDay(year, month);
}

/** A date of the query's form, YYYY-MM-DD, with its three parts. */
export const DATE_FORM = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;
