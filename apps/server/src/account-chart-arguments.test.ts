// SPDX-License-Identifier: AGPL-3.0-only

// The arguments of the command that loads a chart template, and the file of
// the numbers that start active. What is wrong is said by the argument's
// name, by its place or by the file's line, and never with its text: an
// argument may hold what a terminal takes for a command.

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { readArguments, type ChartOrder } from "./account-chart-arguments.ts";
import { ChartFileRefusal } from "./chart-file.ts";

/** The files of the test's own disk, by their paths. */
const FILES: Readonly<Record<string, string | Buffer>> = {
  "chart.json": "{}",
  "active.txt": "1930\n2222\n",
};

/** Reads the command's arguments with these files on the disk. */
function orderOf(args: readonly string[], files: Readonly<Record<string, string | Buffer>> = {}): ChartOrder {
  return readArguments(args, (path) => {
    const file = { ...FILES, ...files }[path];
    if (file === undefined) {
      throw Object.assign(new Error(`ENOENT: no such file, open '${path}'`), { code: "ENOENT" });
    }
    return Buffer.from(file);
  });
}

/** What has the arguments refused. */
function problemsOf(args: readonly string[], files: Readonly<Record<string, string | Buffer>> = {}): readonly string[] {
  try {
    orderOf(args, files);
  } catch (error) {
    if (error instanceof ChartFileRefusal) {
      return error.problems;
    }
    throw error;
  }
  return [];
}

/** What has a file of the numbers that start active refused. */
function activeProblemsOf(file: string | Buffer): readonly string[] {
  return problemsOf(["chart.json", "--active-numbers", "numbers.txt"], { "numbers.txt": file });
}

const ESCAPE = "\u001B[2J";
const NO_VALUE = "has no value. A value that starts with a - is written with a =, as in --terms=<text>.";

describe("the command's arguments", () => {
  it("are the file, and nothing is stored, chosen or given unless they say so", () => {
    expect(orderOf(["chart.json"])).toEqual({ file: Buffer.from("{}"), source: {}, useRows: new Map(), activeNumbers: undefined, store: false });
  });

  it("give each part of the provenance by the field that it is, whatever its text, for the reader to check", () => {
    const { file, source, store } = orderOf([
      ...["--name", "Påhittad kontoplan", "--version-label", "1.0", "--publisher=Påhittade kontoplaner", "--source-address", "https://example.com/plan.xlsx"],
      ...["chart.json", "--fetched-on", "2026-01-02", "--terms=-", "--numbering", "", "--store"],
    ]);
    expect(file).toEqual(Buffer.from("{}"));
    expect(store).toBe(true);
    expect(source).toEqual({
      name: "Påhittad kontoplan",
      versionLabel: "1.0",
      publisher: "Påhittade kontoplaner",
      sourceAddress: "https://example.com/plan.xlsx",
      fetchedOn: "2026-01-02",
      terms: "-",
      numbering: "",
    });
  });

  it("choose the row of more than one account", () => {
    expect(orderOf(["chart.json", "--use-row", "3401=12", "--use-row=1930=1048576"]).useRows).toEqual(
      new Map([
        [3401, 12],
        [1930, 1_048_576],
      ]),
    );
  });

  it("name one file: none, two, and one that cannot be read are refused, without its path", () => {
    expect(problemsOf([])).toEqual(["Name the file of the chart, as in load-account-chart <file>."]);
    expect(problemsOf(["chart.json", "active.txt"])).toEqual(["2 files are named, and the command reads one. A text with a space in it stands in quotes."]);
    expect(problemsOf([`${ESCAPE}.json`])).toEqual(["The chart's file cannot be read (ENOENT)."]);
  });

  it("are refused when the command does not know one, by its place and not by its text", () => {
    // The parser takes -xy for two options, and it is one argument.
    expect(problemsOf(["chart.json", `--${ESCAPE}`, "-xy", "--no-store"])).toEqual(
      [2, 3, 4].map(
        (place) =>
          `Argument ${String(place)} is none of the command's: --name, --version-label, --publisher, --source-address, --fetched-on, --terms, --numbering, --use-row, --active-numbers and --store.`,
      ),
    );
  });

  it("are refused when one has no value, the next argument in its place, or a value that it does not take", () => {
    expect(problemsOf(["chart.json", "--name"])).toEqual([`--name ${NO_VALUE}`]);
    expect(problemsOf(["chart.json", "--terms", "--store"])).toEqual([`--terms ${NO_VALUE}`]);
    expect(problemsOf(["chart.json", "--use-row", "--active-numbers"])).toEqual([`--use-row ${NO_VALUE}`]);
    expect(problemsOf(["chart.json", "--store=no"])).toEqual(["--store takes no value."]);
  });

  it("are refused when one stands twice, which would leave one of them out", () => {
    expect(problemsOf(["chart.json", "--name", "A", "--name", "B", "--store", "--store", "--active-numbers", "active.txt", "--active-numbers", "active.txt"])).toEqual([
      "--name stands more than once.",
      "--store stands more than once.",
      "--active-numbers stands more than once.",
    ]);
    expect(problemsOf(["chart.json", "--use-row", "1930=12", "--use-row", "1930=12"])).toEqual(["--use-row stands more than once for account 1930."]);
  });

  it("are refused when a row is not chosen as <account>=<row>", () => {
    for (const choice of ["", "1930", "1930=", "=12", "1930=0", "1930=012", "0930=12", "19300=12", "1930=12=13", "1930 = 12", "1930=1.5", "1930=12\n", "1930=12345678", ESCAPE]) {
      expect(problemsOf(["chart.json", `--use-row=${choice}`]), choice).toEqual(["--use-row is written as <account>=<row>, as in --use-row 1930=12."]);
    }
  });

  it("are refused with everything that is wrong at once", () => {
    expect(problemsOf(["--store=1", "--name", "--use-row", "x", "--active-numbers", "none.txt"])).toEqual([
      "--store takes no value.",
      `--name ${NO_VALUE}`,
      "The chart's file cannot be read (ENOENT).",
      "The file of --active-numbers cannot be read (ENOENT).",
    ]);
  });
});

describe("the file of the numbers that start active", () => {
  it("gives its numbers and its SHA-256, with an empty line, spaces around a number, either line break and a byte order mark", () => {
    for (const text of ["1930\n2222\n1\n9999", "\u{FEFF}1930\r\n\r\n 2222 \r\n1\t\n9999\r\n"]) {
      expect(orderOf(["chart.json", "--active-numbers", "numbers.txt"], { "numbers.txt": text }).activeNumbers, text).toEqual({
        numbers: new Set([1930, 2222, 1, 9999]),
        sha256: createHash("sha256").update(text).digest("hex"),
      });
    }
  });

  it("is refused for a line that is no account number, by the line's number and not by its text", () => {
    expect(activeProblemsOf(`1930\nBankkontot Eken\n0\n01930\n19300\n1930,2222\n19.5\n-1\n${ESCAPE}\n1930 #\n2222`)).toEqual(
      [2, 3, 4, 5, 6, 7, 8, 9, 10].map((line) => `Line ${String(line)} of the file of --active-numbers is no account number, 1 to 9999 alone on its line.`),
    );
    expect(activeProblemsOf("Bankkontot Eken")).toEqual(["Line 1 of the file of --active-numbers is no account number, 1 to 9999 alone on its line."]);
  });

  it("is refused for a number that stands twice, with its lines", () => {
    expect(activeProblemsOf("1930\n2222\n1930\n\n2222\n1930")).toEqual([
      "Account 1930 stands more than once in the file of --active-numbers: lines 1, 3 and 6.",
      "Account 2222 stands more than once in the file of --active-numbers: lines 2 and 5.",
    ]);
  });

  it("is refused in a short line, and at once, when a number stands on very many lines", () => {
    expect(activeProblemsOf("1930\n".repeat(10))).toEqual(["Account 1930 stands more than once in the file of --active-numbers: lines 1, 2, 3, 4, 5, 6, 7, 8, 9 and 10."]);
    const from = performance.now();
    expect(activeProblemsOf(`${"1930\n".repeat(400_000)}${"2222\n".repeat(12)}`)).toEqual([
      "Account 1930 stands more than once in the file of --active-numbers: lines 1, 2, 3, 4, 5, 6, 7, 8, 9, 10 and 399990 more.",
      "Account 2222 stands more than once in the file of --active-numbers: lines 400001, 400002, 400003, 400004, 400005, 400006, 400007, 400008, 400009, 400010 and 2 more.",
    ]);
    // A reader that copied the lines of a number for each new one would need minutes.
    expect(performance.now() - from).toBeLessThan(10_000);
  }, 30_000);

  it("is refused when it holds no number, since every account would then start inactive", () => {
    for (const text of ["", "\r\n \n", "\u{FEFF}"]) {
      expect(activeProblemsOf(text), JSON.stringify(text)).toEqual(["The file of --active-numbers holds no account number."]);
    }
  });

  it("is refused when it is not text in UTF-8, or larger than 5 MB", () => {
    expect(activeProblemsOf(Buffer.from("\u{FEFF}1930\r\n", "utf16le"))).toEqual(["The file of --active-numbers is not text in UTF-8."]);
    expect(activeProblemsOf(`1930${" ".repeat(4_999_996)}`)).toEqual([]);
    expect(activeProblemsOf(`1930${" ".repeat(4_999_997)}`)).toEqual(["The file of --active-numbers is larger than 5 MB."]);
  });
});
