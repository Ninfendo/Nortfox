// SPDX-License-Identifier: AGPL-3.0-only

// The appearance (docs/design/theming.md; plan D14): the catalogue's ids, the
// default, the resolution of a person's values to each mode's tokens with
// the locks and the AA adjustment, and the contrast check. The server and
// the web both resolve with it, so both see the same theme. And the fonts
// that packages/ui/fonts holds, by the names of their files, which the
// build's plugin and the check of the build share.

export {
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
  RADIUS_LENGTHS,
  ROW_TINTS,
  STYLES,
  THEME_COLOURS,
  isAppearanceValue,
} from "./catalogue.ts";
export type { AppearanceSetting, AppearanceValues, BaseColour, Font, LockId, MenuColour, Mode, Style, ThemeColour } from "./catalogue.ts";
export { CONTRAST_PAIRS, MARGIN, TRANSLUCENT_MENU_ALPHA } from "./contrast.ts";
export type { ContrastPair, PairCheck, Tokens } from "./contrast.ts";
export { NORTFOX_TOKENS, contrastFailures, resolveAppearance } from "./resolve.ts";
export type { ContrastFailure, ModeName, ResolvedAppearance, ResolvedMode, ThemeData, ThemeModes } from "./resolve.ts";
export { ownFontOf, ownFonts } from "./font-files.ts";
export type { OwnFont } from "./font-files.ts";
export { SHADCN_THEMES } from "./values.ts";
