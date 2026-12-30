// SPDX-License-Identifier: AGPL-3.0-only

// The publisher's spreadsheet as a chart of accounts, by each rule of issue
// #294, "Chart templates", item 3. The spreadsheets are made here, with
// made-up names and numbers, and go through the reader of their bytes too.

import { describe, expect, it, vi } from "vitest";
import { spreadsheetOf, type Row } from "../test/spreadsheet.ts";
import { readChartRows, type SpreadsheetChart } from "./account-chart-spreadsheet.ts";
import { ChartFileRefusal } from "./chart-file.ts";
import { readSpreadsheet, type SheetRow } from "./spreadsheet.ts";

/** The rows above the first group: a title, a version, notes and the headings. */
const HEAD: readonly Row[] = [
  { row: 1, cells: { A: "Påhittad kontoplan" } },
  { row: 2, cells: { A: "Version 7.1" } },
  { row: 3, cells: { B: "# = inte för den som är liten" } },
  { row: 5, cells: { A: "Huvudkonto", C: "Underkonto" } },
];

/** A group's row. */
const group = (row: number, digits: string | number = 11): Row => ({ row, cells: { A: digits, B: "Hyllor" } });

/** What the spreadsheet with these rows gives, after the head and one group in row 6 unless the test gives its own. */
function chartOf(rows: readonly Row[], useRows: readonly (readonly [number, number])[] = []): SpreadsheetChart {
  return readChartRows(readSpreadsheet(spreadsheetOf(rows)), new Map(useRows));
}

function chartWith(rows: readonly Row[], useRows: readonly (readonly [number, number])[] = []): SpreadsheetChart {
  return chartOf([...HEAD, group(6), ...rows], useRows);
}

/** What has the rows refused. */
function problemsOf(read: () => unknown): readonly string[] {
  try {
    read();
  } catch (error) {
    if (error instanceof ChartFileRefusal) {
      return error.problems;
    }
    throw error;
  }
  return [];
}

/** What has these rows refused, after the head and a group. */
function refused(rows: readonly Row[], useRows: readonly (readonly [number, number])[] = []): readonly string[] {
  return problemsOf(() => chartWith(rows, useRows));
}

/** An account as the spreadsheet gives it: active, with no code and no mark unless the test says so. */
function account(number: number, description: string, notForK2 = false): SpreadsheetChart["accounts"][number] {
  return { number, description, active: true, sru: null, vatCode: null, notForK2 };
}

describe("a row of the publisher's spreadsheet", () => {
  it("holds an account in A and B, one under it in C and D, or both", () => {
    const chart = chartWith([
      { row: 7, cells: { A: "1110", B: "Verktyg", C: "1111", D: "Verktyg i boden" } },
      { row: 8, cells: { C: "1112", D: "Verktyg på taket" } },
      { row: 9, cells: { A: "1120", B: "Stegar" } },
    ]);
    expect(chart.accounts).toEqual([account(1110, "Verktyg"), account(1111, "Verktyg i boden"), account(1112, "Verktyg på taket"), account(1120, "Stegar")]);
    expect(chart).toMatchObject({ head: [1, 2, 3, 5], groups: [6], joined: [], repeated: [], chosen: [] });
  });

  it("gives the accounts in the order of their numbers, whatever order the file has them in", () => {
    const chart = chartWith([
      { row: 7, cells: { A: "2110", B: "Lån", C: "1111", D: "Verktyg i boden" } },
      { row: 8, cells: { A: "1110", B: "Verktyg" } },
    ]);
    expect(chart.accounts.map(({ number }) => number)).toEqual([1110, 1111, 2110]);
  });

  it("has its account as a number or as a text", () => {
    expect(chartWith([{ row: 7, cells: { A: 1110, B: "Verktyg", C: "1111", D: "Verktyg i boden" } }]).accounts).toEqual([account(1110, "Verktyg"), account(1111, "Verktyg i boden")]);
  });

  it("marks an account as not for K2 with a # after its number, which is no part of it", () => {
    const chart = chartWith([
      { row: 7, cells: { A: "1110#", B: "Verktyg", C: "1111 #", D: "Verktyg i boden" } },
      { row: 8, cells: { A: "1120\u00A0# ", B: "Stegar", C: " 1121", D: "Stegar i boden" } },
    ]);
    expect(chart.accounts).toEqual([account(1110, "Verktyg", true), account(1111, "Verktyg i boden", true), account(1120, "Stegar", true), account(1121, "Stegar i boden")]);
  });

  it("is an account group when A holds two digits, a number or a text, and gives no account", () => {
    const chart = chartOf([...HEAD, group(6, 11), { row: 7, cells: { A: "1110", B: "Verktyg" } }, group(8, "12"), { row: 9, cells: { A: 13 } }, { row: 10, cells: { A: "1310", B: "Stegar" } }]);
    expect(chart.groups).toEqual([6, 8, 9]);
    expect(chart.accounts.map(({ number }) => number)).toEqual([1110, 1310]);
  });

  it("is an account group also when its digits have white space around them, so the first group and its accounts are no part of the head", () => {
    for (const digits of ["11 ", " 11", "\u00A011\u00A0", "11\r\n"]) {
      const chart = chartOf([...HEAD, group(6, digits), { row: 7, cells: { A: "1110", B: "Verktyg" } }, group(8, 12), { row: 9, cells: { A: "1210", B: "Stegar" } }]);
      expect(chart, JSON.stringify(digits)).toMatchObject({ head: [1, 2, 3, 5], groups: [6, 8], accounts: [account(1110, "Verktyg"), account(1210, "Stegar")] });
    }
  });

  it("gives no account above the first group, whatever it holds", () => {
    const chart = chartOf([
      { row: 1, cells: { A: "1110", B: "Verktyg" } },
      { row: 2, cells: { A: 1110, B: 7, C: "x", D: "[\u{1F600}]", F: "Utanför" } },
      { row: 3, cells: { A: " " } },
      group(6),
      { row: 7, cells: { A: "1110", B: "Stegar" } },
    ]);
    expect(chart.accounts).toEqual([account(1110, "Stegar")]);
    expect(chart.head).toEqual([1, 2]);
  });

  it("is told of when it holds an account and a name above the first group, since the group above it may be written wrong", () => {
    for (const first of ["1O", "10-", "10."]) {
      const chart = chartOf([
        { row: 2, cells: { A: first, B: "Hyllor" } },
        { row: 3, cells: { A: "1010", B: "Verktyg" } },
        { row: 4, cells: { C: "1020 #", D: "Stegar" } },
        group(5),
        { row: 6, cells: { A: "1110", B: "Hinkar" } },
      ]);
      expect(chart, first).toMatchObject({ head: [2, 3, 4], accountsInHead: [3, 4], groups: [5], accounts: [account(1110, "Hinkar")] });
    }
    // A number with no name beside it, and a name with no number, are no account. A year with a text beside it could be one.
    const head: readonly Row[] = [
      { row: 1, cells: { A: "2026", C: "Påhittad" } },
      { row: 2, cells: { A: 2026, B: 7 } },
      { row: 3, cells: { A: "Version", B: "2026" } },
      { row: 4, cells: { B: "1110", C: "Verktyg" } },
      { row: 5, cells: { A: "Version 1", B: "x", C: 2026, D: "Påhittad" } },
    ];
    expect(chartOf([...head, group(6), { row: 7, cells: { A: "1110", B: "Verktyg" } }])).toMatchObject({ head: [1, 2, 3, 4, 5], accountsInHead: [5] });
    expect(chartWith([{ row: 7, cells: { A: "1110", B: "Verktyg" } }]).accountsInHead).toEqual([]);
  });

  it("is skipped when it has no value, and so is a number that has no row", () => {
    const chart = chartWith([
      { row: 7, cells: {} },
      { row: 9, cells: { A: "", B: " ", C: "\u00A0", D: "\r\n" } },
      { row: 12, cells: { A: "1110", B: "Verktyg", C: " ", D: "" } },
      { row: 40, cells: { A: " ", C: "1111", D: "Verktyg i boden", G: "" } },
    ]);
    expect(chart.accounts).toEqual([account(1110, "Verktyg"), account(1111, "Verktyg i boden")]);
    expect(chart).toMatchObject({ head: [1, 2, 3, 5], groups: [6] });
  });

  it("is refused with its number when it is any other row, and every such row is named at once", () => {
    const wrong: readonly (readonly [Row["cells"], string])[] = [
      [{ A: "Hyllor" }, "Cell A7 is no account: four digits, the first not 0, with or without a # after them."],
      [{ A: 1, B: "Hyllor" }, "Cell A7 is no account: four digits, the first not 0, with or without a # after them."],
      [{ A: "111", B: "Verktyg" }, "Cell A7 is no account: four digits, the first not 0, with or without a # after them."],
      [{ A: "11100", B: "Verktyg" }, "Cell A7 is no account: four digits, the first not 0, with or without a # after them."],
      [{ A: "0111", B: "Verktyg" }, "Cell A7 is no account: four digits, the first not 0, with or without a # after them."],
      [{ A: "1110-1119", B: "Verktyg" }, "Cell A7 is no account: four digits, the first not 0, with or without a # after them."],
      [{ A: "#1110", B: "Verktyg" }, "Cell A7 is no account: four digits, the first not 0, with or without a # after them."],
      [{ A: "1110##", B: "Verktyg" }, "Cell A7 is no account: four digits, the first not 0, with or without a # after them."],
      [{ A: "11 10", B: "Verktyg" }, "Cell A7 is no account: four digits, the first not 0, with or without a # after them."],
      [{ A: "\u0661\u0661\u0661\u0660", B: "Verktyg" }, "Cell A7 is no account: four digits, the first not 0, with or without a # after them."],
      [{ A: 1110.5, B: "Verktyg" }, "Cell A7 is no account: four digits, the first not 0, with or without a # after them."],
      [{ A: -1110, B: "Verktyg" }, "Cell A7 is no account: four digits, the first not 0, with or without a # after them."],
      [{ C: "12", D: "Verktyg" }, "Cell C7 is no account: four digits, the first not 0, with or without a # after them."],
      [{ C: "12\u00A0", D: "Verktyg" }, "Cell C7 is no account: four digits, the first not 0, with or without a # after them."],
      [{ C: "x", D: "Verktyg" }, "Cell C7 is no account: four digits, the first not 0, with or without a # after them."],
      [{ A: "1110" }, "Cell A7 holds an account, and cell B7 no name."],
      [{ A: "1110", B: " " }, "Cell A7 holds an account, and cell B7 no name."],
      [{ C: "1110" }, "Cell C7 holds an account, and cell D7 no name."],
      [{ B: "Verktyg" }, "Cell B7 holds something, and cell A7 no account."],
      [{ D: "Verktyg" }, "Cell D7 holds something, and cell C7 no account."],
      [{ A: "1110", B: "Verktyg", D: "Verktyg i boden" }, "Cell D7 holds something, and cell C7 no account."],
      [{ A: "1110", B: 1110 }, "Cell B7 is a number, and no name."],
      [{ A: "1110", B: "Verktyg", E: "x" }, "Cell E7 is outside the chart's columns, A to D."],
      [{ A: "1110", B: "Verktyg", AA: 1 }, "Cell AA7 is outside the chart's columns, A to D."],
      [{ A: "11", B: "Hyllor", C: "1110" }, "Cell C7 holds something, and its row is an account group."],
      [{ A: 11, D: "Verktyg" }, "Cell D7 holds something, and its row is an account group."],
    ];
    for (const [cells, problem] of wrong) {
      expect(refused([{ row: 7, cells }]), JSON.stringify(cells)).toEqual([problem]);
    }
    expect(
      refused([
        { row: 7, cells: { A: "x", B: "Verktyg", C: "1111" } },
        { row: 8, cells: { A: "1110", B: "Verktyg" } },
        { row: 9, cells: { E: 1 } },
      ]),
    ).toEqual([
      "Cell A7 is no account: four digits, the first not 0, with or without a # after them.",
      "Cell C7 holds an account, and cell D7 no name.",
      "Cell E9 is outside the chart's columns, A to D.",
    ]);
  });

  it("is refused by the number of each character that a spreadsheet program does not show beside its digits, since the operator sees nothing wrong", () => {
    const words = (cell: string, characters: string, digits = "four"): string => `Cell ${cell} is no account: it holds ${characters} beside its ${digits} digits. Type the number again.`;
    for (const [number, characters] of [
      ["1110\u200B", "U+200B"],
      [" 1110 \u200B ", "U+200B"],
      ["\u200E1110 #", "U+200E"],
      ["1111\u00AD#", "U+00AD"],
      ["11\uFEFF10", "U+FEFF"],
      ["11\n10", "U+000A"],
      ["1\u200B1\u00AD1\u200B0", "U+200B and U+00AD"],
      ["1110\u0661", "U+0661"],
      ["1110\u{1F600}", "U+1F600"],
      [`1110${String.fromCodePoint(...Array.from({ length: 12 }, (_, index) => 0xe000 + index))}`, "U+E000, U+E001, U+E002, U+E003, U+E004, U+E005, U+E006, U+E007, U+E008, U+E009 and 2 more"],
    ] as const) {
      expect(refused([{ row: 7, cells: { A: number, B: "Verktyg" } }]), JSON.stringify(number)).toEqual([words("A7", characters)]);
      expect(refused([{ row: 7, cells: { C: number, D: "Verktyg" } }]), JSON.stringify(number)).toEqual([words("C7", characters)]);
    }
    // The row of an account group, below the first.
    expect(refused([{ row: 7, cells: { A: "12\u200B", B: "Hyllor" } }])).toEqual([words("A7", "U+200B", "two")]);
    // What is no number without them either.
    for (const number of ["\u200B", "111\u200B", "1110\u200Bx", "0110\u200B", "\u200B1"]) {
      expect(refused([{ row: 7, cells: { A: number, B: "Verktyg" } }]), JSON.stringify(number)).toEqual(["Cell A7 is no account: four digits, the first not 0, with or without a # after them."]);
    }
  });
});

describe("a name in the publisher's spreadsheet", () => {
  it.each([
    ["a space, a carriage return and a line feed", "Verktyg \r\ni boden"],
    ["a carriage return, a line feed and a space", "Verktyg\r\n i boden"],
    ["a line feed", "Verktyg\ni boden"],
    ["a carriage return", "Verktyg\ri boden"],
    ["white space around several breaks", "Verktyg \u00A0\t\n \r\n\n  i boden"],
  ])("has one space in place of %s", (_what, name) => {
    const chart = chartWith([{ row: 7, cells: { A: "1110", B: name, C: "1111", D: "Stegar" } }]);
    expect(chart.accounts[0]?.description).toBe("Verktyg i boden");
    expect(chart.joined).toEqual([{ number: 1110, row: 7 }]);
  });

  it("has one space for each run of white space with a break, and keeps every other space as it is", () => {
    const chart = chartWith([
      { row: 7, cells: { C: "1111", D: "Verktyg\r\ni\n boden  och \u00A0skjul" } },
      { row: 8, cells: { A: "1120", B: "Stegar  av\u00A0trä " } },
      { row: 9, cells: { A: "1130", B: "\nHinkar\r\n" } },
    ]);
    expect(chart.accounts.map(({ description }) => description)).toEqual(["Verktyg i boden  och \u00A0skjul", "Stegar  av\u00A0trä ", " Hinkar "]);
    expect(chart.joined).toEqual([
      { number: 1111, row: 7 },
      { number: 1130, row: 9 },
    ]);
  });

  it("follows the rule of an account's name, and is not shown when it breaks it", () => {
    const place = "Cell B7 (account 1110)";
    const allowed = "reference-data/README.md lists the ones that are.";
    for (const [name, problem] of [
      ["Verktyg \u{1F600}", `holds characters that are not allowed (U+1F600). ${allowed}`],
      ["Verktyg\tliten", `holds characters that are not allowed (U+0009). ${allowed}`],
      ["Verktyg\u2028liten", `holds characters that are not allowed (U+2028). ${allowed}`],
      ["Verktyg \u001B[2J", `holds characters that are not allowed (U+001B and U+005B). ${allowed}`],
      // Three that a spreadsheet program does not show, and a quote that looks like the straight one.
      ["Verk\u00ADtyg", `holds characters that are not allowed (U+00AD). ${allowed}`],
      ["Verktyg\u200B", `holds characters that are not allowed (U+200B). ${allowed}`],
      ["Verktyg\u202F7\u201D \u202F8\u201D", `holds characters that are not allowed (U+202F and U+201D). ${allowed}`],
      ["Verktyg []{}|~\u2014\u2018\u201C\u201D\u2026\u2022", `holds characters that are not allowed (U+005B, U+005D, U+007B, U+007D, U+007C, U+007E, U+2014, U+2018, U+201C, U+201D and 2 more). ${allowed}`],
      ["Verktyg <liten>", "holds both < and >, which is not allowed."],
      ["a".repeat(201), "must be at most 200 characters long."],
    ] as const) {
      expect(refused([{ row: 7, cells: { A: "1110", B: name } }]), JSON.stringify(name)).toEqual([`${place} ${problem}`]);
    }
    // 201 characters in the file, and 200 once its break is one space.
    expect(chartWith([{ row: 7, cells: { A: "1110", B: `${"a".repeat(100)}\r\n${"b".repeat(99)}` } }]).accounts[0]?.description).toHaveLength(200);
  });
});

describe("a number that stands twice in the publisher's spreadsheet", () => {
  it("is one account when it has one name, in one row or in two, and the report can name it", () => {
    const chart = chartWith([
      { row: 7, cells: { A: "1110", B: "Verktyg", C: "1110", D: "Verktyg" } },
      { row: 8, cells: { C: "1120", D: "Stegar\r\nav trä" } },
      { row: 9, cells: { A: "1120", B: "Stegar av trä" } },
    ]);
    expect(chart.accounts).toEqual([account(1110, "Verktyg"), account(1120, "Stegar av trä")]);
    expect(chart.repeated).toEqual([
      { number: 1110, rows: [7] },
      { number: 1120, rows: [8, 9] },
    ]);
    expect(chart.chosen).toEqual([]);
  });

  it("is not for K2 when one of its places has the mark, and the report can name the cells that differ", () => {
    const chart = chartWith([
      { row: 7, cells: { A: "1110", B: "Verktyg", C: "1110#", D: "Verktyg" } },
      { row: 8, cells: { A: "1120 #", B: "Stegar", C: "1130#", D: "Hinkar" } },
      { row: 9, cells: { A: "1120", B: "Stegar", C: "1130#", D: "Hinkar" } },
      { row: 10, cells: { A: "1140", B: "Hyllor", C: "1120", D: "Stegar" } },
      { row: 11, cells: { A: "1140", B: "Hyllor" } },
    ]);
    expect(chart.accounts).toEqual([account(1110, "Verktyg", true), account(1120, "Stegar", true), account(1130, "Hinkar", true), account(1140, "Hyllor")]);
    expect(chart.markedInPart).toEqual([
      { number: 1110, withMark: ["C7"], without: ["A7"] },
      { number: 1120, withMark: ["A8"], without: ["A9", "C10"] },
    ]);
  });

  it("has the mark for K2 of the row that the operator chooses, and the report can name the cells that are left out and say another thing", () => {
    const rows: readonly Row[] = [
      { row: 7, cells: { A: "1110", B: "Verktyg" } },
      { row: 8, cells: { A: "1110", B: "Stegar" } },
      { row: 9, cells: { A: "1110#", B: "Verktyg", C: "1110 #", D: "Verktyg" } },
    ];
    expect(chartWith(rows, [[1110, 7]])).toMatchObject({
      accounts: [account(1110, "Verktyg")],
      chosen: [{ number: 1110, row: 7, leftOut: [8, 9], marked: false, otherMark: ["A9", "C9"] }],
      markedInPart: [],
    });
    expect(chartWith(rows, [[1110, 9]])).toMatchObject({
      accounts: [account(1110, "Verktyg", true)],
      chosen: [{ number: 1110, row: 9, leftOut: [7, 8], marked: true, otherMark: ["A7", "A8"] }],
      markedInPart: [],
    });
    // The chosen row has the mark in one of its two places. The account then has it, as when nothing is chosen.
    const inPart: readonly Row[] = [
      { row: 7, cells: { A: "1110", B: "Verktyg", C: "1110#", D: "Verktyg" } },
      { row: 8, cells: { A: "1110#", B: "Stegar", C: "1110", D: "Stegar" } },
    ];
    expect(chartWith(inPart, [[1110, 7]])).toMatchObject({
      accounts: [account(1110, "Verktyg", true)],
      chosen: [{ number: 1110, row: 7, leftOut: [8], marked: true, otherMark: ["C8"] }],
      markedInPart: [{ number: 1110, withMark: ["C7"], without: ["A7"] }],
    });
  });

  it("has the difference in the mark for K2 told by the refusal that asks for a row, since the choice decides it too", () => {
    const mark = (withMark: string, without: string): string => `The # for K2 stands in ${withMark} and not in ${without}, and the row that counts decides that too.`;
    const ask = (...choices: readonly number[]): string => `Say which row counts: ${choices.map((row) => `--use-row 1110=${String(row)}`).join(" or ")}.`;
    const rows: readonly Row[] = [
      { row: 7, cells: { A: "1110", B: "Verktyg" } },
      { row: 8, cells: { A: "1110", B: "Stegar" } },
      { row: 9, cells: { A: "1110#", B: "Verktyg" } },
    ];
    expect(refused(rows)).toEqual([`Account 1110 has different names in the rows 7, 8 and 9. ${mark("A9", "A7 and A8")} ${ask(7, 8, 9)}`]);
    const twice: readonly Row[] = [
      { row: 7, cells: { A: "1110#", B: "Verktyg", C: "1110#", D: "Verktyg" } },
      { row: 8, cells: { C: "1110", D: "Stegar" } },
    ];
    expect(refused(twice)).toEqual([`Account 1110 has different names in the rows 7 and 8. ${mark("A7 and C7", "C8")} ${ask(7, 8)}`]);
    // Nothing of it when all of them have the mark.
    expect(refused(rows.map(({ row, cells }) => ({ row, cells: { ...cells, A: "1110#" } })))).toEqual([`Account 1110 has different names in the rows 7, 8 and 9. ${ask(7, 8, 9)}`]);
  });

  const TWICE: readonly Row[] = [
    { row: 7, cells: { C: "1111", D: "Verktyg i boden" } },
    { row: 8, cells: { C: "1111#", D: "Verktyg på\ntaket" } },
  ];

  it("is refused when it has two names, with both rows named and no name shown", () => {
    const plain = TWICE.map(({ row, cells }) => ({ row, cells: { ...cells, C: "1111" } }));
    expect(refused(plain)).toEqual(["Account 1111 has different names in the rows 7 and 8. Say which row counts: --use-row 1111=7 or --use-row 1111=8."]);
    expect(refused([...plain, { row: 9, cells: { A: "1111", B: "Verktyg i boden" } }])).toEqual([
      "Account 1111 has different names in the rows 7, 8 and 9. Say which row counts: --use-row 1111=7 or --use-row 1111=8 or --use-row 1111=9.",
    ]);
  });

  it("is refused with a word on it when its names look the same, since the operator then sees no difference", () => {
    const alike = "The names look the same: they differ in their spaces, or in how a letter is written.";
    const ask = "Say which row counts: --use-row 1110=7 or --use-row 1110=8.";
    const two = (one: string, other: string): readonly string[] =>
      refused([
        { row: 7, cells: { A: "1110", B: one } },
        { row: 8, cells: { C: "1110", D: other } },
      ]);
    for (const [one, other] of [
      ["Rostfria verktyg", "Rostfria verktyg "],
      ["Rostfria verktyg", "\u00A0Rostfria verktyg"],
      ["Rostfria verktyg", "Rostfria\u00A0verktyg"],
      ["Rostfria verktyg", "Rostfria  verktyg"],
      ["B\u00F6ckling", "Bo\u0308ckling"],
      ["\u00C5l", "\u212Bl"],
    ] as const) {
      expect(two(one, other), JSON.stringify(other)).toEqual([`Account 1110 has different names in the rows 7 and 8. ${alike} ${ask}`]);
    }
    // What a person sees: a capital letter, a letter without its dots, and a space that only one of them has.
    for (const [one, other] of [
      ["Rostfria verktyg", "Rostfria Verktyg"],
      ["B\u00F6ckling", "Bockling"],
      ["Rostfria verktyg", "Rostfriaverktyg"],
    ] as const) {
      expect(two(one, other), JSON.stringify(other)).toEqual([`Account 1110 has different names in the rows 7 and 8. ${ask}`]);
    }
    // Three names, of which two look the same: the third is another one.
    const three: readonly Row[] = ["Verktyg", "Verktyg ", "Stegar"].map((name, index) => ({ row: 7 + index, cells: { A: "1110", B: name } }));
    expect(refused(three)).toEqual([`Account 1110 has different names in the rows 7, 8 and 9. Say which row counts: --use-row 1110=7 or --use-row 1110=8 or --use-row 1110=9.`]);
    // Within one row, where no row can be chosen.
    expect(refused([{ row: 7, cells: { A: "1110", B: "Verktyg", C: "1110", D: "Verktyg\u00A0" } }])).toEqual([
      `Account 1110 has different names within row 7, so no --use-row can choose. ${alike} Correct it in the file.`,
    ]);
  });

  it("is the account of the row that the operator names, and the other row is left out", () => {
    const first = chartWith(TWICE, [[1111, 7]]);
    expect(first.accounts).toEqual([account(1111, "Verktyg i boden")]);
    expect(first.chosen).toEqual([{ number: 1111, row: 7, leftOut: [8], marked: false, otherMark: ["C8"] }]);
    // The name in row 8 has a line break, and the row is left out.
    expect(first.joined).toEqual([]);
    const second = chartWith(TWICE, [[1111, 8]]);
    expect(second.accounts).toEqual([account(1111, "Verktyg på taket", true)]);
    expect(second.chosen).toEqual([{ number: 1111, row: 8, leftOut: [7], marked: true, otherMark: ["C7"] }]);
    expect(second.joined).toEqual([{ number: 1111, row: 8 }]);
    expect(second.repeated).toEqual([]);
  });

  it("is refused with the first ten of its rows and the count of the rest, when it stands in more", () => {
    const rows = (count: number): Row[] => Array.from({ length: count }, (_, index) => ({ row: 7 + index, cells: { A: "1110", B: index === 0 ? "Verktyg" : "Stegar" } }));
    const first = "7, 8, 9, 10, 11, 12, 13, 14, 15";
    const choices = Array.from({ length: 10 }, (_, index) => `--use-row 1110=${String(7 + index)}`).join(" or ");
    expect(refused(rows(10))).toEqual([`Account 1110 has different names in the rows ${first} and 16. Say which row counts: ${choices}.`]);
    expect(refused(rows(12))).toEqual([`Account 1110 has different names in the rows ${first}, 16 and 2 more. Say which row counts, as in --use-row 1110=7.`]);
    expect(refused(rows(12), [[1110, 6]])).toEqual([`--use-row 1110=6: row 6 does not hold account 1110, which stands in the rows ${first}, 16 and 2 more.`]);
  });

  it("is still refused when the operator names a row that does not hold it", () => {
    expect(refused(TWICE, [[1111, 6]])).toEqual(["--use-row 1111=6: row 6 does not hold account 1111, which stands in the rows 7 and 8."]);
  });

  it("cannot be chosen by its row when one row holds it with two names", () => {
    const row: Row = { row: 7, cells: { A: "1110", B: "Verktyg", C: "1110", D: "Stegar" } };
    const words = "Account 1110 has different names within row 7, so no --use-row can choose. Correct it in the file.";
    expect(refused([row])).toEqual([words]);
    expect(refused([row], [[1110, 7]])).toEqual([words]);
    expect(refused([row, { ...row, row: 8 }])).toEqual([words.replace("row 7", "the rows 7 and 8")]);
    const later: Row = { row: 8, cells: { A: "1110", B: "Verktyg", C: "1110#", D: "Verktyg" } };
    expect(refused([row, later])).toEqual([
      "Account 1110 has different names in the rows 7 and 8. The # for K2 stands in C8 and not in A7, C7 and A8, and the row that counts decides that too. Say which row counts: --use-row 1110=8.",
    ]);
    expect(refused([row, later], [[1110, 7]])).toEqual(["--use-row 1110=7: row 7 itself gives account 1110 different names."]);
    const chart = chartWith([row, later], [[1110, 8]]);
    expect(chart.accounts).toEqual([account(1110, "Verktyg", true)]);
    expect(chart).toMatchObject({ chosen: [{ number: 1110, row: 8, leftOut: [7] }], repeated: [] });
  });

  it("is the only thing that --use-row is for", () => {
    const rows: readonly Row[] = [{ row: 7, cells: { A: "1110", B: "Verktyg", C: "1110", D: "Verktyg" } }];
    expect(refused(rows, [[1110, 7]])).toEqual(["--use-row 1110=7: account 1110 has one name in the file, so there is nothing to choose."]);
    expect(refused(rows, [[1112, 7]])).toEqual(["--use-row 1112=7: the file has no account 1112."]);
  });
});

describe("a spreadsheet with a row that is refused", () => {
  it("has its numbers compared only when every row is right, since the refused row may hold one of them", () => {
    const rows: readonly Row[] = [
      { row: 7, cells: { A: "1110", B: "Verktyg" } },
      { row: 8, cells: { A: "1110", B: "Verktyg \u{1F600}" } },
    ];
    expect(refused(rows, [[1110, 7]])).toEqual(["Cell B8 (account 1110) holds characters that are not allowed (U+1F600). reference-data/README.md lists the ones that are."]);
  });
});

describe("a spreadsheet whose cells share one long text", () => {
  /** As many characters that are not allowed as a cell can hold, each of them another. Each takes two of the 32,767. */
  const odd = String.fromCodePoint(...Array.from({ length: 16_383 }, (_, index) => 0xf0000 + index));

  it("has the text looked at once, and not once for each cell", () => {
    const [blank, long, number] = [" ".repeat(32_767), "a".repeat(32_767), `1110${odd.slice(4)}`];
    const rows = Array.from({ length: 50 }, (_, index): readonly Row[] => [
      { row: 7 + 2 * index, cells: { A: blank, C: 1000 + index, D: long, E: blank } },
      { row: 8 + 2 * index, cells: { A: 1100 + index, B: odd, C: number, D: "Verktyg" } },
    ]);
    const sheet = readSpreadsheet(spreadsheetOf([group(6), ...rows.flat()]));
    // What goes through a whole text: a look for the white space around it, a change of what is in it, and a walk over its characters.
    const spies = [vi.spyOn(String.prototype, "trim"), vi.spyOn(String.prototype, "replace"), vi.spyOn(String.prototype, Symbol.iterator)];
    let problems: readonly string[];
    let looks: readonly string[];
    try {
      problems = problemsOf(() => readChartRows(sheet, new Map()));
      looks = spies.flatMap(({ mock }) => mock.contexts.map(String));
    } finally {
      for (const spy of spies) {
        spy.mockRestore();
      }
    }
    // A name of the characters that are not allowed is too long as well.
    expect(problems).toHaveLength(200);
    for (const [what, text] of Object.entries({ blank, long, odd, number })) {
      const times = looks.filter((look) => look === text).length;
      // Each text stands in 50 rows, the white space in two cells of each.
      expect(times, what).toBeGreaterThan(0);
      expect(times, what).toBeLessThan(5);
    }
    expect(refused([{ row: 7, cells: { A: "1110", B: long } }])).toEqual(["Cell B7 (account 1110) must be at most 200 characters long."]);
  });

  it("is refused in a moment, however much is wrong with the text", () => {
    const rows: readonly Row[] = Array.from({ length: 1_000 }, (_, index) => ({ row: 7 + index, cells: { A: 1000 + index, B: odd, C: 1000 + index, D: odd } }));
    const sheet = readSpreadsheet(spreadsheetOf([group(6), ...rows]));
    const from = performance.now();
    expect(problemsOf(() => readChartRows(sheet, new Map()))).toHaveLength(4_000);
    // Worked out for each cell, the words would need most of a minute.
    expect(performance.now() - from).toBeLessThan(10_000);
  }, 120_000);
});

describe("a spreadsheet of many long texts", () => {
  /** A sheet as readSpreadsheet gives it: a group, and then these rows. */
  const sheetOf = (rows: readonly (readonly (readonly [string, string | number])[])[]): SheetRow[] => [
    { number: 1, cells: new Map([["A", 11]]) },
    ...rows.map((cells, index) => ({ number: 2 + index, cells: new Map(cells) })),
  ];

  it("is refused in a moment when the texts have one length and differ at their end, which V8 gives one hash", () => {
    const texts = Array.from({ length: 500 }, (_, index) => `${"a".repeat(16_381)}${String(index).padStart(3, "0")}`);
    const rowOf = (text: string, index: number) => [["A", text], ["C", 1000 + index], ["D", text]] as const;
    // Every text once, and then the first again and again: it is the last that a look through them all comes to.
    const sheet = sheetOf([...texts, ...Array.from({ length: 1_000 }, () => texts[0] ?? "")].map(rowOf));
    const from = performance.now();
    expect(problemsOf(() => readChartRows(sheet, new Map()))).toHaveLength(3_000);
    // Compared with each other, the texts would need most of a minute.
    expect(performance.now() - from).toBeLessThan(10_000);
  }, 120_000);

  it("has each text read as itself, however late two of them differ", () => {
    for (const length of [16_383, 16_384, 32_766, 32_767]) {
      const blank = " ".repeat(length);
      const [filled, shorter] = [`${blank.slice(1)}x`, blank.slice(1)];
      const cells = (text: string) => [["A", 1110], ["B", "Verktyg"], ["C", text]] as const;
      const wrong = " is no account: four digits, the first not 0, with or without a # after them.";
      // Two rows of white space alone in C are right, and the others are not, in either order.
      expect(problemsOf(() => readChartRows(sheetOf([cells(blank), cells(filled), cells(shorter)]), new Map())), String(length)).toEqual([`Cell C3${wrong}`]);
      expect(problemsOf(() => readChartRows(sheetOf([cells(filled), cells(shorter), cells(blank), cells(`${blank}x`)]), new Map())), String(length)).toEqual([`Cell C2${wrong}`, `Cell C5${wrong}`]);
    }
  });
});

describe("a spreadsheet that is no chart", () => {
  it("is refused when no row is an account group", () => {
    expect(problemsOf(() => chartOf(HEAD))).toEqual(["The sheet has no account group, a row with two digits in column A. So it is not laid out as the publisher's chart."]);
    expect(problemsOf(() => chartOf([]))).toHaveLength(1);
    expect(problemsOf(() => chartOf([{ row: 1, cells: { A: "1110", B: "Verktyg" } }]))).toHaveLength(1);
  });

  it("is refused when it has groups and no account", () => {
    expect(problemsOf(() => chartOf([...HEAD, group(6)]))).toEqual(["The sheet holds no account."]);
    expect(problemsOf(() => chartOf([...HEAD, group(6)], [[1110, 7]]))).toEqual(["The sheet holds no account."]);
  });
});
