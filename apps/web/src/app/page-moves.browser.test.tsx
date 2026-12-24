// SPDX-License-Identifier: AGPL-3.0-only

// A move inside the app to a page whose file has not come (docs/design/
// rules.md, section 5; issue #13, I31): "Alla företag" in the switcher
// leaves the frame at once, and the company picker's page is busy, shows
// nothing for 300 ms and then a skeleton, or "Kräver anslutning" while the
// browser is offline, as a page does that starts at its address. React
// would else hold the move back, and the click would seem to do nothing.
// The page keeps a file once it has come, so this file has one test;
// page-loading.browser.test.tsx has the other way, to the frame. The people
// and companies are made up.

import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { COMPANY, MY_APPEARANCE, SESSION_IN_COMPANY, companiesPage, deferred, fakeClient, meIn } from "../../test/fake-client.ts";
import { goOffline, goOnline } from "../../test/online.ts";
import { renderApp } from "../../test/render-app.tsx";
import { SKELETON_AFTER_MS } from "./loading.tsx";
import { pageFiles } from "./router.tsx";

const { t } = translator("sv", sv);

const { companies } = pageFiles;

afterEach(() => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
  pageFiles.companies = companies;
});

describe("a move to a page whose file comes", () => {
  it("leaves the frame at once for Alla företag: busy, a skeleton after 300 ms, Kräver anslutning while offline, and then the company picker", async () => {
    await page.viewport(1280, 800);
    const file = deferred<Awaited<ReturnType<typeof companies>>>();
    const asked = vi.fn(() => file.promise);
    pageFiles.companies = asked;
    const app = await renderApp(
      fakeClient({
        getSession: () => Promise.resolve(SESSION_IN_COMPANY),
        getMe: () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])),
        getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
        listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
        listRecentCompanies: () => Promise.resolve({ companies: [] }),
      }),
      "/",
    );
    const start = page.getByRole("heading", { level: 1, name: t("start.title") });
    await expect.element(start).toBeVisible();
    expect(asked).not.toHaveBeenCalled();
    await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") }).click();
    await page.getByRole("link", { name: t("companies.all") }).click();
    const area = () => document.querySelector("[data-slot=page-loading][aria-busy=true]");
    const skeleton = () => area()?.querySelector("[data-slot=loading]") ?? null;
    await expect.poll(area).not.toBeNull();
    expect(asked).toHaveBeenCalledTimes(1);
    expect(app.location()).toBe("/companies");
    // The frame and its popover are gone.
    expect(start.elements()).toEqual([]);
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    await expect.poll(skeleton, { timeout: SKELETON_AFTER_MS + 2000 }).not.toBeNull();
    goOffline();
    const words = page.getByText(t("outside.needs-connection"));
    await expect.element(words).toBeVisible();
    expect(area()).toBeNull();
    goOnline();
    await expect.poll(skeleton).not.toBeNull();
    expect(words.elements()).toEqual([]);
    file.resolve(await companies());
    await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toBeVisible();
    expect(document.querySelector("[data-slot=page-loading]")).toBeNull();
  });
});
