# Screen spec: Hantera ditt NortFox ID

Applies [../rules.md](../rules.md). Where this spec differs from rules.md or [../app-shell.md](../app-shell.md), this spec wins. "The reference" means the established workflow named in [login.md](login.md). Built in plan slice 2g, right after 2d.

## The page

- **Entry.** The user menu's `Hantera NortFox ID` (app-shell.md). 2d leaves the entry out; 2g adds it.
- **Outside the company frame**, as in the reference: no sidebar and no company switcher. A slim top bar has one link, `Tillbaka till {företag}`, back to the company the person came from. The page uses the person's own style (Utseende).
- **Header** `Hantera ditt NortFox ID`, with the name and personal e-mail under it.
- **Side menu,** five items in this order: `Personuppgifter`, `Säkerhet`, `Kontoaktivitet`, `Data och integritet`, `Om NortFox ID`. A list of links; the current one has `aria-current="page"`. Tab moves from the menu into the section, whose heading takes focus when a section is chosen.
- **Under 768 px** the side menu becomes a select, `Avsnitt`, above the section. One column, 16 px gutters, no sideways scroll.
- **Browser only.** Every operation here needs a browser session; an API token gets 403 `session-required`.
- `getMe` (`GET /v1/me`) gives the name, personal e-mail, language, personnummer and mobile number when set, and the two-step setting.

## The verification dialog

One change, one verification. The person edits one value, presses `Spara`, and a dialog asks for proof.

- Title `Verifiera din inloggning`. Focus starts in `Lösenord`.
- The text depends on what may verify the change:
  - BankID offered too: `För att en ändring av dina uppgifter ska genomföras krävs det att du verifierar din inloggning med antingen e-legitimation eller lösenord.`
  - Otherwise: `Ange ditt lösenord för att spara ändringen.` In a session from a BankID login, the field has the help text `Den här ändringen kräver ditt lösenord.`
- `Lösenord` with the show/hide toggle; `Avbryt` and `Verifiera` (primary).
- **BankID as a second choice** only in a session from a BankID login, and only for four changes: the name, the mobile number, unlinking an account and deleting the NortFox ID. The link `Verifiera med BankID` replaces the field with the QR flow of [login.md](login.md#4-bankid) inside the dialog; `Avbryt` returns to the password. Operations: `startBankIdVerification` with the exact change, `collectBankIdVerification`, then the change with `verification: {bankIdOrderId}`.
- **Refusals** on the field: `verification-failed` (`Lösenordet stämmer inte.`), `bankid-login-required`, `password-verification-required`, and 429 `too-many-attempts` (`För många försök. Vänta en stund och försök igen.`, no countdown). After 5 wrong attempts in an hour each next one waits; after 100 every verification stops until the hour has passed. Kontoaktivitet records the stop.
- Esc or `Avbryt` closes it and returns focus to the control that opened it. Tab stays inside.

## 1. Personuppgifter

Heading `Personuppgifter & inställningar`. One card, rows in this order. Each editable row shows its value and `Ändra`; `Ändra` turns the row into a field with `Avbryt` and `Spara` (Enter saves, Esc cancels). An unchanged value just closes the row.

- **Personnummer.** Added once, never changed.
  - Empty: `Inte tillagt` and `Lägg till personnummer`, which opens a dialog titled `Lägg till personnummer`: `Personnumret kan inte ändras efteråt. Med personnummer kan du logga in med BankID, och en återställningskod slutar gälla.`, `Personnummer` (`ÅÅÅÅMMDD-NNNN`), `Lösenord`, `Avbryt`, `Lägg till`. Only the password verifies it.
  - Set: the field-level lock of rules.md section 4, the value with `lock` and `Ett personnummer kan inte ändras.` Right after adding, also `Nästa gång du loggar in med BankID ber vi om ditt lösenord en gång.`
  - Refusals: `personal-identity-number-set`, `personal-identity-number-taken` (`Personnumret finns redan på ett annat NortFox ID.`), `verification-failed`.
  - Operation: `addPersonalIdentityNumber`.
- **Namn.** 1 to 200 characters on one line. Verified by the password, or BankID in a BankID session. `Namnet är sparat.` Operation: `updateMe` (`name`).
- **Personlig e-post.** Only the password verifies it. Then a six-digit code goes to the new address, valid for 20 minutes, and the row shows `Vi har skickat en kod med sex siffror till {adress}. Den gäller i 20 minuter. Den gamla adressen gäller tills koden är rätt.`, `Verifieringskod`, `Verifiera` and `Avbryt`. One change takes at most five codes. `email-taken` shows only after the right code; with no mail set up, `mail-not-configured`. Changed on its own: a change mixing it with the name or mobile is refused whole when BankID verifies. Operations: `updateMe` (`email`), `confirmPersonalEmail`.
- **Mobilnummer.** Verified by the password, or BankID in a BankID session. Holds at once; no code is sent. In edit mode, `Ta bort mobilnummer` removes it (also verified). Operation: `updateMe` (`mobile` or null).
- **Kontoinställningar, Språk:** a radio group, `Svenska` and `Engelska`. Saves on change with no verification, holds in every company: `Sparat. Engelska gäller i alla företag.` (`role="status"`). The same value as `Språk` in the user menu. Talformat is not here; it lives in Utseende.

## 2. Säkerhet

Each block is a card with its own button.

- **Byt lösenord.** `Nuvarande lösenord` (the verification) and `Nytt lösenord` with its hint, the line `Dina andra inloggningar avslutas när du byter lösenord.` and `Byt lösenord`. A wrong current password: `Lösenordet stämmer inte.` on that field. Operation: `changePassword`.
- **Tvåstegsverifiering.** `Fråga efter koden från appen`: `På nya enheter och var 90:e dag på en känd enhet` (default) or `Vid varje inloggning`; the line `Dina andra inloggningar avslutas när du sparar.` and `Spara`, unavailable with `Inget är ändrat.` until the choice changes. Only the password verifies it. Operation: `updateTwoStep`.
- **Autentiseringsapp.** `Koden från appen är det andra steget när du loggar in. Byter du telefon eller app lägger du till NortFox i den nya appen här.` and `Byt autentiseringsapp`. After the password: the secret shown once (rules.md section 3) with `Lägg till NortFox i den nya appen`, `Den gamla appen fungerar tills du har bekräftat med en kod från den nya.`, the QR code, the key, `Kopiera`, `Nyckeln visas bara en gång.`, then `Kod`, `Bekräfta` and `Avbryt`. Confirming ends the other sessions: `Den nya appen gäller nu. Dina andra inloggningar har avslutats.` Starting again replaces a setup that is waiting. Operations: `enrolTotp` (a repeat gets 409 `answer-shown-once`), `confirmTotp`.
- **Återställning.** For a NortFox ID with no personnummer: `Med en återställningskod kan du byta personlig e-post eller mobilnummer utan att vara inloggad. En ny kod ersätter den gamla.` and `Skapa en ny återställningskod`. After the password, a dialog `Återställningskod`: `Koden visas bara nu. Ingen kan visa den igen, inte heller vi.`, `Viktig att spara!`, the code in groups of four, `Kopiera`, `Ladda ner kodfil`, the required checkbox `Jag bekräftar att jag sparar denna kod på en säker plats där jag kan hitta den senare om jag behöver den för att återställa mitt konto i framtiden.`, then `Tillbaka` and `Fortsätt`. Both need the checkbox (`Bekräfta att du har sparat koden.`), because the old code stopped working when the new one was made. `Ladda ner kodfil` makes a text file in page memory and hands it to the browser's download; the page keeps no copy. With a personnummer the block stays, read-only with `lock`: `Ditt NortFox ID har ett personnummer, och då gäller ingen återställningskod. Du kommer in med BankID.` Operation: `createRecoveryCode`.
- **Kopplade konton.** `Ett kopplat konto kan logga in i stället för lösenordet. Att koppla kräver ditt lösenord.` One row per provider the install has: the brand's logo on a white tile (Google, Microsoft, Apple; [login.md](login.md#2-brand-buttons-and-qr-codes)) or `key-round` for another provider, the name, `Kopplat till {e-post}` or `Inte kopplat`, and `Koppla` or `Koppla bort`. BankID has no row; it comes from the personnummer and the first BankID login.
  - `Koppla` calls `startOidcLink` and sends the browser to the provider, which returns to the link page below.
  - `Koppla bort` opens the verification dialog (password, or BankID in a BankID session) and calls `unlinkOidc`: `Google-kontot är bortkopplat.`
  - One provider account links to one NortFox ID, and a NortFox ID has one link per provider.

### The link page (`/me/oidc/<provider>/callback`)

A standalone page like those in [login.md](login.md), in the person's session.
- Heading `Koppla Google-kontot`, who is signed in, `Google har bekräftat kontot {e-post}. Ange ditt lösenord för att koppla det till ditt NortFox ID.`
- `Lösenord`, then `Avbryt` (back to Säkerhet) and `Koppla` (primary). The password is needed even in a BankID session.
- Success returns to Säkerhet with `Google-kontot är kopplat.` `verification-failed` on the field. A refused link request: its server text, with `Tillbaka till Hantera NortFox ID`.
- Operation: `linkOidc`.

## 3. Kontoaktivitet

`De 100 senaste händelserna för ditt NortFox ID, i alla företag. Nyast först.` A table with `Tid`, `Händelse`, `Detaljer`; under 768 px each event stacks its three cells.

- **A sign-in** reads `Inloggning via NortFox ID`, with its outcome as a badge, `Lyckades` (ok) or `Misslyckades` (destructive), and the facts `Identifiering` (for example `Lösenord och kod`, `BankID`, `Google`), `Personnummer` (BankID only), `Applikation` (`Webb`, or the AI client's name) and `IP-adress`.
- **A lock** names its step and when it ends: `Steg: Kod från appen`, `Spärren upphörde 2026-11-28 11:17`.
- **Empty:** `Inga händelser ännu.`
- Operation: `listMyActivity`.

| Event | Händelse |
|---|---|
| `sign-in` | Inloggning via NortFox ID (Lyckades, Misslyckades) |
| `sign-in-locked` | Inloggning spärrad |
| `verification-locked` | Verifiering spärrad |
| `recovery-locked` | Återställning spärrad |
| `logout` | Utloggning |
| `password-changed` | Lösenordet ändrat |
| `password-reset` | Lösenordet återställt |
| `email-changed` | Personlig e-post ändrad |
| `mobile-changed` | Mobilnummer ändrat |
| `personal-identity-number-added` | Personnummer tillagt |
| `totp-changed` | Autentiseringsapp bytt |
| `two-step-changed` | Tvåstegsverifiering ändrad |
| `recovery-code-made` | Återställningskod skapad |
| `recovery-code-used` | Återställningskod använd |
| `api-token-created` | API-nyckel skapad |
| `api-token-revoked` | API-nyckel återkallad |
| `consent-given` | Program fick åtkomst |
| `consent-revoked` | Programmets åtkomst återkallad |
| `mcp-token-revoked` | Programmets nyckel återkallad |
| `refresh-token-reused` | Återanvänd nyckel stoppad |
| `company-created` | Företag skapat |
| `company-left` | Lämnade företag |
| `oidc-linked` | Konto kopplat |
| `oidc-unlinked` | Konto bortkopplat |

## 4. Data och integritet

- `Radera ditt NortFox ID`: `Du lämnar alla företag. Dina API-nycklar och programs åtkomst återkallas, och dina inloggnings- och profiluppgifter raderas direkt. Ditt namn finns kvar i historiken, eftersom det är du som har gjort de registreringarna.` and the outline button `Radera NortFox ID`.
- The dialog `Radera NortFox ID`: `Ditt NortFox ID raderas direkt och går inte att återställa. Du lämnar alla företag och loggas ut.`, the required checkbox `Jag förstår att mitt NortFox ID raderas och att det inte går att ångra.`, the verification (password, or BankID in a BankID session), `Avbryt` and the destructive `Radera NortFox ID`, the only destructive button.
- Refusals in the dialog: `last-system-administrator` names the company (`Du är den sista systemadministratören i Bergström Konsult AB. Utse en till innan du raderar ditt NortFox ID.`); `identity-has-memberships`; `verification-failed`.
- Success ends every session and shows the login page.
- Operation: `deleteMe` (`confirmation: true` and the verification).

## 5. Om NortFox ID

`Ett NortFox ID är din personliga inloggning. Med samma inloggning når du alla företag där du är användare.` and `Uppgifterna här gäller dig, inte ett visst företag. Det du gör i ett företag sparas i företagets historik med ditt namn.`

## Not in this round

- The company-scoped dialog for work e-mail, phone and idle logout.
- The lists of API tokens and AI-client consents. When they come, a BankID session sees making an API token and registering a program as unavailable, with the reason (rules.md section 7).

## Where NortFox differs from the reference

1. A new mobile number gets no code; the second step is the authenticator app.
2. A personnummer another NortFox ID holds is refused, not joined, and adding one takes the password only.
3. The recovery code is made on request and shown once; nobody can show it again.
4. Deleting erases the data at once.
5. In a BankID session, BankID verifies only the name, the mobile number, unlinking and deleting.
6. The authenticator app block, the linked accounts and Kontoaktivitet's columns and event words are NortFox's own.

NortFox's own where the reference's behaviour is not known: changing the password, the two-step setting or the authenticator app ends the other sessions, and the mobile number can be removed.

## Open points

- Saving these values offline: the page needs a connection for every change, so its buttons show `Kräver anslutning` while offline.
- Not in the API yet (2g adds them; this spec shows the intended state): the waiting e-mail address after a reload, the list of linked accounts, the session's sign-in method, whether a recovery code exists, whether BankID is turned on, and the error code for a refused link request.

## Provisional words

`Spara`, `Verifiera din inloggning`, `Verifiera`, `Verifiera med BankID`, `Den här ändringen kräver ditt lösenord.`, `Lägg till personnummer`, `Ett personnummer kan inte ändras.`, `Nuvarande lösenord`, both two-step options, `Autentiseringsapp`, `Byt autentiseringsapp`, `Kopplade konton`, `Koppla`, `Koppla bort`, `Tid`, `Händelse`, `Detaljer`, `Lyckades`, `Misslyckades`, every event word above, `Radera NortFox ID`, the text of Om NortFox ID, and every notice written here.
