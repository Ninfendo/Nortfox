// SPDX-License-Identifier: AGPL-3.0-only

// Any table of made-up cells that the test's writer writes comes back the
// same from the reader, however its texts are written and packed.

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { entriesOf, partsOf, zipOf, type Row } from "../test/spreadsheet.ts";
import { readSpreadsheet } from "./spreadsheet.ts";

/** A character that XML can hold, those that it escapes and breaks lines with drawn more often. */
const character = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom("&", "<", ">", '"', "'", "\n", "\r", "\t", " ", "\u00A0", ";", "]", "#", "_", "x") },
  { weight: 3, arbitrary: fc.string({ unit: "grapheme", minLength: 1, maxLength: 1 }) },
  { weight: 1, arbitrary: fc.string({ unit: "binary", minLength: 1, maxLength: 1 }).filter((text) => !/[\p{Cc}\uFFFE\uFFFF]/u.test(text)) },
);

/** A text of a cell, but for one that holds the spreadsheet's own escape, which the reader refuses. */
const text = fc
  .array(character, { maxLength: 12 })
  .map((parts) => parts.join(""))
  .filter((joined) => !/_x[0-9A-Fa-f]{4}_/.test(joined));

/** A number that a cell can hold. Its text has no -0. */
const number = fc.oneof(fc.integer({ min: 1, max: 9999 }), fc.double({ noNaN: true, noDefaultInfinity: true }).map((value) => (value === 0 ? 0 : value)));

const COLUMNS = ["A", "B", "C", "D", "E", "Z", "AA", "AZ", "BA"] as const;

/** A row's cells, in the order of the columns. */
const cells = fc.subarray([...COLUMNS]).chain((columns) => fc.tuple(...columns.map((column) => fc.tuple(fc.constant(column), fc.oneof(text, number)))).map((pairs) => Object.fromEntries(pairs)));

/** Rows in order, with gaps between their numbers. */
const rows: fc.Arbitrary<Row[]> = fc.array(fc.tuple(fc.integer({ min: 1, max: 5 }), cells), { maxLength: 12 }).map((steps) => {
  let row = 0;
  return steps.map(([step, values]) => {
    row += step;
    return { row, cells: values };
  });
});

const writing = fc.record({ inline: fc.boolean(), runs: fc.boolean(), stored: fc.boolean() });

describe("any table of texts and numbers", () => {
  it("comes back from its spreadsheet as it was written", async () => {
    await fc.assert(
      fc.property(rows, writing, (table, { stored, ...how }) => {
        const file = zipOf(entriesOf(partsOf(table, how)).map((entry) => ({ ...entry, stored })));
        const read = readSpreadsheet(file).map((row) => ({ row: row.number, cells: Object.fromEntries(row.cells) }));
        expect(read).toEqual(table);
      }),
      { numRuns: 500 },
    );
    // Five hundred spreadsheets are written and read, which a busy computer needs about Vitest's five seconds for.
  }, 60_000);
});
