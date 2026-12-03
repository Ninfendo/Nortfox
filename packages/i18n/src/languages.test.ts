// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from "vitest";
import { LANGUAGES, isLanguage } from "./languages.ts";

describe("the languages", () => {
  it("are exactly Swedish and English, in that order", () => {
    expect(LANGUAGES).toEqual(["sv", "en"]);
  });

  it("know their own codes and no other", () => {
    expect(isLanguage("sv")).toBe(true);
    expect(isLanguage("en")).toBe(true);
    for (const other of ["de", "SV", "sv-SE", "en-GB", "", "nb", "da"]) {
      expect(isLanguage(other)).toBe(false);
    }
  });
});
