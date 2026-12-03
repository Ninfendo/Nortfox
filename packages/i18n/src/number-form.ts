// SPDX-License-Identifier: AGPL-3.0-only

// Talformat, a person's appearance setting (issue #13, open point 10; plan
// D5 and D49): how amounts look on screen and how the amount input reads
// them. Its two forms are space-comma, the Swedish form (-1 234,50), and
// comma-point, the English form (-1,234.50). Its default, browser, reads
// the browser's languages: the first that is Swedish or English decides,
// and with neither the Swedish form holds, since the login page and the
// default language are Swedish. That rule is NortFox's own. The engine's
// appearance catalogue holds the same values (slice 2d, part 2), and a
// server test checks that they are equal. This package imports nothing, so
// it holds the forms itself.

/** The two forms of Talformat. */
export const NUMBER_FORMS = ["space-comma", "comma-point"] as const;

export type NumberForm = (typeof NUMBER_FORMS)[number];

/** Talformat's values: the browser's language, the default, and the two fixed forms. */
export const NUMBER_FORM_SETTINGS = ["browser", ...NUMBER_FORMS] as const;

export type NumberFormSetting = (typeof NUMBER_FORM_SETTINGS)[number];

/** Whether `value` is one of Talformat's values. */
export function isNumberFormSetting(value: string): value is NumberFormSetting {
  return (NUMBER_FORM_SETTINGS as readonly string[]).includes(value);
}

/** The form of each language that decides one. */
const FORM_OF_LANGUAGE: ReadonlyMap<string, NumberForm> = new Map([
  ["sv", "space-comma"],
  ["en", "comma-point"],
]);

/**
 * The form that a setting gives. A fixed form gives itself. browser gives
 * the form of the first of `browserLanguages` (navigator.languages, BCP 47
 * tags such as "sv-SE") whose language is Swedish or English, and the
 * Swedish form when none is.
 */
export function resolveNumberForm(setting: NumberFormSetting, browserLanguages: readonly string[]): NumberForm {
  if (setting !== "browser") {
    return setting;
  }
  for (const tag of browserLanguages) {
    const form = FORM_OF_LANGUAGE.get(tag.toLowerCase().replace(/-.*$/su, ""));
    if (form !== undefined) {
      return form;
    }
  }
  return "space-comma";
}
