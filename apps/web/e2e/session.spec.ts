// SPDX-License-Identifier: AGPL-3.0-only

// A session through Caddy (issue #13: I1 whole, I26 and I28; login.spec.ts
// is I1's first half). A person signs in, chooses a company on the picker's
// page, lands on Startsida, and logs out from the user menu: the login page
// shows, the old session cookie gets 401 on the next call, and nothing of
// the company stays in the page, its storage, IndexedDB or the Cache API.
// "Språk" changes the speaker's language at once, and it holds in the
// speaker's second company and after a new sign-in: the speaker is a person
// of its own (support/global-setup.ts), so no other spec sees the change.
// Every call goes through the generated client: the fixture fails the test
// on any other way to the server (G1).

import { en } from "@nortfox/i18n/en";
import { sv, translator } from "@nortfox/i18n";
import { expect, test } from "./support/fixture.ts";
import { chooseInUserMenu, startOf, userMenuButton } from "./support/frame.ts";
import { sessionOf, signIn, world } from "./support/people.ts";
import { SESSION_COOKIE } from "./support/stack.ts";
import { keptBy } from "./support/traces.ts";

const { t } = translator("sv", sv);
const english = translator("en", en);

test("signs in, chooses a company and logs out (I1)", async ({ page, baseURL }) => {
  const { alfa, owner } = world();
  await signIn(page, "owner");
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(alfa.name) }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  const session = await sessionOf(page);
  await chooseInUserMenu(page, owner.name, t("session.logout"));
  await expect(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
  const answer = await fetch(`${String(baseURL)}/v1/session`, { headers: { cookie: `${SESSION_COOKIE}=${session}` } });
  expect(answer.status).toBe(401);
});

test("leaves nothing of the company in the browser after a logout, and the old cookie is refused (I28)", async ({ page, baseURL }) => {
  const { alfa, owner } = world();
  await signIn(page, "owner");
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(alfa.name) }).click();
  await expect(userMenuButton(page, owner.name)).toBeVisible();
  const session = await sessionOf(page);
  await chooseInUserMenu(page, owner.name, t("session.logout"));
  await expect(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
  expect(await page.locator("body").innerText()).not.toContain(alfa.name);
  const kept = await keptBy(page);
  expect(kept.text).not.toContain(alfa.id);
  expect(kept.text).not.toContain(alfa.name);
  expect(kept.databases).toEqual([]);
  expect(kept.caches).toEqual([]);
  expect((await page.context().cookies()).find((cookie) => cookie.name === SESSION_COOKIE)).toBeUndefined();
  const answer = await fetch(`${String(baseURL)}/v1/me`, { headers: { cookie: `${SESSION_COOKIE}=${session}` } });
  expect(answer.status).toBe(401);
});

test("switches the language at once with Språk, which holds in a second company and after a new sign-in (I26)", async ({ page }) => {
  const { alfa, beta, speaker } = world();
  await signIn(page, "speaker");
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(alfa.name) }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  let loads = 0;
  page.on("load", () => {
    loads += 1;
  });
  await userMenuButton(page, speaker.name).click();
  await page.getByRole("menuitem", { name: startOf(t("user-menu.language")) }).click();
  await page.getByRole("menuitemradio", { name: t("language.en") }).click();
  await expect(page.getByRole("heading", { level: 1, name: english.t("start.title") })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: english.t("user-menu.language-is-en") })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.lang)).toBe("en");
  expect(loads).toBe(0);
  // The second company: the language is the person's.
  await page.getByRole("button", { name: startOf(alfa.name) }).click();
  await page.getByRole("option", { name: startOf(beta.name) }).first().click();
  await expect(page.getByRole("button", { name: startOf(beta.name) })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: english.t("start.title") })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.lang)).toBe("en");
  // Saved: a new sign-in shows the picker in English. The login page is Swedish before it.
  await chooseInUserMenu(page, speaker.name, english.t("session.logout"), english.t("frame.open-menu"));
  await expect(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.lang)).toBe("sv");
  await page.getByLabel(t("login.identifier")).fill(speaker.email);
  await page.getByLabel(t("login.password"), { exact: true }).fill(speaker.password);
  await page.getByRole("button", { name: t("login.submit") }).click();
  await expect(page.getByRole("heading", { level: 1, name: english.t("companies.title") })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.lang)).toBe("en");
});
