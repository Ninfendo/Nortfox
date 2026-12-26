// SPDX-License-Identifier: AGPL-3.0-only

// The colours that theme.css adds to shadcn's tokens for NortFox's screens
// (plan 2.10). The sidebar's secondary text, such as the company's
// organisation number in the switcher, is the sidebar's foreground at 80 %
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

  it("gives the destructive tint, its ink and its solid fill, and the link, Tailwind colours of their own (plan 2.10), with one link colour", () => {
    expect(theme).toContain("  --color-destructive-tint: var(--destructive-tint);\n");
    expect(theme).toContain("  --color-destructive-ink: var(--destructive-ink);\n");
    expect(theme).toContain("  --color-destructive-solid: var(--destructive-solid);\n");
    expect(theme).toContain("  --color-link: var(--link);\n");
    expect(theme.split("--color-link:")).toHaveLength(2);
  });

  it("puts a ring of 2 px in --ring, 2 px from the edge, on whatever has the keyboard's focus (plan 2.15, rules.md section 9)", () => {
    const base = theme.indexOf("@layer base {");
    const ring = theme.search(/ {2}:focus-visible \{\n {4}outline: 2px solid var\(--ring\);\n {4}outline-offset: 2px;\n {2}\}\n\}/u);
    expect(base).toBeGreaterThan(0);
    expect(ring).toBeGreaterThan(base);
  });
});
