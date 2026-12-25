// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from "vitest";
import { en } from "./catalogue/en.ts";
import { meEn } from "./catalogue/meEn.ts";
import { meSv } from "./catalogue/meSv.ts";
import { sv } from "./catalogue/sv.ts";
import * as i18n from "./index.ts";
import { withMeTexts } from "./me.ts";
import { message, translator } from "./translate.ts";

describe("the texts of Hantera NortFox ID", () => {
  it("are written in the language of the texts that they join, with their values", () => {
    const swedish = withMeTexts(translator("sv", sv));
    expect(swedish.language).toBe("sv");
    expect(swedish.t("me.page.title")).toBe("Hantera ditt NortFox ID");
    expect(swedish.t("me.page.back-to-company", { company: "Testbolaget Lambda AB" })).toBe("Tillbaka till Testbolaget Lambda AB");
    const english = withMeTexts(translator("en", en));
    expect(english.language).toBe("en");
    expect(english.t("me.page.title")).toBe(meEn["me.page.title"]);
    expect(english.t("me.page.back-to-company", { company: "Testbolaget Lambda AB" })).toBe("Back to Testbolaget Lambda AB");
  });

  it("leave every other text as it was, in the same language", () => {
    const swedish = withMeTexts(translator("sv", sv));
    expect(swedish.t("outside.skip")).toBe("Hoppa till innehållet");
    expect(swedish.t("health.up", { version: "1.2.3" })).toBe("Servern är uppe. Version 1.2.3.");
    expect(withMeTexts(translator("en", en)).t("outside.skip")).toBe("Skip to content");
  });

  it("are written from a message too, as every other text is", () => {
    const swedish = withMeTexts(translator("sv", sv));
    expect(swedish.text(message("me.sections.activity"))).toBe(meSv["me.sections.activity"]);
    expect(swedish.text(message("me.page.back-to-company", { company: "Testbolaget Lambda AB" }))).toBe("Tillbaka till Testbolaget Lambda AB");
    expect(swedish.text(message("health.answered", { status: 503 }))).toBe("Servern svarade med status 503.");
  });

  it("name the personal e-mail address as the recovery screen does, which changes the same address", () => {
    expect([meSv["me.personal.email"], sv["recovery.personal-email"]]).toEqual(["Personlig e-post", "Personlig e-post"]);
    expect([meEn["me.personal.email"], en["recovery.personal-email"]]).toEqual(["Personal email", "Personal email"]);
    // No text of the two screens names it another way.
    const texts = [...Object.entries(meEn), ...Object.entries(en).filter(([key]) => key.startsWith("recovery."))].map(([key, text]) => `${key}: ${JSON.stringify(text)}`);
    expect(texts.filter((text) => /personal e-mail/iu.test(text))).toEqual([]);
    expect(texts.filter((text) => /personal email/iu.test(text)).length).toBeGreaterThanOrEqual(6);
  });

  it("are no part of the package's first entry, which the web app's first file holds", () => {
    const words = new Set<unknown>(Object.values(i18n).flatMap((one) => (typeof one === "object" ? Object.keys(one) : [])));
    expect(words).toContain("outside.skip");
    expect([...words].filter((key) => typeof key === "string" && key.startsWith("me."))).toEqual([]);
  });
});
