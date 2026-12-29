// SPDX-License-Identifier: AGPL-3.0-only

// Two things of an answer that the account's endpoints need (issue #294, The
// answers 5 and 6), through the test-only cards. The answer to a deletion is
// a 204 with no body and Content-Type: text/html; charset=UTF-8, also on a
// connection that stays open for the next request; its refusals are errors
// like any other's. And a route's output knows which fields the same body
// cleared, by their established names.

import { Agent, request } from "node:http";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bearer, testResolver, tokenPrincipalOf } from "../../../test/api.ts";
import { COMPATIBLE_TEST_ROUTES, TEST_NUMBERED_ROUTE, compatibleTestApp } from "../../../test/compatible.ts";
import { TEST_CHANGE_CARD_ROUTE, cardStore, type CardStore } from "../../../test/compatible-cards.ts";
import type { Principal } from "../../api/context.ts";
import type { ServerApp } from "../../app.ts";
import { startServer } from "../../start.ts";
import type { CompatibleRoute } from "./route.ts";

const COMPANY = "8d1e2f30-4a5b-4c6d-9e7f-1a2b3c4d5e6f";

describe("what an answer holds", () => {
  let app: ServerApp;
  let cards: CardStore;
  let writer: Principal;
  const reports: unknown[] = [];

  beforeAll(async () => {
    writer = await tokenPrincipalOf(COMPANY, { scopes: ["bookkeeping"] });
  });

  beforeEach(() => {
    reports.length = 0;
    cards = cardStore();
    for (const number of [1097, 1920, 1930]) {
      cards.cards.set(number, { number, name: "Bank", active: true, vatCode: null, rule: "allowed", size: 7281 });
    }
    cards.vouchers.set(1920, 1).set(1930, 12);
    app = compatibleTestApp({ resolve: testResolver({ writer }), report: (error) => reports.push(error) }, undefined, undefined, cards);
  });

  /** The answer to a DELETE of `path`: its status, its two headers and its text. */
  async function remove(path: string, headers: Record<string, string> = bearer("writer")): Promise<string> {
    const answer = await app.hono.request(path, { method: "DELETE", headers });
    expect([...answer.headers.keys()]).toEqual(["cache-control", "content-type"]);
    expect(reports).toEqual([]);
    return `${String(answer.status)} ${String(answer.headers.get("content-type"))} ${String(answer.headers.get("cache-control"))} [${await answer.text()}]`;
  }

  const GONE = "204 text/html; charset=UTF-8 no-store []";

  /** A 400 with lower-case keys. */
  const refusal = (code: number, message: string): string => `400 application/json no-store [{"ErrorInformation":{"error":1,"message":"${message}","code":${String(code)}}}]`;

  it("answers a deletion with 204, text/html and no body, and a second one with the route's not-found row", async () => {
    expect(await remove("/3/testcards/1097")).toBe(GONE);
    expect(cards.cards.has(1097)).toBe(false);
    expect(await remove("/3/testcards/1097")).toBe('404 application/json no-store [{"ErrorInformation":{"Error":1,"Message":"Kan inte hitta kontot.","Code":2000423}}]');
  });

  it("answers what a deletion refuses with JSON, as every other error", async () => {
    const bound = (number: number, vouchers: string): string => refusal(2001251, String.raw`Konto ${String(number)} \u00e4r kopplat till ${vouchers} och kan inte raderas.`);
    expect(await remove("/3/testcards/1920")).toBe(bound(1920, "1 verifikation"));
    expect(await remove("/3/testcards/1930")).toBe(bound(1930, "12 verifikationer"));
    expect(await remove("/3/testcards/01097")).toBe(refusal(2001452, String.raw`Kontot m\u00e5ste vara numeriskt och mellan ett till fyra tecken l\u00e5ngt.`));
    expect(await remove("/3/testcards/1097?foo=bar")).toBe(refusal(2000588, "Ogiltig parameter i anropet."));
    expect(await remove("/3/testcards/1097", {})).toContain("403 application/json no-store");
    expect([...cards.cards.keys()]).toEqual([1097, 1920, 1930]);
  });

  it("sends a deletion's answer through a server with no body, and takes the next request on the same connection", async () => {
    const server = await startServer({ app, port: 0 });
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    const send = (method: string, path: string): Promise<string> =>
      new Promise((resolve, reject) => {
        const sent = request({ host: "127.0.0.1", port: server.port, path, method, agent, headers: bearer("writer") }, (answer) => {
          let text = "";
          answer.setEncoding("utf8");
          answer.on("data", (chunk: string) => {
            text += chunk;
          });
          answer.on("end", () => {
            const { "content-type": type, "cache-control": cache, "content-length": length, "transfer-encoding": coding } = answer.headers;
            resolve(`${String(answer.statusCode)} ${String(type)} ${String(cache)} ${String(length)} ${String(coding)} [${text}] ${String(sent.reusedSocket)}`);
          });
        });
        sent.on("error", reject);
        sent.end();
      });
    try {
      expect(await send("DELETE", "/3/testcards/1097")).toBe("204 text/html; charset=UTF-8 no-store undefined undefined [] false");
      expect(await send("DELETE", "/3/testcards/1097")).toMatch(/^404 application\/json no-store .* true$/);
    } finally {
      agent.destroy();
      await server.close();
    }
  });

  it("gives a route's output the names of the fields that the same body cleared, and none when it cleared none or the route reads no body", async () => {
    const cleared = (route: CompatibleRoute, path: string): CompatibleRoute => ({ ...route, path, output: (_output, answer) => ({ Cleared: [...answer.cleared] }) });
    const telling = compatibleTestApp(
      {
        resolve: testResolver({ writer }),
        compatibleRoutes: [...COMPATIBLE_TEST_ROUTES, cleared(TEST_CHANGE_CARD_ROUTE, "/3/clearedcards/{number}"), cleared(TEST_NUMBERED_ROUTE, "/3/clearedthings/{number}")],
      },
      undefined,
      undefined,
      cards,
    );
    const change = async (body: string): Promise<string> => {
      const headers = { ...bearer("writer"), "content-type": "application/json" };
      const answer = await telling.hono.request("/3/clearedcards/1097", { method: "PUT", headers, body: `{"TestCard":{${body}}}` });
      return answer.text();
    };
    expect(await change('"VATCode":null,"Name":"Bank","Size":"API_BLANK","Active":""')).toBe('{"Cleared":["Size","VATCode"]}');
    expect(await change('"Size":"API_BLANK"')).toBe('{"Cleared":["Size"]}');
    expect(await change('"Size":null,"Rule":null,"Active":false,"Lots":null')).toBe('{"Cleared":[]}');
    expect(await change("")).toBe('{"Cleared":[]}');
    const read = await telling.hono.request("/3/clearedthings/1", { headers: bearer("writer") });
    expect(await read.text()).toBe('{"Cleared":[]}');
  });
});
