// SPDX-License-Identifier: AGPL-3.0-only

// The button that confirms a destructive action, in each of shadcn's eight
// styles (docs/design/rules.md, section 7; docs/design/theming.md, Styles):
// white on --destructive-solid, which the engine holds at 4.5:1 for white
// (packages/engine/src/appearance/contrast.ts). The styles' own is the
// theme's red on a tint of itself, which is under that. The fill darkens
// under the mouse, so the text keeps its contrast there too.

import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { allowLookLinks } from "../../test/added-elements.ts";
import { applyLook, STYLE_FILES, type StyleName } from "../theme/apply.ts";
import { Button } from "./button.tsx";

// These tests put looks on the page, so the setup lets theme/apply.ts's own links through.
allowLookLinks();

// A text of the catalogue, as a screen's is.
const LABEL = translator("sv", sv).t("user-menu.language");

// Made-up values that differ, so the fill tells which one it has.
const TOKENS = [
  { name: "--background", value: "#ffffff" },
  { name: "--foreground", value: "#101010" },
  { name: "--ring", value: "#0000c0" },
  { name: "--destructive", value: "#00c000" },
  { name: "--destructive-solid", value: "#c00000" },
];

/** The red, green, blue and alpha of a colour as the browser paints it, each from 0 to 255. */
function painted(colour: string): number[] {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d");
  if (context === null) {
    throw new Error("The browser gives no canvas.");
  }
  context.fillStyle = colour;
  context.fillRect(0, 0, 1, 1);
  return [...context.getImageData(0, 0, 1, 1).data];
}

const looks = (Object.keys(STYLE_FILES) as StyleName[]).flatMap((style) => (["light", "dark"] as const).map((mode) => ({ style, mode })));

describe("the destructive button", () => {
  it.each(looks)("is white on --destructive-solid, and darker under the mouse, in the style $style, $mode", async ({ style, mode }) => {
    await applyLook({ style, mode, tokens: TOKENS, fonts: { body: "inter", heading: "inter", numbers: "inter" } });
    await render(<Button variant="destructive">{LABEL}</Button>);
    const button = page.getByRole("button", { name: LABEL, exact: true });
    const { color, backgroundColor } = getComputedStyle(button.element());
    expect({ text: painted(color), fill: painted(backgroundColor) }).toEqual({ text: [255, 255, 255, 255], fill: [192, 0, 0, 255] });
    await userEvent.hover(button);
    // The fill's colour moves over 150 ms in most styles.
    await expect.poll(() => painted(getComputedStyle(button.element()).backgroundColor)[0]).not.toBe(192);
    await Promise.all(button.element().getAnimations().map((one) => one.finished));
    const [red = 0, green, blue, alpha] = painted(getComputedStyle(button.element()).backgroundColor);
    expect({ darker: red < 192, seen: red > 120, green, blue, alpha }).toEqual({ darker: true, seen: true, green: 0, blue: 0, alpha: 255 });
    expect(painted(getComputedStyle(button.element()).color)).toEqual([255, 255, 255, 255]);
  });
});
