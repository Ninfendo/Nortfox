// SPDX-License-Identifier: AGPL-3.0-only

// packages/i18n: the texts in Swedish and English, and the forms of amounts,
// dates and numbers on screen (issue #13). It imports nothing from the
// repository. The English catalogue is its own entry, @nortfox/i18n/en, so
// the web app loads it only for a person whose language is English, or for a
// refusal that the server may have written in English. The texts of Hantera
// NortFox ID are an entry of their own too, @nortfox/i18n/me, in both
// languages, which the web app loads with those pages, and so are those of
// the BankID view, @nortfox/i18n/bankid, which load with it. This entry
// gives only their types.

export { AmountFormatError, DECIMAL_SIGNS, GROUP_SIGNS, MINUS, amountOnScreen, editableAmount, formatAmount, minorUnits, parseAmount, readAmount } from "./amount.ts";
export type { AmountFormatErrorCode, AmountOptions, AmountReading, AmountTextError } from "./amount.ts";
export { catalogueProblems, DASHES } from "./check.ts";
export type { CatalogueNames } from "./check.ts";
export { sv } from "./catalogue/sv.ts";
export {
  FormError,
  formatAccount,
  formatDate,
  formatDateRange,
  formatInstant,
  formatOrganisationNumber,
  formatPercent,
  formatPeriod,
  formatRate,
  formatTime,
  formatVoucherNumber,
} from "./forms.ts";
export { LANGUAGES, isLanguage } from "./languages.ts";
export { NUMBER_FORMS, NUMBER_FORM_SETTINGS, isNumberFormSetting, resolveNumberForm } from "./number-form.ts";
export type { NumberForm, NumberFormSetting } from "./number-form.ts";
export type { Language } from "./languages.ts";
export { fill, message, translator } from "./translate.ts";
export type { Message, Translate, Translator } from "./translate.ts";
export type { AnyTextKey, BankIdCatalogue, BankIdTextKey, Catalogue, CountText, EveryTextKey, MeCatalogue, MeTextKey, PlaceholdersOf, Source, TextKey, ValuesArgument, ValuesOf } from "./types.ts";
