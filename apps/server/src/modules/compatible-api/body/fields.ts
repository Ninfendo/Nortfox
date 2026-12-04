// SPDX-License-Identifier: AGPL-3.0-only

// The fields of a compatible request's body (issue #14, The body; plan
// 2.10). A route names its body's wrapper, such as Voucher, and its fields
// in the order of the endpoint's read answer, each a text, a number or a
// date, and read-only or not. The reader gives each field that the body
// sets or clears; a field left out, or one whose value changes nothing, is
// absent, so it stays as it is. On a change, as on a write:
//
// - a text: an empty string changes nothing; null clears it; any other
//   value is the endpoint's to check;
// - a number: the money reader (body/money.ts): API_BLANK clears it; an
//   empty string and null change nothing;
// - a date: API_BLANK clears it; an empty string and null change nothing;
//   any other value is the endpoint's to check.
//
// The route's mapper turns them into the operation's input, so the
// operation checks each value as it does on /v1.

import { passes, type Step } from "../step.ts";
import type { ExactDecimal } from "../wire/decimal.ts";
import { API_BLANK, readNumberField } from "./money.ts";

export type FieldKind = "text" | "number" | "date";

/** A field of a body. */
export interface FieldRule {
  readonly kind: FieldKind;
  /** A number field that takes a number written as a string too, such as "200.50". */
  readonly string?: boolean;
  /** A field of the read answer that a request may not write. */
  readonly readOnly?: boolean;
}

/** The body a route reads. */
export interface BodyRules {
  /** The wrapper object's key, such as Voucher. */
  readonly wrapper: string;
  /** The fields, by their established names, in the order of the endpoint's read answer. */
  readonly fields: Readonly<Record<string, FieldRule>>;
  /** Whether the request makes a thing, where a read-only field gets 2000321, or changes one, 2000320. */
  readonly mode: "create" | "change";
}

/** A field that the body sets or clears: a text's or a date's value as sent, a number, or nothing. */
export type FieldValue = { readonly kind: "value"; readonly value: unknown } | { readonly kind: "number"; readonly value: ExactDecimal } | { readonly kind: "clear" };

/** The fields that a body sets or clears, by their established names. */
export type BodyValues = ReadonlyMap<string, FieldValue>;

/** A text's or a date's value, or undefined when it changes nothing. */
function readOtherField(kind: "text" | "date", value: unknown): FieldValue | undefined {
  if (value === "") {
    return undefined;
  }
  if (value === null) {
    return kind === "text" ? { kind: "clear" } : undefined;
  }
  return kind === "date" && value === API_BLANK ? { kind: "clear" } : { kind: "value", value };
}

/**
 * The fields that `fields`, the wrapper's checked fields, set or clear, read
 * in the order of the read answer, so a body with two numbers that are none
 * gets 2000996 for the first in that order.
 */
export function readFields(fields: Readonly<Record<string, unknown>>, rules: BodyRules): Step<BodyValues> {
  const values = new Map<string, FieldValue>();
  for (const [name, rule] of Object.entries(rules.fields)) {
    if (!Object.hasOwn(fields, name)) {
      continue;
    }
    const value = fields[name];
    if (rule.kind === "number") {
      const read = readNumberField(name, value, rule.string ?? false);
      if (!read.ok) {
        return read;
      }
      if (read.value !== undefined) {
        values.set(name, read.value);
      }
      continue;
    }
    const read = readOtherField(rule.kind, value);
    if (read !== undefined) {
      values.set(name, read);
    }
  }
  return passes(values);
}
