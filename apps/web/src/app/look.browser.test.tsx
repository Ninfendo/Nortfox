// SPDX-License-Identifier: AGPL-3.0-only

// The web app's adapter from the engine's resolved appearance to the look
// that packages/ui's applyLook puts on the page (plan 2.2). I5's half (issue
// #13; #140): the engine's default values, resolved and passed through
// app/look.ts, give the default look. Mode "system" follows the browser's
// colour scheme, and its change: the browser's own, which the test turns
// as the system's setting does, and a query that the test passes in. In
// every theme colour a switch shows that it is on, and in every style that
// it is off.

import { BASE_COLOURS, DEFAULT_APPEARANCE, HUES, resolveAppearance, STYLES, type AppearanceValues } from "@nortfox/engine";
import { sv, translator } from "@nortfox/i18n";
import { Switch } from "@nortfox/ui";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { setColourScheme } from "../../test/colour-scheme.ts";
import { fillContrast, motionEnded } from "../../test/contrast.ts";
import { DARK_SCHEME, lookOf, showAppearance, type SchemeQuery } from "./look.ts";

/** A colour scheme query that the test turns, as the browser's own turns with the system's setting. */
class FakeScheme implements SchemeQuery {
  readonly media = DARK_SCHEME;
  #listeners = new Set<() => void>();
  matches: boolean;
  constructor(matches: boolean) {
    this.matches = matches;
  }
  addEventListener(_type: "change", listener: () => void): void {
    this.#listeners.add(listener);
  }
  removeEventListener(_type: "change", listener: () => void): void {
    this.#listeners.delete(listener);
  }
  turn(matches: boolean): void {
    this.matches = matches;
    for (const listener of this.#listeners) {
      listener();
    }
  }
  get listening(): number {
    return this.#listeners.size;
  }
}

const root = document.documentElement;

/** Each token of a mode, as the page should hold it on :root. */
function tokensOf(values: AppearanceValues, mode: "light" | "dark"): [string, string][] {
  return Object.entries(resolveAppearance(values)[mode].tokens).map(([name, value]) => [`--${name}`, value]);
}

function expectTokens(values: AppearanceValues, mode: "light" | "dark"): void {
  for (const [name, value] of tokensOf(values, mode)) {
    expect(root.style.getPropertyValue(name), name).toBe(value);
  }
}

let stops: (() => void)[] = [];

afterEach(async () => {
  for (const stop of stops) {
    stop();
  }
  stops = [];
  await setColourScheme("light");
});

/** Shows an appearance, and stops following its scheme after the test. */
async function show(values: AppearanceValues, scheme: SchemeQuery): Promise<void> {
  const shown = showAppearance(values, scheme);
  stops.push(shown.stop);
  await shown.ready;
}

describe("lookOf", () => {
  it("gives the style, the mode's tokens with -- before each name, and the fonts", () => {
    const resolved = resolveAppearance(DEFAULT_APPEARANCE);
    const look = lookOf(resolved, false);
    expect(look.style).toBe("nova");
    expect(look.mode).toBe("light");
    expect(look.fonts).toEqual({ body: "inter", heading: "inter", numbers: "inter" });
    expect(look.tokens.map((token) => [token.name, token.value])).toEqual(tokensOf(DEFAULT_APPEARANCE, "light"));
    expect(look.tokens.length).toBeGreaterThan(20);
  });

  it("takes a fixed mode as it is, and system from the scheme", () => {
    expect(lookOf(resolveAppearance({ ...DEFAULT_APPEARANCE, mode: "dark" }), false).mode).toBe("dark");
    expect(lookOf(resolveAppearance({ ...DEFAULT_APPEARANCE, mode: "light" }), true).mode).toBe("light");
    expect(lookOf(resolveAppearance({ ...DEFAULT_APPEARANCE, mode: "system" }), true).mode).toBe("dark");
    expect(lookOf(resolveAppearance({ ...DEFAULT_APPEARANCE, mode: "system" }), false).mode).toBe("light");
  });
});

describe("showAppearance", () => {
  it("gives the default look for the default values: Nova, light, the light tokens and Inter (I5, #140)", async () => {
    await show({ ...DEFAULT_APPEARANCE, style: "lyra", mode: "dark", body: "geist" }, new FakeScheme(false));
    await show(DEFAULT_APPEARANCE, new FakeScheme(true));
    expect(root.classList.contains("style-nova")).toBe(true);
    expect(root.classList.contains("style-lyra")).toBe(false);
    expect(root.classList.contains("dark")).toBe(false);
    expectTokens(DEFAULT_APPEARANCE, "light");
    const fonts = [...document.querySelectorAll("link[data-nortfox-font]")].map((link) => link.getAttribute("data-nortfox-font"));
    expect(fonts).toEqual(["inter"]);
    expect(root.style.getPropertyValue("--font-sans")).toContain("Inter");
  });

  it("follows the browser's colour scheme with mode system, and its change, until it stops", async () => {
    const values: AppearanceValues = { ...DEFAULT_APPEARANCE, mode: "system" };
    const scheme = new FakeScheme(true);
    const shown = showAppearance(values, scheme);
    await shown.ready;
    expect(root.classList.contains("dark")).toBe(true);
    expectTokens(values, "dark");
    scheme.turn(false);
    await expect.poll(() => root.classList.contains("dark")).toBe(false);
    expectTokens(values, "light");
    scheme.turn(true);
    await expect.poll(() => root.classList.contains("dark")).toBe(true);
    shown.stop();
    expect(scheme.listening).toBe(0);
    scheme.turn(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(root.classList.contains("dark")).toBe(true);
  });

  it("follows the browser's own prefers-color-scheme with mode system, and its change", async () => {
    const values: AppearanceValues = { ...DEFAULT_APPEARANCE, mode: "system" };
    await setColourScheme("dark");
    const shown = showAppearance(values);
    stops.push(shown.stop);
    await shown.ready;
    expect(root.classList.contains("dark")).toBe(true);
    expectTokens(values, "dark");
    await setColourScheme("light");
    await expect.poll(() => root.classList.contains("dark")).toBe(false);
    expectTokens(values, "light");
    await setColourScheme("dark");
    await expect.poll(() => root.classList.contains("dark")).toBe(true);
  });

  it("does not follow the scheme with a fixed mode", async () => {
    const scheme = new FakeScheme(true);
    await show({ ...DEFAULT_APPEARANCE, mode: "light" }, scheme);
    expect(scheme.listening).toBe(0);
    expect(root.classList.contains("dark")).toBe(false);
  });

  it("reads the browser's own colour scheme when no query is given", async () => {
    const shown = showAppearance(DEFAULT_APPEARANCE);
    stops.push(shown.stop);
    await shown.ready;
    expect(root.classList.contains("style-nova")).toBe(true);
  });
});

describe("a switch that is on", () => {
  it.each(["light", "dark"] as const)("has a knob that holds 3:1 on its track in every theme colour, in %s, so its side can be seen (WCAG 2.2, 1.4.11)", async (mode) => {
    const { t } = translator("sv", sv);
    await render(<Switch defaultChecked aria-label={t("shortcuts.single-key")} />);
    const toggle = page.getByRole("switch", { name: t("shortcuts.single-key") });
    const knob = toggle.element().querySelector("[data-slot=switch-thumb]") ?? document.body;
    const weak: string[] = [];
    for (const accent of [DEFAULT_APPEARANCE.accent, ...HUES]) {
      await show({ ...DEFAULT_APPEARANCE, mode, accent }, new FakeScheme(false));
      await motionEnded();
      const contrast = fillContrast(knob);
      if (contrast < 3) {
        weak.push(`${accent} ${contrast.toFixed(2)}`);
      }
    }
    expect(weak).toEqual([]);
  });
});

describe("a switch that is off", () => {
  it.each(STYLES)("has a knob that holds 3:1 on its track, and in light a track that holds it on the dialog too, in every base colour and both modes in the style %s (WCAG 2.2, 1.4.11)", async (style) => {
    const { t } = translator("sv", sv);
    // A dialog paints the popover, as Kortkommandon's does, where the switch stands.
    await render(
      <div className="bg-popover p-4">
        <Switch aria-label={t("shortcuts.single-key")} />
      </div>,
    );
    const toggle = page.getByRole("switch", { name: t("shortcuts.single-key") });
    const knob = toggle.element().querySelector("[data-slot=switch-thumb]") ?? document.body;
    const weak: string[] = [];
    for (const base of BASE_COLOURS) {
      for (const mode of ["light", "dark"] as const) {
        await show({ ...DEFAULT_APPEARANCE, style, base, accent: base, chart: base, mode }, new FakeScheme(false));
        await motionEnded();
        // In dark the knob is light on a dark track, so it alone tells what the control is and where it stands.
        for (const [part, element] of [["knob", knob], ...(mode === "light" ? [["track", toggle.element()] as const] : [])] as const) {
          const contrast = fillContrast(element);
          if (contrast < 3) {
            weak.push(`${base} ${mode} ${part} ${contrast.toFixed(2)}`);
          }
        }
      }
    }
    expect(weak).toEqual([]);
  });
});
