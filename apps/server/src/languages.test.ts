// SPDX-License-Identifier: AGPL-3.0-only

// packages/i18n offers exactly the languages that the contract takes as a
// person's Språk, and the contract refuses any other (issue #13, I12): so no
// other language reaches a screen, a mail or a record that NortFox makes
// (BFL 1 kap. 4 §).

import { LANGUAGES as CONTRACT_LANGUAGES, bodySchema, fieldIssues, updateMe } from "@nortfox/contract";
import { LANGUAGES, isLanguage } from "@nortfox/i18n";
import { describe, expect, it } from "vitest";
import { z } from "zod";

describe("the languages", () => {
  it("of packages/i18n are the contract's, in its order", () => {
    expect(LANGUAGES).toEqual(CONTRACT_LANGUAGES);
    expect(LANGUAGES).toEqual(["sv", "en"]);
  });

  it.each(["de", "SV", "sv-SE", "nb", ""])("refuse %j as Språk in updateMe, with 400 invalid-value at /language", (language) => {
    expect(isLanguage(language)).toBe(false);
    const parsed = (bodySchema(updateMe) ?? z.never()).safeParse({ language }, { reportInput: true });
    expect(parsed.success).toBe(false);
    const issues = parsed.success ? [] : fieldIssues(parsed.error.issues);
    expect(issues).toEqual([{ code: "invalid-value", text: "one-of", pointer: "/language", data: { allowed: ["sv", "en"], value: language } }]);
  });

  it.each(LANGUAGES)("take %s as Språk in updateMe", (language) => {
    expect((bodySchema(updateMe) ?? z.never()).safeParse({ language }).success).toBe(true);
  });
});
