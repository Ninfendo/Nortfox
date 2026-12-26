// SPDX-License-Identifier: AGPL-3.0-only

// The text that the BankID app shows for each action (issue section 7, the
// owner's answer 7; plan F30 and 2.17): a short fixed text with no personal
// data and no value of the change, so the person can tell what they
// approve. The login's is in Swedish, since the login page is. A
// verification's is in the person's language: updateMe's by what the change
// holds, the name, the mobile number, its removal, or the name with the
// mobile number or its removal. The texts live in packages/i18n's
// catalogues, under bankid.app-text.

import { VERIFIED_CHANGES, type VerifiedChange } from "@nortfox/contract";
import { sv } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { describe, expect, it } from "vitest";
import { BANKID_VERIFIABLE, bankIdRefused } from "../../users/verification.ts";
import { loginText, verificationText } from "./texts.ts";

describe("the texts in the BankID app", () => {
  it("each action's text, in Swedish and English, word for word as issue section 7 gives it", () => {
    expect(loginText()).toBe("Logga in på NortFox");
    const table: readonly (readonly [VerifiedChange, object, string, string])[] = [
      ["updateMe", { firstName: "Alva", lastName: "Ny" }, "Godkänn ändring av namn på ditt NortFox ID", "Approve the change of name on your NortFox ID"],
      ["updateMe", { mobile: "070-174 06 07" }, "Godkänn ändring av mobilnummer på ditt NortFox ID", "Approve the change of mobile number on your NortFox ID"],
      ["updateMe", { mobile: null }, "Godkänn borttagning av mobilnummer på ditt NortFox ID", "Approve the removal of the mobile number from your NortFox ID"],
      ["updateMe", { firstName: "Alva", lastName: "Ny", mobile: "070-174 06 07" }, "Godkänn ändring av ditt NortFox ID", "Approve the change of your NortFox ID"],
      ["unlinkOidc", { provider: "google" }, "Godkänn bortkoppling av ett kopplat konto från ditt NortFox ID", "Approve unlinking a linked account from your NortFox ID"],
      ["deleteMe", {}, "Godkänn borttagning av ditt NortFox ID", "Approve the deletion of your NortFox ID"],
    ];
    for (const [operation, change, swedish, english] of table) {
      expect(verificationText(operation, change, "sv"), `${operation} ${JSON.stringify(change)}`).toBe(swedish);
      expect(verificationText(operation, change, "en"), `${operation} ${JSON.stringify(change)}`).toBe(english);
    }
  });

  it("updateMe's text by the change: the name, the mobile number, its removal, the mixed one", () => {
    const text = (change: object): string => verificationText("updateMe", change, "sv");
    expect(text({ firstName: "Alva", lastName: "Ny" })).toBe(sv["bankid.app-text.name"]);
    // The language beside a field changes nothing: it needs no verification.
    expect(text({ firstName: "Alva", lastName: "Ny", language: "en" })).toBe(sv["bankid.app-text.name"]);
    expect(text({ mobile: "070-174 06 07" })).toBe(sv["bankid.app-text.mobile"]);
    expect(text({ mobile: "070-174 06 07", language: "sv" })).toBe(sv["bankid.app-text.mobile"]);
    expect(text({ mobile: null })).toBe(sv["bankid.app-text.mobile-removed"]);
    expect(text({ firstName: "Alva", lastName: "Ny", mobile: "070-174 06 07" })).toBe(sv["bankid.app-text.login-data"]);
    expect(text({ firstName: "Alva", lastName: "Ny", mobile: null })).toBe(sv["bankid.app-text.login-data"]);
    expect(text({ firstName: "Alva", lastName: "Ny", mobile: null, language: "en" })).toBe(sv["bankid.app-text.login-data"]);
  });

  it("an updateMe change with neither the name nor the mobile number gets the general text of the change of the NortFox ID", () => {
    expect(verificationText("updateMe", { language: "en" }, "sv")).toBe("Godkänn ändring av ditt NortFox ID");
    expect(verificationText("updateMe", {}, "en")).toBe("Approve the change of your NortFox ID");
  });

  it("holds no value of the change and no personal data: the same text for any name or number", () => {
    for (const language of ["sv", "en"] as const) {
      expect(verificationText("updateMe", { firstName: "Bo", lastName: "Ek" }, language)).toBe(verificationText("updateMe", { firstName: "Alva", lastName: "Ny" }, language));
      expect(verificationText("updateMe", { mobile: "070-174 06 07" }, language)).toBe(verificationText("updateMe", { mobile: "073-000 00 01" }, language));
      expect(verificationText("unlinkOidc", { provider: "google" }, language)).toBe(verificationText("unlinkOidc", { provider: "login-example" }, language));
      expect(verificationText("updateMe", { firstName: "Alva", lastName: "Ny" }, language)).not.toContain("Alva");
    }
  });

  it("has a text for each operation that BankID may approve, and none for the others, which the start refuses before it", () => {
    const approved = VERIFIED_CHANGES.filter((operation) => bankIdRefused(operation, {}) === undefined);
    expect([...approved].sort()).toEqual(Object.keys(BANKID_VERIFIABLE).sort());
    for (const operation of approved) {
      expect(verificationText(operation, {}, "sv")).toMatch(/^Godkänn /);
    }
    for (const operation of VERIFIED_CHANGES.filter((each) => !approved.includes(each))) {
      expect(() => verificationText(operation, {}, "sv")).toThrow(`BankID approves no ${operation}, so its order has no text.`);
    }
  });

  it("every text fits BankID's 1,500 characters of base64 and is plain text on one line", () => {
    const keys = Object.keys(sv).filter((key) => key.startsWith("bankid.app-text."));
    expect(keys.sort()).toEqual([
      "bankid.app-text.deletion",
      "bankid.app-text.login",
      "bankid.app-text.login-data",
      "bankid.app-text.mobile",
      "bankid.app-text.mobile-removed",
      "bankid.app-text.name",
      "bankid.app-text.unlink",
    ]);
    for (const key of keys) {
      for (const text of [sv[key as keyof typeof sv], en[key as keyof typeof en]]) {
        if (typeof text !== "string") {
          throw new Error(`${key} is no plain text.`);
        }
        expect(Buffer.from(text, "utf8").toString("base64").length).toBeLessThanOrEqual(1500);
        expect(text).not.toMatch(/[\n\r*_#`]/);
      }
    }
  });
});
