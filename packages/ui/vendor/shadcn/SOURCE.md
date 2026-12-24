# shadcn/ui's styles, vendored

These files come from shadcn/ui, <https://github.com/shadcn-ui/ui>, at commit `c0d63c339d6cd2fc26135590a54cf1f362269451` (2026-10-31), the commit that `docs/design/theming.md` pins. They are under the MIT licence, in `LICENSE` here, which is the project's `LICENSE.md`. Each is unchanged, byte for byte: the eight style files, which `packages/ui/src/theme/styles/` compiles with Tailwind, one per style, and shadcn's own variants and utilities, which `packages/ui/src/theme/theme.css` imports. They carry no SPDX line of NortFox's. `packages/ui/src/vendor.test.ts` checks each file's size and SHA-256 against this table, and the licence guard (`scripts/guards/licences.ts`) refuses a changed one.

| File | Source path | Bytes | SHA-256 |
| --- | --- | --- | --- |
| `style-vega.css` | `apps/v4/registry/styles/style-vega.css` | 78221 | `10fa07bd61b429ae2c14c572ba9975f6e991d68a04f8fec7e354a062597e0d4e` |
| `style-nova.css` | `apps/v4/registry/styles/style-nova.css` | 78661 | `fd9803ec398290c306b377a46a769cad0c7ff024bf6a626993c113cacc20f16e` |
| `style-maia.css` | `apps/v4/registry/styles/style-maia.css` | 77271 | `8d518bcb26fad2904e7048e7be4c708814168c5e4ee29f1228945f91efd694a1` |
| `style-lyra.css` | `apps/v4/registry/styles/style-lyra.css` | 77365 | `be24110aafbd07d794ced58f15512c640ab3dfa5733beb850e83f968457a9b52` |
| `style-mira.css` | `apps/v4/registry/styles/style-mira.css` | 78454 | `cdde6d38ee43c94cb6785672455adeea7fe195cc57772dc52b41acb5a1789732` |
| `style-luma.css` | `apps/v4/registry/styles/style-luma.css` | 78615 | `35c0578be1623049da1f11729ae43a2a7884dcc17b948fc72dcdf4f1be3c0484` |
| `style-sera.css` | `apps/v4/registry/styles/style-sera.css` | 78983 | `c26380d5023bb63d25c03c94cae223e0a4f133f6bae0a63f77b8e4ac17483ba0` |
| `style-rhea.css` | `apps/v4/registry/styles/style-rhea.css` | 78788 | `bac4eff75a0e21d9dd90ce40634937f54730471d8f7fa50ca67b317892cf908f` |
| `tailwind.css` | `packages/shadcn/src/tailwind.css` | 16340 | `4c371f7a1ff5d219ae2f7ff28bd256b4346fd546fe46fbae22092e57db2f0fae` |
| `LICENSE` | `LICENSE.md` | 1063 | `1564074e13439397221ffd522e2e504d56561994a23d371aa5e3ad43e4f5423f` |

## What NortFox adapts

The components in `packages/ui/src/components/` are adapted from shadcn/ui's Base UI components at the same commit, under the same licence: `apps/v4/registry/bases/base/ui/` `button.tsx`, `spinner.tsx`, `input.tsx`, `label.tsx`, `field.tsx`, `popover.tsx`, `tooltip.tsx`, `dialog.tsx`, `sheet.tsx`, `dropdown-menu.tsx`, `combobox.tsx`, `radio-group.tsx`, `checkbox.tsx`, `switch.tsx`, `separator.tsx`, `skeleton.tsx`, `badge.tsx`, `avatar.tsx`, `alert.tsx`, `scroll-area.tsx` and `sidebar.tsx`, with `hooks/use-mobile.ts` and `lib/utils.ts`. Each file names its source in its second line and carries NortFox's licence line. They keep shadcn's `cn-*` hook classes, so the style files reach them. What changed: a text that a screen shows or reads aloud comes from the caller, never from the component; a busy or a disabled button keeps its place in the Tab order, and a disabled one shows its reason on hover and on focus (`reason-tip.tsx`, NortFox's own); a dialog higher than the window scrolls; the sidebar keeps its state in memory, with no cookie and no key of its own, and its sheet closes when the screen widens, so it never opens by itself when the screen narrows again; the wide sidebar shows by the media query alone, not through Tailwind's `md`, which follows the browser's font size; when the sheet closes, focus goes back to the toggle that opened it, which the sheet names, since Safari, and Firefox on macOS, give a clicked button no focus; a control has no `outline-none` or `outline-hidden` of its own outside the sidebar, so theme.css's global focus ring shows on it (plan 2.15); and the code meets NortFox's compiler flags.
