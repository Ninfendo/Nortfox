// SPDX-License-Identifier: AGPL-3.0-only

// I8 (issue #13): every shipped colour combination passes the contrast
// pairs of theming.md after the adjustments. A plain loop over every base
// colour, the theme colours and chart colours it offers (its own grey and
// the hues: a grey of another base resolves to its own, resolve.test.ts),
// every menu colour and menu accent, in light and in dark mode; a failure
// names its combination.

import { describe, expect, it } from "vitest";
import { BASE_COLOURS, DEFAULT_APPEARANCE, HUES, MENU_ACCENTS, MENU_COLOURS, STYLES } from "./catalogue.ts";
import { blendOver, contrastRatio, parseOklch, srgbOf } from "./colour.ts";
import { FIELD_FILL, SIDEBAR_SECONDARY_ALPHA, pairRatio, sidebarSecondaryRatio } from "./contrast.ts";
import { contrastFailures, resolveAppearance } from "./resolve.ts";

describe("every shipped colour combination", () => {
  it("holds every contrast pair after the adjustments, in light and in dark mode", { timeout: 60_000 }, () => {
    const failures: string[] = [];
    let combinations = 0;
    for (const base of BASE_COLOURS) {
      const offered = [base, ...HUES];
      for (const accent of offered) {
        for (const chart of offered) {
          for (const menu of MENU_COLOURS) {
            for (const menuAccent of MENU_ACCENTS) {
              const resolved = resolveAppearance({ ...DEFAULT_APPEARANCE, base, accent, chart, menu, menuAccent, mode: "system" });
              combinations += 1;
              for (const failure of contrastFailures(resolved)) {
                failures.push(
                  `${base}/${accent}/${chart}/${menu}/${menuAccent}/${failure.mode}: ${failure.foreground} on ${failure.background} is ${failure.ratio.toFixed(3)}, below ${String(failure.minimum)}`,
                );
              }
            }
          }
        }
      }
    }
    expect(combinations).toBe(7 * 18 * 18 * 4 * 2);
    expect(failures.slice(0, 20)).toEqual([]);
    expect(failures).toHaveLength(0);
  });
});

// Every link has one colour, --link (docs/design/theming.md), wherever it
// stands: on the page, on a popup or a side panel, which paint the popover,
// and on a card. In dark the last two are lighter than the page.

describe("a link", () => {
  it("holds 4.5:1 on the page, on a popup or a side panel, and on a card, in every shipped base and theme colour and mode", () => {
    const failures: string[] = [];
    let checked = 0;
    for (const base of BASE_COLOURS) {
      for (const accent of [base, ...HUES]) {
        const resolved = resolveAppearance({ ...DEFAULT_APPEARANCE, base, accent, mode: "system" });
        for (const mode of resolved.modes) {
          for (const surface of ["background", "popover", "card"]) {
            const ratio = pairRatio(resolved[mode].tokens, { foreground: "link", background: surface }, false);
            checked += 1;
            if (ratio < 4.5) {
              failures.push(`${base}/${accent}/${mode} on ${surface}: ${ratio.toFixed(3)}`);
            }
          }
        }
      }
    }
    expect(checked).toBe(7 * 18 * 2 * 3);
    expect(failures).toEqual([]);
  });
});

// The app has one ring colour, and a field's border one colour, on every
// surface that a control sits on (#207, #228; docs/design/README.md, rule
// 5). The sidebar is as its menu paints it: of glass, a blend with the page.
// In light the inverted glass is a mid grey, on which a ring that holds on
// the white page too is close to black. A control can also stand inside a
// field, as "Visa lösenord" does, and most styles fill a field with a part
// of --input, so the ring holds on that fill too, in each style: the fill is
// computed here as the browser paints it, and not taken from the tokens. A
// field that the browser has filled in, such as a saved password, has the
// browser's own fill in place of the style's: here Chromium's, as its own
// style sheet has it for each mode. A field with an error has its border in --destructive-ink. The adjustment
// holds that on the error's tint alone; this test holds it where a field
// stands.

describe("the focus ring and a field's border, also that of an error", () => {
  const FIELD_SURFACES = ["background", "card", "popover"];
  const SURFACES = {
    ring: [...FIELD_SURFACES, "muted", "accent", "sidebar", "destructive-tint", "ok-tint", "warning-tint"],
    input: FIELD_SURFACES,
    "destructive-ink": FIELD_SURFACES,
  };

  /** Chromium's fill of a field that it has filled in: rgb(232, 240, 254) in light, and rgba(70, 90, 126, 0.4) in dark. */
  const FILLED_IN = { light: { rgb: [232, 240, 254], alpha: 1 }, dark: { rgb: [70, 90, 126], alpha: 0.4 } } as const;

  it.each(STYLES)("hold 3:1 on every surface that a control sits on, in every shipped base colour, theme colour, menu and mode, in the style %s", { timeout: 60_000 }, (style) => {
    const failures: string[] = [];
    let checked = 0;
    for (const base of BASE_COLOURS) {
      for (const accent of [base, ...HUES]) {
        for (const menu of MENU_COLOURS) {
          const resolved = resolveAppearance({ ...DEFAULT_APPEARANCE, style, base, accent, menu, mode: "system" });
          for (const mode of resolved.modes) {
            const { tokens, menu: shown } = resolved[mode];
            const colourOf = (token: string) => parseOklch(tokens[token] ?? "");
            const hold = (token: string, surface: string, ratio: number) => {
              checked += 1;
              if (ratio < 3) {
                failures.push(`${base}/${accent}/${menu}/${mode}: ${token} on ${surface} is ${ratio.toFixed(3)}`);
              }
            };
            for (const [token, surfaces] of Object.entries(SURFACES)) {
              for (const surface of surfaces) {
                hold(token, surface, pairRatio(tokens, { foreground: token, background: surface }, shown.endsWith("-translucent")));
              }
            }
            for (const surface of FIELD_SURFACES) {
              const field = blendOver({ ...colourOf("input"), alpha: FIELD_FILL[style][mode] }, srgbOf(colourOf(surface)));
              hold("ring", `a field on ${surface}`, contrastRatio(srgbOf(colourOf("ring")), field));
              const { rgb, alpha } = FILLED_IN[mode];
              const [red, green, blue] = srgbOf(colourOf(surface)).map((behind, at) => ((rgb[at] ?? 0) / 255) * alpha + behind * (1 - alpha));
              hold("ring", `a filled-in field on ${surface}`, contrastRatio(srgbOf(colourOf("ring")), [red ?? 0, green ?? 0, blue ?? 0]));
            }
          }
        }
      }
    }
    expect(checked).toBe(7 * 18 * 4 * 2 * 21);
    expect(failures.slice(0, 20)).toEqual([]);
    expect(failures).toHaveLength(0);
  });
});

// The sidebar's secondary text, such as the company's organisation number
// in the switcher (docs/design/app-shell.md): the sidebar's foreground at
// 80 % over the sidebar, as the CSS mix of packages/ui's theme.css paints
// it (slice 2d, part 5). It is no pair of the API's contrast check, since
// it is the screen's mix of two tokens that the check holds already.
// app-shell.md says it holds 4.5:1 in every menu colour. The lowest is the
// inverted menu of glass in light mode, a dark sidebar at 70 % over a light
// page: 4.56:1, where the 68 % that part 4a had fell to 3.79:1.

describe("the sidebar's secondary text", () => {
  it("holds 4.5:1 at 80 % over the sidebar in every shipped colour combination, menu colour and mode", { timeout: 60_000 }, () => {
    expect(SIDEBAR_SECONDARY_ALPHA).toBe(0.8);
    const failures: string[] = [];
    let checked = 0;
    let lowest = Number.POSITIVE_INFINITY;
    for (const base of BASE_COLOURS) {
      const offered = [base, ...HUES];
      for (const accent of offered) {
        for (const menu of MENU_COLOURS) {
          for (const menuAccent of MENU_ACCENTS) {
            const resolved = resolveAppearance({ ...DEFAULT_APPEARANCE, base, accent, menu, menuAccent, mode: "system" });
            for (const mode of resolved.modes) {
              const ratio = sidebarSecondaryRatio(resolved[mode].tokens, resolved[mode].menu.endsWith("-translucent"));
              checked += 1;
              lowest = Math.min(lowest, ratio);
              if (ratio < 4.5) {
                failures.push(`${base}/${accent}/${menu}/${menuAccent}/${mode}: ${ratio.toFixed(3)}`);
              }
            }
          }
        }
      }
    }
    expect(checked).toBe(7 * 18 * 4 * 2 * 2);
    expect(failures).toEqual([]);
    // The inverted menu of glass in light mode, on the olive base.
    expect(lowest).toBeCloseTo(4.56, 2);
  });

  it("is below the sidebar's own text, so the check measures the mix and not the text", () => {
    const { tokens } = resolveAppearance({ ...DEFAULT_APPEARANCE, mode: "light" }).light;
    const own = pairRatio(tokens, { foreground: "sidebar-foreground", background: "sidebar" }, false);
    expect(sidebarSecondaryRatio(tokens, false)).toBeLessThan(own - 1);
  });
});
