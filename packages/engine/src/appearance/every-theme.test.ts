// SPDX-License-Identifier: AGPL-3.0-only

// I8 (issue #13): every shipped colour combination passes the contrast
// pairs of theming.md after the adjustments. A plain loop over every base
// colour, the theme colours and chart colours it offers (its own grey and
// the hues: a grey of another base resolves to its own, resolve.test.ts),
// every menu colour and menu accent, in light and in dark mode; a failure
// names its combination.

import { describe, expect, it } from "vitest";
import { BASE_COLOURS, DEFAULT_APPEARANCE, HUES, MENU_ACCENTS, MENU_COLOURS } from "./catalogue.ts";
import { SIDEBAR_SECONDARY_ALPHA, pairRatio, sidebarSecondaryRatio } from "./contrast.ts";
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

// The sidebar's secondary text, such as the company's organisation number
// in the switcher (docs/design/app-shell.md): the sidebar's foreground at
// 68 % over the sidebar, as the CSS mix of packages/ui's theme.css paints
// it (slice 2d, part 4a). It is no pair of the API's contrast check, since
// it is the screen's mix of two tokens that the check holds already.
// app-shell.md says it holds 4.5:1 in every menu colour. It does in every
// shipped combination but one menu: the inverted menu of glass in light
// mode, a dark sidebar at 70 % over a light page, where it falls to 3.79:1;
// 80 % would hold there. Until part 5 the frame shows the default look
// only, whose menu is the default, so no page shows that menu yet. The
// owner settles it before part 5 makes the menu colour a choice (part 4a's
// PR, a question for the owner). The test names the gap exactly, so any
// other failing combination fails it, and so does the gap's end.
const GLASS_INVERTED_LIGHT = /\/inverted-translucent\/(subtle|bold)\/light: /;

describe("the sidebar's secondary text", () => {
  it("holds 4.5:1 at 68 % over the sidebar in every shipped colour combination and mode but the inverted menu of glass in light mode", { timeout: 60_000 }, () => {
    expect(SIDEBAR_SECONDARY_ALPHA).toBe(0.68);
    const failures: string[] = [];
    let checked = 0;
    for (const base of BASE_COLOURS) {
      const offered = [base, ...HUES];
      for (const accent of offered) {
        for (const menu of MENU_COLOURS) {
          for (const menuAccent of MENU_ACCENTS) {
            const resolved = resolveAppearance({ ...DEFAULT_APPEARANCE, base, accent, menu, menuAccent, mode: "system" });
            for (const mode of resolved.modes) {
              const ratio = sidebarSecondaryRatio(resolved[mode].tokens, resolved[mode].menu.endsWith("-translucent"));
              checked += 1;
              if (ratio < 4.5) {
                failures.push(`${base}/${accent}/${menu}/${menuAccent}/${mode}: ${ratio.toFixed(3)}`);
              }
            }
          }
        }
      }
    }
    expect(checked).toBe(7 * 18 * 4 * 2 * 2);
    expect(failures.filter((failure) => !GLASS_INVERTED_LIGHT.test(failure))).toEqual([]);
    // The gap: every base and theme colour, with either accent, at 3.79:1 at worst.
    expect(failures).toHaveLength(7 * 18 * 2);
    expect(Math.min(...failures.map((failure) => Number(failure.split(": ")[1])))).toBeGreaterThanOrEqual(3.79);
  });

  it("is below the sidebar's own text, so the check measures the mix and not the text", () => {
    const { tokens } = resolveAppearance({ ...DEFAULT_APPEARANCE, mode: "light" }).light;
    const own = pairRatio(tokens, { foreground: "sidebar-foreground", background: "sidebar" }, false);
    expect(sidebarSecondaryRatio(tokens, false)).toBeLessThan(own - 1);
  });
});
