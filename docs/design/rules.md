# NortFox design rules

Applies to every screen. Token names refer to [theming.md](theming.md). UI strings are given in Swedish and are the source text for translation keys.

Where a screen spec says otherwise, the screen spec wins. The voucher screens ([screens/vouchers.md](screens/vouchers.md)) copy an established workflow and differ from these rules in several places.

## 1. Numbers and dates

Amounts follow the person's **Talformat** ([theming.md](theming.md#talformat)): `-1 234,50` (space and comma, the Swedish form) or `-1,234.50` (comma and point, the English form). By default it follows the browser's language. The digits are NortFox's own formatting, not the output of `Intl.NumberFormat`. The API always sends and receives amounts as decimals and dates as ISO 8601; formatting is a display concern only. Files and exports (SIE, reports, PDFs, the archive) keep their fixed formats.

| Type | Display | Rule |
|---|---|---|
| Amount | `1 234,50` | Two decimals, a gap between thousands, decimal comma. English form `1,234.50`. On a screen the gap comes from the layout, never from a character: each group of three after the first is its own span with a left margin of about 0.25em. So a copied amount holds the digits with no group sign, such as `-1234567,89` (the paste check below). The English form's comma is a character, as before. Texts outside the screens, such as the server's problem details, MCP answers and mails, write the plain space U+0020. Amount cells do not wrap |
| Negative amount | `-1 234,50` | The hyphen-minus (U+002D) before the number, never the typographic minus (U+2212). Never brackets. Never colour alone |
| Foreign currency | `420,00 EUR` | Currency code after the amount. SEK is not written where everything is SEK |
| Exchange rate | `11,4586` | Four decimals |
| Percent | `25 %` | Space before % |
| Account | `1930` | No grouping |
| Org. number | `556812-4471` | Hyphen after six digits |
| Date | `2026-11-01` | ISO 8601, always |
| Period | `2026-11` | Year and month |
| Range | `2026-01-01 till 2026-12-31` | The word *till*, never a dash |
| Time | `14:05` | 24 hours. Relative time only as an addition to the exact time |
| Voucher number | `A142` | Series and number, no space. Before booking the number is a preview with an asterisk: `A143*` |

**Tabular digits.** Amount, date and number cells use `font-variant-numeric: tabular-nums` and the `--font-num` family. DM Sans, Instrument Serif, Raleway and Roboto Slab have no tabular digits; when the body font is one of them, `--font-num` resolves to Inter automatically. Screens never pick the number font themselves.

**Input parsing** happens when the field loses focus:
- Dates: `2026-11-01`. Whether a date field also accepts shorthands such as `20261101`, `261101` and `1101` follows the screen spec. The voucher screens accept ISO dates only.
- Amounts in the Swedish form: `1234,5`, `1234.5`, `1 234,50` all become `1 234,50`. In the English form: `1234.5` and `1,234.50` both become `1,234.50`, and `1234,5` gets an inline error.
- Invalid input stays in the field as typed and gets an inline error.
- While an amount input has focus, it holds the digits with no group sign, `-1234,50` in the Swedish form and `-1234.50` in the English one. Without focus it shows the amount as every amount on a screen, with the gap from the layout or the comma; a click or Tab opens it. The digits keep their place but for the gaps or the commas, and a click puts the caret beside the digit that the person clicked, on the side that was clicked. Where the currency's code follows the amount, it stays beside the text while the person types. Enter reads the text too, and keeps focus.
- An amount on a screen is `Amount`, and an input for one is `AmountField`, both in `packages/ui`. No other component formats or reads an amount.
- Amount inputs read the person's Talformat only. Text that the two forms would read as two different amounts is refused with its own error, for example `1,234` in a currency with three decimals.

**The paste check** (plan slice 2d, D47) looked for the space between thousands that every checked spreadsheet reads as a number, as the plan asks. It found none: Excel set to Swedish read only the plain space U+0020, and Google Sheets set to Sweden read no grouped amount as a number, with U+0020, U+00A0 or U+202F, in either paste. Only `-5,00`, with no group sign, passed there.

So the owner chose on 2026-12-03: on a screen, the gap between thousands comes from the layout, never from a character. Each group of three after the first is its own span with a left margin of about 0.25em. A copied amount then holds the digits with no group sign, such as `-1234567,89`, and Excel and Google Sheets set to Swedish read it as a number (the gap check below). Slice 2d's part 5 builds the amount on screen this way. Texts outside the screens, such as the server's problem details, MCP answers and mails, keep the plain space U+0020, held in one constant (`GROUP_SIGNS` in `packages/i18n/src/amount.ts`). The English form does not change: its group sign is the comma, which Excel and Google Sheets set to English read.

The check ran on 2026-12-03 with made-up amounts only. A browser copied each amount cell as a person does, and both clipboard flavours, `text/html` and `text/plain`, were pasted into each spreadsheet. A cell passes when the spreadsheet reads a number with the right value; "text" means it kept the cell as text. Each candidate's row held seven amounts: `1 234,50`, `-1 234,50`, `1 234`, `-1 234`, `1 234 567,89`, `-1 234 567,89` and `-5,00`, each in its form. The U+2212 row held one amount per candidate, with U+2212 as its minus: `−1 234,50` with each of the three spaces, and `−1,234.50`.

Excel 16.0.20625.20142 on Windows 11 set to English (US), by a paste of what Chromium 159, the build of Playwright 1.65.1, copied: set to Swedish with Excel's own number signs (a decimal comma), and set to English with the system's.

| Form | Group | Minus | Excel sv, HTML paste | Excel sv, text paste | Excel en, HTML paste | Excel en, text paste |
|---|---|---|---|---|---|---|
| space-comma | U+0020 | U+002D | pass | pass | text | text |
| space-comma | U+00A0 | U+002D | text (1) | pass (2) | text | text |
| space-comma | U+202F | U+002D | text (1) | text (1) | text | text |
| comma-point | U+002C | U+002D | text (3) | text (3) | pass | pass |
| both forms | any | U+2212 | text | text | text | text |

Google Sheets on the web, which shows no version number, by a paste with Control+V of what Chrome 157 on the same laptop copied, in a scratch sheet whose locale was set to Sweden and then to the United States, deleted after.

| Form | Group | Minus | Sheets sv, HTML paste | Sheets sv, text paste | Sheets en, HTML paste | Sheets en, text paste |
|---|---|---|---|---|---|---|
| space-comma | U+0020 | U+002D | text (1) | text (1) | text | text |
| space-comma | U+00A0 | U+002D | text (1) | text (1) | text | text |
| space-comma | U+202F | U+002D | text (1) | text (1) | text | text |
| comma-point | U+002C | U+002D | text (4) | text (4) | pass | pass |
| both forms | any | U+2212 | text | text | text | text |

(1) But `-5,00`, which has no group sign, passed. (2) Chromium writes U+00A0 as U+0020 in `text/plain`, and keeps U+00A0 in `text/html`. (3) And `1,234` and `-1,234` became the numbers 1.234 and -1.234: a wrong value with no sign of it. (4) And `1,234` and `-1,234` became the numbers 1.234 and -1.234, and `-5.00` became the time -05:00, the number -0.2083: wrong values with no sign of them. The hyphen-minus pasted as a minus wherever the rest of the amount was read; U+2212 stayed text everywhere. LibreOffice was not checked: none was at hand.

**The gap check** ran on 2026-12-03 with made-up amounts only, after the owner's choice. A page in Chrome 157 held 14 amount cells: the seven amounts above with the gap from the layout, and the same seven with no group sign at all. Each cell was copied as a person copies it, and pasted four ways: into Google Sheets with the locale Sweden, by Control+V, once with both clipboard flavours and once with only `text/plain` on the clipboard, and into Excel 16.0.20625.20142 with Excel's own number signs set to Swedish, from `text/html` and from `text/plain`. All 56 pastes gave a number with the right value. Both clipboard flavours held only digits, U+002D and U+002C, with nothing between the digits. The gap reached `text/html` only as inline CSS, `margin-left`.

| Cell | On screen | Copied | Sheets sv, Control+V | Sheets sv, text only | Excel sv, HTML paste | Excel sv, text paste |
|---|---|---|---|---|---|---|
| gap | `1 234,50` | `1234,50` | pass | pass | pass | pass |
| gap | `-1 234,50` | `-1234,50` | pass | pass | pass | pass |
| gap | `1 234` | `1234` | pass | pass | pass | pass |
| gap | `-1 234` | `-1234` | pass | pass | pass | pass |
| gap | `1 234 567,89` | `1234567,89` | pass | pass | pass | pass |
| gap | `-1 234 567,89` | `-1234567,89` | pass | pass | pass | pass |
| gap | `-5,00` | `-5,00` | pass | pass | pass | pass |
| no group sign | `1234,50` | `1234,50` | pass | pass | pass | pass |
| no group sign | `-1234,50` | `-1234,50` | pass | pass | pass | pass |
| no group sign | `1234` | `1234` | pass | pass | pass | pass |
| no group sign | `-1234` | `-1234` | pass | pass | pass | pass |
| no group sign | `1234567,89` | `1234567,89` | pass | pass | pass | pass |
| no group sign | `-1234567,89` | `-1234567,89` | pass | pass | pass | pass |
| no group sign | `-5,00` | `-5,00` | pass | pass | pass | pass |

In the gap rows, "On screen" writes the gap as a space; the page held no character there.

## 2. Tables and lists

- **Density** is a per-user setting: *Kompakt* (32 px rows, the default) or *Standard* (40 px). Use `--row-h`; never hard-code a row height. A list whose screen spec gives it its own row height control follows the screen spec (the voucher list cycles three heights, remembered in the browser).
- **Column order:** identifier (number), date, text, dimensions (cost centre, project), amounts, status, row actions.
- **Amount columns:** header and cells right-aligned, tabular digits, the person's Talformat, no currency symbol when all values are SEK. Debit and credit are separate columns. An empty value is an empty cell, never `0,00` and never a dash.
- **Sorting:** click the header; one column at a time; the arrow shows direction; `aria-sort` on the `th`. Every list declares a default sort (vouchers: voucher number ascending, per series, so B9 comes before B10). Sorting never moves the totals row.
- **Totals row:** where the screen spec has one: in `tfoot`, `--muted` background, weight 600. The label says what is summed and the count: `Summa, 12 fakturor`. With an active filter: `Summa för urvalet, 4 fakturor`. Only sum columns where the sum means something. The voucher list has no totals row.
- **Text** truncates with an ellipsis and shows in full on hover (`title`). Amounts and dates never truncate. On narrow screens the table scrolls horizontally inside its card.
- **Rows** open on click and on Enter (`tabindex="0"`). Selection checkboxes appear only when the list has bulk actions. Secondary row actions go in a row menu at the far right.
- **Loading:** lists page through the API cursor and scroll on, unless the screen spec gives a pager (the voucher list has page numbers and a page size). The count is always shown.
- **Status column**, where the screen spec has one, shows exceptions, not the normal state. A paid invoice with nothing to report has an empty status cell. The voucher list has no status column.

### Quick filters and row colour

- **Quick filters** sit at the top of the table card, inside it, whenever the list has statuses. One row of buttons, single choice (`role="radiogroup"`). Each button: the status's tone dot (8 px, the tone's ink), the name, and the count in tabular digits.
- **The first button is the default view:** `Att hantera` when the list has work for the user (supplier invoices: under approval, not booked, overdue), otherwise `Alla`.
- **Counts** respect search and the other filters. The choice is part of the URL and is a named query in the API (`?status=`); counts come from the API.
- **Several statuses may share a tone.** No new colours are added for statuses; the four tones in section 6 are the full set. The name is always written in the row.
- **Row colour** is a per-user setting, `Radfärg` under Utseende, Tabeller:
  - `Av`: no row colour; status only in the status column.
  - `Åtgärd` (default): rows whose status is warning or destructive take the tone's tint over the whole row.
  - `Alla`: every row with a status takes its tone's tint, done rows included.
- **A tinted row keeps its text colours** (`--foreground`, inks on the badge), so contrast stays as in section 6, and keeps its status badge (colour is never the only signal).
- **Hover and selection** overlay the row with 5% `--foreground` (inset shadow) instead of replacing the tint.

## 3. Forms

- **Labels** sit above the field and are always visible. Placeholder text is an example, never a label.
- **Optional fields** are marked `(valfritt)`. Required fields are not marked. In grids (voucher rows), nothing is marked and the row is validated.
- **Help text** sits under the field, one sentence at most, linked with `aria-describedby`.
- **Inline errors** replace the help text under the field: icon plus text in `--destructive-ink`, field border `--destructive-ink`, `aria-invalid="true"`. The text says what to do: `Konto 1930 finns redan i kontoplanen. Välj ett annat nummer.` `AmountField` draws this one line itself: the screen gives it the help text and any error of its own, such as the server's refusal, and puts no other line under it.
- **Validation** runs on blur and on submit. The line under an amount field changes once the mouse is up, so the button under the field does not move away from the click that leaves the field. What happens on submit follows the screen spec: by default focus moves to the first error, and more than one error adds a summary at the top of the form, with links to the fields. On the voucher form this is open.
- **Server validation (422)** maps to fields through the API error's field pointer. Where errors without a field show follows the screen spec.
- **Field width follows content:** date 128 px, account 88 px, amount 144 px right-aligned, text fills. An amount field is wider when the amount it holds needs it, so no digit, minus or currency code is ever outside it.
- **Tab order** equals visual order, unless the screen spec gives a measured Tab path. Whether `Ctrl Enter` (`Cmd Enter`) runs the form's primary action follows the screen spec.
- **Field order** follows the workflow of the task, as defined in each screen spec.

### Sign-in and account patterns

Used by [screens/login.md](screens/login.md) and [screens/profile.md](screens/profile.md).

- **Password field.** Label above, `type="password"`, `autocomplete="current-password"` (sign-in, verification) or `"new-password"` (new password). A show/hide toggle inside the field on the right: an icon button with the fixed name `Visa lösenord` and `aria-pressed` (`eye` when hidden, `eye-off` when shown). While the password shows, the field says `autocomplete="off"` instead: a browser writes what a field shows as text to its session file on disk, and the password would stay there after the sign-out. Where the current and the new password stand together, both fields say it while either one shows: when the new one alone says it, Chromium finds no new password, and does not offer to save it. The field also says `autocapitalize="none"` and `autocorrect="off"`: while the password shows, a phone's keyboard would else begin it with a capital, and put words that it knows in the place of others. A new password has the hint `Minst 12 tecken. Fler tecken ger säkrare lösenord.` and accepts 12 to 1024 characters.
- **One-time code.** One field, not six boxes. Six digits, `inputmode="numeric"`, `autocomplete="one-time-code"`, tabular digits with a little letter spacing. A paste of the whole code works; spaces and other characters are dropped as you type.
- **QR code and secret,** the authenticator app's only. The QR code is one SVG path drawn by the page, black on white with a quiet zone of four modules, never inverted, also in dark mode (the exception in [README.md](README.md), rule 2). Next to it the same secret as text, in groups of four, for a person who cannot scan. BankID's QR code is drawn the same way, but it changes every second and has no text form, so no text stands next to it ([screens/login.md](screens/login.md#4-bankid)).
- **A secret shown once.** A heading that receives focus, the secret, `Kopiera`, and one line that it shows only once. It lives in page memory only: never stored, logged or put into `Kopiera fel-ID`, and a reload does not bring it back. A browser that translates the page sends the page's texts to a translation service, so the element that shows the secret says `translate="no"`, and has the class `notranslate`, which is the older way to say it. For the same reason no field with a secret is checked for spelling: `spellcheck="false"`. Nor does a phone's keyboard correct what is typed there: `autocorrect="off"`.
- **"Check your e-mail."** The form is replaced by one text that is the same whatever the address, so it never tells whether an address exists. A `Tillbaka` link.
- **A dead link.** One text for an expired, used or unknown link, never the cause, plus the next step as a link or button.
- **Who is signed in.** On a standalone page: initials, `Inloggad som` and the name, the e-mail address, and `Logga ut från NortFox` as a link-style button. It comes before any action.
- **Two steps on one page.** Step 2 replaces step 1 in the same card. Focus moves to step 2's first field. `Tillbaka` returns to step 1 with its values kept, except secrets.
- **Verification dialog.** A change that needs proof of identity opens a dialog with `Lösenord` (focus there) and `Avbryt`, `Verifiera`. See [screens/profile.md](screens/profile.md#the-verification-dialog).

## 4. Locked, with its reason

Vouchers in a locked period, locked periods, filed reports, settings controlled by something else, missing permissions. All are shown read-only, never hidden, never greyed out without explanation.

A locked state says, in the words of its source:
1. **What** is locked and who locked it, through which date: `Karin Ek har låst perioden t.o.m. 2026-09-30.` An automatic lock reads `Bokföringsdatumet ligger i en automatlåst period.`
2. **When**, where the source records it: the date the lock was set.
3. **What you can do instead**, when there is something: a new voucher dated in an open period, `Visa perioder`.

The API returns `locked: { reason_code, reason, by, at }` on every lockable resource. The UI shows `reason` verbatim and never writes its own.

Patterns:
- **Page level:** a note under the page header. `--muted` surface, `lock` icon, bold *what*, muted *who and when*, a link to the place it is managed.
- **Record level:** a `Låst period` badge with `lock` next to the title, the reason under it, the allowed action as an outline button.
- **Field level:** the value rendered as text on `--muted` with a `lock` icon. Not a disabled input. The reason is the help text.
- **Control level** (a setting forced by another setting): the control is replaced by its value plus the reason: `Stilen Lyra har alltid raka hörn.`
- **Disabled buttons** follow section 7: `aria-disabled`, with the reason as a tooltip on hover and on focus and as the button's accessible description. Whether they are Tab stops follows the screen spec.

## 5. Empty, loading and error

**Empty** replaces the content where it would have been. One sentence on what is missing and the next step, if the user is allowed to take it. No illustrations.
- First use: `Inga leverantörsfakturor ännu` + primary `Registrera leverantörsfaktura`.
- After a filter: `Inga leverantörsfakturor matchar filtret.` + the active filter in words + `Rensa filter`.
- A list whose screen spec says otherwise follows it. The voucher list shows only its column headers and a total of 0.

**Loading**
- Skeleton rows only after 300 ms.
- On refetch, previous data stays and a thin progress line runs at the top of the area.
- A busy button keeps its label and gains a spinner. The page is never blocked.

**Three failure kinds, three looks.** Users must be able to tell them apart at a glance.

| Kind | Cause | Look | Content | Action |
|---|---|---|---|---|
| You may not | 403, business rule | Neutral surface (`--card`, border), `shield-x` icon | What is blocked and the permission's label, and that a system administrator of the company can grant it. It names no person | No retry. A link to the roles page only once one exists |
| The server failed | 5xx, timeout | `--destructive-tint` / `--destructive-ink`, `server-off` icon | What did **not** happen, error id | `Försök igen`, `Kopiera fel-ID` |
| You are offline | No network | `--warning-tint` / `--warning-ink`, `wifi-off` icon, one bar under the top bar, app-wide | What still works, what will sync | None. Disappears by itself |

Validation errors (422) are none of these; they show on the field (section 3). Actions that need a connection show `Kräver anslutning` as their reason while offline. Where the window is under 12 rem wide, as a phone's is with a font of twice the size, the server-failed look has no icon, and the offline bar has none outside the frame and in the idle warning. The look has less padding there too. So their words have the room, those of a button inside the button, and a word that is still longer than its line breaks.

## 6. Status

Four statuses, each an opaque tint and ink pair. Never a translucent overlay. Colour is never the only signal: a status always has text; the icon is optional.

| Status | Tokens | Used for |
|---|---|---|
| Neutral | `--muted` / `--foreground` | Bokförd, Registrerad, Makulerad |
| Ok | `--ok-tint` / `--ok-ink` | Avstämd, Attesterad, Betald, Inlämnad |
| Warning | `--warning-tint` / `--warning-ink` | Väntar på attest, Förfaller om 3 dagar |
| Destructive | `--destructive-tint` / `--destructive-ink` | Förfallen, Avvisad, Differens 120,00 |

Badge: 20 px high, 12 px text weight 500, `--radius-control`, 8 px side padding, 12 px icon. One status per row in lists. The status describes a state, never an action.

## 7. Buttons

Variants: primary (`--primary`), secondary (`--secondary`), outline (`--border` on `--background`), ghost, destructive (`--destructive-solid`, white text), link (`--link`). Height `--control-h`, radius `--radius-control`.

- **One primary per view.** A dialog or a side panel is its own view and gets its own primary.
- **Placement:**
  - List view: in the page header, right. It creates something new: `Skapa verifikation`.
  - Form and full page: a fixed footer bar at the bottom, right-aligned; order secondary actions, then primary, so the primary is rightmost: `Avbryt`, `Bokför`. An action that removes the record (`Radera`) sits alone at the far left of the same bar.
  - Dialog: footer, right-aligned, `Avbryt` left of the primary.
- **Labels** start with a verb and say what happens: `Bokför`, `Attestera`, `Lås perioden`. Never `Ja`. Where NortFox follows an established accounting workflow, that workflow's own labels and messages are kept as they are, including `OK` in the delete confirmation.
- **Destructive colour** only on the button that confirms a destructive action, inside the dialog. On the page the same action is an outline button.
- **Unavailable:** prefer an enabled button that explains on click. If disabled (`aria-disabled`), the reason shows as a tooltip on hover and on focus and is the button's accessible description. The tooltip stands over the button, clear of its focus ring where the window has the room. A screen can put it under, as the idle warning does, whose offline text stands right above ([app-shell.md](app-shell.md)). By default it stays focusable; whether it is a Tab stop follows the screen spec.
- **Icon-only** buttons have `aria-label` and a tooltip. Shortcuts show in the tooltip. Whether a view also shows them on screen follows its screen spec; the voucher screens show none.

### A link to another site

The addresses that whoever runs the install has set, the privacy notice and the terms, lead to another site. Their links have one look:

- **A new tab**, so the page stays, with what the person has typed. A sign-in at a provider, the link that opens the BankID app and the way back to an AI client are steps of the sign-in and no such links: they stay in the tab.
- **The look.** `--link`, underlined on hover, with the icon `external-link` after the words. A screen reader does not hear the icon: the link's name ends with `öppnas i en ny flik` / `opens in a new tab`.
- **Nothing goes along.** The new tab has no way back to the page (`noopener`), and the other site gets no address of it (`noreferrer`): the invitation page's own address lets a person join.
- **Nothing before the click.** No request goes to the other site until the person opens the link.
- **One module.** `apps/web/src/shared/operator-link.tsx` alone gives a link such an address, and ESLint refuses it in every other file. An address that is not https gives no link. Two other modules give a link an address that is not written as it stands: `apps/web/src/bankid/app-link.tsx`, which opens the BankID app ([screens/login.md](screens/login.md#4-bankid)), and `apps/web/src/me/security/code-file.tsx`, for the recovery code's file, which the page makes in its own memory, so that link leads to no site.

## 8. Dialog, side panel, page or popover

| Surface | When | Behaviour | Examples |
|---|---|---|---|
| Dialog | A short decision, or 1 to 5 fields, that must be done before going on | Modal, 420 to 640 px, focus trapped, Esc closes | Lås period, Borttagning av verifikation, Nytt räkenskapsår |
| Side panel | View or edit one row without leaving the list; tools that sit beside the work | Right edge, 420 to 560 px, non-modal; the list stays usable and Up/Down changes row | Invoice to approve, Underlag, Utseende, the assistant |
| Full page | Long flows and keyboard-heavy work | Own URL, fixed footer with the primary | Skapa verifikation, Momsrapport, Bankavstämning |
| Popover | A choice that belongs to a button | Under the button, Esc or click outside closes | Byt företag, Räkenskapsår, filters |

Dialogs never stack, but for the warning before the idle sign-out, which comes over any other ([app-shell.md](app-shell.md#the-warning-before-the-idle-sign-out)). A dialog may open from a side panel. Whether closing a dialog or side panel with unsaved changes asks first follows the screen spec; on the voucher screens it is open. A full-page form also follows its screen spec: the voucher form keeps an unbooked entry in the browser and does not ask. Focus returns to the control that opened the surface.

## 9. Keyboard and focus

- **Focus ring:** 2 px `outline` in `--ring`, 2 px offset, at least 3:1 against each surface that a control sits on: the page, a card, a popover, the muted and the tinted surfaces, the sidebar, and, for a control inside a field, the field's own fill and the one that Chrome and Edge give a field that they have filled in ([theming.md](theming.md#aa-adjustments)). One colour in the whole app, but for the white of BankID's full screen, which has a fixed one ([screens/login.md](screens/login.md#2-brand-buttons-and-qr-codes)). The style Lyra has it inside an entry of a menu or of an open list, whose popup would cut it off ([theming.md](theming.md#styles)). Global `:focus-visible` rule. Never removed. A box that scrolls, such as the page's content or a side panel's, leaves room for the ring of a control that Tab scrolls to, which its edge would cut off.
- Every page starts with a `Hoppa till innehållet` skip link.
- Tab order equals visual order, unless the screen spec gives a measured Tab path.
- One-key shortcuts (one character with no modifier: `?`, `/`, `N`) only fire when focus is not in a field, and only while the person's switch `Kortkommandon med en tangent` is on (WCAG 2.1.4). It is on by default and sits in the Kortkommandon dialog ([app-shell.md](app-shell.md#kortkommandon)). `Ctrl K`, `Ctrl Enter` and `Esc` do not obey it.

| Key | Action |
|---|---|
| `Ctrl K` / `Cmd K` | Search and commands |
| `/` | Filter the current list |
| `N` | New item in a list view |
| `Up`, `Down` | Move between rows |
| `Enter` | Open the row |
| `Ctrl Enter` / `Cmd Enter` | The view's primary action (Bokför, Spara) |
| `Esc` | Close dialog, panel or popover |
| `?` | Show all shortcuts |

The keys `/`, `N`, `?` and `Ctrl Enter` apply where the screen spec lists them; the voucher screens list none of them. Every shortcut is also an API operation behind a visible control; shortcuts are never the only way. The voucher entry keyboard flow is specified in [screens/vouchers.md](screens/vouchers.md#account-picker-and-keyboard-flow).

## 10. Copy

- Swedish first, English second. All strings go through translation keys.
- No en dash or em dash in UI text. Use a full stop, a comma, a colon, or *till* for ranges.
- Standard accounting words stay as they are: Verifikation, Bokför, Kontoplan, Räkenskapsår, Attest, Periodisering, Ändringsverifikation, Rättelsepost.
- Sentence case: capital letter only at the start of a heading or button.
- Errors say what happened and what the user can do.

| Write | Avoid |
|---|---|
| Bokför | OK (except in the delete confirmation, which keeps `OK`; see section 7) |
| Ange ett datum i räkenskapsåret 2026. | Ogiltigt värde. |
| Karin Ek har låst perioden t.o.m. 2026-09-30. | Åtgärden är inte tillåten. |
| 2026-01-01 till 2026-12-31 | 2026-01-01 (dash) 2026-12-31 |
| Servern svarade inte. Inget har sparats. | Något gick fel. |

One exception: BankID's own messages are copied exactly from BankID's list of recommended user messages, including `Något gick fel. Försök igen.` (RFA22), which this table otherwise avoids. See [screens/login.md](screens/login.md#4-bankid).
