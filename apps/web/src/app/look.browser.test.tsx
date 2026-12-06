// SPDX-License-Identifier: AGPL-3.0-only

// The web app's adapter from the engine's resolved appearance to the look
// that packages/ui's applyLook puts on the page (plan 2.2). I5's half (issue
// #13; #140): the engine's default values, resolved and passed through
// app/look.ts, give the default look. Mode "system" follows the browser's
// colour scheme, and its change: the browser's own, which the test turns
// as the system's setting does, and a query that the test passes in.

import { DEFAULT_APPEARANCE, resolveAppearance, type AppearanceValues } from "@nortfox/engine";
import { afterEach, describe, expect, it } from "vitest";
import { setColourScheme } from "../../test/colour-scheme.ts";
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
