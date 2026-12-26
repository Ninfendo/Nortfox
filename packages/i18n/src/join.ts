// SPDX-License-Identifier: AGPL-3.0-only

// The texts of a page or a view whose words are catalogues of their own,
// beside the web app's first file (me.ts, bankid.ts): they are joined to the
// texts that the page shows already, in the language of those, so a page
// never shows two languages.

import type { Language } from "./languages.ts";
import { fill, type Message, type Translate, type Translator } from "./translate.ts";
import type { CountText, EveryTextKey } from "./types.ts";

/** The texts of `texts` and those of `catalogues`, whose keys are `Own`, in the language of `texts`. */
export function joinedTexts<Keys extends EveryTextKey, Own extends EveryTextKey>(
  texts: Translator<Keys>,
  catalogues: Readonly<Record<Language, Readonly<Record<Own, string | CountText>>>>,
): Translator<Keys | Own> {
  const catalogue = catalogues[texts.language] as Readonly<Record<string, string | CountText | undefined>>;
  const write = ({ key, values = {} }: Message<Keys | Own>): string => {
    const text = catalogue[key];
    return text === undefined ? texts.text({ key, values } as Message<Keys>) : fill(texts.language, text, values, key);
  };
  const t = ((key: Keys | Own, values?: Readonly<Record<string, string | number>>) => write(values === undefined ? { key } : { key, values })) as Translate<Keys | Own>;
  return { language: texts.language, t, text: write };
}
