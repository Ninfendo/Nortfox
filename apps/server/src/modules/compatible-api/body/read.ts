// SPDX-License-Identifier: AGPL-3.0-only

// Reads a compatible request's body (plan 2.10; step 8 of request.ts): its
// JSON, read once with each number as its own text (wire/read.ts), then its
// wrapper and its fields' names (body/wrapper.ts), then each field's value
// (body/fields.ts), all on that one value. The first problem is the answer.
// The JSON reader costs a small multiple of a plain parse (#150), so a body
// costs about the same whether the checks refuse it or not.

import type { Step } from "../step.ts";
import { readJsonBody } from "../wire/read.ts";
import { readFields, type BodyRules, type BodyValues, type PathNumbers } from "./fields.ts";
import { wrappedFields } from "./wrapper.ts";

/** The fields that the request's body sets or clears, or the answer of its first problem. `ids` are the path's, which a key field must match. */
export async function readBody(request: Request, rules: BodyRules, ids?: PathNumbers): Promise<Step<BodyValues>> {
  const json = await readJsonBody(request);
  const fields = json.ok ? wrappedFields(json.value, rules) : json;
  return fields.ok ? readFields(fields.value, rules, ids) : fields;
}
