// SPDX-License-Identifier: AGPL-3.0-only

// What the readers of the command's arguments (account-chart-arguments.ts)
// and of a chart's file share (account-chart-format.ts for the template
// format, spreadsheet.ts for a spreadsheet): how large a file they take, and
// how they refuse one.

import { closeSync, openSync, readSync } from "node:fs";

/** The most bytes of a file that the command reads: 5 MB. A chart of a thousand accounts is far below 1 MB. */
export const MOST_FILE_BYTES = 5_000_000;

/** The most problems that the command prints. A file of another kind may have tens of thousands. */
export const MOST_PROBLEMS = 100;

/**
 * A file, or an argument of the command, that is refused, with everything that
 * is wrong with it, each in a sentence with its place. The sentences are
 * printed, and logs are copied. So none of them holds a text of the file or
 * of an argument: no account's name, and no character that could make a
 * terminal show something else. A character that a name may not hold, or
 * that stands beside the digits of an account's number, is given by its
 * number in Unicode.
 */
export class ChartFileRefusal extends Error {
  /** All of them. The message has the first MOST_PROBLEMS: a wrong file may have a million, and nothing prints more. */
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(problems.slice(0, MOST_PROBLEMS).join("\n"));
    this.name = "ChartFileRefusal";
    this.problems = problems;
  }
}

/** Reads a file of the disk, and of a larger one than the command takes only one byte more than that: enough for checkFileSize to refuse it, and never a wrong file of gigabytes in memory. */
export function readChartFile(path: string): Buffer {
  const file = openSync(path, "r");
  try {
    const bytes = Buffer.alloc(MOST_FILE_BYTES + 1);
    let length = 0;
    let read: number;
    do {
      read = readSync(file, bytes, length, bytes.length - length, null);
      length += read;
    } while (read > 0 && length < bytes.length);
    return bytes.subarray(0, length);
  } finally {
    closeSync(file);
  }
}

/** Refuses a file of more than MOST_FILE_BYTES. `name` starts the sentence about it. */
export function checkFileSize(file: Uint8Array, name = "The file"): void {
  if (file.byteLength > MOST_FILE_BYTES) {
    throw new ChartFileRefusal([`${name} is larger than ${String(MOST_FILE_BYTES / 1_000_000)} MB.`]);
  }
}
