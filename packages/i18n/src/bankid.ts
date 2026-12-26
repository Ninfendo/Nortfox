// SPDX-License-Identifier: AGPL-3.0-only

// The texts of the BankID view, whose keys start with bankid-view., as an
// entry of their own, @nortfox/i18n/bankid. The view imports it, so it loads
// with the view's file, in both languages: a person who chooses BankID needs
// no other file for its words, and none of them is in the first file, which
// every visitor loads and which has a budget (scripts/guards/web-dist.ts).
// The first entry (index.ts) must not import it.

import { bankidEn } from "./catalogue/bankidEn.ts";
import { bankidSv } from "./catalogue/bankidSv.ts";
import { joinedTexts } from "./join.ts";
import type { Translator } from "./translate.ts";
import type { BankIdTextKey, EveryTextKey } from "./types.ts";

export { bankidEn, bankidSv };

/** The texts of `texts` and those of the BankID view, in the language of `texts`. */
export function withBankIdTexts<Keys extends EveryTextKey>(texts: Translator<Keys>): Translator<Keys | BankIdTextKey> {
  return joinedTexts<Keys, BankIdTextKey>(texts, { sv: bankidSv, en: bankidEn });
}
