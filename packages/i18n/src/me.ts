// SPDX-License-Identifier: AGPL-3.0-only

// The texts of Hantera NortFox ID, whose keys start with me., as an entry
// of their own, @nortfox/i18n/me. The web app's pages of /me import it, so
// it loads with their file, in both languages: a visit to /me needs no
// other file for its words, and none of them is in the first file, which
// every visitor loads and which has a budget (scripts/guards/web-dist.ts).
// The first entry (index.ts) must not import it.
//
// withMeTexts joins them to the texts that the page shows already. They are
// in the language of those, so a page never shows two languages.

import { meEn } from "./catalogue/meEn.ts";
import { meSv } from "./catalogue/meSv.ts";
import type { Language } from "./languages.ts";
import { fill, type Message, type Translate, type Translator } from "./translate.ts";
import type { AnyTextKey, CountText, MeCatalogue } from "./types.ts";

export { meEn, meSv };

const CATALOGUES: Readonly<Record<Language, MeCatalogue>> = { sv: meSv, en: meEn };

/** The texts of `texts` and those of Hantera NortFox ID, in the language of `texts`. */
export function withMeTexts(texts: Translator): Translator<AnyTextKey> {
  const catalogue = CATALOGUES[texts.language] as Readonly<Record<string, string | CountText | undefined>>;
  const write = ({ key, values = {} }: Message<AnyTextKey>): string => {
    const text = catalogue[key];
    return text === undefined ? texts.text({ key, values } as Message) : fill(texts.language, text, values, key);
  };
  const t = ((key: AnyTextKey, values?: Readonly<Record<string, string | number>>) => write(values === undefined ? { key } : { key, values })) as Translate<AnyTextKey>;
  return { language: texts.language, t, text: write };
}
