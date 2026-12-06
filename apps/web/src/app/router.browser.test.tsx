// SPDX-License-Identifier: AGPL-3.0-only

// The app starts from the session (plan 2.1): signed out, the login page;
// signed in with no company, the company picker's page; with a company,
// Startsida. The company is not in the address: the session holds it. Until
// slice 2d's part 4, the picker's page and Startsida hold their headings and
// the logout. The root applies the default look at start (D8).

import type { Session } from "@nortfox/client";
import { DEFAULT_APPEARANCE, resolveAppearance } from "@nortfox/engine";
import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { setColourScheme } from "../../test/colour-scheme.ts";
import { NO_METHODS, SESSION, SESSION_IN_COMPANY, SIGNED_OUT, deferred, fakeClient, refusal } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";

const { t } = translator("sv", sv);

const signedOut = () =>
  fakeClient({
    getSession: () => Promise.reject(SIGNED_OUT()),
    getLoginMethods: () => Promise.resolve(NO_METHODS),
  });

describe("the start", () => {
  it("shows the login page when the browser has no session", async () => {
    const app = await renderApp(signedOut(), "/");
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    expect(app.location()).toBe("/login");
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

  it("shows the server-failed look when the session cannot be read, and tries again when asked, with a busy button that takes no second click", async () => {
    const again = deferred<Session>();
    const getSession = vi.fn().mockRejectedValueOnce(refusal(500, "internal-error", "Made-up detail.")).mockReturnValueOnce(again.promise);
    const app = await renderApp(fakeClient({ getSession }), "/");
    await expect.element(page.getByRole("alert").getByText(t("app.session-failed"))).toBeVisible();
    const retry = page.getByRole("button", { name: t("outside.retry") });
    await retry.click();
    // A busy button keeps its label, gains a spinner and aria-busy, and takes no click until it is done (plan 2.9).
    await expect.element(retry).toHaveAttribute("aria-busy", "true");
    expect(retry.element().querySelector("svg")).not.toBeNull();
    await retry.click({ force: true });
    await retry.click({ force: true });
    expect(getSession).toHaveBeenCalledTimes(2);
    again.resolve(SESSION);
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    expect(app.location()).toBe("/companies");
    expect(getSession).toHaveBeenCalledTimes(2);
  });

  it("shows the server-failed look again, with a button that is no longer busy, when the second try fails too", async () => {
    const getSession = vi.fn().mockRejectedValue(refusal(500, "internal-error", "Made-up detail."));
    await renderApp(fakeClient({ getSession }), "/");
    const retry = page.getByRole("button", { name: t("outside.retry") });
    await expect.element(retry).toBeVisible();
    await retry.click();
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    await expect.element(retry).not.toHaveAttribute("aria-busy");
    await retry.click();
    await expect.poll(() => getSession.mock.calls.length).toBe(3);
  });
});

/** Each token of the default look's light mode, with -- before its name, as :root should hold it. */
const DEFAULT_TOKENS = Object.entries(resolveAppearance(DEFAULT_APPEARANCE).light.tokens).map(([name, value]) => [`--${name}`, value] as const);

describe("the default look at start (D8)", () => {
  afterEach(async () => {
    await setColourScheme("light");
  });

  // The root shows the engine's default values: Nova, light whatever the
  // browser's own scheme, each light token and Inter alone. Run in a light
  // browser and in a dark one, so a mode that follows the browser fails.
  it.each(["light", "dark"] as const)("puts the default look on the login page in a %s browser", async (scheme) => {
    await setColourScheme(scheme);
    await renderApp(signedOut(), "/login");
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    // The first look waits for its style file, which Tailwind compiles on its first load.
    await expect.poll(() => document.documentElement.classList.contains("style-nova"), { timeout: 10_000 }).toBe(true);
    const root = document.documentElement;
    expect([...root.classList].filter((name) => name.startsWith("style-") || name === "dark")).toEqual(["style-nova"]);
    for (const [name, value] of DEFAULT_TOKENS) {
      expect(root.style.getPropertyValue(name), name).toBe(value);
    }
    expect(DEFAULT_TOKENS.length).toBeGreaterThan(20);
    expect([...document.querySelectorAll("link[data-nortfox-font]")].map((link) => link.getAttribute("data-nortfox-font"))).toEqual(["inter"]);
  });
});
