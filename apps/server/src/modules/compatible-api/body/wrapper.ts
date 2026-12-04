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
//    endpoint's read answer, whatever it holds.
//
// Objects are read with Object.hasOwn and Object.keys, never by spreading,
// so a key __proto__ is just a key, and an unknown one.

import { CATALOGUE } from "../errors/catalogue.ts";
import { fails, passes, type Step } from "../step.ts";
import type { BodyRules } from "./fields.ts";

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
  const readOnly = Object.entries(rules.fields).find(([name, rule]) => rule.readOnly === true && Object.hasOwn(fields, name));
  if (readOnly !== undefined) {
    return fails(rules.mode === "create" ? CATALOGUE.readOnlyOnCreate : CATALOGUE.readOnlyOnChange, { field: readOnly[0] });
  }
  return passes(fields);
}
