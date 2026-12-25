// SPDX-License-Identifier: AGPL-3.0-only

// The appearance's catalogue (docs/design/theming.md, "Settings model"; issue
// #13, "The theme switcher"; plan D14): the ids of each setting's values, in
// theming.md's order. Appearance is a set of these ids, never CSS. The
// contract builds each field's enum from these lists, so openapi.json lists
// every value, and the server and the web resolve them with resolve.ts.
//
// The colours, the chart colours and the menu colours are those of shadcn's
// switcher at the commit that theming.md pins (SOURCE.md): each base colour
// offers its own grey and the 17 hues, as theme colour and as chart colours,
// and a grey of another base resolves to the base's own. The fonts are
// theming.md's 26, each with whether it has tabular digits; the check of
// Playfair's pinned file found that it has them (plan, part 2, step 0).

/** The styles: one CSS file of shadcn's each, over one set of components. */
export const STYLES = ["vega", "nova", "maia", "lyra", "mira", "luma", "sera", "rhea"] as const;

/** The base colours, which tint the neutral scale. shadcn's gray is not selectable. */
export const BASE_COLOURS = ["neutral", "stone", "zinc", "mauve", "olive", "mist", "taupe"] as const;

/** The 17 hues, in theming.md's order. */
export const HUES = ["red", "orange", "amber", "yellow", "lime", "green", "emerald", "teal", "cyan", "sky", "blue", "indigo", "violet", "purple", "fuchsia", "pink", "rose"] as const;

/** The theme colours: each base colour's grey, then the hues. A base offers its own grey and the hues. */
export const THEME_COLOURS = [...BASE_COLOURS, ...HUES] as const;

/** The chart colours, as shadcn's switcher lists them: the same as the theme colours, five shades of one. */
export const CHART_COLOURS = THEME_COLOURS;

/** Ljust, Mörkt and System, which follows the device. */
export const MODES = ["light", "dark", "system"] as const;

/** The corner radii. default is the base colour's own, the same as medium. */
export const RADII = ["default", "none", "small", "medium", "large"] as const;

/** The radius of each value but default, as shadcn's switcher sets it. */
export const RADIUS_LENGTHS = { none: "0", small: "0.45rem", medium: "0.625rem", large: "0.875rem" } as const;

/** The menu's colours: the default or inverted menu, solid or of glass. */
export const MENU_COLOURS = ["default", "inverted", "default-translucent", "inverted-translucent"] as const;

/** How the menu marks its current entry: subtle or bold. */
export const MENU_ACCENTS = ["subtle", "bold"] as const;

/** The 26 fonts, in theming.md's order, each with whether it has tabular digits. Amounts in columns use Inter with one that has none. */
export const FONTS = [
  { id: "inter", tabularDigits: true },
  { id: "noto-sans", tabularDigits: true },
  { id: "nunito-sans", tabularDigits: true },
  { id: "figtree", tabularDigits: true },
  { id: "roboto", tabularDigits: true },
  { id: "raleway", tabularDigits: false },
  { id: "dm-sans", tabularDigits: false },
  { id: "public-sans", tabularDigits: true },
  { id: "outfit", tabularDigits: true },
  { id: "jetbrains-mono", tabularDigits: true },
  { id: "geist", tabularDigits: true },
  { id: "geist-mono", tabularDigits: true },
  { id: "lora", tabularDigits: true },
  { id: "merriweather", tabularDigits: true },
  { id: "playfair-display", tabularDigits: true },
  { id: "noto-serif", tabularDigits: true },
  { id: "roboto-slab", tabularDigits: false },
  { id: "oxanium", tabularDigits: true },
  { id: "manrope", tabularDigits: true },
  { id: "space-grotesk", tabularDigits: true },
  { id: "montserrat", tabularDigits: true },
  { id: "ibm-plex-sans", tabularDigits: true },
  { id: "source-sans-3", tabularDigits: true },
  { id: "instrument-sans", tabularDigits: true },
  { id: "eb-garamond", tabularDigits: true },
  { id: "instrument-serif", tabularDigits: false },
] as const;

export type Font = (typeof FONTS)[number]["id"];

/** The fonts' ids, in their order. */
export const FONT_IDS = FONTS.map((font) => font.id) as unknown as readonly [Font, ...Font[]];

/** The heading font: inherit (the body font), or a font. */
export const HEADING_FONTS = ["inherit", ...FONT_IDS] as const;

/** The table rows' height: compact (32 px) or standard (40 px). */
export const DENSITIES = ["compact", "standard"] as const;

/** Which rows a table tints: none, those with a warning or an error, or every row with a status. */
export const ROW_TINTS = ["off", "action", "all"] as const;

/** Talformat: the browser's language, or one of the two fixed forms (plan D5). It has no lock and no company layer. */
export const NUMBER_FORMATS = ["browser", "space-comma", "comma-point"] as const;

/** Each setting of the settings model with its values, in theming.md's order. The builder's custom and primaryFg are slice 4g's. */
export const APPEARANCE_SETTINGS = {
  style: STYLES,
  base: BASE_COLOURS,
  accent: THEME_COLOURS,
  chart: CHART_COLOURS,
  mode: MODES,
  radius: RADII,
  menu: MENU_COLOURS,
  menuAccent: MENU_ACCENTS,
  body: FONT_IDS,
  heading: HEADING_FONTS,
  density: DENSITIES,
  rowTint: ROW_TINTS,
  numberFormat: NUMBER_FORMATS,
} as const;

export type AppearanceSetting = keyof typeof APPEARANCE_SETTINGS;

/**
 * One value of each setting, the ids a person saves, and the one-key
 * shortcuts switch, "Kortkommandon med en tangent", which is on or off
 * (plan 2.10, the owner's choice of 2026-12-04). The switch is no setting of
 * ids: it has no lock and no company layer, the contrast check ignores it,
 * and the catalogue lists nothing for it.
 */
export type AppearanceValues = { readonly [Setting in AppearanceSetting]: (typeof APPEARANCE_SETTINGS)[Setting][number] } & { readonly singleKeyShortcuts: boolean };

export type Style = AppearanceValues["style"];
export type BaseColour = AppearanceValues["base"];
export type ThemeColour = AppearanceValues["accent"];
export type Mode = AppearanceValues["mode"];
export type MenuColour = AppearanceValues["menu"];

/** NortFox's default look: Nova, Neutral, Inter with headings inherited, light, compact; Talformat browser, and the one-key shortcuts on. */
export const DEFAULT_APPEARANCE: AppearanceValues = {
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
};

/** Whether `value` is one of the values of `setting`. */
export function isAppearanceValue(setting: AppearanceSetting, value: string): boolean {
  return (APPEARANCE_SETTINGS[setting] as readonly string[]).includes(value);
}

/**
 * The locks: a value that another value overrides when the values are
 * resolved, never when they are saved, so the saved value comes back when
 * the lock goes (plan D13). Each names the setting it holds.
 *
 * - lyra-square-corners, sera-square-corners: the style has no radius.
 * - rhea-large-radius: Rhea's large radius gives the default.
 * - dark-inverted-menu: an inverted menu in dark mode gives the default one.
 * - translucent-menu-accent: a menu of glass has the subtle accent.
 * - numbers-in-inter: a body font with no tabular digits gives Inter for numbers.
 */
export const LOCKS = [
  { id: "lyra-square-corners", setting: "radius" },
  { id: "sera-square-corners", setting: "radius" },
  { id: "rhea-large-radius", setting: "radius" },
  { id: "dark-inverted-menu", setting: "menu" },
  { id: "translucent-menu-accent", setting: "menuAccent" },
  { id: "numbers-in-inter", setting: "body" },
] as const satisfies readonly { readonly id: string; readonly setting: AppearanceSetting }[];

export type LockId = (typeof LOCKS)[number]["id"];
