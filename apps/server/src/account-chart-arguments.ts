// SPDX-License-Identifier: AGPL-3.0-only

// The arguments of the command that loads a chart template
// (load-account-chart.ts; deploy/README.md, The chart templates), and the
// files that they name:
//
//   load-account-chart <file> [--store] [--use-row <account>=<row>]...
//     [--active-numbers <file>] --name <text> --version-label <text>
//     --publisher <text> --source-address <text> --fetched-on <day>
//     --terms <text> --numbering <bas or other>
//
// An argument may hold anything, a terminal's own commands too, and the
// report is printed. So a refusal names an argument by its name or by its
// place, and never repeats its text (chart-file.ts).

import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { ChartSource } from "./account-chart-format.ts";
import { ChartFileRefusal, checkFileSize } from "./chart-file.ts";
import { firstInWords, inWords } from "./words.ts";

/** The numbers of the accounts that start active, from the file of --active-numbers. */
export interface ActiveNumbers {
  readonly numbers: ReadonlySet<number>;
  /** The SHA-256 of the file, in hexadecimal: the template keeps which file it was. */
  readonly sha256: string;
}

/** What the command is asked to do. */
export interface ChartOrder {
  /** The chart's file, a spreadsheet or a template. */
  readonly file: Buffer;
  /** The parts of the provenance that are given as arguments, not checked yet: by their fields in ChartSource. */
  readonly source: Readonly<Record<string, string>>;
  /** The row that counts for an account that stands in several with different names. */
  readonly useRows: ReadonlyMap<number, number>;
  /** When it is given, these accounts start active and the rest inactive. */
  readonly activeNumbers: ActiveNumbers | undefined;
  /** Whether to store the template, and not only show it. */
  readonly store: boolean;
}

/** The argument that gives a field of the provenance: --version-label gives versionLabel. */
export function argumentOf(field: string): string {
  return `--${field.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
}

/** The fields of the provenance, by their arguments. */
const SOURCE_FIELDS: ReadonlyMap<string, string> = new Map(Object.keys(ChartSource.shape).map((field) => [argumentOf(field), field]));

const USE_ROW = "--use-row";
const ACTIVE_NUMBERS = "--active-numbers";
const STORE = "--store";

/** The arguments that take a value. */
const VALUED = [...SOURCE_FIELDS.keys(), USE_ROW, ACTIVE_NUMBERS];

const OPTIONS = {
  ...Object.fromEntries(VALUED.map((argument) => [argument.slice(2), { type: "string" as const }])),
  [STORE.slice(2)]: { type: "boolean" as const },
};

/** An account and a row of a spreadsheet, whose last row is 1048576. */
const CHOICE = /^(?<account>[1-9][0-9]{0,3})=(?<row>[1-9][0-9]{0,6})$/;

/** Reads a file of the disk. */
export type ReadFile = (path: string) => Buffer;

/** A file that an argument names, or nothing and a problem. `name` starts the sentence about it. */
function fileAt(path: string, name: string, readFile: ReadFile, problems: string[]): Buffer | undefined {
  try {
    return readFile(path);
  } catch (error) {
    problems.push(`${name} cannot be read (${String((error as NodeJS.ErrnoException).code)}).`);
    return undefined;
  }
}

/** The number of an account, alone on its line. */
const NUMBER = /^[1-9][0-9]{0,3}$/;

const NUMBERS_FILE = `The file of ${ACTIVE_NUMBERS}`;

/** Reads the file of the numbers that start active: one on each line, and nothing else. An empty line is skipped. */
function readActiveNumbers(file: Buffer): ActiveNumbers {
  checkFileSize(file, NUMBERS_FILE);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(file);
  } catch {
    throw new ChartFileRefusal([`${NUMBERS_FILE} is not text in UTF-8.`]);
  }
  const problems: string[] = [];
  const lines = new Map<number, number[]>();
  for (const [index, line] of text.split("\n").entries()) {
    const written = line.trim();
    if (NUMBER.test(written)) {
      const number = Number(written);
      const at = lines.get(number);
      if (at === undefined) {
        lines.set(number, [index + 1]);
      } else {
        at.push(index + 1);
      }
    } else if (written !== "") {
      problems.push(`Line ${String(index + 1)} of the file of ${ACTIVE_NUMBERS} is no account number, 1 to 9999 alone on its line.`);
    }
  }
  for (const [number, at] of lines) {
    if (at.length > 1) {
      problems.push(`Account ${String(number)} stands more than once in the file of ${ACTIVE_NUMBERS}: lines ${firstInWords(at)}.`);
    }
  }
  if (lines.size === 0 && problems.length === 0) {
    problems.push(`${NUMBERS_FILE} holds no account number.`);
  }
  if (problems.length > 0) {
    throw new ChartFileRefusal(problems);
  }
  return { numbers: new Set(lines.keys()), sha256: createHash("sha256").update(file).digest("hex") };
}

/** Reads the command's arguments and the files that they name. It throws a ChartFileRefusal with everything that is wrong with the arguments. */
export function readArguments(args: readonly string[], readFile: ReadFile): ChartOrder {
  const { tokens } = parseArgs({ args: [...args], options: OPTIONS, allowPositionals: true, strict: false, tokens: true });
  const problems: string[] = [];
  const files: string[] = [];
  const values = new Map<string, string>();
  const useRows = new Map<number, number>();
  for (const token of tokens) {
    if (token.kind === "positional") {
      files.push(token.value);
    }
    if (token.kind !== "option") {
      continue;
    }
    const { rawName: argument, value, inlineValue, index } = token;
    if (argument === STORE) {
      problems.push(...(value === undefined ? [] : [`${STORE} takes no value.`]), ...(values.has(STORE) ? [`${STORE} stands more than once.`] : []));
      values.set(STORE, "");
    } else if (!VALUED.includes(argument)) {
      problems.push(`Argument ${String(index + 1)} is none of the command's: ${inWords([...VALUED, STORE])}.`);
    } else if (value === undefined || (!inlineValue && value.startsWith("-"))) {
      problems.push(`${argument} has no value. A value that starts with a - is written with a =, as in --terms=<text>.`);
    } else if (argument === USE_ROW) {
      const { account, row } = CHOICE.exec(value)?.groups ?? {};
      if (account === undefined) {
        problems.push(`${USE_ROW} is written as <account>=<row>, as in ${USE_ROW} 1930=12.`);
      } else if (useRows.has(Number(account))) {
        problems.push(`${USE_ROW} stands more than once for account ${account}.`);
      }
      useRows.set(Number(account), Number(row));
    } else {
      if (values.has(argument)) {
        problems.push(`${argument} stands more than once.`);
      }
      values.set(argument, value);
    }
  }
  const [path, ...others] = files;
  let file: Buffer | undefined;
  if (path === undefined) {
    problems.push("Name the file of the chart, as in load-account-chart <file>.");
  } else if (others.length > 0) {
    problems.push(`${String(files.length)} files are named, and the command reads one. A text with a space in it stands in quotes.`);
  } else {
    file = fileAt(path, "The chart's file", readFile, problems);
  }
  const numbersPath = values.get(ACTIVE_NUMBERS);
  const numbersFile = numbersPath === undefined ? undefined : fileAt(numbersPath, NUMBERS_FILE, readFile, problems);
  if (file === undefined || problems.length > 0) {
    // One argument such as -abc is three options to the parser, and one problem.
    throw new ChartFileRefusal([...new Set(problems)]);
  }
  return {
    file,
    source: Object.fromEntries(
      [...SOURCE_FIELDS].flatMap(([argument, field]) => {
        const value = values.get(argument);
        return value === undefined ? [] : [[field, value]];
      }),
    ),
    useRows,
    activeNumbers: numbersFile === undefined ? undefined : readActiveNumbers(numbersFile),
    store: values.has(STORE),
  };
}
