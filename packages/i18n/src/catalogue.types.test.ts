// SPDX-License-Identifier: AGPL-3.0-only

// The type check guards the catalogues: a key missing in English, an extra
// key there, another shape of a text, a key that no catalogue has, and a
// placeholder without its value are type errors. Each @ts-expect-error below
// fails the type check when its line stops being an error, so these tests
// fail in `pnpm typecheck` the moment the guard goes. Their bodies run too,
// to show what each line holds.

import { describe, expect, it } from "vitest";
import { en } from "./catalogue/en.ts";
import { sv } from "./catalogue/sv.ts";
import { message, translator } from "./translate.ts";
import type { Catalogue } from "./types.ts";

type Lacking = Omit<typeof en, "health.checking">;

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
});
