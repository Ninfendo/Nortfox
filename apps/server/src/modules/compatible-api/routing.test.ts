// SPDX-License-Identifier: AGPL-3.0-only

// The compatible surface's routing (issue #14, Paths and routing; W1, W2;
// plan D7, 2.3). A path is matched in its exact letter case, on the path as
// it came, after one trailing slash is dropped. No route, a path in the
// wrong case and a method that the path does not take get the bare 400 with
// 2000764, which names the method and the path as sent, without its leading
// slash and its query, with / written \/. HEAD, OPTIONS and PATCH are
// methods with no route: HEAD gets the 400 with no body. No answer has an
// Allow or a CORS header. A path id that is not an integer gets the bare 400
// with 2004968, and one past PostgreSQL's integer the route's answer for an
// id that names nothing, without asking the operation. A route may name the
// most characters that its path number takes, as an account's four, and the
// answer for a longer one, after every check of the request (issue #294, The
// answers 7); a negative number then names nothing. An error in a route
// is answered 500 with 1000003, never with problem details, and reported
// with an error id. No path under /3 gets the app's problem 404, and a body
// past 1 MiB gets 413 with no body, never /v1's problem 413.

import { beforeAll, describe, expect, it } from "vitest";
import { bearer, testResolver, tokenPrincipalOf } from "../../../test/api.ts";
import { FAILING_NUMBER, KNOWN_NUMBER, compatibleTestApp, type NumberedLog } from "../../../test/compatible.ts";
import { cardStore } from "../../../test/compatible-cards.ts";
import { BODY_LIMIT } from "../../api/v1.ts";
import type { ServerApp } from "../../app.ts";

const COMPANY = "0f5e7a3b-2c4d-4e6f-8a9b-1c2d3e4f5a6b";

/** An answer as these tests read it. */
interface Read {
  readonly status: number;
  readonly headers: readonly string[];
  readonly type: string | null;
  readonly cache: string | null;
  readonly text: string;
}

async function read(response: Response | Promise<Response>): Promise<Read> {
  const answer = await response;
  return {
    status: answer.status,
    headers: [...answer.headers.keys()],
    type: answer.headers.get("content-type"),
    cache: answer.headers.get("cache-control"),
    text: await answer.text(),
  };
}

/** The bare 2000764 that names `method` and `path`, the path with / as \/. */
function noRoute(method: string, path: string): Read {
  const written = path.replaceAll("/", "\\/");
  return {
    status: 400,
    headers: ["cache-control", "content-type"],
    type: "application/json",
    cache: "no-store",
    text: `{"error":1,"message":"No such route.(method: ${method}, path: ${written})","code":2000764}`,
  };
}

/** The test-only route's answer for thing 1. */
const THING = String.raw`{"TestThing":{"Number":1,"Name":"Kontorsmaterial","Amount":125}}`;

/** The test-only route's not-found row, which it also gives for an id past PostgreSQL's integer. */
const NOT_FOUND = '{"ErrorInformation":{"Error":1,"Message":"Kan inte hitta bokf\\u00f6rings\\u00e5ret.","Code":2000424}}';

describe("the compatible routing", () => {
  let app: ServerApp;
  const log: NumberedLog = { asked: [] };
  const reports: { error: unknown; errorId: string | undefined }[] = [];

  beforeAll(async () => {
    app = compatibleTestApp(
      {
        resolve: testResolver({
          reader: await tokenPrincipalOf(COMPANY, { scopes: ["bookkeeping"] }),
          profile: await tokenPrincipalOf(COMPANY, { scopes: ["profile"] }),
        }),
        report: (error, errorId) => reports.push({ error, errorId }),
      },
      log,
    );
  });

  function get(path: string, init: RequestInit = {}): Promise<Read> {
    return read(app.hono.request(path, { ...init, headers: { ...bearer("reader"), ...(init.headers as Record<string, string> | undefined) } }));
  }

  describe("W1: the path", () => {
    it("answers a path with one trailing slash as the path without it", async () => {
      expect(await get("/3/testthings/1/")).toEqual(await get("/3/testthings/1"));
      expect((await get("/3/testthings/1/")).text).toBe(THING);
      const scope = await read(app.hono.request("/3/companyinformation/", { headers: bearer("reader") }));
      expect(scope).toEqual(await read(app.hono.request("/3/companyinformation", { headers: bearer("reader") })));
      expect(scope.text).toContain('"code":2000663');
    });

    it.each([
      ["/3/companyinformation/1", "3/companyinformation/1"],
      ["/3/CompanyInformation", "3/CompanyInformation"],
      ["/3/companyinformation//", "3/companyinformation//"],
      ["/3/nosuch?limit=abc", "3/nosuch"],
      ["/3/company%69nformation", "3/company%69nformation"],
      ["/3/testthings", "3/testthings"],
      ["/3/testthings/1/x", "3/testthings/1/x"],
      ["/3/testthings//", "3/testthings//"],
      ["/3", "3"],
      ["/3/", "3/"],
    ])("gives %s the bare 2000764 naming the path as sent, without its leading slash and its query", async (path, named) => {
      expect(await get(path)).toEqual(noRoute("GET", named));
    });

    it.each(["POST", "PUT", "DELETE", "OPTIONS", "PATCH"])("gives %s on a known path the bare 2000764 naming its method", async (method) => {
      expect(await get("/3/companyinformation", { method })).toEqual(noRoute(method, "3/companyinformation"));
    });

    it("gives HEAD the 400 with application/json and no body, also on a known path", async () => {
      for (const path of ["/3/companyinformation", "/3/nosuch"]) {
        expect(await get(path, { method: "HEAD" })).toEqual({ ...noRoute("HEAD", path.slice(1)), text: "" });
      }
    });

    it("gives no Allow and no CORS header, also on OPTIONS with an Origin and a preflight's headers", async () => {
      const answer = await app.hono.request("/3/companyinformation", {
        method: "OPTIONS",
        headers: { origin: "https://program.example.com", "access-control-request-method": "GET" },
      });
      expect([...answer.headers.keys()]).toEqual(["cache-control", "content-type"]);
    });

    it("never gives a path under /3 the app's problem details: no problem 404, and no problem 413 for a body past 1 MiB", async () => {
      for (const path of ["/3", "/3/", "/3/nosuch", "/3/v1/health"]) {
        expect((await read(app.hono.request(path))).type).toBe("application/json");
      }
      // A body past the limit, by its Content-Length and by its bytes: 413 with the wire's two headers and no body.
      const json = { ...bearer("reader"), "content-type": "application/json" };
      const counted = app.hono.request("/3/testthings", { method: "POST", headers: { ...json, "content-length": String(BODY_LIMIT + 1) }, body: "{}" });
      const streamed = app.hono.request("/3/testthings", { method: "POST", headers: json, body: " ".repeat(BODY_LIMIT + 1) });
      for (const answer of [await read(counted), await read(streamed)]) {
        expect(answer).toEqual({ status: 413, headers: ["cache-control", "content-type"], type: "application/json", cache: "no-store", text: "" });
      }
    });
  });

  describe("W2: a path id", () => {
    it.each(["abc", "1.5", "+1", "1e3", "0x10", "%31"])("answers the id %s with the bare 2004968", async (id) => {
      expect(await get(`/3/testthings/${id}`)).toEqual({
        status: 400,
        headers: ["cache-control", "content-type"],
        type: "application/json",
        cache: "no-store",
        text: '{"error":1,"message":"F\\u00e4ltet id \\u00e4r inte ett heltal","code":2004968}',
      });
    });

    it("gives 2004968 before it reads the token", async () => {
      expect((await read(app.hono.request("/3/testthings/abc"))).text).toContain('"code":2004968');
    });

    it.each(["2147483648", "-2147483649", "99999999999999999999999999999"])(
      "answers the id %s, past PostgreSQL's integer, with the route's answer for an id that names nothing, without asking the operation, and reports nothing",
      async (id) => {
        const asked = log.asked.length;
        const before = reports.length;
        expect(await get(`/3/testthings/${id}`)).toEqual({ status: 404, headers: ["cache-control", "content-type"], type: "application/json", cache: "no-store", text: NOT_FOUND });
        expect(log.asked.length).toBe(asked);
        expect(reports.length).toBe(before);
      },
    );

    it("passes an id at PostgreSQL's bounds to the operation, which refuses one that names nothing with the route's row", async () => {
      for (const id of ["2147483647", "-2147483648", "007"]) {
        expect((await get(`/3/testthings/${id}`)).text).toBe(NOT_FOUND);
      }
      expect(log.asked.slice(-3)).toEqual(["2147483647", "-2147483648", "7"]);
    });

    it("answers the one thing that exists, with its exact amount", async () => {
      expect(await get(`/3/testthings/${String(KNOWN_NUMBER)}`)).toEqual({
        status: 200,
        headers: ["cache-control", "content-type"],
        type: "application/json",
        cache: "no-store",
        text: THING,
      });
    });

    it("reads an out-of-range id's token, scope and format before it answers", async () => {
      expect((await read(app.hono.request("/3/testthings/2147483648"))).text).toContain('"Code":2000311');
      expect((await read(app.hono.request("/3/testthings/2147483648", { headers: bearer("profile") }))).text).toContain('"code":2000663');
    });
  });

  describe("a path number of at most four characters", () => {
    const cards = cardStore();
    let shop: ServerApp;

    beforeAll(async () => {
      cards.cards.set(999, { number: 999, name: "Kassa", active: true, vatCode: null, rule: "allowed", size: null });
      shop = compatibleTestApp(
        {
          resolve: testResolver({
            writer: await tokenPrincipalOf(COMPANY, { scopes: ["bookkeeping"] }),
            profile: await tokenPrincipalOf(COMPANY, { scopes: ["profile"] }),
          }),
          report: (error, errorId) => reports.push({ error, errorId }),
        },
        undefined,
        undefined,
        cards,
      );
    });

    /** A change of the card `number` that changes nothing: its answer's status and text. */
    async function change(number: string, token: string | null = "writer", body = '{"TestCard":{}}'): Promise<string> {
      const headers = { "content-type": "application/json", ...(token === null ? {} : bearer(token)) };
      const answer = await read(shop.hono.request(`/3/testcards/${number}`, { method: "PUT", headers, body }));
      expect(answer).toMatchObject({ type: "application/json", cache: "no-store" });
      return `${String(answer.status)} ${answer.text}`;
    }

    const TOO_LONG = String.raw`400 {"ErrorInformation":{"error":1,"message":"Kontot m\u00e5ste vara numeriskt och mellan ett till fyra tecken l\u00e5ngt.","code":2001452}}`;
    const NO_CARD = '404 {"ErrorInformation":{"Error":1,"Message":"Kan inte hitta kontot.","Code":2000423}}';

    it.each(["99999", "01930", "00000", "-1234", "-0001", "2147483648", "-2147483649", "9".repeat(1000)])(
      "answers %s with the route's answer for a longer one, counted on the text as sent, sign and zeros included, without asking the operation",
      async (number) => {
        const [asked, reported] = [cards.inputs.length, reports.length];
        expect(await change(number)).toBe(TOO_LONG);
        expect([cards.inputs.length, reports.length]).toEqual([asked, reported]);
      },
    );

    it.each(["-1", "-999", "-01"])("answers the negative number %s with the route's answer for an id that names nothing, without asking the operation, which takes digits alone", async (number) => {
      const [asked, reported] = [cards.inputs.length, reports.length];
      expect(await change(number)).toBe(NO_CARD);
      expect([cards.inputs.length, reports.length]).toEqual([asked, reported]);
    });

    it("passes 0, and a number that no card has, to the operation, whose own refusal has the same row", async () => {
      for (const number of ["0", "0000", "-0", "9999"]) {
        const asked = cards.inputs.length;
        expect(await change(number), number).toBe(NO_CARD);
        expect(cards.inputs.length, number).toBe(asked + 1);
      }
    });

    it("answers 0999 with card 999", async () => {
      const answer = await change("0999");
      expect(answer).toMatch(/^200 /);
      expect(answer).toBe(await change("999"));
      expect(answer).toContain('"Name":"Kassa","Number":999,');
    });

    it("gives every other problem of the request before it", async () => {
      expect(await change("99999", null)).toMatch(/^403 .*"Code":2000311/);
      expect(await change("99999", "profile")).toContain('"code":2000663');
      expect(await change("99999?foo=bar")).toContain('"code":2000588');
      expect(await change("99999", "writer", "{")).toContain('"code":2002115');
      expect(await change("99999", "writer", '{"TestCard":{"Colour":"red"}}')).toContain('"code":2001399');
      expect(await change("99999", "writer", '{"TestCard":{"Number":1}}')).toContain('"code":2000342');
      expect(await change("99999", "writer", '{"TestCard":{"Number":99999}}')).toBe(TOO_LONG);
      expect(await change("-1", "writer", "{")).toContain('"code":2002115');
    });

    it("still answers a number that is no integer with the bare 2004968, and leaves a route that names no length as it was", async () => {
      expect(await change("12a45")).toMatch(/^400 \{"error":1,.*"code":2004968\}$/);
      expect((await get("/3/testthings/-2147483648")).text).toBe(NOT_FOUND);
      expect(log.asked.at(-1)).toBe("-2147483648");
    });
  });

  describe("an error in a route", () => {
    it("answers 500 with 1000003, lower-case keys and application/json, never problem details, and reports it with an error id", async () => {
      const before = reports.length;
      expect(await get(`/3/testthings/${String(FAILING_NUMBER)}`)).toEqual({
        status: 500,
        headers: ["cache-control", "content-type"],
        type: "application/json",
        cache: "no-store",
        text: '{"ErrorInformation":{"error":1,"message":"System exception","code":1000003}}',
      });
      expect(reports.slice(before)).toEqual([{ error: new Error("The test made the read fail."), errorId: expect.stringMatching(/^[0-9a-f-]{36}$/) as unknown }]);
    });

    it("answers a resolver that fails the same way", async () => {
      const failing = compatibleTestApp({
        resolve: () => Promise.reject(new Error("The test made the resolver fail.")),
        report: (error, errorId) => reports.push({ error, errorId }),
      });
      const before = reports.length;
      const answer = await read(failing.hono.request("/3/companyinformation", { headers: bearer("anyone") }));
      expect(answer).toMatchObject({ status: 500, type: "application/json", text: '{"ErrorInformation":{"error":1,"message":"System exception","code":1000003}}' });
      expect(reports.slice(before).map((told) => told.error)).toEqual([new Error("The test made the resolver fail.")]);
    });
  });
});
