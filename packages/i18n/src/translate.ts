// SPDX-License-Identifier: AGPL-3.0-only

// A text is written from its key, in one language, with a value for each of
// its placeholders, such as {name}. A count text has a form for one and a
// form for every other count, and the language's plural rules choose
// between them (Intl.PluralRules). A placeholder whose value is missing
// throws: a text is never shown with a hole in it.
//
// The catalogues stay apart: the server imports both, and the web app the
// Swedish one at once and the English one only when the person's language
// is English. So a translator is made from its language and its catalogue.
// The texts of Hantera NortFox ID and of the BankID view stand in catalogues
// of their own, which load with those screens (me.ts, bankid.ts), so a
// translator and a message say which keys they hold: those of every page,
// when they say nothing.

import type { Language } from "./languages.ts";
import type { Catalogue, CountText, EveryTextKey, TextKey, ValuesArgument } from "./types.ts";

/**
 * A text to write later, in a language not known yet: its key and its
 * values. The server's refusals carry one, and the surface writes it in the
 * request's language.
 */
export interface Message<Keys extends EveryTextKey = TextKey> {
  readonly key: Keys;
  readonly values?: Readonly<Record<string, string | number>>;
}

/** Writes a key's text with its values. */
export type Translate<Keys extends EveryTextKey = TextKey> = <K extends Keys>(key: K, ...values: ValuesArgument<K>) => string;

/** The texts of one language. */
export interface Translator<Keys extends EveryTextKey = TextKey> {
  readonly language: Language;
  readonly t: Translate<Keys>;
  /** Writes a message in this translator's language. */
  text(message: Message<Keys>): string;
}

/** A message of a key's text and its values. The type check holds the values to the text's placeholders. */
export function message<K extends EveryTextKey>(key: K, ...values: ValuesArgument<K>): Message<K> {
  const [given] = values as readonly [Readonly<Record<string, string | number>>?];
  return given === undefined ? { key } : { key, values: given };
}

/** A placeholder: a name in braces. */
const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9]*)\}/g;

/** The form of a count text that the language's plural rules choose for `count`. */
function formFor(language: Language, text: CountText, count: unknown, key: string): string {
  if (typeof count !== "number") {
    throw new Error(`The text ${key} needs the value "count", a number.`);
  }
  return new Intl.PluralRules(language).select(count) === "one" ? text.one : text.other;
}

/** A text of a catalogue in `language`, with each placeholder filled from `values`. `key` names the text in an error. */
export function fill(language: Language, text: string | CountText, values: Readonly<Record<string, unknown>>, key: string): string {
  const form = typeof text === "string" ? text : formFor(language, text, values["count"], key);
  return form.replace(PLACEHOLDER, (_whole, name: string) => {
    const value = values[name];
    if (typeof value !== "string" && typeof value !== "number") {
      throw new Error(`The text ${key} needs the value "${name}".`);
    }
    return String(value);
  });
}

/** The translator of a language, over its catalogue. */
export function translator(language: Language, catalogue: Catalogue): Translator {
  const write = (key: string, values: Readonly<Record<string, unknown>> = {}): string => {
    const text = (catalogue as Readonly<Record<string, string | CountText | undefined>>)[key];
    if (text === undefined) {
      throw new Error(`The catalogue has no text ${key}.`);
    }
    return fill(language, text, values, key);
  };
  const t = ((key: string, values?: Readonly<Record<string, unknown>>) => write(key, values)) as Translate;
  return { language, t, text: (message) => write(message.key, message.values) };
}
