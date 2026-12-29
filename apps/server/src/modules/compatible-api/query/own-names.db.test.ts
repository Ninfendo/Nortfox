// SPDX-License-Identifier: AGPL-3.0-only

// A list with a name of its own that filters by a whole number, as the
// account list's search by SRU code does (issue #294, Compatible endpoints;
// check points 9 to 11), through a test-only list on a real database: GET
// /3/testnumberedaccounts?accountnumber=. A number that no account has gives
// an empty list, also one that the operation does not take. A value that is
// no whole number, or one past PostgreSQL's bigint, is refused after the
// shared names' values, and before the year is looked up. names.test.ts has
// every form. The company and its accounts are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, bearer, buildTestApp, testResolver, tokenPrincipalOf, type AppPool } from "../../../../test/api.ts";
import { COMPATIBLE_TEST_REGISTRY, COMPATIBLE_TEST_ROUTES, compatibleTestHandlers } from "../../../../test/compatible.ts";
import { freshDatabase, inTransaction, type TestDatabase } from "../../../../test/database.ts";
import { addCompany, addFiscalYear, someUser } from "../../../../test/ledger.ts";
import type { ServerApp } from "../../../app.ts";

/** The start of an escape, a backslash and u, so each expected escape below names its code unit in hex. */
const U = "\\u";

/** The list's answer, or its error. */
interface Listed {
  readonly MetaInformation?: Readonly<Record<string, number>>;
  readonly TestAccounts?: readonly { readonly Number: number; readonly Year: number }[];
}

describe("a compatible list's own name", () => {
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
    const years = [await addFiscalYear(app, company, { from: "2090-01-01", to: "2090-12-31" }, who), await addFiscalYear(app, company, { from: "2091-01-01", to: "2091-12-31" }, who)];
    await inTransaction(app, { company, ...who }, async () => {
      for (const year of years) {
        await app.query("INSERT INTO ledger.accounts (company_id, fiscal_year_id, number, description) VALUES ($1, $2, 1920, 'Konto ett'), ($1, $2, 7281, 'Konto två')", [company, year.id]);
      }
    });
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
    const response = await server.hono.request(`/3/testnumberedaccounts${search}`, { headers: bearer("reader") });
    return { status: response.status, text: await response.text() };
  }

  /** The list's three values, then each account as its number and its year. */
  async function listed(search: string): Promise<unknown> {
    const { status, text } = await get(search);
    expect(status, text).toBe(200);
    const read = JSON.parse(text) as Listed;
    return [Object.values(read.MetaInformation ?? {}), (read.TestAccounts ?? []).map((account) => [account.Number, account.Year])];
  }

  /** The body of a 400 with lower-case keys. */
  function refusal(code: number, message: string): { status: number; text: string } {
    return { status: 400, text: `{"ErrorInformation":{"error":1,"message":"${message}","code":${String(code)}}}` };
  }

  const notAnInteger = (value: string): unknown => refusal(2002585, `V${U}00e4rdet m${U}00e5ste vara ett heltal (${value}).`);

  it("gives the accounts with the number, together with the paging and the year, and every account without the name", async () => {
    expect(await listed("")).toEqual([[4, 1, 1], [[1920, 1], [7281, 1], [1920, 2], [7281, 2]]]);
    expect(await listed("?accountnumber=7281")).toEqual([[2, 1, 1], [[7281, 1], [7281, 2]]]);
    expect(await listed("?accountnumber=7281&limit=1&page=2")).toEqual([[2, 2, 2], [[7281, 2]]]);
    expect(await listed("?financialyear=2&accountnumber=7281")).toEqual([[1, 1, 1], [[7281, 2]]]);
  });

  it.each(["1", "0", "-1", "2147483647", "2147483648", "-2147483649", "9223372036854775807"])("gives an empty list for %s, which no account has", async (value) => {
    expect(await listed(`?accountnumber=${value}`)).toEqual([[0, 0, 1], []]);
  });

  it("refuses a value that is no whole number, an empty one too, and one past PostgreSQL's bigint", async () => {
    expect(await get("?accountnumber=abc")).toEqual(notAnInteger("abc"));
    expect(await get("?accountnumber=")).toEqual(notAnInteger(""));
    expect(await get("?accountnumber=9223372036854775808")).toEqual(refusal(2001357, `V${U}00e4rdet har ett f${U}00f6r stort v${U}00e4rde (9223372036854775807)`));
  });

  it("refuses it after a wrong limit, and before a year that does not exist", async () => {
    expect(await get("?accountnumber=abc&limit=xyz")).toEqual(notAnInteger("xyz"));
    expect(await get("?accountnumber=abc&financialyear=99")).toEqual(notAnInteger("abc"));
    expect(await get("?accountnumber=abc&financialyeardate=2099-01-01")).toEqual(notAnInteger("abc"));
    expect(await get("?accountnumber=7281&financialyear=99")).toEqual(refusal(2000689, `Bokf${U}00f6rings${U}00e5ret existerar inte.`));
  });
});
