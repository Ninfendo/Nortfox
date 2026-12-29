// SPDX-License-Identifier: AGPL-3.0-only

// What the two readers of a chart's file share (account-chart-format.ts for
// the template format, spreadsheet.ts for a spreadsheet): how large a file
// they take, and how they refuse one.

/** The most bytes of a file that the command reads: 5 MB. A chart of a thousand accounts is far below 1 MB. */
export const MOST_FILE_BYTES = 5_000_000;

/**
 * A file that is refused, with everything that is wrong with it, each in a
 * sentence with its place. The sentences are printed, and logs are copied. So
 * none of them holds a text of the file: no account's name, and no character
 * that could make a terminal show something else.
 */
export class ChartFileRefusal extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(problems.join("\n"));
    this.name = "ChartFileRefusal";
    this.problems = problems;
  }
}

/** Refuses a file of more than MOST_FILE_BYTES. */
export function checkFileSize(file: Uint8Array): void {
  if (file.byteLength > MOST_FILE_BYTES) {
    throw new ChartFileRefusal([`The file is larger than ${String(MOST_FILE_BYTES / 1_000_000)} MB.`]);
  }
}
