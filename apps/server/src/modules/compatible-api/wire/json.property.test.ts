// SPDX-License-Identifier: AGPL-3.0-only

// The writer and a standard JSON reader agree on every text (issue #14, W3):
// any text, astral characters and lone surrogates among them, as a value and
// as a key, comes back unchanged through JSON.parse. And the written text is
// all ASCII, with no / left bare. The slash is the one printable ASCII
// character that the writer itself changes, and the backslash is what it
// writes before one. A random text from all of Unicode almost never holds
// either, so each text here mixes both in.

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { wireText } from "./json.ts";

/** Text of `unit`, where one unit in three is a slash or a backslash. */
const slashed = (unit: fc.Arbitrary<string>): fc.Arbitrary<string> =>
  fc.string({ unit: fc.oneof({ weight: 2, arbitrary: unit }, { weight: 1, arbitrary: fc.constantFrom("/", "\\") }) });

/** Text of any characters, most of them astral, with no lone surrogate. */
const anyText = slashed(fc.string({ unit: "binary", minLength: 1, maxLength: 1 }));

/** Text of any UTF-16 code units, as JavaScript holds it, lone surrogates among them. */
const anyUnits = slashed(fc.integer({ min: 0, max: 0xffff }).map((unit) => String.fromCharCode(unit)));

describe("wireText and JSON.parse", () => {
  it("give back every text as a value and as a key", async () => {
    await fc.assert(
      fc.property(fc.oneof(anyText, anyUnits), fc.oneof(anyText, anyUnits), (key, value) => {
        const written = wireText({ [key]: value, list: [value] });
        expect(JSON.parse(written)).toEqual({ [key]: value, list: [value] });
      }),
      { numRuns: 2000 },
    );
  });

  it("write only printable ASCII, with every / escaped", async () => {
    await fc.assert(
      fc.property(fc.oneof(anyText, anyUnits), (value) => {
        const written = wireText(value);
        expect(written).toMatch(/^[\x20-\x7e]*$/);
        expect(written.replaceAll("\\\\", "")).not.toMatch(/(^|[^\\])\//);
      }),
      { numRuns: 2000 },
    );
  });
});
