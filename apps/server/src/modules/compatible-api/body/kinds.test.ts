// SPDX-License-Identifier: AGPL-3.0-only

// The kinds of field that an account's body needs (issue #294, The body),
// through the test-only cards, on a create and on a change: a whole number,
// a boolean, one of a list, and a text that API_BLANK clears too. On a
// create, an empty string and null count as left out, so a field that the
// card needs is missing, code 0. On a change, the field stays as it was.
// API_BLANK clears a field that can be empty, and is a wrong value in any
// other. A whole number outside what the operation takes gets the
// operation's own answer, however large it is. fields.test.ts has every
// form of each kind.

import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bearer, testResolver, tokenPrincipalOf } from "../../../../test/api.ts";
import { cardStore, type CardStore } from "../../../../test/compatible-cards.ts";
import { compatibleTestApp } from "../../../../test/compatible.ts";
import type { Principal } from "../../../api/context.ts";
import type { ServerApp } from "../../../app.ts";

const COMPANY = "3c1d2e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

const MISSING = (field: string): string => `400 0 Fältet ${field} saknas`;
const NOT_WHOLE = (field: string): string => `400 2000995 Fältet får endast innehålla numeriska värden utan decimaler. (${field})`;
const NOT_A_BOOLEAN = (value: string): string => `400 2000134 Värdet måste vara en boolean (${value})`;
const NOT_A_NUMBER_OF_FOUR = "400 2001880 Kontonumret måste vara ett heltal från 0001-9999.";

describe("the kinds of an account's fields", () => {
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

  afterEach(() => {
    expect(reports).toEqual([]);
  });

  /** Sends a card's fields, written as JSON text: the error, as status, code and message, or else the status and the card's fields. */
  async function send(method: string, path: string, fields: string): Promise<unknown> {
    const answer = await app.hono.request(path, { method, headers: { ...bearer("writer"), "content-type": "application/json" }, body: `{"TestCard":{${fields}}}` });
    const read = (await answer.json()) as { TestCard?: Readonly<Record<string, unknown>>; ErrorInformation?: { code: number; message: string } };
    if (read.ErrorInformation !== undefined) {
      return `${String(answer.status)} ${String(read.ErrorInformation.code)} ${read.ErrorInformation.message}`;
    }
    const { "@url": url, ...card } = read.TestCard ?? {};
    expect(url).toMatch(/^https:\/\/nortfox\.example\/3\/testcards\/[0-9]+$/);
    return { status: answer.status, ...card };
  }

  const CARD = { Active: true, Name: "Bank", Number: 1097, Rule: "ALLOWED", Size: 0, VATCode: null };

  /** Makes card 1097 with every field set, on which a change is tried. */
  async function filled(): Promise<Readonly<Record<string, unknown>>> {
    const card = { Active: false, Name: "Bank", Number: 1097, Rule: "MANDATORY", Size: 7281, VATCode: "MP1" };
    expect(await send("POST", "/3/testcards", '"Active":false,"Name":"Bank","Number":1097,"Rule":"MANDATORY","Size":7281,"VATCode":"MP1"')).toEqual({ status: 201, ...card });
    return card;
  }

  it("takes each kind on a create and on a change, and gives the operation its own values", async () => {
    await filled();
    expect(cards.inputs).toEqual([{ active: false, name: "Bank", number: 1097, rule: "mandatory", size: 7281, vatCode: "MP1" }]);
    expect(await send("PUT", "/3/testcards/1097", '"Active":true,"Rule":"NOTALLOWED","Size":"0815","VATCode":"R1"')).toEqual({ status: 200, ...CARD, Rule: "NOTALLOWED", Size: 815, VATCode: "R1" });
    expect(cards.inputs.slice(1)).toEqual([{ active: true, rule: "not-allowed", size: 815, vatCode: "R1" }]);
  });

  it.each([
    ["an empty string", '""'],
    ["null", "null"],
  ])("counts %s as left out on a create", async (_case, empty) => {
    expect(await send("POST", "/3/testcards", `"Name":"Bank","Number":1097,"Active":${empty},"Rule":${empty},"Size":${empty}`)).toEqual({ status: 201, ...CARD });
    expect(cards.inputs).toEqual([{ name: "Bank", number: 1097 }]);
    expect(await send("POST", "/3/testcards", `"Name":"Bank","Number":${empty}`)).toBe(MISSING("Number"));
    expect(cards.inputs).toHaveLength(1);
  });

  it.each([
    ["an empty string", '""'],
    ["null", "null"],
  ])("changes nothing for %s on a change", async (_case, empty) => {
    const card = await filled();
    expect(await send("PUT", "/3/testcards/1097", `"Active":${empty},"Rule":${empty},"Size":${empty}`)).toEqual({ status: 200, ...card });
    expect(cards.inputs.at(-1)).toEqual({});
  });

  it("clears a size and a VAT code with API_BLANK, on a create and on a change, and refuses it in every other field", async () => {
    expect(await send("POST", "/3/testcards", '"Name":"Bank","Number":1097,"Size":"API_BLANK","VATCode":"API_BLANK"')).toEqual({ status: 201, ...CARD });
    expect(cards.inputs).toEqual([{ name: "Bank", number: 1097, size: null, vatCode: null }]);
    await send("PUT", "/3/testcards/1097", '"Size":7281,"VATCode":"MP1"');
    expect(await send("PUT", "/3/testcards/1097", '"Size":"API_BLANK","VATCode":"API_BLANK"')).toEqual({ status: 200, ...CARD });
    for (const [method, path, needed] of [
      ["POST", "/3/testcards", '"Name":"Bank","Number":1098,'],
      ["PUT", "/3/testcards/1097", ""],
    ] as const) {
      expect(await send(method, path, `${needed}"Active":"API_BLANK"`), method).toBe(NOT_A_BOOLEAN("API_BLANK"));
      expect(await send(method, path, `${needed}"Rule":"API_BLANK"`), method).toBe(MISSING("Rule"));
    }
    expect(await send("POST", "/3/testcards", '"Name":"Bank","Number":"API_BLANK"')).toBe(NOT_WHOLE("Number"));
  });

  it("refuses a value of another kind on a create and on a change, before the operation runs", async () => {
    await filled();
    const before = cards.inputs.length;
    for (const [method, path] of [
      ["POST", "/3/testcards"],
      ["PUT", "/3/testcards/1097"],
    ] as const) {
      expect(await send(method, path, '"Active":"true"'), method).toBe(NOT_A_BOOLEAN("true"));
      expect(await send(method, path, '"Active":1'), method).toBe(NOT_A_BOOLEAN("1"));
      expect(await send(method, path, '"Rule":"allowed"'), method).toBe(MISSING("Rule"));
      expect(await send(method, path, '"Size":"1.0"'), method).toBe(NOT_WHOLE("Size"));
      expect(await send(method, path, '"Size":10.5'), method).toBe(NOT_WHOLE("Size"));
    }
    expect(await send("POST", "/3/testcards", '"Number":"12a4"')).toBe(NOT_WHOLE("Number"));
    expect(cards.inputs).toHaveLength(before);
  });

  it.each(["0", "-1", "10000", '"-5"', "2147483648", "9007199254740993", "9223372036854775808", "1e33"])(
    "answers the number %s, which the operation does not take, with the route's answer for its field",
    async (number) => {
      expect(await send("POST", "/3/testcards", `"Name":"Bank","Number":${number}`)).toBe(NOT_A_NUMBER_OF_FOUR);
      expect(cards.inputs).toEqual([]);
    },
  );

  it.each(["-1", "2147483648", "9223372036854775808", "1e33"])("answers the size %s, which the operation does not take, with code 0, as its default", async (size) => {
    expect(await send("POST", "/3/testcards", `"Name":"Bank","Number":1097,"Size":${size}`)).toBe(MISSING("Size"));
    expect(cards.inputs).toEqual([]);
  });

  it("takes 1.0 and 1e3 as the whole numbers they are", async () => {
    expect(await send("POST", "/3/testcards", '"Name":"Bank","Number":1097.0,"Size":1e3')).toEqual({ status: 201, ...CARD, Size: 1000 });
  });
});
