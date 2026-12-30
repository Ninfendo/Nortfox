// SPDX-License-Identifier: AGPL-3.0-only

// The requests of the company picker's page and of the frame, with the side
// panel "Utseende" and "Mitt utseende", through Caddy (issue #13, I38's
// half; plan 2.12 and 2.16; D23): every request goes to the install's own
// origin, the fonts, the styles and the code too, and the page comes with
// the CSP of D23. The login page's half is login.spec.ts's, each font's and
// each style's appearance.spec.ts's, and slice 2d's part 6 runs its own
// pages. The sections of Hantera NortFox ID have a test of their own here,
// and so has what each of them opens (issue #148, X8). The fixture fails each test on a request to another
// origin and on a violation of the CSP (G1).

import { sv, translator } from "@nortfox/i18n";
import { expect, test } from "./support/fixture.ts";
import { chooseInUserMenu, startOf } from "./support/frame.ts";
import { LINK_PAGE } from "./support/linked-accounts.ts";
import { OPENED } from "./support/openings.ts";
import { signIn, world } from "./support/people.ts";
import { offerBankId } from "./support/personal.ts";
import { PROFILE_SECTIONS, showsSection, sideMenu } from "./support/profile.ts";
import { APPEARANCE_PATH, panel, setting } from "./support/switcher.ts";

const { t } = translator("sv", sv);

/** D23: everything from the install's own origin, nothing that frames the page. */
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

test("makes every request of the picker and the frame to the install's own origin, and serves the page with D23's CSP (I38)", async ({ page, baseURL }) => {
  const { alfa, beta, owner } = world();
  const site = new URL(String(baseURL)).origin;
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await signIn(page, "owner");
  await expect(page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(alfa.name) })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const picker = requests.length;
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(alfa.name) }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  // The frame's own parts: the switcher's lists, the user menu, Kortkommandon, the side panel and Mitt utseende.
  await page.getByRole("button", { name: startOf(alfa.name) }).click();
  await expect(page.getByRole("option", { name: startOf(beta.name) }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await chooseInUserMenu(page, owner.name, t("user-menu.shortcuts"));
  await expect(page.getByRole("dialog", { name: t("shortcuts.title") })).toBeVisible();
  await page.keyboard.press("Escape");
  await chooseInUserMenu(page, owner.name, t("appearance.title"));
  await expect(setting(page, t("appearance.setting.mode"))).toBeVisible();
  await page.getByRole("link", { name: t("appearance.open-as-page") }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("appearance.page-title") })).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
  await expect(setting(page, t("appearance.setting.mode"))).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(picker).toBeGreaterThan(3);
  expect(requests.length).toBeGreaterThan(picker);
  expect(requests.filter((url) => new URL(url).origin !== site)).toEqual([]);
  // The page itself, as Caddy serves it at each address.
  for (const path of ["/companies", "/", APPEARANCE_PATH, "/me", "/me/security", "/me/activity", "/me/privacy", "/me/terms", "/me/about", LINK_PAGE]) {
    const answer = await page.request.get(path);
    expect(answer.headers()["content-security-policy"], path).toBe(CSP);
  }
});

test("every profile page asks only the install (X8)", async ({ page, baseURL }) => {
  const site = new URL(String(baseURL)).origin;
  await signIn(page, "owner");
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.getByRole("link", { name: t("user-menu.nortfox-id"), exact: true }).click();
  // Each section from the side menu, and then by its address, which loads its code and its words again.
  for (const section of PROFILE_SECTIONS) {
    const before = requests.length;
    await sideMenu(page).getByRole("link", { name: section.name, exact: true }).click();
    await showsSection(page, section);
    const answer = await page.goto(section.path);
    expect(answer?.headers()["content-security-policy"], section.path).toBe(CSP);
    await showsSection(page, section);
    await page.waitForLoadState("networkidle");
    expect(requests.length, section.path).toBeGreaterThan(before + 3);
  }
  expect(requests.filter((url) => new URL(url).origin !== site)).toEqual([]);
});

for (const { section, openings } of OPENED) {
  test(`what ${section} opens asks only the install (X8)`, async ({ page, baseURL }) => {
    const site = new URL(String(baseURL)).origin;
    await signIn(page, "owner");
    await offerBankId(page);
    const requests: string[] = [];
    page.on("request", (request) => requests.push(request.url()));
    for (const { what, path, open } of openings) {
      const before = requests.length;
      await page.goto(path);
      await open(page);
      await page.waitForLoadState("networkidle");
      expect(requests.length, what).toBeGreaterThan(before + 3);
    }
    expect(requests.filter((url) => new URL(url).origin !== site)).toEqual([]);
  });
}
