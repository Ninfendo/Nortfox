// SPDX-License-Identifier: AGPL-3.0-only

// The type check guards the catalogues: a key missing in English, an extra
// key there, another shape of a text, a key that no catalogue has, and a
// placeholder without its value are type errors. Each @ts-expect-error below
// fails the type check when its line stops being an error, so these tests
// fail in `pnpm typecheck` the moment the guard goes. Their bodies run too,
// to show what each line holds.

import { describe, expect, it } from "vitest";
import { withBankIdTexts } from "./bankid.ts";
import { bankidEn } from "./catalogue/bankidEn.ts";
import { bankidSv } from "./catalogue/bankidSv.ts";
import { en } from "./catalogue/en.ts";
import { meEn } from "./catalogue/meEn.ts";
import { meSv } from "./catalogue/meSv.ts";
import { sv } from "./catalogue/sv.ts";
import { withMeTexts } from "./me.ts";
import { message, translator } from "./translate.ts";
import type { BankIdCatalogue, Catalogue, MeCatalogue } from "./types.ts";

type Lacking = Omit<typeof en, "health.checking">;
type MeLacking = Omit<typeof meEn, "me.page.title">;
type BankIdLacking = Omit<typeof bankidEn, "bankid-view.extend">;

describe("the catalogues' types", () => {
  it("take the real catalogues", () => {
    const swedish: Catalogue = sv;
    const english: Catalogue = en;
    expect(Object.keys(english)).toEqual(Object.keys(swedish));
  });

  it("refuse an English catalogue that lacks a key", () => {
    const lacking = { ...en } as Lacking;
    // @ts-expect-error A key missing in en is a type error.
    const refused: Catalogue = lacking;
    expect(refused).toBe(lacking);
  });

  it("refuse an English catalogue with an extra key", () => {
    // @ts-expect-error An extra key in en is a type error.
    const refused = { ...en, "health.elsewhere": "A text that the source does not have." } satisfies Catalogue;
    expect(refused).toHaveProperty(["health.elsewhere"]);
  });

  it("refuse an English text of another shape than the Swedish one", () => {
    // @ts-expect-error A plain text where the source has a count text is a type error.
    const refused = { ...en, "field.too-short-characters": "{field} is too short." } satisfies Catalogue;
    expect(typeof refused["field.too-short-characters"]).toBe("string");
  });

  it("refuse a key that no catalogue has", () => {
    const { t } = translator("sv", sv);
    // @ts-expect-error A key that no catalogue has is a type error.
    expect(() => t("health.nowhere")).toThrow("The catalogue has no text health.nowhere.");
    // @ts-expect-error The same holds for a message.
    expect(message("health.nowhere")).toEqual({ key: "health.nowhere" });
  });

  it("refuse a text without the value of its placeholder, and a value it has no placeholder for", () => {
    const { t } = translator("sv", sv);
    // @ts-expect-error A placeholder needs its value.
    expect(() => t("health.up")).toThrow('The text health.up needs the value "version".');
    // @ts-expect-error The value must have the placeholder's name.
    expect(() => t("health.up", { versions: "1" })).toThrow('The text health.up needs the value "version".');
    // @ts-expect-error A text with no placeholder takes no values.
    expect(t("health.checking", { version: "1" })).toBe("Kontrollerar servern…");
  });

  it("hold the catalogues of Hantera NortFox ID to each other too", () => {
    const swedish: MeCatalogue = meSv;
    const english: MeCatalogue = meEn;
    expect(Object.keys(english)).toEqual(Object.keys(swedish));
    const lacking = { ...meEn } as MeLacking;
    // @ts-expect-error A key missing in meEn is a type error.
    const refused: MeCatalogue = lacking;
    expect(refused).toBe(lacking);
    // @ts-expect-error An extra key in meEn is a type error.
    const extra = { ...meEn, "me.page.elsewhere": "A text that the source does not have." } satisfies MeCatalogue;
    expect(extra).toHaveProperty(["me.page.elsewhere"]);
  });

  it("refuse a me. key to a translator that does not hold those texts, which may not have loaded", () => {
    const texts = translator("sv", sv);
    // @ts-expect-error The first file's translator takes no me. key.
    expect(() => texts.t("me.page.title")).toThrow("The catalogue has no text me.page.title.");
    // @ts-expect-error Nor a message of one.
    expect(() => texts.text(message("me.page.title"))).toThrow("The catalogue has no text me.page.title.");
  });

  it("hold a me. key's values to its placeholders", () => {
    const { t } = withMeTexts(translator("sv", sv));
    // @ts-expect-error A placeholder needs its value.
    expect(() => t("me.page.back-to-company")).toThrow('The text me.page.back-to-company needs the value "company".');
    // @ts-expect-error A key that no catalogue has is a type error.
    expect(() => t("me.page.nowhere")).toThrow("The catalogue has no text me.page.nowhere.");
  });

  it("hold the catalogues of the BankID view to each other too", () => {
    const swedish: BankIdCatalogue = bankidSv;
    const english: BankIdCatalogue = bankidEn;
    expect(Object.keys(english)).toEqual(Object.keys(swedish));
    const lacking = { ...bankidEn } as BankIdLacking;
    // @ts-expect-error A key missing in bankidEn is a type error.
    const refused: BankIdCatalogue = lacking;
    expect(refused).toBe(lacking);
    // @ts-expect-error An extra key in bankidEn is a type error.
    const extra = { ...bankidEn, "bankid-view.elsewhere": "A text that the source does not have." } satisfies BankIdCatalogue;
    expect(extra).toHaveProperty(["bankid-view.elsewhere"]);
  });

  it("refuse a bankid-view. key to a translator that does not hold those texts, the one of Hantera NortFox ID too", () => {
    const texts = translator("sv", sv);
    // @ts-expect-error The first file's translator takes no bankid-view. key.
    expect(() => texts.t("bankid-view.extend")).toThrow("The catalogue has no text bankid-view.extend.");
    // @ts-expect-error Nor a message of one.
    expect(() => texts.text(message("bankid-view.extend"))).toThrow("The catalogue has no text bankid-view.extend.");
    // @ts-expect-error Nor does the one of the pages of /me.
    expect(() => withMeTexts(texts).t("bankid-view.extend")).toThrow("The catalogue has no text bankid-view.extend.");
  });

  it("hold a bankid-view. key's values to its placeholders", () => {
    const { t } = withBankIdTexts(translator("sv", sv));
    // @ts-expect-error A placeholder needs its value.
    expect(() => t("bankid-view.time-left")).toThrow('The text bankid-view.time-left needs the value "time".');
    // @ts-expect-error A count text needs its count.
    expect(() => t("bankid-view.minutes-left")).toThrow('The text bankid-view.minutes-left needs the value "count", a number.');
  });
});
