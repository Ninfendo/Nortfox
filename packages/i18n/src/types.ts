// SPDX-License-Identifier: AGPL-3.0-only

import type { bankidSv } from "./catalogue/bankidSv.ts";
import type { meSv } from "./catalogue/meSv.ts";
import type { sv } from "./catalogue/sv.ts";

/** The Swedish catalogue, the source of every text but those of Hantera NortFox ID and of the BankID view. */
export type Source = typeof sv;

/** The Swedish catalogue of Hantera NortFox ID, which loads with its pages (me.ts). */
export type MeSource = typeof meSv;

/** The Swedish catalogue of the BankID view, which loads with it (bankid.ts). */
export type BankIdSource = typeof bankidSv;

/** Every source, for a key of any of them. */
type Sources = Source & MeSource & BankIdSource;

/** A key of a text. */
export type TextKey = keyof Source;

/** A key of a text of Hantera NortFox ID. A translator takes one only when it holds those texts (me.ts). */
export type MeTextKey = keyof MeSource;

/** A key of a text of the BankID view. A translator takes one only when it holds those texts (bankid.ts). */
export type BankIdTextKey = keyof BankIdSource;

/** A key of any text that a page of Hantera NortFox ID shows: its own, or one of every page. */
export type AnyTextKey = TextKey | MeTextKey;

/** A key of a text of any catalogue. */
export type EveryTextKey = AnyTextKey | BankIdTextKey;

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

/** A catalogue of the texts of the BankID view. */
export type BankIdCatalogue = CatalogueOf<BankIdSource>;

/** The names of the placeholders in a text, such as "name" in "Hej {name}!". */
type NamesIn<S> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | NamesIn<Rest> : never;

/** The placeholders of a key's text: in a count text, those of both forms and the count. */
export type PlaceholdersOf<K extends EveryTextKey> = Sources[K] extends CountText
  ? NamesIn<Sources[K]["one"]> | NamesIn<Sources[K]["other"]> | "count"
  : NamesIn<Sources[K]>;

/** The values a key's text takes: one for each placeholder, and the count as a number. */
export type ValuesOf<K extends EveryTextKey> = { readonly [P in PlaceholdersOf<K>]: P extends "count" ? number : string | number };

/** The rest of a call that writes a key's text: its values when it has placeholders, else nothing. */
export type ValuesArgument<K extends EveryTextKey> = [PlaceholdersOf<K>] extends [never] ? [] : [values: ValuesOf<K>];
