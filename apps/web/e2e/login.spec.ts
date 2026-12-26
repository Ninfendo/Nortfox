// SPDX-License-Identifier: AGPL-3.0-only

// The login page through Caddy (issue #13: I1's and I28's halves, I35's and
// I38's halves; slice 2d, part 3b). The person that the compose test set up
// signs in with the password and a TOTP code, and gets the company
// picker's page; "Logga ut från NortFox" shows the login page, and the old
// session cookie gets 401 on the next call. Every request of the page goes
// to the install's own origin, and axe finds no violation on the login page,
// in light and in dark, also in its server-failed look: the page follows
// the browser's dark setting (D55).
// The fixture fails each test on a request that the app must not make and
// on a violation of the CSP. The texts come from the catalogue.

import AxeBuilder from "@axe-core/playwright";
import { sv, translator } from "@nortfox/i18n";
import { expect, test } from "./support/fixture.ts";
import { noticeLink } from "./support/operator.ts";
import { freshCode, remember } from "./support/people.ts";
import { person } from "./support/person.ts";

const { t } = translator("sv", sv);

test("signs in with the password and a TOTP code through Caddy, and a logout ends the session (I1, I28)", async ({ page, baseURL }) => {
  const signer = person();
  const { email, password } = signer;
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel(t("login.identifier")).fill(email);
  await page.getByLabel(t("login.password"), { exact: true }).fill(password);
  await page.getByRole("button", { name: t("login.submit") }).click();
  // A step that no sign-in has used, and that the server takes now: the global setup may have used the next one.
  const fresh = await freshCode(signer);
  await page.getByLabel(t("login.code")).fill(fresh.code);
  await page.getByRole("button", { name: t("login.submit") }).click();
  await expect(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
  await expect(page).toHaveURL(/\/companies$/);
  remember("owner", { totpStepUsed: fresh.step });

  const session = (await page.context().cookies()).find((cookie) => cookie.name === "__Host-nortfox-session");
  expect(session).toBeDefined();
  await page.getByRole("button", { name: t("session.logout") }).click();
  await expect(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
  const answer = await fetch(`${String(baseURL)}/v1/session`, { headers: { cookie: `${String(session?.name)}=${String(session?.value)}` } });
  expect(answer.status).toBe(401);
});

test("makes every request of the login page to the install's own origin (I38)", async ({ page, baseURL }) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.goto("/login");
  await expect(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
  // The link to the operator's site, which nobody has pressed (issue #245).
  await expect(noticeLink(page)).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(requests.length).toBeGreaterThan(3);
  expect(requests.filter((url) => new URL(url).origin !== new URL(String(baseURL)).origin)).toEqual([]);
});

for (const scheme of ["light", "dark"] as const) {
  test.describe(`in ${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test(`has no violation that axe finds on the login page (I35, ${scheme})`, async ({ page }) => {
      await page.goto("/login");
      await expect(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
      await expect(noticeLink(page)).toBeVisible();
      // The default look follows the browser's scheme (D55).
      await page.waitForFunction((dark) => document.documentElement.classList.contains("style-nova") && document.documentElement.classList.contains("dark") === dark, scheme === "dark");
      await page.waitForLoadState("networkidle");
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
      expect(results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`)).toEqual([]);
    });

    test(`has no violation that axe finds in the login page's server-failed look, with Kopiera fel-ID (I35, ${scheme})`, async ({ page }) => {
      // The password's call answers a 500 with an error id, as the server does (S2).
      await page.route(
        (url) => url.pathname === "/v1/auth/password",
        (route) =>
          route.fulfill({
            status: 500,
            contentType: "application/problem+json",
            body: JSON.stringify({ type: "about:blank", title: "Internal Server Error", status: 500, detail: "Made up.", code: "internal-error", errorId: "0c0ffee0-0000-4000-8000-0000000000e6" }),
          }),
      );
      await page.goto("/login");
      await page.getByLabel(t("login.identifier")).fill("nobody@example.com");
      await page.getByLabel(t("login.password"), { exact: true }).fill("made-up password of the test");
      await page.getByRole("button", { name: t("login.submit") }).click();
      await expect(page.getByRole("alert").filter({ hasText: t("outside.server-failed") }).getByRole("button", { name: t("outside.copy-error-id") })).toBeVisible();
      await expect(noticeLink(page)).toBeVisible();
      await page.waitForFunction((dark) => document.documentElement.classList.contains("style-nova") && document.documentElement.classList.contains("dark") === dark, scheme === "dark");
      await page.waitForLoadState("networkidle");
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
      expect(results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`)).toEqual([]);
    });
  });
}
