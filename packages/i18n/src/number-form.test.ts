// SPDX-License-Identifier: AGPL-3.0-only

// Talformat's default, browser, reads the browser's languages (D49): the
// first one that is Swedish or English decides, and with neither the Swedish
// form holds, since the login page and the default language are Swedish. A
// tag's language is read in any case, and only as a whole: "svx" and "eng"
// are other languages. A fixed form ignores the languages.

import { describe, expect, it } from "vitest";
import { NUMBER_FORMS, NUMBER_FORM_SETTINGS, isNumberFormSetting, resolveNumberForm } from "./number-form.ts";

describe("the number forms", () => {
  it("are the two forms of Talformat, and its settings add browser first", () => {
    expect(NUMBER_FORMS).toEqual(["space-comma", "comma-point"]);
    expect(NUMBER_FORM_SETTINGS).toEqual(["browser", "space-comma", "comma-point"]);
  });

  it("know a setting", () => {
    expect(isNumberFormSetting("browser")).toBe(true);
    expect(isNumberFormSetting("comma-point")).toBe(true);
    expect(isNumberFormSetting("point-comma")).toBe(false);
  });
});

describe("resolveNumberForm", () => {
  it.each([
    [["sv-SE"], "space-comma"],
    [["sv"], "space-comma"],
    [["en-GB"], "comma-point"],
    [["en-US", "sv-SE"], "comma-point"],
    [["sv-FI", "en-US"], "space-comma"],
    [["de-DE", "en-US"], "comma-point"],
    [["de-DE"], "space-comma"],
    [["nb-NO", "da"], "space-comma"],
    [[], "space-comma"],
    // A tag's case does not count, and its language is the whole part before the first hyphen.
    // Each row gives another form than a rule that broke either would give.
    [["EN-us"], "comma-point"],
    [["de-DE", "EN-gb"], "comma-point"],
    [["de-DE", "SV-se", "en-US"], "space-comma"],
    [["svx", "en"], "comma-point"],
    [["eng", "sv-SE"], "space-comma"],
    [["svx", "eng", "en-GB"], "comma-point"],
    [["__proto__", "constructor"], "space-comma"],
  ] as const)("gives browser with %j the form %s", (languages, expected) => {
    expect(resolveNumberForm("browser", languages)).toBe(expected);
  });

  it("gives a fixed form whatever the languages", () => {
    expect(resolveNumberForm("space-comma", ["en-US"])).toBe("space-comma");
    expect(resolveNumberForm("comma-point", ["sv-SE"])).toBe("comma-point");
    expect(resolveNumberForm("comma-point", [])).toBe("comma-point");
  });
});
