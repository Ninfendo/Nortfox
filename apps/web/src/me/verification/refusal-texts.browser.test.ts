// SPDX-License-Identifier: AGPL-3.0-only

import type { Problem } from "@nortfox/client";
import { describe, expect, it } from "vitest";

import { ME_TEXTS } from "../../../test/profile.ts";
import { fieldText, refusalText } from "./refusal-texts.ts";

const DETAIL = "Made-up detail of the server.";

/** The problem of a refusal, with a detail that no page may show. */
const problemOf = (status: number, code: string, extra: Partial<Problem> = {}): Problem => ({ type: "about:blank", title: "Made up", status, detail: DETAIL, code, ...extra });

/** A 400 with a problem at each of the fields, and one with the problem `code` at one field. */
const invalid = (...pointers: readonly string[]) => problemOf(400, "invalid-request", { errors: pointers.map((pointer) => ({ code: "bad-format", detail: DETAIL, pointer })) });
const invalidAs = (code: string, pointer: string) => problemOf(400, "invalid-request", { errors: [{ code, detail: DETAIL, pointer }] });

/** The text in both languages, or undefined for none. */
const inBoth = (text: ReturnType<typeof refusalText>) => (text === undefined ? undefined : [ME_TEXTS.sv.text(text), ME_TEXTS.en.text(text)]);

describe("the text of a refused change", () => {
  it.each([
    ["too-many-attempts", 429, "För många försök. Vänta en stund och försök igen.", "Too many attempts. Wait a while and try again."],
    ["server-busy", 503, "Servern är upptagen just nu. Vänta en stund och försök igen.", "The server is busy right now. Wait a while and try again."],
    ["verification-required", 422, "Ändringen måste verifieras. Ange ditt lösenord.", "The change must be verified. Enter your password."],
    ["bankid-login-required", 422, "Du har inte loggat in med BankID. Ange ditt lösenord i stället.", "You have not signed in with BankID. Enter your password instead."],
    ["password-verification-required", 422, "BankID räcker inte för den här ändringen. Ange ditt lösenord.", "BankID is not enough for this change. Enter your password."],
    [
      "bankid-failed",
      502,
      "BankID-verifieringen avbröts eller misslyckades. Försök igen eller använd lösenord.",
      "The BankID verification was cancelled or failed. Try again or use your password.",
    ],
    [
      "bankid-already-in-progress",
      422,
      "En BankID-verifiering pågår redan. Avsluta den i BankID-appen och försök igen.",
      "A BankID verification is already in progress. End it in the BankID app and try again.",
    ],
    [
      "bankid-unavailable",
      503,
      "BankID har underhåll just nu. Vänta en stund och försök igen, eller använd lösenord.",
      "BankID is down for maintenance right now. Wait a while and try again, or use your password.",
    ],
    ["bankid-not-configured", 422, "Den här installationen har inte BankID. Använd lösenord.", "This installation does not have BankID. Use your password."],
    [
      "identity-has-memberships",
      422,
      "Ditt NortFox ID är kvar, eftersom du har blivit användare i ett företag under tiden. Försök igen.",
      "Your NortFox ID is still there, since you have become a user in a company in the meantime. Try again.",
    ],
    ["idempotency-key-in-use", 409, "Ändringen pågår redan. Vänta en stund.", "The change is already being made. Wait a while."],
    ["idempotency-key-reused", 422, "Ändringen kunde inte skickas. Avbryt och börja om.", "The change could not be sent. Cancel and start again."],
    [
      "mail-not-configured",
      422,
      "Den här installationen kan inte skicka e-post, så e-postadressen går inte att byta. Kontakta den som driver installationen.",
      "This installation cannot send email, so the email address cannot be changed. Contact whoever runs the installation.",
    ],
    ["email-taken", 422, "E-postadressen finns redan på ett annat NortFox ID.", "Another NortFox ID already has this email address."],
    ["personal-identity-number-taken", 422, "Personnumret finns redan på ett annat NortFox ID.", "Another NortFox ID already has this personal identity number."],
    ["personal-identity-number-set", 422, "Ditt NortFox ID har redan ett personnummer.", "Your NortFox ID already has a personal identity number."],
    ["oidc-not-configured", 422, "Den här installationen har inte den leverantören längre.", "This installation no longer has that provider."],
    ["oidc-link-not-found", 422, "Kontot är inte kopplat längre.", "The account is no longer linked."],
    ["oidc-link-failed", 422, "Kopplingen gick inte att slutföra. Den gäller i 10 minuter och bara en gång.", "The link could not be completed. It works for 10 minutes and only once."],
    ["oidc-account-taken", 422, "Kontot är redan kopplat till ett annat NortFox ID.", "The account is already linked to another NortFox ID."],
    [
      "oidc-provider-linked",
      422,
      "Du har redan kopplat ett konto hos den här leverantören. Koppla bort det först.",
      "You have already linked an account at this provider. Unlink it first.",
    ],
  ])("of %s is the page's own, not the server's, in both languages", (code, status, swedish, english) => {
    expect(inBoth(refusalText(problemOf(status, code)))).toEqual([swedish, english]);
  });

  it.each([
    ["/firstName", "Ange ett förnamn på högst 100 tecken, på en rad.", "Enter a first name of at most 100 characters, on one line."],
    ["/lastName", "Ange ett efternamn på högst 100 tecken, på en rad.", "Enter a last name of at most 100 characters, on one line."],
    ["/email", "Ange en giltig e-postadress. Före @ får den inte ha å, ä eller ö.", "Enter a valid email address. Before the @ it may not have å, ä or ö."],
    ["/mobile", "Ange ett mobilnummer på högst 50 tecken, på en rad.", "Enter a mobile number of at most 50 characters, on one line."],
    ["/personalIdentityNumber", "Personnumret är inte giltigt. Kontrollera siffrorna.", "The personal identity number is not valid. Check the digits."],
  ])("of a 400 at %s is the page's own, by the field", (pointer, swedish, english) => {
    expect(inBoth(refusalText(invalid(pointer)))).toEqual([swedish, english]);
    expect(inBoth(fieldText(invalid(pointer), pointer))).toEqual([swedish, english]);
  });

  it.each([
    ["too-short", "Ange ett lösenord på 12 till 1024 tecken.", "Enter a password of 12 to 1024 characters."],
    ["too-long", "Ange ett lösenord på 12 till 1024 tecken.", "Enter a password of 12 to 1024 characters."],
    // Half a character, or more than 30 combining marks in a row: its length says nothing of what is wrong.
    ["invalid-value", "Lösenordet har tecken som inte går att använda. Ange ett annat.", "The password has characters that cannot be used. Enter another one."],
  ])("of a 400 at /newPassword is the page's own, by what is wrong: %s", (code, swedish, english) => {
    const problem = invalidAs(code, "/newPassword");
    expect(inBoth(refusalText(problem))).toEqual([swedish, english]);
    expect(inBoth(fieldText(problem, "/newPassword"))).toEqual([swedish, english]);
    expect(fieldText(problem, "/oldPassword")).toBeUndefined();
  });

  it.each([
    ["/verification", "Lösenordet stämmer inte.", "The password is not right."],
    ["/oldPassword", "Lösenordet stämmer inte.", "The password is not right."],
    ["/password", "Lösenordet stämmer inte.", "The password is not right."],
    ["/code", "Koden stämmer inte.", "The code is not right."],
    [
      "/orderId",
      "BankID-verifieringen avbröts eller misslyckades. Försök igen eller använd lösenord.",
      "The BankID verification was cancelled or failed. Try again or use your password.",
    ],
  ])("of a verification that failed at %s says what is wrong there", (pointer, swedish, english) => {
    const problem = problemOf(422, "verification-failed", { pointer });
    expect(inBoth(refusalText(problem))).toEqual([swedish, english]);
    expect(inBoth(fieldText(problem, pointer))).toEqual([swedish, english]);
  });

  it("stands on each field that a 400 points at, and on no other", () => {
    const both = invalid("/firstName", "/lastName");
    expect(inBoth(fieldText(both, "/firstName"))?.[0]).toBe("Ange ett förnamn på högst 100 tecken, på en rad.");
    expect(inBoth(fieldText(both, "/lastName"))?.[0]).toBe("Ange ett efternamn på högst 100 tecken, på en rad.");
    expect(fieldText(both, "/mobile")).toBeUndefined();
    expect(fieldText(problemOf(429, "too-many-attempts"), "/mobile")).toBeUndefined();
  });

  it("is a rule's own on the field that the rule points at", () => {
    const taken = problemOf(422, "personal-identity-number-taken", { pointer: "/personalIdentityNumber" });
    expect(inBoth(fieldText(taken, "/personalIdentityNumber"))?.[0]).toBe("Personnumret finns redan på ett annat NortFox ID.");
  });

  it("is none for an answer that is shown once: its card says that in words of its own, and shows no failure (security/start-link.ts)", () => {
    expect(refusalText(problemOf(409, "answer-shown-once"))).toBeUndefined();
  });

  it("is none for a refusal that these pages never meet", () => {
    expect(refusalText(problemOf(422, "made-up-code"))).toBeUndefined();
    expect(refusalText(invalid("/made-up", "/other"))).toBeUndefined();
    expect(refusalText(problemOf(422, "verification-failed"))).toBeUndefined();
    expect(refusalText(problemOf(422, "verification-failed", { pointer: "/made-up" }))).toBeUndefined();
  });
});
