// SPDX-License-Identifier: AGPL-3.0-only

// The theme runtime puts a look on :root with no reload. Most token values
// here are made up; the default look's come from packages/engine, which
// resolves the default appearance values.

import { DEFAULT_APPEARANCE, resolveAppearance, type ModeName, type ResolvedAppearance } from "@nortfox/engine";
import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { allowLookLinks } from "../../test/added-elements.ts";
import { Button } from "../components/button.tsx";
import { FONTS, fontStack, type FontId } from "../fonts/fonts.ts";
import { applyLook, STYLE_FILES, type Look } from "./apply.ts";
import "./theme.css";

// These tests put looks on the page, so the setup lets theme/apply.ts's own links through.
allowLookLinks();

// The button's label comes from the catalogue, as a screen's does.
const { t } = translator("sv", sv);
const LABEL = t("permission.supplier-invoices.save");

const TOKENS = [
  { name: "--background", value: "oklch(0.99 0 0)" },
  { name: "--foreground", value: "oklch(0.2 0.01 250)" },
  { name: "--primary", value: "oklch(0.55 0.2 250)" },
  { name: "--primary-foreground", value: "oklch(0.98 0 0)" },
  { name: "--radius", value: "0.625rem" },
];

const INTER = { body: "inter", heading: "inter", numbers: "inter" } as const;

const look = (changes: Partial<Look> = {}): Look => ({ style: "nova", mode: "light", tokens: TOKENS, fonts: INTER, ...changes });

const root = document.documentElement;
const styleLinks = (): HTMLLinkElement[] => [...document.head.querySelectorAll<HTMLLinkElement>("link[data-nortfox-style]")];
/** The fonts' links, as [font, address], sorted. */
const fontLinks = (): [string | null, string | null][] =>
  [...document.head.querySelectorAll<HTMLLinkElement>("link[data-nortfox-font]")]
    .map((link): [string | null, string | null] => [link.getAttribute("data-nortfox-font"), link.getAttribute("href")])
    .sort();
/** The link in the page's head that holds a font's CSS. */
function fontLink(font: FontId): HTMLLinkElement {
  const link = document.head.querySelector<HTMLLinkElement>(`link[data-nortfox-font="${font}"]`);
  if (link === null) {
    throw new Error(`No link holds the CSS of ${font}.`);
  }
  return link;
}
const computed = (name: string): string => getComputedStyle(root).getPropertyValue(name).trim();
/** The style classes on :root. */
const styleClasses = (): string[] => [...root.classList].filter((name) => name.startsWith("style-"));
/** The style link that holds a style's file. */
const styleLink = (style: keyof typeof STYLE_FILES): HTMLLinkElement | undefined => styleLinks().find((link) => link.getAttribute("href") === STYLE_FILES[style]);
/** The height of the button that a test renders. */
const height = (): string => getComputedStyle(page.getByRole("button", { name: LABEL }).element()).height;

/** "settled" when the promise settles within the time, "pending" when it does not. */
async function settles(promise: Promise<unknown>, ms = 2000): Promise<"settled" | "pending"> {
  const pending = new Promise<"pending">((resolve) => {
    setTimeout(() => {
      resolve("pending");
    }, ms);
  });
  return Promise.race([promise.then(() => "settled" as const, () => "settled" as const), pending]);
}

afterEach(() => {
  for (const link of [...styleLinks(), ...document.head.querySelectorAll("link[data-nortfox-font]")]) {
    link.remove();
  }
  root.removeAttribute("style");
  root.className = "";
});

describe("applyLook", () => {
  it("sets each token on :root through CSSOM", async () => {
    await applyLook(look());
    for (const { name, value } of TOKENS) {
      expect(root.style.getPropertyValue(name)).toBe(value);
    }
    expect(computed("--primary")).toBe("oklch(0.55 0.2 250)");
    expect(root.getAttribute("style")).toContain("--primary: oklch(0.55 0.2 250)");
  });

  it("takes away a token that the next look does not set, and changes one that it does", async () => {
    await applyLook(look());
    await applyLook(look({ tokens: [{ name: "--primary", value: "oklch(0.6 0.15 30)" }] }));
    expect(root.style.getPropertyValue("--primary")).toBe("oklch(0.6 0.15 30)");
    expect(root.style.getPropertyValue("--background")).toBe("");
  });

  it("leaves the page in the browser's own light or dark until the first look, and then sets the look's own mode, whatever the browser's is (D55)", async () => {
    expect(getComputedStyle(root).colorScheme).toBe("light dark");
    await applyLook(look({ mode: "dark" }));
    expect(getComputedStyle(root).colorScheme).toBe("dark");
    await applyLook(look({ mode: "light" }));
    expect(getComputedStyle(root).colorScheme).toBe("light");
  });

  it("sets the style's class and the dark class, and takes the old ones away", async () => {
    root.classList.add("keep-me");
    await applyLook(look({ mode: "dark" }));
    expect([...root.classList].sort()).toEqual(["dark", "keep-me", "style-nova"]);
    await applyLook(look({ style: "vega", mode: "light" }));
    expect([...root.classList].sort()).toEqual(["keep-me", "style-vega"]);
  });

  it("loads one style file at a time, and the style's rules reach the components", async () => {
    await render(<Button>{LABEL}</Button>);

    // The button's size changes with a transition, so the test waits for its end.
    await applyLook(look({ style: "nova" }));
    expect(styleLinks().map((link) => link.getAttribute("href"))).toEqual([STYLE_FILES.nova]);
    await expect.poll(height).toBe("32px");

    await applyLook(look({ style: "vega" }));
    expect(styleLinks().map((link) => link.getAttribute("href"))).toEqual([STYLE_FILES.vega]);
    await expect.poll(height).toBe("36px");

    await applyLook(look({ style: "vega", mode: "dark" }));
    expect(styleLinks().map((link) => link.getAttribute("href"))).toEqual([STYLE_FILES.vega]);
  });

  it("waits for a style file that is still loading, rather than load it twice", async () => {
    const first = applyLook(look({ style: "maia" }));
    const second = applyLook(look({ style: "maia" }));
    expect(styleLinks()).toHaveLength(1);
    await Promise.all([first, second]);
    expect(styleLinks().map((link) => link.getAttribute("href"))).toEqual([STYLE_FILES.maia]);
  });

  it("keeps the old style's class and file while the new file loads, and changes both once it has loaded", async () => {
    await render(<Button>{LABEL}</Button>);
    await applyLook(look({ style: "nova" }));
    await expect.poll(height).toBe("32px");
    const switching = applyLook(look({ style: "vega", mode: "dark" }));
    expect(styleClasses()).toEqual(["style-nova"]);
    expect(root.classList.contains("dark")).toBe(true);
    expect(height()).toBe("32px");
    await switching;
    expect(styleClasses()).toEqual(["style-vega"]);
    expect(styleLinks().map((link) => link.getAttribute("href"))).toEqual([STYLE_FILES.vega]);
    await expect.poll(height).toBe("36px");
  });

  it("keeps the old style when the new file does not load", async () => {
    await render(<Button>{LABEL}</Button>);
    await applyLook(look({ style: "nova" }));
    await expect.poll(height).toBe("32px");
    const failing = applyLook(look({ style: "lyra" }));
    styleLink("lyra")?.dispatchEvent(new Event("error"));
    await expect(failing).rejects.toThrow(`The file did not load: ${STYLE_FILES.lyra}.`);
    expect(styleLinks().map((link) => link.getAttribute("href"))).toEqual([STYLE_FILES.nova]);
    expect(styleClasses()).toEqual(["style-nova"]);
    expect(height()).toBe("32px");
  });

  it("leaves no style file when the first look's file does not load", async () => {
    root.className = "";
    for (const link of styleLinks()) {
      link.remove();
    }
    const failing = applyLook(look({ style: "lyra" }));
    styleLink("lyra")?.dispatchEvent(new Event("error"));
    await expect(failing).rejects.toThrow(`The file did not load: ${STYLE_FILES.lyra}.`);
    expect(styleLinks()).toEqual([]);
    expect(styleClasses()).toEqual([]);
  });

  it("rejects a look whose file does not load after a later look took its place, and shows the later one", async () => {
    await applyLook(look({ style: "nova" }));
    const first = applyLook(look({ style: "lyra" }));
    const second = applyLook(look({ style: "vega" }));
    styleLink("lyra")?.dispatchEvent(new Event("error"));
    await expect(first).rejects.toThrow(`The file did not load: ${STYLE_FILES.lyra}.`);
    expect(styleClasses()).toEqual(["style-nova"]);
    await second;
    expect(styleLinks().map((link) => link.getAttribute("href"))).toEqual([STYLE_FILES.vega]);
    expect(styleClasses()).toEqual(["style-vega"]);
  });

  it("keeps one style file when the last look's file does not load while an earlier look's file still loads", async () => {
    await applyLook(look({ style: "nova" }));
    const first = applyLook(look({ style: "lyra" }));
    const second = applyLook(look({ style: "vega" }));
    styleLink("vega")?.dispatchEvent(new Event("error"));
    await expect(second).rejects.toThrow(`The file did not load: ${STYLE_FILES.vega}.`);
    styleLink("lyra")?.dispatchEvent(new Event("load"));
    expect(await settles(first)).toBe("settled");
    expect(styleLinks().map((link) => link.getAttribute("href"))).toEqual([STYLE_FILES.nova]);
    expect(styleClasses()).toEqual(["style-nova"]);
  });

  it("settles a look that a later look takes the place of, and shows the later one", async () => {
    await applyLook(look({ style: "nova" }));
    const first = applyLook(look({ style: "mira" }));
    const second = applyLook(look({ style: "nova" }));
    expect(await settles(second)).toBe("settled");
    expect(await settles(first)).toBe("settled");
    await expect(first).resolves.toBeUndefined();
    expect(styleLinks().map((link) => link.getAttribute("href"))).toEqual([STYLE_FILES.nova]);
    expect(styleClasses()).toEqual(["style-nova"]);
  });

  it("ends with the last look's style when an earlier look's file loads first", async () => {
    await applyLook(look({ style: "nova" }));
    const looks = [applyLook(look({ style: "lyra" })), applyLook(look({ style: "vega" })), applyLook(look({ style: "lyra" }))];
    styleLink("vega")?.dispatchEvent(new Event("load"));
    for (const promise of looks) {
      expect(await settles(promise)).toBe("settled");
    }
    expect(styleLinks().map((link) => link.getAttribute("href"))).toEqual([STYLE_FILES.lyra]);
    expect(styleClasses()).toEqual(["style-lyra"]);
  });

  it("has a file for each of the eight styles, built by Tailwind", async () => {
    expect(Object.keys(STYLE_FILES)).toEqual(["vega", "nova", "maia", "lyra", "mira", "luma", "sera", "rhea"]);
    for (const style of Object.keys(STYLE_FILES) as (keyof typeof STYLE_FILES)[]) {
      await applyLook(look({ style }));
      const sheet = styleLinks()[0]?.sheet;
      const rules = [...(sheet?.cssRules ?? [])].map((rule) => rule.cssText).join("\n");
      expect(rules, style).toContain(`.style-${style} .cn-button`);
      expect(rules, style).not.toContain("@apply");
    }
  });

  it.each([
    ["a style that packages/ui does not have", look({ style: "kilvant" as Look["style"] }), 'The look names a style that packages/ui does not have: "kilvant".'],
    ["a name that is no custom property", look({ tokens: [{ name: "color", value: "red" }] }), 'A token\'s name must be a custom property in lower case: "color".'],
    ["a name in capitals", look({ tokens: [{ name: "--Primary", value: "red" }] }), 'A token\'s name must be a custom property in lower case: "--Primary".'],
    ["a value that loads an image", look({ tokens: [{ name: "--primary", value: "url(https://example.com/x.png)" }] }), "The value of --primary holds CSS that a token never holds."],
    ["a value that loads an image set", look({ tokens: [{ name: "--primary", value: "image-set('x.png' 1x)" }] }), "The value of --primary holds CSS that a token never holds."],
    ["a value that ends the declaration", look({ tokens: [{ name: "--primary", value: "red; background: blue" }] }), "The value of --primary holds CSS that a token never holds."],
    ["a value that ends the rule", look({ tokens: [{ name: "--primary", value: "red } body { color: red" }] }), "The value of --primary holds CSS that a token never holds."],
    ["a value with an escape", look({ tokens: [{ name: "--primary", value: "\\75rl(x)" }] }), "The value of --primary holds CSS that a token never holds."],
    ["a value with an at-rule", look({ tokens: [{ name: "--primary", value: "@import 'x'" }] }), "The value of --primary holds CSS that a token never holds."],
    ["a value with a comment", look({ tokens: [{ name: "--primary", value: "red /* x */" }] }), "The value of --primary holds CSS that a token never holds."],
    ["a value marked important", look({ tokens: [{ name: "--primary", value: "red !important" }] }), "The value of --primary holds CSS that a token never holds."],
  ])("refuses %s, and changes nothing", async (_case, bad, message) => {
    await applyLook(look({ style: "sera" }));
    const before = { style: root.getAttribute("style"), classes: root.className, links: styleLinks() };
    expect(() => applyLook(bad)).toThrow(message);
    expect({ style: root.getAttribute("style"), classes: root.className, links: styleLinks() }).toEqual(before);
  });

  it("puts a look on :root only, since the style's file and the fonts' CSS are the page's", async () => {
    // @ts-expect-error applyLook takes no root: another root's look would take the page's files away.
    await applyLook(look({ style: "rhea", mode: "dark" }), document.body);
    expect(styleClasses()).toEqual(["style-rhea"]);
    expect(root.classList.contains("dark")).toBe(true);
    expect(document.body.classList.contains("style-rhea")).toBe(false);
  });
});

describe("applyLook's fonts", () => {
  it("sets the fonts' tokens, and loads the CSS of each font that the look uses, once", async () => {
    await applyLook(look({ fonts: { body: "lora", heading: "merriweather", numbers: "inter" } }));
    expect(root.style.getPropertyValue("--font-sans")).toBe('"Lora", serif');
    expect(root.style.getPropertyValue("--font-heading")).toBe('"Merriweather", serif');
    expect(root.style.getPropertyValue("--font-num")).toBe('"Inter Variable", sans-serif');
    const used = (ids: FontId[]): [string, string][] => ids.map((id): [string, string] => [id, FONTS[id].css]).sort();
    expect(fontLinks()).toEqual(used(["lora", "merriweather", "inter"]));
    await applyLook(look({ fonts: { body: "raleway", heading: "raleway", numbers: "inter" } }));
    expect(fontLinks()).toEqual(used(["raleway", "inter"]));
    expect(root.style.getPropertyValue("--font-heading")).toBe('"Raleway", sans-serif');
  });

  it("refuses a font that packages/ui does not have, and changes nothing", async () => {
    await applyLook(look());
    const before = { style: root.getAttribute("style"), fonts: fontLinks() };
    expect(() => applyLook(look({ fonts: { ...INTER, heading: "kilvant" as FontId } }))).toThrow('The look names a font that packages/ui does not have: "kilvant".');
    expect({ style: root.getAttribute("style"), fonts: fontLinks() }).toEqual(before);
  });

  it("settles a look whose fonts a later look takes away", async () => {
    await applyLook(look());
    const first = applyLook(look({ fonts: { ...INTER, body: "oxanium" } }));
    const second = applyLook(look());
    expect(await settles(second)).toBe("settled");
    expect(await settles(first)).toBe("settled");
    expect(fontLinks()).toEqual([["inter", FONTS.inter.css]]);
  });

  it("keeps the last look's fonts when an earlier look's fonts load after them", async () => {
    await applyLook(look());
    const first = applyLook(look({ fonts: { ...INTER, body: "oxanium" } }));
    // The second look takes Oxanium's link away, so the test keeps it to send the late load to.
    const oxanium = fontLink("oxanium");
    const second = applyLook(look({ fonts: { ...INTER, body: "geist" } }));
    fontLink("geist").dispatchEvent(new Event("load"));
    await second;
    expect(oxanium.isConnected).toBe(false);
    oxanium.dispatchEvent(new Event("load"));
    expect(await settles(first)).toBe("settled");
    expect(document.head.querySelector('link[data-nortfox-font="oxanium"]')).toBeNull();
    expect(fontLinks()).toEqual([
      ["geist", FONTS.geist.css],
      ["inter", FONTS.inter.css],
    ]);
    expect(root.style.getPropertyValue("--font-sans")).toBe(fontStack("geist"));
  });

  it("rejects when a font's CSS does not load, and takes its link away", async () => {
    const failing = applyLook(look({ fonts: { ...INTER, body: "geist" } }));
    document.head.querySelector('link[data-nortfox-font="geist"]')?.dispatchEvent(new Event("error"));
    await expect(failing).rejects.toThrow(`The file did not load: ${FONTS.geist.css}.`);
    expect(fontLinks()).toEqual([["inter", FONTS.inter.css]]);
  });
});

describe("the default look", () => {
  /** The look that resolved values give in a mode: that mode's tokens, each with -- before its name, and the fonts. */
  const lookOf = (resolved: ResolvedAppearance, mode: ModeName): Look => ({
    style: resolved.values.style,
    mode,
    tokens: Object.entries(resolved[mode].tokens).map(([name, value]) => ({ name: `--${name}`, value })),
    fonts: resolved.fonts,
  });

  it("the default values give the default look", async () => {
    const resolved = resolveAppearance(DEFAULT_APPEARANCE);
    expect(resolved.modes).toEqual(["light"]);
    const defaultLook = lookOf(resolved, "light");
    expect(defaultLook.tokens.length).toBeGreaterThan(0);
    await applyLook(defaultLook);

    expect(styleClasses()).toEqual(["style-nova"]);
    expect(styleLinks().map((link) => link.getAttribute("href"))).toEqual([STYLE_FILES.nova]);
    expect(root.classList.contains("dark")).toBe(false);
    for (const { name, value } of defaultLook.tokens) {
      expect(root.style.getPropertyValue(name), name).toBe(value);
    }
    const fontTokens = ["--font-sans", "--font-heading", "--font-num"];
    for (const name of fontTokens) {
      expect(root.style.getPropertyValue(name), name).toBe(fontStack("inter"));
    }
    // The tokens, the fonts' and color-scheme, and nothing else.
    expect(root.style.length).toBe(defaultLook.tokens.length + fontTokens.length + 1);
    expect(fontLinks()).toEqual([["inter", FONTS.inter.css]]);
  });
});
