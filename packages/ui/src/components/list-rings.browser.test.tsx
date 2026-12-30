// SPDX-License-Identifier: AGPL-3.0-only

// The focus ring of a menu's entry and of a select's option in each of
// shadcn's eight styles (docs/design/rules.md, section 9; docs/design/
// theming.md, Styles). The ring is an outline outside the element, and the
// popup around it clips what goes past its edge, so a style whose popup has
// no gutter has the ring inside the entry. In a contrast theme, whose ring
// is a rule of its own (theme.css), it is whole too.

import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { allowLookLinks } from "../../test/added-elements.ts";
import { setForcedColours } from "../../test/forced-colours.ts";
import { applyLook, STYLE_FILES, type StyleName } from "../theme/apply.ts";
import { Menu, MenuContent, MenuItem, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "./menu.tsx";
import { UiProvider } from "./provider.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select.tsx";

// These tests put looks on the page, so the setup lets theme/apply.ts's own links through.
allowLookLinks();

// Texts of the catalogue, as a screen's are.
const { t } = translator("sv", sv);
const LABEL = t("user-menu.language");
const TEXTS = { sv: t("language.sv"), en: t("language.en") };

const looks = (Object.keys(STYLE_FILES) as StyleName[]).flatMap((style) => (["none", "active"] as const).map((forced) => ({ style, forced })));

/** The sides on which the ring of `element` goes past what an element around it clips, or "no ring" when it has none. */
function cutSides(element: Element): string[] {
  const { outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(element);
  if (outlineStyle !== "solid" || Number.parseFloat(outlineWidth) !== 2) {
    return ["no ring"];
  }
  const reach = Number.parseFloat(outlineOffset) + 2;
  const own = element.getBoundingClientRect();
  const cut = new Set<string>();
  for (let around = element.parentElement; around !== null && around !== document.body; around = around.parentElement) {
    if (getComputedStyle(around).overflowX !== "visible") {
      const box = around.getBoundingClientRect();
      // What an element clips begins inside its border. The popup zooms to its size with whole pixels, so a part of one is no cut.
      const [left, top] = [box.left + around.clientLeft, box.top + around.clientTop];
      for (const [side, past] of [
        ["left", left - (own.left - reach)],
        ["right", own.right + reach - (left + around.clientWidth)],
        ["top", top - (own.top - reach)],
        ["bottom", own.bottom + reach - (top + around.clientHeight)],
      ] as const) {
        if (past > 0.5) {
          cut.add(side);
        }
      }
    }
  }
  return [...cut];
}

/** Puts a style on the page with a ring colour, in a contrast theme or not. */
async function look(style: StyleName, forced: "none" | "active"): Promise<void> {
  onTestFinished(() => setForcedColours("none"));
  await setForcedColours(forced);
  await applyLook({ style, mode: "light", tokens: [{ name: "--ring", value: "#0000c0" }], fonts: { body: "inter", heading: "inter", numbers: "inter" } });
}

/** The ring's cut sides of each of `count` entries, by its text, as the arrow keys move down through them. */
async function cutsOf(count: number): Promise<[string, string[]][]> {
  const cuts: [string, string[]][] = [];
  for (let at = 0; at < count; at += 1) {
    if (at > 0) {
      await userEvent.keyboard("{ArrowDown}");
    }
    await expect.poll(() => cuts.some(([text]) => text === document.activeElement?.textContent)).toBe(false);
    const entry = document.activeElement ?? document.body;
    // The popup zooms in as it opens.
    await expect.poll(() => document.getAnimations().filter((one) => one.playState === "running").length).toBe(0);
    cuts.push([entry.textContent, cutSides(entry)]);
  }
  return cuts;
}

describe("the focus ring", () => {
  it.each(looks)("of each of a menu's entries shows on all four sides in the style $style, with forced colours $forced", async ({ style, forced }) => {
    await look(style, forced);
    await render(
      <UiProvider>
        <Menu>
          <MenuTrigger>{LABEL}</MenuTrigger>
          <MenuContent className="w-60">
            <MenuItem>{t("user-menu.shortcuts")}</MenuItem>
            <MenuRadioGroup value="sv">
              <MenuRadioItem value="sv">{TEXTS.sv}</MenuRadioItem>
              <MenuRadioItem value="en">{TEXTS.en}</MenuRadioItem>
            </MenuRadioGroup>
            <MenuItem>{t("session.logout")}</MenuItem>
          </MenuContent>
        </Menu>
      </UiProvider>,
    );
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("menu")).toBeVisible();
    await expect.poll(() => document.activeElement?.getAttribute("role")).toBe("menuitem");
    expect(await cutsOf(4)).toEqual([t("user-menu.shortcuts"), TEXTS.sv, TEXTS.en, t("session.logout")].map((text) => [text, []]));
  });

  it.each(looks)("of each of a select's options shows on all four sides in the style $style, with forced colours $forced", async ({ style, forced }) => {
    await look(style, forced);
    await render(
      <UiProvider>
        <Select items={TEXTS} value="sv" onValueChange={vi.fn()}>
          <SelectTrigger aria-label={LABEL} className="w-60">
            <SelectValue />
          </SelectTrigger>
          <SelectContent aria-label={LABEL}>
            <SelectItem value="sv">{TEXTS.sv}</SelectItem>
            <SelectItem value="en">{TEXTS.en}</SelectItem>
          </SelectContent>
        </Select>
      </UiProvider>,
    );
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => document.activeElement?.getAttribute("role")).toBe("option");
    expect(await cutsOf(2)).toEqual([TEXTS.sv, TEXTS.en].map((text) => [text, []]));
  });
});
