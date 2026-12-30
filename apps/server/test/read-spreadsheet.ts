// SPDX-License-Identifier: AGPL-3.0-only

// A program that reads one spreadsheet from its standard input and prints
// what has it refused, for a test that gives it little memory
// (../src/spreadsheet.test.ts). Node.js ends a program that needs more, and
// a test that ran in it would end with it.

import { buffer } from "node:stream/consumers";
import { ChartFileRefusal } from "../src/chart-file.ts";
import { readSpreadsheet } from "../src/spreadsheet.ts";

function answer(file: Buffer): string {
  try {
    readSpreadsheet(file);
  } catch (error) {
    if (error instanceof ChartFileRefusal) {
      return error.message;
    }
    throw error;
  }
  return "taken";
}

process.stdout.write(answer(await buffer(process.stdin)));
