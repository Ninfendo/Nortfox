// SPDX-License-Identifier: AGPL-3.0-only

// The frame with the keyboard alone, through Caddy (issue #13, I37; plan
// 2.15; docs/design/rules.md, section 9). "Hoppa till innehållet" is the
// first Tab stop, and moves focus to the content. Every control that Tab
// reaches shows a ring of at least 2 px: outside the sidebar the global
// :focus-visible outline in --ring, in the sidebar the sidebar's own ring.
// The company switcher puts focus in its search, Down moves, Esc closes it,
// and focus goes back to the switcher; Enter chooses.

import { sv, translator } from "@nortfox/i18n";
import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixture.ts";
import { startOf } from "./support/frame.ts";
import { signIn, world } from "./support/people.ts";

const { t } = translator("sv", sv);

/** What has focus: its name for the report, and the width of its ring, an outline or a box-shadow's spread, in px. */
async function focusRing(page: Page): Promise<{ readonly what: string; readonly ring: number }> {
  return page.evaluate(() => {
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement) || focused === document.body) {
      return { what: "the body", ring: 0 };
    }
    const style = getComputedStyle(focused);
    const outline = style.outlineStyle === "none" ? 0 : Number.parseFloat(style.outlineWidth);
    // A box-shadow ring: "<colour> 0px 0px 0px <spread>", one per shadow.
    const spreads = [...style.boxShadow.matchAll(/(?:^|,\s*)(?:rgba?\([^)]*\)|oklch\([^)]*\)|oklab\([^)]*\)|\S+)\s+0px\s+0px\s+0px\s+([\d.]+)px/gu)].map((match) => Number(match[1]));
    const what = `${focused.tagName.toLowerCase()} ${focused.getAttribute("aria-label") ?? focused.innerText.trim().slice(0, 40)}`;
    return { what, ring: Math.max(outline, ...spreads) };
  });
}

test("puts the skip link first, and a ring of at least 2 px on every control that Tab reaches (I37)", async ({ page }) => {
  const { alfa } = world();
  await signIn(page, "owner");
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(alfa.name) }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  // A fresh load, so Tab starts at the top of the page.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  const seen: string[] = [];
  const weak: string[] = [];
  // From the top of the page, each Tab stop in turn: the skip link is the first.
  for (let stop = 0; stop < 20; stop += 1) {
    await page.keyboard.press("Tab");
    if (stop === 0) {
      await expect(page.getByRole("link", { name: t("outside.skip") })).toBeFocused();
    }
    const { what, ring } = await focusRing(page);
    // Past the last control, focus leaves the page, or comes round to the first again.
    if (what === "the body" || seen.includes(what)) {
      break;
    }
    seen.push(what);
    if (ring < 2) {
      weak.push(`${what}: ${String(ring)} px`);
    }
  }
  // The skip link, the switcher, Startsida, the user menu and the toggle at least.
  expect(seen.length).toBeGreaterThanOrEqual(5);
  expect(weak).toEqual([]);
  // The skip link moves focus to the content.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: t("outside.skip") })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#content")).toBeFocused();
});

test("puts focus in the switcher's search, moves with Down, closes with Esc back to the switcher, and chooses with Enter (I37)", async ({ page }) => {
  const { alfa, beta } = world();
  await signIn(page, "owner");
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(alfa.name) }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  const switcher = page.getByRole("button", { name: startOf(alfa.name) });
  await switcher.focus();
  await page.keyboard.press("Enter");
  const search = page.getByRole("combobox", { name: t("companies.search") });
  await expect(search).toBeFocused();
  await expect(page.getByRole("option").first()).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(search).toHaveAttribute("aria-activedescendant", /.+/u);
  await page.keyboard.press("Escape");
  await expect(search).toBeHidden();
  await expect(switcher).toBeFocused();
  // Enter on the row of Beta switches to it.
  await page.keyboard.press("Enter");
  await expect(search).toBeFocused();
  await page.keyboard.type(beta.organizationNumber);
  // The search's own answer: Beta alone, the one company with that number.
  await expect(page.getByRole("option")).toHaveCount(1);
  await expect(page.getByRole("option", { name: startOf(beta.name) })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(search).toHaveAttribute("aria-activedescendant", /.+/u);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: startOf(beta.name) })).toBeVisible();
  await expect(page.getByRole("button", { name: startOf(beta.name) })).toBeFocused();
});
