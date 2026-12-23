// SPDX-License-Identifier: AGPL-3.0-only

// The failures in the frame, through Caddy (issue #13, I30; plan 2.9;
// docs/design/rules.md, section 5). Offline, through Playwright's
// setOffline: one bar under the top bar, and the switcher's rows say
// "Kräver anslutning"; the bar goes once the browser is online again. A 500
// that the test's route answers for one call, getMe: the server-failed look
// with "Försök igen" and "Kopiera fel-ID", and "Försök igen" reads again.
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
  await page.keyboard.press("Escape");
  await context.setOffline(false);
  await expect(bar).toBeHidden();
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
