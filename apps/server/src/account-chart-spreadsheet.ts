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
import { codePointOf, faultsOf, type ChartAccount } from "./account-chart-format.ts";
import { ChartFileRefusal } from "./chart-file.ts";
import type { SheetRow } from "./spreadsheet.ts";
import { MOST_NAMED, firstInWords } from "./words.ts";

/** The accounts of a spreadsheet, and what the operator is told about how its rows were read. */
export interface SpreadsheetChart {
  /** In the order of their numbers. Each starts active and has no code: the spreadsheet has neither. */
  readonly accounts: readonly ChartAccount[];
  /** The rows above the first group that hold something, and are left out. */
  readonly head: readonly number[];
  /** Those of them that hold an account and its name all the same. The first group's row may be written wrong, and its accounts then stand above the next one. */
  readonly accountsInHead: readonly number[];
  /** The rows of the account groups. */
  readonly groups: readonly number[];
  /** The accounts whose name had a line break, which is one space here, each with its row. */
  readonly joined: readonly { readonly number: number; readonly row: number }[];
  /** The numbers that stand more than once with one name, each of them one account here, with their rows. */
  readonly repeated: readonly { readonly number: number; readonly rows: readonly number[] }[];
  /** The accounts that have the mark for K2 in one place and not in another, each with the cells of both. Such an account has the mark. */
  readonly markedInPart: readonly { readonly number: number; readonly withMark: readonly string[]; readonly without: readonly string[] }[];
  /** The numbers whose row the operator chose, with the other rows that hold the number. What they say of it is left out, and another account in them is not. `marked` is whether the account has the mark for K2, which the chosen row says alone, and `otherMark` the cells of the other rows that say another thing. */
  readonly chosen: readonly { readonly number: number; readonly row: number; readonly leftOut: readonly number[]; readonly marked: boolean; readonly otherMark: readonly string[] }[];
}

/** The cells of a row that hold something, by their column. */
type Cells = SheetRow["cells"];

/** An account where it stands in the sheet. */
interface Place {
  readonly row: number;
  /** The cell of its number. */
  readonly cell: string;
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

/** An account: four digits with no zero first, which a number cell would lose, and a # when it is not for K2. White space around it is no part of it. */
const ACCOUNT = /^([1-9][0-9]{3})(\s*#)?$/u;
const GROUP = /^[0-9]{2}$/u;

const DESCRIPTION = accountDescription();

/** A character that is no plain printable one. Many of them do not show, such as the zero-width space, which a text that was copied from a web page may hold. */
const NOT_PLAIN = /[^\x20-\x7E]/gu;

/**
 * The most characters of a text that a Map finds by all of them. V8 gives a
 * longer one a hash of its length alone, so a Map would compare it with every
 * other of that length: a file of 1 MB can hold thousands of them, and name
 * one in each of its cells.
 */
const HASHED_WHOLE = 16_383;

/** The texts that start with the pieces that lead here: the answer for the one that ends here, and where each next piece leads. */
interface Seen<T> {
  known?: { readonly answer: T };
  readonly next: Map<string, Seen<T>>;
}

/** `look`, which is done once for each text: many cells of a file may share one long text. A text is found by its pieces, of which one that a cell can hold has at most three. */
function onceEach<T>(look: (text: string) => T): (text: string) => T {
  const seen: Seen<T> = { next: new Map() };
  return (text) => {
    let at = seen;
    for (let from = 0; from < text.length; from += HASHED_WHOLE) {
      const piece = text.slice(from, from + HASHED_WHOLE);
      const next = at.next.get(piece) ?? { next: new Map() };
      at.next.set(piece, next);
      at = next;
    }
    at.known ??= { answer: look(text) };
    return at.known.answer;
  };
}

/** A name with one space in place of each run of white space that holds a line break. Its other spaces stay as they are. */
function onOneLine(name: string): string {
  return name.replace(/\s+/gu, (space) => (/[\r\n]/u.test(space) ? " " : space));
}

/** An account's name as the chart has it, and what is wrong with it. Each fault is the end of a sentence that starts with the cell, as " is missing.": many cells may share the name. */
interface ReadName {
  readonly description: string;
  readonly faults: readonly string[];
}

function readName(name: string): ReadName {
  const description = onOneLine(name);
  const { error } = DESCRIPTION.safeParse(description, { reportInput: true });
  return { description, faults: error === undefined ? [] : faultsOf(error, () => "") };
}

/** An account's digits and whether it has the mark for K2, or why the text is no account, as the end of such a sentence. */
type ReadNumber = { readonly digits: string; readonly marked: boolean } | { readonly fault: string };

function readNumber(text: string): ReadNumber {
  const [, digits, mark] = ACCOUNT.exec(text.trim()) ?? [];
  if (digits !== undefined) {
    return { digits, marked: mark !== undefined };
  }
  // The number that a spreadsheet program shows, when what is wrong with it does not show. Then the operator is told what it is.
  const shown = text.replace(NOT_PLAIN, "").trim();
  const count = shown === text.trim() ? undefined : ACCOUNT.test(shown) ? "four" : GROUP.test(shown) ? "two" : undefined;
  return {
    fault:
      count === undefined
        ? " is no account: four digits, the first not 0, with or without a # after them."
        : ` is no account: it holds ${firstInWords([...new Set(text.match(NOT_PLAIN))].map(codePointOf))} beside its ${count} digits. Type the number again.`,
  };
}

/** The questions that the reader asks of a cell's text, each asked once for each text. */
function looks() {
  return {
    /** Whether the text is nothing: only white space. */
    isBlank: onceEach((text) => text.trim() === ""),
    /** Whether the text is that of an account group: two digits. */
    isGroup: onceEach((text) => GROUP.test(text.trim())),
    account: onceEach(readNumber),
    name: onceEach(readName),
  };
}

type Looks = ReturnType<typeof looks>;

/** A row, with the cells of it that hold something. */
interface FilledRow {
  readonly number: number;
  readonly cells: Cells;
  /** Whether it is the row of an account group: two digits in A. */
  readonly isGroup: boolean;
}

function filled({ number, cells }: SheetRow, { isBlank, isGroup }: Looks): FilledRow {
  return {
    number,
    cells: new Map([...cells].filter(([, value]) => typeof value === "number" || !isBlank(value))),
    isGroup: isGroup(String(cells.get("A") ?? "")),
  };
}

/** The account in two cells of a row, or what is wrong with them; nothing when both are empty. */
function placeIn(row: number, cells: Cells, [numberColumn, nameColumn]: (typeof PAIRS)[number], look: Looks): (Place | string)[] {
  const numberCell = `${numberColumn}${String(row)}`;
  const nameCell = `${nameColumn}${String(row)}`;
  const [value, name] = [cells.get(numberColumn), cells.get(nameColumn)];
  if (value === undefined) {
    return name === undefined ? [] : [`Cell ${nameCell} holds something, and cell ${numberCell} no account.`];
  }
  const account = look.account(String(value));
  if ("fault" in account) {
    return [`Cell ${numberCell}${account.fault}`];
  }
  if (name === undefined) {
    return [`Cell ${numberCell} holds an account, and cell ${nameCell} no name.`];
  }
  if (typeof name === "number") {
    return [`Cell ${nameCell} is a number, and no name.`];
  }
  const { digits, marked } = account;
  const { description, faults } = look.name(name);
  if (faults.length > 0) {
    return faults.map((words) => `Cell ${nameCell} (account ${digits})${words}`);
  }
  return [{ row, cell: numberCell, number: Number(digits), notForK2: marked, description, joined: description !== name }];
}

/** Whether a row holds an account with a text beside it, as a row of the chart does. A year beside a text looks the same, so it is no fault in a row above the first group. */
function holdsAccount({ cells }: FilledRow, { account }: Looks): boolean {
  return PAIRS.some(([number, name]) => "digits" in account(String(cells.get(number) ?? "")) && typeof cells.get(name) === "string");
}

/** "row 7", "the rows 7 and 8", "the rows 7, 8 and 9", and no more than the first ten. */
function rowsInWords(rows: readonly number[]): string {
  return `${rows.length === 1 ? "row" : "the rows"} ${firstInWords(rows)}`;
}

/** The rows of these places, each once. */
function rowsOf(places: readonly Place[]): readonly number[] {
  return [...new Set(places.map(({ row }) => row))];
}

/** The cells of these places that have the mark for K2, or that have it not. */
function cellsOf(places: readonly Place[], marked: boolean): readonly string[] {
  return places.filter(({ notForK2 }) => notForK2 === marked).map(({ cell }) => cell);
}

/** Whether these places of one number give it one name, once `look` has gone over each. */
function agree(places: readonly Place[], look = (name: string): string => name): boolean {
  return new Set(places.map(({ description }) => look(description))).size === 1;
}

/** A name without what a person does not see in it: how many spaces stand in a row, and of which kind, those first and last, and how a letter is written in Unicode. */
function asItLooks(name: string): string {
  return name.normalize("NFC").replace(/\s+/gu, " ").trim();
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
  const alike = agree(places, asItLooks) ? " The names look the same: they differ in their spaces, or in how a letter is written." : "";
  if (choices.length === 0) {
    return `Account ${String(number)} has different names within ${rowsInWords(rows)}, so no --use-row can choose.${alike} Correct it in the file.`;
  }
  if (chosen === undefined) {
    const ways = choices.map((row) => `${option}${String(row)}`);
    const [withMark, without] = [cellsOf(places, true), cellsOf(places, false)];
    const mark = withMark.length === 0 || without.length === 0 ? "" : ` The # for K2 stands in ${firstInWords(withMark)} and not in ${firstInWords(without)}, and the row that counts decides that too.`;
    return `Account ${String(number)} has different names in ${rowsInWords(rows)}.${alike}${mark} Say which row counts${ways.length > MOST_NAMED ? `, as in ${String(ways[0])}` : `: ${ways.join(" or ")}`}.`;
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

/** The accounts of a row from the first group on, and what is wrong with it. */
function readRow({ number, cells, isGroup }: FilledRow, look: Looks): (Place | string)[] {
  const others = (columns: ReadonlySet<string>, words: string): string[] => [...cells.keys()].filter((column) => !columns.has(column)).map((column) => `Cell ${column}${String(number)} ${words}`);
  if (isGroup) {
    return others(new Set(PAIRS[0]), "holds something, and its row is an account group.");
  }
  return [...others(new Set(PAIRS.flat()), "is outside the chart's columns, A to D."), ...PAIRS.flatMap((pair) => placeIn(number, cells, pair, look))];
}

/**
 * The chart in the rows of the publisher's spreadsheet, or a ChartFileRefusal
 * with everything that is wrong. `useRows` gives the row that counts for a
 * number that stands in several rows with different names (--use-row).
 */
export function readChartRows(sheet: readonly SheetRow[], useRows: ReadonlyMap<number, number>): SpreadsheetChart {
  const look = looks();
  const rows = sheet.map((row) => filled(row, look)).filter(({ cells }) => cells.size > 0);
  const first = rows.findIndex(({ isGroup }) => isGroup);
  if (first === -1) {
    throw new ChartFileRefusal(["The sheet has no account group, a row with two digits in column A. So it is not laid out as the publisher's chart."]);
  }
  const [head, body] = [rows.slice(0, first), rows.slice(first)];
  const read = body.flatMap((row) => readRow(row, look));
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
  // The places that count: all of a number's, or those in the row that the operator chose. The others are left out.
  const kept = numbers.map(({ number, places: all, chosen }) => {
    const counts = ({ row }: Place): boolean => chosen === undefined || row === chosen;
    const places = all.filter(counts);
    return { number, chosen, places, leftOut: all.filter((place) => !counts(place)), marked: places.some(({ notForK2 }) => notForK2) };
  });
  return {
    accounts: kept.flatMap(({ number, places, marked }) => places.slice(0, 1).map(({ description }) => ({ number, description, active: true, sru: null, vatCode: null, notForK2: marked }))),
    head: head.map(({ number }) => number),
    accountsInHead: head.filter((row) => holdsAccount(row, look)).map(({ number }) => number),
    groups: body.filter(({ isGroup }) => isGroup).map(({ number }) => number),
    joined: kept.flatMap(({ places }) => places.filter(({ joined }) => joined).map(({ number, row }) => ({ number, row }))),
    repeated: kept.filter(({ places, chosen }) => places.length > 1 && chosen === undefined).map(({ number, places }) => ({ number, rows: rowsOf(places) })),
    markedInPart: kept
      .map(({ number, places }) => ({ number, withMark: cellsOf(places, true), without: cellsOf(places, false) }))
      .filter(({ withMark, without }) => withMark.length > 0 && without.length > 0),
    chosen: kept.flatMap(({ number, chosen, leftOut, marked }) => (chosen === undefined ? [] : [{ number, row: chosen, leftOut: rowsOf(leftOut), marked, otherMark: cellsOf(leftOut, !marked) }])),
  };
}
