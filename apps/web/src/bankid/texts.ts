// SPDX-License-Identifier: AGPL-3.0-only

// The texts of the BankID view: the page's own texts (app/texts.tsx), with
// the view's words, whose keys start with bankid-view.. Those load with the
// view's file, in both languages, and not with the web app's first file
// (packages/i18n/src/bankid.ts). They are in the language of the page's
// texts, so a page shows one language.

import type { BankIdTextKey, TextKey, Translator } from "@nortfox/i18n";
import { withBankIdTexts } from "@nortfox/i18n/bankid";
import { useMemo } from "react";
import { useTexts } from "../app/texts.tsx";

/** The texts that the BankID view writes with. */
export type BankIdTexts = Translator<TextKey | BankIdTextKey>;

/** The texts of the BankID view, in the page's language. */
export function useBankIdTexts(): BankIdTexts {
  const texts = useTexts();
  return useMemo(() => withBankIdTexts(texts), [texts]);
}
