// SPDX-License-Identifier: AGPL-3.0-only

// The text of a refusal, in the session's language (plan D8; issue #13,
// I26). The server writes a refusal's detail from packages/i18n's catalogue,
// in the language that the person had when the request came. A refusal can
// stay on the screen, or in the tab's kept choice, while the person changes
// the language here or in another tab, and no page shows two languages
// (texts.tsx). So where a refusal shows, the catalogue's text that the
// server wrote it from is found again in the other language, by the text
// itself, and written in the session's, with the same values. A detail that
// no text of the other language gave stays as the server wrote it: one that
// is in the session's language already is such a one.

import type { TextKey, Translator } from "@nortfox/i18n";
import { catalogueOf } from "./texts.tsx";

type Values = Readonly<Record<string, string>>;

/** The values that `form`, a text with placeholders such as {pointer}, had when `written` was written from it; undefined when it was not. */
function valuesIn(form: string, written: string): Values | undefined {
  // Every second part is a placeholder's name.
  const parts = form.split(/\{([A-Za-z0-9]+)\}/u);
  const names = parts.filter((_, index) => index % 2 === 1);
  const pattern = parts.map((part, index) => (index % 2 === 1 ? "([\\s\\S]+?)" : part.replace(/[.*+?^${}()|[\]\\/]/gu, "\\$&"))).join("");
  const match = new RegExp(`^${pattern}$`, "u").exec(written);
  return match === null ? undefined : Object.fromEntries(match.slice(1).map((value, index) => [String(names[index]), value]));
}

/** How much of a text its values are. */
const lengthOf = (values: Values) => Object.values(values).join("").length;

/**
 * A detail that the server wrote, in the language of `texts`. `keys` is how
 * the keys of the texts that it may be written from start, such as
 * problem.<code>, or field. for a field's problem.
 */
export function serverTextIn(texts: Translator, keys: string, written: string): string {
  const from = catalogueOf(texts.language === "sv" ? "en" : "sv");
  if (from === undefined) {
    return written;
  }
  const found = Object.entries(from)
    .filter(([key]) => key.startsWith(keys))
    .flatMap(([key, text]) => (typeof text === "string" ? [text] : [text.one, text.other]).map((form) => ({ key: key as TextKey, values: valuesIn(form, written) })))
    .filter((one): one is { readonly key: TextKey; readonly values: Values } => one.values !== undefined)
    // Of two texts that fit, the one whose own words are more: "{field} does not have the format {format}." fits many.
    .sort((a, b) => lengthOf(a.values) - lengthOf(b.values));
  const [best] = found;
  if (best === undefined) {
    return written;
  }
  // A field problem names its field, and the type that the field takes, in words of the catalogue too.
  const inWords = (value: string) => serverTextIn(texts, "json-type.", serverTextIn(texts, "field.subject", value));
  const values = Object.fromEntries(Object.entries(best.values).map(([name, value]) => [name, name === "count" ? Number(value) : inWords(value)]));
  return texts.text({ key: best.key, values });
}
