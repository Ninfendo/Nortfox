// SPDX-License-Identifier: AGPL-3.0-only

// axe on the company picker's page and the frame, through Caddy (issue #13,
// I35's half; plan 2.18; D55), in light and in dark: the browser's dark
// setting comes from Playwright's colorScheme, which the picker's page
// follows, and so does the frame of a person who has saved Läge System
// (support/appearance.ts). The frame is checked as it shows,
// with the user menu open, with Kortkommandon open, and with the company
// switcher open, with its rows and with none, as when it opens first while
// the browser is offline; and so is the server-failed look in the frame and
// in Kortkommandon, whose person's values the page could not read, and the
// warning before the idle sign-out in each of its looks (U1), whose time
// comes as the spec moves the page's own clock on: the server's stays as it
// is. The login page's run is login.spec.ts's, the side panel's and Mitt
// utseende's is appearance.spec.ts's, and part 6's pages have their own. The
// sections of Hantera NortFox ID are checked at 320 and at 1280 px, with
// "Avsnitt" open too, and so is what a section opens, such as the rows of
// Personuppgifter and its dialogs, with what it says of empty fields (issue
// #148, X7).

import AxeBuilder from "@axe-core/playwright";
import type { Company } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import type { Page } from "@playwright/test";
import { resetAppearance, saveAppearance } from "./support/appearance.ts";
import { expect, test } from "./support/fixture.ts";
import { chooseInUserMenu, startOf, userMenuButton } from "./support/frame.ts";
import { motionEnded } from "./support/motion.ts";
import { OPENED } from "./support/openings.ts";
import { expectNoAxeViolations } from "./support/pages.ts";
import { sessionOf, signIn, world } from "./support/people.ts";
import { offerBankId } from "./support/personal.ts";
import { PROFILE_SECTIONS, sectionSelect, showsSection } from "./support/profile.ts";
import { Jar, SESSION_COOKIE } from "./support/stack.ts";

const { t } = translator("sv", sv);

/**
 * What axe finds on the page, by the tags of WCAG 2.2 AA, each as its rule
 * and its nodes, once the page's animations have ended: a menu or a
 * dialog fades in, and axe would read its colours half way.
 */
async function violations(page: Page): Promise<string[]> {
  await motionEnded(page);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  return results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`);
}

/** Chooses the company on the picker's page, and has the person's look follow the browser's scheme, which the frame shows then. */
async function frameThatFollows(page: Page, company: Company): Promise<void> {
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(company.name) }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  await saveAppearance(page, { mode: "system" });
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
}

/** Waits until the page shows the default look in the mode of the browser's scheme. */
async function lookIn(page: Page, scheme: "light" | "dark"): Promise<void> {
  await page.waitForFunction((dark) => document.documentElement.classList.contains("style-nova") && document.documentElement.classList.contains("dark") === dark, scheme === "dark");
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`in ${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test(`has no violation that axe finds on the company picker's page (I35, ${scheme})`, async ({ page }) => {
      const { alfa } = world();
      await signIn(page, "owner");
      await expect(page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(alfa.name) })).toBeVisible();
      await lookIn(page, scheme);
      await page.waitForLoadState("networkidle");
      expect(await violations(page)).toEqual([]);
    });

    test(`has no violation that axe finds in the frame, its user menu and Kortkommandon (I35, ${scheme})`, async ({ page }) => {
      const { alfa, owner } = world();
      await signIn(page, "owner");
      await frameThatFollows(page, alfa);
      // The person's own look, once it has been read: until then the frame shows the default one, in the same scheme.
      await page.waitForLoadState("networkidle");
      await lookIn(page, scheme);
      expect(await violations(page)).toEqual([]);
      await userMenuButton(page, owner.name).click();
      await expect(page.getByRole("menu")).toBeVisible();
      expect(await violations(page)).toEqual([]);
      await page.keyboard.press("Escape");
      await chooseInUserMenu(page, owner.name, t("user-menu.shortcuts"));
      await expect(page.getByRole("dialog", { name: t("shortcuts.title") })).toBeVisible();
      await expect(page.getByRole("switch", { name: t("shortcuts.single-key") })).toBeVisible();
      expect(await violations(page)).toEqual([]);
      await resetAppearance(page);
    });

    test(`has no violation that axe finds in the company switcher, with its rows and with none while the browser is offline (I35, ${scheme})`, async ({ page, context }) => {
      const { alfa } = world();
      await signIn(page, "owner");
      await frameThatFollows(page, alfa);
      await page.waitForLoadState("networkidle");
      await lookIn(page, scheme);
      // The frame has read no list yet: the switcher's first opening does.
      await context.setOffline(true);
      const switcher = page.getByRole("button", { name: startOf(alfa.name) });
      await switcher.click();
      const popover = page.getByRole("dialog", { name: t("companies.switch") });
      await expect(popover.getByRole("status")).toHaveText(t("outside.needs-connection"));
      expect(await violations(page)).toEqual([]);
      await context.setOffline(false);
      await expect(popover.getByRole("option").first()).toBeVisible();
      expect(await violations(page)).toEqual([]);
      await resetAppearance(page);
    });

    test(`has no violation that axe finds in the server-failed look, with Kopiera fel-ID, in the frame and in Kortkommandon (I35, ${scheme})`, async ({ page }) => {
      const { alfa, owner } = world();
      await signIn(page, "owner");
      // getMe and getMyAppearance answer a 500 with an error id, as the server does (S2).
      await page.route(
        (url) => url.pathname === "/v1/me" || url.pathname === "/v1/me/appearance",
        (route) =>
          route.fulfill({
            status: 500,
            contentType: "application/problem+json",
            body: JSON.stringify({ type: "about:blank", title: "Internal Server Error", status: 500, detail: "Made up.", code: "internal-error", errorId: "0c0ffee0-0000-4000-8000-0000000000e7" }),
          }),
      );
      await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(alfa.name) }).click();
      const look = page.getByRole("alert").filter({ hasText: t("frame.me-failed") });
      await expect(look.getByRole("button", { name: t("outside.copy-error-id") })).toBeVisible();
      await lookIn(page, scheme);
      await page.waitForLoadState("networkidle");
      expect(await violations(page)).toEqual([]);
      await chooseInUserMenu(page, owner.name, t("user-menu.shortcuts"));
      const dialog = page.getByRole("dialog", { name: t("shortcuts.title") });
      await expect(dialog.getByRole("alert").getByRole("button", { name: t("outside.copy-error-id") })).toBeVisible();
      expect(await violations(page)).toEqual([]);
    });

    test(`has no violation that axe finds in the warning before the idle sign-out, as it opens, when Fortsätt fails and while the browser is offline; Fortsätt then keeps the session (I35, U1, ${scheme})`, async ({ page, context }) => {
      const { alfa } = world();
      await page.clock.install();
      await signIn(page, "owner");
      await frameThatFollows(page, alfa);
      await page.waitForLoadState("networkidle");
      await lookIn(page, scheme);
      // The page ends the session a minute before its idle time has passed, and warns two minutes before that.
      const { idleTimeout } = await new Jar({ [SESSION_COOKIE]: await sessionOf(page) }).client().getSession();
      await page.clock.fastForward((idleTimeout - 3) * 60_000);
      const warning = page.getByRole("alertdialog", { name: t("idle.title") });
      const goOn = warning.getByRole("button", { name: t("idle.continue") });
      await expect(goOn).toBeFocused();
      expect(await violations(page)).toEqual([]);
      // getSession answers a 500 with an error id, and then a 503, whose look has no button.
      const problems = [
        { type: "about:blank", title: "Internal Server Error", status: 500, detail: "Made up.", code: "internal-error", errorId: "0c0ffee0-0000-4000-8000-0000000000e7" },
        { type: "about:blank", title: "Service Unavailable", status: 503, detail: "Made up.", code: "server-busy" },
      ];
      const isSession = (url: URL) => url.pathname === "/v1/session";
      let passed = 0;
      await page.route(isSession, (route) => {
        const problem = problems.shift();
        if (problem === undefined) {
          passed += 1;
          return route.continue();
        }
        return route.fulfill({ status: problem.status, contentType: "application/problem+json", body: JSON.stringify(problem) });
      });
      await page.keyboard.press("Enter");
      await expect(warning.getByRole("alert").getByRole("button", { name: t("outside.copy-error-id") })).toBeVisible();
      expect(await violations(page)).toEqual([]);
      await warning.getByRole("button", { name: t("outside.retry") }).click();
      await expect(warning.locator("[data-look=warning]")).toBeVisible();
      await expect(goOn).toBeFocused();
      expect(await violations(page)).toEqual([]);
      await context.setOffline(true);
      await expect(warning.getByText(t("idle.offline"))).toBeVisible();
      expect(await violations(page)).toEqual([]);
      await context.setOffline(false);
      await expect(warning.getByText(t("idle.offline"))).toBeHidden();
      expect(problems).toEqual([]);
      expect(passed).toBe(0);
      await page.keyboard.press("Enter");
      await expect(warning).toBeHidden();
      await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
      expect(passed).toBe(1);
      await resetAppearance(page);
    });
  });
}

// A test for each width, and one for each section that opens something, so none comes near the 30 seconds that a test has.
for (const width of [320, 1280]) {
  test(`axe finds nothing on each section of Hantera NortFox ID, in light and dark, at ${String(width)} px, with the four tags (X7)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await signIn(page, "owner");
    for (const section of PROFILE_SECTIONS) {
      await page.goto(section.path);
      await showsSection(page, section);
      await expectNoAxeViolations(page);
    }
    if (width === 320) {
      await sectionSelect(page).click();
      await expect(page.getByRole("option")).toHaveText(PROFILE_SECTIONS.map(({ name }) => name));
      await expectNoAxeViolations(page);
    }
  });

  for (const { section, openings } of OPENED) {
    test(`axe finds nothing on what ${section} opens, in light and dark, at ${String(width)} px, with the four tags (X7)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await signIn(page, "owner");
      await offerBankId(page);
      for (const { path, open } of openings) {
        await page.goto(path);
        await open(page);
        await expectNoAxeViolations(page);
      }
    });
  }
}
