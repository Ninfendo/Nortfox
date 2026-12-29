// SPDX-License-Identifier: AGPL-3.0-only

// No publisher's account chart is in the repository, in any form
// (reference-data/bas-chart.md; slice 3a's issue, decided 1). The BAS chart
// is not free to pass on, so each install loads the publisher's file itself.
// The guard refuses a file
//
// - that is a spreadsheet, a table or a PDF by its ending, the forms that a
//   chart comes in;
// - that is JSON and holds a chart template, an object with the template
//   format's name (reference-data/README.md), but the one made-up chart;
// - that holds more than 200 different whole numbers from 1000 to 8999, the
//   BAS chart's account numbers, each one standing alone. So it finds a chart
//   that is pasted as text: a list, a table, rows of SQL, code, one string
//   with its line breaks and tabs written as escapes, or the numbers with no
//   names. A number with a letter or another digit right beside it does not
//   count. The publisher's chart has more than a thousand. The made-up chart
//   is held to this too, so its file never comes to hold a real one.
//
// It reads a file as UTF-8. The digits are the same bytes in the encodings of
// a CSV file, and the fixture guard refuses every binary file, such as a
// spreadsheet under another name.

/** The one account chart of the repository, made up for the tests. */
export const MADE_UP_CHART = "reference-data/account-charts/made-up.json";

/** The endings of a spreadsheet, a table and a PDF. */
const CHART_FILE = /\.(?:csv|numbers|ods|pdf|tsv|xls|xlsb|xlsm|xlsx)$/i;

/** The name of the template format, whatever its version. */
const TEMPLATE_FORMAT = "nortfox-account-chart/";

/** The most different numbers that could be accounts in one file. The 133 of the VAT code map are the most that a file of the repository needs. */
export const MOST_NUMBERS = 200;

/** A whole number from 1000 to 8999 that stands alone: in no word, no longer number and after no decimal point. The escape of a line break or a tab before it, such as \n, is no word. */
const ACCOUNT_NUMBER = /(?<=^|[^\p{L}\p{N}.]|\\[nrt])[1-8]\d{3}(?![\p{L}\p{N}])/gu;

/** The files that hold many such numbers which are no accounts, each with the reason. */
export const NUMBER_LISTS: ReadonlyMap<string, string> = new Map([["scripts/names/entities.txt", "It holds the code points of HTML's named characters, in hex."]]);

/** Whether `value`, or a part of it, is a chart template. */
function holdsTemplate(value: unknown): boolean {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  if ("format" in value && typeof value.format === "string" && value.format.startsWith(TEMPLATE_FORMAT)) {
    return true;
  }
  return Object.values(value).some(holdsTemplate);
}

/** What a text holds as JSON, or undefined for a text that is none. */
function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text.replace(/^\u{FEFF}/u, ""));
  } catch {
    return undefined;
  }
}

/** Why the file at `path` may not be in the repository, or undefined. */
export function chartFileProblem(path: string, file: Buffer): string | undefined {
  if (CHART_FILE.test(path)) {
    return "is a spreadsheet, a table or a PDF, the forms that a publisher's chart comes in";
  }
  const text = file.toString("utf8");
  if (path !== MADE_UP_CHART && holdsTemplate(jsonOf(text))) {
    return "holds a chart template (the format nortfox-account-chart)";
  }
  if (!NUMBER_LISTS.has(path) && new Set(text.match(ACCOUNT_NUMBER)).size > MOST_NUMBERS) {
    return `holds more than ${String(MOST_NUMBERS)} different numbers from 1000 to 8999, as an account chart does`;
  }
  return undefined;
}
