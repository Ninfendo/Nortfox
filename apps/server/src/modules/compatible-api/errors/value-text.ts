// SPDX-License-Identifier: AGPL-3.0-only

// The text of a value of a body in an error's message, such as 2000359's: a
// text as it is, a number by its own text as sent, true, false and null by
// their names, and a list or an object by its kind alone, array or object.
// What the established API writes for the last two was not seen, and a value
// may be nested 100,000 deep (wire/parse.ts), which JSON.stringify cannot
// write.

import { JsonNumber } from "../wire/parse.ts";

/** `value`, one of a body that wire/parse.ts read, as a message names it. */
export function valueText(value: unknown): string {
  if (value instanceof JsonNumber) {
    return value.text;
  }
  if (typeof value === "object" && value !== null) {
    return Array.isArray(value) ? "array" : "object";
  }
  return String(value);
}
