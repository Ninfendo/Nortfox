// SPDX-License-Identifier: AGPL-3.0-only

// The hint in the empty search of the company switcher and of the picker's
// page holds 4.5:1 over the page's own colours, in light and dark (WCAG 2.2,
// 1.4.3; docs/design/rules.md, section 9). A hint has a colour of its own,
// which axe does not check. The people and companies are made up.

import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { setColourScheme } from "../../test/colour-scheme.ts";
import { textContrast } from "../../test/contrast.ts";
import { COMPANY, MY_APPEARANCE, SESSION_IN_COMPANY, companiesPage, fakeClient, meIn } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";

const { t } = translator("sv", sv);

afterEach(async () => {
  await setColourScheme("light");
});

describe("the hint of an empty search", () => {
  it.each([
    ["the switcher", "light"],
    ["the switcher", "dark"],
    ["the picker's page", "light"],
    ["the picker's page", "dark"],
  ] as const)("holds 4.5:1 in %s, in %s", async (place, scheme) => {
    await page.viewport(1280, 800);
    await setColourScheme(scheme);
    await renderApp(
      fakeClient({
        getSession: () => Promise.resolve(SESSION_IN_COMPANY),
        getMe: () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])),
        getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
        listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
        listRecentCompanies: () => Promise.resolve({ companies: [] }),
      }),
      place === "the switcher" ? "/" : "/companies",
    );
    const root = document.documentElement;
    await expect.poll(() => root.classList.contains("style-nova"), { timeout: 10_000 }).toBe(true);
    await expect.poll(() => root.classList.contains("dark")).toBe(scheme === "dark");
    if (place === "the switcher") {
      await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") }).click();
    }
    const search = page.getByPlaceholder(t("companies.search"));
    await expect.element(search).toBeVisible();
    // The popover's fade from nothing has ended.
    await expect.poll(() => document.getAnimations().filter((one) => one.playState === "running").length).toBe(0);
    expect(textContrast(search.element(), "::placeholder")).toBeGreaterThanOrEqual(4.5);
  });
});
