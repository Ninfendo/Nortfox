// SPDX-License-Identifier: AGPL-3.0-only

// getAppearanceCatalogue (issue #13; plan 2.10): every appearance setting's
// values in the engine's order, each with its name in the request's
// language from packages/i18n, Talformat's among them; whether each theme
// colour and chart colour is a base colour's grey, which only that base
// offers; whether each font has tabular digits; and the locks with their
// reasons. Talformat's fixed forms are named by their own example amount,
// written in that form, as the switcher shows them.

import { getAppearanceCatalogue, type AppearanceCatalogue } from "@nortfox/contract";
import {
  BASE_COLOURS,
  CHART_COLOURS,
  DENSITIES,
  FONTS,
  HEADING_FONTS,
  LOCKS,
  MENU_ACCENTS,
  MENU_COLOURS,
  MODES,
  NUMBER_FORMATS,
  RADII,
  ROW_TINTS,
  STYLES,
  THEME_COLOURS,
  type ThemeColour,
} from "@nortfox/engine";
import { formatAmount, sv, translator, type Language, type Translate } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { handlePerson, ok } from "../../api/operation.ts";

const TEXTS: Readonly<Record<Language, Translate>> = { sv: translator("sv", sv).t, en: translator("en", en).t };

/** The example amount that names each of Talformat's fixed forms: -1 234,50 and -1,234.50. */
const EXAMPLE = -123450n;

/** Each theme colour or chart colour with its name, and whether it is a base colour's grey. */
function colours(t: Translate, ids: readonly ThemeColour[]): AppearanceCatalogue["accent"] {
  return ids.map((id) => ({ id, name: t(`appearance.colour.${id}`), grey: (BASE_COLOURS as readonly string[]).includes(id) }));
}

/** The catalogue in one language. */
function catalogueIn(language: Language): AppearanceCatalogue {
  const t = TEXTS[language];
  return {
    style: STYLES.map((id) => ({ id, name: t(`appearance.style.${id}`) })),
    base: BASE_COLOURS.map((id) => ({ id, name: t(`appearance.colour.${id}`) })),
    accent: colours(t, THEME_COLOURS),
    chart: colours(t, CHART_COLOURS),
    mode: MODES.map((id) => ({ id, name: t(`appearance.mode.${id}`) })),
    radius: RADII.map((id) => ({ id, name: t(`appearance.radius.${id}`) })),
    menu: MENU_COLOURS.map((id) => ({ id, name: t(`appearance.menu.${id}`) })),
    menuAccent: MENU_ACCENTS.map((id) => ({ id, name: t(`appearance.menu-accent.${id}`) })),
    body: FONTS.map(({ id, tabularDigits }) => ({ id, name: t(`appearance.font.${id}`), tabularDigits })),
    heading: HEADING_FONTS.map((id) => ({ id, name: id === "inherit" ? t("appearance.heading.inherit") : t(`appearance.font.${id}`) })),
    density: DENSITIES.map((id) => ({ id, name: t(`appearance.density.${id}`) })),
    rowTint: ROW_TINTS.map((id) => ({ id, name: t(`appearance.row-tint.${id}`) })),
    numberFormat: NUMBER_FORMATS.map((id) => ({
      id,
      name: id === "browser" ? t("appearance.number-format.browser") : formatAmount(EXAMPLE, "SEK", id, { allSek: true }),
    })),
    locks: LOCKS.map(({ id, setting }) => ({ id, setting, reason: t(`appearance.lock.${id}`) })),
  };
}

/** The catalogue of each language, made once: it changes only with a release. */
const CATALOGUES: Readonly<Record<Language, AppearanceCatalogue>> = { sv: catalogueIn("sv"), en: catalogueIn("en") };

export const getAppearanceCatalogueHandler = handlePerson(getAppearanceCatalogue, ({ context }) => Promise.resolve(ok(CATALOGUES[context.language])));
