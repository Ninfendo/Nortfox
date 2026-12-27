# Screen spec: Hantera ditt NortFox ID

Applies [../rules.md](../rules.md). Where this spec differs from rules.md or [../app-shell.md](../app-shell.md), this spec wins. "The reference" means the established workflow named in [login.md](login.md). Built in plan slice 2g, right after 2d, in parts: the page with `Kontoaktivitet` and `Om NortFox ID` came first, and then `Personuppgifter` with the verification dialog, which asks for the password alone until part 5. Until a part has built a section, the side menu leaves it out and its address goes to `/me`. Issue #245 built `Avtal och villkor`, and `Data och integritet` with the privacy notice alone; part 5 adds the deletion there.

## The page

- **Entry.** The user menu's first entry, `Hantera NortFox ID` ([../app-shell.md](../app-shell.md#user-menu)).
- **Second entry.** The company picker page offers `Hantera NortFox ID` beside who is signed in, in every state ([login.md](login.md#5-the-company-picker-companies)), so a person with no company can reach this page and delete the NortFox ID.
- **Addresses.** `/me` (Personuppgifter), `/me/security`, `/me/activity`, `/me/privacy`, `/me/terms`, `/me/about` and the link page below. Any other address under `/me` goes to `/me`. A signed-in visit shows the page with a company or with none, and never goes to the company picker; a signed-out one shows the login page and keeps nothing.
- **Title.** The document's title is `{section} | Hantera NortFox ID`, with the section's name in the side menu. Leaving the page gives the old title back.
- **Outside the company frame**, as in the reference: no sidebar, no company switcher and no one-key shortcuts. A slim top bar, which does not stick, has one link back at its left end: `Tillbaka till {företag}` to that company's Startsida, or `Tillbaka till Välj företag` to the company picker when no company is chosen. A company name that is too long ends in an ellipsis, and a tip shows it whole. `Tillbaka till Välj företag` is never cut: it breaks onto more lines. At the right end stand the greeting `Välkommen {förnamn}`, as in the reference, or `Välkommen {namn}` with the whole name when no first name is known, and `Logga ut`, which logs out as the frame's and the company picker's do. A long name breaks in its place, in at most half the bar. Under 768 px the greeting has a line of its own below the other two. With a large font in the browser it has one in a wider window too, and `Logga ut` goes under the link back where the two have no room beside each other. Below the top bar show the offline bar, a logout that failed, with `Försök igen`, and the notice of a change of language. The page uses the person's own style (Utseende), which 2g's last part adds; until then it has the default look.
- **Header** `Hantera ditt NortFox ID`.
- **Side menu,** six items in this order: `Personuppgifter`, `Säkerhet`, `Kontoaktivitet`, `Data och integritet`, `Avtal och villkor`, `Om NortFox ID`. `Avtal och villkor` is there only when whoever runs the install has set the address of the terms, and `Data och integritet`, until part 5, only when they have set the address of the privacy notice (The operator's two sections, below). A list of links; the current one has `aria-current="page"`. Tab moves from the menu into the section, whose heading takes focus when a section is chosen. The page's first section takes no focus. When a try with `Försök igen` ends and its button goes, the heading takes the focus that the button had.
- **Under 768 px**, the frame's own breakpoint, the side menu becomes a select, `Avsnitt`, above the section: a list that opens over the page, named `Avsnitt` too, with one option for each section. An arrow key or a letter on the closed select may open the list and changes nothing; the letters that open it also move its highlight to the section that they start. A choice goes to the section, whose heading takes focus; a choice of the section that shows only closes the list. The browser's Back closes the list. A name that is wider than its place, as with a large font in the browser, breaks onto more lines, in the select and in its list. When the window crosses 768 px with the focus in the side menu, the focus goes to the select, or to the current section's link. One column, 16 px gutters, no sideways scroll.
- **The operator's two sections.** Which of `Data och integritet` and `Avtal och villkor` are there comes with `getOperatorLinks`, which the page reads once, on its first section, for the whole visit.
  - **Not set:** neither the side menu nor `Avsnitt` has the section, and its address goes to `/me`. No empty card and no hint.
  - **While there is no answer,** the side menu and `Avsnitt` show the other sections, and the section that the address names too, as the current one, with its heading and the document's title. The place under the heading waits. When the answer says that it is not set, the page goes to `/me`, whose heading takes focus.
  - **When the call fails,** the place under the heading says `Servern svarade inte som väntat. Avsnittet kunde inte visas.`, with `Försök igen`; offline it says `Kräver anslutning`. On another section nothing shows of the failure, and the page asks again each time the person chooses a section.
- **A read that fails** shows the server-failed look with `Försök igen`. With nothing read before it, the look says what could not be shown, in the section's own text. When a later read fails, as on a new visit to the section or when the tab comes back, what the last one gave stays, and the look above it says `Servern svarade inte som väntat. Det som visas kan vara gammalt.`
- **What a change did,** such as `Namnet är sparat.`, shows as one polite status over the page's header, under the notice of a change of language. It stays until the next one, or until the person goes to another section.
- **The warning before the idle sign-out** shows here too ([../app-shell.md](../app-shell.md#the-warning-before-the-idle-sign-out)), in every section, with a company or with none. `Fortsätt` leaves the page as it is. With no answer the login page shows, as when any call finds that the session has ended.
- **Tab order:** `Hoppa till innehållet`, the link back, `Logga ut`, the side menu, the section. The skip link leads to the section.
- **Browser only.** Every operation here needs a browser session; an API token gets 403 `session-required`.
- `getMe` (`GET /v1/me`) gives the whole name, the first and the last name when they are known, personal e-mail, language, personnummer and mobile number when set, and the two-step setting.

## The verification dialog

One change, one verification. The person edits one value, presses `Spara`, and a dialog asks for proof.

- Title `Verifiera din identitet`, as in the reference. Focus starts in `Lösenord`. A change with fields of its own, such as `Lägg till personnummer`, has them in the same dialog, before `Lösenord`, with its own title, text and primary button, since dialogs never stack; the focus then starts in the first of them.
- The text depends on what may verify the change:
  - BankID offered too: `För att en ändring av dina uppgifter på ditt NortFox ID ska genomföras krävs det att du verifierar din inloggning med antingen e-legitimation eller lösenord.`
  - Otherwise: `Ange ditt lösenord för att spara ändringen.` In a session from a BankID login, the field has the help text `Den här ändringen kräver ditt lösenord.`
- `Lösenord` with the show/hide toggle; `Avbryt` and `Verifiera` (primary), under one another in that order on a narrow window.
- **BankID as a second choice** only in a session from a BankID login, and only for four changes: the name, the mobile number, unlinking an account and deleting the NortFox ID.
  - `Verifiera med BankID` only switches the choice. It replaces the password field with the line `Du verifierar med BankID när du väljer Verifiera.` (with the dialog's primary button named) and the link `Använd lösenord i stället`, which takes focus and switches back. It starts nothing.
  - The dialog's primary button starts the order: `Verifiera`, or the destructive `Radera NortFox ID` in the delete dialog. While the order is pending the dialog shows the QR code of each pending answer (black on white, no full-screen view, since dialogs never stack) and `Väntar på BankID.` The change cannot be edited while an order runs. When the order completes, the dialog sends that same change.
  - `Avbryt` and Esc always close the dialog. During an order they stop asking and send nothing. Focus returns to the control that opened the dialog.
  - A failed order shows one text, `BankID-verifieringen avbröts eller misslyckades. Försök igen eller använd lösenord.`, and the person may start a new order with the primary button or switch back to the password.
  - 2g shows the choice, the order, the QR code of each pending answer, the one failure text and `Avbryt`. BankID's own messages, BankID on this device, the countdown (with the 30-second warning of [login.md](login.md#4-bankid)) and the logo come with plan slice 2f.
  - Operations: `startBankIdVerification` with the exact change, `collectBankIdVerification`, then the change with `verification: {bankIdOrderId}`.
- **An empty password** sends nothing: `Ange ditt lösenord.` on the field, which takes the focus.
- **Refusals** show in the page's own words, never the server's.
  - `verification-failed`: `Lösenordet stämmer inte.` on `Lösenord`, which takes the focus. Nothing is changed, and the right password then sends the same change.
  - A refusal of a field: on that field. The dialog closes when the field stands in the row, and stays when it is the dialog's own.
  - Every other one: at the top of the dialog, which takes the focus. 429 `too-many-attempts` (`För många försök. Vänta en stund och försök igen.`) and 503 `server-busy` (`Servern är upptagen just nu. Vänta en stund och försök igen.`) have the warning look, with no countdown. `bankid-login-required` says `Du har inte loggat in med BankID. Ange ditt lösenord i stället.`, and `password-verification-required` `BankID räcker inte för den här ändringen. Ange ditt lösenord.`
  - After 5 wrong attempts in an hour each next one waits; after 100 every verification stops until the hour has passed. Kontoaktivitet records the stop.
- **When the server fails** or does not answer, the server-failed look says `Ändringen är inte sparad.` after what happened, and `Försök igen` sends the same change again, so it is never made twice. A change that got no answer may be made all the same: when the person closes the dialog instead, the page reads their data and the session again, so the rows, the greeting, the user menu and the company picker's page show what the server has. When that fails too, as with the network that lost the answer, the page takes it from the next answer: when it is online again, at `Försök igen`, or when the tab comes back. It reads both also when `Försök igen` succeeds after such a try, since the server may then give the first try's answer, and the data may have changed since; and when an answer comes after another change's, since each answer holds the whole person and this one may be from before the other. While the server still works on an earlier try, a status says `Ändringen pågår redan. Vänta en stund.`, and the change goes again by itself, each second and at most five times. When the person closes the dialog then, it does not go again, and the page reads their data once more when the last try would have gone, since the server may have made the change by then.
- Esc or `Avbryt` closes the dialog and returns focus to the control that opened it. A press outside does nothing, so a double-click on `Spara`, whose second press comes as the dialog opens, does not close it, and a slip of the pointer loses nothing that was typed. Tab stays inside. A change that is saved closes it too, and focus goes to the row's `Ändra`, or to what stands in its place, such as the field of a mailed code. What gets the focus is inside the window then, also when the row is shorter than it was and the notice has pushed it down. A dialog that closes while its change runs stops nothing: once the change is made, the row and the notice say so. A dialog that the person has opened again meanwhile then closes when it asks for the same change, and stays when it asks for another one.
- **An answer that comes late** takes the focus only from the place that sent the change. A person who has gone on meanwhile, to another row or to a dialog, keeps the focus where they are, and the refusal shows at its place all the same.
- **What is wrong with a field** stands inside the window with it, as its text shows: in the dialog, in a row and at a mailed code, also on a small window or with a large font, where the dialog itself scrolls.
- **What was typed goes** with the dialog, also when the browser leaves the page and keeps it for its Back button. While a dialog or a row is open, or a mailed code is typed, a file of the app that is gone after an upgrade does not reload the page: it does once they have closed.

## 1. Personuppgifter

Heading `Personuppgifter & inställningar`. Under the heading `Personuppgifter`, one card with its rows in this order. Each editable row shows its value and `Ändra`; `Ändra` turns the row into a field with `Avbryt` and `Spara` (Enter saves, Esc cancels). An unchanged value just closes the row, and spaces first and last are no change. When the value changes while its row is open, as in another tab, what the person has typed stays and is compared with the new value, and a field that they have not typed in shows the new one. The dialog sends what the fields behind it show, also when a value changes while it is open, so a new first name never brings an old last name back. An empty field shows its text and takes the focus, and nothing asks for the password. The server's own refusal of a value shows on its field, and the row stays open. Offline, every button that changes something says `Kräver anslutning`, and `Avbryt` still closes the row. A value stands beside its label where the card has room for both in the browser's own font size, and else, as always under 768 px, under it.

- **Personnummer.** Added once, never changed.
  - Empty: `Inte tillagt`. Only when the install offers BankID (`getLoginMethods` gives `bankId`), the row also shows `Vi rekommenderar att du fyller i ett personnummer. Detta gör det möjligt att logga in via e-legitimation.` and the outline button `Lägg till personnummer`. Without BankID the number would only be a name to sign in with, and would end the recovery code, so the row offers nothing; nor does it until the page has read whether there is BankID, or when that read fails.
  - The dialog `Lägg till personnummer`: `Personnumret kan inte ändras efteråt. Med personnummer kan du logga in med BankID, och en återställningskod slutar gälla.`; `Personnummer`, where the focus starts; `Lösenord`; `Avbryt`, `Lägg till`. Only the password verifies it, also in a session from a BankID login. The number cannot be edited while it is added, since what the field shows is then what is locked.
  - The field takes the twelve digits, with or without the hyphen, and adds the hyphen when it loses the focus. Its help text is `ÅÅÅÅMMDD-NNNN`. Any other text, such as ten digits, gets `Ange personnumret med tolv siffror, ÅÅÅÅMMDD-NNNN.` when it is sent, with no call. The server checks the date and the check digit: `Personnumret är inte giltigt. Kontrollera siffrorna.` A samordningsnummer is taken too.
  - The browser keeps no copy of the number: the field has `autocomplete="off"`, and no name or id that a browser takes for a known kind of field. A password manager that passes over that would save the last text field before a password as its user name, so a hidden, read-only field with the person's e-mail address (`autocomplete="username"`) stands before `Lösenord`.
  - Set: the field-level lock of rules.md section 4, the value with `lock` and `Du kan inte ändra ditt personnummer.` The value is the date and four dots, `ÅÅÅÅMMDD••••`, as in the reference: the page never writes the last four digits, so its HTML does not hold them. A screen reader reads `De fyra sista siffrorna visas inte.` in the dots' place. It shows so on an install without BankID too, and no control changes it. Right after adding, until the person leaves the section, also `Nästa gång du loggar in med BankID ber vi om ditt lösenord en gång.`; the notice says `Personnumret är tillagt.`, and the focus goes to the value.
  - Refusals on the number: `personal-identity-number-taken` (`Personnumret finns redan på ett annat NortFox ID.`) and `personal-identity-number-set` (`Ditt NortFox ID har redan ett personnummer.`), when another tab has added one: the row behind the dialog then shows it. `verification-failed` shows on `Lösenord`.
  - Operation: `addPersonalIdentityNumber`.
- **Namn.** The row shows the whole name. It is changed as two fields, `Förnamn` and `Efternamn`, side by side where the card has room, both required, each 1 to 100 characters on one line with no space first or last. They start empty for a person whose name was saved whole, from before the two fields: NortFox does not guess how to split it, and asks nobody to fill them in. A pair that is as it was, two empty fields too, just closes the row. A missing name: `Ange ditt förnamn.` or `Ange ditt efternamn.` One that the server does not take: `Ange ett förnamn på högst 100 tecken, på en rad.`, and the same of `efternamn`. Verified by the password, or BankID in a BankID session. `Namnet är sparat.` Operation: `updateMe` (`firstName` and `lastName`, together).
- **Personlig e-post.** Only the password verifies it. Changed on its own: a change mixing it with the name or mobile is refused whole when BankID verifies. An empty field: `Ange en ny personlig e-post.` An address that the server does not take: `Ange en giltig e-postadress. Före @ får den inte ha å, ä eller ö.` With no mail set up, `mail-not-configured` says in the dialog that the install cannot send e-mail. Operations: `updateMe` (`email`), `confirmPersonalEmail`.
  - **The code step.** A six-digit code goes to the new address, valid for 20 minutes, and the row shows `Vi har skickat en kod med sex siffror till {adress}. Den gäller i 20 minuter. Den gamla adressen gäller tills koden är rätt.`, `Verifieringskod`, `Verifiera` and `Avbryt` in place of the address and `Ändra`, with the focus in the field, which a screen reader reads with that text. The right code closes the step: `Den personliga e-posten är ändrad.`
  - **After a reload,** at the next visit to the section and in another tab, the step shows for as long as the change waits, with the time when the code stops working: `Vi har skickat en kod med sex siffror till {adress}. Den gäller till {tid}. Den gamla adressen gäller tills koden är rätt.`
  - `Avbryt` and Esc close the step and send nothing, since no operation ends a change that waits. The row then shows the old address, and `Ändra` begins a new change. The step shows again at the next visit.
  - Fewer than six digits: `Ange koden med sex siffror.`, with no call. A wrong code: `Koden stämmer inte.` `email-taken` (`E-postadressen finns redan på ett annat NortFox ID.`) shows only after the right code.
  - **A change that has ended,** by its time or by the fifth wrong code, takes its step with it once the page reads that, as it does after each wrong code and when the tab comes back. Under the old address stands `Koden gäller inte längre, och e-postadressen är inte ändrad. Välj Ändra för att börja om.` A new change that another tab has begun in its place shows its own step.
- **Mobilnummer.** With none, `Inte tillagt`. Verified by the password, or BankID in a BankID session. Holds at once; no code is sent: `Mobilnumret är sparat.` In edit mode, `Ta bort mobilnummer` removes it (also verified), whatever the field holds: `Mobilnumret är borttaget.` It shows only when there is a number. An emptied field removes nothing: it gets the text of a number that the server does not take, `Ange ett mobilnummer på högst 50 tecken, på en rad.` Operation: `updateMe` (`mobile` or null).
- **Kontoinställningar, Språk:** a select, `Svenska` and `Engelska`. It saves when an option is chosen, with no `Spara` and no verification, and holds in every company. The page and its `lang` change at once, and the user menu's words confirm it in the new language: `Språket är svenska. Det gäller i alla företag.` or `The language is English. It applies in every company.` A change that fails shows why in the same place, `Servern svarade inte som väntat. Språket ändrades inte.` with `Försök igen`, and takes the focus, which brings it into the window: on a phone this row is far below it. A person who has gone on to another row, or has opened the list again, keeps the focus there. Only the language is taken from the answer: a name that was saved meanwhile stays. An arrow key or a letter on the closed select may open its list, and saves nothing. Offline it shows its list but takes no choice, with `Kräver anslutning` under it. The same value as `Språk` in the user menu ([../app-shell.md](../app-shell.md#user-menu)). Talformat is not here; it lives in Utseende.

## 2. Säkerhet

Each block is a card with its own button.

- **Byt lösenord.** `Nuvarande lösenord` (the verification) and `Nytt lösenord` with its hint, the line `Dina andra inloggningar avslutas när du byter lösenord.` and `Byt lösenord`. A wrong current password: `Lösenordet stämmer inte.` on that field. Operation: `changePassword`.
- **Tvåstegsverifiering.** `Fråga efter koden från appen`: `På nya enheter och var 90:e dag på en känd enhet` (default) or `Vid varje inloggning`; the line `Dina andra inloggningar avslutas när du sparar.` and `Spara`, unavailable with `Inget är ändrat.` until the choice changes. Only the password verifies it. Operation: `updateTwoStep`.
- **Autentiseringsapp.** `Koden från appen är det andra steget när du loggar in. Byter du telefon eller app lägger du till NortFox i den nya appen här.` and `Byt autentiseringsapp`. After the password: the secret shown once (rules.md section 3) with `Lägg till NortFox i den nya appen`, `Den gamla appen fungerar tills du har bekräftat med en kod från den nya.`, the QR code, the key, `Kopiera`, `Nyckeln visas bara en gång.`, then `Kod`, `Bekräfta` and `Avbryt`. Confirming ends the other sessions: `Den nya appen gäller nu. Dina andra inloggningar har avslutats.` Starting again replaces a setup that is waiting. Operations: `enrolTotp` (a repeat gets 409 `answer-shown-once`), `confirmTotp`.
- **Återställning.** For a NortFox ID with no personnummer: `Med en återställningskod kan du byta personlig e-post eller mobilnummer utan att vara inloggad. En ny kod ersätter den gamla.` and `Skapa en ny återställningskod`. After the password, a dialog `Återställningskod`: `Koden visas bara nu. Ingen kan visa den igen, inte heller vi.`, `Viktig att spara!`, the code in groups of four, `Kopiera`, `Ladda ner kodfil`, the required checkbox `Jag bekräftar att jag sparar denna kod på en säker plats där jag kan hitta den senare om jag behöver den för att återställa mitt konto i framtiden.`, then `Tillbaka` and `Fortsätt`. Both need the checkbox (`Bekräfta att du har sparat koden.`), because the old code stopped working when the new one was made. `Ladda ner kodfil` makes a text file in page memory and hands it to the browser's download; the page keeps no copy. With a personnummer the block stays, read-only with `lock`: `Ditt NortFox ID har ett personnummer, och då gäller ingen återställningskod.` There is no recovery with BankID. Operation: `createRecoveryCode`.
- **Kopplade konton.** `Ett kopplat konto kan logga in i stället för lösenordet. Att koppla kräver ditt lösenord.` One row per provider the install has: the brand's logo on a white tile (Google, Microsoft, Apple; [login.md](login.md#2-brand-buttons-and-qr-codes)) or `key-round` for another provider, the name, `Kopplat till {konto}` or `Inte kopplat`, where {konto} is the account's label: its e-mail address, else its user name, else its id at the provider, and `Koppla` or `Koppla bort`. BankID has no row; it comes from the personnummer and the first BankID login.
  - `Koppla` calls `startOidcLink` and sends the browser to the provider, which returns to the link page below.
  - `Koppla bort` opens the verification dialog (password, or BankID in a BankID session) and calls `unlinkOidc`: `Google-kontot är bortkopplat.`
  - One provider account links to one NortFox ID, and a NortFox ID has one link per provider.

### The link page (`/me/oidc/<provider>/callback`)

A standalone page like those in [login.md](login.md), in the person's session. It never shows a value from its own address (`code`, `state`, `error`, `error_description`): anyone can craft such a link.
- Heading `Koppla Google-kontot`, who is signed in, `Ange ditt lösenord för att koppla ditt Google-konto till ditt NortFox ID.` Before the call the page names only the provider.
- `Lösenord`, then `Avbryt` (back to Säkerhet) and `Koppla` (primary). The password is needed even in a BankID session.
- `linkOidc` takes the code, the state and the password together; it checks the password first, then exchanges the code, keeps the account's label and answers 204. Success returns to Kopplade konton with the row linked and its label, and the notice `Google-kontot {konto} är kopplat.` from getMe's linked accounts.
- `verification-failed` on the field. A refused link request: its server text, with `Börja om` back to Kopplade konton.
- An `error` from the provider, or a visit with no `code`, `state` or `error`: one fixed text, `Kopplingen kunde inte slutföras. Börja om från Hantera NortFox ID.`, no password field, no `linkOidc`, and `Börja om`.
- Operation: `linkOidc`.

## 3. Kontoaktivitet

Under the heading, as in the reference: the heading `Senaste aktiviteten på ditt konto`, the line `Här visar vi upp till de senaste 100 händelserna på ditt konto.`, and a list with one bordered card for each event, newest first. No table, no paging and no sorting, and the cards do not open. A card has two lines: what happened, in bold, and under it the time, small, in the browser's time zone, or in Stockholm's where the browser knows none, written as rules.md section 1 says. It shows nothing else, such as an outcome's badge or an IP address: the server keeps them, and `listMyActivity` gives them.

- **The end of the line.** When an event is about one thing, ` - ` and that thing follow its words, as in the reference. Otherwise, and when the event lacks the thing, the words stand alone. A sign-in on the web has no end, since the server knows no name of a device.
- **A sign-in that failed** says so in its words.
- **A name that somebody else wrote** (a client's, a key's, a company's, or an account's label) stands isolated (`<bdi>`), so no character in it can reorder the text around it, in a box of its own that clips what it paints, as on the consent page, so marks stacked on its letters never cover the page's own words. A long name breaks inside its card. A client's name also stands in quotes, so a client named `Webb` never reads as NortFox's own words, and a double quote in the name shows as a single one (`’`), so no name ends its quotes itself.
- **A provider's name** comes from the install's sign-in methods (`getLoginMethods`), else from the person's linked accounts (`getMe`), else the event shows the provider's id. The list shows at once, and the names come after it; when such a call fails, the list stays. Every other name is the event's own.
- The list shows no personnummer: no event holds one.
- **Empty:** `Inga händelser ännu.` **A failed read:** the server-failed look, with `Servern svarade inte som väntat. Händelserna kunde inte visas.` and `Försök igen`.
- Operations: `listMyActivity`; for a provider's name, `getLoginMethods` and `getMe`, each only when an event needs it.

| Event | Words | The end, after ` - ` |
|---|---|---|
| `sign-in`, succeeded | Inloggning via NortFox ID | on the web nothing; for an AI client `MCP-klient ”{namn}”`; for a program of the compatible API `Integration ”{namn}”` |
| `sign-in`, failed | Misslyckad inloggning via NortFox ID | the same |
| `sign-in-locked` | Inloggning spärrades | nothing |
| `verification-locked` | Verifiering spärrades | nothing |
| `recovery-locked` | Återställning spärrades | nothing |
| `logout` | Utloggning | nothing |
| `password-changed` | Lösenord ändrades | nothing |
| `password-reset` | Lösenord återställdes | nothing |
| `email-changed` | E-postadress ändrades | nothing |
| `mobile-changed` | Mobilnummer ändrades | nothing |
| `personal-identity-number-added` | Personnummer lades till | nothing |
| `totp-changed` | Autentiseringsapp byttes | nothing |
| `two-step-changed` | Tvåstegsverifiering ändrades | the new choice, in Säkerhet's words |
| `recovery-code-made` | Återställningskod skapades | nothing |
| `recovery-code-used` | Återställningskod användes | nothing |
| `api-token-created` | API-nyckel skapades | the key's name |
| `api-token-revoked` | API-nyckel återkallades | the key's name |
| `consent-given` | Program fick åtkomst | the client's name in quotes |
| `consent-revoked` | Programmets åtkomst återkallades | the client's name in quotes |
| `mcp-token-revoked` | Programmets nyckel återkallades | the client's name in quotes |
| `refresh-token-reused` | Återanvänd nyckel stoppades | the client's name in quotes |
| `company-created` | Företag skapades | the company's name |
| `company-left` | Lämnade företag | the company's name |
| `oidc-linked` | Konto kopplades | the provider's name and the account's label, `Google, karin.ek@example.com` |
| `oidc-unlinked` | Konto kopplades bort | the same |

## 4. Data och integritet

- **The privacy notice,** first, when whoever runs the install has set its address: the heading `Integritetsmeddelande`, `Här kan du läsa hur dina personuppgifter behandlas. Integritetsmeddelandet kommer från den som driver den här installationen av NortFox.` and the link `Läs hela integritetsmeddelandet` ([rules.md](../rules.md#a-link-to-another-site)). The text does not say who the controller is, since NortFox cannot know. Until part 5 has built the deletion below, the section shows only when the notice is set. Operation: `getOperatorLinks`.
- `Radera ditt NortFox ID`: `Du lämnar alla företag. Dina API-nycklar och programs åtkomst återkallas, och dina inloggnings- och profiluppgifter raderas direkt. Ditt namn finns kvar i historiken, eftersom det är du som har gjort de registreringarna.` and the outline button `Radera NortFox ID`.
- The dialog `Radera NortFox ID`: `Ditt NortFox ID raderas direkt och går inte att återställa. Du lämnar alla företag och loggas ut.`, the verification (password, or BankID in a BankID session), `Avbryt` and the destructive `Radera NortFox ID`. That button is the confirmation and the only destructive button: nothing is deleted, and no BankID order starts, before it is pressed. It sends `deleteMe` with `confirmation: true`, or with BankID chosen it starts the order.
- Refusals in the dialog: `last-system-administrator` names the company (`Du är den sista systemadministratören i Bergström Konsult AB. Utse en till innan du raderar ditt NortFox ID.`); `identity-has-memberships`; `verification-failed`.
- Success ends every session and shows the login page.
- Operation: `deleteMe` (`confirmation: true` and the verification).

## 5. Avtal och villkor

Only when whoever runs the install has set the address of the terms: `Här hittar du villkoren för att använda NortFox. De kommer från den som driver den här installationen.` and the link `Läs villkoren` ([rules.md](../rules.md#a-link-to-another-site)). Nobody accepts them in NortFox, so the section says nothing of that, of a version or of a date. Operation: `getOperatorLinks`.

## 6. Om NortFox ID

`NortFox ID är ditt personliga konto i NortFox. Det är huvudsakligen kopplat till dig som person snarare än till ditt företag. Genom att samla allt på ett ställe slipper du hålla ordning på olika inloggningar, även om du arbetar i flera olika företag.` and `Du använder NortFox ID för att logga in och hantera dina personuppgifter.` These are the reference's texts. The second leaves out its end, on full control over who reaches the person's data: a company's system administrators decide that here. The section itself makes no call.

## Not in this round

- The company-scoped dialog for work e-mail, phone and idle logout.
- The lists of API tokens and AI-client consents. When they come, a BankID session sees making an API token and registering a program as unavailable, with the reason (rules.md section 7).

## Where NortFox differs from the reference

1. A new mobile number gets no code; the second step is the authenticator app.
2. A personnummer another NortFox ID holds is refused, not joined, and adding one takes the password only.
3. The recovery code is made on request and shown once; nobody can show it again.
4. Deleting erases the data at once.
5. In a BankID session, BankID verifies only the name, the mobile number, unlinking and deleting.
6. Whoever runs the install writes the privacy notice and the terms, and NortFox only links to them. The reference's `Avtal och villkor` says when the person accepted the terms, and which version; nobody accepts them in NortFox.
7. The authenticator app block and the linked accounts are NortFox's own, and so are Kontoaktivitet's words but for `Inloggning via NortFox ID` and `E-postadress ändrades`.

NortFox's own where the reference's behaviour is not known: changing the password, the two-step setting or the authenticator app ends the other sessions, and the mobile number can be removed.

## Open points

- Saving these values offline: the page needs a connection for every change, so its buttons show `Kräver anslutning` while offline.
- The waiting e-mail address after a reload, the linked accounts with their labels, and the session's sign-in method come from plan slice 2c's part 7; 2g is screens only.

## Provisional words

`Verifiera`, `Verifiera med BankID`, `Ange ditt lösenord för att spara ändringen.`, `Den här ändringen kräver ditt lösenord.`, `Lägg till personnummer`, the text and the button `Lägg till` of its dialog, `Nästa gång du loggar in med BankID ber vi om ditt lösenord en gång.`, `De fyra sista siffrorna visas inte.`, `Ta bort mobilnummer`, the texts of the code step of a new e-mail address, `Nuvarande lösenord`, both two-step options, `Autentiseringsapp`, `Byt autentiseringsapp`, `Kopplade konton`, `Koppla`, `Koppla bort`, Kontoaktivitet's words in the table above but for `Inloggning via NortFox ID` and `E-postadress ändrades`, `MCP-klient`, `Integration` there, `Radera NortFox ID`, `Använd lösenord i stället`, `Du verifierar med BankID när du väljer Verifiera.`, `Väntar på BankID.`, `BankID-verifieringen avbröts eller misslyckades. Försök igen eller använd lösenord.`, `Tillbaka till {företag}`, `Tillbaka till Välj företag`, `Avsnitt`, the form of the document's title, `Inte tillagt`, `Inga händelser ännu.`, `Servern svarade inte som väntat. Dina uppgifter kunde inte visas.`, `Servern svarade inte som väntat. Händelserna kunde inte visas.`, `Servern svarade inte som väntat. Avsnittet kunde inte visas.`, `Servern svarade inte som väntat. Det som visas kan vara gammalt.`, the text under `Integritetsmeddelande`, the text and the link of `Avtal och villkor`, `Du är offline. Att ändra dina uppgifter kräver anslutning.`, `Börja om`, `Kopplingen kunde inte slutföras. Börja om från Hantera NortFox ID.`, and every notice, every refusal and every error of a field written here.
