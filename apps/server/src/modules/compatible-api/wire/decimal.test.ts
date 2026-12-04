// SPDX-License-Identifier: AGPL-3.0-only

// The writer's half of the exact decimal (plan 2.10): its text is the
// shortest form of its value, with no trailing zero and no exponent, as the
// established API writes an amount (issue #14, W3 and B2). Part 2 of the
// slice adds the reader's half.

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ExactDecimal } from "./decimal.ts";

describe("ExactDecimal.toJSONText", () => {
  it.each([
    [12500n, 2, "125"],
    [20050n, 2, "200.5"],
    [10013n, 2, "100.13"],
    [125n, 0, "125"],
    [1n, 3, "0.001"],
    [-1n, 3, "-0.001"],
    [-12340n, 2, "-123.4"],
    [0n, 0, "0"],
    [0n, 5, "0"],
    [1000n, 0, "1000"],
    [1234567890123456789n, 2, "12345678901234567.89"],
    [10123456789012345678n, 18, "10.123456789012345678"],
  ])("writes %s × 10^-%i as %s", (unscaled, scale, text) => {
    expect(ExactDecimal.of(unscaled, scale).toJSONText()).toBe(text);
  });

  it("gives a text that a JSON reader reads as a number of the same value, with no trailing zero and no exponent", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: -(10n ** 30n), max: 10n ** 30n }), fc.integer({ min: 0, max: 30 }), (unscaled, scale) => {
        const text = ExactDecimal.of(unscaled, scale).toJSONText();
        expect(text).toMatch(/^-?(0|[1-9][0-9]*)(\.[0-9]*[1-9])?$/);
        expect(text).not.toBe("-0");
        const [whole = "", fraction = ""] = text.replace("-", "").split(".");
        const back = BigInt(whole + fraction) * 10n ** BigInt(scale - fraction.length);
        expect(text.startsWith("-") ? -back : back).toBe(unscaled);
      }),
    );
  });
});

describe("ExactDecimal.of", () => {
  it.each([-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY])("refuses the scale %s", (scale) => {
    expect(() => ExactDecimal.of(1n, scale)).toThrow(`An exact decimal's scale is a whole number of places, 0 or more, not ${String(scale)}.`);
  });

  it("keeps the digits and the scale it was given", () => {
    expect(ExactDecimal.of(-500n, 2)).toMatchObject({ unscaled: -500n, scale: 2 });
  });
});
