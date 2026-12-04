// SPDX-License-Identifier: AGPL-3.0-only

// The order of a compatible request's checks (issue #14, W5; plan D42, 2.3),
// on the fake database: the route, the token, the scope and the
// permission, the Accept and the Content-Type, the query's names, then its
// values. A request with two problems gets only the first. Seen on the
// established API: the route comes before the token and before the query's
// values, and the scope before the query. request.db.test.ts shows the
// boundaries that need a real database: a value before the year, and the
// year before the body.

import { getMe } from "@nortfox/contract";
import { beforeAll, describe, expect, it } from "vitest";
import { bearer, personOf, testResolver, tokenPrincipalOf } from "../../../test/api.ts";
import { COMPATIBLE_TEST_ROUTES, compatibleTestApp } from "../../../test/compatible.ts";
import type { ServerApp } from "../../app.ts";
import { compatibleRoute } from "./route.ts";

const COMPANY = "3c1d2e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

const CODE = /"[Cc]ode":([0-9]+)/;

describe("the order of a compatible request's checks", () => {
  let app: ServerApp;

  beforeAll(async () => {
    app = compatibleTestApp({
      resolve: testResolver({
        reader: await tokenPrincipalOf(COMPANY, { scopes: ["bookkeeping", "companyinformation"] }),
        profile: await tokenPrincipalOf(COMPANY, { scopes: ["profile"] }),
        powerless: await tokenPrincipalOf(COMPANY, { scopes: ["bookkeeping"], permissions: [] }),
      }),
    });
  });

  /** The status and the code of an answer, or its body when it has no code. */
  async function outcome(path: string, headers: Record<string, string> = {}): Promise<string> {
    const answer = await app.hono.request(path, { headers });
    const text = await answer.text();
    return `${String(answer.status)} ${CODE.exec(text)?.[1] ?? text}`;
  }

  it.each([
    ["no token", {}],
    ["a token that names nothing", bearer("unknown")],
    ["a token without the scope", bearer("profile")],
  ])("gives a wrong route with %s 2000764, also with limit=abc", async (_case, headers) => {
    expect(await outcome("/3/nosuch", headers)).toBe("400 2000764");
    expect(await outcome("/3/nosuch?limit=abc", headers)).toBe("400 2000764");
    expect(await outcome("/3/companyinformation/1?limit=abc", headers)).toBe("400 2000764");
  });

  it("gives no token 2000311 before a missing scope and before the format", async () => {
    expect(await outcome("/3/companyinformation")).toBe("403 2000311");
    expect(await outcome("/3/testthings/1", { accept: "application/xml" })).toBe("403 2000311");
  });

  it("gives a token that names nothing the 401 before the scope and the format", async () => {
    expect(await outcome("/3/testthings/1", { ...bearer("unknown"), accept: "application/xml" })).toBe('401 {"message":"unauthorized"}');
  });

  it("gives a token without the scope 2000663, before the format", async () => {
    expect(await outcome("/3/companyinformation", bearer("profile"))).toBe("400 2000663");
    expect(await outcome("/3/testthings/1", { ...bearer("profile"), accept: "application/xml" })).toBe("400 2000663");
  });

  it("gives a call that the person's role may not make 2000663, check point 15's default, before the format", async () => {
    expect(await outcome("/3/testthings/1", bearer("powerless"))).toBe("400 2000663");
    expect(await outcome("/3/testthings/1", { ...bearer("powerless"), accept: "application/xml" })).toBe("400 2000663");
  });

  it("gives the format's problem once the token may call the route", async () => {
    expect(await outcome("/3/testthings/1", { ...bearer("reader"), accept: "application/xml" })).toBe("400 1000030");
    expect(await outcome("/3/testthings/1", bearer("reader"))).toBe("200 " + '{"TestThing":{"Number":1,"Name":"Kontorsmaterial","Amount":125}}');
  });

  it("gives the format's problem before an unknown name and before a bad value", async () => {
    expect(await outcome("/3/testthings/1?foo=bar", { ...bearer("reader"), accept: "application/xml" })).toBe("400 1000030");
    expect(await outcome("/3/testthings/1?limit=abc", { ...bearer("reader"), accept: "text/html" })).toBe("400 1000030");
    const body = { "content-type": "text/plain", "content-length": "2" };
    expect(await outcome("/3/testthings/1?foo=bar", { ...bearer("reader"), ...body })).toBe("400 1000031");
  });

  it("gives an unknown name before a bad value, and a bad value once the names pass", async () => {
    expect(await outcome("/3/testthings/1?limit=abc&foo=bar", bearer("reader"))).toBe("400 2000588");
    expect(await outcome("/3/testthings/1?Limit=1", bearer("reader"))).toBe("400 2000588");
    expect(await outcome("/3/testthings/1?limit=abc", bearer("reader"))).toBe("400 2002585");
    expect(await outcome("/3/testthings/1?limit=1", bearer("reader"))).toBe("200 " + '{"TestThing":{"Number":1,"Name":"Kontorsmaterial","Amount":125}}');
  });

  it("gives the scope's problem before an unknown name and before a bad value", async () => {
    expect(await outcome("/3/testthings/1?foo=bar", bearer("profile"))).toBe("400 2000663");
    expect(await outcome("/3/testthings/1?limit=abc", bearer("profile"))).toBe("400 2000663");
  });
});

describe("a compatible request that names a fiscal year", () => {
  it("is a fault of the server when its principal has no company, which no compatible token lacks", async () => {
    const reports: unknown[] = [];
    // A test-only route to an operation of a signed-in person, which works in the credential's company and checks no permission.
    const route = compatibleRoute({
      method: "GET",
      path: "/3/testme",
      operation: getMe,
      query: { names: ["financialyear"], others: "refuse" },
      input: () => ({ query: {}, body: undefined }),
      output: (me) => me,
    });
    const app = compatibleTestApp({ resolve: testResolver({ nobody: personOf() }), compatibleRoutes: [...COMPATIBLE_TEST_ROUTES, route], report: (error) => reports.push(error) });
    const answer = await app.hono.request("/3/testme?financialyear=1", { headers: bearer("nobody") });
    expect(answer.status).toBe(500);
    expect(await answer.text()).toBe('{"ErrorInformation":{"error":1,"message":"System exception","code":1000003}}');
    expect(reports).toEqual([new Error("A compatible request that names a fiscal year has a principal with no company.")]);
  });
});
