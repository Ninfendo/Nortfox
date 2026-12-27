// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from "vitest";
import { bankidEn, bankidSv, withBankIdTexts } from "./bankid.ts";
import { en } from "./catalogue/en.ts";
import { sv } from "./catalogue/sv.ts";
import * as i18n from "./index.ts";
import { withMeTexts } from "./me.ts";
import { message, translator } from "./translate.ts";

/**
 * BankID's recommended user messages, in Swedish and in English, copied from
 * its page for relying parties (https://developers.bankid.com), read on
 * 2026-12-04. One word differs: the page writes "gitligt" in RFA15B's
 * Swedish, a typo for "giltigt". RFA8's English has a curly apostrophe
 * there, and RFA17A's a straight one.
 */
const BANKIDS_OWN = {
  "bankid-view.rfa1": ["Starta BankID-appen.", "Start your BankID app."],
  "bankid-view.rfa3": ["Åtgärden avbröts. Försök igen.", "The action was cancelled. Please try again."],
  "bankid-view.rfa4": [
    "En identifiering eller underskrift pågår redan för ditt personnummer. Försök igen.",
    "An identification or signature is already in progress for your personal identity number. Please try again.",
  ],
  "bankid-view.rfa5": ["Något gick fel. Försök igen.", "Something went wrong. Please try again."],
  "bankid-view.rfa6": ["Åtgärden avbröts.", "The action was cancelled."],
  "bankid-view.rfa8": [
    "BankID-appen svarar inte. Kontrollera att den är startad och att du har internetanslutning. Försök sedan igen.",
    "The BankID app is not responding. Please check that it\u2019s started and that you have internet access. Try again.",
  ],
  "bankid-view.rfa9": [
    "Skriv in din säkerhetskod i BankID-appen och välj Identifiera eller Skriv under.",
    "Enter your security code in the BankID app and select Identify or Sign.",
  ],
  "bankid-view.rfa13": ["Försöker starta BankID-appen.", "Trying to start your BankID app."],
  "bankid-view.rfa15a": [
    "Söker efter BankID. Säkerställ att du har ett giltigt BankID på den här datorn. Om du har ett BankID på kort, sätt in kortet i kortläsaren.",
    "Searching for BankID. Make sure you have a valid BankID on this computer. If you have a BankID on card, please insert the card into your card reader.",
  ],
  "bankid-view.rfa15b": [
    "Söker efter BankID. Säkerställ att du har ett giltigt BankID på den här enheten.",
    "Searching for BankID. Make sure you have a valid BankID on this device.",
  ],
  "bankid-view.rfa16": [
    "Ditt BankID är för gammalt eller spärrat. Använd ett annat BankID eller skaffa ett nytt hos din bank.",
    "Your BankID is blocked or too old. Please use another BankID or get a new one from your bank.",
  ],
  "bankid-view.rfa17a": [
    "Du verkar inte ha BankID-appen/programmet. Installera den och skaffa ett BankID hos din bank.",
    "You don't seem to have the BankID app/program. Please install it and get a BankID from your bank.",
  ],
  "bankid-view.rfa17b": [
    "Misslyckades att läsa av QR-koden. Starta BankID-appen och läs av QR-koden.",
    "Failed to scan the QR code. Start the BankID app and scan the QR code.",
  ],
  "bankid-view.rfa21": ["En identifiering eller underskrift pågår.", "An identification or signing is in progress."],
  "bankid-view.rfa22": ["Något gick fel. Försök igen.", "Something went wrong. Please try again."],
} as const;

describe("the texts of the BankID view", () => {
  it("hold the owner's own words for a page that has asked too often, which tries again by itself", () => {
    expect([bankidSv["bankid-view.too-many-requests"], bankidEn["bankid-view.too-many-requests"]]).toEqual(["För många försök just nu. Sidan försöker igen av sig själv.", "Too many attempts right now. The page tries again by itself."]);
  });

  it("hold BankID's recommended user messages word for word, in both languages, and no other as BankID's", () => {
    const held = Object.keys(bankidSv).filter((key) => key.startsWith("bankid-view.rfa")) as (keyof typeof BANKIDS_OWN)[];
    expect(Object.fromEntries(held.map((key) => [key, [bankidSv[key], bankidEn[key]]]))).toEqual(BANKIDS_OWN);
  });

  it("hold NortFox's own words that issue #153 and login.md, section 4, give", () => {
    expect(bankidSv["bankid-view.update-app"]).toBe("Uppdatera BankID-appen till den senaste versionen och försök sedan igen.");
    expect(bankidEn["bankid-view.update-app"]).toBe("Update the BankID app to the latest version, then try again.");
    expect(bankidSv["bankid-view.unknown-person"]).toBe("Inget NortFox ID har det här personnumret. Logga in på annat sätt och lägg till personnumret under Hantera NortFox ID.");
    expect(bankidSv["bankid-view.qr-code"]).toBe("QR-kod för BankID. Tryck för att visa den i helskärm.");
    expect(bankidSv["bankid-view.extend"]).toBe("Förläng tiden");
    expect(bankidSv["bankid-view.last-seconds"]).toBe("30 sekunder kvar. Välj Förläng tiden för att få mer tid.");
    expect(bankidSv["bankid-view.time-out"]).toBe("Tiden för QR-koden har gått ut.");
    expect(bankidSv["bankid-view.password-step"]).toBe("Verifiera med lösenord");
    expect(bankidSv["bankid-view.password-intro"]).toBe("Verifiera aktiveringen av e-legitimation genom att ange ditt lösenord.");
    expect(bankidSv["bankid-view.verify"]).toBe("Verifiera");
    expect(bankidSv["bankid-view.scan-help"]).toBe("Hjälp att skanna QR-koden");
    expect(bankidSv["bankid-view.start-app"]).toBe("Starta BankID-appen");
    expect(bankidSv["bankid-view.use-this-device"]).toBe("Öppna BankID på den här enheten");
    expect(bankidSv["bankid-view.use-other-device"]).toBe("Använd BankID på en annan enhet");
  });

  it("name the button by its own words in the text that tells of it", () => {
    expect(bankidSv["bankid-view.last-seconds"]).toContain(bankidSv["bankid-view.extend"]);
    expect(bankidEn["bankid-view.last-seconds"]).toContain(bankidEn["bankid-view.extend"]);
  });

  it("never write BankID-inloggning, which BankID's rules for its name do not allow, nor do the first file's", () => {
    const words = [...Object.entries(bankidSv), ...Object.entries(sv)].map(([key, text]) => `${key}: ${JSON.stringify(text)}`);
    expect(words.filter((text) => /bankid-inloggning/iu.test(text))).toEqual([]);
  });

  it("are written in the language of the texts that they join, with their values", () => {
    const swedish = withBankIdTexts(translator("sv", sv));
    expect(swedish.language).toBe("sv");
    expect(swedish.t("bankid-view.time-left", { time: "0:45" })).toBe("Tid kvar 0:45");
    expect(swedish.t("bankid-view.minutes-left", { count: 1 })).toBe("1 minut kvar.");
    expect(swedish.t("bankid-view.minutes-left", { count: 5 })).toBe("5 minuter kvar.");
    expect(swedish.t("bankid-view.seconds-left", { count: 50 })).toBe("50 sekunder kvar.");
    const english = withBankIdTexts(translator("en", en));
    expect(english.language).toBe("en");
    expect(english.t("bankid-view.time-left", { time: "0:45" })).toBe("Time left 0:45");
    expect(english.t("bankid-view.minutes-left", { count: 1 })).toBe("1 minute left.");
  });

  it("leave every other text as it was, from a message too, and join the texts of Hantera NortFox ID", () => {
    const swedish = withBankIdTexts(translator("sv", sv));
    expect(swedish.t("outside.skip")).toBe("Hoppa till innehållet");
    expect(swedish.text(message("health.answered", { status: 503 }))).toBe("Servern svarade med status 503.");
    expect(swedish.text(message("bankid-view.rfa1"))).toBe(bankidSv["bankid-view.rfa1"]);
    const inProfile = withBankIdTexts(withMeTexts(translator("sv", sv)));
    expect(inProfile.t("me.page.title")).toBe("Hantera ditt NortFox ID");
    expect(inProfile.t("bankid-view.rfa1")).toBe("Starta BankID-appen.");
  });

  it("are no part of the package's first entry, which the web app's first file holds", () => {
    const words = new Set<unknown>(Object.values(i18n).flatMap((one) => (typeof one === "object" ? Object.keys(one) : [])));
    expect(words).toContain("login.with-bankid");
    expect([...words].filter((key) => typeof key === "string" && key.startsWith("bankid-view."))).toEqual([]);
  });
});
