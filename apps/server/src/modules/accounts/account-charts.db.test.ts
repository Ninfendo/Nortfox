// SPDX-License-Identifier: AGPL-3.0-only

// The chart templates (slice 3a): a named, versioned set of accounts with
// its provenance, which an install loads and a year's chart is filled from.
// A template is loaded whole, in one transaction, and then nobody changes
// it: not the app, and not the owner. So these tests run as the owner. The
// app has no write right on a template at all, and a test as the app role
// alone would prove nothing about the rule.

import { createHash, randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  TAX_FORMS,
  insertChart,
  insertChartAccounts,
  insertChartSrus,
  loadChart,
  madeUpChart,
  someChart,
  type ChartAccount,
} from "../../../test/account-charts.ts";
import {
  CHECK_VIOLATION,
  INSUFFICIENT_PRIVILEGE,
  UNIQUE_VIOLATION,
  backendPid,
  begin,
  expectError,
  expectRefusal,
  freshDatabase,
  inTransaction,
  untilWaitingForLock,
  type TestDatabase,
} from "../../../test/database.ts";

/** PostgreSQL's SQLSTATE for a foreign key that refused a row. */
const FOREIGN_KEY_VIOLATION = "23503";

/** The three tables of a template, the template itself first. */
const TABLES = ["access.account_charts", "access.account_chart_accounts", "access.account_chart_srus"] as const;

describe("the chart templates", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
  });

  afterAll(async () => {
    await db.close();
  });

  /** Everything the tables hold of one template, as JSON, read as the owner. */
  async function whole(chart: string): Promise<unknown> {
    const found = await owner.query(
      `SELECT pg_catalog.to_jsonb(c) AS chart,
         (SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(a) ORDER BY a.number) FROM access.account_chart_accounts AS a WHERE a.chart_id = c.id) AS accounts,
         (SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(s) ORDER BY s.form, s.number) FROM access.account_chart_srus AS s WHERE s.chart_id = c.id) AS srus
       FROM access.account_charts AS c WHERE c.id = $1`,
      [chart],
    );
    return found.rows;
  }

  it("hold the made-up template of reference-data/ whole: its provenance, its accounts and one set of SRU codes per return form", async () => {
    const file = madeUpChart();
    const chart = await loadChart(owner, file, "--use-row 2087=241");
    const provenance = await app.query(
      `SELECT name, version_label AS "versionLabel", publisher, source_address AS "sourceAddress", fetched_on::text AS "fetchedOn", source_sha256 AS sha256,
         terms, load_choices AS "loadChoices", numbering, loaded_at <= pg_catalog.now() AS loaded
       FROM access.account_charts WHERE id = $1`,
      [chart],
    );
    expect(provenance.rows).toEqual([
      {
        name: file.name,
        versionLabel: file.versionLabel,
        publisher: file.publisher,
        sourceAddress: file.sourceAddress,
        fetchedOn: file.fetchedOn,
        sha256: createHash("sha256").update(JSON.stringify(file)).digest(),
        terms: file.terms,
        loadChoices: "--use-row 2087=241",
        numbering: "bas",
        loaded: true,
      },
    ]);
    const accounts = await app.query(
      'SELECT number, description, active, sru, vat_code AS "vatCode", not_for_k2 AS "notForK2" FROM access.account_chart_accounts WHERE chart_id = $1 ORDER BY number',
      [chart],
    );
    expect(accounts.rows).toEqual(file.accounts.map((account) => ({ sru: null, vatCode: null, notForK2: false, ...account })));
    const srus = await app.query<{ form: string; codes: Record<string, number> }>(
      "SELECT form, pg_catalog.jsonb_object_agg(number, sru) AS codes FROM access.account_chart_srus WHERE chart_id = $1 GROUP BY form ORDER BY form",
      [chart],
    );
    expect(srus.rows).toEqual(TAX_FORMS.map((form) => ({ form, codes: file.sruSets?.[form] })));
  });

  it("change in no way once loaded, for the owner too: no update, not one that changes nothing, no delete and no truncate, on any of the three tables", async () => {
    const chart = await loadChart(owner, someChart({ sruSets: { NE: { "1930": 5102 } } }));
    const before = await whole(chart);
    for (const [table, key] of TABLES.map((name) => [name, name === "access.account_charts" ? "id" : "chart_id"] as const)) {
      for (const [operation, sql] of [
        ["UPDATE", `UPDATE ${table} SET ${key} = ${key} WHERE ${key} = '${chart}'`],
        ["DELETE", `DELETE FROM ${table} WHERE ${key} = '${chart}'`],
        ["DELETE", `DELETE FROM ${table}`],
        ["TRUNCATE", `TRUNCATE ${table} CASCADE`],
      ] as const) {
        await expectRefusal(owner.query(sql), "append_only", { table, operation });
      }
    }
    for (const [table, sql] of [
      ["access.account_charts", "UPDATE access.account_charts SET terms = 'Andra villkor'"],
      ["access.account_charts", "UPDATE access.account_charts SET loaded_at = pg_catalog.transaction_timestamp()"],
      ["access.account_chart_accounts", "UPDATE access.account_chart_accounts SET description = 'Bankkontot Linden'"],
      ["access.account_chart_srus", "UPDATE access.account_chart_srus SET sru = 5103"],
    ] as const) {
      await expectRefusal(owner.query(sql), "append_only", { table, operation: "UPDATE" });
    }
    await expectRefusal(
      owner.query(
        `INSERT INTO access.account_chart_accounts (chart_id, number, description, active, not_for_k2) VALUES ($1, 1930, 'Bankkontot Linden', true, false)
         ON CONFLICT (chart_id, number) DO UPDATE SET description = excluded.description`,
        [chart],
      ),
      "append_only",
    );
    expect(await whole(chart)).toEqual(before);
  });

  it("change in no way inside the transaction that loads them either, but for what is added", async () => {
    const name = someChart().name;
    await expectRefusal(
      inTransaction(owner, {}, async () => {
        const chart = await insertChart(owner, someChart({ name }));
        await insertChartAccounts(owner, chart, someChart().accounts);
        await owner.query("UPDATE access.account_chart_accounts SET active = false WHERE chart_id = $1", [chart]);
      }),
      "append_only",
      { table: "access.account_chart_accounts", operation: "UPDATE" },
    );
    expect((await owner.query("SELECT FROM access.account_charts WHERE name = $1", [name])).rowCount).toBe(0);
  });

  it("take their accounts and their SRU codes in the transaction that loads them and in no later one", async () => {
    const chart = await inTransaction(owner, {}, async () => {
      const id = await insertChart(owner, someChart());
      await insertChartAccounts(owner, id, [{ number: 1930, description: "Bankkontot Eken", active: true }]);
      await owner.query("SAVEPOINT more");
      await insertChartAccounts(owner, id, [{ number: 1931, description: "Bankkontot Linden", active: false, notForK2: true }]);
      await owner.query("RELEASE more");
      await insertChartSrus(owner, id, "INK2", { "1931": 2102 });
      return id;
    });
    const before = await whole(chart);
    const more: ChartAccount[] = [{ number: 1932, description: "Bankkontot Asken", active: true }];
    await expectRefusal(insertChartAccounts(owner, chart, more), "append_only", { table: "access.account_chart_accounts", operation: "INSERT" });
    await expectRefusal(insertChartSrus(owner, chart, "INK2", { "1930": 2101 }), "append_only", { table: "access.account_chart_srus", operation: "INSERT" });
    // Another template in the same transaction opens no old one.
    await expectRefusal(
      inTransaction(owner, {}, async () => {
        await insertChart(owner, someChart());
        await insertChartAccounts(owner, chart, more);
      }),
      "append_only",
    );
    expect(await whole(chart)).toEqual(before);
  });

  it("take none in a later transaction of the same message or the same block either, where the clock of the two transactions is one", async () => {
    // PostgreSQL takes a transaction's time from the message that starts it, so transactions of one message share it.
    const add = (name: string): string => `INSERT INTO access.account_charts (name, version_label, publisher, source_address, fetched_on, source_sha256, terms, load_choices, numbering)
      VALUES ('${name}', '1.0', 'Påhittade kontoplaner', 'https://example.com/a.json', '2026-01-02', pg_catalog.sha256('a'), 'Påhittad.', '', 'bas');`;
    const later = (name: string): string => `INSERT INTO access.account_chart_accounts (chart_id, number, description, active, not_for_k2)
      SELECT id, 1932, 'Bankkontot Asken', true, false FROM access.account_charts WHERE name = '${name}';`;
    const names = Array.from({ length: 4 }, () => someChart().name);
    const [one = "", two = "", three = "", four = ""] = names;
    for (const message of [
      `BEGIN; ${add(one)} COMMIT; BEGIN; ${later(one)} COMMIT;`,
      `BEGIN; ${add(two)} COMMIT AND CHAIN; ${later(two)} COMMIT;`,
      `BEGIN; ${add(three)} COMMIT; ${later(three)}`,
      `DO $$ BEGIN ${add(four)} COMMIT; ${later(four)} END $$`,
    ]) {
      await expectRefusal(owner.query(message), "append_only", { table: "access.account_chart_accounts", operation: "INSERT" });
      await owner.query("ROLLBACK");
    }
    // Each template was committed, and has no account.
    const left = await owner.query(
      "SELECT pg_catalog.count(*)::integer AS charts, pg_catalog.count(a.number)::integer AS accounts FROM access.account_charts AS c LEFT JOIN access.account_chart_accounts AS a ON a.chart_id = c.id WHERE c.name = ANY ($1)",
      [names],
    );
    expect(left.rows).toEqual([{ charts: 4, accounts: 0 }]);
  });

  it.each<[of: string, table: (typeof TABLES)[number], loadedFirst: boolean, row: string]>([
    ["an account", "access.account_chart_accounts", true, "account_chart_accounts (chart_id, number, description, active, not_for_k2) VALUES ($1, 7001, 'Bankkontot Asken', true, false)"],
    ["an account, whose statement began before the template was there", "access.account_chart_accounts", false, "account_chart_accounts (chart_id, number, description, active, not_for_k2) VALUES ($1, 7001, 'Bankkontot Asken', true, false)"],
    ["an SRU code", "access.account_chart_srus", true, "account_chart_srus (chart_id, form, number, sru) VALUES ($1, 'NE', 1930, 5102)"],
  ])("take none from another transaction whose statement is still open when the template is committed: %s", async (_of, table, loadedFirst, row) => {
    // The foreign key alone would take it: it is checked at the statement's end, and sees the template that has come since.
    const [loader, adder, watcher] = [await db.connect("owner"), await db.connect("owner"), await db.connect("owner")];
    const gate = await loadChart(owner, someChart());
    const file = someChart();
    const chart = randomUUID();
    const load = async (): Promise<void> => {
      await loader.query(
        `INSERT INTO access.account_charts (id, name, version_label, publisher, source_address, fetched_on, source_sha256, terms, load_choices, numbering)
         VALUES ($1, $2, '1.0', 'Påhittade kontoplaner', 'https://example.com/a.json', '2026-01-02', pg_catalog.sha256('a'), 'Påhittad.', '', 'bas')`,
        [chart, file.name],
      );
      await insertChartAccounts(loader, chart, file.accounts);
    };
    await begin(loader, {});
    // The statement below adds its row and then waits for this one, so it is open until the template is committed.
    await loader.query("SELECT FROM access.account_charts WHERE id = $1 FOR UPDATE", [gate]);
    if (loadedFirst) {
      await load();
    }
    const adderPid = await backendPid(adder);
    const added = adder.query(`WITH added AS (INSERT INTO access.${row} RETURNING 1) SELECT FROM access.account_charts WHERE id = $2 AND EXISTS (SELECT FROM added) FOR UPDATE`, [chart, gate]);
    const refused = expectRefusal(added, "append_only", { table, operation: "INSERT" });
    // It waits, or it is refused at once.
    await Promise.race([refused, untilWaitingForLock(watcher, adderPid)]);
    await watcher.end();
    if (!loadedFirst) {
      await load();
    }
    await loader.query("COMMIT");
    await refused;
    const left = await owner.query(
      "SELECT (SELECT pg_catalog.array_agg(number) FROM access.account_chart_accounts WHERE chart_id = $1) AS accounts, (SELECT pg_catalog.count(*)::integer FROM access.account_chart_srus WHERE chart_id = $1) AS srus",
      [chart],
    );
    expect(left.rows).toEqual([{ accounts: [1930], srus: 0 }]);
  });

  it("are stamped by the database: a time or a transaction that is given is refused", async () => {
    for (const [field, value] of [
      ["loaded_at", "'2027-01-01'"],
      ["loaded_at", "'infinity'"],
      ["loaded_at", "pg_catalog.transaction_timestamp()"],
      ["loaded_xact", "'1'"],
      ["loaded_xact", "pg_catalog.pg_current_xact_id()"],
    ] as const) {
      await expectRefusal(
        owner.query(
          `INSERT INTO access.account_charts (name, version_label, publisher, source_address, fetched_on, source_sha256, terms, load_choices, numbering, ${field})
           VALUES ('Påhittad kontoplan med stämpel', '1.0', 'Påhittade kontoplaner', 'https://example.com/a.json', '2026-01-02', pg_catalog.sha256('a'), 'Påhittad.', '', 'bas', ${value})`,
        ),
        "immutable_field",
        { field, operation: "create" },
      );
    }
  });

  it("have a name of their own in the install, whatever their version, in the one Unicode form and on one line", async () => {
    const taken = someChart();
    await loadChart(owner, taken);
    await expectError(loadChart(owner, { ...taken, versionLabel: "2.0" }), UNIQUE_VIOLATION, /account_charts_name_unique/);
    await expectError(loadChart(owner, someChart({ name: "" })), CHECK_VIOLATION, /account_charts_name_length/);
    await expectError(loadChart(owner, someChart({ name: "å".repeat(101) })), CHECK_VIOLATION, /account_charts_name_length/);
    await loadChart(owner, someChart({ name: "å".repeat(100) }));
    await expectError(loadChart(owner, someChart({ name: "Pa\u030ahittad kontoplan" })), CHECK_VIOLATION, /account_charts_name_normalized/);
  });

  /** The five texts of the provenance that stand on one line, each with its column, and the terms, which may have more. */
  const texts: readonly (readonly [field: string, column: string, load: (text: string) => Promise<string>])[] = [
    ...(["name", "versionLabel", "publisher", "sourceAddress", "terms"] as const).map(
      (field) => [field, field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`), async (text: string) => loadChart(owner, someChart({ [field]: text }))] as const,
    ),
    ["loadChoices", "load_choices", async (text) => loadChart(owner, someChart(), text)],
  ];

  it.each(texts)("refuse a %s with a character that could hide what it says, or with a space first or last", async (field, column, load) => {
    for (const character of ["\u0001", "\t", "\u000b", "\f", "\u001b", "\u001f", "\u007f", "\u0085", "\u009f", "\u061c", "\u200e", "\u200f", "\u2028", "\u2029", "\u202a", "\u202e", "\u2066", "\u2069"]) {
      await expectError(load(`Påhitt${character}ad ${field}`), CHECK_VIOLATION, new RegExp(`account_charts_${column}_one_line`));
    }
    for (const space of [" ", "\u00a0", "\u1680", "\u2000", "\u200a", "\u202f", "\u205f", "\u3000"]) {
      // U+2000 is no character of NFC, so a name that holds one breaks that check too, and first.
      const refused = new RegExp(`account_charts_${column}_${field === "name" && space === "\u2000" ? "normalized" : "outer_space"}`);
      await expectError(load(`Påhittad ${field}${space}`), CHECK_VIOLATION, refused);
      await expectError(load(`${space}Påhittad ${field}`), CHECK_VIOLATION, refused);
    }
    // The neighbours of what is refused, and a space inside.
    await load(`~\u00a1 ${field}\u200b\u2027\u202f\u2065x`);
  });

  it("refuse a line break in every text but the terms, which may have more lines than one", async () => {
    for (const [field, column, load] of texts) {
      for (const lineBreak of ["\n", "\r\n", "\r"]) {
        const text = `Första ${field}${lineBreak}andra`;
        if (field === "terms") {
          const chart = await load(text);
          expect((await app.query("SELECT terms FROM access.account_charts WHERE id = $1", [chart])).rows).toEqual([{ terms: text }]);
        } else {
          await expectError(load(text), CHECK_VIOLATION, new RegExp(`account_charts_${column}_one_line`));
        }
      }
    }
  });

  it("refuse an empty provenance: only the choices of the load may be empty", async () => {
    for (const [field, column, load] of texts) {
      if (field === "loadChoices") {
        await load("");
      } else if (field !== "name") {
        await expectError(load(""), CHECK_VIOLATION, new RegExp(`account_charts_${column}_given`));
      }
    }
    for (const nothing of ["\n", "\r\n\n", "\n \u3000\n"]) {
      await expectError(loadChart(owner, someChart({ terms: nothing })), CHECK_VIOLATION, /account_charts_terms_given/);
    }
  });

  it("need each part of the provenance: none may be left out", async () => {
    const values: Readonly<Record<string, string>> = {
      name: "'Påhittad kontoplan med luckor'",
      version_label: "'1.0'",
      publisher: "'Påhittade kontoplaner'",
      source_address: "'https://example.com/a.json'",
      fetched_on: "'2026-01-02'",
      source_sha256: "pg_catalog.sha256('a')",
      terms: "'Påhittad.'",
      load_choices: "''",
      numbering: "'bas'",
    };
    for (const column of Object.keys(values)) {
      const given = Object.entries(values).filter(([name]) => name !== column);
      await expectError(
        owner.query(`INSERT INTO access.account_charts (${given.map(([name]) => name).join(", ")}) VALUES (${given.map(([, value]) => value).join(", ")})`),
        "23502",
        new RegExp(`"${column}"`),
      );
    }
  });

  it("keep the file's SHA-256 whole, and say whether their numbers follow the BAS chart's: bas or other, and nothing else", async () => {
    await loadChart(owner, someChart({ numbering: "other" }));
    for (const numbering of ["BAS", "", "eubas"]) {
      await expectError(loadChart(owner, someChart({ numbering })), CHECK_VIOLATION, /account_charts_numbering_known/);
    }
    await expectError(
      owner.query(
        `INSERT INTO access.account_charts (name, version_label, publisher, source_address, fetched_on, source_sha256, terms, load_choices, numbering)
         VALUES ('Påhittad kontoplan med kort summa', '1.0', 'Påhittade kontoplaner', 'https://example.com/a.json', '2026-01-02', '\\x00', 'Påhittad.', '', 'bas')`,
      ),
      CHECK_VIOLATION,
      /account_charts_source_sha256_form/,
    );
  });

  it("hold their accounts to the rules of a year's account, so that every year can be filled from them", async () => {
    const account: ChartAccount = { number: 1930, description: "Bankkontot Eken", active: true };
    for (const [wrong, constraint] of [
      [{ number: 0 }, "account_chart_accounts_number_range"],
      [{ number: -1 }, "account_chart_accounts_number_range"],
      [{ number: 10_000 }, "account_chart_accounts_number_range"],
      [{ description: "" }, "account_chart_accounts_description_length"],
      [{ description: "å".repeat(201) }, "account_chart_accounts_description_length"],
      [{ description: " " }, "account_chart_accounts_description_not_blank"],
      [{ description: "\u00a0" }, "account_chart_accounts_description_not_blank"],
      [{ description: "\r\n" }, "account_chart_accounts_description_not_blank"],
      [{ description: "\u2028\u3000" }, "account_chart_accounts_description_not_blank"],
      [{ sru: 0 }, "account_chart_accounts_sru_range"],
      [{ sru: -7 }, "account_chart_accounts_sru_range"],
    ] as const) {
      await expectError(loadChart(owner, someChart({ accounts: [{ ...account, ...wrong }] })), CHECK_VIOLATION, new RegExp(`"${constraint}"`));
    }
    await expectError(loadChart(owner, someChart({ accounts: [{ ...account, vatCode: "MP4" }] })), FOREIGN_KEY_VIOLATION, /account_chart_accounts_vat_code/);
    await expectError(loadChart(owner, someChart({ accounts: [account, { ...account, description: "Bankkontot Linden" }] })), UNIQUE_VIOLATION, /account_chart_accounts_pkey/);
    await loadChart(
      owner,
      someChart({
        accounts: [
          { ...account, number: 1, sru: 1, vatCode: "ÖTEU" },
          { ...account, number: 9999, sru: 2_147_483_647, description: "å".repeat(200) },
        ],
      }),
    );
    // The two tables' checks are the same texts, so a change of one alone is seen.
    const checks = await owner.query<{ table: string; checks: string[] }>(
      `SELECT c.conrelid::pg_catalog.regclass::text AS table, pg_catalog.array_agg(pg_catalog.pg_get_constraintdef(c.oid) ORDER BY c.conname::text COLLATE "C") AS checks
       FROM pg_catalog.pg_constraint AS c
       WHERE c.contype = 'c' AND c.conrelid IN ('ledger.accounts'::pg_catalog.regclass, 'access.account_chart_accounts'::pg_catalog.regclass)
         AND c.conname::text ~ '_(number_range|description_length|description_not_blank|sru_range)$'
       GROUP BY 1 ORDER BY 1`,
    );
    expect(checks.rows.map((row) => row.table)).toEqual(["access.account_chart_accounts", "ledger.accounts"]);
    expect(checks.rows[0]?.checks).toHaveLength(4);
    expect(checks.rows[0]?.checks).toEqual(checks.rows[1]?.checks);
  });

  it("have SRU codes per return form, one of the four, for accounts of their own alone", async () => {
    const load = async (form: string, codes: Record<string, number>): Promise<string> =>
      inTransaction(owner, {}, async () => {
        const chart = await insertChart(owner, someChart());
        await insertChartAccounts(owner, chart, someChart().accounts);
        await insertChartSrus(owner, chart, form, codes);
        return chart;
      });
    for (const form of ["INK1", "ink2", ""]) {
      await expectError(load(form, { "1930": 2102 }), CHECK_VIOLATION, /account_chart_srus_form_known/);
    }
    await expectError(load("INK2", { "1930": 0 }), CHECK_VIOLATION, /account_chart_srus_sru_range/);
    await expectError(load("INK2", { "1931": 2102 }), FOREIGN_KEY_VIOLATION, /account_chart_srus_account/);
    // An id that names no template names none that this transaction adds.
    await expectRefusal(owner.query("INSERT INTO access.account_chart_accounts (chart_id, number, description, active, not_for_k2) VALUES (pg_catalog.gen_random_uuid(), 1, 'Utan mall', true, false)"), "append_only", {
      table: "access.account_chart_accounts",
      operation: "INSERT",
    });
  });

  it("are the app's to read, with or without a company, and never to write", async () => {
    const chart = await loadChart(owner, someChart({ sruSets: { NE: { "1930": 5102 } } }));
    const read = `SELECT (SELECT pg_catalog.count(*)::integer FROM access.account_charts WHERE id = '${chart}') AS charts,
      (SELECT pg_catalog.count(*)::integer FROM access.account_chart_accounts WHERE chart_id = '${chart}') AS accounts,
      (SELECT pg_catalog.count(*)::integer FROM access.account_chart_srus WHERE chart_id = '${chart}') AS srus`;
    expect((await app.query(read)).rows).toEqual([{ charts: 1, accounts: 1, srus: 1 }]);
    expect((await inTransaction(app, { company: "00000000-0000-4000-8000-000000000001" }, () => app.query(read))).rows).toEqual([{ charts: 1, accounts: 1, srus: 1 }]);
    await expectError(loadChart(app, someChart()), INSUFFICIENT_PRIVILEGE);
    await expectError(insertChartAccounts(app, chart, [{ number: 1931, description: "Bankkontot Linden", active: true }]), INSUFFICIENT_PRIVILEGE);
    await expectError(insertChartSrus(app, chart, "INK2", { "1930": 2102 }), INSUFFICIENT_PRIVILEGE);
    for (const table of TABLES) {
      const key = table === "access.account_charts" ? "id" : "chart_id";
      for (const write of [`UPDATE ${table} SET ${key} = ${key}`, `DELETE FROM ${table}`, `TRUNCATE ${table} CASCADE`]) {
        await expectError(app.query(write), INSUFFICIENT_PRIVILEGE);
      }
    }
  });
});
