// SPDX-License-Identifier: AGPL-3.0-only

// Phone width through Caddy (issue #13, I36; plan 2.15; docs/design/
// app-shell.md, The frame at phone width; D54). At 360 px no page scrolls
// sideways: the login page, the company picker's page and the frame. Under
// 768 px the sidebar is a sheet over the page, which "Öppna menyn" opens:
// the page behind it does not move. At 767 px it is a sheet, and at 768 px
// the sidebar beside the content. part 4a's frame.browser.test.tsx and
// sidebar.browser.test.tsx are the first half.

import { sv, translator } from "@nortfox/i18n";
import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixture.ts";
import { startOf } from "./support/frame.ts";
import { signIn, world } from "./support/people.ts";

const { t } = translator("sv", sv);

/** Whether the page scrolls sideways at its width. */
async function scrollsSideways(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth || document.body.scrollWidth > window.innerWidth);
}

test("scrolls no page sideways at 360 px, and opens the sidebar as a sheet over the page (I36)", async ({ page }) => {
  const { alfa } = world();
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/login");
  await expect(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
  expect(await scrollsSideways(page)).toBe(false);
  await signIn(page, "owner");
  await expect(page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(alfa.name) })).toBeVisible();
  expect(await scrollsSideways(page)).toBe(false);
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(alfa.name) }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  expect(await scrollsSideways(page)).toBe(false);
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
  expect(await scrollsSideways(page)).toBe(false);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(open).toBeFocused();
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
  expect(await scrollsSideways(page)).toBe(false);
});
