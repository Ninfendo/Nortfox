// SPDX-License-Identifier: AGPL-3.0-only

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  APPEARANCE_SETTINGS,
  BASE_COLOURS,
  CHART_COLOURS,
  DEFAULT_APPEARANCE,
  DENSITIES,
  FONTS,
  FONT_IDS,
  HEADING_FONTS,
  HUES,
  LOCKS,
  MENU_ACCENTS,
  MENU_COLOURS,
  MODES,
  NUMBER_FORMATS,
  RADII,
  ROW_TINTS,
  STYLES,
  THEME_COLOURS,
  isAppearanceValue,
} from "./catalogue.ts";
import { parseOklch } from "./colour.ts";
import { SHADCN_THEMES } from "./values.ts";

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
const theming = read("../../../../docs/design/theming.md");

describe("the catalogue's ids, in theming.md's order", () => {
  it("has the eight styles", () => {
    expect(STYLES).toEqual(["vega", "nova", "maia", "lyra", "mira", "luma", "sera", "rhea"]);
    expect(theming).toContain(`"style": "nova",          // ${STYLES.join(" | ")}`);
  });

  it("has the seven base colours, and not gray", () => {
    expect(BASE_COLOURS).toEqual(["neutral", "stone", "zinc", "mauve", "olive", "mist", "taupe"]);
    expect(theming).toContain(`"base": "neutral",        // ${BASE_COLOURS.join(" | ")} (gray is not selectable)`);
  });

  it("has 24 theme colours: the base colours' greys, then the 17 hues in theming.md's order", () => {
    expect(HUES).toEqual(["red", "orange", "amber", "yellow", "lime", "green", "emerald", "teal", "cyan", "sky", "blue", "indigo", "violet", "purple", "fuchsia", "pink", "rose"]);
    expect(THEME_COLOURS).toEqual([...BASE_COLOURS, ...HUES]);
    expect(THEME_COLOURS).toHaveLength(24);
  });

  it("has the chart colours of shadcn's switcher: the same list as the theme colours", () => {
    // chart-color-picker.tsx at the pinned commit lists getThemesForBaseColor(base): the base's own grey, then every hue.
    expect(CHART_COLOURS).toEqual(THEME_COLOURS);
  });

  it("has the modes, the five radii, the four menu colours and the two menu accents", () => {
    expect(MODES).toEqual(["light", "dark", "system"]);
    expect(RADII).toEqual(["default", "none", "small", "medium", "large"]);
    expect(MENU_COLOURS).toEqual(["default", "inverted", "default-translucent", "inverted-translucent"]);
    expect(MENU_ACCENTS).toEqual(["subtle", "bold"]);
    expect(theming).toContain(`"menu": "default",        // ${MENU_COLOURS.join(" | ")}`);
  });

  it("has the 26 fonts in theming.md's order, each with whether it has tabular digits", () => {
    const line = theming.split("\n").find((each) => each.startsWith("- **Fonts (26, self-hosted)"));
    const listed = [...(line ?? "").matchAll(/`([a-z0-9-]+)`(\\\*)?/gu)].map(([, id, star]) => ({ id, tabularDigits: star === undefined }));
    expect(listed.filter((font) => font.id !== "inherit")).toEqual(FONTS.map(({ id, tabularDigits }) => ({ id, tabularDigits })));
    expect(FONT_IDS).toHaveLength(26);
    expect(FONTS.filter((font) => !font.tabularDigits).map((font) => font.id)).toEqual(["raleway", "dm-sans", "roboto-slab", "instrument-serif"]);
    expect(HEADING_FONTS).toEqual(["inherit", ...FONT_IDS]);
  });

  it("counts Playfair's tabular digits, which the check of its pinned file found", () => {
    // Part 2's check of PlayfairRomanVF.woff2 (scripts/names/font-files.txt): its GSUB has tnum, which gives each digit an advance of 607.
    expect(FONTS.find((font) => font.id === "playfair-display")?.tabularDigits).toBe(true);
  });

  it("has the densities, the row tints and Talformat's three values", () => {
    expect(DENSITIES).toEqual(["compact", "standard"]);
    expect(ROW_TINTS).toEqual(["off", "action", "all"]);
    expect(NUMBER_FORMATS).toEqual(["browser", "space-comma", "comma-point"]);
    expect(theming).toContain(`"numberFormat": "browser", // ${NUMBER_FORMATS.join(" | ")}`);
  });

  it("holds each setting of the settings model with its values, and the default of theming.md", () => {
    expect(Object.keys(APPEARANCE_SETTINGS)).toEqual(["style", "base", "accent", "chart", "mode", "radius", "menu", "menuAccent", "body", "heading", "density", "rowTint", "numberFormat"]);
    expect(DEFAULT_APPEARANCE).toEqual({
      style: "nova",
      base: "neutral",
      accent: "neutral",
      chart: "neutral",
      mode: "light",
      radius: "default",
      menu: "default",
      menuAccent: "subtle",
      body: "inter",
      heading: "inherit",
      density: "compact",
      rowTint: "action",
      numberFormat: "browser",
      singleKeyShortcuts: true,
    });
    for (const setting of Object.keys(APPEARANCE_SETTINGS) as (keyof typeof APPEARANCE_SETTINGS)[]) {
      expect(isAppearanceValue(setting, DEFAULT_APPEARANCE[setting])).toBe(true);
    }
  });

  it("holds the one-key shortcuts switch outside the settings of ids, on by default, as theming.md has it (plan 2.10)", () => {
    expect(Object.keys(APPEARANCE_SETTINGS)).not.toContain("singleKeyShortcuts");
    expect(DEFAULT_APPEARANCE.singleKeyShortcuts).toBe(true);
    expect(theming).toContain(`"singleKeyShortcuts": true, //`);
  });

  it("tells a value of a setting from any other", () => {
    expect(isAppearanceValue("style", "lyra")).toBe(true);
    expect(isAppearanceValue("style", "gray")).toBe(false);
    expect(isAppearanceValue("accent", "rose")).toBe(true);
    expect(isAppearanceValue("heading", "inherit")).toBe(true);
    expect(isAppearanceValue("body", "inherit")).toBe(false);
    expect(isAppearanceValue("numberFormat", "url(x)")).toBe(false);
    expect(isAppearanceValue("radius", "toString")).toBe(false);
  });

  it("names each lock once, with the setting it holds", () => {
    expect(LOCKS.map((lock) => [lock.id, lock.setting])).toEqual([
      ["lyra-square-corners", "radius"],
      ["sera-square-corners", "radius"],
      ["rhea-large-radius", "radius"],
      ["dark-inverted-menu", "menu"],
      ["translucent-menu-accent", "menuAccent"],
      ["numbers-in-inter", "body"],
    ]);
  });
});

describe("the token values of values.ts", () => {
  it("hash to the SHA-256 that SOURCE.md pins, so nobody edits them by hand", () => {
    const hash = createHash("sha256").update(read("values.ts")).digest("hex");
    expect(read("SOURCE.md")).toContain(`| packages/engine/src/appearance/values.ts | ${hash} |`);
  });

  it("hold every theme colour of the catalogue and no other, in shadcn's base colours first", () => {
    expect(Object.keys(SHADCN_THEMES).toSorted()).toEqual([...THEME_COLOURS].toSorted());
  });

  it("give each base colour every token in both modes, and each hue its own few", () => {
    const tokens = (theme: string, mode: "light" | "dark"): string[] => Object.keys((SHADCN_THEMES as Record<string, Record<string, object>>)[theme]?.[mode] ?? {});
    const full = tokens("neutral", "light");
    expect(full).toHaveLength(32);
    for (const base of BASE_COLOURS) {
      expect(tokens(base, "light")).toEqual(full);
      expect(tokens(base, "dark")).toEqual(full.filter((token) => token !== "radius"));
    }
    const own = ["primary", "primary-foreground", "secondary", "secondary-foreground", "chart-1", "chart-2", "chart-3", "chart-4", "chart-5", "sidebar-primary", "sidebar-primary-foreground"];
    for (const hue of HUES) {
      for (const mode of ["light", "dark"] as const) {
        // shadcn's rose sets the sidebar too in dark mode, at the pinned commit; resolve merges it as shadcn does.
        const expected = hue === "rose" && mode === "dark" ? [...own.slice(0, 9), "sidebar", ...own.slice(9)] : own;
        expect(tokens(hue, mode)).toEqual(expected);
      }
    }
  });

  it("are each an oklch colour, but the radius", () => {
    for (const theme of Object.values(SHADCN_THEMES as Record<string, Record<string, Record<string, string>>>)) {
      for (const mode of Object.values(theme)) {
        for (const [token, value] of Object.entries(mode)) {
          if (token === "radius") {
            expect(value).toBe("0.625rem");
          } else {
            expect(() => parseOklch(value)).not.toThrow();
          }
        }
      }
    }
  });
});
