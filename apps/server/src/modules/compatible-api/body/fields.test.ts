// SPDX-License-Identifier: AGPL-3.0-only

// The fields of a body as the reader gives them (issue #14, The body 2 to
// 6; plan 2.10): each field that the body sets or clears, by its kind. A
// field left out, or one whose value changes nothing, is absent. A number
// field reads a JSON number, and a string only where it takes one; the
// first number that is none, in the read answer's order, gets 2000996,
// naming it. clearing.test.ts and money.test.ts show the same through a
// test-only write.

import { describe, expect, it } from "vitest";
import { ExactDecimal } from "../wire/decimal.ts";
import { JsonNumber } from "../wire/parse.ts";
import { readFields, type BodyRules } from "./fields.ts";

const RULES: BodyRules = {
  wrapper: "TestThing",
  mode: "change",
  fields: {
    Name: { kind: "text" },
    Count: { kind: "number" },
    Amount: { kind: "number", string: true },
    Date: { kind: "date" },
  },
};

function read(fields: Readonly<Record<string, unknown>>): unknown {
  const result = readFields(fields, RULES);
  return result.ok ? Object.fromEntries(result.value) : result;
}

function notAFloat(field: string): unknown {
  return { ok: false, answer: { status: 400, body: { ErrorInformation: { error: 1, message: `Fältet är av typen float. (${field})`, code: 2000996 } } } };
}

describe("readFields", () => {
  it("gives a text as sent, clears it with null, and changes nothing for an empty string", () => {
    expect(read({ Name: "Pennor" })).toEqual({ Name: { kind: "value", value: "Pennor" } });
    expect(read({ Name: null })).toEqual({ Name: { kind: "clear" } });
    expect(read({ Name: "" })).toEqual({});
    expect(read({ Name: "API_BLANK" })).toEqual({ Name: { kind: "value", value: "API_BLANK" } });
    // Any other value is the endpoint's to check.
    expect(read({ Name: new JsonNumber("5") })).toEqual({ Name: { kind: "value", value: new JsonNumber("5") } });
  });

  it("gives a date as sent, clears it with API_BLANK, and changes nothing for null and an empty string", () => {
    expect(read({ Date: "2090-04-01" })).toEqual({ Date: { kind: "value", value: "2090-04-01" } });
    expect(read({ Date: "API_BLANK" })).toEqual({ Date: { kind: "clear" } });
    expect(read({ Date: null })).toEqual({});
    expect(read({ Date: "" })).toEqual({});
  });

  it("reads a number exactly, clears it with API_BLANK, and changes nothing for null and an empty string", () => {
    expect(read({ Count: new JsonNumber("12.50") })).toEqual({ Count: { kind: "number", value: ExactDecimal.of(125n, 1) } });
    expect(read({ Count: "API_BLANK" })).toEqual({ Count: { kind: "clear" } });
    expect(read({ Count: null, Amount: "" })).toEqual({});
  });

  it("takes a number as a string only in a field that takes one", () => {
    expect(read({ Amount: "200.50" })).toEqual({ Amount: { kind: "number", value: ExactDecimal.of(2005n, 1) } });
    expect(read({ Count: "200.50" })).toEqual(notAFloat("Count"));
  });

  it("refuses a number field that holds no number with 2000996, naming the first in the read answer's order", () => {
    expect(read({ Amount: "abc", Count: true })).toEqual(notAFloat("Count"));
    expect(read({ Count: [1] })).toEqual(notAFloat("Count"));
    expect(read({ Count: {} })).toEqual(notAFloat("Count"));
  });
});
