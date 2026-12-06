// SPDX-License-Identifier: AGPL-3.0-only

// The money reader: a field of a body that takes a number, such as an amount
// or an exchange rate (issue #14, The body and the money reader; plan 2.10;
// decision 5). It reads the number from its own text, never through a
// float, as an exact decimal within the bounds of plan D51: a JSON number,
// and a string by the same grammar where the field takes one, such as
// "200.50" (check point 12). Anything else that would set the field gets
// 2000996, naming the field: a string that is no number, a number past the
// bounds, or a value of another kind. How an endpoint rounds is the
// endpoint's, and its slice records it.
//
// On a change, as on a write (issue #14, The body 6): API_BLANK clears the
// number; an empty string changes nothing; null is ignored.

import { CATALOGUE } from "../errors/catalogue.ts";
import { fails, passes, type Step } from "../step.ts";
import { ExactDecimal } from "../wire/decimal.ts";
import { JsonNumber } from "../wire/parse.ts";
import type { FieldValue } from "./fields.ts";

/** The text that clears a number or a date. */
export const API_BLANK = "API_BLANK";

/** A number field's value, or undefined when it changes nothing. */
export function readNumberField(field: string, value: unknown, takesString: boolean): Step<FieldValue | undefined> {
  if (value === null || value === "") {
    return passes(undefined);
  }
  if (value === API_BLANK) {
    return passes({ kind: "clear" });
  }
  const text = value instanceof JsonNumber ? value.text : takesString && typeof value === "string" ? value : undefined;
  const decimal = text === undefined ? undefined : ExactDecimal.parse(text);
  return decimal === undefined ? fails(CATALOGUE.notAFloat, { field }) : passes({ kind: "number", value: decimal });
}
