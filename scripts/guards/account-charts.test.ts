// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gitText, nulList } from "../names/git.ts";
import { MADE_UP_CHART, MOST_NUMBERS, NUMBER_LISTS, chartFileProblem } from "./account-charts.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

const tracked = nulList(gitText(ROOT, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]));

/** A folder where a chart might be put, and one where nobody looks for it. */
const FOLDERS = ["reference-data/", "reference-data/account-charts/", "apps/server/test/fixtures/", ""];

/** The bytes of a made-up file. */
const bytes = (text: string) => Buffer.from(text, "utf8");

/** The bytes of a tracked file. A file that the working tree has lost, or a folder of another repository, has none. */
const bytesOf = (path: string) => (statSync(`${ROOT}/${path}`, { throwIfNoEntry: false })?.isFile() === true ? readFileSync(`${ROOT}/${path}`) : Buffer.alloc(0));

/** `count` account numbers from 1010 on, seven apart, so that they are no chart's. */
const numbers = (count: number) => Array.from({ length: count }, (_value, index) => 1010 + 7 * index);

/** A chart of `count` accounts in one form: each account on a line of its own. */
const chart = (count: number, line: (number: number) => string) => numbers(count).map(line).join("\n");

/** A template file with one account. */
const template = { format: "nortfox-account-chart/1", name: "En annan kontoplan", accounts: [{ number: 1930, description: "Bankkontot Eken", active: true }] };

describe("the repository", () => {
  it("holds no account chart but the made-up one: each install loads its own (reference-data/bas-chart.md)", () => {
    expect(tracked.length).toBeGreaterThan(100);
    const problems = tracked.flatMap((path) => {
      const problem = chartFileProblem(path, bytesOf(path));
      return problem === undefined ? [] : [`${path}: ${problem}`];
    });
    expect(problems).toEqual([]);
  });

  it("holds each file that may have many numbers, and it still has them", () => {
    for (const [path, why] of NUMBER_LISTS) {
      expect(why).toMatch(/^[A-Z].*\.$/);
      expect(tracked).toContain(path);
      expect(chartFileProblem(`${path}.copy`, bytesOf(path)), path).toMatch(/different numbers/);
    }
    expect([...NUMBER_LISTS.keys()]).toEqual(["scripts/names/entities.txt"]);
  });
});

describe("the made-up chart", () => {
  interface MadeUp {
    readonly format: string;
    readonly name: string;
    readonly accounts: readonly { readonly number: number; readonly description: string; readonly active: boolean; readonly sru?: number; readonly vatCode?: string; readonly notForK2?: boolean }[];
    readonly sruSets: Readonly<Record<string, Readonly<Record<string, number>>>>;
  }
  const madeUp = JSON.parse(readFileSync(`${ROOT}/${MADE_UP_CHART}`, "utf8")) as MadeUp;

  it("has every part of the template format and no other key", () => {
    expect(Object.keys(madeUp)).toEqual(["format", "name", "versionLabel", "publisher", "sourceAddress", "fetchedOn", "terms", "numbering", "accounts", "sruSets"]);
    expect(madeUp).toMatchObject({
      format: "nortfox-account-chart/1",
      name: "Påhittad kontoplan 2026",
      sourceAddress: expect.stringMatching(/^https:\/\/example\.com\//) as unknown,
      fetchedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) as unknown,
      numbering: "bas",
    });
    for (const account of madeUp.accounts) {
      expect(["number", "description", "active", "sru", "vatCode", "notForK2"]).toEqual(expect.arrayContaining(Object.keys(account)));
      expect(account).toMatchObject({ number: expect.any(Number) as unknown, description: expect.any(String) as unknown, active: expect.any(Boolean) as unknown });
    }
  });

  it("is about sixty accounts in number order, each once, with names of its own, and what the tests need", () => {
    const found = madeUp.accounts.map(({ number }) => number);
    expect(found.length).toBeGreaterThanOrEqual(50);
    expect(found.length).toBeLessThanOrEqual(80);
    expect(found).toEqual([...new Set(found)].sort((one, other) => one - other));
    expect(new Set(madeUp.accounts.map(({ description }) => description)).size).toBe(found.length);
    // The numbers that the issue's done-when lines name.
    expect(found).toEqual(expect.arrayContaining([1650, 1930, 2611, 2614, 2615, 2618, 2641, 2650, 3001, 3740]));
    expect(madeUp.accounts.filter(({ active }) => !active)).toHaveLength(1);
    expect(madeUp.accounts.filter(({ notForK2 }) => notForK2 === true)).toHaveLength(1);
    expect(madeUp.accounts.some(({ vatCode }) => vatCode !== undefined)).toBe(true);
    expect(madeUp.accounts.some(({ sru }) => sru !== undefined)).toBe(true);
    // Names that sort last: å, ä and ö.
    for (const letter of ["Å", "Ä", "Ö"]) {
      expect(madeUp.accounts.some(({ description }) => description.startsWith(letter)), letter).toBe(true);
    }
    expect(Object.keys(madeUp.sruSets)).toEqual(["INK2", "INK3", "INK4", "NE"]);
    for (const codes of Object.values(madeUp.sruSets)) {
      expect(found).toEqual(expect.arrayContaining(Object.keys(codes).map(Number)));
    }
  });
});

describe("the guard of the account charts", () => {
  it.each(FOLDERS)("refuses a template file in %s, whatever its name and wherever the template stands in it", (folder) => {
    const problem = "holds a chart template (the format nortfox-account-chart)";
    for (const name of ["bas-2026.json", "made-up-2.json", "chart.txt", "chart"]) {
      expect(chartFileProblem(`${folder}${name}`, bytes(JSON.stringify(template)))).toBe(problem);
    }
    for (const text of [
      JSON.stringify(template, null, 2),
      `\u{FEFF}\n ${JSON.stringify(template)}\n`,
      JSON.stringify([1, null, { charts: [template] }]),
      JSON.stringify({ ...template, format: "nortfox-account-chart/2" }),
      JSON.stringify(template).replace("nortfox-account", "nortfox\\u002daccount"),
    ]) {
      expect(chartFileProblem(`${folder}chart.json`, bytes(text))).toBe(problem);
    }
  });

  it.each(FOLDERS)("refuses a spreadsheet, a table and a PDF in %s, by its ending, in any letter case and whatever it holds", (folder) => {
    for (const ending of ["xlsx", "XLSX", "xlsm", "xlsb", "xls", "ods", "numbers", "csv", "Csv", "tsv", "pdf", "PDF"]) {
      expect(chartFileProblem(`${folder}kontoplan.${ending}`, Buffer.alloc(0)), ending).toBe("is a spreadsheet, a table or a PDF, the forms that a publisher's chart comes in");
    }
  });

  it.each([
    ["a list with a name after each number", (number: number) => `${String(number)} Påhittat konto`],
    ["a list with tabs", (number: number) => `${String(number)}\tPåhittat konto`],
    ["a list with a mark after each number", (number: number) => `${String(number)}# Påhittat konto`],
    ["a table in Markdown", (number: number) => `| ${String(number)} | Påhittat konto |`],
    ["a table with semicolons", (number: number) => `"${String(number)}";"Påhittat konto"`],
    ["rows of SQL", (number: number) => `  (${String(number)}, 'Påhittat konto'),`],
    ["objects of code", (number: number) => `  { number: ${String(number)}, description: "Påhittat konto" },`],
    ["a map", (number: number) => `  "${String(number)}": "Påhittat konto",`],
    ["the names first", (number: number) => `Påhittat konto ${String(number)}`],
    ["the numbers alone", (number: number) => String(number)],
  ])("refuses a chart that is pasted as text: %s", (_name, line) => {
    const problem = `holds more than ${String(MOST_NUMBERS)} different numbers from 1000 to 8999, as an account chart does`;
    for (const folder of FOLDERS) {
      expect(chartFileProblem(`${folder}notes.md`, bytes(chart(MOST_NUMBERS + 1, line)))).toBe(problem);
      expect(chartFileProblem(`${folder}notes.md`, bytes(chart(MOST_NUMBERS, line)))).toBeUndefined();
    }
    // On one line, and in the place of the made-up chart.
    expect(chartFileProblem("a.ts", bytes(chart(MOST_NUMBERS + 1, line).replaceAll("\n", " ")))).toBe(problem);
    expect(chartFileProblem(MADE_UP_CHART, bytes(chart(MOST_NUMBERS + 1, line)))).toBe(problem);
  });

  it.each([
    ["line breaks", (count: number) => chart(count, (number) => `${String(number)};Påhittat konto`)],
    ["line breaks of two characters", (count: number) => chart(count, (number) => `${String(number)};Påhittat konto`).replaceAll("\n", "\r\n")],
    ["a tab before each number", (count: number) => chart(count, (number) => `\t${String(number)}\tPåhittat konto`)],
  ])("refuses a chart that stands in one string, as in code, JSON or a snapshot, with %s written as escapes", (_name, text) => {
    for (const path of ["a.test.ts", "a.json", "a.snap"]) {
      expect(chartFileProblem(path, bytes(JSON.stringify(text(MOST_NUMBERS + 1))))).toMatch(/different numbers/);
      expect(chartFileProblem(path, bytes(JSON.stringify(text(MOST_NUMBERS))))).toBeUndefined();
    }
  });

  it("refuses the made-up chart's own file once it holds a whole chart", () => {
    const whole = { ...template, accounts: numbers(MOST_NUMBERS + 1).map((number) => ({ number, description: "Påhittat konto", active: true })) };
    expect(chartFileProblem(MADE_UP_CHART, bytes(JSON.stringify(whole)))).toMatch(/different numbers/);
    expect(chartFileProblem(MADE_UP_CHART, bytes(JSON.stringify(template)))).toBeUndefined();
  });

  it("takes the other files: the two lists of the VAT codes, a text about the format, a number many times, and numbers that are no account's", () => {
    for (const path of ["reference-data/README.md", "reference-data/vat-codes/2026.json", "reference-data/vat-code-map/2026.json", MADE_UP_CHART]) {
      expect(tracked, path).toContain(path);
      expect(chartFileProblem(path, bytesOf(path)), path).toBeUndefined();
    }
    for (const text of [
      "",
      "{",
      "[1, 2]",
      "null",
      '"nortfox-account-chart/1"',
      '{ "format": "nortfox-vat-codes/1" }',
      '{ "format": 1, "name": null }',
      'The first line is { "format": "nortfox-account-chart/1" }.',
      chart(MOST_NUMBERS + 1, () => "2026 was a year"),
      // Below 1000 and above 8999, in a longer number, in a word and after a decimal point.
      Array.from({ length: 900 }, (_value, index) => String(100 + index)).join("\n"),
      Array.from({ length: 900 }, (_value, index) => String(9000 + index)).join("\n"),
      chart(MOST_NUMBERS + 1, (number) => `20${String(number)}`),
      chart(MOST_NUMBERS + 1, (number) => `id${String(number)}`),
      chart(MOST_NUMBERS + 1, (number) => `${String(number)}ms`),
      chart(MOST_NUMBERS + 1, (number) => `0.${String(number)}`),
    ]) {
      expect(chartFileProblem("docs/notes.md", bytes(text)), text.slice(0, 40)).toBeUndefined();
    }
  });
});
