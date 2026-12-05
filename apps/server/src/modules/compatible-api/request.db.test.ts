// SPDX-License-Identifier: AGPL-3.0-only

// A request with two problems gets only the first, in the order of the
// checks (issue #14, W5; plan D42, 2.3), at each of its seven boundaries,
// on a real database: the route, the token, the scope and the permission,
// the Accept and the Content-Type, the query's names, their values, the
// fiscal year, then the body. Seen on the established API: the route
// before the token and the values, and a missing scope before an unknown
// name and before a bad value, on a list that refuses both. The rest is
// NortFox's default. A body past 1 MiB gets 413 in the body's place (#152).
// After the body comes a path id past PostgreSQL's integer, which stands
// for the endpoint's own answer. The company and its year are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, bearer, buildTestApp, testResolver, tokenPrincipalOf, type AppPool } from "../../../test/api.ts";
import { COMPATIBLE_TEST_REGISTRY, COMPATIBLE_TEST_ROUTES, compatibleTestHandlers } from "../../../test/compatible.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { addCompany, addFiscalYear, someUser } from "../../../test/ledger.ts";
import { BODY_LIMIT } from "../../api/v1.ts";
import type { ServerApp } from "../../app.ts";

const CODE = /"[Cc]ode":([0-9]+)/;

describe("the order of a compatible request's checks, on a real database", () => {
  let db: TestDatabase;
  let app: Client;
  let pool: AppPool;
  let server: ServerApp;
  const reports: unknown[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    const who = someUser();
    const company = await addCompany(app, who);
    await addFiscalYear(app, company, { from: "2026-01-01", to: "2026-12-31" }, who);
    pool = appPool(db, 2);
    server = buildTestApp({
      database: pool.database,
      registry: COMPATIBLE_TEST_REGISTRY,
      handlers: compatibleTestHandlers(),
      compatibleRoutes: COMPATIBLE_TEST_ROUTES,
      report: (error) => reports.push(error),
      resolve: testResolver({
        reader: await tokenPrincipalOf(company, { scopes: ["bookkeeping"] }),
        profile: await tokenPrincipalOf(company, { scopes: ["profile"] }),
        powerless: await tokenPrincipalOf(company, { scopes: ["bookkeeping"], permissions: [] }),
      }),
    });
  });

  afterAll(async () => {
    expect(reports).toEqual([]);
    await pool.pool.end();
    await db.close();
  });

  /** The status and the code of an answer, or its body when it has no code. */
  async function outcome(method: string, path: string, headers: Record<string, string> = {}, body?: string): Promise<string> {
    const answer = await server.hono.request(path, { method, headers, ...(body === undefined ? {} : { body }) });
    const text = await answer.text();
    return `${String(answer.status)} ${CODE.exec(text)?.[1] ?? text}`;
  }

  const JSON_BODY = { "content-type": "application/json" };

  it("the route before the token: a path with no route gets 2000764 with no token, a wrong one, and any query", async () => {
    expect(await outcome("GET", "/3/nosuch?limit=abc&foo=bar")).toBe("400 2000764");
    expect(await outcome("GET", "/3/testaccounts/1", bearer("unknown"))).toBe("400 2000764");
    expect(await outcome("PATCH", "/3/testthings/1", bearer("reader"))).toBe("400 2000764");
  });

  it("the token before the scope: no token gets 2000311, and a token that names nothing the 401", async () => {
    expect(await outcome("GET", "/3/testaccounts?foo=bar")).toBe("403 2000311");
    expect(await outcome("GET", "/3/testaccounts?limit=abc", bearer("unknown"))).toBe('401 {"message":"unauthorized"}');
  });

  it("the scope before the format, as NortFox's default", async () => {
    expect(await outcome("GET", "/3/testaccounts", { ...bearer("profile"), accept: "application/xml" })).toBe("400 2000663");
    expect(await outcome("GET", "/3/testaccounts", { ...bearer("powerless"), accept: "application/xml" })).toBe("400 2000663");
  });

  it("a missing scope before an unknown name and before a bad value, on a list that refuses both, as seen", async () => {
    expect(await outcome("GET", "/3/testaccounts?foo=bar", bearer("profile"))).toBe("400 2000663");
    expect(await outcome("GET", "/3/testaccounts?limit=abc", bearer("profile"))).toBe("400 2000663");
    expect(await outcome("GET", "/3/testaccounts?foo=bar", bearer("reader"))).toBe("400 2000588");
    expect(await outcome("GET", "/3/testaccounts?limit=abc", bearer("reader"))).toBe("400 2002585");
  });

  it("the Accept and the Content-Type before an unknown name", async () => {
    expect(await outcome("GET", "/3/testaccounts?foo=bar", { ...bearer("reader"), accept: "application/xml" })).toBe("400 1000030");
    expect(await outcome("POST", "/3/testthings?foo=bar", { ...bearer("reader"), "content-type": "text/plain", "content-length": "2" }, "{}")).toBe("400 1000031");
  });

  it("an unknown name before a bad value, in either order", async () => {
    expect(await outcome("GET", "/3/testaccounts?foo=bar&limit=abc", bearer("reader"))).toBe("400 2000588");
    expect(await outcome("GET", "/3/testaccounts?limit=abc&foo=bar", bearer("reader"))).toBe("400 2000588");
  });

  it("a bad value before the year", async () => {
    expect(await outcome("GET", "/3/testaccounts?limit=abc&financialyear=99", bearer("reader"))).toBe("400 2002585");
    expect(await outcome("GET", "/3/testaccounts?financialyeardate=2099-01-01&lastmodified=abc", bearer("reader"))).toBe("400 2000734");
    expect(await outcome("GET", "/3/testaccounts?financialyear=99", bearer("reader"))).toBe("400 2000689");
  });

  it("the year before the body", async () => {
    expect(await outcome("POST", "/3/testyearthings?financialyear=99", { ...bearer("reader"), ...JSON_BODY }, '{"Other":{}}')).toBe("400 2000689");
    expect(await outcome("POST", "/3/testyearthings?financialyeardate=2099-01-01", { ...bearer("reader"), ...JSON_BODY }, "{")).toBe("400 2001415");
    expect(await outcome("POST", "/3/testyearthings?financialyear=1", { ...bearer("reader"), ...JSON_BODY }, '{"Other":{}}')).toBe("400 2001392");
    expect(await outcome("POST", "/3/testyearthings?financialyear=1", { ...bearer("reader"), ...JSON_BODY }, '{"TestThing":{"Name":"Pennor"}}')).toBe(
      '201 {"TestThing":{"@url":"https:\\/\\/nortfox.example\\/3\\/testthings\\/1","Number":1,"Name":"Pennor","Amount":null,"AmountText":"","Rate":null,"Date":null}}',
    );
  });

  it("the year before a body past 1 MiB, which gets 413 with no body in the body's place", async () => {
    const past = { ...bearer("reader"), ...JSON_BODY, "content-length": String(BODY_LIMIT + 1) };
    expect(await outcome("POST", "/3/testyearthings?financialyear=99", past, "{}")).toBe("400 2000689");
    expect(await outcome("POST", "/3/testyearthings?financialyeardate=2099-01-01", past, "{}")).toBe("400 2001415");
    expect(await outcome("POST", "/3/testyearthings?financialyear=1", past, "{}")).toBe("413 ");
    expect(await outcome("POST", "/3/testyearthings?financialyear=1", { ...bearer("reader"), ...JSON_BODY }, " ".repeat(BODY_LIMIT + 1))).toBe("413 ");
  });

  it("the body before a path id past PostgreSQL's integer", async () => {
    expect(await outcome("PUT", "/3/testthings/2147483648", { ...bearer("reader"), ...JSON_BODY }, '{"Other":{}}')).toBe("400 2001392");
    expect(await outcome("PUT", "/3/testthings/2147483648", { ...bearer("reader"), ...JSON_BODY }, '{"TestThing":{}}')).toBe("404 2000424");
    expect(await outcome("PUT", "/3/testthings/2147483648", { ...bearer("reader"), ...JSON_BODY, "content-length": String(BODY_LIMIT + 1) }, "{}")).toBe("413 ");
  });
});
