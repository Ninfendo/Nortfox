// SPDX-License-Identifier: AGPL-3.0-only

// The wrapper of a compatible request's body (issue #14, The body 5; plan
// 2.10), checked in this order:
//
// 1. An empty body, or one that is not an object with exactly the route's
//    wrapper, whose value is an object, gets 2001392.
// 2. A field that the route does not name, in the body's order, gets
//    2001399, naming it. Names are case-sensitive.
// 3. A read-only field gets 2000321 when the request makes a thing and
//    2000320 when it changes one, naming the first in the order of the
//    endpoint's read answer, whatever it holds. Only a value that the route
//    names as neutral for the field passes, as a client sends it back from a
//    read: the number 0, null or an empty list. It changes nothing.
//
// Objects are read with Object.hasOwn and Object.keys, never by spreading,
// so a key __proto__ is just a key, and an unknown one.

import { CATALOGUE } from "../errors/catalogue.ts";
import { fails, passes, type Step } from "../step.ts";
import { ExactDecimal } from "../wire/decimal.ts";
import { JsonNumber } from "../wire/parse.ts";
import type { BodyRules, FieldRule } from "./fields.ts";

/** A value that a read-only field may hold in a body: the JSON number 0 in any form, such as 0.00, but no string; null; or an empty list. */
export type NeutralValue = "zero" | "null" | "empty-list";

const NEUTRAL: Readonly<Record<NeutralValue, (value: unknown) => boolean>> = {
  zero: (value) => value instanceof JsonNumber && ExactDecimal.parse(value.text)?.unscaled === 0n,
  null: (value) => value === null,
  "empty-list": (value) => Array.isArray(value) && value.length === 0,
};

/** Whether `rule` refuses `value` as one that a request may not write. */
function refusesWrite(rule: FieldRule, value: unknown): boolean {
  if (rule.readOnly !== true) {
    return false;
  }
  const neutral = "neutral" in rule ? (rule.neutral ?? []) : [];
  return !neutral.some((name) => NEUTRAL[name](value));
}

/** A plain JSON object: neither null nor an array, nor a number's text. */
function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

/** The fields inside the body's wrapper, once the three checks pass. */
export function wrappedFields(json: unknown, rules: BodyRules): Step<Readonly<Record<string, unknown>>> {
  if (!isObject(json) || Object.keys(json).length !== 1 || !Object.hasOwn(json, rules.wrapper)) {
    return fails(CATALOGUE.noData);
  }
  const fields = json[rules.wrapper];
  if (!isObject(fields)) {
    return fails(CATALOGUE.noData);
  }
  const unknown = Object.keys(fields).find((name) => !Object.hasOwn(rules.fields, name));
  if (unknown !== undefined) {
    return fails(CATALOGUE.unknownField, { field: unknown });
  }
  const readOnly = Object.entries(rules.fields).find(([name, rule]) => Object.hasOwn(fields, name) && refusesWrite(rule, fields[name]));
  if (readOnly !== undefined) {
    return fails(rules.mode === "create" ? CATALOGUE.readOnlyOnCreate : CATALOGUE.readOnlyOnChange, { field: readOnly[0] });
  }
  return passes(fields);
}
