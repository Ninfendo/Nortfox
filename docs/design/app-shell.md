# NortFox app shell

```
┌──────────────┬──────────────────────────────────────────────────────────┐
│ Company      │ [≡] Startsida                                [place]     │
│ switcher     ├──────────────────────────────────────────────────────────┤
│──────────────│                                                          │
│ Startsida    │  Page content                                            │
│ Modules      │                                                          │
│  and their   │                                                          │
│  sections    │                                                          │
│──────────────│                                                          │
│ User menu    │                                                          │
└──────────────┴──────────────────────────────────────────────────────────┘
```

Plan slice 2d builds the frame as this file describes it. The financial year switcher, search and the place's buttons come in later slices; their sections below say so.

## Regions

| Region | Size | Tokens |
|---|---|---|
| Sidebar | 256 px, 56 px collapsed; under 768 px a sheet over the page | `--sidebar`, `--sidebar-foreground`, `--sidebar-border`, `--sidebar-accent` (hover), `--nav-active-bg` / `--nav-active-fg` (current item) |
| Top bar | 52 px | `--background`, bottom border `--border` |
| Content | fills, scrolls on its own | `--background`; page padding 24 px, 16 px under 768 px |

Sidebar secondary text (org. number, e-mail) is `--sidebar-foreground` mixed 80 % over `--sidebar`, which holds 4.5:1 in every menu colour, glass too.

## Top bar

From left to right: the sidebar toggle (`panel-left`), a hairline, the page title (`h1`, one line, ellipsis), and at the right end the **place** for a later slice's messages and bell.

- In 2d the place takes no width and holds nothing.
- It must fit two 32 px icon buttons with a 4 px gap at 360 px beside the toggle and a title.
- In 2d the top bar holds only the toggle, the title and the place. The financial year switcher and search come later, left of the place.

## Module navigation (sidebar)

**Startsida** (`house`) is the first item, above the modules, at `/`. After the company choice the person lands there. Its content comes in a later slice.

Modules are collapsible groups; each opens to its sections, drawn indented with a hairline on the left. Several groups can be open at once. Open/closed state is remembered per user.

Order for the first release:

1. **Inkorg** (count badge): receipts and documents waiting to be booked
2. **Bokföring**: Verifikationer, Registrera dagskassa, Registrera kvitto, Kontoplan, Periodiseringar, Stäm av konto, Budget
3. **Bank**: Bankhändelser, Bokföringsregler, Betalningar
4. **Leverantörer** (count of invoices to approve): Leverantörsfakturor, Leverantörsregister
5. **Moms och rapporter**: Momsrapport, Periodisk sammanställning, Rapporter, Behandlingshistorik
6. **Register**: Kostnadsställen, Projekt, Valutor
7. separator
8. **Import och export** (SIE, files)
9. **Inställningar**: Företagsuppgifter, Räkenskapsår och perioder, Användare och roller, Företagets stil, Mitt utseende

Rules:
- Items the user's role can't use are hidden from navigation (unlike locked records, a module you have no role for is not content). Opening such a URL directly shows the *you may not* state with the permission's label.
- The current item has `aria-current="page"` and the active colours. The menu accent setting chooses subtle (`--sidebar-accent`) or bold (`--sidebar-primary`). In a contrast theme, which takes both backgrounds away, it has the system's own colours of a selected item.
- Count badges show work waiting for the user, nothing else.
- Offline, before the person's permissions have come, `Kräver anslutning` stands where the modules would. Startsida needs no permission and shows.
- The toggle collapses the sidebar to icons; labels remain as tooltips and `aria-label`s. The company switcher and the user menu keep both their lines so: the name with the org. number, and the name with the company. The sidebar has no shortcut: the toggle is a named Tab stop, and the sidebar component's own key handler is not used.

## The frame at phone width

Under 768 px:
- The sidebar is hidden. The toggle (`Öppna menyn`, `aria-expanded`) opens it as a sheet from the left over the page: `min(288px, 85%)` wide, full height, a scrim over the rest. The sheet holds the same company switcher, navigation and user menu, always with labels.
- The sheet is a modal dialog: focus moves to the company switcher, Tab stays inside, Esc or the scrim closes it and focus returns to the toggle. Choosing an item closes it.
- No page scrolls sideways. The top bar keeps the toggle, the title and the place.

## Company switcher

Top of the sidebar: company initials on `--sidebar-primary`, company name, org. number, `chevrons-up-down`.

Opens a popover (300 px, never wider than the screen less 32 px):
- A search field with focus on open: `Sök namn eller organisationsnummer`. Matches name and org. number with or without the hyphen.
- **Senaste**: the last three companies used.
- A row shows initials, name, org. number and `Systemadministratör` where the person is one in that company. No other role. The current company has a check.
- **Alla företag**: without a search, up to 12 rows, with the count line `Visar 12 av 312 företag. Sök för att hitta fler.` when there are more. With a search, the matches instead of Senaste and Alla företag, up to 12, with `Visar 12 av 40 företag.` when there are more.
- Footer: `Alla företag`, which opens the company picker page ([screens/login.md](screens/login.md#5-the-company-picker-companies)). `Lägg till företag` is not shown; adding a company on screen comes in a later slice.
- Offline, the rows and the footer are `aria-disabled` and show `Kräver anslutning` (rules.md, section 5): a switch and the company picker page need the server.
- Up/Down moves, Enter switches, Esc closes and returns focus to the switcher.

Switching company reloads data, not the app: route and filters are kept where they exist in the new company, otherwise the user lands on Startsida.

API: `listCompanies` (`GET /v1/companies?query=&cursor=`), `listRecentCompanies`, `selectCompany`.

## Financial year switcher (later slice)

In the top bar, left of search: `calendar` icon, `Räkenskapsår 2026`, chevron.

Popover (340 px), one row per year, newest first:
- Year, range (`2026-01-01 till 2026-12-31`), and one line of state: the period lock as it applies to the current user, for example `Perioder till och med 2026-09 är låsta.` A year has no open or closed state of its own; a whole year is locked with the period lock, through its last date.
- Every year is selectable. Booking in a locked period follows [screens/vouchers.md](screens/vouchers.md): `Bokför` stays enabled, a refused booking names who locked and through which date, and the company's closing series is never locked.
- Footer: `Räkenskapsår och perioder` (settings) and `Nytt räkenskapsår`.

The selected year is part of the URL so links and the API agree. API: `GET /financial-years`, each with `lockedThrough`: the date the periods are locked through for the current user.

## Search and commands (later slice)

The top-bar button `Sök` with `Ctrl K` (`Cmd K` on Mac) opens a centred modal (620 px wide, 12% from the top):
- Input: `Sök verifikationer, konton, leverantörer eller kommandon`.
- Results grouped: **Kommandon**, **Verifikationer**, **Konton**, **Leverantörer**, later more modules. Each row: icon, label, right-aligned meta (amount, org. number or shortcut).
- The first result is selected. Up/Down, Enter, Esc. Footer shows these keys.
- Commands are the same operations as the visible controls (`Skapa verifikation`, `Byt företag`, `Byt räkenskapsår`, `Utseende`). Search never offers an action that isn't elsewhere in the UI and in the API.
- No results: `Inga träffar för ”…”.`

API: `GET /search?q=&types=`.

## User menu

Bottom of the sidebar: initials, name and the current company. Opens upward as a menu (`role="menu"`, 272 px, focus on the first item, Up/Down/Home/End move, Esc closes and returns focus to the button, Tab closes):

- **Header:** the name; the current company; `Systemadministratör` as a badge where the person is one there. No other role.
- `Hantera NortFox ID` (`user-round-cog`): opens [screens/profile.md](screens/profile.md), outside the frame. The first item, so it has the focus when the menu opens.
- `Utseende` (`palette`): opens the appearance side panel ([theming.md](theming.md#the-switcher-per-user)). Mitt utseende has the same icon in the sidebar.
- `Språk` (`languages`) with the current language on the right. Activating it expands two radio items in the same menu, `Svenska` and `Engelska` (`menuitemradio`). Choosing one saves at once, holds in every company, closes the menu and confirms `Språket är engelska. Det gäller i alla företag.` It is the same value as `Språk` in Hantera NortFox ID.
- `Kortkommandon` (`keyboard`) with `?` on the right.
- separator
- `Logga ut från NortFox` (`log-out`): ends the session and shows the login page.

## Kortkommandon

A dialog (440 px, 12% from the top) that lists the keys the current page serves, opened from the user menu or with `?` when focus is not in a field and one-key shortcuts are on.
- A switch at the bottom, `Kortkommandon med en tangent` (provisional), on by default, saved for the person like Talformat. It turns off every shortcut that is one character with no modifier (`?`, `/`, `N`). With it off, Kortkommandon still opens from the user menu. `Esc` and keys with `Ctrl` are not affected.
- Title `Kortkommandon`, one line `Tangenterna som Startsida har. Bokstäver fungerar när du inte skriver i ett fält.` (with the page's name), then key and action pairs, then `Stäng`.
- Startsida in 2d serves: `?` Visa kortkommandon; `Esc` Stäng dialog, panel eller meny.
- Each screen spec says which keys its page adds. A page with no keys of its own lists only the frame's.
- Focus starts on `Stäng`; Esc or `Stäng` closes and returns focus to the control that opened it (the user menu button when opened from the menu).

## Reserved

- **Messages and bell:** the place at the right end of the top bar.
- **Assistant:** a button in the top bar right of search, opening a non-modal side panel. Designed in a later round.
- **Offline bar:** directly under the top bar, full content width (rules.md, section 5).
