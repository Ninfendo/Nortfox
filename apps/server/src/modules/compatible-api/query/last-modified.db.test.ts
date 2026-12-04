// SPDX-License-Identifier: AGPL-3.0-only

// lastmodified on a real list (issue #14, lastmodified 3, Q6; plan 2.8). A
// row matches when its last change, to the whole second in Swedish local
// time, is at or after the value. So a row changed at 21:47:56.4 Swedish
// time is listed for 21:47:56 and for 21:47, and not for 21:47:57, whatever
// time zone the server and the database run in. The rows' last changes are
// set to fixed instants, Q6's own example on 2026-11-01, so no run falls in
// the hour that repeats when summer time ends, whose wall times name two
// instants. PostgreSQL's own time zone data, not the code under test, shows
// that they are those Swedish times. A value in the future gives an empty
// list. The company and its accounts are made up.

import { Pool, type Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { bearer, buildTestApp, testResolver, tokenPrincipalOf } from "../../../../test/api.ts";
import { urlOf } from "../../../../test/cluster.ts";
import { COMPATIBLE_TEST_REGISTRY, COMPATIBLE_TEST_ROUTES, compatibleTestHandlers } from "../../../../test/compatible.ts";
import { freshDatabase, inTransaction, type TestDatabase } from "../../../../test/database.ts";
import { addAccount, addCompany, addFiscalYear, someUser } from "../../../../test/ledger.ts";
import { connectionConfig } from "../../../db/connect.ts";
import { databaseOver } from "../../../db/database.ts";

/** An account's last change in Swedish local time, as PostgreSQL writes it: its second, its minute, and the second after it. */
interface Changed {
  readonly number: number;
  readonly second: string;
  readonly minute: string;
  readonly next: string;
}

describe("lastmodified on a compatible list", () => {
  let db: TestDatabase;
  let app: Client;
  let company: string;
  let changed: readonly Changed[];
  const pools: Pool[] = [];
  const zone = process.env["TZ"];

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    const who = someUser();
    company = await addCompany(app, who);
    const year = await addFiscalYear(app, company, { from: "2090-01-01", to: "2090-12-31" }, who);
    await addAccount(app, company, year.id, { number: 3001, description: "Konto ett" }, who);
    await addAccount(app, company, year.id, { number: 3002, description: "Konto två" }, who);
    // The trigger stamps a change with the database's clock, so it is off while the superuser sets the two instants.
    const superuser = await db.admin();
    await superuser.query("BEGIN");
    await superuser.query("SET LOCAL session_replication_role = replica");
    await superuser.query(
      `UPDATE ledger.accounts SET modified_at = CASE number
         WHEN 3001 THEN pg_catalog.timezone('Europe/Stockholm', '2026-11-01 21:47:56.4'::timestamp)
         ELSE pg_catalog.timezone('Europe/Stockholm', '2026-11-01 21:47:58'::timestamp) END`,
    );
    await superuser.query("COMMIT");
    await superuser.end();
    changed = await inTransaction(app, { company }, async () => {
      const found = await app.query<Changed>(
        `SELECT number,
           pg_catalog.to_char(modified_at AT TIME ZONE 'Europe/Stockholm', 'YYYY-MM-DD HH24:MI:SS') AS second,
           pg_catalog.to_char(modified_at AT TIME ZONE 'Europe/Stockholm', 'YYYY-MM-DD HH24:MI') AS minute,
           pg_catalog.to_char((pg_catalog.date_trunc('second', modified_at) + interval '1 second') AT TIME ZONE 'Europe/Stockholm', 'YYYY-MM-DD HH24:MI:SS') AS next
         FROM ledger.accounts ORDER BY number`,
      );
      return found.rows;
    });
  });

  afterEach(() => {
    if (zone === undefined) {
      delete process.env["TZ"];
    } else {
      process.env["TZ"] = zone;
    }
  });

  afterAll(async () => {
    await Promise.all(pools.map((pool) => pool.end()));
    await db.close();
  });

  /** The numbers that the list gives for `lastmodified`, with the server and the database in `timeZone`. */
  async function listed(timeZone: string, lastModified: string): Promise<{ numbers: number[]; meta: unknown }> {
    process.env["TZ"] = timeZone;
    const pool = new Pool({ ...connectionConfig(urlOf("nortfox_app", db.name)), max: 1, options: `-c TimeZone=${timeZone}` });
    pools.push(pool);
    const shown = await pool.query<{ zone: string }>("SELECT pg_catalog.current_setting('TimeZone') AS zone");
    expect(shown.rows[0]?.zone).toBe(timeZone);
    const server = buildTestApp({
      database: databaseOver(pool, () => undefined),
      registry: COMPATIBLE_TEST_REGISTRY,
      handlers: compatibleTestHandlers(),
      compatibleRoutes: COMPATIBLE_TEST_ROUTES,
      resolve: testResolver({ reader: await tokenPrincipalOf(company, { scopes: ["bookkeeping"] }) }),
    });
    const response = await server.hono.request(`/3/testaccounts?lastmodified=${encodeURIComponent(lastModified)}`, { headers: bearer("reader") });
    const text = await response.text();
    expect(response.status, text).toBe(200);
    const body = JSON.parse(text) as { MetaInformation: unknown; TestAccounts: { Number: number }[] };
    return { numbers: body.TestAccounts.map((account) => account.Number), meta: body.MetaInformation };
  }

  it("holds two accounts changed at Q6's Swedish times, as PostgreSQL writes them", () => {
    expect(changed).toEqual([
      { number: 3001, second: "2026-11-01 21:47:56", minute: "2026-11-01 21:47", next: "2026-11-01 21:47:57" },
      { number: 3002, second: "2026-11-01 21:47:58", minute: "2026-11-01 21:47", next: "2026-11-01 21:47:59" },
    ]);
  });

  it.each(["UTC", "America/New_York", "Asia/Kolkata"])("lists a row for its second and its minute, and not for the next second, with the server and the database in %s", async (timeZone) => {
    const [first] = changed;
    if (first === undefined) {
      throw new Error("The first account is missing.");
    }
    expect((await listed(timeZone, first.second)).numbers).toEqual([3001, 3002]);
    expect((await listed(timeZone, first.minute)).numbers).toEqual([3001, 3002]);
    expect((await listed(timeZone, first.next)).numbers).toEqual([3002]);
  });

  it("gives an empty list for a value in the future", async () => {
    expect(await listed("UTC", "2999-01-01")).toEqual({ numbers: [], meta: { "@TotalResources": 0, "@TotalPages": 0, "@CurrentPage": 1 } });
  });

  it("lists every row for a value long before them", async () => {
    expect((await listed("UTC", "0001-01-01")).numbers).toEqual([3001, 3002]);
  });
});
