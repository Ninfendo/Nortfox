// SPDX-License-Identifier: AGPL-3.0-only

// The texts of the pages of /me: the page's own texts (app/texts.tsx), with
// the words of Hantera NortFox ID, whose keys start with me.. Those load
// with the file of these pages, in both languages, and not with the web
// app's first file (packages/i18n/src/me.ts). They are in the language of
// the page's texts, so a page shows one language, also when the person
// changes it. Every screen under me/ reads its texts here.

import type { AnyTextKey, Translator } from "@nortfox/i18n";
import { withMeTexts } from "@nortfox/i18n/me";
import { useMemo } from "react";
import { useTexts } from "../app/texts.tsx";

/** The texts of the pages of /me, in the page's language. */
export function useMeTexts(): Translator<AnyTextKey> {
  const texts = useTexts();
  return useMemo(() => withMeTexts(texts), [texts]);
}
