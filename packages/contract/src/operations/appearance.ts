// SPDX-License-Identifier: AGPL-3.0-only

// Utseende: a person's own appearance (issue #13, the theme switcher;
// docs/design/theming.md; plan 2.10). Each setting's value is an id of the
// engine's catalogue, never CSS, so its field's enum lists every value it
// takes and anything else is refused at its pointer with 400 invalid-value.
// The one-key shortcuts switch (singleKeyShortcuts) is no setting of the
// catalogue but a boolean: another value is refused with invalid-type, and
// a body that leaves it out with missing-field. A save checks the contrast
// pairs of theming.md after the AA adjustment, and a pair that fails refuses
// the whole save with 422 contrast-too-low. The values hold in every
// company. Talformat (numberFormat) and the switch are the person's own: no
// lock and no company layer.

import {
  APPEARANCE_SETTINGS,
  BASE_COLOURS,
  CHART_COLOURS,
  DENSITIES,
  FONT_IDS,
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
} from "@nortfox/engine";
import { z } from "zod";
import { NoBody, defineOperation } from "../operation.ts";

/** The fields of the appearance's values: one id per setting, in theming.md's order, and the one-key shortcuts switch, a boolean. */
const APPEARANCE_FIELDS = {
  style: z.enum(STYLES).meta({ description: "The style: one of shadcn's styles, which shapes every component. Lyra and Sera have no radius, and Rhea no large one." }),
  base: z.enum(BASE_COLOURS).meta({ description: "The base colour, which tints the neutral scale." }),
  accent: z.enum(THEME_COLOURS).meta({
    description: "The theme colour: the base colour's own grey or one of the 17 hues. A grey of another base gives the base's own grey.",
  }),
  chart: z.enum(CHART_COLOURS).meta({
    description: "The chart colours: five shades of the base colour's grey or of one of the 17 hues. A grey of another base gives the base's own grey.",
  }),
  mode: z.enum(MODES).meta({ description: "Ljust, Mörkt, or System, which follows the device." }),
  radius: z.enum(RADII).meta({ description: "The corners: the style's own (default), none, small, medium or large." }),
  menu: z.enum(MENU_COLOURS).meta({
    description: "The menu's colour: the default or the inverted menu, solid or of glass. In dark mode an inverted menu shows as the default one.",
  }),
  menuAccent: z.enum(MENU_ACCENTS).meta({ description: "How the menu marks its current entry. A menu of glass always has the subtle accent." }),
  body: z.enum(FONT_IDS).meta({ description: "The body font. With one that has no tabular digits, amounts in columns show in Inter." }),
  heading: z.enum(HEADING_FONTS).meta({ description: "The heading font, or inherit for the body font." }),
  density: z.enum(DENSITIES).meta({ description: "The table rows' height: compact or standard." }),
  rowTint: z.enum(ROW_TINTS).meta({ description: "Which table rows show their status's tint: none, those with a warning or an error, or every row with a status." }),
  numberFormat: z.enum(NUMBER_FORMATS).meta({
    description:
      "Talformat: how amounts look on screen and how the amount input reads them. browser follows the browser's languages: the first that is Swedish or English decides, and the Swedish form holds with neither. " +
      "space-comma is the Swedish form, -1 234,50, and comma-point the English, -1,234.50. Files and exports keep their fixed formats.",
  }),
  singleKeyShortcuts: z.boolean().meta({
    description:
      "Kortkommandon med en tangent: whether a shortcut of one character with no modifier, such as ?, works. true by default. Esc and the keys with Ctrl work either way. " +
      "The person's own: no lock, no company layer, and the contrast check ignores it.",
  }),
} as const;

/** The values of the appearance, one id per setting in theming.md's order, and the one-key shortcuts switch. */
export const AppearanceValues = z
  .strictObject(APPEARANCE_FIELDS)
  .meta({ id: "AppearanceValues", description: "A person's appearance: one id of the catalogue for each setting, and whether the one-key shortcuts work. Never CSS." });

export type AppearanceValues = z.infer<typeof AppearanceValues>;

/** Where a person's appearance comes from. */
export const APPEARANCE_SOURCES = ["company", "own"] as const;

export const MyAppearance = z
  .strictObject({
    source: z.enum(APPEARANCE_SOURCES).meta({
      description: "own when the person has saved values; company when they have none, and the values are the company style's, which is NortFox's default until a company can set a style.",
    }),
    values: AppearanceValues,
  })
  .meta({ id: "MyAppearance", description: "The values a person's screens use, and whether they are the person's own." });

export type MyAppearance = z.infer<typeof MyAppearance>;

/** An option of a setting: its id, and its name in the person's language. */
function optionOf<const Values extends readonly [string, ...string[]]>(values: Values) {
  return z.strictObject({
    id: z.enum(values).meta({ description: "The value's id, which the values take." }),
    name: z.string().meta({ description: "The value's name in the person's language." }),
  });
}

/** The theme colours and chart colours: each with whether it is a base colour's grey, which only that base offers. */
function colourOptionOf<const Values extends readonly [string, ...string[]]>(values: Values) {
  return optionOf(values).extend({
    grey: z.boolean().meta({ description: "Whether it is a base colour's own grey: each base offers its own grey and the 17 hues." }),
  });
}

const FontOption = optionOf(FONT_IDS).extend({
  tabularDigits: z.boolean().meta({ description: "Whether the font has tabular digits. Amounts in columns use Inter with a body font that has none." }),
});

const SETTING_NAMES = Object.keys(APPEARANCE_SETTINGS) as [keyof typeof APPEARANCE_SETTINGS, ...(keyof typeof APPEARANCE_SETTINGS)[]];

const Lock = z.strictObject({
  id: z.enum(LOCKS.map((lock) => lock.id) as [(typeof LOCKS)[number]["id"], ...(typeof LOCKS)[number]["id"][]]).meta({ description: "The lock's id." }),
  setting: z.enum(SETTING_NAMES).meta({ description: "The setting that the lock holds." }),
  reason: z.string().meta({ description: "Why, in the person's language, as the switcher shows it under the setting." }),
});

export const AppearanceCatalogue = z
  .strictObject({
    style: z.array(optionOf(STYLES)),
    base: z.array(optionOf(BASE_COLOURS)),
    accent: z.array(colourOptionOf(THEME_COLOURS)),
    chart: z.array(colourOptionOf(CHART_COLOURS)),
    mode: z.array(optionOf(MODES)),
    radius: z.array(optionOf(RADII)),
    menu: z.array(optionOf(MENU_COLOURS)),
    menuAccent: z.array(optionOf(MENU_ACCENTS)),
    body: z.array(FontOption),
    heading: z.array(optionOf(HEADING_FONTS)),
    density: z.array(optionOf(DENSITIES)),
    rowTint: z.array(optionOf(ROW_TINTS)),
    numberFormat: z.array(optionOf(NUMBER_FORMATS)),
    locks: z.array(Lock).meta({
      description: "The locks: a value that another one overrides when the values are used, never when they are saved, so a saved value comes back when its lock goes.",
    }),
  })
  .meta({
    id: "AppearanceCatalogue",
    description: "Every setting's values in their order, each with its name in the person's language, and the locks, so every client offers the same options.",
  });

export type AppearanceCatalogue = z.infer<typeof AppearanceCatalogue>;

/** A sentence of the descriptions and the tool texts: the appearance is the person's, in every company. */
const ANY_COMPANY = "The appearance is the person's own, and holds in every company.";

/** The person's appearance values, and whether they are the person's own. */
export const getMyAppearance = defineOperation({
  id: "getMyAppearance",
  method: "get",
  path: "/v1/me/appearance",
  tags: ["me"],
  summary: "Read your appearance",
  description:
    "Gives the signed-in person's appearance values, Utseende, with Talformat among them, and whether they are the person's own. A person who has saved none gets the company style's values, " +
    `which are NortFox's default until a company can set a style. ${ANY_COMPANY}`,
  output: MyAppearance,
  permission: "signed-in",
  scope: "profile",
  company: "current",
  tool: `Gives your appearance values, Talformat among them, and whether they are your own or the company style's. ${ANY_COMPANY}`,
  writes: false,
});

/** Saves the person's appearance values, after the contrast check. */
export const updateMyAppearance = defineOperation({
  id: "updateMyAppearance",
  method: "put",
  path: "/v1/me/appearance",
  tags: ["me"],
  summary: "Change your appearance",
  description:
    "Saves the signed-in person's appearance values, every one of them, and answers them as the person's own. Each setting's value is an id of the catalogue: any other value, CSS text among them, gets 400 invalid-value at its field. " +
    "singleKeyShortcuts is a boolean, and any other value gets 400 invalid-type. " +
    "The values are resolved with their locks and the AA adjustment of the colours, and each contrast pair of the modes they use is checked: a pair below its minimum refuses the save with 422 contrast-too-low, " +
    `with each failing pair in data.pairs, and nothing is saved. ${ANY_COMPANY}`,
  // The same fields as AppearanceValues, in a body of its own, which the client's generator writes as the method's input.
  body: z.strictObject(APPEARANCE_FIELDS),
  output: MyAppearance,
  permission: "signed-in",
  scope: "profile",
  tool: `Saves your appearance values, every one, after a contrast check of the colours they give. A value outside the catalogue is refused. ${ANY_COMPANY}`,
  writes: true,
});

/** Återställ: the person's appearance goes back to the company style. */
export const resetMyAppearance = defineOperation({
  id: "resetMyAppearance",
  method: "delete",
  path: "/v1/me/appearance",
  tags: ["me"],
  summary: "Go back to the company style",
  description: `Återställ: deletes the signed-in person's saved appearance values, so the person gets the company style's values again, Talformat browser among them. ${ANY_COMPANY}`,
  output: NoBody,
  status: 204,
  permission: "signed-in",
  scope: "profile",
  tool: `Deletes your saved appearance, so you get the company style's again, which is NortFox's default until a company can set a style. ${ANY_COMPANY}`,
  writes: true,
});

/** Every setting's values with their names, and the locks. */
export const getAppearanceCatalogue = defineOperation({
  id: "getAppearanceCatalogue",
  method: "get",
  path: "/v1/appearance/catalogue",
  tags: ["me"],
  summary: "Read the appearance's catalogue",
  description:
    "Gives every appearance setting's values in their order, each with its name in the signed-in person's language, Talformat's among them; which fonts have tabular digits; and the locks with their reasons. " +
    "So every client offers the same options.",
  output: AppearanceCatalogue,
  permission: "signed-in",
  scope: "profile",
  tool: "Gives every appearance setting's values with their names in your language, which fonts have tabular digits, and the locks with their reasons.",
  writes: false,
});
