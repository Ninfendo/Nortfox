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
  "me.sections.security": "Säkerhet",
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
  // A row that is changed: "Ändra" and "Spara" are established, and "Avbryt"
  // is the dialog's, below. The button's whole name says which row it
  // changes, in lower case: "Ändra namn". The names' fields and their texts
  // are the invitation page's.
  "me.personal.change": "Ändra",
  "me.personal.change-row": "Ändra {row}",
  "me.personal.save": "Spara",
  // Provisional: "Ta bort mobilnummer", what the row says of a new address
  // that waits for its code, right after the code was sent and later, when
  // the page reads the change, and what it says once the change has ended.
  "me.personal.remove-mobile": "Ta bort mobilnummer",
  "me.personal.email-sent": "Vi har skickat en kod med sex siffror till {address}. Den gäller i 20 minuter. Den gamla adressen gäller tills koden är rätt.",
  "me.personal.email-waits": "Vi har skickat en kod med sex siffror till {address}. Den gäller till {time}. Den gamla adressen gäller tills koden är rätt.",
  "me.personal.email-ended": "Koden gäller inte längre, och e-postadressen är inte ändrad. Välj Ändra för att börja om.",
  // A personnummer that is added: the recommendation is established, without
  // its words about recovering the account. Provisional: the button, which
  // is its dialog's title too, the dialog's text, the field's help text and
  // its error, the dialog's button, and what the row says right after.
  "me.personal.pin-add": "Lägg till personnummer",
  "me.personal.pin-recommended": "Vi rekommenderar att du fyller i ett personnummer. Detta gör det möjligt att logga in via e-legitimation.",
  "me.personal.pin-intro": "Personnumret kan inte ändras efteråt. Med personnummer kan du logga in med BankID, och en återställningskod slutar gälla.",
  "me.personal.pin-hint": "ÅÅÅÅMMDD-NNNN",
  "me.personal.pin-malformed": "Ange personnumret med tolv siffror, ÅÅÅÅMMDD-NNNN.",
  "me.personal.pin-save": "Lägg till",
  "me.personal.pin-added": "Nästa gång du loggar in med BankID ber vi om ditt lösenord en gång.",

  // The verification dialog, which asks for proof of one change: the title
  // is established, and so are the text that names both proofs and
  // "Avbryt", which the rows have too. Provisional: the text of the password
  // alone, the password field's help text and its two errors, and what did
  // not happen when the server failed. "Lösenord", "Visa lösenord" and
  // "Verifiera" are the login page's and the recovery screen's.
  "me.verify.title": "Verifiera din identitet",
  "me.verify.intro": "Ange ditt lösenord för att spara ändringen.",
  "me.verify.password-only": "Den här ändringen kräver ditt lösenord.",
  "me.verify.password-missing": "Ange ditt lösenord.",
  "me.verify.password-wrong": "Lösenordet stämmer inte.",
  "me.verify.cancel": "Avbryt",
  "me.verify.not-saved": "Ändringen är inte sparad.",

  // BankID as the proof, in a session from a BankID login: the text of the
  // dialog, the button that chooses it, the line that stands in the
  // password's place, with the name of the dialog's button, and the way
  // back; the QR code's name, what is said while the order waits, and the
  // one text of an order that failed. Provisional, but for the first.
  "me.verify.intro-bankid": "För att en ändring av dina uppgifter på ditt NortFox ID ska genomföras krävs det att du verifierar din inloggning med antingen e-legitimation eller lösenord.",
  "me.verify.with-bankid": "Verifiera med BankID",
  "me.verify.bankid-chosen": "Du verifierar med BankID när du väljer {button}.",
  "me.verify.use-password": "Använd lösenord i stället",
  "me.verify.bankid-code": "QR-kod för BankID",
  "me.verify.bankid-waits": "Väntar på BankID.",
  "me.verify.bankid-failed": "BankID-verifieringen avbröts eller misslyckades. Försök igen eller använd lösenord.",

  // What a refused change says, by the server's code (the page never shows
  // the server's own text of one), and then by the field that a 400 names.
  // Provisional.
  "me.refusal.too-many-attempts": "För många försök. Vänta en stund och försök igen.",
  "me.refusal.server-busy": "Servern är upptagen just nu. Vänta en stund och försök igen.",
  "me.refusal.verification-required": "Ändringen måste verifieras. Ange ditt lösenord.",
  "me.refusal.bankid-login-required": "Du har inte loggat in med BankID. Ange ditt lösenord i stället.",
  "me.refusal.password-verification-required": "BankID räcker inte för den här ändringen. Ange ditt lösenord.",
  "me.refusal.bankid-already-in-progress": "En BankID-verifiering pågår redan. Avsluta den i BankID-appen och försök igen.",
  "me.refusal.bankid-unavailable": "BankID har underhåll just nu. Vänta en stund och försök igen, eller använd lösenord.",
  "me.refusal.bankid-not-configured": "Den här installationen har inte BankID. Använd lösenord.",
  "me.refusal.idempotency-key-in-use": "Ändringen pågår redan. Vänta en stund.",
  "me.refusal.idempotency-key-reused": "Ändringen kunde inte skickas. Avbryt och börja om.",
  "me.refusal.mail-not-configured": "Den här installationen kan inte skicka e-post, så e-postadressen går inte att byta. Kontakta den som driver installationen.",
  "me.refusal.email-taken": "E-postadressen finns redan på ett annat NortFox ID.",
  "me.refusal.personal-identity-number-taken": "Personnumret finns redan på ett annat NortFox ID.",
  "me.refusal.personal-identity-number-set": "Ditt NortFox ID har redan ett personnummer.",
  "me.refusal.oidc-not-configured": "Den här installationen har inte den leverantören längre.",
  "me.refusal.oidc-link-not-found": "Kontot är inte kopplat längre.",
  "me.refusal.oidc-link-failed": "Kopplingen gick inte att slutföra. Den gäller i 10 minuter och bara en gång.",
  "me.refusal.oidc-account-taken": "Kontot är redan kopplat till ett annat NortFox ID.",
  "me.refusal.oidc-provider-linked": "Du har redan kopplat ett konto hos den här leverantören. Koppla bort det först.",
  "me.refusal.identity-has-memberships": "Ditt NortFox ID är kvar, eftersom du har blivit användare i ett företag under tiden. Försök igen.",
  "me.refusal.first-name": "Ange ett förnamn på högst 100 tecken, på en rad.",
  "me.refusal.last-name": "Ange ett efternamn på högst 100 tecken, på en rad.",
  "me.refusal.email": "Ange en giltig e-postadress. Före @ får den inte ha å, ä eller ö.",
  "me.refusal.mobile": "Ange ett mobilnummer på högst 50 tecken, på en rad.",
  "me.refusal.personal-identity-number": "Personnumret är inte giltigt. Kontrollera siffrorna.",
  "me.refusal.new-password": "Ange ett lösenord på 12 till 1024 tecken.",
  "me.refusal.new-password-characters": "Lösenordet har tecken som inte går att använda. Ange ett annat.",

  // What a change did, said once it is saved. Provisional. The language's own
  // confirmation is the user menu's.
  "me.notice.name": "Namnet är sparat.",
  "me.notice.mobile-saved": "Mobilnumret är sparat.",
  "me.notice.mobile-removed": "Mobilnumret är borttaget.",
  "me.notice.email": "Den personliga e-posten är ändrad.",
  "me.notice.pin": "Personnumret är tillagt.",
  "me.notice.password": "Lösenordet är bytt.",
  "me.notice.two-step": "Tvåstegsverifieringen är sparad.",
  "me.notice.app": "Den nya appen gäller nu. Dina andra inloggningar har avslutats.",
  "me.notice.unlinked": "{name}-kontot är bortkopplat.",
  "me.notice.linked": "{name}-kontot är kopplat.",
  "me.notice.linked-account": "{name}-kontot {account} är kopplat.",

  // Säkerhet, a card for each block. "Byt lösenord", the first card's
  // heading and its button, is established. Provisional: the name of its
  // first field, what that field says when it is empty, the line about the
  // other sessions, and what the card says after a try that got no answer,
  // since either password may be the one that counts. "Nytt lösenord" and its hint are the reset page's
  // and the invitation page's.
  "me.security.password": "Byt lösenord",
  "me.security.old-password": "Nuvarande lösenord",
  "me.security.old-password-missing": "Ange ditt nuvarande lösenord.",
  "me.security.password-ends": "Dina andra inloggningar avslutas när du byter lösenord.",
  "me.security.password-unsure": "Det är inte säkert vilket lösenord som gäller. Behåll båda tills du har loggat in nästa gång.",
  // "Tvåstegsverifiering" is established. Provisional: the name of its
  // choice, the line about the other sessions, what its dialog says after a
  // try that got no answer, and the two choices, which Kontoaktivitet names
  // too.
  "me.security.two-step-title": "Tvåstegsverifiering",
  "me.security.two-step-legend": "Fråga efter koden från appen",
  "me.security.two-step-ends": "Dina andra inloggningar avslutas när du sparar.",
  "me.security.two-step-unsure": "Det är inte säkert att valet är sparat.",
  "me.security.two-step.new_device_90_days": "På nya enheter och var 90:e dag på en känd enhet",
  "me.security.two-step.every_login": "Vid varje inloggning",
  // "Autentiseringsapp" is a block of NortFox's own, and all its words are
  // provisional: the card's text and its button, and then the new app's
  // secret, with the whole name of its "Kopiera". The last four say what a
  // failure left: the key was made and its answer lost, the same while it is
  // uncertain which app counts, no key was made, and a confirmation got no
  // answer, so either app may be the one that counts.
  // "Nyckel", "Kopiera", the QR code's name and "Kod" are the invitation
  // page's and the login page's.
  "me.security.app": "Autentiseringsapp",
  "me.security.app-intro": "Koden från appen är det andra steget när du loggar in. Byter du telefon eller app lägger du till NortFox i den nya appen här.",
  "me.security.app-change": "Byt autentiseringsapp",
  "me.security.app-add": "Lägg till NortFox i den nya appen",
  "me.security.app-old-works": "Den gamla appen fungerar tills du har bekräftat med en kod från den nya.",
  "me.security.app-copy": "Kopiera nyckeln",
  "me.security.app-shown-once": "Nyckeln visas bara en gång.",
  "me.security.app-confirm": "Bekräfta",
  "me.security.app-lost": "Nyckeln kan inte visas igen. Den gamla appen gäller fortfarande. Välj Byt autentiseringsapp för att få en ny nyckel.",
  "me.security.app-lost-unsure": "Nyckeln kan inte visas igen. Välj Byt autentiseringsapp för att få en ny nyckel.",
  "me.security.app-not-made": "Den gamla appen gäller fortfarande.",
  "me.security.app-unsure": "Det är inte säkert vilken app som gäller. Behåll NortFox i båda apparna tills du har loggat in nästa gång.",
  // "Återställning", its button, "Viktig att spara!", the tip, "Ladda ner
  // kodfil" and the words of the box are established. Provisional: the
  // card's text, the line that the code shows only now, the whole name of
  // its "Kopiera", the file's name and its first line, what the box says
  // when it is not ticked, and why a NortFox ID with a personnummer has no
  // code. The last three say that the person may have no code that works:
  // after a lost answer the code was made for certain, or may have been, and
  // a code that showed went before the box was ticked. "Återställningskod", "Tillbaka" and
  // "Fortsätt" are the recovery screen's.
  "me.security.recovery": "Återställning",
  "me.security.recovery-intro": "Med en återställningskod kan du byta personlig e-post eller mobilnummer utan att vara inloggad. En ny kod ersätter den gamla.",
  "me.security.recovery-new": "Skapa en ny återställningskod",
  "me.security.recovery-once": "Koden visas bara nu. Ingen kan visa den igen, inte heller vi.",
  "me.security.recovery-important": "Viktig att spara!",
  "me.security.recovery-tip":
    "Tips: Spara den på ett säkert ställe där du lätt kan hitta den i framtiden som till exempel i en lösenordshanterare, onlinelagring eller skriv ut och lägg där du har andra viktiga papper.",
  "me.security.recovery-copy": "Kopiera koden",
  "me.security.recovery-file": "Ladda ner kodfil",
  "me.security.recovery-file-name": "nortfox-aterstallningskod.txt",
  "me.security.recovery-file-says": "Återställningskod för ett NortFox ID:",
  "me.security.recovery-saved": "Jag bekräftar att jag sparar denna kod på en säker plats där jag kan hitta den senare om jag behöver den för att återställa mitt konto i framtiden.",
  "me.security.recovery-not-saved": "Bekräfta att du har sparat koden.",
  "me.security.recovery-locked": "Ditt NortFox ID har ett personnummer, och då gäller ingen återställningskod.",
  "me.security.recovery-lost": "Koden kan inte visas igen. Den har redan ersatt den gamla, så du behöver en ny. Välj Skapa en ny återställningskod.",
  "me.security.recovery-unsure": "Den gamla återställningskoden kan ha slutat gälla. Skapa en ny, så att du har en som gäller.",
  "me.security.recovery-unsaved": "Den gamla återställningskoden gäller inte längre. Har du inte sparat den nya, skapa en till.",
  // "Kopplade konton", the person's accounts at the providers. Provisional,
  // all of it: the heading, the card's text, what a row says of its account,
  // the buttons and their whole names, what did not happen when the way to a
  // provider failed, and what the card says after an answer that got lost.
  "me.security.links": "Kopplade konton",
  "me.security.links-intro": "Ett kopplat konto kan logga in i stället för lösenordet. Att koppla kräver ditt lösenord.",
  "me.security.linked-to": "Kopplat till {account}",
  "me.security.not-linked": "Inte kopplat",
  "me.security.link": "Koppla",
  "me.security.link-named": "Koppla {name}",
  "me.security.unlink": "Koppla bort",
  "me.security.unlink-named": "Koppla bort {name}",
  "me.security.link-not-made": "Kontot är inte kopplat.",
  "me.security.link-lost": "Adressen till leverantören kan inte visas igen. Välj Koppla igen.",
  "me.security.unlink-unsure": "Det är inte säkert att kontot är bortkopplat.",

  // The link page, where a provider sends the person back to. All of it is
  // provisional: the heading, which is the document's title too, the line
  // under it, the one text of a visit that can link nothing, with its button,
  // what the page says after a try that got no answer, and what the
  // server-failed look says when the providers could not be read. The field,
  // "Avbryt" and "Koppla" are the dialog's and the card's.
  "me.link.title": "Koppla {name}-kontot",
  "me.link.intro": "Ange ditt lösenord för att koppla ditt {name}-konto till ditt NortFox ID.",
  "me.link.failed": "Kopplingen kunde inte slutföras. Börja om från Hantera NortFox ID.",
  "me.link.again": "Börja om",
  "me.link.unsure": "Det är inte säkert att kontot är kopplat.",
  "me.link.not-shown": "Servern svarade inte som väntat. Sidan kunde inte visas.",

  // Kontoaktivitet: the heading over the list, the line under it, and the
  // form of an event's line with the one thing that it is about are
  // established. Provisional: the empty state and the server-failed look's
  // text.
  "me.activity.title": "Senaste aktiviteten på ditt konto",
  "me.activity.intro": "Här visar vi upp till de senaste 100 händelserna på ditt konto.",
  "me.activity.none": "Inga händelser att visa.",
  "me.activity.failed": "Servern svarade inte som väntat. Händelserna kunde inte visas.",
  "me.activity.line": "{event} - {thing}",
  // A sign-in, by its outcome. The page lists one that succeeded only when it was on a new device (issue #247), and those words are established. The words of one that failed are provisional.
  "me.activity.sign-in.succeeded": "Inloggning på en ny enhet",
  "me.activity.sign-in.failed": "Misslyckad inloggning via NortFox ID",
  // A change of Språk, by the new value. Established.
  "me.activity.language.sv": "Språk ändrades till svenska",
  "me.activity.language.en": "Språk ändrades till engelska",
  // The other kinds of event that the page lists, by the contract's names (ACCOUNT_EVENT_KINDS): it lists no logout. "E-postadress ändrades" is established, and the others are provisional. "Språk ändrades" stands for a change that names no language, which the server never gives.
  "me.activity.kind.sign-in-locked": "Inloggning spärrades",
  "me.activity.kind.verification-locked": "Verifiering spärrades",
  "me.activity.kind.recovery-locked": "Återställning spärrades",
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
  // established. The text is provisional: it says who wrote the notice. So
  // is the last one, in their place when the address could not be read.
  "me.privacy.notice": "Integritetsmeddelande",
  "me.privacy.intro": "Här kan du läsa hur dina personuppgifter behandlas. Integritetsmeddelandet kommer från den som driver den här installationen av NortFox.",
  "me.privacy.read": "Läs hela integritetsmeddelandet",
  "me.privacy.failed": "Servern svarade inte som väntat. Det gick inte att se om det finns ett integritetsmeddelande.",

  // The deletion: its heading, which its button and its dialog have too, and
  // the texts on the page are established, but for what would not be true
  // here. The first list names no name, since that stays, and its last line
  // is NortFox's own; so are the last two of the second, which names no
  // subscription and no invoicing. The dialog's text, what it says after a
  // try that got no answer, and its two texts for the last system
  // administrator of a company, with the company's name and without it, are
  // NortFox's own. The one with the name, and the dialog's text on what each
  // company keeps, are the owner's choice, and the rest is provisional.
  "me.privacy.delete": "Radera NortFox ID",
  "me.privacy.delete-intro": "Det är viktigt att förstå vad som försvinner och inte försvinner om du raderar ditt NortFox ID.",
  "me.privacy.delete-final": "Observera: När ditt NortFox ID raderats kan du inte ångra den handlingen.",
  "me.privacy.removed": "Följande tas bort:",
  "me.privacy.removed-details": "Dina personuppgifter i NortFox ID - personnummer, e-post, mobilnummer",
  "me.privacy.removed-sign-in": "Dina inloggningsuppgifter",
  "me.privacy.removed-activity": "Din kontohistorik",
  "me.privacy.removed-programs": "Dina API-nycklar och programs åtkomst",
  "me.privacy.kept": "Följande påverkas inte:",
  "me.privacy.kept-company": "Information i NortFox kring ditt företag (bokföring, register och så vidare)",
  "me.privacy.kept-name": "Ditt namn i historiken, eftersom det är du som har gjort de registreringarna",
  "me.privacy.kept-history": "Företagens behandlingshistorik, med dina inloggningar där, personnummer och IP-adress när de användes, och dina behörigheter",
  "me.privacy.delete-means":
    "Detta innebär alltså att om du raderar ditt NortFox ID så kan du inte längre logga in i NortFox och hantera dina företag. Tänk på att ditt NortFox ID kan vara knutet till flera företag, så detta innebär inte att du tar bort kopplingen till ett specifikt företag, utan hela din inloggning till NortFox. Du kommer att få möjlighet att bekräfta raderingen innan ditt NortFox ID faktiskt raderas om du går vidare.",
  "me.privacy.delete-text":
    "Ditt NortFox ID raderas direkt och går inte att återställa. Du lämnar alla företag och loggas ut. Företagens behandlingshistorik finns också kvar, med dina inloggningar där, personnummer och IP-adress när de användes, och dina behörigheter. Den sparas så länge bokföringslagen kräver det, och företaget ansvarar för den.",
  "me.privacy.delete-unsure": "Det är inte säkert att ditt NortFox ID är raderat.",
  "me.privacy.last-administrator":
    "Du är den sista systemadministratören i {company}. Utse en till innan du raderar ditt NortFox ID. Finns ingen annan att utse kan den som driver installationen hjälpa dig.",
  "me.privacy.last-administrator-unnamed":
    "Du är den sista systemadministratören i ett av dina företag. Utse en till innan du raderar ditt NortFox ID. Finns ingen annan att utse kan den som driver installationen hjälpa dig.",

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
