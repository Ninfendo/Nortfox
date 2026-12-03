// SPDX-License-Identifier: AGPL-3.0-only

// The theme runtime puts a look on the page with no reload. The token values
// here are made up; the default look's values come from packages/engine
// (slice 2d's part 2), and the test that they give the default look is part
// 5's, which passes them in.

import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { Button } from "../components/button.tsx";
import { FONTS, type FontId } from "../fonts/fonts.ts";
import { applyLook, STYLE_FILES, type Look } from "./apply.ts";
import "./theme.css";

const LABEL = "Spara";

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
const computed = (name: string): string => getComputedStyle(root).getPropertyValue(name).trim();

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

  it("sets the style's class and the dark class, and takes the old ones away", async () => {
    root.classList.add("keep-me");
    await applyLook(look({ mode: "dark" }));
    expect([...root.classList].sort()).toEqual(["dark", "keep-me", "style-nova"]);
    await applyLook(look({ style: "vega", mode: "light" }));
    expect([...root.classList].sort()).toEqual(["keep-me", "style-vega"]);
  });

  it("loads one style file at a time, and the style's rules reach the components", async () => {
    await render(<Button>{LABEL}</Button>);
    const button = page.getByRole("button", { name: LABEL });

    await applyLook(look({ style: "nova" }));
    expect(styleLinks().map((link) => link.getAttribute("href"))).toEqual([STYLE_FILES.nova]);
    expect(getComputedStyle(button.element()).height).toBe("32px");

    await applyLook(look({ style: "vega" }));
    expect(styleLinks().map((link) => link.getAttribute("href"))).toEqual([STYLE_FILES.vega]);
    expect(getComputedStyle(button.element()).height).toBe("36px");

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

  it("keeps the old style when the new file does not load", async () => {
    await applyLook(look({ style: "nova" }));
    const failing = applyLook(look({ style: "lyra" }));
    const [, added] = styleLinks();
    added?.dispatchEvent(new Event("error"));
    await expect(failing).rejects.toThrow(`The file did not load: ${STYLE_FILES.lyra}.`);
    expect(styleLinks().map((link) => link.getAttribute("href"))).toEqual([STYLE_FILES.nova]);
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

  it("works on another root", async () => {
    const screen = await render(<div data-slot="other-root" />);
    const other = screen.container.querySelector<HTMLElement>("[data-slot=other-root]");
    if (other === null) {
      throw new Error("The other root did not render.");
    }
    await applyLook(look({ style: "rhea", mode: "dark" }), other);
    expect(other.style.getPropertyValue("--primary")).toBe("oklch(0.55 0.2 250)");
    expect([...other.classList].sort()).toEqual(["dark", "style-rhea"]);
    expect(root.getAttribute("style")).toBeNull();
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

  it("rejects when a font's CSS does not load, and takes its link away", async () => {
    const failing = applyLook(look({ fonts: { ...INTER, body: "geist" } }));
    document.head.querySelector('link[data-nortfox-font="geist"]')?.dispatchEvent(new Event("error"));
    await expect(failing).rejects.toThrow(`The file did not load: ${FONTS.geist.css}.`);
    expect(fontLinks()).toEqual([["inter", FONTS.inter.css]]);
  });
});
