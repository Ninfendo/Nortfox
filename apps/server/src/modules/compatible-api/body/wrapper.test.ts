// SPDX-License-Identifier: AGPL-3.0-only

// The body's wrapper and its fields (issue #14, The body 5, B3; plan 2.10),
// checked in this order: an empty body, or one that is not an object with
// exactly the route's wrapper object, gets 2001392; an unknown field 2001399,
// naming it; a read-only field 2000321 when creating and 2000320 when
// changing, naming the first in the order of the endpoint's read answer.
// Field names are case-sensitive. A read-only field may name neutral values,
// as an account's opening balance does (issue #294, The body 4): the body may
// hold one, and it changes nothing.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { beforeAll, describe, expect, it } from "vitest";
import { compatibleTestApp } from "../../../../test/compatible.ts";
import { bearer, testResolver, tokenPrincipalOf } from "../../../../test/api.ts";
import { BODY_LIMIT } from "../../../api/v1.ts";
import type { ServerApp } from "../../../app.ts";
import { JsonNumber } from "../wire/parse.ts";
import { readFields, type BodyRules } from "./fields.ts";
import { wrappedFields } from "./wrapper.ts";

const FIELDS: BodyRules["fields"] = {
  "@url": { kind: "text", readOnly: true },
  Number: { kind: "number", readOnly: true },
  Name: { kind: "text" },
  Amount: { kind: "number", string: true },
};

const CREATE: BodyRules = { wrapper: "TestThing", fields: FIELDS, mode: "create" };
const CHANGE: BodyRules = { ...CREATE, mode: "change" };

function refusal(code: number, message: string): unknown {
  return { ok: false, answer: { status: 400, body: { ErrorInformation: { error: 1, message, code } } } };
}

const NO_DATA = refusal(2001392, "Ingen eller felaktig typ av data.");

/** How many plain parses of the same text a body's read may cost at most. */
const SPEED_BOUND = 10;

/**
 * The measure, which runs in a Node process of its own: for each case, a
 * body of 515,000 numbers 1 in its wrapper and field, read by readBody with
 * the rules given, from a request to its answer. The best of five reads and
 * of five plain parses of the same text, taken in turn, after two of each
 * to warm up. It prints each case's answer code and both times as JSON.
 */
const MEASURE = `
const { readBody } = await import(process.argv[1]);
const rules = JSON.parse(process.argv[2]);
const cases = JSON.parse(process.argv[3]);
const numbers = "[" + Array.from({ length: 515000 }, () => "1").join(",") + "]";
const measured = [];
for (const [wrapper, field] of cases) {
  const body = "{" + JSON.stringify(wrapper) + ":" + (field === null ? numbers : "{" + JSON.stringify(field) + ":" + numbers + "}") + "}";
  let plain = Infinity;
  let read = Infinity;
  let answer;
  for (let run = 0; run < 7; run += 1) {
    let started = performance.now();
    JSON.parse(body);
    const plainTime = performance.now() - started;
    started = performance.now();
    answer = await readBody(new Request("https://nortfox.example/3/testthings", { method: "POST", body }), rules);
    const readTime = performance.now() - started;
    if (run >= 2) { plain = Math.min(plain, plainTime); read = Math.min(read, readTime); }
  }
  measured.push({ code: answer.ok ? 0 : answer.answer.body.ErrorInformation.code, plain, read });
}
console.log(JSON.stringify(measured));
`;

/** What the measure prints for each case. */
interface Measured {
  readonly code: number;
  readonly plain: number;
  readonly read: number;
}

describe("the body's wrapper", () => {
  it.each([
    ["an empty body", undefined],
    ["null", null],
    ["an array", [{ TestThing: {} }]],
    ["a string", "TestThing"],
    ["a number", new JsonNumber("1")],
    ["true", true],
    ["an object with no key", {}],
    ["another wrapper", { Other: {} }],
    ["the wrapper in another case", { testthing: {} }],
    ["the wrapper and another key", { TestThing: {}, Other: {} }],
    ["another key and the wrapper", { Other: 1, TestThing: {} }],
    ["a wrapper that holds null", { TestThing: null }],
    ["a wrapper that holds an array", { TestThing: [] }],
    ["a wrapper that holds a string", { TestThing: "x" }],
    ["a wrapper that holds a number", { TestThing: new JsonNumber("1") }],
  ])("refuses %s with 2001392", (_case, json) => {
    expect(wrappedFields(json, CREATE)).toEqual(NO_DATA);
  });

  it("gives the wrapper's fields, also none", () => {
    expect(wrappedFields({ TestThing: {} }, CREATE)).toEqual({ ok: true, value: {} });
    expect(wrappedFields({ TestThing: { Name: "Pennor" } }, CREATE)).toEqual({ ok: true, value: { Name: "Pennor" } });
  });
});

describe("the body's fields", () => {
  it("refuses an unknown field with 2001399, naming the first in the body's order", () => {
    expect(wrappedFields({ TestThing: { Name: "x", Colour: "red" } }, CREATE)).toEqual(refusal(2001399, "Felaktigt fältnamn (Colour)"));
    expect(wrappedFields({ TestThing: { Size: 1, Colour: "red" } }, CREATE)).toEqual(refusal(2001399, "Felaktigt fältnamn (Size)"));
    expect(wrappedFields({ TestThing: { name: "x" } }, CREATE)).toEqual(refusal(2001399, "Felaktigt fältnamn (name)"));
    expect(wrappedFields(JSON.parse('{"TestThing":{"__proto__":{}}}'), CREATE)).toEqual(refusal(2001399, "Felaktigt fältnamn (__proto__)"));
  });

  it("refuses an unknown field before a read-only one", () => {
    expect(wrappedFields({ TestThing: { Number: new JsonNumber("5"), Colour: "red" } }, CREATE)).toEqual(refusal(2001399, "Felaktigt fältnamn (Colour)"));
  });

  it("refuses two read-only fields with 2000321 when creating, naming only the first in the read answer's order", () => {
    expect(wrappedFields({ TestThing: { Number: new JsonNumber("5"), "@url": "x" } }, CREATE)).toEqual(refusal(2000321, "Fältet @url är endast läsbart."));
    expect(wrappedFields({ TestThing: { Number: new JsonNumber("5"), Name: "x" } }, CREATE)).toEqual(refusal(2000321, "Fältet Number är endast läsbart."));
  });

  it("refuses them with 2000320 when changing", () => {
    expect(wrappedFields({ TestThing: { Number: new JsonNumber("5"), "@url": "x" } }, CHANGE)).toEqual(refusal(2000320, "Fältet @url är endast läsbart."));
  });

  it("refuses a read-only field whatever it holds, null and an empty text too", () => {
    expect(wrappedFields({ TestThing: { Number: null } }, CREATE)).toEqual(refusal(2000321, "Fältet Number är endast läsbart."));
    expect(wrappedFields({ TestThing: { "@url": "" } }, CHANGE)).toEqual(refusal(2000320, "Fältet @url är endast läsbart."));
  });
});

describe("a read-only field with neutral values", () => {
  const RULES: BodyRules = {
    wrapper: "TestCard",
    mode: "change",
    fields: {
      "@url": { readOnly: true },
      Balance: { readOnly: true, neutral: ["zero"] },
      Name: { kind: "text" },
      Lots: { readOnly: true, neutral: ["empty-list", "null"] },
    },
  };

  const readOnly = (field: string): unknown => refusal(2000320, `Fältet ${field} är endast läsbart.`);

  function wrapped(fields: Readonly<Record<string, unknown>>, rules = RULES): unknown {
    const checked = wrappedFields({ TestCard: fields }, rules);
    const read = checked.ok ? readFields(checked.value, rules) : checked;
    return read.ok ? Object.fromEntries(read.value) : read;
  }

  it("takes a neutral value, and gives no value for it", () => {
    for (const zero of ["0", "-0", "0.00", "0e5"]) {
      expect(wrapped({ Balance: new JsonNumber(zero), Name: "Bank" }), zero).toEqual({ Name: { kind: "value", value: "Bank" } });
    }
    expect(wrapped({ Lots: [] })).toEqual({});
    expect(wrapped({ Lots: null })).toEqual({});
    expect(wrapped({ Balance: new JsonNumber("0"), Lots: [], Name: null })).toEqual({ Name: { kind: "clear" } });
  });

  it.each<[string, unknown]>([
    ["1", new JsonNumber("1")],
    ["0.001", new JsonNumber("0.001")],
    ["a number past the bounds, whatever its value", new JsonNumber("0e999999999")],
    ["the string 0", "0"],
    ["null", null],
    ["an empty string", ""],
    ["API_BLANK", "API_BLANK"],
    ["false", false],
    ["an empty list", []],
  ])("refuses %s where only zero is neutral", (_case, value) => {
    expect(wrapped({ Balance: value })).toEqual(readOnly("Balance"));
  });

  it.each<[string, unknown]>([
    ["a list with an entry", [null]],
    ["a list in a list", [[]]],
    ["an empty object", {}],
    ["0", new JsonNumber("0")],
    ["an empty string", ""],
    ["false", false],
  ])("refuses %s where an empty list and null are neutral", (_case, value) => {
    expect(wrapped({ Lots: value })).toEqual(readOnly("Lots"));
  });

  it("names the first field in the read answer's order that holds no neutral value, with the create's code on a create", () => {
    expect(wrapped({ Lots: [null], Balance: new JsonNumber("1") })).toEqual(readOnly("Balance"));
    expect(wrapped({ Lots: [null], Balance: new JsonNumber("0") })).toEqual(readOnly("Lots"));
    expect(wrapped({ Lots: [], Balance: new JsonNumber("0"), "@url": "x" })).toEqual(readOnly("@url"));
    expect(wrapped({ Lots: [null], Balance: new JsonNumber("0") }, { ...RULES, mode: "create" })).toEqual(refusal(2000321, "Fältet Lots är endast läsbart."));
  });
});

describe("the body's checks through a test-only write", () => {
  // One test app for every test of this describe, and one request a test. On
  // a loaded machine a build of the app takes 0.5 to 2 seconds, a body nested
  // 100,000 deep 0.1 to 0.4 seconds, and any other small body 1 to 80 ms. One
  // test sent them all, and ran past Vitest's 5 seconds under load (#223).
  let app: ServerApp;

  beforeAll(async () => {
    app = compatibleTestApp({ resolve: testResolver({ writer: await tokenPrincipalOf("3c1d2e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f", { scopes: ["bookkeeping"] }) }) });
  });

  /** Posts `body` to the test-only write, or no body. */
  function post(body: string | undefined): Promise<Response> {
    return Promise.resolve(app.hono.request("/3/testthings", { method: "POST", headers: { ...bearer("writer"), "content-type": "application/json" }, ...(body === undefined ? {} : { body }) }));
  }

  const noData = '400 {"ErrorInformation":{"error":1,"message":"Ingen eller felaktig typ av data.","code":2001392}}';
  const unknownField = '400 {"ErrorInformation":{"error":1,"message":"Felaktigt f\\u00e4ltnamn (Colour)","code":2001399}}';
  const readOnlyField = '400 {"ErrorInformation":{"error":1,"message":"F\\u00e4ltet Number \\u00e4r endast l\\u00e4sbart.","code":2000321}}';
  const syntaxError = '400 {"ErrorInformation":{"error":1,"message":"Error deserializing JSON: JSON_ERROR_SYNTAX","code":2002115}}';
  const notAFloat = '400 {"ErrorInformation":{"error":1,"message":"F\\u00e4ltet \\u00e4r av typen float. (Amount)","code":2000996}}';

  /** An array nested 100,000 deep, with `inside` in the innermost. */
  function deep(inside = ""): string {
    return `${"[".repeat(100_000)}${inside}${"]".repeat(100_000)}`;
  }

  it.each([
    ["no body", undefined, noData],
    ["another wrapper", '{"Thing":{}}', noData],
    ["an unknown field", '{"TestThing":{"Colour":"red"}}', unknownField],
    ["a read-only field", '{"TestThing":{"AmountText":"1","Number":1}}', readOnlyField],
    ["JSON that ends too soon", '{"TestThing":', syntaxError],
    // A body nested 100,000 deep is read whole, as JSON.parse reads it, so each check answers it as it answers a flat one: one with no wrapper,
    // an unknown field, a read-only one, and a number field that holds no number, with a number deep inside or none.
    ["a deep body with no wrapper", deep(), noData],
    ["a deep value in an unknown field", `{"TestThing":{"Colour":${deep()}}}`, unknownField],
    ["a deep value in a read-only field", `{"TestThing":{"Number":${deep()}}}`, readOnlyField],
    ["a deep value in a number field", `{"TestThing":{"Amount":${deep()}}}`, notAFloat],
    ["a deep value in a number field, with a number inside", `{"TestThing":{"Amount":${deep("1")}}}`, notAFloat],
    ["an array in a number field", '{"TestThing":{"Amount":[1]}}', notAFloat],
  ])("answers %s, and runs nothing", async (_case, body, expected) => {
    const answer = await post(body);
    expect(`${String(answer.status)} ${await answer.text()}`).toBe(expected);
  });

  // Each case of a body of almost 1 MiB of numbers: in another wrapper, in
  // an unknown field, in a read-only field, and in a number field, which
  // passes the checks of the wrapper and the names.
  const LARGE = [
    ["another wrapper", "Other", undefined, 2001392],
    ["an unknown field", "TestThing", "Colour", 2001399],
    ["a read-only field", "TestThing", "Number", 2000321],
    ["a number field", "TestThing", "Amount", 2000996],
  ] as const;

  /** A body of 515,000 numbers 1 in an array, in `wrapper` and in `field` inside it, or in the wrapper itself. */
  function large(wrapper: string, field: string | undefined): string {
    const numbers = `[${Array.from({ length: 515_000 }, () => "1").join(",")}]`;
    return `{"${wrapper}":${field === undefined ? numbers : `{"${field}":${numbers}}`}}`;
  }

  it.each(LARGE)("answers a body of almost 1 MiB of numbers in %s", async (_case, wrapper, field, code) => {
    const body = large(wrapper, field);
    expect(body.length).toBeGreaterThan(BODY_LIMIT - 20_000);
    expect(body.length).toBeLessThanOrEqual(BODY_LIMIT);
    const answer = await post(body);
    expect(answer.status).toBe(400);
    expect(await answer.text()).toContain(`"code":${String(code)}`);
  });

  // Every body is read once, by the JSON reader of NortFox's own, and the
  // checks read that one value, so each case costs a small multiple of a
  // plain JSON.parse, the one that passes the checks too. Before #150 that
  // one was parsed again with a reviver, at fifty plain parses or more. The
  // coverage run slows the reader about thirty times, and a plain parse not
  // at all (wire/parse.test.ts), so the measure runs in a Node process of
  // its own, with no coverage and no NODE_OPTIONS, as the server runs. On
  // Node 24.19 on Windows each case takes 3.4 to 4.3 plain parses, also
  // beside fourteen busy processes; before #150 the number field took 74
  // to 88, and the three others 1.3 to 1.5.
  it("reads each body of almost 1 MiB of numbers in a small multiple of a plain JSON.parse of the same text", async () => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== "NODE_V8_COVERAGE" && name !== "NODE_OPTIONS"));
    const cases = LARGE.map(([, wrapper, field]) => [wrapper, field ?? null]);
    const { stdout } = await promisify(execFile)(process.execPath, ["--conditions=@nortfox/source", "--input-type=module", "--eval", MEASURE, new URL("./read.ts", import.meta.url).href, JSON.stringify(CREATE), JSON.stringify(cases)], { env });
    const measured = JSON.parse(stdout) as readonly Measured[];
    expect(measured.map(({ code }) => code)).toEqual(LARGE.map(([, , , code]) => code));
    for (const [index, { plain, read }] of measured.entries()) {
      expect(read / plain, `${String(LARGE[index]?.[0])}: plain ${plain.toFixed(1)} ms, the body's read ${read.toFixed(1)} ms`).toBeLessThan(SPEED_BOUND);
    }
  }, 60_000);
});
