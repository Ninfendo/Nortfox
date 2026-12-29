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
// half. And Hantera NortFox ID's sections, outside the frame (issue #148,
// X5): at 320 and 360 px none scrolls sideways, and "Avsnitt", the Select
// that takes the side menu's place up to 767 px, reaches each of them. So
// it is with what a section opens, the rows of Personuppgifter among it, and
// with its dialogs, which keep within the window.

import { sv, translator } from "@nortfox/i18n";
import { expect, test } from "./support/fixture.ts";
import { startOf } from "./support/frame.ts";
import { OPENED } from "./support/openings.ts";
import { noticeLink } from "./support/operator.ts";
import { signIn, world } from "./support/people.ts";
import { offerBankId } from "./support/personal.ts";
import { PROFILE_SECTIONS, meTexts, sectionSelect, showsSection, sideMenu } from "./support/profile.ts";
import { sidewaysScrollers } from "./support/sideways.ts";
import { gotoAppearance, openPanel, panel, signInStylist } from "./support/switcher.ts";

const { t } = translator("sv", sv);

test("scrolls no page sideways at 360 px, and opens the sidebar as a sheet over the page (I36)", async ({ page }) => {
  const { alfa } = world();
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/login");
  await expect(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
  await expect(noticeLink(page)).toBeVisible();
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

test("no profile page scrolls sideways at 320 and 360 px, and every section is reachable (X5)", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await signIn(page, "owner");
  await page.getByRole("link", { name: t("user-menu.nortfox-id"), exact: true }).click();
  const select = sectionSelect(page);
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 740 });
    for (const section of PROFILE_SECTIONS) {
      await select.click();
      const options = page.getByRole("option");
      await expect(options).toHaveText(PROFILE_SECTIONS.map(({ name }) => name));
      expect(await sidewaysScrollers(page), `Avsnitt open at ${String(width)} px`).toEqual([]);
      await options.filter({ hasText: section.name }).click();
      await showsSection(page, section);
      await expect(select).toHaveText(section.name);
      await expect(page.getByRole("listbox")).toHaveCount(0);
      expect(await sidewaysScrollers(page), `${section.path} at ${String(width)} px`).toEqual([]);
    }
  }
  // The check sees a section that is too wide: it makes the document scroll.
  await page.getByRole("main").evaluate((main) => {
    const wide = document.createElement("div");
    wide.style.width = "600px";
    wide.style.height = "1px";
    main.append(wide);
  });
  expect(await sidewaysScrollers(page)).toEqual(["the document"]);
});

for (const { section, openings } of OPENED) {
  test(`nothing that ${section} opens scrolls sideways at 320 and 360 px (X5)`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await signIn(page, "owner");
    await offerBankId(page);
    for (const width of [320, 360]) {
      await page.setViewportSize({ width, height: 740 });
      for (const { what, path, open, dialog } of openings) {
        const at = `${what} at ${String(width)} px`;
        await page.goto(path);
        await open(page);
        expect(await sidewaysScrollers(page), at).toEqual([]);
        // A dialog stands over the page, where one that is too wide makes nothing scroll: so its own place is read too.
        if (dialog !== undefined) {
          const place = await dialog(page).evaluate((element) => {
            const { left, right } = element.getBoundingClientRect();
            return { left, right };
          });
          expect(place.left, at).toBeGreaterThanOrEqual(0);
          expect(place.right, at).toBeLessThanOrEqual(width);
        }
      }
    }
  });
}

test("the profile page has Avsnitt at 767 px and the side menu at 768 px (X5)", async ({ page }) => {
  await page.setViewportSize({ width: 767, height: 800 });
  await signIn(page, "owner");
  await page.goto("/me/activity");
  await expect(sectionSelect(page)).toHaveText(meTexts.t("me.sections.activity"));
  await expect(sideMenu(page).getByRole("link")).toHaveCount(0);
  await page.setViewportSize({ width: 768, height: 800 });
  await expect(sideMenu(page).getByRole("link")).toHaveText(PROFILE_SECTIONS.map(({ name }) => name));
  await expect(sectionSelect(page)).toHaveCount(0);
  expect(await sidewaysScrollers(page)).toEqual([]);
});
