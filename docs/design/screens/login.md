# Screen spec: the pages outside the app (Logga in)

Applies [../rules.md](../rules.md). Where this spec differs from rules.md or [../app-shell.md](../app-shell.md), this spec wins.

This spec follows an established sign-in workflow (called "the reference" below) where one exists, and the reference's words where it has them. The reference has nothing for Google, Microsoft and Apple sign-in, the consent page for AI clients, the authenticator app or Talformat; there NortFox has its own way. Words that are still working words are listed under [Provisional words](#provisional-words).

Pages: `/login` (with BankID), `/companies`, `/oauth/authorize`, `/invitations/<token>`, `/login/forgot`, `/password-reset/<token>`, `/login/recovery`. The page that links a Google, Microsoft or Apple account is in [profile.md](profile.md#the-link-page-meoidcprovidercallback).

## 1. What holds for every page

- **Standalone.** No app frame. The default look: Nova, Neutral, Inter with headings inherited, compact, with the mode System: each page follows the browser's dark setting, light or dark, and changes with it, with no reload. The owner chose this on 2026-12-05. Both modes hold AA's pairs in [../theming.md](../theming.md#aa-adjustments).
- **Swedish** until the person has signed in, and then the person's language, also on the pages of sections 6 to 9 when the person signs in in another tab. The language follows the session as the page last read it, so the invitation page keeps its language after its own sign-in, until it reads the session again (section 7). No language control for now.
- **Layout.** The word `NortFox` centred at the top (text, not a link). Below it one column:

  | Width | Column | Gutters | Card |
  |---|---|---|---|
  | under 600 px (360 designed) | full width | 16 px | none, the page is the card |
  | 600 px and up (768, 1280 designed) | 400 px; consent 520 px; company picker 640 px | 24 px, 40 px above the word mark | `--card`, 1 px `--border`, `--radius-xl`, 32 px padding |

  No page scrolls sideways: a name or an address that is wider than its place breaks onto more lines, and shows whole. Only a row of the company picker (section 5) cuts a long company name, with an ellipsis. Fields, sign-in buttons and form buttons are 40 px tall on these pages, taller than `--control-h`, so every sign-in button matches the brand buttons; one whose title does not fit on one line grows with it (section 2).
- **One primary per view.** On the login page it is `Logga in`. `Försök igen` of a failed logout is outline under who is signed in on the consent page and the invitation page, and above the `Logga in` that logs out first. Where the view has no other primary, on the company picker (section 5) and above the consent page's BankID refusal (section 6), it is the primary. Buttons sit at full width in a column; a pair (`Tillbaka` and `Verifiera`, `Avböj` and `Godkänn`, `Avbryt` and `Godkänn & aktivera`) sits side by side right-aligned from 600 px, stacked at full width under it, in Tab order.
- **Failures** (rules.md section 5):
  - A refusal with a field pointer shows on its field. A refusal without one shows as one message at the top of the card (`--destructive-tint`, `circle-alert`), and focus moves to it.
  - Several empty or refused fields: each shows its text on the field, and focus moves to the first. No summary at the top (working default): the forms here have one to three fields, where [rules.md](../rules.md#3-forms) by default adds one with links to the fields.
  - 429 and 503: the server's text, `--warning-tint`, `clock`, no countdown. In the BankID view a 429 has words of its own, since that view asks again by itself (section 4).
  - The server failed: `--destructive-tint`, `server-off`, what did not happen (`Servern svarade inte som väntat. Du är inte inloggad.`), `Försök igen` (outline, so `Logga in` stays the one primary), and `Kopiera fel-ID` only when the answer carries an error id. A timeout after 30 seconds has no error id: `Servern svarade inte inom 30 sekunder. Du är inte inloggad.` and `Försök igen` only.
  - `Försök igen` of a sign-in, an approval, a denial, an acceptance, a reset request, a reset or a recovery is busy while it runs. Its message stays until the answer comes, so focus stays on the button, also when that try fails offline. When a sign-in's `Försök igen` has signed the person in, its message goes at once, though the page still reads the session or accepts the invitation: focus then goes to `Logga in`, which is busy until that is done.
  - `Försök igen` of a sign-in, a new NortFox ID, a reset request, a reset or a recovery checks the fields first, as the form's own button does. An empty field shows its text and takes focus, the message goes, and nothing is sent; so does a text that is no recovery code, and a code with fewer than six digits, from the app or mailed (section 9): `Ange koden med sex siffror.` Spaces alone count as empty, except in a password. The server checks every other value, such as the form of an address or the length of a password, and its text shows on the field.
  - A failed logout belongs to the person who tried it: its message goes once the page has read another person's session, a session of the same person in another company, or that nobody is signed in. It stays when the page reads the very session that it was to end, also for the first time, unless the page never learned whose session that is (section 7). A logout that fails while the session cannot be read shows its message once the page has read a session of that person, in whichever company, since nobody has seen it yet. When it goes on a page of sections 6 to 9 and focus was on it, focus moves to the button that logs out, or to the page's heading when that button went too or another person's name came. The company picker shows anew for the session that it has read, with focus in its search field. A page shows it in one place, whichever of its buttons logged out. `Försök igen` sends the same key until the page has taken the session anew, by a read, a sign-in on the page or a saved language, and a new key after that, since the server answers a repeated key with its first answer and would leave the new session as it is.
  - When the consent page or the invitation page cannot read what it shows, `Försök igen` is the view's one primary, also under a 429's or a 503's text.
  - Offline: a bar at the top, `Du är offline. Inloggning kräver anslutning.`, and every sign-in action is `aria-disabled` with the reason `Kräver anslutning`. On the pages of sections 6 to 9 so is every other action that sends a call, `Försök igen` and `Logga ut från NortFox` too, and the bar stands over a page's one text as well, such as a dead link's. The company picker's bar has its own words (section 5). When the session cannot be read because the browser is offline, as at a reload, the bar stands alone and says `Du är offline. Sidan visas när anslutningen är tillbaka.`, since the person may be signed in.
- **E-mail addresses** are sent as typed, less the spaces around them. The fields of sections 8 and 9 are text fields with an address's keyboard, never `type="email"`: with that type Chromium gives a domain with å, ä or ö as `xn--…`, which the server refuses. They say `autocapitalize="none"` and `autocorrect="off"`, which that type would mean by itself.
- **Contrast themes.** Under the system's forced colours the chosen radio still shows its dot, so what is chosen is in view there too. A QR code stays black on white (section 2).
- **Loading.** A skeleton only after 300 ms. A busy button keeps its label and gains a spinner.
- **Secrets stay in page memory:** the token in a link's address, the login challenge, the id of a BankID order, its QR codes, the token that opens the BankID app and the nonce that the app comes back with (section 4), the password of a first BankID login, a recovery code, a TOTP secret, the address that sends the browser back to a program. Never stored, logged or put into `Kopiera fel-ID`. A reload of a token page starts again from the address.
- **Nothing loads from another site.** Scripts, styles, fonts and images come from the install only; no `data:` or `blob:` images. Every logo is a file the install serves. A QR code is one SVG path the page draws.
- **No page's address goes to another site.** A link sends no `Referer`, which would take a token in a path with it ([deploy/README.md](../../../deploy/README.md), Caddy). There is one exception: the link that opens the BankID app on a phone or a tablet sends BankID the install's origin alone, and no path (section 4).
- **Keyboard.** `Hoppa till innehållet` is the first Tab stop. Tab order is the visual order. Enter in a field sends its form. Esc closes a dialog or popover and returns focus to its opener.
- **The warning before the idle sign-out** shows on each of these pages while the person is signed in ([../app-shell.md](../app-shell.md#the-warning-before-the-idle-sign-out)). At the end the company picker gives way to the login page, the consent page shows its own sign-in, and a page of sections 7 to 9 stays, as when any call finds that the session has ended.

## 2. Brand buttons and QR codes

This is the exception to [README.md](../README.md) rule 2. The colours and logos below are fixed by the brands. They are defined here and nowhere else, the AA adjustment never touches them, and they stay the same in every style, theme and mode.

### The four buttons

All four share one size and one weight: 40 px tall, full column width, 14/20 px in the page's own font at weight 500, the logo 12 px from the left edge at one size, the label centred. NortFox's focus ring (rules.md section 9) on every one. Corners follow `--radius-control`, so they are square in square styles and round in round ones; every brand allows that.

| Button | Label | Fill | Border | Text | Logo |
|---|---|---|---|---|---|
| BankID | `Logga in med BankID` | `#FFFFFF` | 1 px `#747775` | `#1F1F1F` | BankID logo, original blue `#183E4F`, 20 px tall |
| Google | `Logga in med Google` | `#FFFFFF` | 1 px `#747775` | `#1F1F1F` | the standard full-colour G, 20 px, 12 px before it, 10 px after |
| Microsoft | `Logga in med Microsoft` | `#FFFFFF` | 1 px `#8C8C8C` | `#5E5E5E` | the four squares, 19 × 19 px: `#F25022`, `#7FBA00`, `#00A4EF`, `#FFB900` |
| Apple | `Logga in med Apple` | `#FFFFFF` | 1 px `#000000` in light mode, none in dark mode | `#000000` | Apple's logo artwork, black, at the button's inner height (38 px) |
| Any other provider (`kind: oidc`) | `Logga in med {name}` | `--background` | 1 px `--border` | `--foreground` | Lucide `key-round`, no logo |

- **Light and dark mode.** White buttons in both. Apple allows only its white style on dark backgrounds, and Google and Microsoft would be weaker than Apple in their dark themes, so all four use their light style everywhere. Apple's button is its white style with an outline in light mode and its plain white style, without the outline, in dark mode. The plain provider button follows the tokens.
- **Logo files.** NortFox ships no brand's logo (the owner's choice of 2026-12-03). The person who runs an install adds the files that each brand lets them use, unchanged, and the install serves them from its own origin, under `/brand-logos/`: BankID's masterbrand v2 logo, Google's G from its sign-in assets, Microsoft's symbol (a file of 21 × 21, whose four squares are 19 px across together) and Apple's left-aligned logo artwork for custom buttons (black, sized to the button), each an SVG ([deploy/README.md](../../../deploy/README.md), Brand logos). A brand whose file the install lacks gets NortFox's own button: the brand's title, such as `Logga in med Google`, in the look of the row for any other provider above.
- **A long title.** A title that is wider than its button breaks onto more lines, clear of the logo or the icon at its left, and the button grows with it. The install names its own providers, with up to 100 characters. The brands' titles fit on one line at the browser's own text size, 16 px, so their buttons are 40 px tall there. With a larger text in the browser the buttons grow with it, and a brand's title may need more lines. A title that does not fit first takes the room at its right, which else keeps it in the middle, so a brand's name stays whole up to a text of 32 px.
- **No provider code.** No provider script, button-image service or font is loaded. Each button is NortFox's own, built to these rules.
- **BankID.** The button shows only on an install with a BankID provider ([deploy/README.md](../../../deploy/README.md), BankID), and opens the view of [section 4](#4-bankid). Without the install's BankID file it is NortFox's own button with `Logga in med BankID`, as for the other brands.
- **Where they show.** The login page (all four and other providers); the consent page's sign-in form (all but BankID); the linked accounts in [profile.md](profile.md) as logo tiles on white, on a page outside the frame, in the person's own style.

### QR codes

BankID's animated QR code and the authenticator app's QR code: black on white, a quiet zone of four modules, never inverted, also in dark mode and under the system's forced colours, on a white tile.

In full screen (section 4) BankID's code stands on white over the whole window, in light and in dark mode, so what stands there with it has fixed colours too: `#1F1F1F` for the text and the focus ring, and for the buttons a border of 1 px `#747775` on `#FFFFFF`, as the brand buttons have. Under the system's forced colours the code alone stays as it is.

### Where a brand rule and NortFox's rules clash

| Clash | Chosen |
|---|---|
| Rule 2 (semantic tokens only) against fixed brand colours and black-on-white QR codes | The exception above |
| Google asks for Google Sans, Microsoft for Segoe UI 15 px weight 600; Apple wants its title at 43% of the button height (17 px at 40 px) | The page's own font at 14/20 px weight 500 for all four, so none is weaker or stronger than another. Neither font is shipped |
| Google's assets are 40 px tall, Microsoft's 41 px; NortFox controls are 32 px | 40 px for all sign-in buttons and the fields beside them |
| Google and Microsoft have dark themes; Apple allows only white on dark | Light styles in both modes; Apple drops its outline in dark mode |
| BankID forbids the logo inside another graphic element, yet its own UI examples put it in a button | The original blue logo on a plain white button with a thin border, like the three others |
| BankID asks its logo to stand side by side with other logos at the same size | All logos at one size, at the same x position, in a column of equal buttons. A row of four would need labels like `Google` alone, which Google and Apple forbid |
| Apple asks that nobody has to scroll to see its button | The buttons come before the password form, so at 360 × 640 all four are in view |
| rules.md section 10 avoids `Något gick fel.` | BankID's own RFA22 text is kept word for word |

## 3. The login page (`/login`)

**Methods.** `getLoginMethods` gives `bankId`, `oidcProviders` (`id`, `name`, `kind`) and `logos`, the brands whose logo file the install serves. The password form always shows; BankID when `bankId` is true; one button per provider by its `kind` (section 2). A brand's button shows its logo only when `logos` names the brand, and is NortFox's own button with the brand's title when it does not.

**Order and layout.** Working default until the owner has seen the reference: the sign-in buttons first (BankID, Google, Microsoft, Apple, other providers), each at full width, one per row, then a divider `eller`, then the password form. With the password only, the page shows just the form, with no divider. Why buttons first: Apple's button stays in view at 360 px, and every logo stands at one size in one column.

**While the methods load.** The password form shows at once; the buttons appear when the answer comes, without moving focus. If the call fails, the page shows the password form alone, with no error.

**Step 1, the password.**
- `E-post eller personnummer`: one field, `autocomplete="username"`. Any letter case; a personnummer with 10 or 12 digits.
- `Lösenord`: `autocomplete="current-password"`, with the show/hide toggle (rules.md section 3).
- `Logga in` (primary, full width).
- Links under it: `Glömt ditt lösenord?` (to `/login/forgot`) and `Använd återställningskod` (to `/login/recovery`).
- Empty fields: `Ange e-post eller personnummer.`, `Ange lösenord.` on the field.
- `loginWithPassword` answers `signed-in` (a known device inside its 90 days: the company picker comes next) or `totp-required` (step 2).

**Step 2, the code.** Replaces step 1 in the same card.
- `Öppna autentiseringsappen och skriv in koden med sex siffror.`
- `Kod`: the one-time code field (rules.md section 3). Focus moves here.
- `Logga in` (primary), then the link `Tillbaka` to step 1. An ended challenge gets the same refusal as a wrong code, so `Tillbaka` is always there.
- The words promise no limit. A challenge lasts 20 minutes and takes five codes; ten wrong codes in 15 minutes stop the step for 15 minutes; a code works once in its 30-second step.

**Refusals,** the server's text as one message on the form:
- `sign-in-failed`: one answer for an unknown identifier, a deleted NortFox ID, a NortFox ID with no password and a wrong password, and at step 2 for a wrong code and an ended challenge. It never says which.
- `too-many-attempts`, `too-many-requests`, `server-busy`: warning look, no countdown.
- A refused Google, Microsoft, Apple or other OIDC sign-in comes back to the page with its code alone, never its provider, and shows that code's text when the page loads (issue #132):
  - `oidc-not-configured`: `Den här inloggningen finns inte på den här installationen. Logga in på annat sätt.`
  - `sign-in-failed`: `Inloggningen misslyckades. Försök igen eller logga in på annat sätt.`
  - `oidc-account-not-linked`: `Kontot är inte kopplat till något NortFox ID. Logga in på annat sätt och koppla kontot under Hantera NortFox ID.`
- A sign-in with BankID on this device that comes back when no tab of the browser has its order shows `sign-in-failed`'s text in the same way (section 4).

**The privacy notice.** The page's last line, in both steps, is the link `Integritetsmeddelande`, when whoever runs the install has set its address (`getOperatorLinks`; [rules.md](../rules.md#a-link-to-another-site)). The word stands alone, and the terms have no link here. It is the page's own: the same form on the consent page has none, and neither do the pages of sections 6, 8 and 9.
- The page works while the answer is on its way, and no empty place waits for the link. When it comes, nothing above it moves, and focus and what was typed stay. In a window that the link makes the page higher than, a scroll bar may come and move the page a few pixels to the side.
- When the call fails, gets no answer in 30 seconds or finds the browser offline, there is no link and no error. The page does not ask again while it stays open.

**After sign-in** the company picker shows, also for a person with one company. A sign-in on the consent page or the invitation page stays on that page.

**Keyboard path.** Skip link, the sign-in buttons in order, `E-post eller personnummer`, `Lösenord`, the toggle, `Logga in`, `Glömt ditt lösenord?`, `Använd återställningskod`, `Integritetsmeddelande`. Focus starts in `E-post eller personnummer`. In step 2 it moves to `Kod`, and Tab goes on to `Logga in`, `Tillbaka` and `Integritetsmeddelande`.

**After a reset or a recovery** the page shows a notice above the form (`--ok-tint`, `circle-check`): `Ditt lösenord är ändrat. Logga in med det nya lösenordet.` (section 8), `Mobilnumret är ändrat. Logga in som vanligt.` or `Din personliga e-post är ändrad. Logga in som vanligt.` (section 9). After an accepted invitation whose session has ended, it shows `Du är nu med i {företag}.` there (section 7).

## 4. BankID

`Logga in med BankID`, with BankID's logo or without it, replaces the card's content with the BankID view: the heading `Logga in med BankID`, the view, and the page's last line, `Integritetsmeddelande`. The view and its words are a file of their own. A computer loads it then. A phone or a tablet loads it ahead, once the login page knows that the install has BankID, since a browser opens the app only soon after the person's press. A skeleton shows until the order has started, after 300 ms: the wait for the file and the wait for the order are one. When the file does not load, the server-failed look says `Sidan kunde inte laddas.`, with `Försök igen`. `Avbryt` stands under all of these.

**Two ways.** The BankID app is on another device, which scans the QR code, or on this one, where the page opens it. The kind of device chooses which comes first: this device on a phone or a tablet, and the QR code on a computer. A phone or a tablet is a browser that names `Android`, `iPhone` or `iPad` in its user agent, one that names `Macintosh` and has a touch screen, which is an iPad, and one that says itself that it is mobile. A link switches the way: `Öppna BankID på den här enheten` in the QR view, and `Använd BankID på en annan enhet` in the view for this device. It comes once the order has started. It cancels that order and starts one of the other kind. It goes when the code is scanned, and when the order is complete or has ended.

**This device.** The view has a phone icon and the status line, and under it the link `Starta BankID-appen`, which opens the app. The page presses that link itself, once, as the order's start answers. Every such order comes from a press of the person's: `Logga in med BankID` on a phone or a tablet, `Öppna BankID på den här enheten`, or `Försök igen`. So no app opens as a page loads. The page presses the link only while the browser still holds that press, which it forgets after a few seconds, and only while the page is in sight. Else a phone's browser would give the address to no app, and leave the page and its order for BankID's own page. So when the start was slow, when it had to wait after a 429, a 503 or a lost connection, and when the person had gone to the app by themselves before its answer, the app opens at the person's press on the link, which stays for as long as the order waits. The link opens in the same tab: on a phone or a tablet `https://app.bankid.com/` with the order's token, where BankID gets the install's origin alone (section 1), and on a computer BankID's own scheme, `bankid:///`. An order for another device puts no such link on the page. When the person signs, RFA9 stands in the status line, and nothing goes before the order is complete.

**Back from the app.** When the person is done, the app opens the page's address again, with the order's nonce in its fragment, in the same tab or in a new one. The page takes the nonce out of the address at once and gives it to the tab that has the order. That tab asks with it as it comes, and sends it with each question from then until the order ends. When a question runs as it comes, the tab asks as soon as that has its answer, and when the server has asked the page to wait, after that wait. In a new tab nothing but a page that loads shows until the other tab has answered, over a `BroadcastChannel`. The new tab then says where the sign-in goes on, under the heading `Logga in med BankID` and with the focus on the text: `Inloggningen fortsätter i fliken där du började. Gå dit om den här sidan inte går vidare av sig själv.` Most often the first tab signs the person in a moment later, and the new one goes on by itself. A browser may hold back the waits of a tab that no one sees, by up to a minute, so for as long as the text shows the new tab reminds the first one each second, which then asks if its next question is due. But each person's first sign-in with BankID needs the password (below), and a sign-in can be refused, and the first tab, which shows both, stands behind the new one. So the text stays until the browser is signed in. The sign-in buttons and the form do not show with it, since a press on `Logga in med BankID` would cancel the order in the first tab while that still waits for BankID or for the nonce. `Logga in här i stället` gives them, with the focus in the form, for when the first tab is gone or the person wants another way. The code of an earlier refusal leaves the address then, so the form does not show it. From then on this is a login page as any other. A new sign-in with BankID on it cancels the one in the first tab while that still waits for BankID or for the nonce. A first tab at the password step keeps its step, until its 10 minutes are over or the person presses `Avbryt` there. When no tab has answered within a second, the login page says `Inloggningen misslyckades. Försök igen eller logga in på annat sätt.` A page that is up already keeps what it shows until the answer. Then it says the same two things in place of its form, but a BankID view that is open stays. The form that the view's `Avbryt` has given stays too when no tab has answered, with what the person has typed, and says nothing of the failure. A person who is signed in sees nothing of a nonce that no tab took.

**The QR code** (section 2): 200 px, in a button named `QR-kod för BankID. Tryck för att visa den i helskärm.` A click, Enter and Space on it open the code in full screen. The code changes every second and the button stays, so the focus on it stays, and a screen reader hears its name and nothing of the change.

**Full screen** (section 2) is a white layer over the whole window, named `QR-kod för BankID i helskärm`. It has the code, as large as the shorter side of the window allows and never smaller than in the view, and under it the time left, `Förläng tiden` when that shows, and `Stäng`. The code is a button here too, `QR-kod för BankID. Tryck för att stänga helskärmen.` A press on the code, `Stäng` and Esc close the layer. As it opens and as the person closes it, the focus goes to `Förläng tiden` when that shows, and else to the code. The layer closes by itself when the code goes: at the scan, when the time has run out, and when the order ends in another way. The layer is no modal dialog, so a screen reader goes on hearing the status line and the time left behind it. It keeps nothing from scrolling, and scrolls itself in a low window. It opens at its top, where the code is, also when `Förläng tiden` has the focus, which in a low window may stand below the window's edge until the person scrolls or presses Tab. Tab goes round among its buttons, also with Option held down, which Safari on a Mac needs to stop at every control. A focus that comes to the page behind the layer, as from the browser's own bar, goes back into it. A press on the white gives the focus to the layer itself, and scrolls nothing. The code stands still when `Förläng tiden` comes. A warning (below) and the offline bar lie behind the layer.

**The help.** `Hjälp att skanna QR-koden`, under the status line, opens a short help under itself, and closes it again: `Öppna BankID-appen på telefonen och välj att skanna QR-koden. Håll telefonen på en armlängds avstånd från koden.` It shows as long as the QR code does.

**The time.** The code shows for 5 minutes. Under it stands the time left, `Tid kvar 0:45`, which is not read aloud. When 30 seconds remain, `Förläng tiden` appears, next in the Tab order after the QR code's button. It cancels the order, starts a new one, gives 5 minutes again and puts the focus on the code's button, in the view or in full screen, as often as the person wants. No key of the page extends the time, so Space keeps its one job. When the time has run out, the view says `Tiden för QR-koden har gått ut.` in the warning look. The server asks BankID at most once every two seconds, so the page then asks three times more, a second apart: a code that was scanned in its last seconds still goes on as after any scan, or shows how that sign-in ended, and anything else changes nothing. So it is when the computer has slept past the end too. BankID gives up an order that nobody has scanned after half a minute: while time remains, a new order takes its place, and nothing tells of it.

**After the scan** the QR code, the time and `Förläng tiden` give way to a phone icon and the status line, and the time stops. The help and the switch go too, and a full screen that is open closes. A person can scan and sign between two of the server's questions to BankID, so the page may hear that the order is complete before it has heard of the scan. The same shows then, with RFA21 in the status line, until the company picker comes: the text of before, `Starta BankID-appen.`, no longer holds.

**What a screen reader hears.** Two polite live regions stay in the page as long as the view does:
- **The status line** (`role="status"`), under the QR code and its time, speaks only when its text changes. A new order behind the QR code, and a new code from BankID with the same text, change nothing in it.
- **The time left,** which the screen does not show there, at 5, 4, 3, 2 and 1 minutes and at 50, 40, 30, 20 and 10 seconds: `4 minuter kvar.`, `50 sekunder kvar.`, and at 30 seconds `30 sekunder kvar. Välj Förläng tiden för att få mer tid.` The focus does not move. The same warning holds in the verification dialog of [profile.md](profile.md#the-verification-dialog) when 2f adds the countdown there.

**The texts** are BankID's recommended user messages, by the hint code that BankID gives, copied exactly in Swedish and in English. An order that waits shows its text in the status line, and one that has failed as the view's message:

| The order | BankID's hint code | Way | Text |
|---|---|---|---|
| waits | `outstandingTransaction`, or none yet | another device | RFA1: `Starta BankID-appen.` |
| waits | the same | this device | RFA13: `Försöker starta BankID-appen.` |
| waits | `noClient` | both | RFA1 |
| waits | `started` | this device, a computer | RFA15A: `Söker efter BankID. Säkerställ att du har ett giltigt BankID på den här datorn. Om du har ett BankID på kort, sätt in kortet i kortläsaren.` |
| waits | `started` | this device, a phone or tablet | RFA15B: `Söker efter BankID. Säkerställ att du har ett giltigt BankID på den här enheten.` |
| waits | `userSign`: the code is scanned, and the person is in the app | both | RFA9: `Skriv in din säkerhetskod i BankID-appen och välj Identifiera eller Skriv under.` |
| waits | `processing`, or a code that has no row here | both | RFA21: `En identifiering eller underskrift pågår.` |
| failed | `expiredTransaction` | both | RFA8: `BankID-appen svarar inte. Kontrollera att den är startad och att du har internetanslutning. Försök sedan igen.` |
| failed | `certificateErr` | both | RFA16: `Ditt BankID är för gammalt eller spärrat. Använd ett annat BankID eller skaffa ett nytt hos din bank.` |
| failed | `userCancel` | both | RFA6: `Åtgärden avbröts.` |
| failed | `cancelled` | both | RFA3: `Åtgärden avbröts. Försök igen.` |
| failed | `startFailed`, after a scan, or in an answer that was already on its way when the time ran out | another device | RFA17B: `Misslyckades att läsa av QR-koden. Starta BankID-appen och läs av QR-koden.` |
| failed | `startFailed` | this device | RFA17A: `Du verkar inte ha BankID-appen/programmet. Installera den och skaffa ett BankID hos din bank.` |
| failed | `notSupportedByUserApp` | both | NortFox's own: `Uppdatera BankID-appen till den senaste versionen och försök sedan igen.` |
| failed | a code that has no row here | both | RFA22: `Något gick fel. Försök igen.` |

An answer with no hint code leaves the status line as it was.

**When an order has ended,** its message takes the QR code's place, with `Försök igen` (primary), which starts a new order, and `Avbryt`. So it is when the order has failed, when the time has run out, and when a call is refused:
- `bankid-unknown-person`: `Inget NortFox ID har det här personnumret. Logga in på annat sätt och lägg till personnumret under Hantera NortFox ID.`
- `sign-in-failed`, for an order that is unknown, used, another browser's or past its 10 minutes, on this device also when the nonce is not the order's or when BankID saw another public address on the device than the one that the order started from, and an order that has failed with no hint code, as when another tab of the browser has started one: `Inloggningen misslyckades. Försök igen eller logga in på annat sätt.`, which names no cause.
- `bankid-already-in-progress`: RFA4, `En identifiering eller underskrift pågår redan för ditt personnummer. Försök igen.`
- 502 `bankid-failed`: RFA5, `Något gick fel. Försök igen.` So it is when three starts in a row have got 503 `bankid-unavailable`. The first two show nothing, and the page starts again after the answer's `Retry-After`.
- Any other, such as `bankid-not-configured`: the server's text.

**Failures in the middle of an order.**
- The server failed, or gave no answer: the last QR code stays, and the page asks again the next second. After 30 seconds of this the server-failed look shows (section 1). The time that the computer slept, or that the browser held the tab still, is none of the 30. Nor, on this device, is a call that fails when the page has been hidden, since the person is in the BankID app then. When a start fails so, the look shows at once, since there is no code to keep.
- 429: `För många försök just nu. Sidan försöker igen av sig själv.` shows over the QR code or the phone icon in the warning look, and the page asks again after the answer's `Retry-After`. The server's text would tell the person to wait, and names that header. At the password step nothing goes again by itself, so a 429 there shows the server's text.
- 503 `server-busy`: the server's text shows in the same place, and the page asks again in the same way.
- Offline: the bar shows, `Förläng tiden`, `Försök igen`, `Verifiera` and the switch are `aria-disabled` with their reason, and the page asks again once the browser is online. The time goes on meanwhile. `Avbryt`, the full screen, the help and `Starta BankID-appen` work.

**`Avbryt`** is there in every state, also while the view loads. It cancels the order at the server, and returns to the login page with the focus on `Logga in med BankID`. When the server had already signed the person in at that moment, the page goes on to the company picker.

**A double-click.** The page takes no click in the first half second after a press that puts something else under the pointer: the press that opens the view, `Avbryt`, `Försök igen`, `Förläng tiden`, `Verifiera`, the switch, the help, `Logga in här i stället`, and a press that opens or closes the full screen. So the second half of a double-click presses nothing that the first half brought there, such as `Avbryt`, `Integritetsmeddelande` or a company in the picker, and leaves the focus where it is. The page's own press on `Starta BankID-appen` goes through. An Enter that is held down presses once on the sign-in buttons, the QR code, `Förläng tiden`, `Stäng`, the help and `Logga in här i stället`: the login form, which has the focus after that one, takes none that repeats.

**The first BankID login.** Until the NortFox ID has signed in with BankID once, a finished order gives no session. The card shows the heading `Verifiera med lösenord`, the text `Verifiera aktiveringen av e-legitimation genom att ange ditt lösenord.`, `Lösenord`, `Verifiera` (primary) and the link `Avbryt`. A right password turns BankID on and signs the person in without the code step. A wrong one counts as a wrong password at sign-in, and shows the server's text as one message at the top; the person can try again. An empty field shows `Ange lösenord.` The step shows no countdown. After the order's 10 minutes it gives the same refusal as a wrong password, whose text names both, and the person starts again with `Avbryt`. NortFox has no way past this step.

**Focus** goes to the main message of each state: the heading as the view opens, at the switch, when a new order follows one that has ended, and when the view's file loads at a new try; the message when that file does not load; the status line at the scan, or when the order is complete before the page has heard of one; the message of an order that has ended; `Lösenord` at the password step, also when it follows the time-out. At that step the message of a password that was refused takes it, and `Lösenord` does again when it was left empty (section 1). `Förläng tiden` puts it on the code's button, and the full screen moves it as said above. On this device nothing goes when the person signs, so the focus stays then. No other change moves it, such as a new QR code or a new text in the status line. Esc closes the full screen and does nothing else, since the view is no dialog.

**Keyboard path.** Skip link, the QR code's button, `Förläng tiden` when it shows, `Hjälp att skanna QR-koden`, `Öppna BankID på den här enheten`, `Avbryt`, `Integritetsmeddelande`. On this device: skip link, `Starta BankID-appen`, `Använd BankID på en annan enhet`, `Avbryt`, `Integritetsmeddelande`. In full screen: the code's button, `Förläng tiden` when it shows, `Stäng`, and the code's button again. In a new tab whose sign-in goes on in the first one: skip link, `Logga in här i stället`, `Integritetsmeddelande`.

**A BankID session** ends after 2 hours without activity, or after the company's idle logout if shorter. It cannot approve an AI client, make an API token or register a program (section 6, and [profile.md](profile.md)).

## 5. The company picker (`/companies`)

After every login, as a page of its own, without the frame. Also opened from the switcher's `Alla företag`.

- Heading `Välj företag`, then who is signed in with `Hantera NortFox ID` and `Logga ut från NortFox`, in every state of the page, the no-company state included. `Hantera NortFox ID` is a link to [profile.md](profile.md), whose link back leads here while no company is chosen.
- `Sök namn eller organisationsnummer`: focus starts here. Matches the number with or without the hyphen. Down moves to the first row.
- **Senaste:** the last three companies. Hidden while a search runs.
- **Alla företag:** the full list, loading more as the page scrolls. The heading row carries the count, `Visar 40 av 312 företag.`, which changes as rows load (`role="status"`). `Hämtar fler företag.` while loading.
- **A row:** initials, the name, the org. number with its hyphen, and `Systemadministratör` where the person is one. Nothing else. At the far right a menu button (`Fler val för {företag}`) with one item, `Koppla bort användaren`, which calls `leaveCompany` at once, with no confirmation.
- **Keyboard.** The rows are one Tab stop (roving): Up and Down move, Enter chooses. The row's menu button follows its row in the Tab order. Esc closes the menu and returns focus to its button.
- **Choosing** a row calls `selectCompany` and lands on Startsida. A person who has gone on to another page before the answer comes, such as `Hantera NortFox ID`, gets the company and stays on that page. `company-not-available` shows under the row (`Du har inte längre tillgång till företaget.`) and the row stays. What went wrong with a choice shows under the row that the person used. That row may have gone: each choice changes `Senaste`, and a search hides it. Then it shows under the company's row in the other list, and above the lists when the page shows no row of the company. It keeps that place while it is there, until the next choice or search. When its `Försök igen` goes with the focus on it, the focus goes to the company's row, or to the search field when that row goes too or the failure stood above the lists. It does not come back once the person has left the company, or once a leave from the same row has taken its place. `company-not-available` shows also when its row went before it came. Once it has shown, the next leave that the person starts ends it, when that leave succeeds: above the lists at once, since the leave's confirmation stands right there, and under a row when the lists are read again and have no row of the company. A leave that ran already as it showed does not end it: the refusal goes above the lists when its row goes. When a search has moved it there, it stays there as the search ends, though `Senaste` has the company's row until it has been read again, also when that read waits for the connection.
- **A choice with no answer.** After a timeout, a lost connection, a 5xx or the `idempotency-key-in-use` of a try whose first request still runs, the server may have made the choice, or be about to. What went wrong shows at once, and the page reads the session once behind it. When the session works in the company chosen, the choice ends as if its answer had come, and nothing of the failure is left. The browser's other tabs hear of the company then, also when another choice of it has told them already: hearing it twice costs a read, and not hearing it leaves a tab in the wrong company. When it works where it did, or cannot be read, the failure stays, and its `Försök igen`, or the same row, sends the same choice again. A page that could not read the session, as when the browser was offline, learns it from its next read. The company switcher does the same. A logout, in this tab or another, ends what a choice from before it left on the page.
- **Leaving.** Success removes the row from both lists and confirms `Du är bortkopplad från {företag}.`, until the person's next choice of a company. `last-system-administrator` shows the you-may-not look under the row with the server's text, and the row stays. Leaving the company the session is in ends the session, and the login page shows.
- **Offline:** the bar at the top says `Du är offline. Att välja ett företag kräver anslutning.` The rows, `Koppla bort användaren` and `Logga ut från NortFox` are `aria-disabled` with the reason `Kräver anslutning`.
- **No company:** `Ditt NortFox ID har inte tillgång till något företag ännu.` The only ways on are `Hantera NortFox ID` and `Logga ut från NortFox`. **No hits:** `Inget företag matchar ”{text}”.`
- **On another page.** The consent of a client of the compatible API starts with the same search and the same two lists (section 6). A pick there calls no operation.

## 6. The consent page for AI clients (`/oauth/authorize?request=<id>`)

NortFox's own page. An AI client asks to work in NortFox for its person, who approves it for one company with some or all scopes, or denies it. The request id stays in page memory. The same address serves a request of a client of the compatible API, whose id starts with `nfw_` where an AI client's starts with `nfq_`: [its page](#the-page-for-a-client-of-the-compatible-api) is below.

**Not signed in.** Heading `Logga in`, the line `Logga in för att ge ett program åtkomst till NortFox.`, and the login form of section 3 with every sign-in button but BankID. Each carries the request id.

**Signed in.** Heading `Ge ett program åtkomst`, then in this order:
1. Who is signed in, with `Logga ut från NortFox`, which logs out and shows the sign-in form for the same request.
2. The client: its name as it registered itself, `Skickar dig tillbaka till {host}` with the host in bold, and `Programmet har valt sitt namn själv. Lita på adressen.`
3. `Programmet ber om åtkomst till`: one checkbox per scope asked, all checked. At least one must stay: `Behåll minst en behörighet.`
4. `Företag`: a radio list, none chosen, even with one company. With more than eight companies a `Filtrera företag` field above the list; the list scrolls inside a 264 px box. `Inget företag matchar filtret.` (`role="status"`). A company's name shows whole, on more lines when it is long, so two that begin alike are told apart. The filter never hides the chosen company, so the company that `Godkänn` sends is always in view.
5. `Avböj` (outline) and `Godkänn` (primary).

**The one-second gate.** The two buttons act only after the page has been visible for one second, has had focus for one second, and has seen a sign of the person. So does `Försök igen` of their failure. A click before that does nothing and sends nothing. The buttons look normal during the gate. The second counts from when the browser first draws the page to when the press is made, that is when the finger, the mouse's button or the key goes down. So a press from before the second does nothing, also when it ends after it, and also when the page is busy and comes to it late. Another site that opened the page can keep it busy in some browsers. A key that is held down is one press, however often it repeats: its repeats press none of these buttons, and they are no sign. Nor is the focus that such a repeat moves to a button, as a held Tab's does. Any one of these is a sign:
- a pointer that moves;
- a key that goes down;
- a finger or a pen that touches the page, also one that stands still;
- the focus moving to the button before the press, as an assistive tool's press does.

A mouse's click also moves the focus, but only after its button is down, so that is no sign: a click with a mouse that has not moved does nothing, however often it comes. The focus that the browser gives back when the page gets it again is no sign either. When the page has been hidden or has lost focus, the second starts again and a new sign is needed.

One limit is known. When the person has been in another window, and one of these buttons had the focus and gets it back, an assistive tool's press on that button moves no focus, so it is no sign. It does nothing, however often it comes and with nothing said, until the person has pressed a key or something else on the page.

**Missing choices** explain on click: `Välj ett företag.` at the company list, focus on its first company, or on the filter when it shows none; `Behåll minst en behörighet.` at the scopes, focus on the first. When both are missing, focus goes to the company list.

**After the answer** the browser goes back to the client at once. Meanwhile one line: `Skickar dig tillbaka till {host}.` (`role="status"`). It takes the page's place, and focus moves to it. When the person comes back and the browser shows the page as it left it, from its back-forward cache, the page shows the start-again text of a request that no longer works, since the answer has used it up.

**Errors.**
- `authorization-request-invalid`, `answer-shown-once`, or no id: `Begäran gäller inte längre. Gå tillbaka till programmet och börja om.`
- `bankid-session-not-allowed`: the you-may-not look, `Du är inloggad med BankID. Ett program kan bara få åtkomst när du har loggat in med lösenord.` and `Logga in med lösenord`, which logs out and shows the form for the same request. A failed logout shows above it, also one of `Logga ut från NortFox`.
- No company: `Du har inte tillgång till något företag, så programmet kan inte få åtkomst.` and only `Avböj`, until the session gets a company (below).
- `company-not-available`: `Du har inte längre tillgång till företaget. Välj ett annat.` at the company list, focus on the refused company. When the person has chosen another company while the approval ran, `Programmet har inte fått åtkomst.` shows above the buttons instead, and no company is marked: the text at the list would speak of the one chosen now.
- `scope-not-requested`: `En av behörigheterna hör inte till begäran. Godkänn igen.` at the scopes, focus on the first.
- Any other failure of an approval or a denial shows as one message right above the buttons, below the choice that it is about, not at the top of the card as on the other pages. Focus moves to it.
- `Försök igen` after a failed approval sends the choice that the page shows: a change of the company or the scopes takes the failure's message away.

**A change of the browser's session.** A company that the same person chooses in another tab leaves the page as it is, with its choice and an approval that runs: the person picks the answer's company on this page. Only a request that came with no company is read again then, since the page says that the person has none, which may no longer be true. The page stays as it is until the answer comes, and then shows the companies and `Godkänn`. Nothing is read while a denial runs, once it is answered, or while the message of one that failed shows. Another person's session starts the page again for that person, with no company chosen and every scope checked. When the session cannot be read after such a change, the server-failed look shows, and the page starts again after its `Försök igen`. When the browser is offline, the bar shows instead, with no `Försök igen`, and the page starts again by itself once the browser is online.

**Keyboard.** Skip link, `Logga ut från NortFox`, the scopes (Space toggles), the filter, the company list (one Tab stop, arrows choose), `Avböj`, `Godkänn`. Focus starts on the heading, never on `Godkänn`.

**Language.** Swedish before sign-in; after sign-in the person's language.

**Scope labels**, as packages/i18n holds them (`scope.<name>`), one for each name of `CONSENT_SCOPES`: the scopes of an AI client, then the 13 that only a client of the compatible API asks for. A scope has the same label on every screen. The reference's own words are those of `companyinformation`, `profile`, `bookkeeping`, `settings`, `costcenter`, `project`, `currency`, `supplier`, `supplierinvoice`, `payment`, `connectfile`, `inbox` and `archive`; the rest are working words. A right has its own name, also where it covers the same thing: the right to see suppliers is `Leverantörer`.

| Scope | Label | Scope | Label |
|---|---|---|---|
| `companyinformation` | Företagsinformation | `currency` | Valuta |
| `profile` | Profil | `supplier` | Leverantör |
| `companies` | Företag | `supplierinvoice` | Leverantörsfaktura |
| `users` | Användare | `payment` | Betalningar |
| `tokens` | API-token | `connectfile` | Koppla filer |
| `bookkeeping` | Bokföring | `inbox` | Inbox |
| `settings` | Inställningar | `archive` | Arkivplats |
| `costcenter` | Kostnadsställe | `deletevoucher` | Radera verifikationer |
| `project` | Projekt | `integrations` | Integrationer |
| `article` | Artikel | `price` | Pris |
| `assets` | Anläggningsregister | `print` | Utskrift |
| `customer` | Kund | `salary` | Lön |
| `developerapi` | Utvecklar-API | `timereporting` | Tidredovisning |
| `invoice` | Faktura | `warehouse` | Lager |
| `offer` | Offert | `warehousecustomdocument` | Egna lagerdokument |
| `order` | Order | | |

### The page for a client of the compatible API

A program written for the reference's API asks to work in NortFox for its person ([docs/api.md](../../api.md#the-compatible-api)). The page has the reference's words, in its order. The look is NortFox's own. What is not said here is as on the page above: the sign-in form, the one-second gate, the back-forward cache, the language, and where a failure shows.

**Not signed in.** The page above's own form. Its sign-in buttons carry the request id.

**Signed in, the company first.** Every consent starts with a list, also in a session with a current company and for a person with one company, and nothing is picked for the person:
1. Heading `Välj företag`, then who is signed in, with `Logga ut från NortFox`, which logs out and shows the sign-in form for the same request.
2. The company picker's search, `Senaste` and `Alla företag` (section 5), in the picker's 640 px column, with no menu on a row and no `Hantera NortFox ID`. A pick calls no operation: the company goes to the next step, and the session keeps the company it has, or none.

**Then the activation**, in the consent page's 520 px column:
1. Heading `Aktivering`. Focus starts there.
2. `För att genomföra aktiveringen behöver du godkänna att {client} får åtkomst till:`, with the client's name in italics.
3. The scopes, a list of their labels (above) in the order the program asked. No checkbox: the person takes them as they are.
4. `Avbryt` (outline) and `Godkänn & aktivera` (primary). The gate counts its second from this step, so the second half of a double click on a company does nothing.

The step names no host, no company and no service account, as the reference names none. A reload starts again with the list.

**After the answer** one line, `Skickar dig tillbaka till programmet.` (`role="status"`), without the host. The line is NortFox's own.

**Errors.** The texts of the page above, under this page's headings:
- A request that no longer works, one that cannot be read, and the refusal of a session from BankID before any click show under `Aktivering`. The refusal of an approval from such a session takes the buttons' place.
- No company: the text in the lists' place, and only `Avbryt`.
- `company-not-available` brings the list back with `Du har inte längre tillgång till företaget. Välj ett annat.` above the search, with focus on it. The request still works. When the list has no other company, the text for no company stands alone and takes the focus.

**A change of the browser's session.** A company that the same person chooses in another tab starts the list anew. The step `Aktivering` stays, with the company picked and an approval that runs. Another person's session starts again with the list.

## 7. The invitation page (`/invitations/<token>`)

Opened from the invitation mail's `Acceptera inbjudan`. The link works once, for 14 days; a newer invitation stops it.

- Heading `Inbjudan till {företag}`, then `{namn} har bjudit in dig till {företag}.` and `Inbjudan skickades till {namn}, {e-post}.` With a live session, who is signed in with `Logga ut från NortFox`.
- `Hur vill du gå med?`: two radio cards, `Skapa ett nytt NortFox ID` and `Koppla ihop med befintligt NortFox ID`. An invitation is accepted once, so while one way sends, the other's buttons are busy. What was typed in a way, its step and what it answered stay while the other way shows, and focus stays on the choice.

- The page's last line, under both ways, is the link `Integritetsmeddelande`, as on the login page (section 3): before the choice, and in both ways to join. It does not show with a dead link's text, with an invitation that could not be read, or with the secret of a new NortFox ID. In English, for a signed-in person whose language is English, it says `Privacy notice`.

**Skapa ett nytt NortFox ID.**
- `Förnamn` (`autocomplete="given-name"`), then `Efternamn` (`family-name`) under it, each filled from the invitation, editable, 1 to 100 characters. An invitation that was sent to a whole name alone, from before the two fields, fills neither. The page takes away spaces first and last before it sends. An empty field shows `Ange ditt förnamn.` or `Ange ditt efternamn.`, and nothing is sent.
- `E-post` as text: the new NortFox ID takes the invitation's address. Before the password the form also holds that address in a read-only field that is not shown (`autocomplete="username"`), since a password manager could otherwise keep the last name as the user name.
- `Lösenord` (new password, rules.md section 3).
- `Skapa NortFox ID` (primary).
- Then the secret shown once (rules.md section 3): heading `Ditt NortFox ID är skapat`, `Lägg till NortFox i autentiseringsappen` (focus here), the QR code and the key, whose lines break only between its groups of four, `Kopiera`, and `Nyckeln visas bara en gång. Lägg till den i appen innan du går vidare.` Then `Logga in`, which leads to the login page. With a session live, another person's or the one that `Koppla ihop` made on this page before its acceptance failed, it logs that session out first (working default). The first sign-in takes the password and the first code. No recovery code is shown. Once the person has left the page for another address, the secret is gone. That holds also when the browser's Back brings the page back as it was: the page then shows the used link's text, as after a reload. After an upgrade of NortFox, a page that lacks a file of the old version reloads once. This page waits with that while the key shows, and from the first sign-in or new NortFox ID that the person sends here until they leave the page or the link works no more, since a reload would lose the key, or an answer and what was filled in. From the moment a page asks for its reload it takes no more input, so nothing is sent whose answer would be lost. When the browser goes back or forward in that time, which stops the reload, the page asks for it again, also when it had left the page and then shows it again as it was. When the reload has not come after 30 seconds, as when the person has stopped it, the page takes input again and asks once more for the file that failed. When a page's file fails then too, the server-failed look shows, with its `Försök igen`. The texts in the language of a person who is no longer signed in on the page, as after `Logga in` or a logout, are needed no more: when their file fails, nothing reloads. The file of a page that the person has left while it loaded still reloads the page that shows then, once.

**Koppla ihop med befintligt NortFox ID.** The page always signs the person in here, also with a live session, so the invitation goes to the NortFox ID that signed in on this page. Password and code only: another sign-in would leave the page and lose the token. Then it accepts and goes to the company picker with the notice `Du är nu med i {företag}.` When the session has ended by then, the login page shows the notice instead. The notice is for the person who joined: when another person's session has come in the browser, that person's picker shows without it.

When the acceptance fails after the sign-in, the page keeps its choice and the session it made:
- A new call can mend it: the server failed or gave no answer, the browser went offline, a 429 or a 503. What did not happen (`Inbjudan är inte accepterad.`, or the server's text) and `Försök igen` (primary) take the form's place, since a used code signs no one in again. `Försök igen` accepts with the session that the page made, never with another's: when the browser's session is no longer that one, the form asks for the sign-in again, under `Inbjudan är inte accepterad.` It does so too when the acceptance finds no session, a 401 or `sign-in-required`, and when the page never learned whose session it made: it reads that beside the acceptance, so a connection that is lost at that moment takes both, and another tab may have signed someone else in since.
- Any other refusal, such as `already-member`: the server's text above the form, at its password step. It goes when the next sign-in is sent.

**A change of the browser's session**, from another tab or on the tab's return, leaves the page as it is, with its choice, its step and what the person has filled in. So do the pages of sections 8 and 9. Who is signed in follows the session as the page last read it. The page's own sign-in replaces that session, so the page then names no one until it has read the session again, whoever was signed in before, and it keeps its language until then too. What the page asked the server before that sign-in says nothing of the new session: a read of the session that answers later is made again, and a 401 of an older logout or of any other older call leaves the page, and the company picker after an acceptance, as they are. So it is after a sign-in on the login page and the consent page too. The server writes a refusal in the language of the person who has signed in: it shows at once, and in the page's language as soon as that person's texts have loaded. When they cannot load, it stays as the server wrote it, and the page stays too. The message of a failed logout goes at that sign-in, which replaced the session that it was about. A logout that still runs then keeps `Logga in` of the secret busy until it ends, or until the page reads a session of another person than the one that it logs out, and its failure shows only when the same person has signed in. When the page could not read whose session its own sign-in made, a failed logout of that session goes at the next read of the session, whoever's it is. When `Logga ut från NortFox` has focus and goes with the session, also since the page's own sign-in replaced it, focus moves to the heading. When the session cannot be read after another tab's news, or after the page's own change, such as a reset with a session live or an acceptance, the server-failed look shows in the page's place. The page waits under it, hidden, so it names no one and nothing of it can be reached, and focus moves to the look. When the person goes to another address under the look, such as by the browser's Back, the hidden page is gone, and the look stays with its focus. Once `Försök igen` has read the session, the page shows again as it was, with its step, what the person has filled in, its secret or its notice, and with what a call answered meanwhile; after an acceptance the picker follows. Focus then goes to what came meanwhile: a message, a refused field, or the field for the code of a next step. Else it goes to where it was on the page, and when that has gone, to where the page starts. When the browser is offline, the bar shows instead, with no `Försök igen` and with focus on its place on the page, and the same follows by itself once the browser is online.

**Errors.** `invitation-link-invalid`, one text for every cause: `Länken har blivit inaktiv. Be den som bjöd in dig att skicka en ny inbjudan.`, under the page's heading, `Inbjudan` when the page could not read the invitation. `email-taken` on the form. A field error at `/newIdentity/firstName`, `/newIdentity/lastName` or `/newIdentity/password` on its field; focus goes to the first of them in the form's order.

**Keyboard.** The choice is a radio group (arrows). Then the fields, then the primary, then `Integritetsmeddelande`. Focus starts on the heading; after the secret appears, on its heading.

## 8. Password reset

### `/login/forgot`

- Heading `Glömt ditt lösenord?`, `Skriv din e-postadress, så skickar vi en länk där du väljer ett nytt lösenord.`
- `E-post`, `Skicka` (primary), the link `Tillbaka` to the login page.
- `requestPasswordReset` answers 202 at once for every address, also on an install with no mail. The form is replaced by the "check your e-mail" state: heading `Kolla din e-post`, `Om adressen finns hos oss har vi skickat en länk dit. Länken gäller i 20 minuter.`, `Tillbaka`.
- 429: the server's text.

### `/password-reset/<token>`

- Heading `Återställ lösenord`, `Nytt lösenord` with its hint, `Tillbaka` (outline) and `Verifiera` (primary).
- 204: the login page with `Ditt lösenord är ändrat. Logga in med det nya lösenordet.` Every session of the person ends and every known device is forgotten, so the next sign-in asks for a code. When another person's session lives on in the browser, the notice stands in the form's place with focus on it, and `Logga in` logs that session out and then shows the login page with the notice (working default).
- `reset-link-invalid`, shown only after sending, since nothing checks the token on load: `Länken har gått ut eller har redan använts.` with `Be om en ny länk`.
- Room is left above `Nytt lösenord` for a `Verifieringskod` field, if the owner chooses a mailed code instead of a link.

## 9. The recovery screen (`/login/recovery`)

For a signed-out person whose NortFox ID has no personnummer, to change the personal e-mail address or the mobile number with the recovery code made in the profile.

- Heading `Använd återställningskod`. Two lines: `Har ditt NortFox ID inget personnummer kan du byta personlig e-post eller mobilnummer med återställningskoden.` and `Har du förlorat autentiseringsappen hjälper ett nytt mobilnummer inte. Be en systemadministratör att koppla bort ditt NortFox ID och bjuda in dig på nytt.`
- `E-post`; `Återställningskod` (26 characters, any letter case, with or without hyphens, grouped `XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XX` when the field is left, `autocomplete="off"`, `spellcheck="false"`); `Vad vill du ändra?` with `Mobilnummer` and `Personlig e-post`; the new value (`Nytt mobilnummer` or `Ny personlig e-post`); `Fortsätt` (primary); the link `Tillbaka`.
- A mobile number holds at once and the code is used up: the login page with `Mobilnumret är ändrat. Logga in som vanligt.`
- A new e-mail address gets a six-digit code valid for 20 minutes. Step 2: `Vi har skickat en kod med sex siffror till {adress}. Koden gäller i 20 minuter.`, `Verifieringskod` and `Verifiera`. Only when that code is verified is the recovery code used up: the login page with `Din personliga e-post är ändrad. Logga in som vanligt.` Step 2 names the address that the code went to, and its call repeats what the first one sent, also when a field was changed while that call ran. `Tillbaka` returns to step 1 with the codes cleared and the rest kept (rules.md section 3), and uses nothing up.
- A field's refusal whose field is no longer on the page, since the person chose the other change or `Tillbaka` while the call ran, shows as the form's message.
- With a session live, the notice stands in the form's place, as after a reset (section 8).
- A text that is no recovery code, such as one with a character left out, gets `Ange återställningskodens 26 tecken: A till Z och 2 till 7.` on its field, with no call, by `Fortsätt` or by `Försök igen`.
- Refusals: `recovery-failed`, one text, `E-postadressen eller återställningskoden stämmer inte.`; `verification-failed` on the code field, `Koden stämmer inte.`; `mail-not-configured` and `email-taken` (at the second call): the server's text; 429.

## 10. API operations

| Operation | Used by |
|---|---|
| `getSession` | every page |
| `getLoginMethods` (`GET /v1/auth/methods`) | login, consent |
| `getOperatorLinks` (`GET /v1/operator-links`) | login, invitation |
| `loginWithPassword` (`POST /v1/auth/password`; optional `authorizationRequestId`), `verifyTotp` (`POST /v1/auth/totp`) | login, consent, invitation |
| `startOidcLogin` (`GET /v1/auth/oidc/{provider}/start`, a navigation) | login, consent |
| `startBankIdLogin`, `collectBankIdLogin` (a second after each answer), `cancelBankIdLogin`, `confirmBankIdLogin` | login, its BankID view |
| `listCompanies`, `listRecentCompanies` | company picker, consent of a client of the compatible API |
| `selectCompany`, `leaveCompany` | company picker |
| `logout` | company picker, consent, invitation, reset, recovery; every page with a session at the idle end |
| `getAuthorizationRequest`, `approveAuthorizationRequest`, `denyAuthorizationRequest` | consent |
| `getInvitation`, `acceptInvitation` | invitation |
| `requestPasswordReset`, `resetPassword` | reset |
| `useRecoveryCode` (`POST /v1/auth/recovery`) | recovery |

## 11. Where NortFox differs from the reference

1. The second step is a code from an authenticator app, not an SMS: at login, on the invitation page and on the recovery screen.
2. Google, Microsoft and Apple sign-in are NortFox's own. They work only for an account linked from the profile.
3. The first BankID login asks for the password, with no way past it.
4. A password reset mails a link, not a code (a default; the owner may choose the code).
5. Removing the e-mail address and the password for a person with a personnummer is not built.
6. The invitation page shows no recovery code; it is made in the profile.
7. The consent page for AI clients is NortFox's own. The page for a client of the compatible API has the reference's words and order (section 6).

## Open points

- The order of the methods, the button text for BankID and the company row's contents, after the owner has seen the reference's pages.
- Whether the login page has a language control.
- Whether several empty or refused fields also give a summary at the top of the form, with links to the fields (section 1; the pages show none).
- `Verifiera` on the reset page reads as if a code was typed. If the link stays, `Spara lösenord` would read better.
- `Tillbaka` after `Skapa NortFox ID`: the secret page has no way back, by design.

## Provisional words

Working words, to replace when a source gives better ones: `E-post eller personnummer`, `Lösenord` (as a label), `eller`, `Kod`, `Tillbaka` (step 2), `Logga in med BankID`, `Öppna BankID på den här enheten`, `Använd BankID på en annan enhet`, `Starta BankID-appen`, `QR-kod för BankID. Tryck för att visa den i helskärm.`, `QR-kod för BankID i helskärm`, `QR-kod för BankID. Tryck för att stänga helskärmen.`, `Hjälp att skanna QR-koden` and its text, `Inloggningen fortsätter i fliken där du började. Gå dit om den här sidan inte går vidare av sig själv.`, `Logga in här i stället`, `Förläng tiden`, `Tid kvar`, `4 minuter kvar.`, `50 sekunder kvar.`, `Tiden för QR-koden har gått ut.`, `Uppdatera BankID-appen till den senaste versionen och försök sedan igen.`, `Verifiera med lösenord`, `Verifiera` (BankID step), `Avbryt` (BankID), `Logga in med {name}`, `Logga in med Google`, `Logga in med Microsoft`, `Välj företag`, `Visar 40 av 312 företag.`, `Hämtar fler företag.`, `Du är offline. Att välja ett företag kräver anslutning.`, `Ge ett program åtkomst`, `Programmet ber om åtkomst till`, the scope labels but the 13 of the reference (section 6), `Avböj`, `Godkänn`, `Skickar dig tillbaka till programmet.`, `Välj ett företag.`, `Inbjudan`, `Inbjudan till {företag}`, `Hur vill du gå med?`, `Ange ditt förnamn.`, `Ange ditt efternamn.`, `Skapa NortFox ID`, `Kolla din e-post`, `Skicka`, `30 sekunder kvar. Välj Förläng tiden för att få mer tid.`, `Använd återställningskod`, `Återställningskod`, `Fortsätt`, `Integritetsmeddelande` (as a link on the login page and the invitation page), `öppnas i en ny flik`, every notice and refusal text written here that is not the server's.
