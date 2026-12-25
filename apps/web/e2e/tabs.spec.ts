// SPDX-License-Identifier: AGPL-3.0-only

// Two tabs of one browser through Caddy (issue #13, T1; plan D41): the
// session is the browser's, so a switch or a logout in one tab reaches the
// other at once. After a switch to Testbolaget Beta AB in the second tab,
// the first shows Beta and nothing of Testbolaget Alfa AB, at once and
// again when it gains focus. After a logout in the second tab, the first
// shows the login page. The logout is "Logga ut från NortFox" in the user
// menu at the bottom of the sidebar.

import { sv, translator } from "@nortfox/i18n";
import { expect, test } from "./support/fixture.ts";
import { chooseInUserMenu } from "./support/frame.ts";
import { signIn, world } from "./support/people.ts";

const { t } = translator("sv", sv);

test("a switch and a logout in one tab reach the other (T1)", async ({ page, context }) => {
  const { alfa, beta, owner } = world();
  await signIn(page, "owner");
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: new RegExp(`^${alfa.name}`) }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  await expect(page.getByRole("button", { name: new RegExp(`^${alfa.name}`) })).toBeVisible();

  const second = await context.newPage();
  await second.goto("/");
  await expect(second.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  await expect(second.getByRole("button", { name: new RegExp(`^${alfa.name}`) })).toBeVisible();
  await second.getByRole("button", { name: new RegExp(`^${alfa.name}`) }).click();
  await second.getByRole("option", { name: new RegExp(`^${beta.name}`) }).first().click();
  await expect(second.getByRole("button", { name: new RegExp(`^${beta.name}`) })).toBeVisible();

  // At once, with no focus: the news on the channel.
  await expect(page.getByRole("button", { name: new RegExp(`^${beta.name}`) })).toBeVisible();
  expect(await page.locator("body").innerText()).not.toContain(alfa.name);
  // Again when the tab gains focus: it reads the session first.
  const read = page.waitForResponse((answer) => new URL(answer.url()).pathname === "/v1/session");
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await read;
  await expect(page.getByRole("button", { name: new RegExp(`^${beta.name}`) })).toBeVisible();
  expect(await page.locator("body").innerText()).not.toContain(alfa.name);

  await second.bringToFront();
  await chooseInUserMenu(second, owner.name, t("session.logout"));
  await expect(second.getByRole("button", { name: t("login.submit") })).toBeVisible();
  await expect(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
  await second.close();
});
