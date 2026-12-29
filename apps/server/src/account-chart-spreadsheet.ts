// SPDX-License-Identifier: AGPL-3.0-only

// The publisher's spreadsheet as a chart of accounts (issue #294, "Chart
// templates", item 3). spreadsheet.ts reads its cells; this file says what a
// row of them means. Column A holds an account and B its name, C an account
// under it and D its name. The rows above the first group are a title, a
// version and notes. Below it a row is a group, one or two accounts, or
// nothing, and any other row is refused: a loaded chart can never be
// corrected, so nothing is passed over in silence.
//
// The operator looks each row up in the file. So a refusal and the result
// give cells, rows and account numbers, and never a name (chart-file.ts).

import { accountDescription } from "@nortfox/contract";
import { faultsOf, type ChartAccount } from "./account-chart-format.ts";
import { ChartFileRefusal } from "./chart-file.ts";
import type { SheetRow } from "./spreadsheet.ts";

/** The accounts of a spreadsheet, and what the operator is told about how its rows were read. */
export interface SpreadsheetChart {
  /** In the order of their numbers. Each starts active and has no code: the spreadsheet has neither. */
  readonly accounts: readonly ChartAccount[];
  /** The rows above the first group that hold something, and are left out. */
  readonly head: readonly number[];
  /** The rows of the account groups. */
  readonly groups: readonly number[];
  /** The accounts whose name had a line break, which is one space here, each with its row. */
  readonly joined: readonly { readonly number: number; readonly row: number }[];
  /** The numbers that stand more than once with one name, each of them one account here, with their rows. */
  readonly repeated: readonly { readonly number: number; readonly rows: readonly number[] }[];
  /** The numbers whose row the operator chose, with the rows that are left out. */
  readonly chosen: readonly { readonly number: number; readonly row: number; readonly leftOut: readonly number[] }[];
}

/** The cells of a row that hold something, by their column. */
type Cells = SheetRow["cells"];

/** An account where it stands in the sheet. */
interface Place {
  readonly row: number;
  readonly number: number;
  readonly notForK2: boolean;
  readonly description: string;
  /** Whether its name had a line break. */
  readonly joined: boolean;
}

/** The columns of an account and of its name. */
const PAIRS = [
  ["A", "B"],
  ["C", "D"],
] as const;

/** An account: four digits with no zero first, which a number cell would lose, and a # when it is not for K2. */
const ACCOUNT = /^([1-9][0-9]{3})(\s*#)?$/u;
const GROUP = /^[0-9]{2}$/u;

const DESCRIPTION = accountDescription();

/** The cells of a row that hold something. A text of only white space is nothing. */
function filled(cells: Cells): Cells {
  return new Map([...cells].filter(([, value]) => String(value).trim() !== ""));
}

/** A cell as the number of a group or of an account, without the white space around it. */
function written(cells: Cells, column: string): string {
  return String(cells.get(column) ?? "").trim();
}

/** A name with one space in place of each run of white space that holds a line break. Its other spaces stay as they are. */
function onOneLine(name: string): string {
  return name.replace(/\s+/gu, (space) => (/[\r\n]/u.test(space) ? " " : space));
}

/** The account in two cells of a row, or what is wrong with them; nothing when both are empty. */
function placeIn(row: number, cells: Cells, [numberColumn, nameColumn]: (typeof PAIRS)[number]): (Place | string)[] {
  const numberCell = `${numberColumn}${String(row)}`;
  const nameCell = `${nameColumn}${String(row)}`;
  const name = cells.get(nameColumn);
  if (!cells.has(numberColumn)) {
    return name === undefined ? [] : [`Cell ${nameCell} holds something, and cell ${numberCell} no account.`];
  }
  const [, digits, mark] = ACCOUNT.exec(written(cells, numberColumn)) ?? [];
  if (digits === undefined) {
    return [`Cell ${numberCell} is no account: four digits, with or without a # after them.`];
  }
  if (name === undefined) {
    return [`Cell ${numberCell} holds an account, and cell ${nameCell} no name.`];
  }
  if (typeof name === "number") {
    return [`Cell ${nameCell} is a number, and no name.`];
  }
  const description = onOneLine(name);
  const checked = DESCRIPTION.safeParse(description);
  if (!checked.success) {
    return faultsOf(checked.error, () => `Cell ${nameCell} (account ${digits})`);
  }
  return [{ row, number: Number(digits), notForK2: mark !== undefined, description, joined: description !== name }];
}

/** "row 7", "the rows 7 and 8", "the rows 7, 8 and 9". */
function rowsInWords(rows: readonly number[]): string {
  const last = String(rows.at(-1));
  return rows.length === 1 ? `row ${last}` : `the rows ${rows.slice(0, -1).join(", ")} and ${last}`;
}

/** The rows of these places, each once. */
function rowsOf(places: readonly Place[]): readonly number[] {
  return [...new Set(places.map(({ row }) => row))];
}

/** Whether these places of one number give it one name. */
function agree(places: readonly Place[]): boolean {
  return new Set(places.map(({ description }) => description)).size === 1;
}

/** Why the places of a number give no account, or why the row that the operator names for it is no choice. No answer when all is well. */
function conflictOf(number: number, places: readonly Place[], chosen: number | undefined): string | undefined {
  const option = `--use-row ${String(number)}=`;
  if (agree(places)) {
    return chosen === undefined ? undefined : `${option}${String(chosen)}: account ${String(number)} has one name in the file, so there is nothing to choose.`;
  }
  const byRow = Map.groupBy(places, ({ row }) => row);
  const rows = [...byRow.keys()];
  const choices = [...byRow].filter(([, inRow]) => agree(inRow)).map(([row]) => row);
  if (choices.length === 0) {
    return `Account ${String(number)} has different names within ${rowsInWords(rows)}, so no --use-row can choose. Correct it in the file.`;
  }
  if (chosen === undefined) {
    return `Account ${String(number)} has different names in ${rowsInWords(rows)}. Say which row counts: ${choices.map((row) => `${option}${String(row)}`).join(" or ")}.`;
  }
  if (!rows.includes(chosen)) {
    return `${option}${String(chosen)}: row ${String(chosen)} does not hold account ${String(number)}, which stands in ${rowsInWords(rows)}.`;
  }
  return choices.includes(chosen) ? undefined : `${option}${String(chosen)}: row ${String(chosen)} itself gives account ${String(number)} different names.`;
}

function refuseAny(problems: readonly string[]): void {
  if (problems.length > 0) {
    throw new ChartFileRefusal(problems);
  }
}

/** Whether a row is that of an account group: two digits in A. */
function isGroup({ cells }: SheetRow): boolean {
  return GROUP.test(written(cells, "A"));
}

/** The accounts of a row from the first group on, and what is wrong with it. */
function readRow(row: SheetRow): (Place | string)[] {
  const { number, cells } = row;
  const others = (columns: ReadonlySet<string>, words: string): string[] => [...cells.keys()].filter((column) => !columns.has(column)).map((column) => `Cell ${column}${String(number)} ${words}`);
  if (isGroup(row)) {
    return others(new Set(PAIRS[0]), "holds something, and its row is an account group.");
  }
  return [...others(new Set(PAIRS.flat()), "is outside the chart's columns, A to D."), ...PAIRS.flatMap((pair) => placeIn(number, cells, pair))];
}

/**
 * The chart in the rows of the publisher's spreadsheet, or a ChartFileRefusal
 * with everything that is wrong. `useRows` gives the row that counts for a
 * number that stands in several rows with different names (--use-row).
 */
export function readChartRows(sheet: readonly SheetRow[], useRows: ReadonlyMap<number, number>): SpreadsheetChart {
  const rows = sheet.map(({ number, cells }) => ({ number, cells: filled(cells) })).filter(({ cells }) => cells.size > 0);
  const first = rows.findIndex(isGroup);
  if (first === -1) {
    throw new ChartFileRefusal(["The sheet has no account group, a row with two digits in column A. So it is not laid out as the publisher's chart."]);
  }
  const body = rows.slice(first);
  const read = body.flatMap(readRow);
  // The places of a number are compared only when every row is right: one of them may be in a row that is refused.
  refuseAny(read.filter((found) => typeof found === "string"));
  const byNumber = Map.groupBy(
    read.filter((found) => typeof found !== "string").sort((one, other) => one.number - other.number),
    ({ number }) => number,
  );
  if (byNumber.size === 0) {
    throw new ChartFileRefusal(["The sheet holds no account."]);
  }
  const numbers = [...byNumber].map(([number, places]) => ({ number, places, chosen: useRows.get(number) }));
  refuseAny([
    ...[...useRows].filter(([number]) => !byNumber.has(number)).map(([number, row]) => `--use-row ${String(number)}=${String(row)}: the file has no account ${String(number)}.`),
    ...numbers.flatMap(({ number, places, chosen }) => conflictOf(number, places, chosen) ?? []),
  ]);
  // The places that count: all of a number's, or those in the row that the operator chose.
  const kept = numbers.map(({ number, places, chosen }) => ({ number, chosen, places: places.filter(({ row }) => chosen === undefined || row === chosen) }));
  return {
    accounts: kept.flatMap(({ number, places }) => places.slice(0, 1).map(({ description }) => ({ number, description, active: true, sru: null, vatCode: null, notForK2: places.some(({ notForK2 }) => notForK2) }))),
    head: rows.slice(0, first).map(({ number }) => number),
    groups: body.filter(isGroup).map(({ number }) => number),
    joined: kept.flatMap(({ places }) => places.filter(({ joined }) => joined).map(({ number, row }) => ({ number, row }))),
    repeated: kept.filter(({ places, chosen }) => places.length > 1 && chosen === undefined).map(({ number, places }) => ({ number, rows: rowsOf(places) })),
    chosen: numbers.flatMap(({ number, places, chosen }) => (chosen === undefined ? [] : [{ number, row: chosen, leftOut: rowsOf(places).filter((row) => row !== chosen) }])),
  };
}
