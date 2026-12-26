// SPDX-License-Identifier: AGPL-3.0-only

// "Kräver anslutning" beside an entry of a menu holds 4.5:1 over the page's
// own colours, in light and dark (docs/design/README.md, rule 5; WCAG 2.2,
// 1.4.3), whether the menu was opened by a click or the keyboard's focus is
// on the entry: an entry that cannot be chosen dims its label and its icon,
// not the reason. axe checks no text of such an entry. The people and
// companies are made up.

import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { setColourScheme } from "../../test/colour-scheme.ts";
import { motionEnded, textContrast } from "../../test/contrast.ts";
import { COMPANY, SYSTEM_APPEARANCE, SESSION_IN_COMPANY, companiesPage, fakeClient, meIn } from "../../test/fake-client.ts";
import { goOffline } from "../../test/online.ts";
import { renderApp } from "../../test/render-app.tsx";
import { openUserMenu } from "../../test/user-menu.ts";

const { t } = translator("sv", sv);

/** The app at `path` in the browser's colour scheme, offline once its lists have been read. */
async function offlineAt(path: "/" | "/companies", scheme: "light" | "dark"): Promise<void> {
  await page.viewport(1280, 800);
  await setColourScheme(scheme);
  await renderApp(
    fakeClient({
      getSession: () => Promise.resolve(SESSION_IN_COMPANY),
      getMe: () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])),
      getMyAppearance: () => Promise.resolve(SYSTEM_APPEARANCE),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
    }),
    path,
  );
  const root = document.documentElement;
  await expect.poll(() => root.classList.contains("style-nova"), { timeout: 10_000 }).toBe(true);
  await expect.poll(() => root.classList.contains("dark")).toBe(scheme === "dark");
  await expect.element(page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") })).toBeVisible();
  goOffline();
}

/** Each visible reason in the menu that is open, by its entry's name, whose contrast is under 4.5:1, once nothing moves. */
async function faint(): Promise<readonly string[]> {
  await motionEnded();
  const reasons = [...document.querySelectorAll("[role=menu] [aria-hidden]")].filter((part) => part.textContent === t("outside.needs-connection"));
  expect(reasons.length).toBeGreaterThan(0);
  return reasons.map((reason) => [reason.closest("[role^=menuitem]")?.textContent ?? "", textContrast(reason)] as const).flatMap(([entry, contrast]) => (contrast < 4.5 ? [`${entry}: ${contrast.toFixed(2)}`] : []));
}

afterEach(async () => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
  await setColourScheme("light");
});

describe("the reason of an entry that waits for the connection", () => {
  it.each(["light", "dark"] as const)("holds 4.5:1 in the user menu, in %s, after a click and with the keyboard's focus on the entry", async (scheme) => {
    await offlineAt("/", scheme);
    await openUserMenu();
    await page.getByRole("menuitem", { name: new RegExp(`^${t("user-menu.language")}`, "u") }).click();
    await expect.element(page.getByRole("menuitemradio", { name: t("language.en") })).toBeVisible();
    expect(await faint()).toEqual([]);
    for (const entry of [page.getByRole("menuitemradio", { name: t("language.sv") }), page.getByRole("menuitemradio", { name: t("language.en") })]) {
      await userEvent.keyboard("{ArrowDown}");
      await expect.element(entry).toHaveFocus();
      expect(await faint()).toEqual([]);
    }
    await userEvent.keyboard("{End}");
    await expect.element(page.getByRole("menuitem", { name: t("session.logout") })).toHaveFocus();
    expect(await faint()).toEqual([]);
  });

  it.each(["light", "dark"] as const)("holds 4.5:1 in the menu of the company picker's row, in %s, after a click and with the keyboard's focus on the entry", async (scheme) => {
    await offlineAt("/companies", scheme);
    await page.getByRole("button", { name: t("companies.row-menu", { company: COMPANY.name }) }).click();
    const entry = page.getByRole("menuitem", { name: t("companies.leave") });
    await expect.element(entry).toBeVisible();
    expect(await faint()).toEqual([]);
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(entry).toHaveFocus();
    expect(await faint()).toEqual([]);
  });
});
