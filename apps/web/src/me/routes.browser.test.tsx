// SPDX-License-Identifier: AGPL-3.0-only

// The routes of Hantera NortFox ID (issue #148, E2's half; docs/design/
// screens/profile.md, The page): each section of the issue that is built
// shows at its own address, with a company and with none, and sets the
// document's title; any other address under /me, a section's not yet built
// among them, goes to Personuppgifter; a signed-out visit shows the login
// page and keeps nothing; a signed-in one never goes to the company picker;
// and the title that stood before comes back when the person leaves. The
// test writes the sections of the issue itself, so a section that falls out
// of the app's own list fails it. The people and companies are made up.

import type { Operations } from "@nortfox/client";
import { sv } from "@nortfox/i18n";
import { meEn, meSv } from "@nortfox/i18n/me";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { SESSION, SESSION_IN_COMPANY, SIGNED_OUT, NO_METHODS } from "../../test/fake-client.ts";
import { expectNowhere } from "../../test/nowhere.ts";
import { BESIDE_THE_PROFILE, ME_TEXTS, profileClient } from "../../test/profile.ts";
import { renderApp, renderAppInHistory } from "../../test/render-app.tsx";
import { chooseInUserMenu } from "../../test/user-menu.ts";

const { t } = ME_TEXTS.sv;

/**
 * The issue's sections that are built, as literals: the address, the key of
 * the name in the side menu, and the key of the heading. Säkerhet
 * (/me/security) comes with the part that builds it, which adds its line
 * here. Data och integritet (/me/privacy) and Avtal och villkor (/me/terms)
 * are there when the operator has set their addresses, which no test here
 * does: operator-links.browser.test.tsx has them.
 */
const SECTIONS = [
  ["/me", "me.sections.personal", "me.personal.title"],
  ["/me/activity", "me.sections.activity", "me.sections.activity"],
  ["/me/about", "me.sections.about", "me.sections.about"],
] as const;

/** The calls of the sections. */
const CALLS: Partial<Operations> = { listMyActivity: () => Promise.resolve({ events: [] }) };

/** The title that index.html gives the document. */
const TITLE = t("app.name");

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(() => {
  vi.restoreAllMocks();
  document.title = TITLE;
  document.documentElement.lang = "sv";
});

describe("the routes of /me", () => {
  const visits = SECTIONS.flatMap(([path, label, heading]) => [
    { path, label, heading, session: SESSION_IN_COMPANY, where: "in a company" },
    { path, label, heading, session: SESSION, where: "with no company" },
  ]);

  it.each(visits)("each route of the test's own list shows with and without a company, and sets its title: $path, $where (E2)", async ({ path, label, heading, session }) => {
    document.title = TITLE;
    const app = await renderApp(profileClient(session, CALLS), path);
    await expect.element(page.getByRole("heading", { level: 2, name: meSv[heading], exact: true })).toBeVisible();
    expect(app.location()).toBe(path);
    expect(document.title).toBe(`${meSv[label]} | Hantera NortFox ID`);
  });

  it("sets the title in the person's language", async () => {
    await renderApp(profileClient({ ...SESSION, user: { ...SESSION.user, language: "en" } }, CALLS), "/me/activity");
    await expect.element(page.getByRole("heading", { level: 2, name: meEn["me.sections.activity"], exact: true })).toBeVisible();
    expect(document.title).toBe(`${meEn["me.sections.activity"]} | Manage NortFox ID`);
  });

  it.each(["/me/security", "/me/privacy", "/me/terms", "/me/oidc/google/callback", "/me/none", "/me/activity/more", "/me/%FF"])(
    "another path under /me, a section's path not yet in the list and the two whose link is not set among them, goes to /me in place of its own address: %s",
    async (path) => {
      const length = history.length;
      const app = await renderAppInHistory(profileClient(SESSION_IN_COMPANY), path);
      await expect.element(page.getByRole("heading", { level: 2, name: t("me.personal.title"), exact: true })).toBeVisible();
      expect(app.location()).toBe("/me");
      expect(location.pathname).toBe("/me");
      expect(history.length).toBe(length);
    },
  );

  it.each(SECTIONS.map(([path]) => path))("a signed-out visit shows the login page and keeps nothing: %s", async (path) => {
    const value = "made-up-value-of-an-address";
    const app = await renderAppInHistory(profileClient(SESSION, { getSession: () => Promise.reject(SIGNED_OUT()), getLoginMethods: () => Promise.resolve(NO_METHODS) }), `${path}?code=${value}`);
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    expect(app.location()).toBe("/login");
    expect(location.href).not.toContain(value);
    await expectNowhere(value);
    expect(document.title).not.toContain("NortFox ID");
  });

  it.each([...SECTIONS.map(([path]) => path), "/me/none"])("a signed-in visit never goes to the picker, whose lists it would read: %s", async (path) => {
    // The client has no listCompanies and no listRecentCompanies, so a picker that shows for a moment fails the test.
    const app = await renderApp(profileClient(SESSION, CALLS), path);
    await expect.element(page.getByRole("heading", { level: 1, name: t("me.page.title") })).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(app.location()).toBe(path === "/me/none" ? "/me" : path);
    expect(page.getByRole("heading", { name: sv["companies.title"] }).elements()).toEqual([]);
  });

  it("leaving /me gives the old title back, also after a move between its sections", async () => {
    document.title = TITLE;
    const app = await renderApp(profileClient(SESSION_IN_COMPANY, { ...CALLS, ...BESIDE_THE_PROFILE }), "/");
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    await chooseInUserMenu(t("user-menu.nortfox-id"));
    await expect.element(page.getByRole("heading", { level: 2, name: t("me.personal.title"), exact: true })).toBeVisible();
    expect(document.title).toBe("Personuppgifter | Hantera NortFox ID");
    await page.getByRole("link", { name: t("me.sections.about") }).click();
    await expect.poll(() => document.title).toBe("Om NortFox ID | Hantera NortFox ID");
    await page.getByRole("link", { name: t("me.page.back-to-company", { company: "Testbolaget Lambda AB" }) }).click();
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    expect(app.location()).toBe("/");
    expect(document.title).toBe(TITLE);
  });
});
