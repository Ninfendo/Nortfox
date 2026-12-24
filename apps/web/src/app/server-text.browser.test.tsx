// SPDX-License-Identifier: AGPL-3.0-only

// The server's text of a refusal in the session's language (server-text.ts;
// plan D8; issue #13, I26): each text that the server may have written a
// refusal from is found again in the other language, with its values, and a
// text that the catalogue did not give stays. The values are made up.

import { sv, translator, type Catalogue, type CountText, type TextKey } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { describe, expect, it } from "vitest";
import { serverTextIn } from "./server-text.ts";
import { textsOf } from "./texts.tsx";

const SWEDISH = translator("sv", sv);
const ENGLISH = translator("en", en);

/** The keys of the catalogue that start with `start`. */
const keysFrom = (start: string) => (Object.keys(en) as TextKey[]).filter((key) => key.startsWith(start));

/** Made-up values of a text's placeholders, and `count` as its count. */
function valuesOf(catalogue: Catalogue, key: TextKey, count: number): Record<string, string | number> {
  const text: string | CountText = catalogue[key];
  const form = typeof text === "string" ? text : text.other;
  return Object.fromEntries([...form.matchAll(/\{([A-Za-z0-9]+)\}/gu)].map(([, name = ""], index) => [name, name === "count" ? count : `made-up.${String(index + 1)}`]));
}

describe("the server's text of a refusal", () => {
  // Before any test loads the English file, which the page keeps once it has come.
  it("stays as the server wrote it while the page has loaded no other language", () => {
    expect(serverTextIn(SWEDISH, "problem.", ENGLISH.t("problem.internal-error"))).toBe(ENGLISH.t("problem.internal-error"));
  });

  it.each(["problem.", "field."])("follows the session's language both ways, for every text of %s and with its values", async (start) => {
    await textsOf("en");
    const keys = keysFrom(start);
    expect(keys.length).toBeGreaterThan(20);
    for (const key of keys) {
      for (const count of [1, 7]) {
        const values = valuesOf(en, key, count);
        const swedish = SWEDISH.text({ key, values });
        const english = ENGLISH.text({ key, values });
        expect(serverTextIn(ENGLISH, start, swedish)).toBe(english);
        expect(serverTextIn(SWEDISH, start, english)).toBe(swedish);
        // A text that is in the session's language already.
        expect(serverTextIn(ENGLISH, start, english)).toBe(english);
      }
    }
  });

  it("names the field and the type that it takes in the session's language too", async () => {
    await textsOf("en");
    const swedish = SWEDISH.t("field.type", { field: SWEDISH.t("field.subject", { pointer: "/query" }), expected: SWEDISH.t("json-type.string") });
    expect(serverTextIn(ENGLISH, "field.", swedish)).toBe(ENGLISH.t("field.type", { field: ENGLISH.t("field.subject", { pointer: "/query" }), expected: ENGLISH.t("json-type.string") }));
  });

  it("stays when no text of the refusal's own code gave it", async () => {
    await textsOf("en");
    expect(serverTextIn(ENGLISH, "problem.last-system-administrator", "Made-up detail of last-system-administrator.")).toBe("Made-up detail of last-system-administrator.");
    expect(serverTextIn(ENGLISH, "problem.last-system-administrator", SWEDISH.t("problem.internal-error"))).toBe(SWEDISH.t("problem.internal-error"));
  });
});
