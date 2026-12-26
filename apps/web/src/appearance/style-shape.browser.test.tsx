// SPDX-License-Identifier: AGPL-3.0-only

// The drawing on a style's tile (docs/design/theming.md, The switcher)
// against the style itself, as the browser paints it: at half size it has
// the corners of the style's card, field and button, the height of its
// controls, and a shadow where the card has one. With a system's forced
// colours, which replace every background, its line of text and its button
// still show.

import { DEFAULT_APPEARANCE, STYLES, type Style } from "@nortfox/engine";
import { sv, translator } from "@nortfox/i18n";
import { Button, Input } from "@nortfox/ui";
import { afterEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { setColourScheme } from "../../test/colour-scheme.ts";
import { setForcedColours } from "../../test/forced-colours.ts";
import { keepAppearance } from "../app/look.ts";
import { StyleShape } from "./style-shape.tsx";

const { t } = translator("sv", sv);

let stopLook: (() => void) | undefined;

afterEach(async () => {
  stopLook?.();
  stopLook = undefined;
  await setForcedColours("none");
  await setColourScheme("light");
});

/** Puts a style on the page, with the drawing of `of` beside a card, a field and a button of the style. */
async function show(style: Style, of: Style = style) {
  stopLook = keepAppearance({ ...DEFAULT_APPEARANCE, style, mode: "system" });
  // The first look of a style waits for its file, which Tailwind compiles on its first load.
  await expect.poll(() => document.documentElement.classList.contains(`style-${style}`), { timeout: 10_000 }).toBe(true);
  const { container } = await render(
    <>
      <div data-testid="card" className="cn-card" />
      <Input aria-label={t("appearance.title")} />
      <Button>{t("appearance.reset")}</Button>
      <span data-testid="drawing">
        <StyleShape of={of} />
      </span>
    </>,
  );
  const real = [...container.querySelectorAll<HTMLElement>("[data-testid=card], input, button")];
  const [card, line, , field, button] = container.querySelectorAll<HTMLElement>("[data-testid=drawing] span");
  if (card === undefined || line === undefined || field === undefined || button === undefined) {
    throw new Error("The drawing has other parts.");
  }
  return { real, card, line, field, button };
}

/** The corners that an element shows: no rounder than half its height. */
const cornersOf = (element: HTMLElement) => Math.min(Number.parseFloat(getComputedStyle(element).borderRadius), element.getBoundingClientRect().height / 2);
const heightOf = (element: HTMLElement) => element.getBoundingClientRect().height;
/** Whether the element throws a shadow downwards, which a ring drawn as a shadow does not. */
const hasShadow = (element: HTMLElement) => / 0px [1-9]\d*px /u.test(getComputedStyle(element).boxShadow);

describe("the drawing of a style", () => {
  it.each(STYLES)("has the corners, the height and the shadow of %s at half size", async (style) => {
    const { real, card, field, button } = await show(style);
    const [realCard, ...controls] = real;
    if (realCard === undefined) {
      throw new Error("No card shows.");
    }
    expect(Number.parseFloat(getComputedStyle(card).borderRadius) * 2).toBe(Number.parseFloat(getComputedStyle(realCard).borderRadius));
    expect(hasShadow(card)).toBe(hasShadow(realCard));
    expect([field, button].map((part) => [cornersOf(part) * 2, heightOf(part) * 2])).toEqual(controls.map((control) => [cornersOf(control), heightOf(control)]));
  });

  it.each(["light", "dark"] as const)("shows its line of text and its button in a contrast theme that is %s", async (scheme) => {
    await setColourScheme(scheme);
    await setForcedColours("active");
    const { card, line, button } = await show("nova");
    const canvas = getComputedStyle(card).backgroundColor;
    expect([line, button].map((part) => getComputedStyle(part).backgroundColor)).not.toContain(canvas);
  });
});
