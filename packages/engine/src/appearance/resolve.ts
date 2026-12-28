// SPDX-License-Identifier: AGPL-3.0-only

// From a person's appearance values to the tokens of each mode (docs/design/
// theming.md; plan 2.10 and D13). The server resolves the values to check
// their contrast before it saves them, and the screen resolves them to set
// the tokens on :root, so both see the same theme.
//
// - The base colour's values, the theme colour's over them, and the chart
//   colour's five chart values over both, as shadcn's switcher builds a
//   theme (buildRegistryTheme). A grey theme colour or chart colour of
//   another base gives the base's own grey.
// - NortFox's own status pairs, ok and warning, from theming.md; the fill
//   that a browser gives a field that it has filled in; and the derived
//   values: the destructive tint (the destructive colour at 10 % over
//   the background, 20 % in dark mode, as shadcn's destructive variants paint
//   it), its ink and its solid fill, the link (the primary), and the menu's
//   current entry (the sidebar-accent pair, or the sidebar-primary pair for
//   the bold accent).
// - The AA adjustment of contrast.ts, which also gives a field's own fill in
//   the style, on which the ring holds too; then the current entry's pair,
//   and the sidebar's ring, which is the app's one focus ring (#207).
// - The locks, applied here and never when the values are saved, so a saved
//   value comes back when its lock goes: Lyra and Sera have no radius;
//   Rhea's large radius gives the default; an inverted menu in dark mode
//   gives the default menu; a menu of glass has the subtle accent; a body
//   font with no tabular digits gives Inter for numbers.
// - An inverted menu takes the sidebar's values of the other mode. System
//   resolves both modes. Talformat passes through: no token depends on it.
//   The density and the row tint are the style files' and the tables'.

import { BASE_COLOURS, FONTS, RADIUS_LENGTHS, type AppearanceValues, type Font, type LockId, type MenuColour, type ThemeColour } from "./catalogue.ts";
import { blendOver, formatOklch, oklchOf, parseOklch, srgbOf } from "./colour.ts";
import { adjustTokens, checkPairs, FIELD_FILL, type PairCheck, type Tokens } from "./contrast.ts";
import { SHADCN_THEMES } from "./values.ts";

/** A theme's token values in each mode. */
export interface ThemeModes {
  readonly light: Tokens;
  readonly dark: Tokens;
}

/** The token values of each theme colour, by its id: shadcn's (values.ts), or a test's. */
export type ThemeData = Readonly<Record<string, ThemeModes>>;

/** The two modes a theme has. System resolves both. */
export type ModeName = "light" | "dark";

/** NortFox's own status pairs, from theming.md's table, and Chromium's own fill of a field that it has filled in, rgb(232 240 254) in light and rgb(70 90 126 / 40%) in dark, which no page can change. */
export const NORTFOX_TOKENS: Readonly<Record<ModeName, Tokens>> = {
  light: {
    "ok-tint": "oklch(0.962 0.044 156.743)",
    "ok-ink": "oklch(0.448 0.119 151.328)",
    "warning-tint": "oklch(0.987 0.022 95.277)",
    "warning-ink": "oklch(0.473 0.137 46.201)",
    autofill: "oklch(0.954 0.02 260)",
  },
  dark: {
    "ok-tint": "oklch(0.266 0.065 152.934)",
    "ok-ink": "oklch(0.871 0.15 154.449)",
    "warning-tint": "oklch(0.279 0.077 45.635)",
    "warning-ink": "oklch(0.879 0.169 91.605)",
    autofill: "oklch(0.467 0.063 262 / 40%)",
  },
};

/** The destructive tint is the destructive colour at this alpha over the background, as shadcn's bg-destructive/10 and dark:bg-destructive/20 paint it. */
const DESTRUCTIVE_TINT_ALPHA: Readonly<Record<ModeName, number>> = { light: 0.1, dark: 0.2 };

/** What one mode gives: the menu's colour and accent there, after the locks, and the tokens. */
export interface ResolvedMode {
  readonly menu: MenuColour;
  readonly menuAccent: AppearanceValues["menuAccent"];
  readonly tokens: Tokens;
}

/** A person's appearance, resolved. */
export interface ResolvedAppearance {
  /** The values as given: the saved ones, untouched by the locks. */
  readonly values: AppearanceValues;
  /** The modes in use: light or dark, or both for system. */
  readonly modes: readonly ModeName[];
  /** The locks that hold, in the catalogue's order. */
  readonly locks: readonly LockId[];
  readonly radius: AppearanceValues["radius"];
  readonly accent: ThemeColour;
  readonly chart: ThemeColour;
  readonly fonts: { readonly body: Font; readonly heading: Font; readonly numbers: Font };
  readonly light: ResolvedMode;
  readonly dark: ResolvedMode;
}

/** A pair that fails in a mode in use. */
export interface ContrastFailure extends PairCheck {
  readonly mode: ModeName;
}

function isGrey(colour: ThemeColour): boolean {
  return (BASE_COLOURS as readonly string[]).includes(colour);
}

/** The colour itself, or the base's own grey for a grey of another base. */
function ownColour(colour: ThemeColour, base: AppearanceValues["base"]): ThemeColour {
  return isGrey(colour) && colour !== base ? base : colour;
}

/** A token of a set that must hold it. A theme data without it is a fault of its maker. */
function required(tokens: Tokens, name: string): string {
  const value = tokens[name];
  if (value === undefined) {
    throw new Error(`The theme data gives no ${name}.`);
  }
  return value;
}

function tokensOf(themes: ThemeData, id: string, mode: ModeName): Tokens {
  const theme = themes[id];
  if (theme === undefined) {
    throw new Error(`The theme data has no ${id}.`);
  }
  return theme[mode];
}

/** The mode's values before the menu and the derived values: the base's, the theme colour's over them, and the chart colour's five over both. */
function merged(themes: ThemeData, values: { readonly base: string; readonly accent: string; readonly chart: string }, mode: ModeName): Record<string, string> {
  const result: Record<string, string> = { ...tokensOf(themes, values.base, mode), ...tokensOf(themes, values.accent, mode) };
  const chart = tokensOf(themes, values.chart, mode);
  for (const token of ["chart-1", "chart-2", "chart-3", "chart-4", "chart-5"]) {
    result[token] = required(chart, token);
  }
  return result;
}

/** The radius after the style's locks. */
function radiusOf(values: AppearanceValues): AppearanceValues["radius"] {
  if (values.style === "lyra" || values.style === "sera") {
    return "none";
  }
  return values.style === "rhea" && values.radius === "large" ? "default" : values.radius;
}

/** The menu's colour in a mode: an inverted menu in dark mode gives the default one, solid or of glass. */
function menuIn(menu: MenuColour, mode: ModeName): MenuColour {
  if (mode === "light") {
    return menu;
  }
  return menu === "inverted" ? "default" : menu === "inverted-translucent" ? "default-translucent" : menu;
}

function isGlass(menu: MenuColour): boolean {
  return menu.endsWith("-translucent");
}

/** One mode's tokens, menu and accent. */
function resolveMode(themes: ThemeData, values: AppearanceValues, colours: { readonly base: string; readonly accent: string; readonly chart: string }, radius: string, mode: ModeName): ResolvedMode {
  const tokens = merged(themes, colours, mode);
  const menu = menuIn(values.menu, mode);
  if (menu.startsWith("inverted")) {
    // Only light mode has an inverted menu (menuIn): it takes the dark mode's sidebar.
    const other = merged(themes, colours, "dark");
    for (const [token, value] of Object.entries(other)) {
      if (token.startsWith("sidebar")) {
        tokens[token] = value;
      }
    }
  }
  const glass = isGlass(menu);
  const menuAccent = glass ? "subtle" : values.menuAccent;
  const destructive = parseOklch(required(tokens, "destructive"));
  const page = srgbOf(parseOklch(required(tokens, "background")));
  const start: Record<string, string> = {
    ...tokens,
    ...NORTFOX_TOKENS[mode],
    radius,
    "destructive-tint": formatOklch(oklchOf(blendOver({ ...destructive, alpha: DESTRUCTIVE_TINT_ALPHA[mode] }, page))),
    "destructive-ink": formatOklch(destructive),
    "destructive-solid": formatOklch(destructive),
    link: required(tokens, "primary"),
  };
  const adjusted = adjustTokens(start, glass, FIELD_FILL[values.style][mode]);
  const [back, front] = menuAccent === "bold" ? (["sidebar-primary", "sidebar-primary-foreground"] as const) : (["sidebar-accent", "sidebar-accent-foreground"] as const);
  return { menu, menuAccent, tokens: { ...adjusted, "sidebar-ring": required(adjusted, "ring"), "nav-active-bg": required(adjusted, back), "nav-active-fg": required(adjusted, front) } };
}

/** Resolves a person's appearance values with shadcn's theme data, or a test's. */
export function resolveAppearance(values: AppearanceValues, themes: ThemeData = SHADCN_THEMES): ResolvedAppearance {
  const accent = ownColour(values.accent, values.base);
  const chart = ownColour(values.chart, values.base);
  const radius = radiusOf(values);
  const length = radius === "default" ? required(tokensOf(themes, values.base, "light"), "radius") : RADIUS_LENGTHS[radius];
  const modes: readonly ModeName[] = values.mode === "system" ? ["light", "dark"] : [values.mode];
  const colours = { base: values.base, accent, chart };
  const tabular = FONTS.find((font) => font.id === values.body)?.tabularDigits === true;
  const locks = new Set<LockId>();
  if (values.style === "lyra" || values.style === "sera") {
    locks.add(`${values.style}-square-corners`);
  }
  if (values.style === "rhea" && values.radius === "large") {
    locks.add("rhea-large-radius");
  }
  if (values.menu.startsWith("inverted") && modes.includes("dark")) {
    locks.add("dark-inverted-menu");
  }
  if (isGlass(values.menu)) {
    locks.add("translucent-menu-accent");
  }
  if (!tabular) {
    locks.add("numbers-in-inter");
  }
  return {
    values,
    modes,
    locks: [...locks],
    radius,
    accent,
    chart,
    fonts: { body: values.body, heading: values.heading === "inherit" ? values.body : values.heading, numbers: tabular ? values.body : "inter" },
    light: resolveMode(themes, values, colours, length, "light"),
    dark: resolveMode(themes, values, colours, length, "dark"),
  };
}

/** The pairs that fail in the modes in use, each with its mode. A menu of glass is checked over its blend with the background. */
export function contrastFailures(resolved: ResolvedAppearance): ContrastFailure[] {
  return resolved.modes.flatMap((mode) =>
    checkPairs(resolved[mode].tokens, isGlass(resolved[mode].menu))
      .filter((check) => check.ratio < check.minimum)
      .map((check) => ({ mode, ...check })),
  );
}
