// SPDX-License-Identifier: AGPL-3.0-only

// The requests of the company picker's page and of the frame, through Caddy
// (issue #13, I38's half; plan 2.12 and 2.16; D23): every request goes to
// the install's own origin, the fonts, the styles and the code too, and the
// page comes with the CSP of D23. The login page's half is login.spec.ts's,
// and slice 2d's part 6 runs its own pages. The fixture fails each test on a
// request to another origin and on a violation of the CSP (G1).

import { sv, translator } from "@nortfox/i18n";
import { expect, test } from "./support/fixture.ts";
import { chooseInUserMenu, startOf } from "./support/frame.ts";
import { signIn, world } from "./support/people.ts";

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
  // The frame's own parts: the switcher's lists, the user menu and Kortkommandon.
  await page.getByRole("button", { name: startOf(alfa.name) }).click();
  await expect(page.getByRole("option", { name: startOf(beta.name) }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await chooseInUserMenu(page, owner.name, t("user-menu.shortcuts"));
  await expect(page.getByRole("dialog", { name: t("shortcuts.title") })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.waitForLoadState("networkidle");
  expect(picker).toBeGreaterThan(3);
  expect(requests.length).toBeGreaterThan(picker);
  expect(requests.filter((url) => new URL(url).origin !== site)).toEqual([]);
  // The page itself, as Caddy serves it at each of the two addresses.
  for (const path of ["/companies", "/"]) {
    const answer = await page.request.get(path);
    expect(answer.headers()["content-security-policy"], path).toBe(CSP);
  }
});
