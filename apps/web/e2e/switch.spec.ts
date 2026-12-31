// SPDX-License-Identifier: AGPL-3.0-only

// A switch of company through Caddy (issue #13, I20; plan 2.5 and 2.17):
// from Testbolaget Alfa AB to Testbolaget Beta AB in the switcher. No page
// loads, the route stays, and nothing of Alfa is left in the page or in its
// storage. The page has no IndexedDB database and no cache of the Cache
// API, which the suite reads through Chromium's DevTools protocol. A switch
// that the server took, whose answer is lost on its way, opens Beta all the
// same: the page reads the session after it (issue #208). The fixture fails
// the test on a request that the app must not make and on a violation of the
// CSP.

import { sv, translator } from "@nortfox/i18n";
import { expect, test } from "./support/fixture.ts";
import { signIn, world } from "./support/people.ts";
import { keptBy } from "./support/traces.ts";

const { t } = translator("sv", sv);

test("switches from A to B with no page load, keeps the route, and leaves nothing of A (I20)", async ({ page }) => {
  const { alfa, beta } = world();
  await signIn(page, "owner");
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: new RegExp(`^${alfa.name}`) }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  let loads = 0;
  page.on("load", () => {
    loads += 1;
  });
  await page.evaluate(() => {
    document.documentElement.dataset["probe"] = "kept";
  });

  await page.getByRole("button", { name: new RegExp(`^${alfa.name}`) }).click();
  await page.getByRole("option", { name: new RegExp(`^${beta.name}`) }).first().click();
  await expect(page.getByRole("button", { name: new RegExp(`^${beta.name}`) })).toBeVisible();

  expect(loads).toBe(0);
  expect(await page.evaluate(() => document.documentElement.dataset["probe"])).toBe("kept");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  const text = await page.locator("body").innerText();
  expect(text).not.toContain(alfa.name);
  const kept = await keptBy(page);
  expect(kept.text).not.toContain(alfa.id);
  expect(kept.text).not.toContain(alfa.name);
  // The browser names a database or a cache, and tells nothing of what it holds: nothing of the app goes there.
  expect(kept.databases).toEqual([]);
  expect(kept.caches).toEqual([]);
});

test("opens B by itself when the server took the switch and the connection broke before its answer came", async ({ page }) => {
  const { alfa, beta } = world();
  await signIn(page, "owner");
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: new RegExp(`^${alfa.name}`) }).click();
  // The rows of the company picker carry the name too, until Startsida shows.
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  let choices = 0;
  await page.route(
    ({ pathname }) => pathname === "/v1/session/company",
    async (route) => {
      choices += 1;
      expect((await route.fetch()).status()).toBe(200);
      await route.abort("connectionreset");
    },
  );

  await page.getByRole("button", { name: new RegExp(`^${alfa.name}`) }).click();
  await page.getByRole("option", { name: new RegExp(`^${beta.name}`) }).first().click();
  await expect(page.getByRole("button", { name: new RegExp(`^${beta.name}`) })).toBeVisible();

  // One request, with no press on "Försök igen", and the switcher that opens again shows no failure of it.
  expect(choices).toBe(1);
  await page.getByRole("button", { name: new RegExp(`^${beta.name}`) }).click();
  await expect(page.getByRole("option", { name: new RegExp(`^${beta.name}`) }).first()).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});
