// SPDX-License-Identifier: AGPL-3.0-only

// Accounts (rules 10, 12 and 24 of slice 2a, and slice 3a's fields): each
// belongs to a fiscal year, with a number that never changes, a name, an
// active flag, a VAT code, an SRU code, a default side and its rules for a
// voucher row. Every accepted change moves its modified time, and a refused
// one moves nothing. An unused account can be removed, and the
// behandlingshistorik keeps its last state. One that holds rows can neither
// be removed nor be made inactive, with the number of vouchers that hold
// them. Accounts sort by their VAT code in C order and by their name in
// Swedish order.

import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readRefusal } from "../../db/refusals.ts";
import { CHECK_VIOLATION, INSUFFICIENT_PRIVILEGE, UNIQUE_VIOLATION, expectError, expectRefusal, failureOf, freshDatabase, inTransaction, type TestDatabase } from "../../../test/database.ts";
import {
  ACCOUNT_COLUMNS,
  addAccount,
  addBooks,
  addCompany,
  addFiscalYear,
  balanced,
  bookVoucher,
  isAfter,
  someUser,
  writeRow,
  type Account,
} from "../../../test/ledger.ts";

/** PostgreSQL's SQLSTATEs for a foreign key and a NOT NULL column that refused a row. */
const FOREIGN_KEY_VIOLATION = "23503";
const NOT_NULL_VIOLATION = "23502";

describe("accounts", () => {
  let db: TestDatabase;
  let app: Client;
  const who = someUser();

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
  });

  afterAll(async () => {
    await db.close();
  });

  /** Runs one statement as the app, in its own transaction in `company`. */
  async function asApp(company: string, sql: string, params: readonly unknown[] = []): Promise<Account[]> {
    return inTransaction(app, { company, ...who }, async () => (await app.query<Account>(sql, [...params])).rows);
  }

  async function accountOf(company: string, id: string): Promise<Account | undefined> {
    const [found] = await asApp(company, `SELECT ${ACCOUNT_COLUMNS} FROM ledger.accounts WHERE id = $1`, [id]);
    return found;
  }

  /** A company with one fiscal year, 2090. */
  async function companyWithYear(): Promise<{ company: string; year: string }> {
    const company = await addCompany(app);
    const year = await addFiscalYear(app, company, { from: "2090-01-01", to: "2090-12-31" });
    return { company, year: year.id };
  }

  it("holds an account's number, name and active flag in its fiscal year, active unless told otherwise, with a modified time", async () => {
    const { company, year } = await companyWithYear();
    const { account, started, ended } = await inTransaction(app, { company, ...who }, async () => {
      const inserted = await app.query<Account & { started: string; ended: string }>(
        `INSERT INTO ledger.accounts (company_id, fiscal_year_id, number, description) VALUES ($1, $2, 1930, 'Företagskonto')
         RETURNING ${ACCOUNT_COLUMNS}, pg_catalog.transaction_timestamp()::text AS started, pg_catalog.clock_timestamp()::text AS ended`,
        [company, year],
      );
      const [row] = inserted.rows;
      return { account: row, started: row?.started ?? "", ended: row?.ended ?? "" };
    });
    expect(account).toEqual({
      id: account?.id,
      company_id: company,
      fiscal_year_id: year,
      number: 1930,
      description: "Företagskonto",
      active: true,
      vat_code: null,
      sru: null,
      default_side: null,
      transaction_information_settings: "allowed",
      transaction_information: "",
      cost_center_settings: "allowed",
      project_settings: "allowed",
      modified_at: account?.modified_at,
      started,
      ended,
    });
    // The modified time is the time of the insert.
    expect(await isAfter(app, account?.modified_at ?? "", started)).toBe(true);
    expect(await isAfter(app, account?.modified_at ?? "", ended)).toBe(false);
    expect((await addAccount(app, company, year, { number: 6110, description: "Kontorsmateriel", active: false })).active).toBe(false);
    const columns = await app.query<{ name: string }>(
      "SELECT attname::text AS name FROM pg_catalog.pg_attribute WHERE attrelid = 'ledger.accounts'::pg_catalog.regclass AND attnum > 0 AND NOT attisdropped ORDER BY attnum",
    );
    expect(columns.rows.map((row) => row.name)).toEqual([
      "id",
      "company_id",
      "fiscal_year_id",
      "number",
      "description",
      "active",
      "modified_at",
      "vat_code",
      "sru",
      "default_side",
      "transaction_information_settings",
      "transaction_information",
      "cost_center_settings",
      "project_settings",
    ]);
  });

  it("keeps the VAT code, the SRU code, the default side and the rules for a voucher row, moves the modified time with each, and shows them in the behandlingshistorik", async () => {
    const { company, year } = await companyWithYear();
    let account = await addAccount(app, company, year, { number: 3001, description: "Försäljning", vatCode: "MP1", sru: 7410 });
    expect(account).toMatchObject({ vat_code: "MP1", sru: 7410 });
    const changes = [
      { vat_code: "ÖTEU" },
      { sru: 2_147_483_647 },
      { default_side: "credit" },
      { default_side: "debit" },
      { transaction_information_settings: "mandatory" },
      { transaction_information_settings: "not-allowed" },
      { transaction_information_settings: "allowed", transaction_information: "å".repeat(100) },
      { cost_center_settings: "mandatory", project_settings: "not-allowed" },
      { cost_center_settings: "not-allowed", project_settings: "mandatory" },
      { vat_code: null, sru: null, default_side: null, transaction_information: "" },
    ] as const satisfies readonly Partial<Account>[];
    for (const change of changes) {
      const set = Object.keys(change).map((column, index) => `${column} = $${String(index + 2)}`);
      const [changed] = await asApp(company, `UPDATE ledger.accounts SET ${set.join(", ")} WHERE id = $1 RETURNING ${ACCOUNT_COLUMNS}`, [
        account.id,
        ...(Object.values(change) as unknown[]),
      ]);
      expect(changed, JSON.stringify(change)).toEqual({ ...account, ...change, modified_at: changed?.modified_at });
      expect(await isAfter(app, changed?.modified_at ?? "", account.modified_at), JSON.stringify(change)).toBe(true);
      account = changed ?? account;
    }
    const history = await inTransaction(app, { company }, async () =>
      app.query<{ old_values: Partial<Account> | null; new_values: Partial<Account> }>(
        "SELECT old_values, new_values FROM audit.history WHERE table_name = 'ledger.accounts' AND row_id = $1 ORDER BY id",
        [account.id],
      ),
    );
    expect(history.rows).toHaveLength(1 + changes.length);
    expect(history.rows[0]?.new_values).toMatchObject({ vat_code: "MP1", sru: 7410, default_side: null, transaction_information_settings: "allowed", transaction_information: "" });
    for (const [index, change] of changes.entries()) {
      expect(history.rows[index + 1]?.new_values, JSON.stringify(change)).toMatchObject(change);
      expect(history.rows[index + 1]?.old_values, JSON.stringify(change)).toEqual(history.rows[index]?.new_values);
    }
  });

  it("takes the numbers 1 and 9999, a name of 200 characters, and one with a no-break space or a line break between its words", async () => {
    const { company, year } = await companyWithYear();
    for (const [number, description] of [
      [1, "K"],
      [9999, "Å".repeat(200)],
      [1930, "Företags\u00a0konto"],
      [1931, "Företags\r\nkonto"],
      [1932, "\u00a0Kassa"],
    ] as const) {
      expect(await addAccount(app, company, year, { number, description })).toMatchObject({ number, description });
    }
  });

  it.each([
    ["the number 0", { number: 0 }, "accounts_number_range"],
    ["a number below 0", { number: -1 }, "accounts_number_range"],
    ["a number of five digits", { number: 10_000 }, "accounts_number_range"],
    ["an empty name", { description: "" }, "accounts_description_length"],
    ["a name of 201 characters", { description: "å".repeat(201) }, "accounts_description_length"],
    ["a name of one space", { description: " " }, "accounts_description_not_blank"],
    ["a name of one no-break space", { description: "\u00a0" }, "accounts_description_not_blank"],
    ["a name of one line feed", { description: "\n" }, "accounts_description_not_blank"],
    ["a name of a no-break space and a line break", { description: "\u00a0\r\n" }, "accounts_description_not_blank"],
    ["a VAT code that is not on the list", { vat_code: "MP4" }, "accounts_vat_code"],
    ["a VAT code in small letters", { vat_code: "mp1" }, "accounts_vat_code"],
    ["the SRU code 0", { sru: 0 }, "accounts_sru_range"],
    ["an SRU code below 0", { sru: -1 }, "accounts_sru_range"],
    ["a third default side", { default_side: "both" }, "accounts_default_side_known"],
    ["a fourth rule for the row's text", { transaction_information_settings: "forbidden" }, "accounts_transaction_information_settings_known"],
    ["a proposed row text of 101 characters", { transaction_information: "å".repeat(101) }, "accounts_transaction_information_length"],
    ["a fourth rule for the cost centre", { cost_center_settings: "" }, "accounts_cost_center_settings_known"],
    ["a fourth rule for the project", { project_settings: "ALLOWED" }, "accounts_project_settings_known"],
  ] as const)("refuses %s, for a new account and for one that is there", async (_what, value, constraint) => {
    const { company, year } = await companyWithYear();
    const account = await addAccount(app, company, year, { number: 1930 });
    const row: Record<string, unknown> = { company_id: company, fiscal_year_id: year, number: 1910, description: "Kassa", ...value };
    const places = Object.keys(row).map((_column, index) => `$${String(index + 1)}`);
    const state = constraint === "accounts_vat_code" ? FOREIGN_KEY_VIOLATION : CHECK_VIOLATION;
    await expectError(
      asApp(company, `INSERT INTO ledger.accounts (${Object.keys(row).join(", ")}) VALUES (${places.join(", ")})`, Object.values(row)),
      state,
      new RegExp(`"${constraint}"`),
    );
    // A number never changes, so the trigger refuses it first.
    if (!("number" in value)) {
      const [[column, wrong] = ["", ""]] = Object.entries(value);
      await expectError(asApp(company, `UPDATE ledger.accounts SET ${column} = $2 WHERE id = $1`, [account.id, wrong]), state, new RegExp(`"${constraint}"`));
    }
    expect(await asApp(company, `SELECT ${ACCOUNT_COLUMNS} FROM ledger.accounts`)).toEqual([account]);
  });

  it("refuses an account with no rule for a voucher row, or with no proposed row text but the empty one", async () => {
    const { company, year } = await companyWithYear();
    const account = await addAccount(app, company, year, { number: 1930 });
    for (const column of ["transaction_information_settings", "transaction_information", "cost_center_settings", "project_settings"]) {
      await expectError(asApp(company, `UPDATE ledger.accounts SET ${column} = NULL WHERE id = $1`, [account.id]), NOT_NULL_VIOLATION, new RegExp(`"${column}"`));
    }
  });

  describe("the orders of a list", () => {
    /** The numbers of a new year's accounts, one for each value, as the app reads them in `order`; 1000 is the first value's. */
    async function numbersBy(order: string, accounts: readonly Omit<Parameters<typeof addAccount>[3], "number">[]): Promise<number[]> {
      const { company, year } = await companyWithYear();
      for (const [index, account] of accounts.entries()) {
        await addAccount(app, company, year, { number: 1000 + index, ...account });
      }
      const listed = await asApp(company, `SELECT ${ACCOUNT_COLUMNS} FROM ledger.accounts ORDER BY ${order}`);
      return listed.map((account) => account.number);
    }

    it("puts the VAT codes in C order, whatever the database's own order is: ÖTEU comes last, after VTEU", async () => {
      const codes = ["ÖTEU", "VTEU", "OTTU", "MP1", "3VEU", "A", "UTFU1"];
      const order = await numbersBy("vat_code, number", codes.map((vatCode) => ({ vatCode })));
      expect(order.map((number) => codes[number - 1000])).toEqual(["3VEU", "A", "MP1", "OTTU", "UTFU1", "VTEU", "ÖTEU"]);
    });

    it("puts the names in Swedish order: å, ä and ö after z, capital and small letters as one, é as e, ł as l and ü as y", async () => {
      const names = ["Þing", "Öresavrundning", "ärenden", "Łódź", "Ljus", "Årsavgifter", "zoner", "Zebror", "ytor", "Übersetzung", "yxor", "Éclairer", "elavgifter", "Edsvara", "avgifter", "Avdrag", "1 mars"];
      const order = await numbersBy('ledger.name_order(description) COLLATE "C", number', names.map((description) => ({ description })));
      expect(order.map((number) => names[number - 1000])).toEqual([
        "1 mars",
        "Avdrag",
        "avgifter",
        "Éclairer",
        "Edsvara",
        "elavgifter",
        "Ljus",
        "Łódź",
        "Übersetzung",
        "ytor",
        "yxor",
        "Zebror",
        "zoner",
        "Årsavgifter",
        "ärenden",
        "Öresavrundning",
        "Þing",
      ]);
    });

    it("sorts a letter that is written as two characters as the same letter written as one", async () => {
      const names = ["O\u0308b", "Öa", "Öc", "A\u030aa", "Äa", "Z", "O"];
      const order = await numbersBy('ledger.name_order(description) COLLATE "C", number', names.map((description) => ({ description })));
      expect(order.map((number) => names[number - 1000])).toEqual(["O", "Z", "A\u030aa", "Äa", "Öa", "O\u0308b", "Öc"]);
    });

    it.each([
      ["å in both forms, small and capital", ["å", "Å", "a\u030a", "A\u030a"], "{"],
      ["ä and its Danish and Norwegian kin", ["ä", "Ä", "a\u0308", "æ", "Æ"], "|"],
      ["ö and its Danish and Norwegian kin", ["ö", "Ö", "O\u0308", "ø", "Ø"], "}"],
      ["ü as y", ["ü", "Ü", "u\u0308", "y", "Y"], "y"],
      ["a letter with another mark as the letter", ["é", "É", "è", "ê", "e\u0301", "e"], "e"],
      ["a letter with a stroke, which Unicode does not split, as the letter", ["łđħŧ", "ŁĐĦŦ", "ldht"], "ldht"],
      ["ð as d", ["ð", "Ð", "d"], "d"],
      ["æ and ø with one more mark as æ and ø", ["ǽǿ", "ǼǾ", "æø"], "|}"],
      ["å, ä, ö and ü with one more mark as å, ä, ö and ü", ["ǻǟȫǖǘǚǜ", "ǺǞȪǕǗǙǛ", "a\u030a\u0301a\u0308\u0304o\u0308\u0304u\u0308\u0304u\u0308\u0301u\u0308\u030cu\u0308\u0300", "åäöüüüü"], "{|}yyyy"],
      ["any other letter as it is, after ö", ["þ", "Þ"], "þ"],
      ["two letters for ß", ["ß", "SS"], "ss"],
      ["what is no letter as it is", ["1 (a)\u00a0"], "1 (a)\u00a0"],
    ])("gives %s", async (_what, names, sorted) => {
      const { company } = await companyWithYear();
      const found = await inTransaction(app, { company }, async () =>
        app.query<{ sorted: string }>("SELECT ledger.name_order(name) AS sorted FROM pg_catalog.unnest($1::text[]) AS name", [names]),
      );
      expect(found.rows.map((row) => row.sorted)).toEqual(names.map(() => sorted));
    });

    it("has an index for each order and for the VAT codes and the SRU codes, with the active flag in its key", async () => {
      const indexes = await app.query<{ definition: string }>(
        "SELECT pg_catalog.pg_get_indexdef(indexrelid) AS definition FROM pg_catalog.pg_index WHERE indrelid = 'ledger.accounts'::pg_catalog.regclass AND NOT indisunique ORDER BY 1",
      );
      expect(indexes.rows.map((row) => row.definition)).toEqual([
        'CREATE INDEX accounts_by_name ON ledger.accounts USING btree (company_id, fiscal_year_id, ledger.name_order(description) COLLATE "C", number, active)',
        "CREATE INDEX accounts_by_sru ON ledger.accounts USING btree (company_id, fiscal_year_id, sru, number, active)",
        "CREATE INDEX accounts_by_vat_code ON ledger.accounts USING btree (company_id, fiscal_year_id, vat_code, number, active)",
      ]);
    });
  });

  it("refuses the same number twice in one year, and lets another year and another company have it", async () => {
    const { company, year } = await companyWithYear();
    await addAccount(app, company, year, { number: 1930 });
    await expectError(addAccount(app, company, year, { number: 1930 }), UNIQUE_VIOLATION, /accounts_number_unique/);
    const next = await addFiscalYear(app, company, { from: "2091-01-01", to: "2091-12-31" });
    expect((await addAccount(app, company, next.id, { number: 1930 })).fiscal_year_id).toBe(next.id);
    const other = await companyWithYear();
    expect((await addAccount(app, other.company, other.year, { number: 1930 })).company_id).toBe(other.company);
  });

  it("refuses an account in a fiscal year of another company", async () => {
    const { year } = await companyWithYear();
    const other = await addCompany(app);
    await expectError(addAccount(app, other, year, { number: 1930 }), FOREIGN_KEY_VIOLATION, /accounts_fiscal_year/);
  });

  it("never changes an account's number, its fiscal year or its id", async () => {
    const { company, year } = await companyWithYear();
    const next = await addFiscalYear(app, company, { from: "2091-01-01", to: "2091-12-31" });
    const account = await addAccount(app, company, year, { number: 1930 });
    for (const [set, field] of [
      ["number = 1931", "number"],
      ["fiscal_year_id = $2", "fiscal_year_id"],
      [`id = '${randomUUID()}'`, "id"],
    ] as const) {
      await expectRefusal(
        asApp(company, `UPDATE ledger.accounts SET ${set} WHERE id = $1`, set.includes("$2") ? [account.id, next.id] : [account.id]),
        "immutable_field",
        { field, operation: "update" },
      );
    }
    expect(await accountOf(company, account.id)).toEqual(account);
  });

  it("takes the modified time from the database: one given on insert, or written by an update, is refused", async () => {
    const { company, year } = await companyWithYear();
    await expectRefusal(
      asApp(
        company,
        "INSERT INTO ledger.accounts (company_id, fiscal_year_id, number, description, modified_at) VALUES ($1, $2, 1930, 'Kassa', '2090-01-01')",
        [company, year],
      ),
      "immutable_field",
      { field: "modified_at", operation: "create" },
    );
    const account = await addAccount(app, company, year, { number: 1930 });
    await expectRefusal(asApp(company, "UPDATE ledger.accounts SET modified_at = '2090-01-01' WHERE id = $1", [account.id]), "internal_only", {
      table: "ledger.accounts",
      field: "modified_at",
    });
    expect(await accountOf(company, account.id)).toEqual(account);
  });

  it("moves the modified time with every accepted change, and with no refused one", async () => {
    const { company, year } = await companyWithYear();
    const next = await addFiscalYear(app, company, { from: "2091-01-01", to: "2091-12-31" });
    let account = await addAccount(app, company, year, { number: 1930, description: "Kassa" });
    for (const set of ["description = 'Företagskonto'", "active = false", "active = true, description = 'Bankkonto'"]) {
      const [changed] = await asApp(company, `UPDATE ledger.accounts SET ${set} WHERE id = $1 RETURNING ${ACCOUNT_COLUMNS}`, [account.id]);
      expect(await isAfter(app, changed?.modified_at ?? "", account.modified_at), set).toBe(true);
      account = changed ?? account;
    }
    expect(account).toMatchObject({ description: "Bankkonto", active: true });
    // Refused changes, each by another rule: none moves the modified time.
    await expectRefusal(asApp(company, "UPDATE ledger.accounts SET description = 'Kassa', number = 1910 WHERE id = $1", [account.id]), "immutable_field");
    await expectRefusal(
      asApp(company, "UPDATE ledger.accounts SET description = 'Kassa', fiscal_year_id = $2 WHERE id = $1", [account.id, next.id]),
      "immutable_field",
    );
    await expectRefusal(asApp(company, "UPDATE ledger.accounts SET modified_at = pg_catalog.clock_timestamp() WHERE id = $1", [account.id]), "internal_only");
    await expectError(asApp(company, "UPDATE ledger.accounts SET description = NULL WHERE id = $1", [account.id]), NOT_NULL_VIOLATION);
    await addAccount(app, company, year, { number: 1910 });
    await expectError(
      inTransaction(app, { company, ...who }, async () => {
        await app.query("UPDATE ledger.accounts SET description = 'Kassa' WHERE id = $1", [account.id]);
        await app.query("INSERT INTO ledger.accounts (company_id, fiscal_year_id, number, description) VALUES ($1, $2, 1910, 'Kassa')", [company, year]);
      }),
      UNIQUE_VIOLATION,
    );
    expect(await accountOf(company, account.id)).toEqual(account);
  });

  it("lets an unused account be removed, and keeps its last state in the behandlingshistorik", async () => {
    const { company, year } = await companyWithYear();
    const account = await addAccount(app, company, year, { number: 3990, description: "Övriga ersättningar och intäkter" });
    await asApp(company, "UPDATE ledger.accounts SET active = false WHERE id = $1", [account.id]);
    const remover = someUser();
    const { last, transaction } = await inTransaction(app, { company, ...remover }, async () => {
      const before = await app.query<{ row: unknown }>("SELECT pg_catalog.to_jsonb(t) AS row FROM ledger.accounts AS t WHERE t.id = $1", [account.id]);
      const removed = await app.query("DELETE FROM ledger.accounts WHERE id = $1", [account.id]);
      expect(removed.rowCount).toBe(1);
      const stamp = await app.query<{ transaction: string }>("SELECT pg_catalog.pg_current_xact_id()::text AS transaction");
      return { last: before.rows[0]?.row, transaction: stamp.rows[0]?.transaction };
    });
    expect(await accountOf(company, account.id)).toBeUndefined();
    const history = await inTransaction(app, { company }, async () =>
      app.query<{ operation: string; old_values: unknown; new_values: unknown; actor_id: string; actor_kind: string; transaction: string }>(
        `SELECT operation, old_values, new_values, actor_id, actor_kind, transaction_id::text AS transaction
         FROM audit.history WHERE table_name = 'ledger.accounts' AND row_id = $1 ORDER BY id`,
        [account.id],
      ),
    );
    expect(history.rows.map((row) => row.operation)).toEqual(["INSERT", "UPDATE", "DELETE"]);
    expect(history.rows[2]).toEqual({
      operation: "DELETE",
      old_values: last,
      new_values: null,
      actor_id: remover.actor,
      actor_kind: "user",
      transaction,
    });
    expect(last).toMatchObject({ number: 3990, description: "Övriga ersättningar och intäkter", active: false });
  });

  it("refuses to remove an account that holds rows, with its number and the count of vouchers, struck rows included", async () => {
    const books = await addBooks(app, who);
    const { company } = books;
    const year = books.year.id;
    const voucher = { year, series: "A", date: "2090-03-15" };
    // Two vouchers hold rows on 6110, one of them two rows; a third holds 6110 only on a row that is struck.
    await bookVoucher(app, company, { ...voucher, rows: balanced(2000n, 6110, 1930) }, who);
    await bookVoucher(app, company, { ...voucher, rows: [{ account: 6110, debit: 100n }, { account: 6110, debit: 100n }, { account: 1930, credit: 200n }] }, who);
    const struck = await bookVoucher(app, company, { ...voucher, rows: balanced(300n, 6110, 1930) }, who);
    await inTransaction(app, { company, ...who }, async () => {
      await app.query("UPDATE ledger.voucher_rows SET removed = true WHERE voucher_id = $1 AND account_number = 6110", [struck.id]);
      await writeRow(app, company, struck.id, { account: 3001, debit: 300n });
    });
    const remove = (number: number) => asApp(company, "DELETE FROM ledger.accounts WHERE fiscal_year_id = $1 AND number = $2", [year, number]);
    await expectRefusal(remove(6110), "account_has_rows", { number: 6110, count: 3 });
    await expectRefusal(remove(1930), "account_has_rows", { number: 1930, count: 3 });
    await expectRefusal(remove(3001), "account_has_rows", { number: 3001, count: 1 });
    // A voucher that is deleted holds no rows any more: its account can go.
    await addAccount(app, company, year, { number: 2440, description: "Leverantörsskulder" });
    const deleted = await bookVoucher(app, company, { ...voucher, rows: balanced(500n, 6110, 2440) }, who);
    await expectRefusal(remove(2440), "account_has_rows", { number: 2440, count: 1 });
    await asApp(company, "DELETE FROM ledger.vouchers WHERE id = $1", [deleted.id]);
    await remove(2440);
    const left = await asApp(company, `SELECT ${ACCOUNT_COLUMNS} FROM ledger.accounts ORDER BY number`);
    expect(left.map((account) => account.number)).toEqual([1930, 3001, 6110]);
  });

  describe("the step from active to inactive", () => {
    const voucherOf2090 = (year: string, amount: bigint, debit: number, credit: number) => ({ year, series: "A", date: "2090-03-15", rows: balanced(amount, debit, credit) });
    const deactivate = (company: string, year: string, number: number) =>
      asApp(company, `UPDATE ledger.accounts SET active = false WHERE fiscal_year_id = $1 AND number = $2 RETURNING ${ACCOUNT_COLUMNS}`, [year, number]);

    /** The account's row and how many rows of the behandlingshistorik it has. */
    async function stateOf(company: string, year: string, number: number): Promise<{ account: Account | undefined; history: number }> {
      const [account] = await asApp(company, `SELECT ${ACCOUNT_COLUMNS} FROM ledger.accounts WHERE fiscal_year_id = $1 AND number = $2`, [year, number]);
      const history = await inTransaction(app, { company }, () => app.query("SELECT FROM audit.history WHERE table_name = 'ledger.accounts' AND row_id = $1", [account?.id]));
      return { account, history: history.rowCount ?? 0 };
    }

    it("is refused for an account that holds rows, with its number and the count of vouchers, and changes nothing", async () => {
      const { company, year } = await addBooks(app, who);
      await bookVoucher(app, company, voucherOf2090(year.id, 2000n, 6110, 1930), who);
      await bookVoucher(app, company, { ...voucherOf2090(year.id, 0n, 6110, 1930), rows: [{ account: 6110, debit: 100n }, { account: 6110, debit: 100n }, { account: 1930, credit: 200n }] }, who);
      const before = await stateOf(company, year.id, 6110);
      await expectRefusal(deactivate(company, year.id, 6110), "account_used", { number: 6110, count: 2 });
      // Other fields in the same change go with it.
      await expectRefusal(asApp(company, "UPDATE ledger.accounts SET description = 'Porto', active = false WHERE number = 6110"), "account_used", { number: 6110, count: 2 });
      expect(await stateOf(company, year.id, 6110)).toEqual(before);
      expect(before.account?.active).toBe(true);
    });

    it("is refused for an account whose only row is struck, and allowed once the voucher is deleted", async () => {
      const { company, year } = await addBooks(app, who);
      const voucher = await bookVoucher(app, company, voucherOf2090(year.id, 300n, 6110, 1930), who);
      await inTransaction(app, { company, ...who }, async () => {
        await app.query("UPDATE ledger.voucher_rows SET removed = true WHERE voucher_id = $1 AND account_number = 6110", [voucher.id]);
        await writeRow(app, company, voucher.id, { account: 3001, debit: 300n });
      });
      await expectRefusal(deactivate(company, year.id, 6110), "account_used", { number: 6110, count: 1 });
      await asApp(company, "DELETE FROM ledger.vouchers WHERE id = $1", [voucher.id]);
      expect((await deactivate(company, year.id, 6110))[0]?.active).toBe(false);
    });

    it("looks at the account's own company and year alone", async () => {
      const { company, year } = await addBooks(app, who);
      const next = await addFiscalYear(app, company, { from: "2091-01-01", to: "2091-12-31" }, who);
      await addAccount(app, company, next.id, { number: 6110 });
      const other = await addBooks(app, who);
      await bookVoucher(app, company, voucherOf2090(year.id, 2000n, 6110, 1930), who);
      expect((await deactivate(company, next.id, 6110))[0]?.active).toBe(false);
      expect((await deactivate(other.company, other.year.id, 6110))[0]?.active).toBe(false);
      await expectRefusal(deactivate(company, year.id, 6110), "account_used", { number: 6110, count: 1 });
    });

    it("is refused for several accounts at once when one of them holds rows, and then changes none", async () => {
      const { company, year } = await addBooks(app, who);
      await addAccount(app, company, year.id, { number: 6250 });
      await bookVoucher(app, company, voucherOf2090(year.id, 2000n, 6110, 1930), who);
      await expectRefusal(asApp(company, "UPDATE ledger.accounts SET active = false WHERE number IN (3001, 6110, 6250)"), "account_used", { number: 6110, count: 1 });
      expect((await asApp(company, `SELECT ${ACCOUNT_COLUMNS} FROM ledger.accounts WHERE NOT active`)).length).toBe(0);
      const changed = await asApp(company, `UPDATE ledger.accounts SET active = false WHERE number IN (3001, 6250) RETURNING ${ACCOUNT_COLUMNS}`);
      expect(changed.map((account) => account.active)).toEqual([false, false]);
    });

    it("closes an account for a new voucher and for a new row, and the way back opens it", async () => {
      const { company, year } = await addBooks(app, who);
      const voucher = await bookVoucher(app, company, voucherOf2090(year.id, 2000n, 6110, 1930), who);
      await deactivate(company, year.id, 3001);
      const newRow = () => inTransaction(app, { company, ...who }, () => writeRow(app, company, voucher.id, { account: 3001 }));
      const newVoucher = () => bookVoucher(app, company, voucherOf2090(year.id, 100n, 1930, 3001), who);
      await expectRefusal(newRow(), "account_inactive", { number: 3001 });
      await expectRefusal(newVoucher(), "account_inactive", { number: 3001 });
      const [back] = await asApp(company, `UPDATE ledger.accounts SET active = true WHERE number = 3001 RETURNING ${ACCOUNT_COLUMNS}`);
      expect(back?.active).toBe(true);
      expect((await newRow()).account_number).toBe(3001);
      expect((await newVoucher()).number).toBe(2);
    });

    // The trigger reads the vouchers of the company that is set. A statement can set another company after it has found the account (row-locks.db.test.ts).
    it("is refused when the statement sets another company before the rule looks", async () => {
      const { company, year } = await addBooks(app, who);
      const other = await addCompany(app);
      await bookVoucher(app, company, voucherOf2090(year.id, 2000n, 6110, 1930), who);
      const before = await stateOf(company, year.id, 6110);
      await expectError(
        asApp(company, "UPDATE ledger.accounts SET active = false, description = pg_catalog.set_config('nortfox.company_id', $1, true) WHERE number = 6110", [other]),
        INSUFFICIENT_PRIVILEGE,
        /row-level security/,
      );
      expect(await stateOf(company, year.id, 6110)).toEqual(before);
    });

    // Before migration 0027 an account with rows could be made inactive, and nothing changes one that is.
    it("leaves an account that was inactive before the rule as it is: its other fields change, and it can be made active", async () => {
      const { company, year } = await addBooks(app, who);
      await bookVoucher(app, company, voucherOf2090(year.id, 2000n, 6110, 1930), who);
      const owner = await db.connect("owner");
      await owner.query("ALTER TABLE ledger.accounts DISABLE TRIGGER accounts_rules");
      try {
        await inTransaction(owner, { company, ...who }, () => owner.query("UPDATE ledger.accounts SET active = false WHERE number = 6110"));
      } finally {
        await owner.query("ALTER TABLE ledger.accounts ENABLE TRIGGER accounts_rules");
      }
      const change = async (set: string) => (await asApp(company, `UPDATE ledger.accounts SET ${set} WHERE number = 6110 RETURNING ${ACCOUNT_COLUMNS}`))[0];
      expect(await change("description = 'Porto', active = false")).toMatchObject({ description: "Porto", active: false });
      expect(await change("vat_code = 'I'")).toMatchObject({ vat_code: "I", active: false });
      expect(await change("active = true")).toMatchObject({ description: "Porto", vat_code: "I", active: true });
      await expectRefusal(change("active = false"), "account_used", { number: 6110, count: 1 });
    });

    // Both orders of the race, one at a time, are in booking.db.test.ts and row-locks.db.test.ts. Here the two start at once.
    it("and a booking on the account, started at once: one of the two is refused, and neither meets a deadlock", async () => {
      const { company, year } = await addBooks(app, who);
      const [booker, changer] = [await db.connect("app"), await db.connect("app")];
      /** The next free number, and how many rounds may still start again. */
      let next = 6200;
      let again = 3;
      for (let round = 0; round < 20; ) {
        const number = next;
        next += 1;
        await addAccount(app, company, year.id, { number });
        const book = () => bookVoucher(booker, company, voucherOf2090(year.id, 100n, number, 1930), who);
        const close = () => inTransaction(changer, { company, ...who }, () => changer.query("UPDATE ledger.accounts SET active = false WHERE number = $1", [number]));
        // Every other round starts the change first.
        const started = round % 2 === 0 ? [failureOf(book()), failureOf(close())] : [failureOf(close()), failureOf(book())];
        const failures: unknown[] = (await Promise.all(started)).filter((failure) => failure !== undefined);
        // A computer's clock that is set back during the booking has it refused with counter_move, whatever the change does
        // (db/README.md, The booking's own transaction). That round tells nothing, so it starts again on a new account.
        if (again > 0 && failures.some((failure) => readRefusal(failure)?.reason === "counter_move")) {
          again -= 1;
          continue;
        }
        round += 1;
        expect(failures).toHaveLength(1);
        const [failure] = failures;
        const { account } = await stateOf(company, year.id, number);
        expect(readRefusal(failure), String(failure)).toEqual(
          account?.active === true
            ? { reason: "account_used", code: "NF026", facts: { number, count: 1 } }
            : { reason: "account_inactive", code: "NF004", facts: { number } },
        );
      }
    });
  });

  it("counts the vouchers of many accounts at once from an index alone, already in the order of the accounts and their vouchers", async () => {
    const { company, year } = await addBooks(app, who);
    for (const rows of [balanced(), balanced(), balanced(2000n, 3001, 1930), [...balanced(), ...balanced(3000n)]]) {
      await bookVoucher(app, company, { year: year.id, series: "A", date: "2090-03-15", rows }, who);
    }
    const count = `SELECT r.account_number AS number, pg_catalog.count(DISTINCT r.voucher_id)::integer AS count FROM ledger.voucher_rows AS r
      WHERE r.fiscal_year_id = $1 AND r.account_number = ANY ($2) GROUP BY r.account_number ORDER BY r.account_number`;
    const params = [year.id, [1930, 3001, 6110]];
    const { counts, plan } = await inTransaction(app, { company }, async () => {
      // A handful of rows is read faster in other ways, which a year's rows are not.
      await app.query("SET LOCAL enable_seqscan = off");
      await app.query("SET LOCAL enable_bitmapscan = off");
      return {
        counts: (await app.query<{ number: number; count: number }>(count, params)).rows,
        plan: (await app.query<{ "QUERY PLAN": string }>(`EXPLAIN (COSTS OFF) ${count}`, params)).rows.map((row) => row["QUERY PLAN"].trim()),
      };
    });
    expect(counts).toEqual([
      { number: 1930, count: 4 },
      { number: 3001, count: 1 },
      { number: 6110, count: 3 },
    ]);
    expect(plan[0]).toBe("GroupAggregate");
    expect(plan).toContain("->  Index Only Scan using voucher_rows_by_account on voucher_rows r");
    expect(plan.filter((line) => line.includes("Sort"))).toEqual([]);
  });

  it("counts only the rows of the account's own fiscal year", async () => {
    const books = await addBooks(app, who);
    const next = await addFiscalYear(app, books.company, { from: "2091-01-01", to: "2091-12-31" }, who);
    const nextAccount = await addAccount(app, books.company, next.id, { number: 6110 });
    await bookVoucher(app, books.company, { year: books.year.id, series: "A", date: "2090-03-15", rows: balanced(2000n, 6110, 1930) }, who);
    await asApp(books.company, "DELETE FROM ledger.accounts WHERE id = $1", [nextAccount.id]);
    expect(await accountOf(books.company, nextAccount.id)).toBeUndefined();
  });
});
