// SPDX-License-Identifier: AGPL-3.0-only

// The values in an error's message (issue #294, The new codes), through the
// test-only cards. A rule's refusal fills its message from its facts, such
// as the request's own value or the number of an account and how many
// vouchers use it, and the count picks the message's words. A field that
// the operation refuses fills it with the established field's name and the
// value as sent. The JSON writer alone escapes a value, and no value is cut.
// A message whose value is not there is a fault of the server: 500 with
// 1000003, reported.

import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bearer, testResolver, tokenPrincipalOf } from "../../../../test/api.ts";
import { FACTLESS_NUMBER, cardStore, type CardStore } from "../../../../test/compatible-cards.ts";
import { compatibleTestApp } from "../../../../test/compatible.ts";
import type { Principal } from "../../../api/context.ts";
import type { ServerApp } from "../../../app.ts";

const COMPANY = "3c1d2e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

/** An error of the lower shape, as a program reads it. */
interface Told {
  readonly status: number;
  readonly code: number;
  readonly message: string;
}

describe("the values in an error's message", () => {
  let writer: Principal;
  let app: ServerApp;
  let cards: CardStore;
  let reports: unknown[];

  beforeAll(async () => {
    writer = await tokenPrincipalOf(COMPANY, { scopes: ["bookkeeping"] });
  });

  beforeEach(() => {
    cards = cardStore();
    reports = [];
    app = compatibleTestApp({ resolve: testResolver({ writer }), report: (error) => reports.push(error) }, undefined, undefined, cards);
  });

  /** Sends a card's fields, written as JSON text, and gives the answer's status and text. */
  async function send(method: string, path: string, fields: string): Promise<{ status: number; text: string }> {
    const answer = await app.hono.request(path, { method, headers: { ...bearer("writer"), "content-type": "application/json" }, body: `{"TestCard":{${fields}}}` });
    return { status: answer.status, text: await answer.text() };
  }

  /** The error that a request gets, read as a program reads it. */
  async function told(method: string, path: string, fields: string): Promise<Told> {
    const { status, text } = await send(method, path, fields);
    const { ErrorInformation: error } = JSON.parse(text) as { ErrorInformation: { code: number; message: string } };
    return { status, code: error.code, message: error.message };
  }

  describe("of a rule's refusal, from its facts", () => {
    afterEach(() => {
      expect(reports).toEqual([]);
    });

    it("names the request's own number, byte for byte", async () => {
      expect((await send("POST", "/3/testcards", '"Number":1097,"Name":"Bank"')).status).toBe(201);
      expect(await send("POST", "/3/testcards", '"Number":1097,"Name":"Kassa"')).toEqual({
        status: 400,
        text: '{"ErrorInformation":{"error":1,"message":"Konto 1097 existerar redan.","code":2001266}}',
      });
    });

    it.each([
      ["a code in lower case, as sent", "mp1"],
      ["quotes and a backslash", 'a"b\\c'],
      ["a slash, ä and an emoji", "a/ä😀"],
      ["a line feed, U+0001 and U+007F", "a\nb\u0001c\u007f"],
      ["the braces of a value", "{value} {number}"],
      ["a dollar sign, which a replacement reads", "$&$1$$"],
      ["10,000 characters", "ä".repeat(10_000)],
    ])("names %s, escaped by the JSON writer alone", async (_case, code) => {
      expect(await told("POST", "/3/testcards", `"Number":1097,"Name":"Bank","VATCode":${JSON.stringify(code)}`)).toEqual({
        status: 400,
        code: 2001043,
        message: `Vald momskod "${code}" existerar inte.`,
      });
    });

    it("writes each character past ASCII, each control character and each quote of a value as an escape", async () => {
      expect((await send("POST", "/3/testcards", '"Number":1097,"Name":"Bank","VATCode":"a\\"/ä\\u0001"')).text).toBe(
        String.raw`{"ErrorInformation":{"error":1,"message":"Vald momskod \"a\"\/\u00e4\u0001\" existerar inte.","code":2001043}}`,
      );
    });

    it.each([
      [1, "Konto 1097 är kopplat till 1 verifikation och kan inte inaktiveras."],
      [2, "Konto 1097 är kopplat till 2 verifikationer och kan inte inaktiveras."],
      [12345, "Konto 1097 är kopplat till 12345 verifikationer och kan inte inaktiveras."],
    ])("counts %i in the words of the count, for the one card of a list of facts", async (count, message) => {
      await send("POST", "/3/testcards", '"Number":1097,"Name":"Bank"');
      cards.vouchers.set(1097, count);
      expect(await told("PUT", "/3/testcards/1097", '"Active":false')).toEqual({ status: 400, code: 2001568, message });
    });

    it("answers a refusal whose row names no value as before", async () => {
      expect(await send("PUT", "/3/testcards/1097", '"Name":"Bank"')).toEqual({
        status: 404,
        text: '{"ErrorInformation":{"Error":1,"Message":"Kan inte hitta kontot.","Code":2000423}}',
      });
    });
  });

  it("answers a refusal that lacks its fact with 500 and 1000003, and reports it", async () => {
    expect(await send("POST", "/3/testcards", `"Number":${String(FACTLESS_NUMBER)},"Name":"Bank"`)).toEqual({
      status: 500,
      text: '{"ErrorInformation":{"error":1,"message":"System exception","code":1000003}}',
    });
    expect(reports).toEqual([new Error("The message of 2001266 needs the value number, and the call gave none.")]);
  });

  describe("of a field that the operation refuses, by the problem's text", () => {
    afterEach(() => {
      expect(reports).toEqual([]);
    });

    it("tells two problems of one field with one code apart", async () => {
      expect(await told("POST", "/3/testcards", '"Number":1097,"Name":"a\\tb"')).toEqual({
        status: 400,
        code: 1000002,
        message: "Ett av fälten innehåller ej tillåtna tecken eller klassas som riskfylld.",
      });
      expect(await told("POST", "/3/testcards", '"Number":1097,"Name":" Bank"')).toEqual({ status: 400, code: 2000359, message: "Värdet innehåller ej tillåtna tecken. ( Bank)" });
    });

    it("names a text that is too long whole, 10,000 characters too", async () => {
      for (const name of ["Kontorsmaterial och 1", `"/ä😀${"x".repeat(10_000)}`]) {
        expect(await told("POST", "/3/testcards", `"Number":1097,"Name":${JSON.stringify(name)}`)).toEqual({ status: 400, code: 2000107, message: `Värdet är för långt (${name})` });
      }
    });

    it("names a field that is missing, with code 0", async () => {
      expect(await send("POST", "/3/testcards", '"Number":1097')).toEqual({
        status: 400,
        text: '{"ErrorInformation":{"error":1,"message":"F\\u00e4ltet Name saknas","code":0}}',
      });
    });

    it.each([
      ["a number, by its own text", "1.0", "1.0"],
      ["true", "true", "true"],
      ["an object, by its kind", '{"a":[1]}', "object"],
      ["a list, by its kind", '["Bank"]', "array"],
      ["a list nested 100,000 deep, by its kind", `${"[".repeat(100_000)}${"]".repeat(100_000)}`, "array"],
    ])("names %s in a text's field, and never fails on it", async (_case, value, named) => {
      expect(await told("POST", "/3/testcards", `"Number":1097,"Name":${value}`)).toEqual({ status: 400, code: 2000359, message: `Värdet innehåller ej tillåtna tecken. (${named})` });
    });

    // The reader passes a text's field on whatever it holds, so the operation refuses a VAT code that is no text before it looks for it.
    it.each([
      ["a number", "25", "25"],
      ["a number with a point, by its own text", "1.0", "1.0"],
      ["true", "true", "true"],
      ["false", "false", "false"],
      ["a list", '["MP1"]', "array"],
      ["an empty list", "[]", "array"],
      ["an object", '{"a":1}', "object"],
    ])("answers %s as a VAT code as one that is not on the list, when it makes a card and when it changes one", async (_case, value, named) => {
      const answer = { status: 400, code: 2001043, message: `Vald momskod "${named}" existerar inte.` };
      expect(await told("POST", "/3/testcards", `"Number":1097,"Name":"Bank","VATCode":${value}`)).toEqual(answer);
      expect((await send("POST", "/3/testcards", '"Number":1097,"Name":"Bank"')).status).toBe(201);
      expect(await told("PUT", "/3/testcards/1097", `"VATCode":${value}`)).toEqual(answer);
    });
  });
});
