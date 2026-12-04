// SPDX-License-Identifier: AGPL-3.0-only

// Paging a compatible list (issue #14, Paging, Q2, Q3, Q4 and Q5 on a
// list; plan 2.6, D52), through a test-only list of a company's accounts on
// a real database: GET /3/testaccounts answers a page past the last with
// page 1 again, and GET /3/testpagedaccounts, the same list, refuses it with
// 2001889. A list answers MetaInformation first, with integers. An empty
// list, and an offset at or past the end, give 0, 0 and 1. The companies,
// their accounts and the token are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, bearer, buildTestApp, testResolver, tokenPrincipalOf, type AppPool } from "../../../../test/api.ts";
import { COMPATIBLE_TEST_REGISTRY, COMPATIBLE_TEST_ROUTES, compatibleTestHandlers } from "../../../../test/compatible.ts";
import { freshDatabase, inTransaction, type TestDatabase } from "../../../../test/database.ts";
import { addCompany, addFiscalYear, someUser } from "../../../../test/ledger.ts";
import type { ServerApp } from "../../../app.ts";

/** The start of an escape, a backslash and u, so each expected escape below names its code unit in hex. */
const U = "\\u";

/** An account as the list answers it. */
interface Item {
  readonly Number: number;
  readonly Description: string;
  readonly Active: boolean;
  readonly Year: number;
}

/** A page as the list answers it. */
interface Page {
  readonly MetaInformation: { readonly "@TotalResources": number; readonly "@TotalPages": number; readonly "@CurrentPage": number };
  readonly TestAccounts: readonly Item[];
}

describe("paging a compatible list", () => {
  let db: TestDatabase;
  let app: Client;
  let pool: AppPool;
  let server: ServerApp;
  const reports: unknown[] = [];

  /** Adds `count` accounts to a new company with one year: numbers from 3001, each named so that the names sort the other way round. */
  async function companyWith(count: number): Promise<string> {
    const who = someUser();
    const company = await addCompany(app, who);
    const year = await addFiscalYear(app, company, { from: "2090-01-01", to: "2090-12-31" }, who);
    await inTransaction(app, { company, ...who }, async () => {
      await app.query(
        `INSERT INTO ledger.accounts (company_id, fiscal_year_id, number, description, active)
         SELECT $1, $2, 3000 + n, 'Konto ' || lpad(($3::integer + 1 - n)::text, 3, '0'), n % 4 <> 2 FROM generate_series(1, $3::integer) AS n`,
        [company, year.id, count],
      );
    });
    return company;
  }

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    const [big, small, empty] = [await companyWith(120), await companyWith(12), await companyWith(0)];
    pool = appPool(db, 2);
    server = buildTestApp({
      database: pool.database,
      registry: COMPATIBLE_TEST_REGISTRY,
      handlers: compatibleTestHandlers(),
      compatibleRoutes: COMPATIBLE_TEST_ROUTES,
      report: (error) => reports.push(error),
      resolve: testResolver({
        big: await tokenPrincipalOf(big, { scopes: ["bookkeeping"] }),
        small: await tokenPrincipalOf(small, { scopes: ["bookkeeping"] }),
        empty: await tokenPrincipalOf(empty, { scopes: ["bookkeeping"] }),
      }),
    });
  });

  afterAll(async () => {
    expect(reports).toEqual([]);
    await pool.pool.end();
    await db.close();
  });

  async function get(token: string, path: string): Promise<{ status: number; text: string }> {
    const response = await server.hono.request(path, { headers: bearer(token) });
    return { status: response.status, text: await response.text() };
  }

  /** A page of the list: its MetaInformation's three values, and the numbers of its accounts. */
  async function page(token: string, search: string, path = "/3/testaccounts"): Promise<{ meta: [number, number, number]; numbers: number[] }> {
    const { status, text } = await get(token, `${path}${search}`);
    expect(status, text).toBe(200);
    const body = JSON.parse(text) as Page;
    const meta = body.MetaInformation;
    return { meta: [meta["@TotalResources"], meta["@TotalPages"], meta["@CurrentPage"]], numbers: body.TestAccounts.map((item) => item.Number) };
  }

  /** The numbers from `first` to `last`. */
  function numbers(first: number, last: number): number[] {
    return Array.from({ length: last - first + 1 }, (_, index) => first + index);
  }

  /** The body of a 400 with lower-case keys. */
  function refusal(code: number, message: string): string {
    return `{"ErrorInformation":{"error":1,"message":"${message}","code":${String(code)}}}`;
  }

  const TOO_LARGE = refusal(2001357, `V${U}00e4rdet har ett f${U}00f6r stort v${U}00e4rde (9223372036854775807)`);

  it("answers MetaInformation first, before the list, with its three values as integers", async () => {
    const { text } = await get("small", "/3/testaccounts?limit=2");
    expect(text.startsWith('{"MetaInformation":{"@TotalResources":12,"@TotalPages":6,"@CurrentPage":1},"TestAccounts":[{"@url":')).toBe(true);
    const body = JSON.parse(text) as Page;
    expect(Object.keys(body)).toEqual(["MetaInformation", "TestAccounts"]);
    expect(Object.keys(body.MetaInformation)).toEqual(["@TotalResources", "@TotalPages", "@CurrentPage"]);
    expect(body.TestAccounts[0]).toEqual({ "@url": "https://nortfox.example/3/testaccounts/3001?financialyear=1", Number: 3001, Description: "Konto 012", Active: true, Year: 1 });
  });

  describe("with 120 rows (Q2)", () => {
    it.each(["?limit=0", "?limit=-1", "?limit=501", "?limit=9223372036854775807", "?limit=-9223372036854775808", ""])("gives 100 rows and 2 pages for %j", async (search) => {
      expect(await page("big", search)).toEqual({ meta: [120, 2, 1], numbers: numbers(3001, 3100) });
    });

    it("gives the rest on page 2, and every row with a limit of 500", async () => {
      expect(await page("big", "?page=2")).toEqual({ meta: [120, 2, 2], numbers: numbers(3101, 3120) });
      expect(await page("big", "?limit=500")).toEqual({ meta: [120, 1, 1], numbers: numbers(3001, 3120) });
    });
  });

  describe("with 12 rows (Q3)", () => {
    it.each(["/3/testaccounts", "/3/testpagedaccounts"])("pages by limit and page on %s", async (path) => {
      expect(await page("small", "?limit=2&page=1", path)).toEqual({ meta: [12, 6, 1], numbers: [3001, 3002] });
      expect(await page("small", "?limit=2&page=6", path)).toEqual({ meta: [12, 6, 6], numbers: [3011, 3012] });
      expect(await page("small", "?limit=5&page=3", path)).toEqual({ meta: [12, 3, 3], numbers: [3011, 3012] });
    });

    it("answers a page past the last with page 1 again and @CurrentPage 1, on the list that does so", async () => {
      expect(await page("small", "?limit=2&page=7")).toEqual({ meta: [12, 6, 1], numbers: [3001, 3002] });
      expect(await page("small", "?page=2")).toEqual({ meta: [12, 1, 1], numbers: numbers(3001, 3012) });
    });

    it("refuses a page past the last with 2001889, naming the page, on the list that refuses it", async () => {
      expect(await get("small", "/3/testpagedaccounts?limit=2&page=7")).toEqual({ status: 400, text: refusal(2001889, "Angiven sida hittades ej (7).") });
      expect(await get("small", "/3/testpagedaccounts?page=2")).toEqual({ status: 400, text: refusal(2001889, "Angiven sida hittades ej (2).") });
    });

    it.each(["/3/testaccounts", "/3/testpagedaccounts"])("reads page=0 and a page below 0 as page 1 on %s", async (path) => {
      expect(await page("small", "?limit=2&page=0", path)).toEqual({ meta: [12, 6, 1], numbers: [3001, 3002] });
      expect(await page("small", "?limit=2&page=-3", path)).toEqual({ meta: [12, 6, 1], numbers: [3001, 3002] });
    });

    it.each(["?limit=2&page=2&offset=7", "?limit=2&offset=7&page=2", "?offset=7&limit=2&page=2"])("lets page win over offset in %s", async (search) => {
      expect(await page("small", search)).toEqual({ meta: [12, 6, 2], numbers: [3003, 3004] });
    });

    it("skips the rows that offset names, and keeps @CurrentPage at 1", async () => {
      expect(await page("small", "?offset=11")).toEqual({ meta: [12, 1, 1], numbers: [3012] });
      expect(await page("small", "?limit=2&offset=3")).toEqual({ meta: [12, 6, 1], numbers: [3004, 3005] });
      expect(await page("small", "?offset=0")).toEqual({ meta: [12, 1, 1], numbers: numbers(3001, 3012) });
    });

    it.each(["?offset=12", "?offset=13", "?offset=100000", "?offset=9223372036854775807"])("gives an empty list with 0, 0 and 1 for %s, at or past the end", async (search) => {
      expect(await page("small", search)).toEqual({ meta: [0, 0, 1], numbers: [] });
      expect(await page("small", search, "/3/testpagedaccounts")).toEqual({ meta: [0, 0, 1], numbers: [] });
    });

    it("counts a negative offset as 0 (D52)", async () => {
      expect(await page("small", "?limit=2&offset=-1")).toEqual({ meta: [12, 6, 1], numbers: [3001, 3002] });
    });

    it("gives an empty list 0, 0 and 1, and a page past it page 1 again or 2001889", async () => {
      for (const path of ["/3/testaccounts", "/3/testpagedaccounts"]) {
        expect(await page("empty", "", path)).toEqual({ meta: [0, 0, 1], numbers: [] });
        expect(await page("empty", "?page=1", path)).toEqual({ meta: [0, 0, 1], numbers: [] });
      }
      expect(await page("empty", "?page=2")).toEqual({ meta: [0, 0, 1], numbers: [] });
      expect(await get("empty", "/3/testpagedaccounts?page=2")).toEqual({ status: 400, text: refusal(2001889, "Angiven sida hittades ej (2).") });
    });
  });

  describe("integers past PostgreSQL's bigint (D52)", () => {
    it.each(["limit", "offset", "page"])("refuses a %s of 20 digits with 2001357, lower-case keys", async (name) => {
      for (const value of ["99999999999999999999", "-99999999999999999999", "9223372036854775808"]) {
        expect(await get("small", `/3/testaccounts?${name}=${value}`)).toEqual({ status: 400, text: TOO_LARGE });
      }
    });

    it("gives a page whose rows to skip pass PostgreSQL's bigint the answer of a page past the last", async () => {
      // (4611686018427387905 - 1) × 2 is 2^63, one past the bound.
      expect(await page("small", "?limit=2&page=4611686018427387905")).toEqual({ meta: [12, 6, 1], numbers: [3001, 3002] });
      expect(await page("small", "?limit=500&page=9223372036854775807")).toEqual({ meta: [12, 1, 1], numbers: numbers(3001, 3012) });
      expect(await get("small", "/3/testpagedaccounts?limit=2&page=4611686018427387905")).toEqual({
        status: 400,
        text: refusal(2001889, "Angiven sida hittades ej (4611686018427387905)."),
      });
      // One page less skips 2^63 - 2 rows, within the bound: PostgreSQL finds none.
      expect(await page("small", "?limit=2&page=4611686018427387904")).toEqual({ meta: [12, 6, 1], numbers: [3001, 3002] });
      expect(await get("small", "/3/testpagedaccounts?limit=2&page=4611686018427387904")).toEqual({
        status: 400,
        text: refusal(2001889, "Angiven sida hittades ej (4611686018427387904)."),
      });
    });
  });

  describe("names, sorting and filters on the list (Q4, Q5)", () => {
    it.each(["?Limit=2", "?FinancialYear=1", "?foo=bar"])("refuses %s with 2000588", async (search) => {
      expect(await get("small", `/3/testaccounts${search}`)).toEqual({ status: 400, text: refusal(2000588, "Ogiltig parameter i anropet.") });
    });

    it("counts limit=1&limit=2 as limit=2", async () => {
      expect(await page("small", "?limit=1&limit=2")).toEqual({ meta: [12, 6, 1], numbers: [3001, 3002] });
    });

    it("sorts descending with sortorder alone, by the list's own order", async () => {
      expect((await page("small", "?sortorder=descending")).numbers).toEqual(numbers(3001, 3012).reverse());
      expect((await page("small", "?sortorder=ascending")).numbers).toEqual(numbers(3001, 3012));
    });

    it("sorts by a field that sortby names, either way", async () => {
      expect((await page("small", "?sortby=description")).numbers).toEqual(numbers(3001, 3012).reverse());
      expect((await page("small", "?sortby=description&sortorder=descending")).numbers).toEqual(numbers(3001, 3012));
    });

    it("refuses a sortby, a sortorder and a filter that the list lacks", async () => {
      expect(await get("small", "/3/testaccounts?sortby=nosuch")).toEqual({ status: 400, text: refusal(2000865, `Ett felaktigt f${U}00e4lt f${U}00f6r sortering har anv${U}00e4nts.`) });
      expect(await get("small", "/3/testaccounts?sortorder=desc")).toEqual({ status: 400, text: refusal(2000866, "Felaktig sorteringsordning har angivits.") });
      expect(await get("small", "/3/testaccounts?filter=nosuch")).toEqual({ status: 400, text: refusal(2000587, `Ett ogiltigt filter har anv${U}00e4nts.`) });
    });

    it("lists only the rows that a filter takes, and pages them", async () => {
      expect(await page("small", "?filter=inactive")).toEqual({ meta: [3, 1, 1], numbers: [3002, 3006, 3010] });
      // The active ones are 3001, 3003 to 3005, 3007 to 3009, 3011 and 3012.
    expect(await page("small", "?filter=active&limit=4&page=2")).toEqual({ meta: [9, 3, 2], numbers: [3007, 3008, 3009, 3011] });
    });
  });
});
