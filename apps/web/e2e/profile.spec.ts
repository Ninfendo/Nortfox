// SPDX-License-Identifier: AGPL-3.0-only

// Hantera NortFox ID through Caddy (issue #148: E1, and the halves of E2 and
// E3 that slice 2g's part 1 builds; docs/design/screens/profile.md, The
// page). The user menu's first entry opens Personuppgifter, and the company
// picker offers the same entry, also to a person with no company, who
// reaches every section from there. Each section has the document's title.
// The page greets the person by the first name in its top bar (issue #243),
// and has its heading, the side menu in the issue's order, one link back, to
// the company's Startsida or to the company picker's page, and "Logga ut".
// The issue's list of sections stands here as literals: a part that builds a
// section adds its line. The person with no company is one of the spec's own, at
// example.org, invited and then gone from the company. The texts come from
// the catalogues.

import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixture.ts";
import { chooseInUserMenu, startOf, userMenuButton } from "./support/frame.ts";
import { invite, joinWithNewIdentity, newAddress, ownerClient, withoutCompany } from "./support/invite.ts";
import { namesOf } from "./support/names.ts";
import { signInHere } from "./support/pages.ts";
import { sessionOf, signIn, world, type Someone } from "./support/people.ts";
import { valueOf } from "./support/personal.ts";
import { meTexts, sideMenu } from "./support/profile.ts";
import { SESSION_COOKIE } from "./support/stack.ts";

const { t } = meTexts;

/** The issue's sections that are built, in its order: the address, the name in the side menu, and the heading. */
const SECTIONS = [
  { path: "/me", name: t("me.sections.personal"), heading: t("me.personal.title") },
  { path: "/me/security", name: t("me.sections.security"), heading: t("me.sections.security") },
  { path: "/me/activity", name: t("me.sections.activity"), heading: t("me.sections.activity") },
  { path: "/me/privacy", name: t("me.sections.privacy"), heading: t("me.sections.privacy") },
  { path: "/me/terms", name: t("me.sections.terms"), heading: t("me.sections.terms") },
  { path: "/me/about", name: t("me.sections.about"), heading: t("me.sections.about") },
];

/** A person of the spec's own, at a new address, who has left the one company. */
async function someoneWithNoCompany(name: string, address: string): Promise<Someone> {
  const email = newAddress(address);
  const link = await invite(await ownerClient(), world().alfa, name, email);
  return withoutCompany(await joinWithNewIdentity(link, name, email, "ett lösenord i webbsviten"));
}

/** Signs that person in on the login page: the company picker says that the NortFox ID has no company. */
async function signInWithNoCompany(page: Page, someone: Someone): Promise<void> {
  await page.goto("/login");
  await signInHere(page, someone, () => expect(page.getByText(t("companies.none"))).toBeVisible());
}

/** Signs the owner in and opens Testbolaget Alfa AB. */
async function inTheCompany(page: Page): Promise<void> {
  const { alfa } = world();
  await signIn(page, "owner");
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(alfa.name) }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
}

test("the user menu's first entry opens Personuppgifter (E1)", async ({ page }) => {
  const { owner } = world();
  await inTheCompany(page);
  await userMenuButton(page, owner.name).click();
  const first = page.getByRole("menuitem").first();
  await expect(first).toHaveText(t("user-menu.nortfox-id"));
  // The entry takes the menu's first focus, so Enter opens it.
  await expect(first).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/me$/u);
  await expect(page.getByRole("heading", { level: 2, name: t("me.personal.title"), exact: true })).toBeVisible();
  await expect(page.getByRole("main").locator("dt")).toHaveText([t("me.personal.pin"), t("me.personal.name"), t("me.personal.email"), t("me.personal.mobile"), t("user-menu.language")]);
  await expect(valueOf(page, t("me.personal.name"))).toHaveText(owner.name);
  await expect(valueOf(page, t("me.personal.email"))).toHaveText(owner.email);
});

test("the picker offers the entry with no company (E1)", async ({ page }) => {
  const kim = await someoneWithNoCompany("Kim Dahl", "kim.dahl");
  await signInWithNoCompany(page, kim);
  await page.getByRole("link", { name: t("user-menu.nortfox-id"), exact: true }).click();
  await expect(page).toHaveURL(/\/me$/u);
  await expect(page.getByRole("heading", { level: 1, name: t("me.page.title"), exact: true })).toBeVisible();
  await expect(page.getByRole("banner").getByText(t("me.page.welcome", { name: namesOf(kim.name).firstName }), { exact: true })).toBeVisible();
});

test("a person with no company reaches every section of the spec's own list, each with its title (E2)", async ({ page }) => {
  const liv = await someoneWithNoCompany("Liv Dahl", "liv.dahl");
  await signInWithNoCompany(page, liv);
  const before = await page.title();
  await page.getByRole("link", { name: t("user-menu.nortfox-id"), exact: true }).click();
  // Each from the side menu, and each by its address, as a bookmark opens it.
  for (const { path, name, heading } of SECTIONS) {
    await sideMenu(page).getByRole("link", { name, exact: true }).click();
    for (const by of ["the side menu", "its address"]) {
      if (by === "its address") {
        await page.goto(path);
      }
      await expect(page, `${path} by ${by}`).toHaveURL((url) => url.pathname === path);
      await expect(page.getByRole("heading", { level: 2, name: heading, exact: true }), `${path} by ${by}`).toBeVisible();
      await expect(page, `${path} by ${by}`).toHaveTitle(`${name} | ${t("user-menu.nortfox-id")}`);
    }
  }
  // Another address under /me goes to Personuppgifter, and the picker has the title from before.
  await page.goto("/me/no-section-of-the-page");
  await expect(page).toHaveURL(/\/me$/u);
  await expect(page.getByRole("heading", { level: 2, name: t("me.personal.title"), exact: true })).toBeVisible();
  await page.getByRole("link", { name: t("me.page.back-to-picker"), exact: true }).click();
  await expect(page.getByText(t("companies.none"))).toBeVisible();
  await expect(page).toHaveTitle(before);
});

test("the greeting, the heading, and the side menu exactly the spec's own list in order, with aria-current (E3)", async ({ page }) => {
  const { owner } = world();
  await inTheCompany(page);
  await chooseInUserMenu(page, owner.name, t("user-menu.nortfox-id"));
  await expect(page.getByRole("heading", { level: 1, name: t("me.page.title"), exact: true })).toBeVisible();
  await expect(page.getByRole("banner").getByText(t("me.page.welcome", { name: namesOf(owner.name).firstName }), { exact: true })).toBeVisible();
  const links = sideMenu(page).getByRole("link");
  await expect(links).toHaveText(SECTIONS.map(({ name }) => name));
  const current = sideMenu(page).locator("[aria-current=page]");
  await expect(current).toHaveText([t("me.sections.personal")]);
  for (const { name, heading } of SECTIONS.toReversed()) {
    await links.filter({ hasText: name }).click();
    await expect(page.getByRole("heading", { level: 2, name: heading, exact: true })).toBeFocused();
    await expect(current).toHaveText([name]);
  }
  // Outside the company's frame: its menu and its switcher are gone.
  await expect(page.getByRole("navigation", { name: t("frame.menu") })).toHaveCount(0);
  await expect(page.getByRole("navigation")).toHaveCount(1);
});

test("Tillbaka till the company returns to Startsida (E3)", async ({ page }) => {
  const { alfa, owner } = world();
  await inTheCompany(page);
  await chooseInUserMenu(page, owner.name, t("user-menu.nortfox-id"));
  await page.getByRole("link", { name: t("me.page.back-to-company", { company: alfa.name }), exact: true }).click();
  await expect(page).toHaveURL(/\/$/u);
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  await expect(page.getByRole("button", { name: startOf(alfa.name) })).toBeVisible();
});

test("Tillbaka till Välj företag returns to the picker (E3)", async ({ page }) => {
  await signIn(page, "owner");
  await page.getByRole("link", { name: t("user-menu.nortfox-id"), exact: true }).click();
  await page.getByRole("link", { name: t("me.page.back-to-picker"), exact: true }).click();
  await expect(page).toHaveURL(/\/companies$/u);
  await expect(page.getByRole("heading", { level: 1, name: t("companies.title") })).toBeVisible();
});

test("Logga ut logs out (E3)", async ({ page, baseURL }) => {
  await signIn(page, "owner");
  await page.goto("/me/about");
  await expect(page.getByRole("heading", { level: 2, name: t("me.sections.about"), exact: true })).toBeVisible();
  const session = await sessionOf(page);
  await page.getByRole("button", { name: t("me.page.logout"), exact: true }).click();
  await expect(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
  await expect(page).toHaveURL(/\/login$/u);
  const answer = await fetch(`${String(baseURL)}/v1/session`, { headers: { cookie: `${SESSION_COOKIE}=${session}` } });
  expect(answer.status).toBe(401);
});
