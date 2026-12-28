// SPDX-License-Identifier: AGPL-3.0-only

// The exact decimal reads back every decimal within the bounds of plan D51
// exactly (issue #14, B1; plan 2.10), in each form that the JSON grammar
// gives it: plainly, with zeros added before and after, and with an
// exponent. A float would change many of them.

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ExactDecimal } from "./decimal.ts";

/** A decimal within the bounds: at most 34 significant digits, none more than 34 places from the point. */
const decimals = fc
  .record({
    negative: fc.boolean(),
    digits: fc.bigInt({ min: 1n, max: 10n ** 20n - 1n }),
    scale: fc.integer({ min: 0, max: 14 }),
  })
  .map(({ negative, digits, scale }) => ExactDecimal.of(negative ? -digits : digits, scale));

/** The value's digits and the places after its point, with no trailing zero. */
function canonical(decimal: ExactDecimal): string {
  return decimal.toJSONText();
}

describe("ExactDecimal.parse reads back each decimal", () => {
  it("in its shortest text, and with zeros after its point", async () => {
    await fc.assert(
      fc.property(decimals, fc.integer({ min: 0, max: 5 }), (decimal, zeros) => {
        const text = canonical(decimal);
        expect(ExactDecimal.parse(text)?.toJSONText()).toBe(text);
        const padded = text.includes(".") ? `${text}${"0".repeat(zeros)}` : zeros === 0 ? text : `${text}.${"0".repeat(zeros)}`;
        expect(ExactDecimal.parse(padded)?.toJSONText()).toBe(text);
      }),
    );
  });

  it("with an exponent: as its digits with zeros added, and in scientific form", async () => {
    await fc.assert(
      fc.property(decimals, fc.integer({ min: 0, max: 5 }), fc.constantFrom("e", "E"), (decimal, zeros, letter) => {
        const { unscaled, scale } = decimal;
        const sign = unscaled < 0n ? "-" : "";
        const digits = (unscaled < 0n ? -unscaled : unscaled).toString();
        // digits × 10^-scale, with zeros added to the digits and as many taken off the exponent.
        const plain = `${sign}${digits}${"0".repeat(zeros)}${letter}${String(-(scale + zeros))}`;
        expect(ExactDecimal.parse(plain)?.toJSONText()).toBe(canonical(decimal));
        // One digit before the point, the rest after it.
        const scientific = `${sign}${digits.slice(0, 1)}.${digits.slice(1) || "0"}${letter}${String(digits.length - 1 - scale)}`;
        expect(ExactDecimal.parse(scientific)?.toJSONText()).toBe(canonical(decimal));
      }),
    );
  });

  it("and keeps the value that a float would round", () => {
    expect(ExactDecimal.parse("0.1")?.toJSONText()).toBe("0.1");
    expect(Number("12345678901234567.89").toString()).not.toBe("12345678901234567.89");
    expect(ExactDecimal.parse("12345678901234567.89")?.toJSONText()).toBe("12345678901234567.89");
    expect(Number("10.123456789012345678").toString()).not.toBe("10.123456789012345678");
    expect(ExactDecimal.parse("10.123456789012345678")?.toJSONText()).toBe("10.123456789012345678");
  });
});
