// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from "vitest";
import { contrastRatio, formatOklch, parseOklch, srgbOf } from "./colour.ts";
import { CONTRAST_PAIRS, MARGIN, TRANSLUCENT_MENU_ALPHA, adjustTokens, checkPairs, pairRatio } from "./contrast.ts";

/** Tokens in which every pair holds with room to spare: black text on white surfaces, and white text on black ones. */
const CLEAN: Readonly<Record<string, string>> = {
  background: "oklch(1 0 0)",
  foreground: "oklch(0 0 0)",
  card: "oklch(1 0 0)",
  "card-foreground": "oklch(0 0 0)",
  popover: "oklch(1 0 0)",
  "popover-foreground": "oklch(0 0 0)",
  secondary: "oklch(1 0 0)",
  "secondary-foreground": "oklch(0 0 0)",
  accent: "oklch(1 0 0)",
  "accent-foreground": "oklch(0 0 0)",
  muted: "oklch(1 0 0)",
  "muted-foreground": "oklch(0 0 0)",
  primary: "oklch(0 0 0)",
  "primary-foreground": "oklch(1 0 0)",
  input: "oklch(0 0 0)",
  ring: "oklch(0 0 0)",
  "chart-1": "oklch(0 0 0)",
  "chart-2": "oklch(0 0 0)",
  "chart-3": "oklch(0 0 0)",
  "chart-4": "oklch(0 0 0)",
  "chart-5": "oklch(0 0 0)",
  sidebar: "oklch(1 0 0)",
  "sidebar-foreground": "oklch(0 0 0)",
  "sidebar-primary": "oklch(0 0 0)",
  "sidebar-primary-foreground": "oklch(1 0 0)",
  "sidebar-accent": "oklch(1 0 0)",
  "sidebar-accent-foreground": "oklch(0 0 0)",
  "nav-active-bg": "oklch(1 0 0)",
  "nav-active-fg": "oklch(0 0 0)",
  link: "oklch(0 0 0)",
  "destructive-tint": "oklch(1 0 0)",
  "destructive-ink": "oklch(0 0 0)",
  "destructive-solid": "oklch(0 0 0)",
  "ok-tint": "oklch(1 0 0)",
  "ok-ink": "oklch(0 0 0)",
  "warning-tint": "oklch(1 0 0)",
  "warning-ink": "oklch(0 0 0)",
};

const ratioOf = (foreground: string, background: string): number => contrastRatio(srgbOf(parseOklch(foreground)), srgbOf(parseOklch(background)));

describe("the contrast pairs", () => {
  it("are theming.md's adjusted pairs with their minimums, then the text pairs of the design README's rule 5, which are only checked", () => {
    expect(CONTRAST_PAIRS.map((pair) => `${pair.foreground} on ${pair.background}: ${String(pair.minimum)}, ${pair.adjust}`)).toEqual([
      "muted-foreground on muted: 4.5, foreground",
      "input on background: 3, foreground",
      "ring on background: 3, foreground",
      "chart-1 on card: 3, foreground",
      "chart-2 on card: 3, foreground",
      "chart-3 on card: 3, foreground",
      "chart-4 on card: 3, foreground",
      "chart-5 on card: 3, foreground",
      "primary-foreground on primary: 4.5, foreground",
      "sidebar-primary-foreground on sidebar-primary: 4.5, foreground",
      "link on background: 4.5, foreground",
      "link on popover: 4.5, foreground",
      "destructive-ink on destructive-tint: 4.5, foreground",
      "ok-ink on ok-tint: 4.5, foreground",
      "warning-ink on warning-tint: 4.5, foreground",
      "white on destructive-solid: 4.5, background",
      "foreground on background: 4.5, none",
      "card-foreground on card: 4.5, none",
      "popover-foreground on popover: 4.5, none",
      "secondary-foreground on secondary: 4.5, none",
      "accent-foreground on accent: 4.5, none",
      "muted-foreground on background: 4.5, none",
      "sidebar-foreground on sidebar: 4.5, none",
      "sidebar-accent-foreground on sidebar-accent: 4.5, none",
      "nav-active-fg on nav-active-bg: 4.5, none",
    ]);
    expect(MARGIN).toBe(0.05);
  });

  it("need every token they name: a set without one is a fault of its maker", () => {
    const withoutRing = Object.fromEntries(Object.entries(CLEAN).filter(([token]) => token !== "ring"));
    expect(() => checkPairs(withoutRing, false)).toThrow("The tokens have no ring, which a contrast pair names.");
    expect(() => adjustTokens(withoutRing, false)).toThrow("The tokens have no ring, which a contrast pair names.");
  });

  it("hold in the clean tokens, so each test below changes one thing", () => {
    expect(checkPairs(CLEAN, false).filter((check) => check.ratio < check.minimum)).toEqual([]);
    expect(adjustTokens(CLEAN, false)).toEqual(CLEAN);
  });
});

describe("adjustTokens", () => {
  it("moves a failing colour's lightness alone, keeping hue and chroma, until the minimum plus 0.05 holds, and no further", () => {
    const tokens = { ...CLEAN, muted: "oklch(0.97 0 0)", "muted-foreground": "oklch(0.556 0.02 250)" };
    expect(ratioOf(tokens["muted-foreground"], tokens.muted)).toBeLessThan(4.5);
    const adjusted = parseOklch(adjustTokens(tokens, false)["muted-foreground"] ?? "");
    expect(adjusted.c).toBe(0.02);
    expect(adjusted.h).toBe(250);
    expect(adjusted.l).toBeLessThan(0.556);
    const at = (l: number): number => ratioOf(formatOklch({ ...adjusted, l }), tokens.muted);
    expect(at(adjusted.l)).toBeGreaterThanOrEqual(4.5 + MARGIN);
    expect(at(adjusted.l + 0.0002)).toBeLessThan(4.5 + MARGIN);
  });

  it("leaves a pair that holds as it is, also when it holds by less than the margin", () => {
    const tokens = { ...CLEAN, ring: "oklch(0.667 0 0)" };
    const ratio = ratioOf(tokens.ring, "oklch(1 0 0)");
    expect(ratio).toBeGreaterThanOrEqual(3);
    expect(ratio).toBeLessThan(3 + MARGIN);
    expect(adjustTokens(tokens, false)["ring"]).toBe(tokens.ring);
  });

  it("never adjusts a text pair: it is only checked", () => {
    const tokens = { ...CLEAN, foreground: "oklch(0.9 0 0)" };
    expect(adjustTokens(tokens, false)["foreground"]).toBe("oklch(0.9 0 0)");
    expect(checkPairs(tokens, false).filter((check) => check.ratio < check.minimum)).toEqual([
      { foreground: "foreground", background: "background", minimum: 4.5, ratio: ratioOf("oklch(0.9 0 0)", "oklch(1 0 0)") },
    ]);
  });

  it("moves the other way when the first way cannot reach the minimum", () => {
    // White text on a mid blue: no lighter text holds 4.5, so it turns dark.
    const tokens = { ...CLEAN, primary: "oklch(0.62 0.19 250)", "primary-foreground": "oklch(0.97 0.01 250)" };
    const adjusted = parseOklch(adjustTokens(tokens, false)["primary-foreground"] ?? "");
    expect(adjusted.l).toBeLessThan(0.62);
    expect(ratioOf(formatOklch(adjusted), tokens.primary)).toBeGreaterThanOrEqual(4.5 + MARGIN);
  });

  it("leaves a pair failing when neither way reaches the minimum", () => {
    // A strong red keeps its chroma, so at no lightness does it get as dark as black or as light as white,
    // and on a grey of luminance near 0.18, where black and white give about 4.58, it reaches neither way.
    const tokens = { ...CLEAN, primary: "oklch(0.5636 0 0)", "primary-foreground": "oklch(0.7 0.3 30)" };
    for (const l of [0, 1]) {
      expect(ratioOf(formatOklch({ l, c: 0.3, h: 30, alpha: 1 }), tokens.primary)).toBeLessThan(4.5 + MARGIN);
    }
    const result = adjustTokens(tokens, false);
    expect(result["primary-foreground"]).toBe(tokens["primary-foreground"]);
    expect(checkPairs(result, false).filter((check) => check.ratio < check.minimum).map((check) => check.foreground)).toEqual(["primary-foreground"]);
  });

  it("makes a translucent colour that cannot reach its minimum opaque over what is behind it, then moves it", () => {
    // shadcn's dark input, white at 15 %, which no lightness brings to 3:1 over a dark background.
    const tokens = { ...CLEAN, background: "oklch(0.145 0 0)", input: "oklch(1 0 0 / 15%)", foreground: "oklch(1 0 0)" };
    const adjusted = parseOklch(adjustTokens(tokens, false)["input"] ?? "");
    expect(adjusted.alpha).toBe(1);
    expect(adjusted.l).toBeGreaterThan(0.145);
    expect(ratioOf(formatOklch(adjusted), tokens.background)).toBeGreaterThanOrEqual(3 + MARGIN);
  });

  it("darkens destructive-solid until white text holds 4.5:1 on it", () => {
    const tokens = { ...CLEAN, "destructive-solid": "oklch(0.704 0.191 22.216)" };
    const adjusted = parseOklch(adjustTokens(tokens, false)["destructive-solid"] ?? "");
    expect(adjusted.l).toBeLessThan(0.704);
    expect(adjusted.c).toBe(0.191);
    expect(ratioOf("oklch(1 0 0)", formatOklch(adjusted))).toBeGreaterThanOrEqual(4.5 + MARGIN);
  });

  it("adjusts in order, so each pair sees the colours the ones before it left", () => {
    const tokens = { ...CLEAN, primary: "oklch(0.9 0.1 90)", "primary-foreground": "oklch(0.95 0.02 90)", link: "oklch(0.9 0.1 90)" };
    const adjusted = adjustTokens(tokens, false);
    expect(checkPairs(adjusted, false).filter((check) => check.ratio < check.minimum)).toEqual([]);
    expect(parseOklch(adjusted["link"] ?? "").l).toBeLessThan(0.9);
  });
});

describe("a link", () => {
  it("moves once more for a popup that is lighter than the page in dark, and still holds on the page", () => {
    // A link that holds 4.5:1 on a dark page, and not on the lighter popup over it.
    const tokens = { ...CLEAN, background: "oklch(0.145 0 0)", popover: "oklch(0.205 0 0)", link: "oklch(0.6 0.2 27)" };
    expect(ratioOf(tokens.link, tokens.background)).toBeGreaterThanOrEqual(4.5);
    expect(ratioOf(tokens.link, tokens.popover)).toBeLessThan(4.5);
    const link = adjustTokens(tokens, false)["link"] ?? "";
    expect(ratioOf(link, tokens.popover)).toBeGreaterThanOrEqual(4.5 + MARGIN);
    expect(ratioOf(link, tokens.background)).toBeGreaterThan(ratioOf(link, tokens.popover));
  });
});

describe("a menu of glass", () => {
  it("checks the pairs over the sidebar against the sidebar's blend with the background, at 70 %", () => {
    expect(TRANSLUCENT_MENU_ALPHA).toBe(0.7);
    const tokens = { ...CLEAN, background: "oklch(0 0 0)", foreground: "oklch(1 0 0)", sidebar: "oklch(1 0 0)", "sidebar-foreground": "oklch(0.5 0 0)" };
    const solid = pairRatio(tokens, { foreground: "sidebar-foreground", background: "sidebar" }, false);
    const glass = pairRatio(tokens, { foreground: "sidebar-foreground", background: "sidebar" }, true);
    expect(solid).toBeCloseTo(ratioOf("oklch(0.5 0 0)", "oklch(1 0 0)"), 12);
    expect(glass).toBeLessThan(solid);
    expect(checkPairs(tokens, true).filter((check) => check.ratio < check.minimum).map((check) => check.foreground)).toContain("sidebar-foreground");
  });

  it("leaves every pair that is not over the sidebar as it is", () => {
    expect(pairRatio(CLEAN, { foreground: "foreground", background: "background" }, true)).toBeCloseTo(21, 9);
  });
});
