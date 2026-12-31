# NortFox theming

## Tokens

The standard shadcn token names, unchanged, so any theme from ui.shadcn.com works:

`background foreground card card-foreground popover popover-foreground primary primary-foreground secondary secondary-foreground muted muted-foreground accent accent-foreground destructive border input ring chart-1 … chart-5 sidebar sidebar-foreground sidebar-primary sidebar-primary-foreground sidebar-accent sidebar-accent-foreground sidebar-border sidebar-ring radius`

Added by NortFox, two status pairs and the fill of a field that the browser has filled in:

| Token | Light | Dark |
|---|---|---|
| `--ok-tint` | `oklch(0.962 0.044 156.743)` | `oklch(0.266 0.065 152.934)` |
| `--ok-ink` | `oklch(0.448 0.119 151.328)` | `oklch(0.871 0.15 154.449)` |
| `--warning-tint` | `oklch(0.987 0.022 95.277)` | `oklch(0.279 0.077 45.635)` |
| `--warning-ink` | `oklch(0.473 0.137 46.201)` | `oklch(0.879 0.169 91.605)` |
| `--autofill` | `oklch(0.954 0.02 260)` | `oklch(0.467 0.063 262 / 40%)` |

`--autofill` is the fill that Chrome and Edge give a field that they have filled in themselves, such as a saved password: `rgb(232 240 254)` in light and `rgb(70 90 126 / 40%)` in dark. No page can change it. It is here for the check of `ring` alone; no screen paints with it. Another browser's own fill is not checked.

Derived values (computed from the tokens above, never set by a theme):

| Derived | From |
|---|---|
| `--destructive-tint`, `--destructive-ink` | AA-safe tint and text of `destructive` |
| `--destructive-solid` | `destructive`; darkened in dark mode so white text holds 4.5:1 |
| `--link` | `primary`, adjusted to 4.5:1 on `background` and on `popover` |
| `--field-on-background`, `--field-on-card`, `--field-on-popover` | A field's own fill as it shows on that surface: `input` at the style's share over it, which differs by style and by mode, or the surface itself where the style fills no field. For the check of `ring` alone; no screen paints with them |
| `--autofill-on-background`, `--autofill-on-card`, `--autofill-on-popover` | `--autofill` as it shows on that surface, for the same check |
| `--nav-active-bg`, `--nav-active-fg` | `sidebar-accent` pair (menu accent subtle) or `sidebar-primary` pair (bold) |
| `--font-sans`, `--font-heading`, `--font-num` | Body font, heading font, number font (Inter when the body font has no tabular digits) |
| `--radius-sm/md/lg/xl`, `--radius-control` | From `radius`; `--radius-control` is fully round in pill styles |
| `--control-h`, `--row-h`, `--pad`, `--gap`, `--shadow-xs`, `--shadow-card`, `--shadow-pop` | From the style and the density setting. Slice 2d sets none of these, nor `--radius-control`: its screens take these sizes from the style's own file |

Screens use only these names. No hex, no rgb, no raw oklch in a screen.

## AA adjustments

Applied in place to every theme, imported ones included. The value keeps its hue and chroma and moves in lightness until the requirement is met. A colour that stands on several surfaces moves one way until it holds on each of them.

| Pair | Minimum |
|---|---|
| `muted-foreground` on `muted` | 4.5:1 |
| `input`, a field's border, on `background`, `card` and `popover` | 3:1 |
| `ring` on each surface that a control sits on: `background`, `card`, `popover`, `muted`, `sidebar`, `destructive-tint`, `ok-tint` and `warning-tint`, and, for a control inside a field, such as `Visa lösenord`, `--field-on-background`, `--field-on-card` and `--field-on-popover`, and `--autofill` on the same three | 3:1 |
| `--link` on `background`, and on `popover`, which a popup and the side panel paint | 4.5:1 |
| `destructive-ink` on `destructive-tint` (and ok, warning) | 4.5:1 |
| `chart-1` … `chart-5` on `card` | 3:1 |
| `primary` against `primary-foreground` (theme colours) | 4.5:1 |
| `sidebar-primary` against `sidebar-primary-foreground` (the bold menu accent) | 4.5:1 |

The app has one focus ring colour: `sidebar-ring` gets the value of `ring`, whatever a theme gives it. Only the white of BankID's full screen has a ring of its own, since it is white in every look ([screens/login.md](screens/login.md#2-brand-buttons-and-qr-codes)). A glass menu counts as what it paints over the page. In light mode with the menu `inverted-translucent` that is a mid grey, so the ring is near black there, on the whole page, since it must show on both. A field's own fill is the style's, so the ring's lightness differs a little by style.

The popup of a menu and of a list is opaque in every style and look, so what is behind it never moves its contrast.

A switch that is on has its knob in `primary-foreground`, in light too, so its side shows on every theme colour, Gul and Lime among them.

Explicit admin choices in the style builder (a forced text colour on the theme colour, a custom theme colour) are **not** adjusted. They are tested, and the style can't be saved until they pass.

## Settings model

Appearance is a set of values. Never CSS.

```jsonc
{
  "style": "nova",          // vega | nova | maia | lyra | mira | luma | sera | rhea
  "base": "neutral",        // neutral | stone | zinc | mauve | olive | mist | taupe (gray is not selectable)
  "accent": "neutral",      // the base colour's own grey or one of the 17 hues; "custom" in the builder only
  "chart": "neutral",       // the base colour's own grey or one of the 17 hues, as shadcn's switcher offers them
  "mode": "light",          // light | dark | system
  "radius": "default",      // default (0.625rem, same as medium) | none | small | medium | large
  "menu": "default",        // default | inverted | default-translucent | inverted-translucent
  "menuAccent": "subtle",   // subtle | bold
  "body": "inter",          // font id, one of the 26 fonts
  "heading": "inherit",     // "inherit" (same as body) or a font id
  "density": "compact",     // compact (32 px rows) | standard (40 px)
  "rowTint": "action",      // off | action (warning and destructive rows) | all
  "numberFormat": "browser", // browser | space-comma | comma-point. The person's own: no company layer, no lock
  "singleKeyShortcuts": true, // person only: one-key shortcuts on or off, set in the Kortkommandon dialog
  "primaryFg": "auto",      // builder only: auto | light | dark
  "custom": { "h": 250, "l": 0.55 }  // builder only, with accent "custom"
}
```

Resolution order: user setting, then company style, then the NortFox default (Nova, Neutral, Inter with headings inherited, light, compact).

API:
- `GET/PUT /v1/me/appearance`: the user's values. Saved on every change, no save button. `DELETE /v1/me/appearance` is `Återställ`: it takes the user's own values away, one-key shortcuts and Talformat among them, and the next layer below shows.
- `GET/PUT /companies/{id}/appearance`: the company style. Admin role. The server validates the values and the contrast; a failing style returns 422 with the failing pairs.
- `GET /v1/appearance/catalogue`: styles, colours, fonts and their locks, so every client shows the same options.

All changes apply live, without a reload, by rewriting the custom properties on `:root`.

The look is the person's in the frame, and on Hantera ditt NortFox ID once a later part of slice 2g brings it there ([screens/profile.md](screens/profile.md)); that page shows the default look until then. Until their values have come, and on the login page, the company picker and the other pages outside the frame, the default look shows, in the browser's own light or dark. A person who has chosen nothing gets the default, which is light, also in a dark browser. A switch of company keeps the look and the person's Talformat, also while the values are read again and when that read fails. Another person's frame starts from the default, and shows nothing of the last one's, saved or not.

When a style's or a font's file does not load, the page keeps the style that it has. If the browser is offline, the file is asked for again once it is online. If it is online, the file is most often gone with an upgrade, so the page reloads once to get the new build, as for a page's own file, and only when the person's choice is saved. The invitation page does not while a reload would lose a key or an answer ([login.md](screens/login.md), section 7): it keeps its style, asks for the file again after that, and reloads if the file fails then too. When that does not help, the page stays in use, and the switcher's status line says `Servern svarade inte som väntat. Utseendet kunde inte visas.` (provisional), after `Sparat.` where the choice was just saved, in `--destructive-ink` with `server-off`. It goes when the file loads or another look is chosen.

## Styles

**Source of truth:** shadcn-ui/ui, `apps/v4/registry/styles/style-<name>.css`, pinned at commit `c0d63c339d`. Each style is one CSS file over one component set; components carry `cn-*` hook classes (`cn-button`, `cn-select-trigger`, ...). The build vendors these files unchanged. Screens never restyle a component per style. NortFox adds a few rules of its own after a style's file, in `packages/ui/src/theme/styles/<name>.css`, where the style misses what NortFox asks of every one:

- **Every style:** the height of a closed Select is its least height, so it grows with a text that breaks onto more lines.
- **Every style:** a field with an error has its border in `--destructive-ink` in both modes ([rules.md](rules.md), section 3). Upstream it is `destructive`, and in dark at half, which is under 3:1 there.
- **Luma and Rhea:** a field has a border in `--input`. Upstream they draw it with a fill alone, which is under the 3:1 of [README.md](README.md) rule 5. A switch that is off has its track in the whole `--input`. Upstream it is 90 % of that, and in light both the track on the page and the knob on the track are under 3:1.
- **Lyra:** the focus ring of an entry in a menu, and of an option in an open Select, stands inside the entry. Lyra's popups have no gutter, so they would cut a ring outside it.
- **Mira:** an option in an open Select leaves room for its check.

**Radius rules** (from shadcn's pickers): every base colour's default radius is 0.625rem, the same as `medium`. Lyra and Sera lock radius to `none`. Rhea disables `large`.

| Style | Character | Radius | Control height | Lock |
|---|---|---|---|---|
| Vega | Classic, balanced | 0.625rem | 36 px | |
| Nova (default) | Compact, smaller margins | 0.625rem | 32 px | |
| Maia | Soft and round, generous | 0.625rem, round controls | 36 px | |
| Lyra | Boxy, structured | none | 32 px | Radius locked to none |
| Mira | Dense | 0.625rem | 28 px | |
| Luma | Soft and fluid | 0.625rem, round controls | 36 px | |
| Sera | Square and airy | none | 36 px | Radius locked to none |
| Rhea | Compact | 0.625rem | 32 px | `large` disabled |

**Provisional.** Character, control height, round controls, spacing and shadows in this table are working values. They are replaced by whatever the vendored `style-<name>.css` files define. The radius rules and locks above are final.

A locked setting is shown read-only with its reason, never hidden:
- Lyra, Sera: the corner control is replaced by `Raka hörn` and `Stilen Lyra har alltid raka hörn.`
- Rhea: `Stora` is shown but can't be picked, with `Stilen Rhea tillåter inte stora radier.` under the control.

**The app's own CSS** is in two files beside the style's. Every page loads the first, `apps/web/src/styles.css`: the tokens, the base, and the classes of the pages outside the frame, such as the login page and the consent page. The second, `apps/web/src/signed-in.css`, comes with the frame, the company picker's page and Hantera NortFox ID, and none of them shows before it is there. It holds the classes of the whole app, those of the first file too, in the one order that Tailwind gives them. So a class looks the same whichever file a page got it from.

- **A new page of the frame** has its classes in the second file with no step of its own. Its folder gets a line in `styles.css` that keeps it out of the first file, which has a budget that is never raised (`scripts/guards/web-dist-cli.ts`).
- **A page outside the frame** has the first file alone. `styles.css` names the components that the first file leaves out, such as Select and the menu: a page outside that uses one takes its line away.

`scripts/guards/style-files.test.ts` builds the app and fails when a page outside the frame loads the second file or names a class that only that file has, or when the two files differ in a class or in the order.

## Colours and fonts

- **Base colours (7):** `neutral` Neutral, `stone` Sten, `zinc` Zink, `mauve` Malva, `olive` Oliv, `mist` Dimma, `taupe` Gråbrun. They tint the neutral scale. `gray` exists upstream but is not selectable.
- **Theme colours (24 in total):** the 7 base-colour greys plus 17 hues: Röd, Orange, Bärnsten, Gul, Lime, Grön, Smaragd, Blågrön, Cyan, Himmelsblå, Blå, Indigo, Violett, Lila, Fuchsia, Rosa, Ros. **Each base colour offers 18:** the 17 hues plus its own grey. Changing base colour while its grey is the theme colour moves the theme colour to the new base's grey: a saved grey shows as the grey of the base in force. So a choice of the base saves the base alone, and a theme colour or chart colour that another window saved meanwhile stays. The text colour on the primary is chosen automatically for contrast.
- **Chart colours:** five shades of the base colour's own grey, the default, or of one of the 17 hues: the list of shadcn's switcher at the pinned commit, which has no chart of five hues.
- **Fonts (26, self-hosted), ids in shadcn's switcher order:** `inter`, `noto-sans`, `nunito-sans`, `figtree`, `roboto`, `raleway`\*, `dm-sans`\*, `public-sans`, `outfit`, `jetbrains-mono`, `geist`, `geist-mono`, `lora`, `merriweather`, `playfair-display`, `noto-serif`, `roboto-slab`\*, `oxanium`, `manrope`, `space-grotesk`, `montserrat`, `ibm-plex-sans`, `source-sans-3`, `instrument-sans`, `eb-garamond`, `instrument-serif`\*. The heading font can also be `inherit` (shown as `Samma som brödtext`). \* = no tabular digits; amount columns fall back to Inter and the switcher says so.

## The switcher (per user)

Two entries to the same controls:
- **User menu, then `Utseende`:** a non-modal side panel on the right (420 px). The app stays visible and changes as you choose. Footer: `Följer företagets stil` or `Egna inställningar`, `Öppna som sida`, `Återställ`.
- **Inställningar, then `Mitt utseende`:** the same controls on a page at `/settings/appearance`, style tiles four across, and fewer where the browser's text is larger, so each style's name shows whole, with `Återställ` and whose values they are at the bottom. On that page the user menu's `Utseende` moves focus to the page's content and opens no panel.

The side panel stays open when the person switches company; focus goes to the company switcher, as after every switch. It closes when the person leaves the frame. Tab goes on from its last control to the page, and Shift+Tab from its first. Focus starts on `Stäng` and goes back to the user menu's button. While the panel is open, the user menu's `Utseende` moves focus to its `Stäng`. Esc closes a menu or a dialog over the panel first.

With a larger font in the browser, up to twice the normal size, the controls still never scroll sideways: `Stäng` goes under the panel's title, a chosen name goes under its heading, and the choices stand in fewer columns, where they do not fit. A heading and a choice's name break inside a word that is wider than its column, and on the page so does every other text, such as a reason or the status line. An amount never breaks, so Talformat's examples may go on into the page's margin.

Control order: Läge (Ljust, Mörkt, System), Stil (tiles with a small shape preview), Basfärg, Temafärg, Diagramfärger, Hörn, Tabeller (Täthet, Radfärg), Meny (Färg, Accent), Typsnitt (Brödtext, Rubriker), Talformat.

Every control is a radio group with `aria-checked` and one Tab stop, which is the chosen option, also after `Återställ` or a lock has moved the choice; colour swatches have `aria-label` with the colour name, and the selected name is written next to the heading. When a change saved in another window locks the setting that has focus, or takes the focused option away or bars it, focus stays in that setting: on the read-only value, or on its chosen option. When the values can't be read, the failure look stands in place of the controls, and once `Försök igen` has read them, focus goes to the chosen option of Läge.

Under 768 px the side panel opens as a full-screen sheet: the header with `Stäng` stays on top, the controls run in one column, style tiles two across, and `Återställ` sits at the bottom. When the window of an open panel goes under 768 px, the panel becomes that sheet if focus is in it. If focus is elsewhere the panel closes, so it never covers what the person is using.

**Saving.** Every change applies at once and is saved 400 ms after the last change. A save holds what the person changed, over the newest values that the window has read. Another window may have saved meanwhile, so the save goes only once the window's values are fresh: no read of the session or of the values runs, as after the window's return to the front, and nothing has marked them old, as a read of the session at the window's return does, also when it fails. A read of the values that began before the window came back is dropped then, and made again, also when the session cannot be read. Only the page's first read, with no values behind it, goes on when the session cannot be read. When the values are not fresh, the save reads them itself, also when the person has gone to Hantera ditt NortFox ID or to another company. So it takes back nothing else that another window saved before this one came to the front. If that read fails, or the browser is offline, the save goes over the values that the window has. When the window has read the session since that read began, or has tried to, as at its return to the front, the failure says nothing of the values now, and the save reads them once more first. A window sends one save at a time: a change waits for the save before it, asks for fresh values then, and goes with what that save changed when it failed. What the server holds already is not sent again, so another window's later choice of the same setting stays. When the answer to a save comes after the window has read the values again, the window keeps the values that it read, with the change over them, and reads them once more. The wait has no upper limit but the 30 seconds of each call. A tab that closes, reloads or leaves sends the choice that waits at once instead, over the values that it has, and the browser sends it on after the page has gone. Firefox does that from version 133, so in Firefox 128 to 132 such a choice may be lost. The panel header has one status line (`role="status"`), and the page has it under its title: `Sparar.`, then `Sparat.`. If the save fails or the person is offline, it says `Kunde inte spara. Ändringen gäller i den här webbläsaren tills den sparas.` in `--destructive-ink` with `cloud-off`, and the next change tries again. A refused value (400 `invalid-value`) shows on its control.

### Words in the switcher

- **Läge:** Ljust, Mörkt, System.
- **Hörn:** Stilens, Inga, Små, Mellan, Stora. A style that forces square corners replaces the control with `Raka hörn` and its reason.
- **Meny, Färg:** Standard, Inverterad, Glas, Inverterat glas (`default`, `inverted`, `default-translucent`, `inverted-translucent`). Two locks, each shown read-only with its reason under the control: an inverted menu in dark mode gives the standard menu, `I mörkt läge visas menyn i standardfärg.` (with Mörkt the two inverted choices show but can't be picked; with System, which may be light, they can, and the reason shows while one of them is chosen); the two glass menus always use the subtle accent, `En meny av glas har alltid diskret markering.` (the Accent control then shows Diskret, read-only).
- **Glas** paints the sidebar as one opaque colour, 70 % of its own over `--background`, the blend that the contrast check computes. Nothing shows through it.
- **Meny, Accent:** Diskret, Tydlig.
- **Temafärg:** the base colour's own grey, then the hues in [Colours and fonts](#colours-and-fonts).
- **Diagramfärger:** the base colour's own grey, then the hues by the same names. Each swatch has the five shades that a chart gets, after the [AA adjustments](#aa-adjustments).
- **Typsnitt:** Brödtext, Rubriker (`Samma som brödtext` or a font). When the body font has no tabular digits, a note under the control: `Raleway saknar tabellsiffror. Belopp i kolumner visas i Inter.`
- **Tabeller:** Täthet (Kompakt, Standard) and Radfärg (Av, Åtgärd, Alla) are saved from slice 2d on. No screen of 2d has a table, so nothing shows them before the first list.
- **Rubriker** is the font of every heading, `h1` to `h6`, a dialog's title among them.
- **Talformat:** below.

### Talformat

The last control, after Typsnitt, in the `Utseende` side panel and on `Mitt utseende`. A radio group of three with `aria-checked`, one Tab stop; the arrow keys move and choose.

| Value | Label | Shows |
|---|---|---|
| `browser` (default) | `Som webbläsarens språk` | the form it gives now, for example `-1 234,50` |
| `space-comma` | the example itself | `-1 234,50` |
| `comma-point` | the example itself | `-1,234.50` |

- Each example is drawn by the same amount component as every amount cell, and can be marked and copied like one. Marking it with the mouse chooses nothing.
- `browser` reads the browser's languages in order; the first that is Swedish or English decides. With neither, the Swedish form applies. It follows a change of the browser's language.
- A change applies to every amount on screen at once, with no reload. `Återställ` sets it back to `browser`.
- It has no lock and no company layer: it is always the person's own, and the style builder does not show it.
- Under the control: `Gäller belopp på skärmen. Filer och exporter behåller sina fasta format.`
- A value outside the catalogue gets 400 `invalid-value` at `/numberFormat`, shown on the control.
- The minus is always the hyphen-minus. Amount cells never wrap. Amount inputs read the same form (rules.md section 1).
- The established workflow has no such setting; Talformat is NortFox's own.

## The style builder (company admins)

`Inställningar > Företagets stil`. Left: the same controls plus two builder-only controls, `Egen` theme colour (hue and lightness) and `Text på temafärg` (Auto, Ljus, Mörk). Right: a live preview in tabs, scoped to the draft so the rest of the app keeps the user's own look:
- **Vyer:** a small shell with menu, a supplier invoice list with statuses and totals, a voucher entry card and a chart.
- **Komponenter:** buttons, fields (normal, error, locked), checkbox, switch, select, badges, the three failure kinds, a dialog.

Under the preview, **Kontrast** lists 16 pairs with sample, ratio and `Klarar` / `Klarar inte`.

Fixed footer: status text, `Visa värden` (the JSON that will be saved), `Återställ`, and the primary `Spara som företagets stil`. If any pair fails, saving is refused and the reason is written next to the button: `Kan inte sparas: 1 färgpar klarar inte kontrastkravet. Se listan Kontrast.`
