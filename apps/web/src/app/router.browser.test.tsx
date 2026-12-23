// SPDX-License-Identifier: AGPL-3.0-only

// The app starts from the session (plan 2.1): signed out, the login page;
// signed in with no company, the company picker's page with its lists;
// with a company, the frame at Startsida, with the menu that the
// permissions give, and the picker's page from the switcher's "Alla
// företag". The company is not in the address: the session holds it. The
// root applies the default look at start (D8).

import type { Session } from "@nortfox/client";
import { DEFAULT_APPEARANCE, resolveAppearance } from "@nortfox/engine";
import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { setColourScheme } from "../../test/colour-scheme.ts";
import { COMPANY, NO_METHODS, SESSION, SESSION_IN_COMPANY, SIGNED_OUT, companiesPage, deferred, fakeClient, meIn, refusal } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";

const { t } = translator("sv", sv);

const signedOut = () =>
  fakeClient({
    getSession: () => Promise.reject(SIGNED_OUT()),
    getLoginMethods: () => Promise.resolve(NO_METHODS),
  });

/** What the picker's lists and the frame's permissions read, for a person with one company. */
const PAGES_READ = {
  listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
  listRecentCompanies: () => Promise.resolve({ companies: [] }),
  getMe: () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])),
};

/** A client whose session is the given one, and whose picker and frame show what they read. */
const signedIn = (session: Session) => fakeClient({ getSession: () => Promise.resolve(session), ...PAGES_READ });

/** The picker's page with its lists, not their failed look. */
async function expectPicker() {
  await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
  await expect.element(page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) })).toBeVisible();
  expect(page.getByRole("alert").elements()).toEqual([]);
}

describe("the start", () => {
  it("shows the login page when the browser has no session", async () => {
    const app = await renderApp(signedOut(), "/");
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    expect(app.location()).toBe("/login");
  });

  it("shows the company picker's page when the session has no company", async () => {
    const app = await renderApp(signedIn(SESSION), "/");
    await expectPicker();
    expect(app.location()).toBe("/companies");
  });

  it("shows Startsida when the session works in a company, wherever it starts", async () => {
    for (const path of ["/", "/login", "/no-such-page"]) {
      const app = await renderApp(signedIn(SESSION_IN_COMPANY), path);
      await expect.element(page.getByRole("heading", { name: t("start.title") })).toBeVisible();
      // The frame, with the permissions read: no failed look.
      await expect.element(page.getByRole("banner").getByRole("button", { name: t("session.logout") })).toBeVisible();
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(page.getByRole("alert").elements()).toEqual([]);
      expect(app.location(), path).toBe("/");
      await app.shown.unmount();
    }
  });

  it("lets a session with a company open the picker's page", async () => {
    const app = await renderApp(signedIn(SESSION_IN_COMPANY), "/companies");
    await expectPicker();
    expect(app.location()).toBe("/companies");
  });

  it("keeps a signed-in person off the login page", async () => {
    const app = await renderApp(signedIn(SESSION), "/login?error=sign-in-failed");
    await expectPicker();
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
    const app = await renderApp(fakeClient({ getSession, ...PAGES_READ }), "/");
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
    await expectPicker();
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

/** A request's id of the form the server gives: nfq_ and 43 characters of base64url. */
const REQUEST_ID = "nfq_MadeUpRequestIdOfTheRouterTest_000000000001";

/** The operations that the pages of slice 2c's links read, for a browser with the session given or none. */
const LINK_PAGES_READ = {
  getLoginMethods: () => Promise.resolve(NO_METHODS),
  getAuthorizationRequest: () => Promise.resolve({ clientName: "Testklienten Kassaboken", redirectHost: "127.0.0.1", scopes: ["profile" as const], companies: [] }),
  getInvitation: () => Promise.resolve({ name: "Nora Vik", email: "nora.vik@example.org", expiresAt: "2026-12-30T10:00:00.000Z", companyName: COMPANY.name, inviterName: "Elsa Lind" }),
};

/** Each page of slice 2c's links, at an address with its query, and what shows it signed out and signed in. */
const LINK_PAGES: readonly (readonly [string, string, string])[] = [
  [`/oauth/authorize?request=${REQUEST_ID}&error=sign-in-failed`, t("consent.sign-in-title"), t("consent.title")],
  ["/invitations/nfi_MadeUpInvitationTokenOfTheRouterTest_000001?from=mail", t("invitation.title", { company: COMPANY.name }), t("invitation.title", { company: COMPANY.name })],
  ["/password-reset/nfp_MadeUpResetTokenOfTheRouterTest_0000000001?from=mail", t("reset.title"), t("reset.title")],
  ["/login/forgot?from=login", t("forgot.title"), t("forgot.title")],
  ["/login/recovery?from=login", t("recovery.title"), t("recovery.title")],
];

describe("the pages that slice 2c's links open (plan 2.17, part 6)", () => {
  it.each(LINK_PAGES)("keep %s with its query, signed out", async (at, signedOutHeading) => {
    const app = await renderApp(fakeClient({ getSession: () => Promise.reject(SIGNED_OUT()), ...LINK_PAGES_READ }), at);
    await expect.element(page.getByRole("heading", { level: 1, name: signedOutHeading })).toBeVisible();
    expect(app.location()).toBe(at);
  });

  it.each(LINK_PAGES)("keep %s with its query, signed in with no company and in a company", async (at, _signedOutHeading, signedInHeading) => {
    for (const session of [SESSION, SESSION_IN_COMPANY]) {
      const app = await renderApp(fakeClient({ getSession: () => Promise.resolve(session), ...PAGES_READ, ...LINK_PAGES_READ }), at);
      await expect.element(page.getByRole("heading", { level: 1, name: signedInHeading })).toBeVisible();
      expect(app.location(), session.company?.name ?? "no company").toBe(at);
      await app.shown.unmount();
    }
  });
});
