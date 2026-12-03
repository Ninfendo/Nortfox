// SPDX-License-Identifier: AGPL-3.0-only

import type { sv } from "./catalogue/sv.ts";

/** The Swedish catalogue, the source of every text. */
export type Source = typeof sv;

/** A key of a text. */
export type TextKey = keyof Source;

/** A text that depends on a count: its form for one, and for every other count. */
export interface CountText {
  readonly one: string;
  readonly other: string;
}

/** A catalogue: every key of the source, each with the source's shape, and nothing else. */
export type Catalogue = { readonly [K in TextKey]: Source[K] extends string ? string : CountText };

/** The names of the placeholders in a text, such as "name" in "Hej {name}!". */
type NamesIn<S> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | NamesIn<Rest> : never;

/** The placeholders of a key's text: in a count text, those of both forms and the count. */
export type PlaceholdersOf<K extends TextKey> = Source[K] extends CountText
  ? NamesIn<Source[K]["one"]> | NamesIn<Source[K]["other"]> | "count"
  : NamesIn<Source[K]>;

/** The values a key's text takes: one for each placeholder, and the count as a number. */
export type ValuesOf<K extends TextKey> = { readonly [P in PlaceholdersOf<K>]: P extends "count" ? number : string | number };

/** The rest of a call that writes a key's text: its values when it has placeholders, else nothing. */
export type ValuesArgument<K extends TextKey> = [PlaceholdersOf<K>] extends [never] ? [] : [values: ValuesOf<K>];
