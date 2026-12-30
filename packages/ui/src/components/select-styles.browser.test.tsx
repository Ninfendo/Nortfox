// SPDX-License-Identifier: AGPL-3.0-only

// The Select in each of shadcn's eight styles (docs/design/theming.md,
// Styles). The closed control is as high as the style makes it, which is read
// off a plain element with the style's class alone, and grows with a text
// that breaks. Its height is a least height in theme/styles/, one that is a
// length, since Firefox acts on no other (#248). In the open list a long
// option ends before its check.

import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { allowLookLinks } from "../../test/added-elements.ts";
import { applyLook, STYLE_FILES, type StyleName } from "../theme/apply.ts";
import { UiProvider } from "./provider.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select.tsx";

// These tests put looks on the page, so the setup lets theme/apply.ts's own links through.
allowLookLinks();

// A text of the catalogue, as a screen's is.
const { t } = translator("sv", sv);
const LABEL = t("user-menu.language");

/** The height of a closed control in each style, in px: shadcn's own, which the style files in vendor/shadcn give. */
const HEIGHTS: Readonly<Record<StyleName, number>> = { vega: 36, nova: 32, maia: 36, lyra: 32, mira: 28, luma: 36, sera: 40, rhea: 32 };

const STYLES = Object.keys(STYLE_FILES) as StyleName[];

/** A Select with one option, which is chosen, and an element with the style's class alone. */
async function shown(style: StyleName, text: string) {
  await applyLook({ style, mode: "light", tokens: [], fonts: { body: "inter", heading: "inter", numbers: "inter" } });
  await render(
    <UiProvider>
      <button type="button" data-testid="plain" data-size="default" className="cn-select-trigger" />
      <Select items={{ sv: text }} value="sv" onValueChange={vi.fn()}>
        <SelectTrigger aria-label={LABEL} className="w-40">
          <SelectValue />
        </SelectTrigger>
        <SelectContent aria-label={LABEL}>
          <SelectItem value="sv">{text}</SelectItem>
        </SelectContent>
      </Select>
    </UiProvider>,
  );
  const control = page.getByRole("combobox", { name: LABEL });
  await expect.element(control).toHaveTextContent(text);
  return control;
}

/** Where the text of an element stands, also past the end of its box. */
function placeOfText(element: Element | null): DOMRect {
  const range = document.createRange();
  range.selectNodeContents(element ?? document.body);
  return range.getBoundingClientRect();
}

describe("a closed Select", () => {
  it.each(STYLES)("with a text of one line is as high as the style makes it: %s", async (style) => {
    const control = await shown(style, LABEL);
    const height = (element: Element) => element.getBoundingClientRect().height;
    expect(height(page.getByTestId("plain").element())).toBe(HEIGHTS[style]);
    expect(height(control.element())).toBe(HEIGHTS[style]);
  });

  it.each(STYLES)("grows with a text of three lines, from a least height that is a length: %s", async (style) => {
    const control = await shown(style, "n".repeat(45));
    const words = placeOfText(control.element().querySelector("[data-slot=select-value]"));
    const box = control.element().getBoundingClientRect();
    // Three lines are higher than the style's own height, so the control has grown.
    expect(words.height).toBeGreaterThan(HEIGHTS[style]);
    expect(words.top).toBeGreaterThanOrEqual(box.top);
    expect(words.bottom).toBeLessThanOrEqual(box.bottom);
    expect(getComputedStyle(control.element()).minHeight).toBe(`${String(HEIGHTS[style])}px`);
  });
});

describe("the chosen option of an open list", () => {
  it.each(STYLES)("ends before its check, also when it fills its line: %s", async (style) => {
    const text = "n".repeat(45);
    const control = await shown(style, text);
    await control.click();
    const option = page.getByRole("option", { name: text });
    await expect.element(option).toBeVisible();
    const words = placeOfText(option.element().querySelector(".cn-select-item-text"));
    const check = option.element().querySelector("svg")?.getBoundingClientRect();
    expect(words.right).toBeLessThanOrEqual(check?.left ?? 0);
  });
});
