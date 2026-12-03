// SPDX-License-Identifier: AGPL-3.0-only

// The table of ISO 4217's minor units holds each code once, as ISO 4217
// writes it, in order, so a code added twice or out of place shows.

import { describe, expect, it } from "vitest";
import { CODES_BY_MINOR_UNIT, MINOR_UNITS } from "./iso-4217.ts";

describe("the minor units of ISO 4217", () => {
  const lists = Object.values(CODES_BY_MINOR_UNIT);

  it("hold each code once", () => {
    expect(lists.reduce((sum, codes) => sum + codes.length, 0)).toBe(MINOR_UNITS.size);
  });

  it("hold codes of three capital letters, each list in order", () => {
    for (const codes of lists) {
      expect(codes.every((code) => /^[A-Z]{3}$/u.test(code))).toBe(true);
      expect(codes).toEqual([...codes].sort());
    }
  });

  it("give each code the decimals of its list", () => {
    expect(MINOR_UNITS.get("JPY")).toBe(0);
    expect(MINOR_UNITS.get("SEK")).toBe(2);
    expect(MINOR_UNITS.get("TND")).toBe(3);
    expect(MINOR_UNITS.get("UYW")).toBe(4);
  });
});
