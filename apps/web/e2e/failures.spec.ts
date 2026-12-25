// SPDX-License-Identifier: AGPL-3.0-only

// The failures in the frame, through Caddy (issue #13, I30; plan 2.9;
// docs/design/rules.md, section 5). Offline, through Playwright's
// setOffline: one bar under the top bar, and the switcher's rows and "Alla
// företag" show "Kräver anslutning"; the bar goes once the browser is
// online again. A page whose file the browser does not have yet says
// "Kräver anslutning" while the browser is offline, with no reload, and
// shows once it is online again. A 500 that the test's route answers for
// one call, getMe: the server-failed look with "Försök igen" and "Kopiera
// fel-ID", and "Försök igen" reads again.
// app/failures.browser.test.tsx covers the 403 and the timeout.

import { sv, translator } from "@nortfox/i18n";
import { expect, test } from "./support/fixture.ts";
import { startOf } from "./support/frame.ts";
import { signIn, world } from "./support/people.ts";

const { t } = translator("sv", sv);

test("shows the offline bar under the top bar, and Kräver anslutning on the switcher's rows (I30)", async ({ page, context }) => {
  const { alfa, beta } = world();
  await signIn(page, "owner");
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(alfa.name) }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  // The switcher's lists are read while online, so its rows show offline.
  const switcher = page.getByRole("button", { name: startOf(alfa.name) });
  await switcher.click();
  await expect(page.getByRole("option", { name: startOf(beta.name) }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await context.setOffline(true);
  const bar = page.getByText(t("frame.offline"));
  await expect(bar).toBeVisible();
  const header = await page.locator("header").boundingBox();
  const shown = await page.locator("[data-look=offline]").boundingBox();
  expect(shown?.y).toBe((header?.y ?? 0) + (header?.height ?? 0));
  await switcher.click();
  const row = page.getByRole("option", { name: startOf(beta.name) }).first();
  await expect(row).toHaveAttribute("aria-disabled", "true");
  await expect(row).toHaveAccessibleDescription(t("outside.needs-connection"));
  await expect(row.getByText(t("outside.needs-connection"))).toBeVisible();
  await page.keyboard.press("Escape");
  await context.setOffline(false);
  await expect(bar).toBeHidden();
});

test("keeps the frame offline when Alla företag is clicked, and after Back shows the picker's page, whose file cannot load then, once it is online again, with no reload (I30)", async ({ page, context }) => {
  const { alfa } = world();
  await signIn(page, "owner");
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(alfa.name) }).click();
  const start = page.getByRole("heading", { level: 1, name: t("start.title") });
  await expect(start).toBeVisible();
  // A new page load in the company has loaded the frame's file and not the picker's, which the browser's cache would give.
  await (await context.newCDPSession(page)).send("Network.clearBrowserCache");
  await page.reload();
  await expect(start).toBeVisible();
  let loads = 0;
  page.on("load", () => {
    loads += 1;
  });
  await context.setOffline(true);
  await expect(page.getByText(t("frame.offline"))).toBeVisible();
  await page.getByRole("button", { name: startOf(alfa.name) }).click();
  const all = page.getByRole("link", { name: t("companies.all") });
  await expect(all).toHaveAttribute("aria-disabled", "true");
  await expect(all.getByText(t("outside.needs-connection"))).toBeVisible();
  await all.click({ force: true });
  await expect(page).toHaveURL(/\/$/);
  await page.keyboard.press("Escape");
  await expect(start).toBeVisible();
  // The browser's Back goes to the picker's page all the same, and the page's file waits for the connection.
  const asked = page.waitForEvent("requestfailed", (request) => /\/assets\/companies-page-[^/]+\.js$/u.test(request.url()));
  await page.goBack();
  await asked;
  await expect(page).toHaveURL(/\/companies$/);
  await expect(page.locator("[data-slot=page-loading]").getByText(t("outside.needs-connection"))).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByRole("heading", { level: 1, name: t("companies.title") })).toBeVisible();
  expect(loads).toBe(0);
});

test("shows the server-failed look for a 500 of one call, with Kopiera fel-ID, and Försök igen reads again (I30)", async ({ page }) => {
  const { alfa } = world();
  await signIn(page, "owner");
  const errorId = "0c0ffee0-0000-4000-8000-0000000000e3";
  let failed = 0;
  await page.route(
    (url) => url.pathname === "/v1/me",
    async (route) => {
      if (failed === 0) {
        failed += 1;
        await route.fulfill({
          status: 500,
          contentType: "application/problem+json",
          body: JSON.stringify({ type: "about:blank", title: "Internal Server Error", status: 500, detail: "Made up.", code: "internal-error", errorId }),
        });
        return;
      }
      await route.continue();
    },
  );
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(alfa.name) }).click();
  const look = page.getByRole("alert").filter({ hasText: t("frame.me-failed") });
  await expect(look).toBeVisible();
  await expect(look.getByRole("button", { name: t("outside.copy-error-id") })).toBeVisible();
  await look.getByRole("button", { name: t("outside.retry") }).click();
  await expect(look).toBeHidden();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  expect(failed).toBe(1);
});
