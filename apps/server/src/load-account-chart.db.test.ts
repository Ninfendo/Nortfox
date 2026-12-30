// SPDX-License-Identifier: AGPL-3.0-only

// The command that loads a chart template (load-account-chart.ts), on
// PostgreSQL as nortfox_owner, the role that the migrate step connects as.
// It shows what it would store, and stores it only with --store. A template
// that is stored can never be changed, so a second run with its name either
// gives the same result or is refused with what differs. What it prints
// names rows and accounts by their numbers and never an account by its name.
// The spreadsheets are made here, and their names and numbers are made up.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool, type Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { madeUpChart, someChart, type ChartFile } from "../test/account-charts.ts";
import { adminUrl, urlOf } from "../test/cluster.ts";
import { backendPid, freshDatabase, untilWaitingForLock, type TestDatabase } from "../test/database.ts";
import { spreadsheetOf, type Row } from "../test/spreadsheet.ts";
import { readArguments } from "./account-chart-arguments.ts";
import { ChartFileRefusal } from "./chart-file.ts";
import { connectionConfig } from "./db/connect.ts";
import { databaseOver, type Database } from "./db/database.ts";
import { failureReport, loadAccountChart, loadReport, type LoadOutcome } from "./load-account-chart.ts";

const MADE_UP = fileURLToPath(new URL("../../../reference-data/account-charts/made-up.json", import.meta.url));

/** A spreadsheet as the publisher lays it out: three rows of head, two groups, and each thing that the command tells of. */
const ROWS: readonly Row[] = [
  { row: 1, cells: { A: "Påhittad kontoplan" } },
  { row: 2, cells: { A: "Version 7.1" } },
  { row: 4, cells: { A: "Huvudkonto", C: "Underkonto" } },
  { row: 5, cells: { A: 11, B: "Hyllor" } },
  { row: 6, cells: { A: "1110 #", B: "Verktyg", C: "1111", D: "Verktyg i \r\nboden" } },
  { row: 7, cells: { A: "1120", B: "Stegar", C: "1120", D: "Stegar" } },
  { row: 9, cells: { A: "33", B: "Skyltar" } },
  { row: 10, cells: { A: "3330", B: "Neonskyltar", C: "3331", D: "Skylt vid ån" } },
  { row: 11, cells: { C: "3331", D: "Skylt vid bron" } },
  { row: 12, cells: { C: 3332, D: "Skylt\r\n vid kvarnen" } },
];

/** Every name of an account and a group in ROWS, which no line of a report may hold. */
const NAMES = ["Hyllor", "Verktyg", "boden", "Stegar", "Skylt", "Neonskyltar", "kvarnen"];

const SOURCE = {
  "--version-label": "7.1",
  "--publisher": "Påhittade kontoplaner",
  "--source-address": "https://example.com/plan.xlsx",
  "--fetched-on": "2026-01-02",
  "--terms": "Får användas av den som vill.",
  "--numbering": "bas",
};

/** The provenance as arguments, with what the test gives in place of a part, and without a part that it gives as undefined. */
function provenance(name: string, changed: Readonly<Record<string, string | undefined>> = {}): string[] {
  const parts: Readonly<Record<string, string | undefined>> = { "--name": name, ...SOURCE, ...changed };
  return Object.entries(parts).flatMap(([argument, value]) => (value === undefined ? [] : [argument, value]));
}

const sha256 = (file: Buffer | string): string => createHash("sha256").update(file).digest("hex");

/** The problems of a refusal, or the failure itself when it is none. */
async function problemsOf(run: () => Promise<unknown>): Promise<readonly string[]> {
  try {
    await run();
  } catch (error) {
    if (error instanceof ChartFileRefusal) {
      return error.problems;
    }
    throw error;
  }
  return [];
}

describe("the command that loads a chart template", () => {
  let db: TestDatabase;
  let owner: Client;
  let pool: Pool;
  let database: Database;
  const errors: Error[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    owner = await db.connect("owner");
    pool = new Pool({ ...connectionConfig(urlOf("nortfox_owner", db.name)), max: 3 });
    database = databaseOver(pool, (error) => errors.push(error));
  });

  afterAll(async () => {
    await pool.end();
    await db.close();
    expect(errors).toEqual([]);
  });

  /** Runs the command with these arguments, and with these files on the disk. */
  async function run(args: readonly string[], files: Readonly<Record<string, Buffer | string>>, on: Database = database): Promise<LoadOutcome> {
    return loadAccountChart(
      on,
      readArguments(args, (path) => Buffer.from(files[path] ?? `no file ${path}`)),
    );
  }

  /** Runs the command with a template. */
  async function runTemplate(chart: ChartFile, ...args: readonly string[]): Promise<LoadOutcome> {
    return run(["chart.json", ...args], { "chart.json": JSON.stringify(chart) });
  }

  /** Runs the command with a spreadsheet of these rows. */
  async function runSheet(args: readonly string[], rows: readonly Row[] = ROWS, files: Readonly<Record<string, string>> = {}): Promise<LoadOutcome> {
    return run(["plan.xlsx", ...args], { "plan.xlsx": spreadsheetOf(rows), ...files });
  }

  /** Everything the tables hold of the templates, as text: what a run may change. */
  async function everything(): Promise<string> {
    const found = await owner.query<{ all: string }>(
      `SELECT pg_catalog.jsonb_build_array(
         (SELECT pg_catalog.jsonb_agg(c ORDER BY c.id) FROM access.account_charts AS c),
         (SELECT pg_catalog.jsonb_agg(a ORDER BY a.chart_id, a.number) FROM access.account_chart_accounts AS a),
         (SELECT pg_catalog.jsonb_agg(s ORDER BY s.chart_id, s.form, s.number) FROM access.account_chart_srus AS s)
       )::text AS "all"`,
    );
    return found.rows[0]?.all ?? "";
  }

  interface Stored {
    readonly source: Record<string, unknown>;
    readonly accounts: readonly unknown[];
    readonly srus: Record<string, Record<string, number>>;
  }

  /** The template of this name as the tables hold it. */
  async function stored(name: string): Promise<Stored | undefined> {
    const charts = await owner.query<{ id: string }>(
      `SELECT id, version_label AS "versionLabel", publisher, source_address AS "sourceAddress", fetched_on::text AS "fetchedOn", terms, numbering,
         pg_catalog.encode(source_sha256, 'hex') AS sha256, load_choices AS "loadChoices"
       FROM access.account_charts WHERE name = $1`,
      [name],
    );
    const [chart] = charts.rows;
    if (chart === undefined) {
      return undefined;
    }
    const { id, ...source } = chart;
    const accounts = await owner.query(
      'SELECT number, description, active, sru, vat_code AS "vatCode", not_for_k2 AS "notForK2" FROM access.account_chart_accounts WHERE chart_id = $1 ORDER BY number',
      [id],
    );
    const srus = await owner.query<{ form: string; codes: Record<string, number> }>(
      "SELECT form, pg_catalog.jsonb_object_agg(number, sru) AS codes FROM access.account_chart_srus WHERE chart_id = $1 GROUP BY form ORDER BY form",
      [id],
    );
    return { source, accounts: accounts.rows, srus: Object.fromEntries(srus.rows.map(({ form, codes }) => [form, codes])) };
  }

  const NOT_STORED = "Nothing is stored yet. A stored template can never be changed or removed, so look through what stands above first. Then run the command again with --store.";

  it("loads the made-up template of reference-data/ whole, and a second run changes nothing", async () => {
    const file = await readFile(MADE_UP);
    const { name, accounts, sruSets, format, ...source } = madeUpChart();
    expect(format).toBe("nortfox-account-chart/1");
    const outcome = await run(["made-up.json", "--store"], { "made-up.json": file });
    expect(outcome.result).toBe("stored");
    expect(loadReport(outcome)).toEqual([
      "A chart template, read from a file in the template format:",
      `  Name: "${name}"`,
      '  Version label: "1.0"',
      '  Publisher: "Påhittade kontoplaner"',
      '  Source address: "https://example.com/pahittad-kontoplan-2026.json"',
      '  Fetched on: "2026-01-02"',
      `  Terms: "${source.terms}"`,
      '  Numbering: "bas"',
      `  SHA-256 of the file: "${sha256(file)}"`,
      '  Choices of the load: ""',
      "60 accounts: 59 start active and 1 starts inactive.",
      "1 account is marked as not for a company under K2.",
      "2 accounts have a VAT code of their own, and 1 has an SRU code of its own.",
      "SRU codes by the form of the income tax return: INK2 for 10 accounts, INK3 for 10, INK4 for 9 and NE for 9.",
      "The template is stored.",
    ]);
    expect(await stored(name)).toEqual({
      source: { ...source, sha256: sha256(file), loadChoices: "" },
      accounts: accounts.map((account) => ({ sru: null, vatCode: null, notForK2: false, ...account })),
      srus: sruSets,
    });

    const before = await everything();
    for (const args of [["made-up.json"], ["made-up.json", "--store"]]) {
      const again = await run(args, { "made-up.json": file });
      expect(again.result).toBe("same");
      expect(loadReport(again).at(-1)).toBe("This template is loaded already, with the same result. Nothing is stored now.");
      expect(loadReport(again).slice(0, -1)).toEqual(loadReport(outcome).slice(0, -1));
    }
    expect(await everything()).toBe(before);
  });

  it("stores nothing without --store, and first gives the number of every row that it changed or left out, and no account's name", async () => {
    const before = await everything();
    const args = [...provenance("Påhittad plan, visad"), "--use-row", "3331=11"];
    const outcome = await runSheet(args);
    const report = loadReport(outcome);
    expect(outcome.result).toBe("shown");
    expect(report).toEqual([
      "A chart template, read from the publisher's spreadsheet:",
      '  Name: "Påhittad plan, visad"',
      '  Version label: "7.1"',
      '  Publisher: "Påhittade kontoplaner"',
      '  Source address: "https://example.com/plan.xlsx"',
      '  Fetched on: "2026-01-02"',
      '  Terms: "Får användas av den som vill."',
      '  Numbering: "bas"',
      `  SHA-256 of the file: "${sha256(spreadsheetOf(ROWS))}"`,
      '  Choices of the load: "--use-row 3331=11"',
      "6 accounts: 6 start active and 0 start inactive.",
      "1 account is marked as not for a company under K2.",
      "3 rows above the first account group are left out: 1, 2 and 4.",
      "2 rows of account groups are left out: 5 and 9.",
      "2 names have one space in place of a line break: account 1111 (row 6) and account 3332 (row 12).",
      "1 account stands more than once with one name, and is one account: 1120 (row 7).",
      "--use-row chose row 11 for account 3331. What row 10 says of it is left out.",
      NOT_STORED,
    ]);
    for (const name of NAMES) {
      expect(report.join("\n")).not.toContain(name);
    }
    expect(await everything()).toBe(before);
  });

  it("leaves out of the report what a spreadsheet does not have, and words the rest by its count", async () => {
    const group: Row = { row: 1, cells: { A: 11, B: "Hyllor" } };
    const told = async (rows: readonly Row[], ...args: readonly string[]): Promise<string[]> => loadReport(await runSheet([...provenance("Påhittad plan, kort"), ...args], rows)).slice(10, -1);
    expect(await told([group, { row: 2, cells: { A: "1110", B: "Verktyg" } }])).toEqual([
      "1 account: 1 starts active and 0 start inactive.",
      "0 accounts are marked as not for a company under K2.",
      "1 row of an account group is left out: 1.",
    ]);
    const rows: readonly Row[] = [
      { row: 1, cells: { A: "Påhittad kontoplan" } },
      { row: 2, cells: { A: 11, B: "Hyllor" } },
      { row: 3, cells: { A: "1110", B: "Verktyg", C: "1111", D: "Verktyg i\nboden" } },
      { row: 4, cells: { A: "1110", B: "Verktyg", C: "1120#", D: "Stegar" } },
      { row: 5, cells: { A: "1120", B: "Stegar", C: "3331", D: "Skylt vid ån" } },
      { row: 6, cells: { C: "3331", D: "Skylt vid bron" } },
      { row: 7, cells: { C: "3331", D: "Skylt vid kvarnen" } },
      { row: 8, cells: { A: "3330 #", B: "Neonskyltar" } },
    ];
    expect(await told(rows, "--use-row", "3331=6")).toEqual([
      "5 accounts: 5 start active and 0 start inactive.",
      "2 accounts are marked as not for a company under K2.",
      "1 row above the first account group is left out: 1.",
      "1 row of an account group is left out: 2.",
      "1 name has one space in place of a line break: account 1111 (row 3).",
      "2 accounts stand more than once with one name, and each is one account: 1110 (rows 3 and 4) and 1120 (rows 4 and 5).",
      "1 account has the # for K2 in one place and not in another, and is marked: 1120 (with it in C4, without it in A5).",
      "--use-row chose row 6 for account 3331. What the rows 5 and 7 say of it is left out.",
    ]);
    expect(await told([...rows.slice(0, 4), { row: 5, cells: { A: "1120", B: "Stegar", C: "1120", D: "Stegar" } }, { row: 6, cells: { A: "1110#", B: "Verktyg" } }])).toContain(
      "2 accounts have the # for K2 in one place and not in another, and are marked: 1110 (with it in A6, without it in A3 and A4) and 1120 (with it in C4, without it in A5 and C5).",
    );
  });

  it("says when a row that --use-row leaves out has the # for K2 and the chosen one does not, or the other way round", async () => {
    const chosen = async (...digits: readonly string[]): Promise<string | undefined> => {
      const rows: readonly Row[] = [{ row: 1, cells: { A: 11, B: "Hyllor" } }, ...digits.map((number, index) => ({ row: 2 + index, cells: { A: number, B: `Skylt ${String(index)}` } }))];
      return loadReport(await runSheet([...provenance("Påhittad plan, vald rad"), "--use-row", "3331=2"], rows)).at(-2);
    };
    const left = "--use-row chose row 2 for account 3331. What the rows 3 and 4 say of it is left out.";
    expect(await chosen("3331", "3331", "3331")).toBe(left);
    expect(await chosen("3331", "3331", "3331#")).toBe(`${left} Cell A4, which is left out, has the # for K2, and the account is not marked.`);
    expect(await chosen("3331", "3331#", "3331#")).toBe(`${left} Cells A3 and A4, which are left out, have the # for K2, and the account is not marked.`);
    expect(await chosen("3331#", "3331", "3331#")).toBe(`${left} Cell A3, which is left out, does not have the # for K2, and the account is marked.`);
    expect(await chosen("3331#", "3331", "3331")).toBe(`${left} Cells A3 and A4, which are left out, do not have the # for K2, and the account is marked.`);
  });

  it("tells of each account above the first group, which a group's row that is written wrong would leave out", async () => {
    const wrong: Row = { row: 2, cells: { A: "1O", B: "Hyllor" } };
    const [first, second]: [Row, Row] = [
      { row: 3, cells: { A: "1010", B: "Verktyg" } },
      { row: 4, cells: { A: "1020", B: "Stegar" } },
    ];
    const rest: readonly Row[] = [
      { row: 5, cells: { A: 11, B: "Skyltar" } },
      { row: 6, cells: { A: "1110", B: "Neonskyltar" } },
      { row: 7, cells: { A: 12, B: "Vagnar" } },
    ];
    const told = async (rows: readonly Row[]): Promise<string[]> => loadReport(await runSheet(provenance("Påhittad plan, med fel grupp"), rows)).slice(12, -1);
    expect(await told([wrong, first, second, ...rest])).toEqual([
      "3 rows above the first account group are left out: 2, 3 and 4.",
      "2 of these rows hold an account number and a name, and are left out all the same: 3 and 4. Check that row 5 is the first account group of the file.",
      "2 rows of account groups are left out: 5 and 7.",
    ]);
    expect(await told([wrong, first, ...rest])).toEqual([
      "2 rows above the first account group are left out: 2 and 3.",
      "1 of these rows holds an account number and a name, and is left out all the same: 3. Check that row 5 is the first account group of the file.",
      "2 rows of account groups are left out: 5 and 7.",
    ]);
  });

  it("stores a spreadsheet as it was shown, with the choices of the load", async () => {
    const name = "Påhittad plan, lagrad";
    const args = [...provenance(name, { "--terms": "Rad ett.\nStored: rad två.", "--numbering": "other" }), "--use-row", "3331=10"];
    const shown = loadReport(await runSheet(args));
    expect(shown).toContain('  Terms: "Rad ett.\\nStored: rad två."');
    const outcome = await runSheet([...args, "--store"]);
    expect(outcome.result).toBe("stored");
    expect(loadReport(outcome)).toEqual([...shown.slice(0, -1), "The template is stored."]);
    const account = (number: number, description: string, notForK2 = false): unknown => ({ number, description, active: true, sru: null, vatCode: null, notForK2 });
    expect(await stored(name)).toEqual({
      source: {
        versionLabel: "7.1",
        publisher: "Påhittade kontoplaner",
        sourceAddress: "https://example.com/plan.xlsx",
        fetchedOn: "2026-01-02",
        terms: "Rad ett.\nStored: rad två.",
        numbering: "other",
        sha256: sha256(spreadsheetOf(ROWS)),
        loadChoices: "--use-row 3331=10",
      },
      accounts: [account(1110, "Verktyg", true), account(1111, "Verktyg i boden"), account(1120, "Stegar"), account(3330, "Neonskyltar"), account(3331, "Skylt vid ån"), account(3332, "Skylt vid kvarnen")],
      srus: {},
    });
  });

  it("keeps the chosen rows in the order of the accounts, so the order of the arguments is no other choice", async () => {
    const name = "Påhittad plan, två val";
    const rows = [...ROWS, { row: 13, cells: { A: "1120", B: "Trappor" } }];
    expect((await runSheet([...provenance(name), "--use-row", "3331=11", "--use-row", "1120=13", "--store"], rows)).result).toBe("stored");
    expect((await stored(name))?.source["loadChoices"]).toBe("--use-row 1120=13 --use-row 3331=11");
    expect((await runSheet([...provenance(name), "--use-row", "1120=13", "--use-row", "3331=11", "--store"], rows)).result).toBe("same");
  });

  it("starts the accounts of --active-numbers active and the rest inactive, and keeps which file it was", async () => {
    const name = "Påhittad plan, med aktiva konton";
    const numbers = "1110\n3331\n";
    const args = [...provenance(name), "--active-numbers", "active.txt", "--use-row", "3331=11", "--store"];
    const outcome = await runSheet(args, ROWS, { "active.txt": numbers });
    const choices = `--use-row 3331=11 --active-numbers sha256:${sha256(numbers)}`;
    expect(loadReport(outcome)).toContain("6 accounts: 2 start active and 4 start inactive, as the file of --active-numbers says.");
    expect(loadReport(outcome)).toContain(`  Choices of the load: "${choices}"`);
    const { accounts, source } = (await stored(name)) ?? {};
    expect((accounts as readonly { number: number; active: boolean }[]).map(({ number, active }) => [number, active])).toEqual([
      [1110, true],
      [1111, false],
      [1120, false],
      [3330, false],
      [3331, true],
      [3332, false],
    ]);
    expect(source?.["loadChoices"]).toBe(choices);

    // Another file, with the same numbers in another order, is another choice. So is none.
    const another = await runSheet(args, ROWS, { "active.txt": "3331\n1110\n" });
    expect(another.result).toBe("different");
    expect(another.differences).toEqual([`Choices of the load: "${choices}" is loaded, and this run gives "--use-row 3331=11 --active-numbers sha256:${sha256("3331\n1110\n")}".`]);
    expect((await runSheet([...provenance(name), "--use-row", "3331=11"])).differences).toEqual([
      `Choices of the load: "${choices}" is loaded, and this run gives "--use-row 3331=11".`,
      "Accounts that start active in one of the two and inactive in the other: 1111, 1120, 3330 and 3332.",
    ]);
  });

  it("takes --active-numbers for a template too, in place of what its accounts say", async () => {
    const chart = someChart({
      accounts: [
        { number: 1930, description: "Bankkontot Eken", active: true },
        { number: 2222, description: "Buffert för dåliga år", active: false },
      ],
    });
    const outcome = await run(["chart.json", "--active-numbers", "active.txt", "--store"], { "chart.json": JSON.stringify(chart), "active.txt": "2222" });
    expect(loadReport(outcome)).toContain("2 accounts: 1 starts active and 1 starts inactive, as the file of --active-numbers says.");
    expect((await stored(chart.name))?.accounts).toMatchObject([
      { number: 1930, active: false },
      { number: 2222, active: true },
    ]);
  });

  it("refuses a file of --active-numbers that names an account that the chart does not have", async () => {
    const args = [...provenance("Påhittad plan, med fel konton"), "--active-numbers", "active.txt", "--use-row", "3331=11", "--store"];
    expect(await problemsOf(() => runSheet(args, ROWS, { "active.txt": "9999\n1110\n1112\n" }))).toEqual([
      "The file of --active-numbers names 2 accounts that the chart does not have: 1112 and 9999.",
    ]);
    expect(await problemsOf(() => runSheet(args, ROWS, { "active.txt": "1112" }))).toEqual(["The file of --active-numbers names 1 account that the chart does not have: 1112."]);
    expect(await stored("Påhittad plan, med fel konton")).toBeUndefined();
  });

  it("refuses a spreadsheet without its provenance, by the name of each argument that is missing", async () => {
    expect(await problemsOf(() => runSheet(["--store"]))).toEqual([
      ...["--name", "--version-label", "--publisher", "--source-address", "--fetched-on", "--terms"].map((argument) => `${argument} is missing.`),
      '--numbering must be one of: "bas", "other".',
    ]);
    expect(await problemsOf(() => runSheet(provenance("Påhittad plan", { "--publisher": undefined })))).toEqual(["--publisher is missing."]);
  });

  it("refuses a part of the provenance that it may not hold, by its argument and without a word of it", async () => {
    const cases: readonly (readonly [string, string, string])[] = [
      ["--name", "Påhittad\nStored", "--name holds a line break or another control character, which a name never holds."],
      ["--name", "", "--name must be at least 1 character long."],
      ["--name", "å".repeat(101), "--name must be at most 100 characters long."],
      ["--version-label", "7.1\u001B[2J", "--version-label holds a line break or another control character, which a name never holds."],
      ["--publisher", " Påhittade", "--publisher starts or ends with a space."],
      ["--source-address", "https://example.com/\u0000", "--source-address holds the character U+0000, which no text may hold."],
      ["--terms", "Rad ett\u001B[2J", "--terms holds a control character other than a line break."],
      ["--terms", "Rad \uD800", "--terms holds a lone surrogate, which is not a character."],
      ["--fetched-on", "2026-02-30", "--fetched-on is not a day written as YYYY-MM-DD."],
      ["--numbering", "BAS", '--numbering must be one of: "bas", "other".'],
    ];
    for (const [argument, value, problem] of cases) {
      expect(await problemsOf(() => runSheet([...provenance("Påhittad plan", { [argument]: value }), "--store"])), problem).toEqual([problem]);
    }
  });

  it("refuses an argument that a template answers itself, and does not leave it unread", async () => {
    const chart = someChart();
    expect(await problemsOf(() => runTemplate(chart, "--name", "En annan", "--store"))).toEqual([
      "--name is for a spreadsheet. A file in the template format says where it comes from, and has each account once, so leave it out.",
    ]);
    expect(await problemsOf(() => runTemplate(chart, "--use-row", "1930=1", "--terms", "Inga", "--publisher", "Ingen"))).toEqual([
      "--publisher, --terms and --use-row are for a spreadsheet. A file in the template format says where it comes from, and has each account once, so leave them out.",
    ]);
    expect(await stored(chart.name)).toBeUndefined();
  });

  it("says of a file that is neither a spreadsheet nor a template what it is not, and not that its arguments are wrong", async () => {
    const neither = "The file is neither a spreadsheet (.xlsx) nor a chart template: it is not JSON in UTF-8.";
    for (const [file, words] of [
      ["<!DOCTYPE html><title>Logga in</title>", neither],
      ["%PDF-1.7\n", neither],
      ["", neither],
      ["1110;Verktyg\n", neither],
      ["PK", neither],
      ["[]", 'The file is not a chart template: its format is not "nortfox-account-chart/1".'],
      [" ".repeat(5_000_001), "The file is larger than 5 MB."],
    ] as const) {
      for (const args of [provenance("Påhittad plan, annan fil"), [...provenance("Påhittad plan, annan fil"), "--use-row", "3331=11", "--store"], []]) {
        expect(await problemsOf(() => run(["plan.xlsx", ...args], { "plan.xlsx": file })), file.slice(0, 40)).toEqual([words]);
      }
    }
  });

  it("refuses a file that a reader refuses, and a --use-row that is no choice", async () => {
    const args = [...provenance("Påhittad plan, vägrad"), "--store"];
    expect(await problemsOf(() => runSheet(args))).toEqual(["Account 3331 has different names in the rows 10 and 11. Say which row counts: --use-row 3331=10 or --use-row 3331=11."]);
    expect(await problemsOf(() => runSheet([...args, "--use-row", "3331=12", "--use-row", "1110=6"]))).toEqual([
      "--use-row 1110=6: account 1110 has one name in the file, so there is nothing to choose.",
      "--use-row 3331=12: row 12 does not hold account 3331, which stands in the rows 10 and 11.",
    ]);
    expect(await problemsOf(() => runTemplate(someChart({ accounts: [{ number: 1930, description: "Bankkontot Eken", active: true, vatCode: "MP9" }] })))).toMatchObject([
      expect.stringContaining("The field /accounts/0/vatCode (account 1930) must be one of: "),
    ]);
    // A spreadsheet with a password is no ZIP file, and is not taken for a template.
    const locked = { "locked.xlsx": Buffer.from("d0cf11e0a1b11ae1", "hex") };
    expect(await problemsOf(() => run(["locked.xlsx", ...args], locked))).toEqual(["The file is a spreadsheet with a password, or in the old .xls form. Save it as .xlsx, without a password."]);
    expect(await stored("Påhittad plan, vägrad")).toBeUndefined();
  });

  describe("when a template of the name is loaded already", () => {
    const base = someChart({
      name: "Påhittad kontoplan, en gång",
      accounts: [
        { number: 1930, description: "Bankkontot Eken", active: true, sru: 9193, vatCode: "R1" },
        { number: 2222, description: "Buffert för dåliga år", active: true, notForK2: true },
        { number: 3333, description: "Neonskyltar", active: true },
      ],
      sruSets: { INK2: { "1930": 2102, "2222": 2103 }, NE: { "1930": 5102 } },
    });
    const HASH = `SHA-256 of the file: "${sha256(JSON.stringify(base))}" is loaded, and this run gives "`;

    beforeAll(async () => {
      expect((await runTemplate(base, "--store")).result).toBe("stored");
    });

    /** What the command says of another template with the name: it differs, and nothing is written. */
    async function differencesOf(changed: Partial<ChartFile>): Promise<readonly string[]> {
      const before = await everything();
      const chart = { ...base, ...changed };
      const [first, second] = [await runTemplate(chart), await runTemplate(chart, "--store")];
      expect([first.result, second.result]).toEqual(["different", "different"]);
      expect(second.differences).toEqual(first.differences);
      expect(await everything()).toBe(before);
      const report = loadReport(first);
      expect(report.slice(-first.differences.length - 1)).toEqual([
        `A template named "${base.name}" is loaded already, and this run gives another result. Nothing is stored. A loaded template is never changed, so a new version is loaded under a name of its own. What differs:`,
        ...first.differences.map((difference) => `  ${difference}`),
      ]);
      for (const name of ["Eken", "Buffert", "Neonskyltar", "Gatan"]) {
        expect(report.join("\n")).not.toContain(name);
      }
      // Another content is another file, so its hash is among them.
      const others = first.differences.filter((difference) => !difference.startsWith(HASH));
      expect(others).toHaveLength(first.differences.length - 1);
      return others;
    }

    it("refuses another file, also one that gives the same accounts", async () => {
      const before = await everything();
      const outcome = await run(["chart.json", "--store"], { "chart.json": JSON.stringify(base, undefined, 2) });
      expect(outcome).toMatchObject({ result: "different", differences: [`${HASH}${sha256(JSON.stringify(base, undefined, 2))}".`] });
      expect(await everything()).toBe(before);
    });

    it("refuses another part of the provenance, each by its name", async () => {
      expect(await differencesOf({ versionLabel: "1.1", publisher: "Andra påhittade", sourceAddress: "https://example.com/ny.json" })).toEqual([
        'Version label: "1.0" is loaded, and this run gives "1.1".',
        'Publisher: "Påhittade kontoplaner" is loaded, and this run gives "Andra påhittade".',
        'Source address: "https://example.com/pahittad-kontoplan.json" is loaded, and this run gives "https://example.com/ny.json".',
      ]);
      expect(await differencesOf({ fetchedOn: "2026-01-03", terms: "Rad ett.\nRad två.", numbering: "other" })).toEqual([
        'Fetched on: "2026-01-02" is loaded, and this run gives "2026-01-03".',
        'Terms: "Påhittad för NortFox tester." is loaded, and this run gives "Rad ett.\\nRad två.".',
        'Numbering: "bas" is loaded, and this run gives "other".',
      ]);
    });

    it("refuses another account, by its number", async () => {
      const [bank, buffer, signs] = base.accounts as [ChartFile["accounts"][number], ChartFile["accounts"][number], ChartFile["accounts"][number]];
      expect(await differencesOf({ accounts: [bank, buffer] })).toEqual(["Accounts that only the loaded template has: 3333."]);
      expect(await differencesOf({ accounts: [...base.accounts, { number: 1111, description: "Gatan", active: true }, { number: 1112, description: "Gatan", active: true }] })).toEqual([
        "Accounts that only this run gives: 1111 and 1112.",
      ]);
      expect(
        await differencesOf({
          accounts: [
            { ...bank, vatCode: "R2", sru: 9194 },
            { ...buffer, notForK2: false, active: false },
            { ...signs, description: "Gatan" },
          ],
        }),
      ).toEqual([
        "Accounts with another name: 3333.",
        "Accounts that start active in one of the two and inactive in the other: 2222.",
        "Accounts with another SRU code: 1930.",
        "Accounts with another VAT code: 1930.",
        "Accounts marked as not for K2 in only one of the two: 2222.",
      ]);
      expect(await differencesOf({ sruSets: { INK2: { "1930": 2102, "2222": 2104, "3333": 2105 }, INK4: { "3333": 4102 } } })).toEqual([
        "Accounts with another SRU code for INK2: 2222 and 3333.",
        "Accounts with another SRU code for INK4: 3333.",
        "Accounts with another SRU code for NE: 1930.",
      ]);
    });

    it("finds the name in either Unicode form, and refuses another choice of row, another numbering and other terms for a spreadsheet", async () => {
      const name = "Påhittad plan, två gånger";
      const choice = ["--use-row", "3331=11"];
      expect((await runSheet([...provenance(name), ...choice, "--store"])).result).toBe("stored");
      const before = await everything();
      expect((await runSheet([...provenance(name.normalize("NFD")), ...choice, "--store"])).result).toBe("same");
      const differences = async (args: readonly string[]): Promise<readonly string[]> => {
        const outcome = await runSheet([...args, "--store"]);
        expect(outcome.result).toBe("different");
        return outcome.differences;
      };
      expect(await differences([...provenance(name), "--use-row", "3331=10"])).toEqual([
        'Choices of the load: "--use-row 3331=11" is loaded, and this run gives "--use-row 3331=10".',
        "Accounts with another name: 3331.",
      ]);
      expect(await differences([...provenance(name, { "--numbering": "other", "--terms": "Andra villkor." }), ...choice])).toEqual([
        'Terms: "Får användas av den som vill." is loaded, and this run gives "Andra villkor.".',
        'Numbering: "bas" is loaded, and this run gives "other".',
      ]);
      expect(await everything()).toBe(before);
    });

    it("waits for a run that stores the name at the same time, and then compares with what that one stored", async () => {
      const chart = someChart();
      const other = await db.connect("owner");
      const watcher = await db.admin();
      await other.query("BEGIN");
      const template = await other.query<{ id: string }>(
        `INSERT INTO access.account_charts (name, version_label, publisher, source_address, fetched_on, source_sha256, terms, load_choices, numbering)
         VALUES ($1, '2.0', $2, $3, $4, pg_catalog.decode($5, 'hex'), $6, '', 'bas') RETURNING id`,
        [chart.name, chart.publisher, chart.sourceAddress, chart.fetchedOn, sha256(JSON.stringify(chart)), chart.terms],
      );
      await other.query("INSERT INTO access.account_chart_accounts (chart_id, number, description, active, not_for_k2) VALUES ($1, 1930, 'Bankkontot Eken', true, false)", [
        template.rows[0]?.id,
      ]);
      // One connection alone, so the test knows whose lock to look for.
      const single = new Pool({ ...connectionConfig(urlOf("nortfox_owner", db.name)), max: 1 });
      const client = await single.connect();
      const pid = await backendPid(client);
      client.release();
      const waiting = run(["chart.json", "--store"], { "chart.json": JSON.stringify(chart) }, databaseOver(single, (error) => errors.push(error)));
      await untilWaitingForLock(watcher, pid);
      await other.query("COMMIT");
      expect(await waiting).toMatchObject({ result: "different", differences: ['Version label: "2.0" is loaded, and this run gives "1.0".'] });
      await single.end();
    });
  });

  it("runs as no role but the owner, and reads nothing as another", async () => {
    const chart = someChart();
    const app = new Pool({ ...connectionConfig(urlOf("nortfox_app", db.name)), max: 1 });
    const asApp = run(["chart.json", "--store"], { "chart.json": JSON.stringify(chart) }, databaseOver(app, (error) => errors.push(error)));
    await expect(asApp).rejects.toThrow(
      "The command that loads a chart template runs as nortfox_owner, the role that the migrate step connects as, not as nortfox_app. Give it the migrate step's NORTFOX_DATABASE_URL and NORTFOX_DATABASE_PASSWORD_FILE (deploy/README.md).",
    );
    // The role comes first: a file that would be refused too is not looked at.
    await expect(run(["chart.json"], { "chart.json": "[]" }, databaseOver(app, (error) => errors.push(error)))).rejects.toThrow("runs as nortfox_owner");
    await app.end();

    // The database lets a superuser write everything, so only the command itself stops one.
    const superuser = decodeURIComponent(new URL(adminUrl()).username);
    const admin = new Pool({ ...connectionConfig(urlOf(superuser, db.name)), max: 1 });
    expect((await admin.query("SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname = current_user")).rows).toEqual([{ rolsuper: true }]);
    await expect(run(["chart.json", "--store"], { "chart.json": JSON.stringify(chart) }, databaseOver(admin, (error) => errors.push(error)))).rejects.toThrow(
      `The command that loads a chart template runs as nortfox_owner, the role that the migrate step connects as, not as ${superuser}. `,
    );
    await admin.end();
    expect(await stored(chart.name)).toBeUndefined();
  });

  describe("in a database that refuses it at the end", () => {
    let own: TestDatabase;
    let ownPool: Pool;
    let ownDatabase: Database;
    let ownOwner: Client;

    beforeAll(async () => {
      own = await freshDatabase();
      ownOwner = await own.connect("owner");
      ownPool = new Pool({ ...connectionConfig(urlOf("nortfox_owner", own.name)), max: 1 });
      ownDatabase = databaseOver(ownPool, (error) => errors.push(error));
      await ownOwner.query(`
        CREATE FUNCTION access.test_refuse_commit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'The test refuses the commit.'; END $$;
        CREATE FUNCTION access.test_set_clock_back() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.loaded_at := NEW.loaded_at - interval '1 minute'; RETURN NEW; END $$;`);
    });

    afterAll(async () => {
      await ownPool.end();
      await own.close();
    });

    async function storeThere(chart: ChartFile): Promise<LoadOutcome> {
      return run(["chart.json", "--store"], { "chart.json": JSON.stringify(chart) }, ownDatabase);
    }

    async function countThere(): Promise<number> {
      return (await ownOwner.query<{ count: number }>("SELECT pg_catalog.count(*)::integer AS count FROM access.account_charts")).rows[0]?.count ?? -1;
    }

    it("fails, and does not say that it stored a template, when the commit is refused", async () => {
      await ownOwner.query("CREATE CONSTRAINT TRIGGER test_refuse_commit AFTER INSERT ON access.account_charts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION access.test_refuse_commit()");
      await expect(storeThere(someChart())).rejects.toThrow("The test refuses the commit.");
      await ownOwner.query("DROP TRIGGER test_refuse_commit ON access.account_charts");
      expect(await countThere()).toBe(0);
    });

    it("says what to do when the database's clock was set back while it stored", async () => {
      // The template's own time then stands before the transaction began, and its rule takes no account for it (0027).
      await ownOwner.query("CREATE TRIGGER z_test_set_clock_back BEFORE INSERT ON access.account_charts FOR EACH ROW EXECUTE FUNCTION access.test_set_clock_back()");
      const chart = someChart();
      expect(await problemsOf(() => storeThere(chart))).toEqual(["The database's clock was set back while the template was being stored, so nothing is stored. Run the command again."]);
      expect(await countThere()).toBe(0);
      await ownOwner.query("DROP TRIGGER z_test_set_clock_back ON access.account_charts");
      expect((await storeThere(chart)).result).toBe("stored");
    });
  });

  describe("as a program", () => {
    let folder: string;

    beforeAll(async () => {
      folder = await mkdtemp(join(tmpdir(), "nortfox-load-chart-"));
      await writeFile(join(folder, "password"), "made-up");
    });

    afterAll(async () => {
      await rm(folder, { recursive: true });
    });

    /** Runs the program with these arguments, and gives its exit code and what it printed. */
    async function program(...args: readonly string[]): Promise<{ readonly code: number | string; readonly out: string; readonly err: string }> {
      return new Promise((resolve) => {
        execFile(
          process.execPath,
          ["--conditions=@nortfox/source", fileURLToPath(new URL("load-account-chart-main.ts", import.meta.url)), ...args],
          { env: { ...process.env, NORTFOX_DATABASE_URL: urlOf("nortfox_owner", db.name), NORTFOX_DATABASE_PASSWORD_FILE: join(folder, "password") } },
          (error, out, err) => {
            resolve({ code: error?.code ?? 0, out, err });
          },
        );
      });
    }

    it("ends with 0 when it showed or stored a template, and with 1 when it refused", async () => {
      const chart = someChart();
      const path = join(folder, "chart.json");
      await writeFile(path, JSON.stringify(chart));
      const shown = await program(path);
      expect(shown).toMatchObject({ code: 0, err: "" });
      expect(shown.out).toContain(NOT_STORED);
      expect(await stored(chart.name)).toBeUndefined();
      const done = await program(path, "--store");
      expect(done).toMatchObject({ code: 0, err: "" });
      expect(done.out).toMatch(/\nThe template is stored\.\n$/);
      expect((await stored(chart.name))?.accounts).toHaveLength(1);

      await writeFile(path, JSON.stringify({ ...chart, terms: "Andra villkor." }));
      const different = await program(path, "--store");
      expect(different).toMatchObject({ code: 1, err: "" });
      expect(different.out).toContain('  Terms: "Påhittad för NortFox tester." is loaded, and this run gives "Andra villkor.".\n');
      expect(await program(join(folder, "none.json"), "--stores")).toEqual({
        code: 1,
        out: "",
        err: expect.stringMatching(/^load-account-chart: refused, and nothing is stored\.\n {2}Argument 2 is none of the command's: .*\n {2}The chart's file cannot be read \(ENOENT\)\.\n$/) as string,
      });
    }, 60_000);
  });
});

describe("what the command prints when it fails", () => {
  it("is each problem of a refusal on a line of its own, and the count of those after the hundredth", () => {
    const problems = Array.from({ length: 102 }, (_, index) => `Problem ${String(index + 1)}.`);
    const head = "load-account-chart: refused, and nothing is stored.";
    expect(failureReport(new ChartFileRefusal(problems.slice(0, 100)))).toEqual([head, ...problems.slice(0, 100).map((problem) => `  ${problem}`)]);
    expect(failureReport(new ChartFileRefusal(problems.slice(0, 101)))).toEqual([head, ...problems.slice(0, 100).map((problem) => `  ${problem}`), "  And 1 more problem."]);
    expect(failureReport(new ChartFileRefusal(problems)).at(-1)).toBe("  And 2 more problems.");
  });

  it("is the server's report of any other error, without what a database error holds of the row", () => {
    const error = Object.assign(new Error("new row for relation \"account_chart_accounts\" violates check constraint"), { code: "23514", detail: "Failing row contains (1930, Bankkontot Eken)." });
    const [line, ...others] = failureReport(error);
    expect(others).toEqual([]);
    expect(line).toMatch(/^load-account-chart: Error: new row for relation/);
    expect(line).toContain("23514");
    expect(line).not.toContain("Eken");
  });
});
