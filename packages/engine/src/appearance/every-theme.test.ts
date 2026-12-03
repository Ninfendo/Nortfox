// SPDX-License-Identifier: AGPL-3.0-only

// I8 (issue #13): every shipped colour combination passes the contrast
// pairs of theming.md after the adjustments. A plain loop over every base
// colour, the theme colours and chart colours it offers (its own grey and
// the hues: a grey of another base resolves to its own, resolve.test.ts),
// every menu colour and menu accent, in light and in dark mode; a failure
// names its combination.

import { describe, expect, it } from "vitest";
import { BASE_COLOURS, DEFAULT_APPEARANCE, HUES, MENU_ACCENTS, MENU_COLOURS } from "./catalogue.ts";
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
