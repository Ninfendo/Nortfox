// SPDX-License-Identifier: AGPL-3.0-only

// The body's wrapper and its fields (issue #14, The body 5, B3; plan 2.10),
// checked in this order: an empty body, or one that is not an object with
// exactly the route's wrapper object, gets 2001392; an unknown field 2001399,
// naming it; a read-only field 2000321 when creating and 2000320 when
// changing, naming the first in the order of the endpoint's read answer.
// Field names are case-sensitive.

import { describe, expect, it } from "vitest";
import { compatibleTestApp } from "../../../../test/compatible.ts";
import { bearer, testResolver, tokenPrincipalOf } from "../../../../test/api.ts";
import { BODY_LIMIT } from "../../../api/v1.ts";
import { JsonNumber } from "../wire/read.ts";
import type { BodyRules } from "./fields.ts";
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

describe("the body's checks through a test-only write", () => {
  it("answers each, and runs nothing", async () => {
    const app = compatibleTestApp({ resolve: testResolver({ writer: await tokenPrincipalOf("3c1d2e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f", { scopes: ["bookkeeping"] }) }) });
    async function post(body: string | undefined): Promise<string> {
      const answer = await app.hono.request("/3/testthings", { method: "POST", headers: { ...bearer("writer"), "content-type": "application/json" }, ...(body === undefined ? {} : { body }) });
      return `${String(answer.status)} ${await answer.text()}`;
    }
    expect(await post(undefined)).toBe('400 {"ErrorInformation":{"error":1,"message":"Ingen eller felaktig typ av data.","code":2001392}}');
    expect(await post('{"Thing":{}}')).toBe('400 {"ErrorInformation":{"error":1,"message":"Ingen eller felaktig typ av data.","code":2001392}}');
    expect(await post('{"TestThing":{"Colour":"red"}}')).toBe('400 {"ErrorInformation":{"error":1,"message":"Felaktigt f\\u00e4ltnamn (Colour)","code":2001399}}');
    expect(await post('{"TestThing":{"AmountText":"1","Number":1}}')).toBe(
      '400 {"ErrorInformation":{"error":1,"message":"F\\u00e4ltet Number \\u00e4r endast l\\u00e4sbart.","code":2000321}}',
    );
    expect(await post('{"TestThing":')).toBe('400 {"ErrorInformation":{"error":1,"message":"Error deserializing JSON: JSON_ERROR_SYNTAX","code":2002115}}');
    // A body nested 100,000 deep: the plain parse takes it, so the wrapper's and the names' checks refuse one with no wrapper, an unknown field or a read-only one; the reader that keeps each number's text recurses, and cannot read one that passes them.
    const deep = `${"[".repeat(100_000)}${"]".repeat(100_000)}`;
    expect(await post(deep)).toBe('400 {"ErrorInformation":{"error":1,"message":"Ingen eller felaktig typ av data.","code":2001392}}');
    expect(await post(`{"TestThing":{"Colour":${deep}}}`)).toBe('400 {"ErrorInformation":{"error":1,"message":"Felaktigt f\\u00e4ltnamn (Colour)","code":2001399}}');
    expect(await post(`{"TestThing":{"Number":${deep}}}`)).toBe('400 {"ErrorInformation":{"error":1,"message":"F\\u00e4ltet Number \\u00e4r endast l\\u00e4sbart.","code":2000321}}');
    expect(await post(`{"TestThing":{"Name":${deep}}}`)).toBe('400 {"ErrorInformation":{"error":1,"message":"Error deserializing JSON: JSON_ERROR_SYNTAX","code":2002115}}');
  });

  // The reader that keeps each number's text costs about fifty plain parses:
  // half a second for a body of 1 MiB of numbers. These checks read no
  // number, so they run on a plain parse first, and such a body is refused
  // within a fixed time.
  it.each([
    ["another wrapper", "Other", 2001392],
    ["an unknown field", "TestThing", 2001399],
    ["a read-only field", "TestThing", 2000321],
  ])("refuses a body of almost 1 MiB of numbers with %s within a fixed time", async (_case, wrapper, code) => {
    const numbers = `[${Array.from({ length: 515_000 }, () => "1").join(",")}]`;
    const inner = code === 2001392 ? numbers : `{"${code === 2001399 ? "Colour" : "Number"}":${numbers}}`;
    const body = `{"${wrapper}":${inner}}`;
    expect(body.length).toBeGreaterThan(BODY_LIMIT - 20_000);
    expect(body.length).toBeLessThanOrEqual(BODY_LIMIT);
    const app = compatibleTestApp({ resolve: testResolver({ writer: await tokenPrincipalOf("3c1d2e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f", { scopes: ["bookkeeping"] }) }) });
    const started = performance.now();
    const answer = await app.hono.request("/3/testthings", { method: "POST", headers: { ...bearer("writer"), "content-type": "application/json" }, body });
    const text = await answer.text();
    expect(performance.now() - started).toBeLessThan(250);
    expect(answer.status).toBe(400);
    expect(text).toContain(`"code":${String(code)}`);
  });
});
