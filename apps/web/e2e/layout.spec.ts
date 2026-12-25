// SPDX-License-Identifier: AGPL-3.0-only

// Phone width through Caddy (issue #13, I36; plan 2.15; docs/design/
// app-shell.md, The frame at phone width; D54). At 360 px no page scrolls
// sideways: the login page, the company picker's page, the frame, the side
// panel "Utseende", which covers the screen there, and "Mitt utseende". The
// frame's content area scrolls on its own inside a frame that clips, so the
// check reads every part that scrolls on its own too, and a page 600 px wide
// in the content area makes it fail. Under 768 px the sidebar is a sheet over
// the page, which "Öppna menyn" opens: the page behind it does not move. At
// 767 px it is a sheet, and at 768 px the sidebar beside the content. part
// 4a's frame.browser.test.tsx and sidebar.browser.test.tsx are the first
// half.

import { sv, translator } from "@nortfox/i18n";
import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixture.ts";
import { startOf } from "./support/frame.ts";
import { signIn, world } from "./support/people.ts";
import { gotoAppearance, openPanel, panel, signInStylist } from "./support/switcher.ts";

const { t } = translator("sv", sv);

/**
 * What scrolls sideways at the page's width: the document, wider than the
 * window, and each part that scrolls on its own and is wider than its box,
 * such as the frame's content area, by its id or its slot.
 */
async function sidewaysScrollers(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth || document.body.scrollWidth > window.innerWidth) {
      found.push("the document");
    }
    for (const element of document.body.querySelectorAll("*")) {
      const { overflowX } = getComputedStyle(element);
      if ((overflowX === "auto" || overflowX === "scroll") && element.scrollWidth > element.clientWidth) {
        found.push(element.id === "" ? (element.getAttribute("data-slot") ?? element.tagName.toLowerCase()) : `#${element.id}`);
      }
    }
    return found;
  });
}

test("scrolls no page sideways at 360 px, and opens the sidebar as a sheet over the page (I36)", async ({ page }) => {
  const { alfa } = world();
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/login");
  await expect(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
  expect(await sidewaysScrollers(page)).toEqual([]);
  await signIn(page, "owner");
  await expect(page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(alfa.name) })).toBeVisible();
  expect(await sidewaysScrollers(page)).toEqual([]);
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(alfa.name) }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  expect(await sidewaysScrollers(page)).toEqual([]);
  // The check sees the content area scroll on its own: a page 600 px wide there makes it fail.
  await page.locator("#content").evaluate((content) => {
    const wide = document.createElement("div");
    wide.id = "too-wide";
    wide.style.width = "600px";
    wide.style.flexShrink = "0";
    content.append(wide);
  });
  expect(await sidewaysScrollers(page)).toContain("#content");
  await page.locator("#too-wide").evaluate((wide) => {
    wide.remove();
  });
  expect(await sidewaysScrollers(page)).toEqual([]);
  const content = page.locator("#content");
  const before = await content.boundingBox();
  const open = page.getByRole("button", { name: t("frame.open-menu"), exact: true });
  await expect(open).toHaveAttribute("aria-expanded", "false");
  await open.click();
  const sheet = page.getByRole("dialog", { name: t("frame.menu") });
  await expect(sheet).toBeVisible();
  // Once its slide in has run.
  await expect.poll(async () => (await sheet.boundingBox())?.x).toBe(0);
  expect((await sheet.boundingBox())?.width).toBe(288);
  // Over the page: the content stays where it was, under the sheet.
  expect(await content.boundingBox()).toEqual(before);
  expect(await sidewaysScrollers(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(open).toBeFocused();
});

test("scrolls neither the side panel Utseende nor Mitt utseende sideways at 360 px, and the panel covers the screen (I36)", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signInStylist(page);
  await openPanel(page);
  // Once its slide in has run.
  await expect.poll(() => panel(page).boundingBox()).toEqual({ x: 0, y: 0, width: 360, height: 740 });
  await expect(panel(page).getByRole("button", { name: t("dialog.close") })).toBeInViewport();
  await expect(panel(page).getByRole("button", { name: t("appearance.reset") })).toBeInViewport();
  expect(await sidewaysScrollers(page)).toEqual([]);
  await gotoAppearance(page);
  expect(await sidewaysScrollers(page)).toEqual([]);
});

test("is a sheet at 767 px and the sidebar at 768 px (I36, D54)", async ({ page }) => {
  const { alfa } = world();
  await page.setViewportSize({ width: 767, height: 800 });
  await signIn(page, "owner");
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(alfa.name) }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  await expect(page.getByRole("button", { name: t("frame.open-menu"), exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: t("frame.menu") })).toBeHidden();
  await page.setViewportSize({ width: 768, height: 800 });
  await expect(page.getByRole("button", { name: t("frame.menu"), exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: t("frame.menu") })).toBeVisible();
  await expect(page.getByRole("button", { name: t("frame.open-menu"), exact: true })).toHaveCount(0);
  expect(await sidewaysScrollers(page)).toEqual([]);
});
