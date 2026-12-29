// SPDX-License-Identifier: AGPL-3.0-only

// The fields of a compatible request's body (issue #14, The body; plan
// 2.10). A route names its body's wrapper, such as Voucher, and its fields
// in the order of the endpoint's read answer, each of one kind, and
// read-only or not. The reader gives each field that the body
// sets or clears; a field left out, or one whose value changes nothing, is
// absent, so it stays as it is. On a change, as on a write:
//
// - a text: an empty string changes nothing; null clears it, and API_BLANK
//   too where the route says so; any other value is the endpoint's to check;
// - a number: the money reader (body/money.ts): API_BLANK clears it; an
//   empty string and null change nothing;
// - a date: API_BLANK clears it; an empty string and null change nothing;
//   any other value is the endpoint's to check;
// - a whole number, a boolean and one of a list (body/kinds.ts): an empty
//   string and null change nothing; API_BLANK clears a whole number where
//   the route says so, and is a wrong value in the others.
//
// The route's mapper turns them into the operation's input, so the
// operation checks each value as it does on /v1.

import { passes, type Step } from "../step.ts";
import type { ExactDecimal } from "../wire/decimal.ts";
import { readBooleanField, readIntegerField, readOneOfField } from "./kinds.ts";
import { API_BLANK, readNumberField } from "./money.ts";

/** What a field of a body takes. */
type FieldKind =
  | { readonly kind: "text"; /** API_BLANK clears it, as null does. */ readonly blankClears?: boolean }
  | { readonly kind: "number"; /** It takes a number written as a string too, such as "200.50". */ readonly string?: boolean }
  | { readonly kind: "date" }
  | { readonly kind: "integer"; /** API_BLANK clears it. */ readonly blankClears?: boolean }
  | { readonly kind: "boolean" }
  | { readonly kind: "one-of"; /** The values it takes, each in its exact letter case. */ readonly values: readonly string[] };

/** A field of a body. */
export type FieldRule = FieldKind & {
  /** A field of the read answer that a request may not write. */
  readonly readOnly?: boolean;
};

/** The body a route reads. */
export interface BodyRules {
  /** The wrapper object's key, such as Voucher. */
  readonly wrapper: string;
  /** The fields, by their established names, in the order of the endpoint's read answer. */
  readonly fields: Readonly<Record<string, FieldRule>>;
  /** Whether the request makes a thing, where a read-only field gets 2000321, or changes one, 2000320. */
  readonly mode: "create" | "change";
}

/** A field that the body sets or clears: a text's or a date's value as sent, or one of a list; a number; a whole number; a boolean; or nothing. */
export type FieldValue =
  | { readonly kind: "value"; readonly value: unknown }
  | { readonly kind: "number"; readonly value: ExactDecimal }
  | { readonly kind: "integer"; readonly value: bigint }
  | { readonly kind: "boolean"; readonly value: boolean }
  | { readonly kind: "clear" };

/** The fields that a body sets or clears, by their established names. */
export type BodyValues = ReadonlyMap<string, FieldValue>;

/** A text's or a date's value, or undefined when it changes nothing. */
function readOtherField(value: unknown, nullClears: boolean, blankClears: boolean): FieldValue | undefined {
  if (value === "") {
    return undefined;
  }
  if (value === null) {
    return nullClears ? { kind: "clear" } : undefined;
  }
  return blankClears && value === API_BLANK ? { kind: "clear" } : { kind: "value", value };
}

/** A field's value by its rule, undefined when it changes nothing, or the answer of a value that is not of its kind. */
function readField(name: string, value: unknown, rule: FieldRule): Step<FieldValue | undefined> {
  switch (rule.kind) {
    case "text":
      return passes(readOtherField(value, true, rule.blankClears ?? false));
    case "date":
      return passes(readOtherField(value, false, true));
    case "number":
      return readNumberField(name, value, rule.string ?? false);
    case "integer":
      return readIntegerField(name, value, rule.blankClears ?? false);
    case "boolean":
      return readBooleanField(value);
    case "one-of":
      return readOneOfField(name, value, rule.values);
  }
}

/**
 * The fields that `fields`, the wrapper's checked fields, set or clear, read
 * in the order of the read answer, so a body with two values of the wrong
 * kind gets the answer of the first in that order.
 */
export function readFields(fields: Readonly<Record<string, unknown>>, rules: BodyRules): Step<BodyValues> {
  const values = new Map<string, FieldValue>();
  for (const [name, rule] of Object.entries(rules.fields)) {
    if (!Object.hasOwn(fields, name)) {
      continue;
    }
    const read = readField(name, fields[name], rule);
    if (!read.ok) {
      return read;
    }
    if (read.value !== undefined) {
      values.set(name, read.value);
    }
  }
  return passes(values);
}
