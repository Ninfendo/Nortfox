// SPDX-License-Identifier: AGPL-3.0-only

// The Swedish texts of the BankID view (docs/design/screens/login.md,
// section 4; issue #153, section 9), the source of every text whose key
// starts with bankid-view.. They load with that view, in both languages
// (bankid.ts), so the web app's first file does not hold them
// (scripts/guards/web-dist.ts). bankidEn.ts holds the same keys in English,
// and the type check fails on a key that one of them lacks. The rules of
// sv.ts hold here too. The object has the file's own name, by which the
// membership guard knows a catalogue (scripts/guards/membership.ts). The
// texts that BankID's app shows, bankid.app-text., are the server's, and
// stand in sv.ts.

export const bankidSv = {
  // BankID's own words, not provisional: its recommended user messages, by
  // the codes that it gives them, word for word from its page for relying
  // parties (https://developers.bankid.com, read on 2026-12-04). A text
  // changes only when BankID's does. One word differs: in RFA15B the page
  // writes "gitligt", a typo. RFA5 and RFA22 are two messages with the same
  // words. status-texts.ts says which code of an answer shows which.
  "bankid-view.rfa1": "Starta BankID-appen.",
  "bankid-view.rfa3": "Åtgärden avbröts. Försök igen.",
  "bankid-view.rfa4": "En identifiering eller underskrift pågår redan för ditt personnummer. Försök igen.",
  "bankid-view.rfa5": "Något gick fel. Försök igen.",
  "bankid-view.rfa6": "Åtgärden avbröts.",
  "bankid-view.rfa8": "BankID-appen svarar inte. Kontrollera att den är startad och att du har internetanslutning. Försök sedan igen.",
  "bankid-view.rfa9": "Skriv in din säkerhetskod i BankID-appen och välj Identifiera eller Skriv under.",
  "bankid-view.rfa13": "Försöker starta BankID-appen.",
  "bankid-view.rfa15a": "Söker efter BankID. Säkerställ att du har ett giltigt BankID på den här datorn. Om du har ett BankID på kort, sätt in kortet i kortläsaren.",
  "bankid-view.rfa15b": "Söker efter BankID. Säkerställ att du har ett giltigt BankID på den här enheten.",
  "bankid-view.rfa16": "Ditt BankID är för gammalt eller spärrat. Använd ett annat BankID eller skaffa ett nytt hos din bank.",
  "bankid-view.rfa17a": "Du verkar inte ha BankID-appen/programmet. Installera den och skaffa ett BankID hos din bank.",
  "bankid-view.rfa17b": "Misslyckades att läsa av QR-koden. Starta BankID-appen och läs av QR-koden.",
  "bankid-view.rfa21": "En identifiering eller underskrift pågår.",
  "bankid-view.rfa22": "Något gick fel. Försök igen.",

  // NortFox's own words, which the owner has chosen, so not provisional: the
  // text of a 429, after which the page asks again by itself. The server's
  // text of one names Retry-After, a header that no person sees.
  "bankid-view.too-many-requests": "För många försök just nu. Sidan försöker igen av sig själv.",

  // NortFox's own words, provisional: what BankID gives no message for, the
  // QR code's button, the code in full screen, the time that it shows, what a
  // screen reader hears of that time, the help to scan it, the link that opens
  // the app on this device, the two links that switch between the devices, and
  // the password step of a person's first sign-in with BankID. The established system's own words are that step's
  // text, password-intro.
  "bankid-view.update-app": "Uppdatera BankID-appen till den senaste versionen och försök sedan igen.",
  "bankid-view.unknown-person": "Inget NortFox ID har det här personnumret. Logga in på annat sätt och lägg till personnumret under Hantera NortFox ID.",
  "bankid-view.qr-code": "QR-kod för BankID. Tryck för att visa den i helskärm.",
  "bankid-view.full-screen": "QR-kod för BankID i helskärm",
  "bankid-view.full-screen-code": "QR-kod för BankID. Tryck för att stänga helskärmen.",
  "bankid-view.time-left": "Tid kvar {time}",
  "bankid-view.extend": "Förläng tiden",
  "bankid-view.minutes-left": { one: "{count} minut kvar.", other: "{count} minuter kvar." },
  "bankid-view.seconds-left": "{count} sekunder kvar.",
  "bankid-view.last-seconds": "30 sekunder kvar. Välj Förläng tiden för att få mer tid.",
  "bankid-view.time-out": "Tiden för QR-koden har gått ut.",
  "bankid-view.scan-help": "Hjälp att skanna QR-koden",
  "bankid-view.scan-help-text": "Öppna BankID-appen på telefonen och välj att skanna QR-koden. Håll telefonen på en armlängds avstånd från koden.",
  "bankid-view.start-app": "Starta BankID-appen",
  "bankid-view.use-this-device": "Öppna BankID på den här enheten",
  "bankid-view.use-other-device": "Använd BankID på en annan enhet",
  "bankid-view.password-step": "Verifiera med lösenord",
  "bankid-view.password-intro": "Verifiera aktiveringen av e-legitimation genom att ange ditt lösenord.",
  "bankid-view.verify": "Verifiera",
} as const;
