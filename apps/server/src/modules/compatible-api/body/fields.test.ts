// SPDX-License-Identifier: AGPL-3.0-only

// The fields of a body as the reader gives them (issue #14, The body 2 to
// 6; plan 2.10): each field that the body sets or clears, by its kind. A
// field left out, or one whose value changes nothing, is absent. A number
// field reads a JSON number, and a string only where it takes one; the
// first number that is none, in the read answer's order, gets 2000996,
// naming it. clearing.test.ts and money.test.ts show the same through a
// test-only write. The kinds that slice 3a adds (issue #294, The body): a
// whole number, else 2000995; a boolean, else 2000134; one of a list, else
// code 0; and a text that API_BLANK clears too. A key field takes the
// number that the path has, and changes nothing. kinds.test.ts shows them
// through the test-only cards.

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

function refusal(code: number, message: string): unknown {
  return { ok: false, answer: { status: 400, body: { ErrorInformation: { error: 1, message, code } } } };
}

function notAFloat(field: string): unknown {
  return refusal(2000996, `Fältet är av typen float. (${field})`);
}

/** The kinds of an account's fields. */
const ACCOUNT_RULES: BodyRules = {
  wrapper: "TestCard",
  mode: "change",
  fields: {
    Active: { kind: "boolean" },
    Number: { kind: "integer" },
    Rule: { kind: "one-of", values: ["ALLOWED", "MANDATORY", "NOTALLOWED"] },
    SRU: { kind: "integer", blankClears: true },
    VATCode: { kind: "text", blankClears: true },
  },
};

function readAccount(fields: Readonly<Record<string, unknown>>): unknown {
  const result = readFields(fields, ACCOUNT_RULES);
  return result.ok ? Object.fromEntries(result.value) : result;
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

describe("a whole number's field", () => {
  it.each<[string, unknown, bigint]>([
    ["1097", new JsonNumber("1097"), 1097n],
    ["-5", new JsonNumber("-5"), -5n],
    ["0", new JsonNumber("0"), 0n],
    ["-0", new JsonNumber("-0"), 0n],
    ["1.0, whose value is whole", new JsonNumber("1.0"), 1n],
    ["1097.00", new JsonNumber("1097.00"), 1097n],
    ["1e3", new JsonNumber("1e3"), 1000n],
    ["1.5e1", new JsonNumber("1.5e1"), 15n],
    ["one past PostgreSQL's integer", new JsonNumber("2147483648"), 2147483648n],
    ["one past PostgreSQL's bigint", new JsonNumber("9223372036854775808"), 9223372036854775808n],
    ["34 digits", new JsonNumber("9".repeat(34)), 10n ** 34n - 1n],
    ["a string of digits", "1097", 1097n],
    ["a string with leading zeros", "0999", 999n],
    ["a string of zeros", "0000", 0n],
    ["a string with a sign", "-5", -5n],
    ["the string -0", "-0", 0n],
    ["a string of 100,000 zeros and a digit", `${"0".repeat(100_000)}7`, 7n],
    ["a string past PostgreSQL's bigint", "-9223372036854775809", -9223372036854775809n],
  ])("reads %s exactly", (_case, value, whole) => {
    expect(readAccount({ Number: value, SRU: value })).toEqual({ Number: { kind: "integer", value: whole }, SRU: { kind: "integer", value: whole } });
  });

  it.each<[string, unknown]>([
    ["1.5", new JsonNumber("1.5")],
    ["1e-1", new JsonNumber("1e-1")],
    ["35 digits", new JsonNumber("9".repeat(35))],
    ["1e999999999", new JsonNumber("1e999999999")],
    ["the string 1.0", "1.0"],
    ["the string 1e3", "1e3"],
    ["a space before the digit", " 1"],
    ["a space after the digit", "1 "],
    ["a plus sign", "+1"],
    ["a letter among the digits", "12a4"],
    ["a hexadecimal number", "0x10"],
    ["a digit past ASCII", "٣"],
    ["a sign alone", "-"],
    ["a string of 35 digits", "9".repeat(35)],
    ["a string of 1,000,000 digits", "9".repeat(1_000_000)],
    // One pattern for both the zeros and the digits after them takes some ten seconds for each such string, by the square of its length, and
    // Vitest's limit is seen only when the pattern ends. So a longer string would stop the run and name no test.
    ["a string of 50,000 zeros and a letter", `${"0".repeat(50_000)}x`],
    ["the string true", "true"],
    ["true", true],
    ["a list", [new JsonNumber("1")]],
    ["an object", {}],
  ])("refuses %s with 2000995, naming the field", (_case, value) => {
    expect(readAccount({ Number: value })).toEqual(refusal(2000995, "Fältet får endast innehålla numeriska värden utan decimaler. (Number)"));
    expect(readAccount({ SRU: value })).toEqual(refusal(2000995, "Fältet får endast innehålla numeriska värden utan decimaler. (SRU)"));
  });

  it("changes nothing for null and an empty string", () => {
    expect(readAccount({ Number: null, SRU: "" })).toEqual({});
    expect(readAccount({ Number: "", SRU: null })).toEqual({});
  });

  it("is cleared by API_BLANK only where the field says so, and else refuses it as a value that is no number", () => {
    expect(readAccount({ SRU: "API_BLANK" })).toEqual({ SRU: { kind: "clear" } });
    expect(readAccount({ Number: "API_BLANK" })).toEqual(refusal(2000995, "Fältet får endast innehålla numeriska värden utan decimaler. (Number)"));
  });
});

describe("a boolean's field", () => {
  it("gives true and false, and changes nothing for null and an empty string", () => {
    expect(readAccount({ Active: true })).toEqual({ Active: { kind: "boolean", value: true } });
    expect(readAccount({ Active: false })).toEqual({ Active: { kind: "boolean", value: false } });
    expect(readAccount({ Active: null })).toEqual({});
    expect(readAccount({ Active: "" })).toEqual({});
  });

  it.each<[string, unknown, string]>([
    ["the string true", "true", "true"],
    ["the string false", "false", "false"],
    ["1, by its own text", new JsonNumber("1.0"), "1.0"],
    ["0", new JsonNumber("0"), "0"],
    ["API_BLANK", "API_BLANK", "API_BLANK"],
    ["a space", " ", " "],
    ["a list", [true], "array"],
    ["an object", { a: true }, "object"],
  ])("refuses %s with 2000134, naming the value", (_case, value, named) => {
    expect(readAccount({ Active: value })).toEqual(refusal(2000134, `Värdet måste vara en boolean (${named})`));
  });
});

describe("a field that takes one of a list", () => {
  it("gives a value of the list as sent, and changes nothing for null and an empty string", () => {
    for (const value of ["ALLOWED", "MANDATORY", "NOTALLOWED"]) {
      expect(readAccount({ Rule: value })).toEqual({ Rule: { kind: "value", value } });
    }
    expect(readAccount({ Rule: null })).toEqual({});
    expect(readAccount({ Rule: "" })).toEqual({});
  });

  it.each<[string, unknown]>([
    ["a value in lower case", "allowed"],
    ["a value that is not on the list", "NEVER"],
    ["API_BLANK", "API_BLANK"],
    ["a name that every list has", "length"],
    ["a number", new JsonNumber("0")],
    ["true", true],
    ["a list that holds one of the values", ["ALLOWED"]],
    ["an object", {}],
  ])("refuses %s with code 0, naming the field", (_case, value) => {
    expect(readAccount({ Rule: value })).toEqual(refusal(0, "Fältet Rule saknas"));
  });
});

describe("a text that API_BLANK clears too", () => {
  it("is cleared by API_BLANK and by null, and left as it is by an empty string", () => {
    expect(readAccount({ VATCode: "API_BLANK" })).toEqual({ VATCode: { kind: "clear" } });
    expect(readAccount({ VATCode: null })).toEqual({ VATCode: { kind: "clear" } });
    expect(readAccount({ VATCode: "" })).toEqual({});
    expect(readAccount({ VATCode: "MP1" })).toEqual({ VATCode: { kind: "value", value: "MP1" } });
    // Only the exact text clears it.
    expect(readAccount({ VATCode: "api_blank" })).toEqual({ VATCode: { kind: "value", value: "api_blank" } });
  });
});

describe("a key field", () => {
  const KEYED: BodyRules = { wrapper: "TestCard", mode: "change", fields: { Name: { kind: "text" }, Number: { kind: "integer", key: "number" }, SRU: { kind: "integer" } } };

  /** The fields read for the path id `number`. */
  function readKeyed(fields: Readonly<Record<string, unknown>>, number: bigint): unknown {
    const result = readFields(fields, KEYED, new Map([["number", number]]));
    return result.ok ? Object.fromEntries(result.value) : result;
  }

  const CHANGED = refusal(2000342, "Nyckelfältet Number får inte ändras.");

  it("takes the path's number in every form of a whole number, and changes nothing", () => {
    for (const value of [new JsonNumber("1097"), new JsonNumber("1097.0"), new JsonNumber("1.097e3"), "1097", "01097"]) {
      expect(readKeyed({ Number: value, Name: "Bank" }, 1097n)).toEqual({ Name: { kind: "value", value: "Bank" } });
    }
    expect(readKeyed({ Number: null }, 1097n)).toEqual({});
    expect(readKeyed({ Number: "" }, 1097n)).toEqual({});
  });

  it("refuses any other whole number with 2000342, naming the field, and compares both to the last digit", () => {
    expect(readKeyed({ Number: new JsonNumber("1098") }, 1097n)).toEqual(CHANGED);
    expect(readKeyed({ Number: new JsonNumber("-1097") }, 1097n)).toEqual(CHANGED);
    expect(readKeyed({ Number: new JsonNumber("9007199254740992") }, 9007199254740993n)).toEqual(CHANGED);
    expect(readKeyed({ Number: new JsonNumber("9007199254740993") }, 9007199254740993n)).toEqual({});
    // A path without the id that the rule names has no number to compare with.
    expect(readFields({ Number: new JsonNumber("1097") }, KEYED)).toEqual(CHANGED);
  });

  it("refuses a value that is no whole number with 2000995, API_BLANK too", () => {
    for (const value of ["API_BLANK", "12a4", new JsonNumber("1097.5"), true]) {
      expect(readKeyed({ Number: value }, 1097n)).toEqual(refusal(2000995, "Fältet får endast innehålla numeriska värden utan decimaler. (Number)"));
    }
  });
});

describe("two faults among the fields", () => {
  it("give the first in the read answer's order, whatever the body's order", () => {
    expect(readAccount({ SRU: "x", Number: "x", Active: "x" })).toEqual(refusal(2000134, "Värdet måste vara en boolean (x)"));
    expect(readAccount({ SRU: "x", Rule: "x", Number: "x" })).toEqual(refusal(2000995, "Fältet får endast innehålla numeriska värden utan decimaler. (Number)"));
    expect(readAccount({ SRU: "x", Rule: "x" })).toEqual(refusal(0, "Fältet Rule saknas"));
  });
});
