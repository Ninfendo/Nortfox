// SPDX-License-Identifier: AGPL-3.0-only

// The writer and a standard JSON reader agree on every text (issue #14, W3):
// any text, astral characters and lone surrogates among them, as a value and
// as a key, comes back unchanged through JSON.parse. And the written text is
// all ASCII, with no / left bare.

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { wireText } from "./json.ts";

/** Any text of UTF-16 code units, lone surrogates included. */
const anyText = fc.string({ unit: "binary" });

/** Any text, as JavaScript holds it: astral characters and lone surrogates alike. */
const anyUnits = fc.string({ unit: fc.integer({ min: 0, max: 0xffff }).map((unit) => String.fromCharCode(unit)) });

describe("wireText and JSON.parse", () => {
  it("give back every text as a value and as a key", () => {
    fc.assert(
      fc.property(fc.oneof(anyText, anyUnits), fc.oneof(anyText, anyUnits), (key, value) => {
        const written = wireText({ [key]: value, list: [value] });
        expect(JSON.parse(written)).toEqual({ [key]: value, list: [value] });
      }),
      { numRuns: 2000 },
    );
  });

  it("write only printable ASCII, with every / escaped", () => {
    fc.assert(
      fc.property(fc.oneof(anyText, anyUnits), (value) => {
        const written = wireText(value);
        expect(written).toMatch(/^[\x20-\x7e]*$/);
        expect(written.replaceAll("\\\\", "")).not.toMatch(/(^|[^\\])\//);
      }),
      { numRuns: 2000 },
    );
  });
});
