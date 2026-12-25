// SPDX-License-Identifier: AGPL-3.0-only

import type { meSv } from "./catalogue/meSv.ts";
import type { sv } from "./catalogue/sv.ts";

/** The Swedish catalogue, the source of every text but those of Hantera NortFox ID. */
export type Source = typeof sv;

/** The Swedish catalogue of Hantera NortFox ID, which loads with its pages (me.ts). */
export type MeSource = typeof meSv;

/** Every source, for a key of any of them. */
type Sources = Source & MeSource;

/** A key of a text. */
export type TextKey = keyof Source;

/** A key of a text of Hantera NortFox ID. A translator takes one only when it holds those texts (me.ts). */
export type MeTextKey = keyof MeSource;

/** A key of any text. */
export type AnyTextKey = TextKey | MeTextKey;

/** A text that depends on a count: its form for one, and for every other count. */
export interface CountText {
  readonly one: string;
  readonly other: string;
}

/** A catalogue of a source: every key of it, each with the source's shape, and nothing else. */
type CatalogueOf<S> = { readonly [K in keyof S]: S[K] extends string ? string : CountText };

/** A catalogue: every key of the source, each with the source's shape, and nothing else. */
export type Catalogue = CatalogueOf<Source>;

/** A catalogue of the texts of Hantera NortFox ID. */
export type MeCatalogue = CatalogueOf<MeSource>;

/** The names of the placeholders in a text, such as "name" in "Hej {name}!". */
type NamesIn<S> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | NamesIn<Rest> : never;

/** The placeholders of a key's text: in a count text, those of both forms and the count. */
export type PlaceholdersOf<K extends AnyTextKey> = Sources[K] extends CountText
  ? NamesIn<Sources[K]["one"]> | NamesIn<Sources[K]["other"]> | "count"
  : NamesIn<Sources[K]>;

/** The values a key's text takes: one for each placeholder, and the count as a number. */
export type ValuesOf<K extends AnyTextKey> = { readonly [P in PlaceholdersOf<K>]: P extends "count" ? number : string | number };

/** The rest of a call that writes a key's text: its values when it has placeholders, else nothing. */
export type ValuesArgument<K extends AnyTextKey> = [PlaceholdersOf<K>] extends [never] ? [] : [values: ValuesOf<K>];
