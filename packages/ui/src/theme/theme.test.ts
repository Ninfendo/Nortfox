// SPDX-License-Identifier: AGPL-3.0-only

// The colours that theme.css adds to shadcn's tokens for NortFox's screens
// (plan 2.10). The sidebar's secondary text, such as the company's
// organisation number in the switcher, is the sidebar's foreground at 68 %
// over the sidebar (docs/design/app-shell.md): a CSS mix with transparent,
// which the page paints over the sidebar as it is, a menu of glass too. The
// engine checks that share's contrast in every shipped combination
// (packages/engine/src/appearance/every-theme.test.ts), so the two must be
// one share.

import { SIDEBAR_SECONDARY_ALPHA } from "@nortfox/engine";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const theme = readFileSync(new URL("theme.css", import.meta.url), "utf8");

describe("theme.css", () => {
  it("paints the sidebar's secondary text as the foreground at the engine's share over the sidebar", () => {
    const share = String(Math.round(SIDEBAR_SECONDARY_ALPHA * 100));
    expect(theme).toContain(`  --color-sidebar-secondary: color-mix(in srgb, var(--sidebar-foreground) ${share}%, transparent);\n`);
  });

  it("gives the current menu entry the active colours of the menu accent", () => {
    expect(theme).toContain("  --color-nav-active-bg: var(--nav-active-bg);\n");
    expect(theme).toContain("  --color-nav-active-fg: var(--nav-active-fg);\n");
  });
});
