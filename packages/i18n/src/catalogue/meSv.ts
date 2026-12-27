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
  // The page: the greeting, "Logga ut", the heading and the sections' names
  // are established. Provisional: both links back, "Avsnitt", the offline
  // bar's text, what the server-failed look says over what an earlier read
  // gave, what it says when the section itself could not be read, and the
  // form of the document's title.
  "me.page.back-to-company": "Tillbaka till {company}",
  "me.page.back-to-picker": "Tillbaka till Välj företag",
  "me.page.welcome": "Välkommen {name}",
  "me.page.logout": "Logga ut",
  "me.page.offline": "Du är offline. Att ändra dina uppgifter kräver anslutning.",
  "me.page.old": "Servern svarade inte som väntat. Det som visas kan vara gammalt.",
  "me.page.section-failed": "Servern svarade inte som väntat. Avsnittet kunde inte visas.",
  "me.page.title": "Hantera ditt NortFox ID",
  "me.page.section": "Avsnitt",
  "me.title.section": "{section} | Hantera NortFox ID",
  "me.sections.personal": "Personuppgifter",
  "me.sections.activity": "Kontoaktivitet",
  "me.sections.privacy": "Data och integritet",
  "me.sections.terms": "Avtal och villkor",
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

  // Säkerhet's two-step choices, which Kontoaktivitet names too. Provisional.
  "me.security.two-step.new_device_90_days": "På nya enheter och var 90:e dag på en känd enhet",
  "me.security.two-step.every_login": "Vid varje inloggning",

  // Kontoaktivitet: the heading over the list, the line under it, and the
  // form of an event's line with the one thing that it is about are
  // established. Provisional: the empty state and the server-failed look's
  // text.
  "me.activity.title": "Senaste aktiviteten på ditt konto",
  "me.activity.intro": "Här visar vi upp till de senaste 100 händelserna på ditt konto.",
  "me.activity.none": "Inga händelser ännu.",
  "me.activity.failed": "Servern svarade inte som väntat. Händelserna kunde inte visas.",
  "me.activity.line": "{event} - {thing}",
  // A sign-in, by its outcome. "Inloggning via NortFox ID" is established, from the established behandlingshistorik. The words of one that failed are provisional.
  "me.activity.sign-in.succeeded": "Inloggning via NortFox ID",
  "me.activity.sign-in.failed": "Misslyckad inloggning via NortFox ID",
  // A change of Språk, by the new value. Established.
  "me.activity.language.sv": "Språk ändrades till svenska",
  "me.activity.language.en": "Språk ändrades till engelska",
  // The other kinds of event, by the contract's names (ACCOUNT_EVENT_KINDS). "E-postadress ändrades" is established, and the others are provisional. "Språk ändrades" stands for a change that names no language, which the server never gives.
  "me.activity.kind.sign-in-locked": "Inloggning spärrades",
  "me.activity.kind.verification-locked": "Verifiering spärrades",
  "me.activity.kind.recovery-locked": "Återställning spärrades",
  "me.activity.kind.logout": "Utloggning",
  "me.activity.kind.password-changed": "Lösenord ändrades",
  "me.activity.kind.email-changed": "E-postadress ändrades",
  "me.activity.kind.mobile-changed": "Mobilnummer ändrades",
  "me.activity.kind.language-changed": "Språk ändrades",
  "me.activity.kind.personal-identity-number-added": "Personnummer lades till",
  "me.activity.kind.totp-changed": "Autentiseringsapp byttes",
  "me.activity.kind.two-step-changed": "Tvåstegsverifiering ändrades",
  "me.activity.kind.recovery-code-made": "Återställningskod skapades",
  "me.activity.kind.recovery-code-used": "Återställningskod användes",
  "me.activity.kind.password-reset": "Lösenord återställdes",
  "me.activity.kind.oidc-linked": "Konto kopplades",
  "me.activity.kind.oidc-unlinked": "Konto kopplades bort",
  "me.activity.kind.api-token-created": "API-nyckel skapades",
  "me.activity.kind.api-token-revoked": "API-nyckel återkallades",
  "me.activity.kind.consent-given": "Program fick åtkomst",
  "me.activity.kind.consent-revoked": "Programmets åtkomst återkallades",
  "me.activity.kind.mcp-token-revoked": "Programmets nyckel återkallades",
  "me.activity.kind.refresh-token-reused": "Återanvänd nyckel stoppades",
  "me.activity.kind.company-created": "Företag skapades",
  "me.activity.kind.company-left": "Lämnade företag",
  // What an event's line has at its end, beside a name that somebody else wrote. Provisional.
  "me.activity.application.mcp-client": "MCP-klient",
  "me.activity.application.compatible-client": "Integration",
  "me.activity.client-name": "”{name}”",
  "me.activity.account": "{provider}, {label}",

  // Data och integritet (issue #245): the heading and the link are
  // established. The text is provisional: it says who wrote the notice.
  "me.privacy.notice": "Integritetsmeddelande",
  "me.privacy.intro": "Här kan du läsa hur dina personuppgifter behandlas. Integritetsmeddelandet kommer från den som driver den här installationen av NortFox.",
  "me.privacy.read": "Läs hela integritetsmeddelandet",

  // Avtal och villkor (issue #245). Provisional.
  "me.terms.intro": "Här hittar du villkoren för att använda NortFox. De kommer från den som driver den här installationen.",
  "me.terms.read": "Läs villkoren",

  // Om NortFox ID. Established. The second text leaves out its end, on full
  // control over who reaches the person's data: a company's system
  // administrators decide that here.
  "me.about.what":
    "NortFox ID är ditt personliga konto i NortFox. Det är huvudsakligen kopplat till dig som person snarare än till ditt företag. Genom att samla allt på ett ställe slipper du hålla ordning på olika inloggningar, även om du arbetar i flera olika företag.",
  "me.about.yours": "Du använder NortFox ID för att logga in och hantera dina personuppgifter.",
} as const;
