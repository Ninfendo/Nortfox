// SPDX-License-Identifier: AGPL-3.0-only

// Reads a compatible request's body (plan 2.10; step 8 of request.ts): the
// JSON by a plain parse (wire/read.ts), then its wrapper and its fields'
// names (body/wrapper.ts), then the JSON again with its numbers as text,
// then each field's value (body/fields.ts). The first problem is the
// answer. The checks of the wrapper and the names read no number, so they
// run on the plain parse, which costs about a fiftieth of the one that
// keeps each number's text; a body that they refuse never pays for that
// one. The same text gives the same shape, so the wrapper's check passes
// again on the second value, and gives its fields.

import type { Step } from "../step.ts";
import { exactValue, readJsonBody } from "../wire/read.ts";
import { readFields, type BodyRules, type BodyValues } from "./fields.ts";
import { wrappedFields } from "./wrapper.ts";

/** The fields that the request's body sets or clears, or the answer of its first problem. */
export async function readBody(request: Request, rules: BodyRules): Promise<Step<BodyValues>> {
  const json = await readJsonBody(request);
  if (!json.ok) {
    return json;
  }
  const checked = wrappedFields(json.value.plain, rules);
  const exact = checked.ok ? exactValue(json.value) : checked;
  const fields = exact.ok ? wrappedFields(exact.value, rules) : exact;
  return fields.ok ? readFields(fields.value, rules) : fields;
}
