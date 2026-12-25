// SPDX-License-Identifier: AGPL-3.0-only

// I18 (the owner's choice F of 2026-12-01): what a BankID verification may
// approve lives in one place, BANKID_VERIFIABLE, which startBankIdVerification
// and the change both read: updateMe without the e-mail address, and deleteMe.
// unlinkOidc joins with OIDC. Each order's text for the BankID app is in
// auth/bankid/texts.ts, whose test holds the deletion's (slice 2f, part 4).
// Every other change of login data needs the password. And an order's change
// is the body that the key's fingerprint keeps, without its verification, so
// the order and the key name the same change.

import { VERIFIED_CHANGES } from "@nortfox/contract";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { BANKID_VERIFIABLE, bankIdRefused, changeHashOf } from "./verification.ts";

describe("BANKID_VERIFIABLE", () => {
  it("the list of what BankID may approve is updateMe without the e-mail, unlinkOidc and deleteMe", () => {
    // No text for the BankID app: the texts live in the catalogues (auth/bankid/texts.ts).
    expect(BANKID_VERIFIABLE).toEqual({ updateMe: { passwordOnly: "email" }, unlinkOidc: {}, deleteMe: {} });
  });

  it("refuses every other change that takes a verification, by its operation: linkOidc among them", () => {
    expect(VERIFIED_CHANGES.filter((operation) => bankIdRefused(operation, {}) === "/operation")).toEqual(["enrolTotp", "updateTwoStep", "createRecoveryCode", "linkOidc"]);
  });

  it("approves unlinkOidc, of the provider its change names", () => {
    expect(bankIdRefused("unlinkOidc", { provider: "google" })).toBeUndefined();
  });

  it.each<[string, object, string | undefined]>([
    ["the name alone", { firstName: "Alva", lastName: "Ny" }, undefined],
    ["the mobile number alone", { mobile: "070-174 06 07" }, undefined],
    ["the mobile number taken away", { mobile: null }, undefined],
    ["the language with the name", { firstName: "Alva", lastName: "Ny", language: "en" }, undefined],
    ["the e-mail address", { email: "alva.ny@example.com" }, "/change/email"],
    ["the e-mail address with the name", { email: "alva.ny@example.com", firstName: "Alva", lastName: "Ny" }, "/change/email"],
    ["the e-mail address with the mobile number", { email: "alva.ny@example.com", mobile: "070-174 06 07" }, "/change/email"],
    ["the e-mail address with the language", { email: "alva.ny@example.com", language: "sv" }, "/change/email"],
  ])("approves updateMe with %s only when it holds no e-mail address", (_what, change, refused) => {
    expect(bankIdRefused("updateMe", change)).toBe(refused);
  });

  it("approves deleteMe", () => {
    expect(bankIdRefused("deleteMe", { confirmation: true })).toBeUndefined();
  });
});

describe("changeHashOf", () => {
  it("is the SHA-256 of the change's canonical JSON, without its verification, as the key's fingerprint keeps the body", () => {
    const expected = createHash("sha256").update('{"firstName":"Alva","lastName":"Ny","mobile":null}').digest();
    expect(changeHashOf({ firstName: "Alva", lastName: "Ny", mobile: null })).toEqual(expected);
    expect(changeHashOf({ mobile: null, firstName: "Alva", lastName: "Ny", verification: { bankIdOrderId: "nfb_made-up" } })).toEqual(expected);
    expect(changeHashOf({ mobile: null, firstName: "Alva", lastName: "Ny", verification: { password: "ett-lösenord" } })).toEqual(expected);
    expect(changeHashOf({ firstName: "Alva", lastName: "Annan", mobile: null })).not.toEqual(expected);
  });
});
