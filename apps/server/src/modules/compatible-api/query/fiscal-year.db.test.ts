// SPDX-License-Identifier: AGPL-3.0-only

// The fiscal year of a compatible request (issue #14, The fiscal year, Q7;
// plan 2.8, D13, D52), through the test-only list of a company's accounts
// on a real database. financialyear is the year's Id, its number in the
// company; financialyeardate picks the year that holds the date, its first
// and last day included. When both come, the date decides, and financialyear
// is not read at all. A per-year item's @url ends with ?financialyear=<Id>,
// also when the request named no year. The company, its two years and its
// accounts are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, bearer, buildTestApp, testResolver, tokenPrincipalOf, type AppPool } from "../../../../test/api.ts";
import { COMPATIBLE_TEST_REGISTRY, COMPATIBLE_TEST_ROUTES, compatibleTestHandlers } from "../../../../test/compatible.ts";
import { freshDatabase, type TestDatabase } from "../../../../test/database.ts";
import { TEST_PUBLIC_ORIGIN } from "../../../../test/api.ts";
import { addAccount, addCompany, addFiscalYear, someUser } from "../../../../test/ledger.ts";
import type { ServerApp } from "../../../app.ts";

/** An account as the list answers it. */
interface Item {
  readonly "@url": string;
  readonly Number: number;
  readonly Year: number;
}

describe("the fiscal year of a compatible request", () => {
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
    const first = await addFiscalYear(app, company, { from: "2026-01-01", to: "2026-12-31" }, who);
    const second = await addFiscalYear(app, company, { from: "2027-01-01", to: "2027-12-31" }, who);
    expect([first.year_number, second.year_number]).toEqual([1, 2]);
    await addAccount(app, company, first.id, { number: 3001, description: "Konto ett" }, who);
    await addAccount(app, company, second.id, { number: 3001, description: "Konto ett" }, who);
    await addAccount(app, company, second.id, { number: 3002, description: "Konto två" }, who);
    pool = appPool(db, 2);
    server = buildTestApp({
      database: pool.database,
      registry: COMPATIBLE_TEST_REGISTRY,
      handlers: compatibleTestHandlers(),
      compatibleRoutes: COMPATIBLE_TEST_ROUTES,
      report: (error) => reports.push(error),
      resolve: testResolver({ reader: await tokenPrincipalOf(company, { scopes: ["bookkeeping"] }) }),
    });
  });

  afterAll(async () => {
    expect(reports).toEqual([]);
    await pool.pool.end();
    await db.close();
  });

  async function get(search: string): Promise<{ status: number; text: string }> {
    const response = await server.hono.request(`/3/testaccounts${search}`, { headers: bearer("reader") });
    return { status: response.status, text: await response.text() };
  }

  /** The accounts that the list gives, as year and number. */
  async function accounts(search: string): Promise<string[]> {
    const { status, text } = await get(search);
    expect(status, text).toBe(200);
    return (JSON.parse(text) as { TestAccounts: Item[] }).TestAccounts.map((item) => `${String(item.Year)}:${String(item.Number)}`);
  }

  /** The body of a 400 with lower-case keys. */
  function refusal(code: number, message: string): { status: number; text: string } {
    return { status: 400, text: `{"ErrorInformation":{"error":1,"message":"${message}","code":${String(code)}}}` };
  }

  const NOT_NUMERIC = refusal(2000647, "Endast numeriskt id \\u00e4r till\\u00e5tet.");
  const NO_SUCH_YEAR = refusal(2000689, "Bokf\\u00f6rings\\u00e5ret existerar inte.");
  const INTERNAL = refusal(1000029, "Internal error");
  const DATE_FORM = refusal(2000690, "Felaktigt datumformat f\\u00f6r GET-parameter financialyeardate.");
  const NO_YEAR_FOR_DATE = refusal(2001415, "Inget bokf\\u00f6rings\\u00e5r existerar f\\u00f6r valt datum.");
  const BAD_DATE = refusal(2000302, "Failed to format date. Not given in any of the valid formats.");

  it("lists the accounts of the year that financialyear names, and of every year with no year named", async () => {
    expect(await accounts("?financialyear=1")).toEqual(["1:3001"]);
    expect(await accounts("?financialyear=2")).toEqual(["2:3001", "2:3002"]);
    expect(await accounts("?financialyear=02")).toEqual(["2:3001", "2:3002"]);
    expect(await accounts("")).toEqual(["1:3001", "2:3001", "2:3002"]);
  });

  it.each(["abc", "", "1.0", "+1", "1e0", " 1", "0x1"])("refuses financialyear=%j with 2000647", async (value) => {
    expect(await get(`?financialyear=${encodeURIComponent(value)}`)).toEqual(NOT_NUMERIC);
  });

  it.each(["3", "0", "-1", "2147483647", "-2147483648"])("refuses financialyear=%s, which names no year of the company, with 2000689", async (value) => {
    expect(await get(`?financialyear=${value}`)).toEqual(NO_SUCH_YEAR);
  });

  it.each(["12345678901", "2147483648", "-2147483649", "99999999999999999999999999999"])(
    "refuses financialyear=%s, past PostgreSQL's integer, with 1000029, and reports nothing",
    async (value) => {
      expect(await get(`?financialyear=${value}`)).toEqual(INTERNAL);
    },
  );

  it("refuses financialyeardate without dashes with 2000690", async () => {
    expect(await get("?financialyeardate=20260615")).toEqual(DATE_FORM);
  });

  it.each(["abc", "", "2026-6-15", "2026/06/15", "2026-02-29", "2026-13-01", "2026-06-15 12:00", "0000-06-15", "202606150"])(
    "refuses financialyeardate=%j, which is no date, with 2000302",
    async (value) => {
      expect(await get(`?financialyeardate=${encodeURIComponent(value)}`)).toEqual(BAD_DATE);
    },
  );

  it.each(["2025-12-31", "2028-01-01", "1999-06-15"])("refuses financialyeardate=%s, in no year of the company, with 2001415", async (value) => {
    expect(await get(`?financialyeardate=${value}`)).toEqual(NO_YEAR_FOR_DATE);
  });

  it("picks the year that holds the date, its first and last day included", async () => {
    expect(await accounts("?financialyeardate=2026-01-01")).toEqual(["1:3001"]);
    expect(await accounts("?financialyeardate=2026-06-15")).toEqual(["1:3001"]);
    expect(await accounts("?financialyeardate=2026-12-31")).toEqual(["1:3001"]);
    expect(await accounts("?financialyeardate=2027-01-01")).toEqual(["2:3001", "2:3002"]);
    expect(await accounts("?financialyeardate=2027-12-31")).toEqual(["2:3001", "2:3002"]);
  });

  it("lets financialyeardate decide when both come, and never reads financialyear then", async () => {
    expect(await accounts("?financialyeardate=2027-06-01&financialyear=99")).toEqual(["2:3001", "2:3002"]);
    expect(await accounts("?financialyear=1&financialyeardate=2027-06-01")).toEqual(["2:3001", "2:3002"]);
    expect(await accounts("?financialyear=abc&financialyeardate=2026-06-15")).toEqual(["1:3001"]);
    expect(await accounts("?financialyear=12345678901&financialyeardate=2026-06-15")).toEqual(["1:3001"]);
    expect(await get("?financialyear=1&financialyeardate=20260615")).toEqual(DATE_FORM);
  });

  it("ends each item's @url with ?financialyear=<Id>, also when the request named no year", async () => {
    const { text } = await get("");
    const urls = (JSON.parse(text) as { TestAccounts: Item[] }).TestAccounts.map((item) => item["@url"]);
    expect(urls).toEqual([
      `${TEST_PUBLIC_ORIGIN}/3/testaccounts/3001?financialyear=1`,
      `${TEST_PUBLIC_ORIGIN}/3/testaccounts/3001?financialyear=2`,
      `${TEST_PUBLIC_ORIGIN}/3/testaccounts/3002?financialyear=2`,
    ]);
    expect(text).toContain(`"@url":"https:\\/\\/nortfox.example\\/3\\/testaccounts\\/3001?financialyear=1"`);
    const named = await get("?financialyeardate=2027-03-01");
    expect((JSON.parse(named.text) as { TestAccounts: Item[] }).TestAccounts.map((item) => item["@url"])).toEqual([
      `${TEST_PUBLIC_ORIGIN}/3/testaccounts/3001?financialyear=2`,
      `${TEST_PUBLIC_ORIGIN}/3/testaccounts/3002?financialyear=2`,
    ]);
  });
});
