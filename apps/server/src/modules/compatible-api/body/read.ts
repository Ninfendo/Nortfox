// SPDX-License-Identifier: AGPL-3.0-only

// Reads a compatible request's body (plan 2.10; step 8 of request.ts): the
// JSON with its numbers as text (wire/read.ts), then its wrapper and its
// fields' names (body/wrapper.ts), then each field's value
// (body/fields.ts). The first problem is the answer.

import type { Step } from "../step.ts";
import { readJsonBody } from "../wire/read.ts";
import { readFields, type BodyRules, type BodyValues } from "./fields.ts";
import { wrappedFields } from "./wrapper.ts";

/** The fields that the request's body sets or clears, or the answer of its first problem. */
export async function readBody(request: Request, rules: BodyRules): Promise<Step<BodyValues>> {
  const json = await readJsonBody(request);
  if (!json.ok) {
    return json;
  }
  const fields = wrappedFields(json.value, rules);
  return fields.ok ? readFields(fields.value, rules) : fields;
}
