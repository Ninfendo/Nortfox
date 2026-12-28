// SPDX-License-Identifier: AGPL-3.0-only

import Color from "colorjs.io";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { contrastRatio, formatOklch, parseOklch, srgbOf, type Oklch } from "./colour.ts";

const colour: fc.Arbitrary<Oklch> = fc.record({
  l: fc.double({ min: 0, max: 1, noNaN: true }),
  c: fc.double({ min: 0, max: 0.4, noNaN: true }),
  h: fc.double({ min: 0, max: 360, maxExcluded: true, noNaN: true }),
  alpha: fc.constant(1),
});

/** WCAG 2.2's ratio, computed here from colorjs.io's clipped sRGB channels. colorjs.io's own contrast uses other coefficients and no clip. */
function oracleRatio(a: Oklch, b: Oklch): number {
  const luminance = (value: Oklch): number => {
    const [r, g, bl] = new Color("oklch", [value.l, value.c, value.h]).to("srgb").toGamut({ method: "clip" }).coords.map(Number);
    const linear = (channel = 0): number => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
    return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(bl);
  };
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe("contrastRatio, for any two colours", () => {
  it("is the same both ways, and from 1 to 21", async () => {
    await fc.assert(
      fc.property(colour, colour, (a, b) => {
        const ratio = contrastRatio(srgbOf(a), srgbOf(b));
        expect(ratio).toBe(contrastRatio(srgbOf(b), srgbOf(a)));
        expect(ratio).toBeGreaterThanOrEqual(1);
        expect(ratio).toBeLessThanOrEqual(21);
      }),
    );
  });

  it("equals, within 1e-9, WCAG's ratio of colorjs.io's clipped channels", async () => {
    await fc.assert(
      fc.property(colour, colour, (a, b) => {
        expect(Math.abs(contrastRatio(srgbOf(a), srgbOf(b)) - oracleRatio(a, b))).toBeLessThan(1e-9);
      }),
    );
  });

  it("reads back what formatOklch writes, to four decimals", async () => {
    await fc.assert(
      fc.property(colour, (value) => {
        const back = parseOklch(formatOklch(value));
        expect(Math.abs(back.l - value.l)).toBeLessThanOrEqual(0.00005 + 1e-12);
        expect(Math.abs(back.c - value.c)).toBeLessThanOrEqual(0.00005 + 1e-12);
      }),
    );
  });
});
