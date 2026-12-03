// SPDX-License-Identifier: AGPL-3.0-only

import Color from "colorjs.io";
import { describe, expect, it } from "vitest";
import { ColourError, blendOver, contrastRatio, formatOklch, oklchOf, parseOklch, relativeLuminance, srgbOf, type Rgb } from "./colour.ts";

/** colorjs.io's sRGB of an oklch text, clipped channel by channel as browsers and axe do. */
function oracle(text: string): Rgb {
  const [r, g, b] = new Color(text).to("srgb").toGamut({ method: "clip" }).coords;
  return [Number(r), Number(g), Number(b)];
}

/** A grey whose relative luminance is `y`, as gamma-encoded sRGB. */
function greyOf(y: number): Rgb {
  const v = y <= 0.04045 / 12.92 ? y * 12.92 : 1.055 * y ** (1 / 2.4) - 0.055;
  return [v, v, v];
}

const WHITE: Rgb = [1, 1, 1];
const BLACK: Rgb = [0, 0, 0];

describe("parseOklch and formatOklch", () => {
  it("reads the forms that shadcn's token values take", () => {
    expect(parseOklch("oklch(0.145 0 0)")).toEqual({ l: 0.145, c: 0, h: 0, alpha: 1 });
    expect(parseOklch("oklch(0.577 0.245 27.325)")).toEqual({ l: 0.577, c: 0.245, h: 27.325, alpha: 1 });
    expect(parseOklch("oklch(1 0 0 / 10%)")).toEqual({ l: 1, c: 0, h: 0, alpha: 0.1 });
    expect(parseOklch("oklch(1 0 0 / 0.5)")).toEqual({ l: 1, c: 0, h: 0, alpha: 0.5 });
  });

  it.each(["", "oklch(0.5 0 0", "oklch(0.5, 0, 0)", "rgb(0 0 0)", "oklch(0.5 0)", "oklch(1.5 0 0)", "oklch(-0.1 0 0)", "oklch(0.5 -0.1 0)", "oklch(0.5 0 0 / 120%)", "oklch(0.5 0 0 / x)", "oklch(a b c)", "oklch(50% 0 0)", "url(x)", "red;}"])(
    "refuses %j",
    (text) => {
      expect(() => parseOklch(text)).toThrow(ColourError);
    },
  );

  it("writes a colour back with at most four decimals, and its alpha only when it is below one", () => {
    expect(formatOklch({ l: 0.145, c: 0, h: 0, alpha: 1 })).toBe("oklch(0.145 0 0)");
    expect(formatOklch({ l: 0.123456, c: 0.2, h: 27.32549, alpha: 1 })).toBe("oklch(0.1235 0.2 27.3255)");
    expect(formatOklch({ l: 1, c: 0, h: 0, alpha: 0.15 })).toBe("oklch(1 0 0 / 15%)");
    expect(parseOklch(formatOklch(parseOklch("oklch(0.704 0.191 22.216)")))).toEqual(parseOklch("oklch(0.704 0.191 22.216)"));
  });
});

describe("srgbOf", () => {
  it.each(["oklch(0.145 0 0)", "oklch(0.985 0 0)", "oklch(0.577 0.245 27.325)", "oklch(0.488 0.243 264.376)", "oklch(0.852 0.199 91.936)", "oklch(0.553 0.013 58.071)"])(
    "gives %s as colorjs.io does, each channel within 1e-9",
    (text) => {
      const ours = srgbOf(parseOklch(text));
      const theirs = oracle(text);
      for (const [index, channel] of ours.entries()) {
        expect(Math.abs(channel - (theirs[index] ?? Number.NaN))).toBeLessThan(1e-9);
      }
    },
  );

  it("clips each channel of a colour outside the gamut to 0..1, as browsers do", () => {
    const text = "oklch(0.7 0.4 140)";
    const ours = srgbOf(parseOklch(text));
    expect(ours.some((channel) => channel === 0 || channel === 1)).toBe(true);
    for (const [index, channel] of ours.entries()) {
      expect(channel).toBeGreaterThanOrEqual(0);
      expect(channel).toBeLessThanOrEqual(1);
      expect(Math.abs(channel - (oracle(text)[index] ?? Number.NaN))).toBeLessThan(1e-9);
    }
  });

  it("ignores the alpha: blendOver uses it", () => {
    expect(srgbOf(parseOklch("oklch(1 0 0 / 15%)"))).toEqual(srgbOf(parseOklch("oklch(1 0 0)")));
  });
});

describe("oklchOf", () => {
  it.each([
    [[1, 1, 1]],
    [[0, 0, 0]],
    [[0.5, 0.5, 0.5]],
    [[0.9, 0.2, 0.1]],
    [[0.1, 0.4, 0.85]],
    [[0.97, 0.93, 0.92]],
  ] as const)("gives the oklch colour of the sRGB colour %j, as colorjs.io does", (rgb) => {
    const ours = oklchOf(rgb);
    const [l, c, h] = new Color("srgb", [...rgb]).to("oklch").coords.map((coord) => coord ?? 0);
    expect(Math.abs(ours.l - (l ?? Number.NaN))).toBeLessThan(1e-9);
    expect(Math.abs(ours.c - (c ?? Number.NaN))).toBeLessThan(1e-9);
    if (ours.c > 1e-4) {
      expect(Math.abs(ours.h - (h ?? Number.NaN))).toBeLessThan(1e-6);
    }
    expect(ours.alpha).toBe(1);
  });

  it("gives a grey no chroma and the hue 0, and a hue from 0 to 360", () => {
    expect(oklchOf([0.5, 0.5, 0.5]).h).toBe(0);
    expect(oklchOf([0.5, 0.5, 0.5]).c).toBeLessThan(1e-7);
    const blue = oklchOf([0.1, 0.4, 0.85]);
    expect(blue.h).toBeGreaterThan(0);
    expect(blue.h).toBeLessThan(360);
    expect(oklchOf([0.9, 0.2, 0.5]).h).toBeLessThan(360);
  });

  it("gives back, through srgbOf, the sRGB colour it was given", () => {
    const back = srgbOf(oklchOf([0.9, 0.2, 0.1]));
    expect(back[0]).toBeCloseTo(0.9, 9);
    expect(back[1]).toBeCloseTo(0.2, 9);
    expect(back[2]).toBeCloseTo(0.1, 9);
  });
});

describe("blendOver", () => {
  it("blends a translucent colour with what is behind it in gamma-encoded sRGB, as browsers and axe do", () => {
    const behind = srgbOf(parseOklch("oklch(0.145 0 0)"));
    const blended = blendOver(parseOklch("oklch(1 0 0 / 15%)"), behind);
    for (const [index, channel] of blended.entries()) {
      expect(channel).toBeCloseTo(0.15 * 1 + 0.85 * (behind[index] ?? Number.NaN), 12);
    }
  });

  it("gives an opaque colour as it is", () => {
    expect(blendOver(parseOklch("oklch(0.5 0.1 200)"), WHITE)).toEqual(srgbOf(parseOklch("oklch(0.5 0.1 200)")));
  });
});

describe("contrastRatio", () => {
  it("gives 21 for white on black, and 1 for a colour on itself", () => {
    expect(contrastRatio(WHITE, BLACK)).toBe(21);
    expect(contrastRatio(BLACK, WHITE)).toBe(21);
    expect(contrastRatio(greyOf(0.3), greyOf(0.3))).toBe(1);
  });

  it("uses WCAG 2.2's luminance: the coefficients 0.2126, 0.7152 and 0.0722, and 0.04045 as the linear part's end", () => {
    expect(relativeLuminance([1, 0, 0])).toBeCloseTo(0.2126, 15);
    expect(relativeLuminance([0, 1, 0])).toBeCloseTo(0.7152, 15);
    expect(relativeLuminance([0, 0, 1])).toBeCloseTo(0.0722, 15);
    expect(relativeLuminance([0.04045, 0.04045, 0.04045])).toBeCloseTo(0.04045 / 12.92, 15);
    expect(relativeLuminance([0.5, 0.5, 0.5])).toBeCloseTo(((0.5 + 0.055) / 1.055) ** 2.4, 15);
  });

  it("is unrounded, so a pair at 4.4999 is below 4.5 and one at 4.5 is not", () => {
    const at = (ratio: number): number => contrastRatio(WHITE, greyOf(1.05 / ratio - 0.05));
    expect(at(4.4999)).toBeLessThan(4.5);
    expect(at(4.4999)).toBeCloseTo(4.4999, 9);
    expect(at(4.5)).toBeCloseTo(4.5, 9);
    expect(at(4.5001)).toBeGreaterThan(4.5);
  });
});
