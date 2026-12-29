// SPDX-License-Identifier: AGPL-3.0-only

// A new year's chart (slice 3a): a fiscal year that is made with a chart
// template gets every account of the template in the same step, or neither is
// made. The year names its template from then on, and nobody can change that,
// nor give a year a template later. The VAT code map fills in the codes that
// a template with BAS numbering leaves out, and the company's own number says
// which set of SRU codes it takes.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { insertChart, insertChartAccounts, loadChart, madeUpChart, someChart, type ChartAccount, type ChartFile, type TaxForm } from "../../../test/account-charts.ts";
import {
  CHECK_VIOLATION,
  INSUFFICIENT_PRIVILEGE,
  backendPid,
  begin,
  expectError,
  expectRefusal,
  failureOf,
  freshDatabase,
  inTransaction,
  untilWaitingForLock,
  type TestDatabase,
} from "../../../test/database.ts";
import { ACCOUNT_COLUMNS, addAccount, addBooks, addCompany, addFiscalYear, balanced, bookVoucher, someActor, someUser, writeVoucher, type Account, type FiscalYear } from "../../../test/ledger.ts";

/** PostgreSQL's SQLSTATE for a foreign key that refused a row. */
const FOREIGN_KEY_VIOLATION = "23503";

const YEAR = { from: "2090-01-01", to: "2090-12-31" } as const;

/** The VAT code map of reference-data/, which a test of its own holds equal to the issue's (accounts/vat-codes.db.test.ts). */
const VAT_CODE_MAP = new Map(
  (
    JSON.parse(readFileSync(new URL("../../../../../reference-data/vat-code-map/2026.json", import.meta.url), "utf8")) as {
      accounts: { number: number; vatCode: string }[];
    }
  ).accounts.map(({ number, vatCode }) => [number, vatCode] as const),
);

describe("a new year's chart", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  const who = someUser();
  /** The made-up template of reference-data/. */
  const file = madeUpChart();
  let madeUp: string;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    madeUp = await loadChart(owner, file);
  });

  afterAll(async () => {
    await db.close();
  });

  /** Runs one statement as the app, in its own transaction in `company`, and gives its rows. */
  async function asApp<T extends object>(company: string, sql: string, params: readonly unknown[] = []): Promise<T[]> {
    return inTransaction(app, { company, ...who }, async () => (await app.query<T>(sql, [...params])).rows);
  }

  /** The accounts of a year, in number order, read as the app. */
  async function accountsOf(company: string, year: string): Promise<Account[]> {
    return asApp<Account>(company, `SELECT ${ACCOUNT_COLUMNS} FROM ledger.accounts WHERE fiscal_year_id = $1 ORDER BY number`, [year]);
  }

  /** What a year says of its chart: the template and the chart name. */
  async function chartOf(company: string, year: string): Promise<{ id: string | null; name: string } | undefined> {
    const [found] = await asApp<{ id: string | null; name: string }>(company, "SELECT account_chart_id AS id, account_chart_type AS name FROM ledger.fiscal_years WHERE id = $1", [year]);
    return found;
  }

  /** How many years a company has. */
  async function yearsOf(company: string): Promise<number> {
    return (await asApp(company, "SELECT id FROM ledger.fiscal_years")).length;
  }

  /** The code of each account of a new year that is filled from a small template, by its number. */
  async function codesOf(field: "vat_code" | "sru", chart: ChartFile, organizationNumber?: string): Promise<Record<number, string | number | null>> {
    const company = await addCompany(app, who, organizationNumber === undefined ? {} : { organizationNumber });
    const year = await addFiscalYear(app, company, { ...YEAR, chartId: await loadChart(owner, chart) }, who);
    return Object.fromEntries((await accountsOf(company, year.id)).map((account) => [account.number, account[field]]));
  }

  const account = (number: number, more: Partial<ChartAccount> = {}): ChartAccount => ({ number, description: `Påhittat konto ${String(number)}`, active: true, ...more });

  it("holds every account of the made-up template, with its number, name, SRU code, VAT code and active flag, and Debet as its default side", async () => {
    const company = await addCompany(app, who, { organizationNumber: "556000-0167" });
    const year = await addFiscalYear(app, company, { ...YEAR, chartId: madeUp }, who);
    expect(file.accounts.length).toBeGreaterThan(50);
    const accounts = await accountsOf(company, year.id);
    expect(accounts).toEqual(
      file.accounts.map((wanted, index) => ({
        id: accounts[index]?.id,
        company_id: company,
        fiscal_year_id: year.id,
        number: wanted.number,
        description: wanted.description,
        active: wanted.active,
        vat_code: wanted.vatCode ?? VAT_CODE_MAP.get(wanted.number) ?? null,
        sru: wanted.sru ?? file.sruSets?.INK2?.[String(wanted.number)] ?? null,
        default_side: "debit",
        transaction_information_settings: "allowed",
        transaction_information: "",
        cost_center_settings: "allowed",
        project_settings: "allowed",
        modified_at: accounts[index]?.modified_at,
      })),
    );
    // What the template says itself comes before the map and the set.
    expect(accounts.find(({ number }) => number === 3401)?.vat_code).toBe("MP2");
    expect(VAT_CODE_MAP.get(3401)).toBe("MP1");
    expect(accounts.find(({ number }) => number === 3740)?.sru).toBe(9740);
    expect(file.sruSets?.INK2?.["3740"]).toBe(2107);
    expect(accounts.filter(({ active }) => !active).map(({ number }) => number)).toEqual([1888]);
  });

  it("names the template: the year keeps its id, and has its name as the chart name, whatever name was sent", async () => {
    const company = await addCompany(app, who);
    const year = await addFiscalYear(app, company, { ...YEAR, chart: "En annan plan", chartId: madeUp }, who);
    expect(year.account_chart_type).toBe(file.name);
    expect(await chartOf(company, year.id)).toEqual({ id: madeUp, name: file.name });
    // A change of the name alone changes nothing, and any other change of the year leaves both.
    await asApp(company, "UPDATE ledger.fiscal_years SET account_chart_type = 'En annan plan' WHERE id = $1", [year.id]);
    await asApp(company, "UPDATE ledger.fiscal_years SET accounting_method = 'CASH', is_default = true, account_chart_id = $2 WHERE id = $1", [year.id, madeUp]);
    expect(await chartOf(company, year.id)).toEqual({ id: madeUp, name: file.name });
    expect(await accountsOf(company, year.id)).toHaveLength(file.accounts.length);
  });

  it("is empty for a year that is made without a template, which keeps the chart name it was given", async () => {
    const company = await addCompany(app, who);
    const year = await addFiscalYear(app, company, { ...YEAR, chart: "Egen plan" }, who);
    expect(await accountsOf(company, year.id)).toEqual([]);
    expect(await chartOf(company, year.id)).toEqual({ id: null, name: "Egen plan" });
    await asApp(company, "UPDATE ledger.fiscal_years SET account_chart_type = 'Egen plan 2' WHERE id = $1", [year.id]);
    expect(await chartOf(company, year.id)).toEqual({ id: null, name: "Egen plan 2" });
  });

  it("comes from one template for good: the app and the owner can neither change it, clear it, nor give a year a template after its creation", async () => {
    const company = await addCompany(app, who);
    const other = await loadChart(owner, someChart());
    const filled = await addFiscalYear(app, company, { ...YEAR, chartId: madeUp }, who);
    const empty = await addFiscalYear(app, company, { from: "2091-01-01", to: "2091-12-31" }, who);
    const facts = { field: "account_chart_id", operation: "update" };
    for (const client of [app, owner]) {
      for (const [year, chart] of [
        [filled.id, other],
        [filled.id, null],
        [filled.id, randomUUID()],
        [empty.id, madeUp],
        [empty.id, randomUUID()],
      ] as const) {
        await expectRefusal(
          inTransaction(client, { company, ...who }, () => client.query("UPDATE ledger.fiscal_years SET account_chart_id = $2 WHERE id = $1", [year, chart])),
          "immutable_field",
          facts,
        );
      }
    }
    expect(await chartOf(company, filled.id)).toEqual({ id: madeUp, name: file.name });
    expect(await chartOf(company, empty.id)).toEqual({ id: null, name: "Bas 2026" });
    expect(await accountsOf(company, empty.id)).toEqual([]);
  });

  it("is refused for an id that names no template, with and without a chart name, and no year is made", async () => {
    const company = await addCompany(app, who);
    for (const [columns, values] of [
      ["", ""],
      [", account_chart_type", ", 'En plan som inte finns'"],
    ] as const) {
      await expectError(
        asApp(company, `INSERT INTO ledger.fiscal_years (company_id, from_date, to_date, accounting_method, account_chart_id${columns}) VALUES ($1, '2090-01-01', '2090-12-31', 'ACCRUAL', $2${values})`, [
          company,
          randomUUID(),
        ]),
        FOREIGN_KEY_VIOLATION,
        /fiscal_years_account_chart/,
      );
    }
    expect(await yearsOf(company)).toBe(0);
    // Without a template the chart name is still needed.
    await expectError(asApp(company, "INSERT INTO ledger.fiscal_years (company_id, from_date, to_date, accounting_method) VALUES ($1, '2090-01-01', '2090-12-31', 'ACCRUAL')", [company]), "23502", /account_chart_type/);
    // With one it is not.
    await asApp(company, "INSERT INTO ledger.fiscal_years (company_id, from_date, to_date, accounting_method, account_chart_id) VALUES ($1, '2090-01-01', '2090-12-31', 'ACCRUAL', $2)", [company, madeUp]);
    expect(await yearsOf(company)).toBe(1);
  });

  it("comes from a template that was loaded before the year alone: the transaction that adds a template makes no year from it, which would lack the accounts that are added later", async () => {
    const company = await addCompany(app, who);
    const chart = someChart();
    await begin(owner, { company, ...who });
    const id = await insertChart(owner, chart);
    await insertChartAccounts(owner, id, chart.accounts);
    const failure = await failureOf(owner.query("INSERT INTO ledger.fiscal_years (company_id, from_date, to_date, accounting_method, account_chart_id) VALUES ($1, '2090-01-01', '2090-12-31', 'ACCRUAL', $2)", [company, id]));
    await owner.query("ROLLBACK");
    expect(failure).toMatchObject({ code: FOREIGN_KEY_VIOLATION, constraint: "fiscal_years_account_chart" });
    expect(await yearsOf(company)).toBe(0);
  });

  it("is refused for a template that is not committed when the year is written, also when it is by the end of the statement, so the year never has another template's name", async () => {
    const books = await addBooks(app, who);
    const [loader, maker, watcher] = [await db.connect("owner"), await db.connect("app"), await db.connect("app")];
    const chart = someChart();
    await begin(loader, { company: books.company, ...who });
    const id = await insertChart(loader, chart);
    await insertChartAccounts(loader, id, chart.accounts);
    // The statement below makes its year and then waits for this account, so it is open until the template is committed.
    await loader.query("SELECT FROM ledger.accounts WHERE fiscal_year_id = $1 AND number = 1930 FOR UPDATE", [books.year.id]);
    const makerPid = await backendPid(maker);
    const made = failureOf(
      inTransaction(maker, { company: books.company, ...who }, () =>
        maker.query(
          `WITH made AS (
             INSERT INTO ledger.fiscal_years (company_id, from_date, to_date, accounting_method, account_chart_type, account_chart_id) VALUES ($1, '2091-01-01', '2091-12-31', 'ACCRUAL', $2, $3) RETURNING 1
           )
           UPDATE ledger.accounts SET sru = 1 WHERE fiscal_year_id = $4 AND number = 1930 AND EXISTS (SELECT FROM made)`,
          [books.company, file.name, id, books.year.id],
        ),
      ),
    );
    // It waits, or it is refused at once.
    await Promise.race([made, untilWaitingForLock(watcher, makerPid)]);
    await watcher.end();
    await loader.query("COMMIT");
    expect(await made).toMatchObject({ code: FOREIGN_KEY_VIOLATION, constraint: "fiscal_years_account_chart" });
    expect(await yearsOf(books.company)).toBe(1);
    // The next try finds the template, and takes its name.
    const year = await addFiscalYear(app, books.company, { from: "2091-01-01", to: "2091-12-31", chart: file.name, chartId: id }, who);
    expect(await chartOf(books.company, year.id)).toEqual({ id, name: chart.name });
    expect((await accountsOf(books.company, year.id)).map(({ number }) => number)).toEqual([1930]);
  });

  it("is made with the year or not at all: when the ledger refuses one account of the template, there is no year either", async () => {
    const other = await freshDatabase();
    try {
      const [client, admin] = [await other.connect("app"), await other.connect("owner")];
      const chart = await loadChart(admin, file);
      const company = await addCompany(client, who);
      await admin.query("ALTER TABLE ledger.accounts ADD CONSTRAINT accounts_not_last CHECK (number <> 8999)");
      await expectError(addFiscalYear(client, company, { ...YEAR, chartId: chart }, who), CHECK_VIOLATION, /accounts_not_last/);
      const left = await inTransaction(client, { company }, () =>
        client.query(
          `SELECT (SELECT pg_catalog.count(*)::integer FROM ledger.fiscal_years) AS years, (SELECT pg_catalog.count(*)::integer FROM ledger.accounts) AS accounts,
             (SELECT pg_catalog.count(*)::integer FROM audit.history WHERE table_name IN ('ledger.fiscal_years', 'ledger.accounts')) AS history`,
        ),
      );
      expect(left.rows).toEqual([{ years: 0, accounts: 0, history: 0 }]);
      await admin.query("ALTER TABLE ledger.accounts DROP CONSTRAINT accounts_not_last");
      // The number of the refused year is free again.
      expect((await addFiscalYear(client, company, { ...YEAR, chartId: chart }, who)).year_number).toBe(1);
    } finally {
      await other.close();
    }
  });

  it("takes a VAT code from the map for a number that the template gives none, when the numbering is bas, and none when it is other", async () => {
    const wanted = { 1650: "R1", 1930: null, 2611: "U1", 2614: "UOS1", 2615: "UI25", 2618: null, 2641: "I", 2650: "R2", 3001: "MP1", 3740: "A" };
    const accounts = Object.keys(wanted).map((number) => account(Number(number)));
    expect(await codesOf("vat_code", someChart({ accounts, numbering: "bas" }))).toEqual(wanted);
    expect(await codesOf("vat_code", someChart({ accounts, numbering: "other" }))).toEqual(Object.fromEntries(Object.keys(wanted).map((number) => [number, null])));
    // A code that the template gives stands, with either numbering.
    for (const numbering of ["bas", "other"]) {
      expect(await codesOf("vat_code", someChart({ accounts: [account(3001, { vatCode: "MP3" }), account(1930, { vatCode: "MF" })], numbering }))).toEqual({ 1930: "MF", 3001: "MP3" });
    }
  });

  it.each<[organizationNumber: string, form: TaxForm | null]>([
    // The one listed number; the others are only the digits that the rule reads.
    ["556000-0167", "INK2"],
    ["777", "INK2"],
    ["888", "INK3"],
    ["999", "INK4"],
    ["901", "NE"],
    ["333", null],
  ])("takes the SRU codes of the form of a company with the number %s: %s", async (organizationNumber, form) => {
    const sets = { INK2: { "1930": 2, "3001": 21 }, INK3: { "1930": 3, "3001": 31 }, INK4: { "1930": 4, "3001": 41 }, NE: { "1930": 1, "3001": 11 } };
    const accounts = [account(1930), account(3001, { sru: 77 }), account(3740)];
    // An account's own code comes before its set, and an account that no set names has none.
    expect(await codesOf("sru", someChart({ accounts, sruSets: sets }), organizationNumber)).toEqual({ 1930: form === null ? null : sets[form]["1930"], 3001: 77, 3740: null });
  });

  it("takes no SRU code from another form's set when the template lacks the company's", async () => {
    expect(await codesOf("sru", someChart({ sruSets: { INK3: { "1930": 3 }, NE: { "1930": 1 } } }), "556000-0167")).toEqual({ 1930: null });
  });

  it("reads the form in a company's number: the third digit first, then the first, and the digits alone", async () => {
    const forms: Readonly<Record<string, TaxForm | null>> = {
      "556000-0167": "INK2",
      "5560000167": "INK2",
      "5-5-5": "INK2",
      "552": "INK2",
      "779": "INK2",
      "882": "INK3",
      "992": "INK4",
      // A third digit below 2 is a month's, whatever the first one is.
      "551": "NE",
      "550": "NE",
      "771": "NE",
      "880": "NE",
      "991": "NE",
      "000": "NE",
      "1-2-1": "NE",
      // First digits that no form has.
      "002": null,
      "112": null,
      "222": null,
      "332": null,
      "442": null,
      "662": null,
      "": null,
      "inget nummer": null,
    };
    // The owner asks: the app may not run it (companies/roles.db.test.ts).
    const found = await owner.query<{ number: string; form: string | null }>(
      "SELECT n.number, ledger.income_tax_form(n.number) AS form FROM pg_catalog.unnest($1::text[]) AS n (number)",
      [Object.keys(forms)],
    );
    expect(Object.fromEntries(found.rows.map((row) => [row.number, row.form]))).toEqual(forms);
    expect((await owner.query("SELECT ledger.income_tax_form(NULL) AS form")).rows).toEqual([{ form: null }]);
  });

  it("is each company's own: a change in one changes nothing in another that has the same template, nor in the template", async () => {
    const [first, second] = [await addCompany(app, who), await addCompany(app, who)];
    const [firstYear, secondYear] = [await addFiscalYear(app, first, { ...YEAR, chartId: madeUp }, who), await addFiscalYear(app, second, { ...YEAR, chartId: madeUp }, who)];
    const template = async (): Promise<unknown> => (await owner.query("SELECT * FROM access.account_chart_accounts WHERE chart_id = $1 ORDER BY number", [madeUp])).rows;
    const before = [await accountsOf(second, secondYear.id), await template()];
    const ids = new Set([...(await accountsOf(first, firstYear.id)), ...(await accountsOf(second, secondYear.id))].map(({ id }) => id));
    expect(ids.size).toBe(2 * file.accounts.length);
    await asApp(first, "UPDATE ledger.accounts SET description = 'Bankkontot Linden', active = false, vat_code = 'MF', sru = 1, default_side = 'credit' WHERE number = 1930");
    await asApp(first, "DELETE FROM ledger.accounts WHERE number = 3001");
    await addAccount(app, first, firstYear.id, { number: 1931 }, who);
    expect([await accountsOf(second, secondYear.id), await template()]).toEqual(before);
    // An account that is gone stays gone: no later write of the year fills it again.
    await asApp(first, "UPDATE ledger.fiscal_years SET to_date = '2090-11-30' WHERE id = $1", [firstYear.id]);
    expect((await accountsOf(first, firstYear.id)).map(({ number }) => number)).not.toContain(3001);
  });

  it.each(["user", "system", "integration"] as const)("leaves an entry of the behandlingshistorik for each account, by the %s that made the year, which the app cannot change or take away", async (kind) => {
    const company = await addCompany(app, who);
    const actor = someActor(kind);
    const year = await addFiscalYear(app, company, { ...YEAR, chartId: madeUp }, actor);
    const accounts = await accountsOf(company, year.id);
    const history = await asApp<{ row_id: string; new_values: { number: number; description: string }; old_values: unknown; same: boolean }>(
      company,
      `SELECT h.row_id, h.old_values, h.new_values, h.operation = 'INSERT' AND h.actor_id = $1 AND h.actor_kind = $2
         AND h.transaction_id = y.transaction_id AND h.at BETWEEN y.at AND pg_catalog.clock_timestamp() AS same
       FROM audit.history AS h
       JOIN audit.history AS y ON y.table_name = 'ledger.fiscal_years'
       WHERE h.table_name = 'ledger.accounts' ORDER BY h.id`,
      [actor.actor, kind],
    );
    expect(history.map((entry) => [entry.row_id, entry.new_values.number, entry.new_values.description, entry.old_values, entry.same])).toEqual(
      accounts.map(({ id, number, description }) => [id, number, description, null, true]),
    );
    await expectError(asApp(company, "DELETE FROM audit.history"), INSUFFICIENT_PRIVILEGE);
    await expectError(asApp(company, "UPDATE audit.history SET new_values = '{}'"), INSUFFICIENT_PRIVILEGE);
  });

  it("is whole for two years of one company that are made at once, each from its own template", async () => {
    const company = await addCompany(app, who);
    const other = await loadChart(owner, someChart({ accounts: [account(1930), account(3001)] }));
    const [first, second] = [await db.connect("app"), await db.connect("app")];
    const secondPid = await backendPid(second);
    const add = `INSERT INTO ledger.fiscal_years (company_id, from_date, to_date, accounting_method, account_chart_id) VALUES ($1, $2, $3, 'ACCRUAL', $4) RETURNING id, year_number`;
    await begin(first, { company, ...who });
    await begin(second, { company, ...who });
    const made = (await first.query<FiscalYear>(add, [company, "2090-01-01", "2090-12-31", madeUp])).rows[0];
    const waiting = second.query<FiscalYear>(add, [company, "2091-01-01", "2091-12-31", other]);
    await untilWaitingForLock(app, secondPid);
    await first.query("COMMIT");
    const next = (await waiting).rows[0];
    await second.query("COMMIT");
    expect([made?.year_number, next?.year_number]).toEqual([1, 2]);
    expect((await accountsOf(company, made?.id ?? "")).map(({ number }) => number)).toEqual(file.accounts.map(({ number }) => number));
    expect((await accountsOf(company, next?.id ?? "")).map(({ number }) => number)).toEqual([1930, 3001]);
  });

  it("is made beside a booking in another year, in either order, and neither waits for the other", async () => {
    const books = await addBooks(app, who);
    const [booker, maker] = [await db.connect("app"), await db.connect("app")];
    const book = (date: string) => writeVoucher(booker, books.company, { year: books.year.id, series: "A", date, rows: balanced() });
    const make = async (from: string, to: string): Promise<string | undefined> =>
      (
        await maker.query<{ id: string }>(
          "INSERT INTO ledger.fiscal_years (company_id, from_date, to_date, accounting_method, account_chart_id) VALUES ($1, $2, $3, 'ACCRUAL', $4) RETURNING id",
          [books.company, from, to, madeUp],
        )
      ).rows[0]?.id;
    for (const client of [booker, maker]) {
      await client.query("SET lock_timeout = '10s'");
    }
    // The booking is open first.
    await begin(booker, { company: books.company, ...who });
    await book("2090-03-15");
    await begin(maker, { company: books.company, ...who });
    const after = await make("2091-01-01", "2091-12-31");
    await maker.query("COMMIT");
    await booker.query("COMMIT");
    // The year is open first.
    await begin(maker, { company: books.company, ...who });
    const before = await make("2089-01-01", "2089-12-31");
    await begin(booker, { company: books.company, ...who });
    await book("2090-03-16");
    await booker.query("COMMIT");
    await maker.query("COMMIT");
    for (const year of [after, before]) {
      expect(await accountsOf(books.company, year ?? "")).toHaveLength(file.accounts.length);
    }
    expect(await asApp(books.company, "SELECT number FROM ledger.vouchers")).toHaveLength(2);
  });

  it("meets no deadlock when years are made, books are written and accounts are changed in one company at once", async () => {
    const books = await addBooks(app, who);
    const clients = await Promise.all(Array.from({ length: 6 }, () => db.connect("app")));
    const small = await loadChart(owner, someChart({ accounts: [account(1930), account(3001)] }));
    const failures = await Promise.all(
      clients.map((client, index) =>
        failureOf(
          (async () => {
            for (let round = 0; round < 5; round += 1) {
              if (index < 2) {
                const from = 2100 + 10 * index + round;
                await addFiscalYear(client, books.company, { from: `${String(from)}-01-01`, to: `${String(from)}-12-31`, chartId: small }, who);
              } else if (index < 4) {
                await bookVoucher(client, books.company, { year: books.year.id, series: "A", date: "2090-05-05", rows: balanced() }, who);
              } else {
                await inTransaction(client, { company: books.company, ...who }, () => client.query("UPDATE ledger.accounts SET sru = $1 WHERE number = 1930", [index * 100 + round + 1]));
              }
            }
          })(),
        ),
      ),
    );
    expect(failures).toEqual(clients.map(() => undefined));
    const counts = await asApp<{ accounts: number }>(
      books.company,
      "SELECT pg_catalog.count(*)::integer AS accounts FROM ledger.accounts AS a JOIN ledger.fiscal_years AS y ON y.id = a.fiscal_year_id WHERE y.account_chart_id = $1 GROUP BY y.id",
      [small],
    );
    expect(counts).toEqual(Array.from({ length: 10 }, () => ({ accounts: 2 })));
  });

  it("is never another company's: a statement that sets another company between its years makes none", async () => {
    const [first, second] = [await addCompany(app, who), await addCompany(app, who)];
    const statement = `INSERT INTO ledger.fiscal_years (company_id, from_date, to_date, accounting_method, account_chart_id)
      SELECT v.company, v.from_date, v.from_date + 364, 'ACCRUAL', $3::uuid
      FROM (VALUES ($1::uuid, '2090-01-01'::date), ($2::uuid, '2091-01-01'::date)) AS v (company, from_date)
      WHERE pg_catalog.set_config('nortfox.company_id', v.company::text, true) IS NOT NULL`;
    await expectError(asApp(first, statement, [first, second, madeUp]), INSUFFICIENT_PRIVILEGE);
    for (const company of [first, second]) {
      expect(await yearsOf(company)).toBe(0);
      expect(await asApp(company, "SELECT id FROM ledger.accounts")).toEqual([]);
    }
  });
});
