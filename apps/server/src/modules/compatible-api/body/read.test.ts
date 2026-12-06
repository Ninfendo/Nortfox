// SPDX-License-Identifier: AGPL-3.0-only

// The reader of a compatible request's body (issue #14, The body; plan
// 2.10; #150): it reads the body's JSON once, with the JSON reader of
// NortFox's own (wire/parse.ts), and the wrapper's check, the fields' names
// and their values all read that one value. JSON.parse never reads it, so
// no body pays for a second parse, whether the checks pass or refuse it.

import { afterEach, describe, expect, it, vi } from "vitest";
import { ExactDecimal } from "../wire/decimal.ts";
import type { BodyRules } from "./fields.ts";
import { readBody } from "./read.ts";

const RULES: BodyRules = {
  wrapper: "TestThing",
  mode: "create",
  fields: {
    Number: { kind: "number", readOnly: true },
    Name: { kind: "text" },
    Amount: { kind: "number", string: true },
  },
};

function post(body: string): Request {
  return new Request("https://nortfox.example/3/testthings", { method: "POST", body });
}

/** The texts that JSON.parse was given. Vitest's own work between two awaits may call it too, so only the body's text counts. */
function parsed(parse: { readonly mock: { readonly calls: readonly (readonly unknown[])[] } }): unknown[] {
  return parse.mock.calls.map(([text]) => text);
}

function refusal(code: number, message: string): unknown {
  return { ok: false, answer: { status: 400, body: { ErrorInformation: { error: 1, message, code } } } };
}

describe("readBody", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reads the body once, never with JSON.parse, and gives its fields' values", async () => {
    const parse = vi.spyOn(JSON, "parse");
    const body = '{"TestThing":{"Name":"Pennor","Amount":125.50}}';
    const read = await readBody(post(body), RULES);
    expect(parsed(parse)).not.toContain(body);
    expect(read).toEqual({
      ok: true,
      value: new Map<string, unknown>([
        ["Name", { kind: "value", value: "Pennor" }],
        ["Amount", { kind: "number", value: ExactDecimal.of(1255n, 1) }],
      ]),
    });
  });

  it.each([
    ["text that is not JSON", '{"TestThing":', refusal(2002115, "Error deserializing JSON: JSON_ERROR_SYNTAX")],
    ["no wrapper", '{"Other":{"Name":"x"}}', refusal(2001392, "Ingen eller felaktig typ av data.")],
    ["an unknown field", '{"TestThing":{"Colour":[1,2]}}', refusal(2001399, "Felaktigt fältnamn (Colour)")],
    ["a read-only field", '{"TestThing":{"Number":1}}', refusal(2000321, "Fältet Number är endast läsbart.")],
    ["a number that is none", '{"TestThing":{"Amount":[1,2]}}', refusal(2000996, "Fältet är av typen float. (Amount)")],
  ])("refuses a body with %s, never with JSON.parse", async (_case, body, answer) => {
    const parse = vi.spyOn(JSON, "parse");
    expect(await readBody(post(body), RULES)).toEqual(answer);
    expect(parsed(parse)).not.toContain(body);
  });
});
