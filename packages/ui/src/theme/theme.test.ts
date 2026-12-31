// SPDX-License-Identifier: AGPL-3.0-only

// The colours that theme.css adds to shadcn's tokens for NortFox's screens
// (plan 2.10). The sidebar's secondary text, such as the company's
// organisation number in the switcher, is the sidebar's foreground at 80 %
// over the sidebar (docs/design/app-shell.md): a CSS mix with transparent,
// which the page paints over the sidebar as it is, a menu of glass too. The
// engine checks that share's contrast in every shipped combination
// (packages/engine/src/appearance/every-theme.test.ts), so the two must be
// one share. So must the part of --input that each style fills a field with,
// on which the engine holds the focus ring of a control inside a field.

import { FIELD_FILL, SIDEBAR_SECONDARY_ALPHA, STYLES } from "@nortfox/engine";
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

  it("puts a ring of 2 px in --ring, 2 px from the edge, on whatever has the keyboard's focus, with room for it where a box scrolls (plan 2.15, rules.md section 9)", () => {
    const base = theme.indexOf("@layer base {");
    const ring = theme.search(/ {2}:focus-visible \{\n {4}outline: 2px solid var\(--ring\);\n {4}outline-offset: 2px;\n {4}scroll-margin-block: 8px;\n {2}\}\n\}/u);
    expect(base).toBeGreaterThan(0);
    expect(ring).toBeGreaterThan(base);
  });
});

describe("the eight styles", () => {
  /** The utilities that a style's file gives the class `name` by itself. */
  const utilitiesOf = (style: string, name: string): string[] => {
    const css = readFileSync(new URL(`../../vendor/shadcn/style-${style}.css`, import.meta.url), "utf8");
    return new RegExp(`\\.${name} \\{\\s+@apply ([^;]+);`, "u").exec(css)?.[1]?.split(/\s+/u) ?? [];
  };
  /** The part of --input in the fill that the utilities with this variant give; undefined when they give no fill. */
  const fillOf = (utilities: readonly string[], variant: "" | "dark:"): number | undefined => {
    const fill = utilities.find((one) => one.startsWith(`${variant}bg-input/`));
    return fill === undefined ? undefined : Number(fill.slice(`${variant}bg-input/`.length)) / 100;
  };

  it.each(STYLES)("%s fills a field with the part of --input that the engine holds the focus ring on (#207)", (style) => {
    for (const name of ["cn-input", "cn-input-group"]) {
      const utilities = utilitiesOf(style, name);
      expect(utilities, name).toContain("border");
      const light = fillOf(utilities, "") ?? 0;
      expect({ light, dark: fillOf(utilities, "dark:") ?? light }, name).toEqual(FIELD_FILL[style]);
    }
  });

  it.each(STYLES)("%s has no other fill by NortFox's own rules than the whole --input on a switch that is off, where the style thins it (WCAG 2.2, 1.4.11), and --destructive-solid on the destructive button (rules.md, section 7)", (style) => {
    const own = readFileSync(new URL(`styles/${style}.css`, import.meta.url), "utf8").replaceAll(/\/\*.*?\*\//gsu, "");
    const fills = [...own.matchAll(/([^{};]+)\{([^{}]*\b(?:bg-|background)[^{}]*)\}/gu)].map(([, selector = "", rules = ""]) => `${selector.trim()} { ${rules.trim().replaceAll(/\s+/gu, " ")} }`);
    const thins = utilitiesOf(style, "cn-switch").includes("data-unchecked:bg-input/90");
    expect(fills).toEqual([
      ...(thins ? [".cn-switch { @apply data-unchecked:bg-input; }"] : []),
      ".cn-button-variant-destructive { --destructive-hover: color-mix(in oklab, var(--destructive-solid) 88%, black); @apply bg-destructive-solid text-[white] hover:bg-(--destructive-hover) dark:bg-destructive-solid dark:hover:bg-(--destructive-hover); }",
    ]);
  });
});
