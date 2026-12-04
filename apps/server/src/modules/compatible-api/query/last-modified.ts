// SPDX-License-Identifier: AGPL-3.0-only

// lastmodified (issue #14, lastmodified; plan 2.8, D14). It takes
// YYYY-MM-DD, YYYY-MM-DD HH:MM and YYYY-MM-DD HH:MM:SS, with one space before
// the time: any other form gets 2000734, and an impossible date or time
// 2000302. The value is Swedish local time, Europe/Stockholm, and a date
// alone means midnight. It becomes an instant through Intl, so neither the
// server's time zone nor the database's changes it:
//
// - in the hour that occurs twice when summer time ends, a time means its
//   first occurrence;
// - in the hour that is skipped when summer time starts, a time means the
//   same wall time an hour later, and is taken, never refused, as seen
//   (plan D14).
//
// It maps to the operation's modifiedSince input: a row matches when its
// last change, to the whole second, is at or after the instant. A time
// before the first instant of year 1 is read as that instant. The operation
// takes modifiedSince as ISO text, and such a time's text has the year 0000.
// PostgreSQL refuses that text, though its timestamptz holds the instant as
// a BC date. No row changed before it.

import { CATALOGUE } from "../errors/catalogue.ts";
import { fails, passes, type Step } from "../step.ts";
import { isCalendarDate } from "./dates.ts";

/** The three forms, with the date's parts and the time's. */
const FORM = /^([0-9]{4})-([0-9]{2})-([0-9]{2})(?: ([0-9]{2}):([0-9]{2})(?::([0-9]{2}))?)?$/;

const DAY = 24 * 60 * 60 * 1000;

/** Swedish local time, with the era, so a day before year 1 reads as one. */
const STOCKHOLM = new Intl.DateTimeFormat("en-US", {
  timeZone: "Europe/Stockholm",
  era: "short",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
  hourCycle: "h23",
});

/** The milliseconds of a wall time read as UTC, also for a year before 100. */
function utcMilliseconds(year: number, month: number, day: number, hour: number, minute: number, second: number): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  return date.getTime();
}

/** The first instant of year 1. */
const FIRST_INSTANT = utcMilliseconds(1, 1, 1, 0, 0, 0);

/** How far Swedish local time is ahead of UTC at `instant`, a whole second, in milliseconds. */
function offsetAt(instant: number): number {
  const parts = new Map(STOCKHOLM.formatToParts(instant).map((part) => [part.type, part.value]));
  const number = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.get(type));
  const year = parts.get("era") === "BC" ? 1 - number("year") : number("year");
  return utcMilliseconds(year, number("month"), number("day"), number("hour"), number("minute"), number("second")) - instant;
}

/**
 * The instant of a Swedish wall time: its first occurrence in the hour that
 * occurs twice, and the same wall time an hour later in the hour that is
 * skipped. The offsets a day before and a day after the wall time hold every
 * offset it can have, since Swedish time changes at most once a day.
 */
export function stockholmInstant(year: number, month: number, day: number, hour: number, minute: number, second: number): Date {
  const wall = utcMilliseconds(year, month, day, hour, minute, second);
  const before = offsetAt(wall - DAY);
  const instants = [before, offsetAt(wall + DAY)].map((offset) => wall - offset).filter((instant) => offsetAt(instant) === wall - instant);
  return new Date(instants.length > 0 ? Math.min(...instants) : wall - before);
}

/** lastmodified's instant. */
export function readLastModified(value: string): Step<Date> {
  const parts = FORM.exec(value);
  if (parts === null) {
    return fails(CATALOGUE.badTimestamp);
  }
  // A part that the value leaves out, the time or its seconds, is 0.
  const at = (index: number): number => Number(parts[index] ?? "0");
  const [year, month, day, hour, minute, second] = [at(1), at(2), at(3), at(4), at(5), at(6)];
  if (!isCalendarDate(year, month, day) || hour > 23 || minute > 59 || second > 59) {
    return fails(CATALOGUE.badDate);
  }
  const instant = stockholmInstant(year, month, day, hour, minute, second);
  return passes(new Date(Math.max(instant.getTime(), FIRST_INSTANT)));
}
