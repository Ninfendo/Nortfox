// SPDX-License-Identifier: AGPL-3.0-only

// The money reader (issue #14, The body and the money reader, B1; plan P5,
// P6, 2.10; decision 5), through a test-only write that records the input
// it got. An amount and a rate are read from their own text, as a JSON
// number or as a string where the field takes one, and arrive exactly as
// sent, never through a float. A string that is not a number by the JSON
// grammar, and a number past the bounds of plan D51, get 2000996, naming the
// field. An amount that the operation cannot keep gets the answer that the
// route names for its field.

import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bearer, testResolver, tokenPrincipalOf } from "../../../../test/api.ts";
import { compatibleTestApp, thingStore, type ThingStore } from "../../../../test/compatible.ts";
import type { ServerApp } from "../../../app.ts";
import { ExactDecimal } from "../wire/decimal.ts";

const COMPANY = "3c1d2e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

/** The start of an escape, a backslash and u, so each expected escape below names its code unit in hex. */
const U = "\\u";

function notAFloat(field: string): string {
  return `400 {"ErrorInformation":{"error":1,"message":"F${U}00e4ltet ${U}00e4r av typen float. (${field})","code":2000996}}`;
}

describe("the money reader", () => {
  let app: ServerApp;
  let store: ThingStore;
  const reports: unknown[] = [];

  beforeAll(async () => {
    store = thingStore();
    app = compatibleTestApp(
      { resolve: testResolver({ writer: await tokenPrincipalOf(COMPANY, { scopes: ["bookkeeping"] }) }), report: (error) => reports.push(error) },
      undefined,
      store,
    );
  });

  // Each test, in any order and also run alone, reports nothing.
  afterAll(() => {
    expect(reports).toEqual([]);
  });

  /** Posts a thing with `fields`, written as JSON text, and gives the answer and the input that the write got. */
  async function post(fields: string): Promise<{ answer: string; input: unknown }> {
    const before = store.inputs.length;
    const response = await app.hono.request("/3/testthings", {
      method: "POST",
      headers: { ...bearer("writer"), "content-type": "application/json" },
      body: `{"TestThing":{${fields}}}`,
    });
    return { answer: `${String(response.status)} ${await response.text()}`, input: store.inputs.length > before ? store.inputs.at(-1) : undefined };
  }

  it.each(["0.1", "100.125", "12345678901234567.89", "-0.5", "0", "125"])("gets the amount %s exactly as sent", async (amount) => {
    const { answer, input } = await post(`"Amount":${amount}`);
    expect(input).toEqual({ amount });
    expect(answer).toContain(`"Amount":${amount},"AmountText":"${amount}"`);
  });

  it("gets an exchange rate exactly as sent, which a float would change", async () => {
    const rate = "10.123456789012345678";
    expect(String(Number(rate))).not.toBe(rate);
    const { answer, input } = await post(`"Rate":${rate}`);
    expect(input).toEqual({ rate });
    expect(answer).toContain(`"Rate":${rate}`);
  });

  it("gets an amount sent as a string exactly: 200.50 as 200.5", async () => {
    const { answer, input } = await post('"Amount":"200.50"');
    expect(input).toEqual({ amount: "200.5" });
    expect(answer).toContain('"Amount":200.5,"AmountText":"200.5"');
  });

  it("reads 1e2 as 100, and trailing zeros away", async () => {
    expect((await post('"Amount":1e2')).input).toEqual({ amount: "100" });
    expect((await post('"Amount":"125.00"')).input).toEqual({ amount: "125" });
  });

  it("reads an exponent of 6 digits, 1.5e000001 as 15", async () => {
    expect((await post('"Amount":1.5e000001')).input).toEqual({ amount: "15" });
    expect((await post('"Amount":"1E+000002"')).input).toEqual({ amount: "100" });
  });

  it.each([
    ["a text", '"abc"'],
    ["a space before the digit", '" 5"'],
    ["a plus sign", '"+5"'],
    ["a decimal comma", '"1,5"'],
    ["a point at the end", '"5."'],
    ["true", "true"],
    ["an object", "{}"],
    ["an array", "[1]"],
    ["1e999999999", "1e999999999"],
    ["1e999999999 as a string", '"1e999999999"'],
    ["35 significant digits", "12345678901234567890123456789012345"],
    ["35 significant digits, 17 before the point and 18 after", "12345678901234567.890123456789012345"],
    ["35 significant digits, 17 before the point and 18 after, as a string", '"12345678901234567.890123456789012345"'],
    ["35 negative significant digits, 19 before the point and 16 after", "-1234567890123456789.0123456789012345"],
    ["35 negative significant digits, 19 before the point and 16 after, as a string", '"-1234567890123456789.0123456789012345"'],
    ["a digit 35 places after the point", `0.${"0".repeat(34)}1`],
    ["an exponent of 7 digits, 15 in all", "1.5e0000001"],
    ["an exponent of 7 digits with its sign, 100 in all, as a string", '"1E+0000002"'],
    ["100,000 digits", "9".repeat(100_000)],
  ])("refuses %s with 2000996, naming the field, and writes nothing", async (_case, value) => {
    expect(await post(`"Amount":${value}`)).toEqual({ answer: notAFloat("Amount"), input: undefined });
    expect(await post(`"Rate":${value}`)).toEqual({ answer: notAFloat("Rate"), input: undefined });
  });

  it("answers an amount that the operation cannot keep with the route's answer for its field, 2000996", async () => {
    // The test-only write keeps at most four places.
    expect(await post('"Amount":100.12345')).toEqual({ answer: notAFloat("Amount"), input: undefined });
  });

  it("finds no value changed among random decimals, sent as numbers and as strings", async () => {
    const decimals = fc
      .record({ negative: fc.boolean(), digits: fc.bigInt({ min: 0n, max: 10n ** 30n }), scale: fc.integer({ min: 0, max: 30 }) })
      .map(({ negative, digits, scale }) => ExactDecimal.of(negative ? -digits : digits, scale).toJSONText());
    await fc.assert(
      fc.asyncProperty(decimals, fc.boolean(), async (rate, asString) => {
        const { input } = await post(`"Rate":${asString ? `"${rate}"` : rate}`);
        expect(input).toEqual({ rate });
      }),
      { numRuns: 200 },
    );
  });
});
