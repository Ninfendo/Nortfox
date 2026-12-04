// SPDX-License-Identifier: AGPL-3.0-only

// The app starts from the session (plan 2.1): signed out, the login page;
// signed in with no company, the company picker's page; with a company,
// Startsida. The company is not in the address: the session holds it. Until
// slice 2d's part 4, the picker's page and Startsida hold their headings and
// the logout. The root applies the default look at start (D8).

import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { NO_METHODS, SESSION, SESSION_IN_COMPANY, SIGNED_OUT, fakeClient, refusal } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";

const { t } = translator("sv", sv);

const signedOut = () =>
  fakeClient({
    getSession: () => Promise.reject(SIGNED_OUT()),
    getLoginMethods: () => Promise.resolve(NO_METHODS),
  });

describe("the start", () => {
  it("shows the login page when the browser has no session, in the default look", async () => {
    const app = await renderApp(signedOut(), "/");
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    expect(app.location()).toBe("/login");
    // The first look waits for its style file, which Tailwind compiles on its first load.
    await expect.poll(() => document.documentElement.classList.contains("style-nova"), { timeout: 10_000 }).toBe(true);
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });

  it("shows the company picker's page when the session has no company", async () => {
    const app = await renderApp(fakeClient({ getSession: () => Promise.resolve(SESSION) }), "/");
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    expect(app.location()).toBe("/companies");
  });

  it("shows Startsida when the session works in a company, wherever it starts", async () => {
    for (const path of ["/", "/login", "/no-such-page"]) {
      const app = await renderApp(fakeClient({ getSession: () => Promise.resolve(SESSION_IN_COMPANY) }), path);
      await expect.element(page.getByRole("heading", { name: t("start.title") })).toBeVisible();
      expect(app.location(), path).toBe("/");
      await app.shown.unmount();
    }
  });

  it("lets a session with a company open the picker's page", async () => {
    const app = await renderApp(fakeClient({ getSession: () => Promise.resolve(SESSION_IN_COMPANY) }), "/companies");
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    expect(app.location()).toBe("/companies");
  });

  it("keeps a signed-in person off the login page", async () => {
    const app = await renderApp(fakeClient({ getSession: () => Promise.resolve(SESSION) }), "/login?error=sign-in-failed");
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    expect(app.location()).toBe("/companies");
  });

  it("keeps the login page's address with its query when it is signed out", async () => {
    const app = await renderApp(signedOut(), "/login?error=sign-in-failed");
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    expect(app.location()).toBe("/login?error=sign-in-failed");
  });

  it("shows the server-failed look when the session cannot be read, and tries again when asked", async () => {
    const getSession = vi.fn().mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.")).mockResolvedValueOnce(SESSION);
    const app = await renderApp(fakeClient({ getSession }), "/");
    await expect.element(page.getByRole("alert").getByText(t("app.session-failed"))).toBeVisible();
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    expect(app.location()).toBe("/companies");
    expect(getSession).toHaveBeenCalledTimes(2);
  });
});
