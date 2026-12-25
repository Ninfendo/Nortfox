// SPDX-License-Identifier: AGPL-3.0-only

// The Swedish texts of Hantera NortFox ID, the pages of /me
// (docs/design/screens/profile.md; issue #148), the source of every text
// whose key starts with me.. They load with those pages, in both languages
// (me.ts), so the web app's first file does not hold them
// (scripts/guards/web-dist.ts). meEn.ts holds the same keys in English, and
// the type check fails on a key that one of them lacks. The rules of sv.ts
// hold here too. The object has the file's own name, by which the membership
// guard knows a catalogue (scripts/guards/membership.ts).
//
// The issue marks the established words, which the owner saw on the
// established identity page. Every other word is NortFox's own and
// provisional, and is marked so in a comment above its group.

export const meSv = {
  // The page: the link back, the greeting, "Logga ut", the heading and the
  // sections' names are established. Provisional: the link back to the
  // picker, "Avsnitt", the offline bar's text and the form of the document's
  // title.
  "me.page.back-to-company": "Tillbaka till {company}",
  "me.page.back-to-picker": "Tillbaka till Välj företag",
  "me.page.welcome": "Välkommen {name}",
  "me.page.logout": "Logga ut",
  "me.page.offline": "Du är offline. Att ändra dina uppgifter kräver anslutning.",
  "me.page.title": "Hantera ditt NortFox ID",
  "me.page.section": "Avsnitt",
  "me.title.section": "{section} | Hantera NortFox ID",
  "me.sections.personal": "Personuppgifter",
  "me.sections.activity": "Kontoaktivitet",
  "me.sections.about": "Om NortFox ID",

  // Personuppgifter: the headings, the rows' names and why the personnummer
  // is locked are established, the last without its condition, since a
  // personnummer never changes here. Provisional: "Inte tillagt", what a
  // screen reader reads in place of the personnummer's last four digits, and
  // the server-failed look's text.
  "me.personal.title": "Personuppgifter & inställningar",
  "me.personal.pin": "Personnummer",
  "me.personal.pin-hidden": "De fyra sista siffrorna visas inte.",
  "me.personal.pin-locked": "Du kan inte ändra ditt personnummer.",
  "me.personal.name": "Namn",
  "me.personal.email": "Personlig e-post",
  "me.personal.mobile": "Mobilnummer",
  "me.personal.missing": "Inte tillagt",
  "me.personal.settings": "Kontoinställningar",
  "me.personal.failed": "Servern svarade inte som väntat. Dina uppgifter kunde inte visas.",

  // Säkerhet's two-step choice, which Kontoaktivitet names too. Provisional.
  "me.security.two-step": "Fråga efter koden från appen",
  "me.security.two-step.new_device_90_days": "På nya enheter och var 90:e dag på en känd enhet",
  "me.security.two-step.every_login": "Vid varje inloggning",

  // Kontoaktivitet. Provisional: the intro, the columns' heads, the empty
  // state and the server-failed look's text.
  "me.activity.intro": "De 100 senaste händelserna för ditt NortFox ID, i alla företag. Nyast först.",
  "me.activity.none": "Inga händelser ännu.",
  "me.activity.failed": "Servern svarade inte som väntat. Händelserna kunde inte visas.",
  "me.activity.time": "Tid",
  "me.activity.event": "Händelse",
  "me.activity.details": "Detaljer",
  // The kinds of event, by the contract's names (ACCOUNT_EVENT_KINDS). "Inloggning via NortFox ID" is established, and the others are provisional.
  "me.activity.kind.sign-in": "Inloggning via NortFox ID",
  "me.activity.kind.sign-in-locked": "Inloggning spärrad",
  "me.activity.kind.verification-locked": "Verifiering spärrad",
  "me.activity.kind.recovery-locked": "Återställning spärrad",
  "me.activity.kind.logout": "Utloggning",
  "me.activity.kind.password-changed": "Lösenordet ändrat",
  "me.activity.kind.email-changed": "E-postadress ändrades",
  "me.activity.kind.mobile-changed": "Mobilnummer ändrat",
  "me.activity.kind.personal-identity-number-added": "Personnummer tillagt",
  "me.activity.kind.totp-changed": "Autentiseringsapp bytt",
  "me.activity.kind.two-step-changed": "Tvåstegsverifiering ändrad",
  "me.activity.kind.recovery-code-made": "Återställningskod skapad",
  "me.activity.kind.recovery-code-used": "Återställningskod använd",
  "me.activity.kind.password-reset": "Lösenordet återställt",
  "me.activity.kind.oidc-linked": "Konto kopplat",
  "me.activity.kind.oidc-unlinked": "Konto bortkopplat",
  "me.activity.kind.api-token-created": "API-nyckel skapad",
  "me.activity.kind.api-token-revoked": "API-nyckel återkallad",
  "me.activity.kind.consent-given": "Program fick åtkomst",
  "me.activity.kind.consent-revoked": "Programmets åtkomst återkallad",
  "me.activity.kind.mcp-token-revoked": "Programmets nyckel återkallad",
  "me.activity.kind.refresh-token-reused": "Återanvänd nyckel stoppad",
  "me.activity.kind.company-created": "Företag skapat",
  "me.activity.kind.company-left": "Lämnade företag",
  // The terms of an event's details. "Identifiering", "Applikation" and "IP-adress" are established, and the others are provisional.
  "me.activity.term.method": "Identifiering",
  "me.activity.term.second-step": "Andra steget",
  "me.activity.term.application": "Applikation",
  "me.activity.term.ip-address": "IP-adress",
  "me.activity.term.step": "Steg",
  "me.activity.term.lock-ends": "Spärren upphör",
  "me.activity.term.lock-ended": "Spärren upphörde",
  "me.activity.term.company": "Företag",
  "me.activity.term.name": "Namn",
  "me.activity.term.scopes": "Behörigheter",
  "me.activity.term.token": "Nyckel",
  "me.activity.term.account": "Konto",
  // Their values, by the contract's. "BankID" and "Webb" are established, and the others are provisional. An OIDC sign-in shows its provider and its account.
  "me.activity.outcome.succeeded": "Lyckades",
  "me.activity.outcome.failed": "Misslyckades",
  "me.activity.method.password-email": "Lösenord",
  "me.activity.method.password-personnummer": "Lösenord",
  "me.activity.method.bankid": "BankID",
  "me.activity.method.oidc": "Kopplat konto",
  "me.activity.second-step.totp": "Kod från appen",
  "me.activity.second-step.known-device": "Känd enhet",
  "me.activity.second-step.none": "Inget",
  "me.activity.application.web": "Webb",
  "me.activity.application.mcp-client": "MCP-klient",
  "me.activity.client-name": "”{name}”",
  "me.activity.account": "{provider}, {label}",
  "me.activity.step.password": "Lösenord",
  "me.activity.step.totp": "Kod från appen",
  "me.activity.token.access": "Åtkomstnyckel",
  "me.activity.token.refresh": "Förnyelsenyckel",

  // Om NortFox ID. Established. The second text leaves out its end, on full
  // control over who reaches the person's data: a company's system
  // administrators decide that here.
  "me.about.what":
    "NortFox ID är ditt personliga konto i NortFox. Det är huvudsakligen kopplat till dig som person snarare än till ditt företag. Genom att samla allt på ett ställe slipper du hålla ordning på olika inloggningar, även om du arbetar i flera olika företag.",
  "me.about.yours": "Du använder NortFox ID för att logga in och hantera dina personuppgifter.",
} as const;
