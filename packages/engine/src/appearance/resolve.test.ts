// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from "vitest";
import { DEFAULT_APPEARANCE, MENU_COLOURS, NUMBER_FORMATS, type AppearanceValues } from "./catalogue.ts";
import { parseOklch, srgbOf } from "./colour.ts";
import { checkPairs } from "./contrast.ts";
import { NORTFOX_TOKENS, contrastFailures, resolveAppearance, type ThemeData } from "./resolve.ts";
import { SHADCN_THEMES } from "./values.ts";

const resolve = (change: Partial<AppearanceValues>, themes?: ThemeData) => resolveAppearance({ ...DEFAULT_APPEARANCE, ...change }, themes);
const themes = SHADCN_THEMES as unknown as Record<string, { light: Record<string, string>; dark: Record<string, string> }>;

/** A mode's values without one token. */
const without = (tokens: Readonly<Record<string, string>> | undefined, gone: string): Record<string, string> =>
  Object.fromEntries(Object.entries(tokens ?? {}).filter(([token]) => token !== gone));

describe("resolveAppearance: the tokens", () => {
  it("gives the default look's tokens: neutral's, with NortFox's status pairs and the derived ones", () => {
    const resolved = resolve({});
    expect(resolved.modes).toEqual(["light"]);
    expect(resolved.locks).toEqual([]);
    const { tokens } = resolved.light;
    expect(tokens["background"]).toBe(themes["neutral"]?.light["background"]);
    expect(tokens["foreground"]).toBe(themes["neutral"]?.light["foreground"]);
    expect(tokens["radius"]).toBe("0.625rem");
    for (const token of ["ok-tint", "ok-ink", "warning-tint", "warning-ink"]) {
      expect(tokens[token]).toBe(NORTFOX_TOKENS.light[token]);
    }
    for (const token of ["destructive-tint", "destructive-ink", "destructive-solid", "link", "nav-active-bg", "nav-active-fg"]) {
      expect(() => parseOklch(tokens[token] ?? "")).not.toThrow();
    }
    expect(tokens["nav-active-bg"]).toBe(tokens["sidebar-accent"]);
    expect(tokens["nav-active-fg"]).toBe(tokens["sidebar-accent-foreground"]);
    expect(tokens["link"]).toBe(tokens["primary"]);
  });

  it("takes NortFox's status pairs from theming.md, and the browser's own fill of a field that it has filled in", () => {
    expect(NORTFOX_TOKENS).toEqual({
      light: {
        "ok-tint": "oklch(0.962 0.044 156.743)",
        "ok-ink": "oklch(0.448 0.119 151.328)",
        "warning-tint": "oklch(0.987 0.022 95.277)",
        "warning-ink": "oklch(0.473 0.137 46.201)",
        autofill: "oklch(0.954 0.02 260)",
      },
      dark: {
        "ok-tint": "oklch(0.266 0.065 152.934)",
        "ok-ink": "oklch(0.871 0.15 154.449)",
        "warning-tint": "oklch(0.279 0.077 45.635)",
        "warning-ink": "oklch(0.879 0.169 91.605)",
        autofill: "oklch(0.467 0.063 262 / 40%)",
      },
    });
    // As Chromium's own style sheet writes them: rgb(232 240 254), and rgb(70 90 126 / 40%).
    const channels = (mode: "light" | "dark") => srgbOf(parseOklch(NORTFOX_TOKENS[mode]["autofill"] ?? "")).map((channel) => Math.round(channel * 255));
    expect([channels("light"), channels("dark")]).toEqual([
      [232, 240, 254],
      [70, 90, 126],
    ]);
  });

  it("puts the theme colour's values over the base colour's, and the chart colour's chart values over both, as shadcn's switcher does", () => {
    const { tokens } = resolve({ base: "stone", accent: "blue", chart: "amber" }).light;
    expect(tokens["background"]).toBe(themes["stone"]?.light["background"]);
    expect(parseOklch(tokens["primary"] ?? "").h).toBe(parseOklch(themes["blue"]?.light["primary"] ?? "").h);
    expect(tokens["secondary"]).toBe(themes["blue"]?.light["secondary"]);
    for (const index of [1, 2, 3, 4, 5]) {
      expect(parseOklch(tokens[`chart-${String(index)}`] ?? "").h).toBe(parseOklch(themes["amber"]?.light[`chart-${String(index)}`] ?? "").h);
    }
  });

  it("gives a grey theme colour or chart colour of another base the base's own grey", () => {
    const own = resolve({ base: "olive", accent: "olive", chart: "olive" });
    const other = resolve({ base: "olive", accent: "stone", chart: "zinc" });
    expect(other.accent).toBe("olive");
    expect(other.chart).toBe("olive");
    expect(other.light.tokens).toEqual(own.light.tokens);
    expect(other.values.accent).toBe("stone");
  });

  it("gives dark mode its own tokens, and both for system", () => {
    expect(resolve({ mode: "dark" }).modes).toEqual(["dark"]);
    expect(resolve({ mode: "system" }).modes).toEqual(["light", "dark"]);
    expect(resolve({ mode: "dark" }).dark.tokens["background"]).toBe(themes["neutral"]?.dark["background"]);
  });

  it("moves each adjusted pair until it holds, and leaves every pair holding in the default look", () => {
    const resolved = resolve({ mode: "system" });
    expect(resolved.light.tokens["muted-foreground"]).not.toBe(themes["neutral"]?.light["muted-foreground"]);
    expect(contrastFailures(resolved)).toEqual([]);
  });
});

describe("resolveAppearance: the locks, which never change the saved value", () => {
  it.each(["lyra", "sera"] as const)("gives %s no radius, and the saved radius back with another style", (style) => {
    const locked = resolve({ style, radius: "large" });
    expect(locked.light.tokens["radius"]).toBe("0");
    expect(locked.radius).toBe("none");
    expect(locked.locks).toEqual([`${style}-square-corners`]);
    expect(locked.values.radius).toBe("large");
    expect(resolve({ style: "nova", radius: "large" }).light.tokens["radius"]).toBe("0.875rem");
  });

  it("gives Rhea's large radius the default, and lets every other radius be", () => {
    const locked = resolve({ style: "rhea", radius: "large" });
    expect(locked.radius).toBe("default");
    expect(locked.light.tokens["radius"]).toBe("0.625rem");
    expect(locked.locks).toEqual(["rhea-large-radius"]);
    expect(resolve({ style: "rhea", radius: "small" }).light.tokens["radius"]).toBe("0.45rem");
    expect(resolve({ style: "rhea", radius: "small" }).locks).toEqual([]);
    expect(resolve({ style: "rhea", radius: "none" }).light.tokens["radius"]).toBe("0");
  });

  it("gives an inverted menu the dark sidebar in light mode, and the default menu in dark mode", () => {
    const light = resolve({ menu: "inverted" });
    const darkTokens = resolve({ mode: "dark" }).dark.tokens;
    expect(light.light.menu).toBe("inverted");
    expect(light.light.tokens["sidebar"]).toBe(darkTokens["sidebar"]);
    expect(light.light.tokens["sidebar-foreground"]).toBe(darkTokens["sidebar-foreground"]);
    expect(light.light.tokens["background"]).toBe(themes["neutral"]?.light["background"]);
    expect(light.locks).toEqual([]);
    const dark = resolve({ mode: "dark", menu: "inverted-translucent" });
    expect(dark.dark.menu).toBe("default-translucent");
    expect(dark.locks).toEqual(["dark-inverted-menu", "translucent-menu-accent"]);
    expect(dark.dark.tokens["sidebar"]).toBe(darkTokens["sidebar"]);
    const system = resolve({ mode: "system", menu: "inverted" });
    expect([system.light.menu, system.dark.menu]).toEqual(["inverted", "default"]);
    expect(system.locks).toEqual(["dark-inverted-menu"]);
    expect(resolve({ mode: "dark", menu: "default" }).dark.menu).toBe("default");
  });

  it("gives a menu of glass the subtle accent, and a solid menu the accent it has", () => {
    const glass = resolve({ menu: "default-translucent", menuAccent: "bold" });
    expect(glass.light.menuAccent).toBe("subtle");
    expect(glass.locks).toEqual(["translucent-menu-accent"]);
    expect(glass.light.tokens["nav-active-bg"]).toBe(glass.light.tokens["sidebar-accent"]);
    const bold = resolve({ menuAccent: "bold", accent: "blue" });
    expect(bold.light.menuAccent).toBe("bold");
    expect(bold.light.tokens["nav-active-bg"]).toBe(bold.light.tokens["sidebar-primary"]);
    expect(bold.light.tokens["nav-active-fg"]).toBe(bold.light.tokens["sidebar-primary-foreground"]);
  });

  it("checks a menu of glass over its blend with the background", () => {
    const glass = resolve({ menu: "inverted-translucent" });
    const failures = checkPairs(glass.light.tokens, true).filter((check) => check.ratio < check.minimum);
    expect(failures).toEqual(contrastFailures(glass).map((failure) => ({ foreground: failure.foreground, background: failure.background, minimum: failure.minimum, ratio: failure.ratio })));
  });

  it("gives a body font with no tabular digits Inter for numbers, and every other font its own", () => {
    expect(resolve({ body: "raleway" }).fonts).toEqual({ body: "raleway", heading: "raleway", numbers: "inter" });
    expect(resolve({ body: "raleway" }).locks).toEqual(["numbers-in-inter"]);
    expect(resolve({ body: "lora", heading: "playfair-display" }).fonts).toEqual({ body: "lora", heading: "playfair-display", numbers: "lora" });
    expect(resolve({ body: "playfair-display" }).fonts.numbers).toBe("playfair-display");
  });
});

describe("the focus ring", () => {
  it("is one colour in the whole app: sidebar-ring, which shadcn's files name, has ring's value in every menu and mode (#207)", () => {
    for (const menu of MENU_COLOURS) {
      const { light, dark } = resolve({ mode: "system", menu });
      expect([light.tokens["sidebar-ring"], dark.tokens["sidebar-ring"]]).toEqual([light.tokens["ring"], dark.tokens["ring"]]);
    }
    expect(themes["neutral"]?.dark["sidebar-ring"]).toBe("oklch(0.556 0 0)");
  });

  const ringIn = (style: AppearanceValues["style"], mode: "light" | "dark") => parseOklch(resolve({ style, mode: "system" })[mode].tokens["ring"] ?? "").l;

  it("shows on a control inside a field too, whose fill is the style's own part of --input: Sera has none, Maia has one in light, and Luma a stronger one in both modes (#207)", () => {
    expect(ringIn("luma", "dark")).toBeGreaterThan(ringIn("sera", "dark"));
    expect(ringIn("nova", "light")).toBe(ringIn("sera", "light"));
    expect(ringIn("maia", "light")).toBeLessThan(ringIn("nova", "light"));
    expect(ringIn("luma", "light")).toBeLessThan(ringIn("maia", "light"));
  });

  it("shows on a field that the browser has filled in too, which has one fill in every style: in dark a lighter one than Sera's or Nova's own (#207)", () => {
    expect(ringIn("sera", "dark")).toBeGreaterThan(parseOklch(themes["neutral"]?.dark["ring"] ?? "").l);
    expect(ringIn("nova", "dark")).toBe(ringIn("sera", "dark"));
  });
});

describe("Talformat", () => {
  it("passes through untouched, and changes no token and no pair", () => {
    const [first, ...rest] = NUMBER_FORMATS.map((numberFormat) => resolve({ numberFormat, mode: "system" }));
    for (const other of rest) {
      expect(other.light.tokens).toEqual(first?.light.tokens);
      expect(other.dark.tokens).toEqual(first?.dark.tokens);
      expect(contrastFailures(other)).toEqual(contrastFailures(first ?? other));
    }
    expect(rest.map((other) => other.values.numberFormat)).toEqual(["space-comma", "comma-point"]);
  });
});

describe("the one-key shortcuts switch", () => {
  it("passes through untouched, and changes no token and no pair (plan 2.10)", () => {
    const on = resolve({ singleKeyShortcuts: true, mode: "system" });
    const off = resolve({ singleKeyShortcuts: false, mode: "system" });
    expect(off.values.singleKeyShortcuts).toBe(false);
    expect(on.values.singleKeyShortcuts).toBe(true);
    expect(off.light.tokens).toEqual(on.light.tokens);
    expect(off.dark.tokens).toEqual(on.dark.tokens);
    expect(off.locks).toEqual(on.locks);
    expect(contrastFailures(off)).toEqual(contrastFailures(on));
  });
});

describe("contrastFailures", () => {
  /** shadcn's values, with neutral's foreground in light mode made as light as its background. */
  const failing: ThemeData = {
    ...(SHADCN_THEMES as unknown as ThemeData),
    neutral: { ...themes["neutral"], light: { ...themes["neutral"]?.light, foreground: "oklch(0.98 0 0)" } } as unknown as ThemeData[string],
  };

  it("names each failing pair with its mode, its ratio and its minimum, in the modes in use", () => {
    expect(contrastFailures(resolve({}, failing))).toEqual([
      { mode: "light", foreground: "foreground", background: "background", minimum: 4.5, ratio: expect.closeTo(1.04, 1) as number },
    ]);
    expect(contrastFailures(resolve({ mode: "system" }, failing)).map((failure) => failure.mode)).toEqual(["light"]);
    expect(contrastFailures(resolve({ mode: "dark" }, failing))).toEqual([]);
  });

  /** shadcn's values, with neutral's foreground in dark mode made as dark as its background: a pair that fails only in dark mode. */
  const failingDark: ThemeData = {
    ...(SHADCN_THEMES as unknown as ThemeData),
    neutral: { ...themes["neutral"], dark: { ...themes["neutral"]?.dark, foreground: "oklch(0.18 0 0)" } } as unknown as ThemeData[string],
  };

  it("checks the dark mode's pairs too for system, so a pair that fails only in dark mode refuses it", () => {
    expect(contrastFailures(resolve({ mode: "system" }, failingDark))).toEqual([
      { mode: "dark", foreground: "foreground", background: "background", minimum: 4.5, ratio: expect.closeTo(1.05, 1) as number },
    ]);
    expect(contrastFailures(resolve({ mode: "dark" }, failingDark)).map((failure) => failure.mode)).toEqual(["dark"]);
    expect(contrastFailures(resolve({ mode: "light" }, failingDark))).toEqual([]);
  });

  it("checks the ring of a control inside a field over the fill that the style gives the field (#207)", () => {
    // A black page, a white card and a popover between them: no grey is 3:1 on all of them, so the ring stays as it is.
    const surfaces = { background: "oklch(0 0 0)", card: "oklch(1 0 0)", popover: "oklch(0.55 0 0)", ring: "oklch(0.55 0 0)", input: "oklch(0.55 0 0)" };
    const spread: ThemeData = { ...(SHADCN_THEMES as unknown as ThemeData), neutral: { light: themes["neutral"]?.light ?? {}, dark: { ...themes["neutral"]?.dark, ...surfaces } } };
    const ringOnField = (style: AppearanceValues["style"]) => contrastFailures(resolve({ style, mode: "dark" }, spread)).find((failure) => failure.foreground === "ring" && failure.background === "field-on-background")?.ratio;
    // Sera fills no field, and the ring holds on the black page. Luma's fill, half of --input, is too near the ring.
    expect(ringOnField("sera")).toBeUndefined();
    expect(ringOnField("luma")).toBeLessThan(3);
  });

  it("refuses a theme data without a colour the values name", () => {
    const withoutBlue: ThemeData = Object.fromEntries(Object.entries(SHADCN_THEMES as unknown as ThemeData).filter(([id]) => id !== "blue"));
    expect(() => resolve({ accent: "blue" }, withoutBlue)).toThrow("The theme data has no blue.");
  });

  it("refuses a chart colour without its five values", () => {
    const light = without(themes["amber"]?.light, "chart-3");
    const lacking: ThemeData = { ...(SHADCN_THEMES as unknown as ThemeData), amber: { light, dark: themes["amber"]?.dark ?? {} } };
    expect(() => resolve({ chart: "amber" }, lacking)).toThrow("The theme data gives no chart-3.");
  });

  it.each(["background", "destructive", "primary", "radius", "sidebar-accent"])("refuses a base colour without %s", (token) => {
    const light = without(themes["neutral"]?.light, token);
    const dark = without(themes["neutral"]?.dark, token);
    const lacking: ThemeData = { ...(SHADCN_THEMES as unknown as ThemeData), neutral: { light, dark } };
    expect(() => resolve({}, lacking)).toThrow(`The theme data gives no ${token}.`);
  });
});
