// SPDX-License-Identifier: AGPL-3.0-only

// The readers of three kinds of a body's field (issue #294, The body): a
// whole number, a boolean, and one of a list. Each gives the field's value,
// or undefined when it changes nothing: an empty string and null do, on a
// create as on a change, so a field that the endpoint needs is then missing,
// as if the body had left it out. API_BLANK clears a whole number that may
// be empty, and is a wrong value in every other field here. Any value that
// is not of the kind has its answer:
//
// - a whole number: 2000995, naming the field. A JSON number is read by its
//   value, as a number is everywhere in a body, so 1.0 is 1 and 1e3 is 1000
//   (wire/decimal.ts). A string is digits alone, with or without a sign, as
//   a path id and a whole number of the query are, so "1.0" is none. A
//   number of more than 34 digits is refused too, as one past the bounds of
//   the money reader is, and counted before it is built. Whether a whole
//   number fits the field is the operation's to say.
// - a boolean: 2000134, naming the value. The string "true" is none.
// - one of a list, in its exact letter case: code 0, naming the field, a
//   default until the established answer is seen (issue #294, To check 13).

import { CATALOGUE } from "../errors/catalogue.ts";
import { valueText } from "../errors/value-text.ts";
import { fails, passes, type Step } from "../step.ts";
import { ExactDecimal } from "../wire/decimal.ts";
import { JsonNumber } from "../wire/parse.ts";
import type { FieldValue } from "./fields.ts";
import { API_BLANK } from "./money.ts";

/** Whether a value changes nothing: an empty string and null. */
function changesNothing(value: unknown): boolean {
  return value === "" || value === null;
}

/** A string of digits, with or without a sign. */
const INTEGER = /^-?[0-9]+$/;

/** The zeros before an integer's first other digit, or before its last zero. Apart from INTEGER, so a string is read in one pass each, whatever it holds. */
const LEADING_ZEROS = /^(-?)0+(?=[0-9])/;

/** The text of a whole number by the JSON number grammar, which takes no zero before the digits, or undefined for a value that is neither a JSON number nor a string of digits. */
function numberText(value: unknown): string | undefined {
  if (value instanceof JsonNumber) {
    return value.text;
  }
  return typeof value === "string" && INTEGER.test(value) ? value.replace(LEADING_ZEROS, "$1") : undefined;
}

/** A whole number's field: its exact value. `blankClears` says whether API_BLANK clears it. */
export function readIntegerField(field: string, value: unknown, blankClears: boolean): Step<FieldValue | undefined> {
  if (changesNothing(value)) {
    return passes(undefined);
  }
  if (blankClears && value === API_BLANK) {
    return passes({ kind: "clear" });
  }
  const text = numberText(value);
  const decimal = text === undefined ? undefined : ExactDecimal.parse(text);
  // An exact decimal that is whole has no place after its point.
  return decimal?.scale === 0 ? passes({ kind: "integer", value: decimal.unscaled }) : fails(CATALOGUE.notWhole, { field });
}

/** A boolean's field. */
export function readBooleanField(value: unknown): Step<FieldValue | undefined> {
  if (changesNothing(value)) {
    return passes(undefined);
  }
  return typeof value === "boolean" ? passes({ kind: "boolean", value }) : fails(CATALOGUE.notABoolean, { value: valueText(value) });
}

/** A field that takes one of `values`. */
export function readOneOfField(field: string, value: unknown, values: readonly string[]): Step<FieldValue | undefined> {
  if (changesNothing(value)) {
    return passes(undefined);
  }
  return typeof value === "string" && values.includes(value) ? passes({ kind: "value", value }) : fails(CATALOGUE.missingField, { field });
}
