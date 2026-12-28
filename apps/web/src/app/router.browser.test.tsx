// SPDX-License-Identifier: AGPL-3.0-only

// The app starts from the session (plan 2.1): signed out, the login page;
// signed in with no company, the company picker's page with its lists;
// with a company, the frame at Startsida, with the menu that the
// permissions give, and the picker's page from the switcher's "Alla
// företag". The company is not in the address: the session holds it. The
// look at start is root.browser.test.tsx's.

import type { Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { anotherBankIdTab, holdAnswerWait } from "../../test/bankid-tabs.ts";
import { nonceOfOrder } from "../../test/bankid.ts";
import { COMPANY, MY_APPEARANCE, NO_LINKS, NO_METHODS, SESSION, SESSION_IN_COMPANY, SIGNED_OUT, companiesPage, deferred, fakeClient, meIn, refusal } from "../../test/fake-client.ts";
import { dropped, goOffline, goOnline } from "../../test/online.ts";
import { renderApp, renderAppInHistory } from "../../test/render-app.tsx";
import { TAB_CHANNEL } from "./tabs.ts";

const { t } = translator("sv", sv);

afterEach(() => {
  vi.restoreAllMocks();
});

const signedOut = () =>
  fakeClient({
    getSession: () => Promise.reject(SIGNED_OUT()),
    getLoginMethods: () => Promise.resolve(NO_METHODS),
    getOperatorLinks: () => Promise.resolve(NO_LINKS),
  });

/** What the picker's lists and the frame's permissions read, for a person with one company. */
const PAGES_READ = {
  listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
  listRecentCompanies: () => Promise.resolve({ companies: [] }),
  getMe: () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])),
  getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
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
      // The frame, with the permissions read: no failed look. The logout is in the user menu, not in the top bar.
      await expect.element(page.getByRole("banner")).toBeVisible();
      expect(page.getByRole("banner").getByRole("button", { name: t("session.logout") }).elements()).toEqual([]);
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

/** A request's id of the form the server gives: nfq_ and 43 characters of base64url. */
const REQUEST_ID = "nfq_MadeUpRequestIdOfTheRouterTest_000000000001";

/** The operations that the pages of slice 2c's links read, for a browser with the session given or none. */
const LINK_PAGES_READ = {
  getLoginMethods: () => Promise.resolve(NO_METHODS),
  getOperatorLinks: () => Promise.resolve(NO_LINKS),
  getAuthorizationRequest: () =>
    Promise.resolve({ kind: "mcp" as const, clientName: "Testklienten Kassaboken", redirectHost: "127.0.0.1", scopes: ["profile" as const], serviceAccount: false, companies: [] }),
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

describe("an address with the nonce that the BankID app comes back with (issue #153, section 9)", () => {
  it.each<readonly [string, string, () => ReturnType<typeof fakeClient>]>([
    ["signed out", "/login", signedOut],
    ["signed in with no company", "/companies", () => signedIn(SESSION)],
    ["in a company", "/", () => signedIn(SESSION_IN_COMPANY)],
  ])("reaches the nonce's reader before the routes send it on, %s", async (_who, after, client) => {
    const wait = holdAnswerWait();
    const other = anotherBankIdTab();
    const app = await renderAppInHistory(client(), `/login#nonce=${nonceOfOrder(1)}`);
    await expect.poll(() => other.heard).toEqual([{ purpose: "login", nonce: nonceOfOrder(1) }]);
    expect(window.location.href).not.toContain("nonce");
    await expect.poll(app.address).toBe("/login");
    other.say({ taken: nonceOfOrder(1) });
    await expect.poll(app.address, { timeout: 10_000 }).toBe(after);
    await expect.poll(() => document.querySelector("h1, form")).not.toBeNull();
    expect(page.getByRole("alert").elements()).toEqual([]);
    expect(wait.running()).toEqual([]);
  });
});

describe("a page that a change of the session leaves as it is, when the session cannot be read after another tab's news (#231)", () => {
  /** Each such page, how a person comes to a field of it, the field, and where the page starts. */
  const KEPT = [
    [
      "/invitations/nfi_MadeUpInvitationTokenOfTheRouterTest_000001",
      () => page.getByRole("radio", { name: t("invitation.new-identity") }).click(),
      () => page.getByLabelText(t("invitation.password"), { exact: true }),
      () => page.getByRole("heading", { level: 1, name: t("invitation.title", { company: COMPANY.name }) }),
    ],
    [
      "/password-reset/nfp_MadeUpResetTokenOfTheRouterTest_0000000001",
      () => Promise.resolve(),
      () => page.getByLabelText(t("reset.new-password"), { exact: true }),
      () => page.getByLabelText(t("reset.new-password"), { exact: true }),
    ],
    ["/login/forgot", () => Promise.resolve(), () => page.getByLabelText(t("forgot.email")), () => page.getByLabelText(t("forgot.email"))],
    ["/login/recovery", () => Promise.resolve(), () => page.getByLabelText(t("recovery.code")), () => page.getByLabelText(t("recovery.email"))],
  ] as const;
  const look = () => page.getByRole("alert").getByText(t("app.session-failed"));
  const retry = () => page.getByRole("button", { name: t("outside.retry") });

  /** A browser with nobody signed in, whose session the test makes unreadable. */
  function keptClient() {
    const browser: { session: Session | undefined; readable: boolean } = { session: undefined, readable: true };
    const getSession = vi.fn(() => (browser.readable ? (browser.session === undefined ? Promise.reject(SIGNED_OUT()) : Promise.resolve(browser.session)) : Promise.reject(refusal(500, "internal-error", "Made-up detail."))));
    return { browser, getSession, client: fakeClient({ getSession, ...PAGES_READ, ...LINK_PAGES_READ }) };
  }

  /** Another tab tells of a sign-in, and this tab cannot read the session. */
  async function failsToRead(browser: { readable: boolean }): Promise<void> {
    browser.readable = false;
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.postMessage({ news: "signed-in" });
    await expect.element(look()).toBeVisible();
    other.close();
  }

  it.each(KEPT)("keeps %s with what was filled in and the focus, through a try that fails too, and a person who has signed in", async (at, opens, field) => {
    const { browser, getSession, client } = keptClient();
    const app = await renderApp(client, at);
    await expect.element(page.getByRole("heading", { level: 1 })).toBeVisible();
    await opens();
    await field().fill("made-up text");
    await failsToRead(browser);
    expect(page.getByRole("heading").elements()).toEqual([]);
    expect(field().elements().filter((one) => one.checkVisibility())).toEqual([]);
    const reads = getSession.mock.calls.length;
    await retry().click();
    await expect.poll(() => getSession.mock.calls.length).toBe(reads + 1);
    await expect.element(retry()).not.toHaveAttribute("aria-busy");
    await expect.element(look()).toBeVisible();
    await expect.element(retry()).toHaveFocus();
    browser.session = SESSION_IN_COMPANY;
    browser.readable = true;
    await retry().click();
    await expect.element(field()).toBeVisible();
    await expect.element(field()).toHaveValue("made-up text");
    await expect.element(field()).toHaveFocus();
    expect(look().elements()).toEqual([]);
    expect(app.location()).toBe(at);
  });

  it.each(KEPT)("moves focus from the hidden page of %s to the look over it, so the next Tab reaches Försök igen", async (at, opens, field) => {
    const { browser, client } = keptClient();
    await renderApp(client, at);
    await expect.element(page.getByRole("heading", { level: 1 })).toBeVisible();
    await opens();
    await field().fill("made-up text");
    await failsToRead(browser);
    await expect.element(page.getByRole("alert")).toHaveFocus();
    await userEvent.keyboard("{Tab}");
    await expect.element(retry()).toHaveFocus();
    browser.readable = true;
    await userEvent.keyboard("{Enter}");
    await expect.element(field()).toHaveFocus();
  });

  it.each([
    ["back to where it was once the browser is online", true],
    ["on to the failed look when the session cannot be read then either, and back to where it was once it can", false],
  ])("moves focus from the hidden page to the place of the offline bar over it, and %s", async (_then, readable) => {
    const { browser, client } = keptClient();
    await renderApp(fakeClient({ ...client, getSession: (options) => (navigator.onLine ? client.getSession(options) : Promise.reject(dropped())) }), "/login/recovery");
    const code = page.getByLabelText(t("recovery.code"));
    await code.fill("made-up text");
    goOffline();
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.postMessage({ news: "signed-in" });
    other.close();
    await expect.element(page.getByRole("status").getByText(t("app.session-offline"))).toBeVisible();
    await expect.element(page.getByRole("main")).toHaveFocus();
    browser.readable = readable;
    goOnline();
    if (!readable) {
      await expect.element(look()).toBeVisible();
      await expect.element(page.getByRole("alert")).toHaveFocus();
      browser.readable = true;
      await retry().click();
    }
    await expect.element(code).toHaveFocus();
    await expect.element(code).toHaveValue("made-up text");
  });

  it.each(KEPT)("gives focus to the start of %s when it was nowhere on the page", async (at, _opens, _field, start) => {
    const { browser, client } = keptClient();
    await renderApp(client, at);
    await expect.element(start()).toHaveFocus();
    (start().element() as HTMLElement).blur();
    await failsToRead(browser);
    browser.readable = true;
    await retry().click();
    await expect.element(start()).toHaveFocus();
  });

  it("gives focus back to where it was at each look, also when the person has moved on between two of them", async () => {
    const { browser, client } = keptClient();
    await renderApp(client, "/login/recovery");
    for (const field of [page.getByLabelText(t("recovery.code")), page.getByLabelText(t("recovery.email"))]) {
      await field.fill("made-up text");
      await failsToRead(browser);
      await expect.element(page.getByRole("alert")).toHaveFocus();
      browser.readable = true;
      await retry().click();
      await expect.element(field).toHaveFocus();
    }
  });

  it("drops the page once the person goes to another address under the look, so it starts anew when they come back", async () => {
    const { browser, client } = keptClient();
    const app = await renderAppInHistory(client, "/login/recovery");
    const email = page.getByLabelText(t("recovery.email"));
    await email.fill("elin@example.com");
    await failsToRead(browser);
    const goTo = (path: string) => {
      history.pushState(null, "", path);
      window.dispatchEvent(new PopStateEvent("popstate"));
    };
    goTo("/login/forgot");
    await expect.poll(app.location).toBe("/login/forgot");
    await expect.element(look()).toBeVisible();
    // Neither page is there: this one has not shown yet.
    expect(page.getByLabelText(t("forgot.email")).elements()).toEqual([]);
    expect(email.elements()).toEqual([]);
    goTo("/login/recovery");
    await expect.poll(app.location).toBe("/login/recovery");
    browser.readable = true;
    await retry().click();
    await expect.element(email).toHaveValue("");
  });

  it.each([
    ["/login", t("login.identifier")],
    ["/login/forgot", t("forgot.email")],
  ])("keeps the look, and the focus on its Försök igen, when the browser goes back to %s under it", async (back, field) => {
    const { browser, client } = keptClient();
    const app = await renderAppInHistory(client, back);
    await expect.element(page.getByLabelText(field)).toBeVisible();
    history.pushState(null, "", "/login/recovery");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await expect.element(page.getByLabelText(t("recovery.email"))).toBeVisible();
    await failsToRead(browser);
    const button = retry().element() as HTMLElement;
    button.focus();
    history.back();
    await expect.poll(app.location).toBe(back);
    await expect.element(look()).toBeVisible();
    expect(retry().element()).toBe(button);
    await expect.element(retry()).toHaveFocus();
    browser.readable = true;
    await retry().click();
    await expect.element(page.getByLabelText(field)).toBeVisible();
    expect(look().elements()).toEqual([]);
  });

  it.each([
    ["before the browser tells that it is offline again", "failure"],
    ["after the browser has told that it is offline again", "event"],
  ] as const)("gives focus back to the place of the offline bar when the connection came back for a moment alone, and the read then fails %s", async (_when, first) => {
    const { client } = keptClient();
    const last = deferred<Session>();
    // The reads since the connection came back. Before that, each is answered by the connection, whatever asked for it.
    let reads: number | undefined;
    await renderApp(
      fakeClient({
        ...client,
        getSession: (options) => {
          if (reads === undefined) {
            return navigator.onLine ? client.getSession(options) : Promise.reject(dropped());
          }
          reads += 1;
          return last.promise;
        },
      }),
      "/login/recovery",
    );
    await expect.element(page.getByLabelText(t("recovery.code"))).toBeVisible();
    goOffline();
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.postMessage({ news: "signed-in" });
    other.close();
    const bar = page.getByRole("status").getByText(t("app.session-offline"));
    await expect.element(bar).toBeVisible();
    await expect.element(page.getByRole("main")).toHaveFocus();
    // The page moves the focus a moment before it waits for the connection: one that came back in between would be read twice.
    await new Promise((resolve) => setTimeout(resolve, 100));
    reads = 0;
    goOnline();
    await expect.poll(() => reads).toBe(1);
    await expect.poll(() => bar.elements()).toEqual([]);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const tells = () => window.dispatchEvent(new Event("offline"));
    if (first === "event") {
      tells();
      await expect.element(bar).toBeVisible();
    }
    last.reject(dropped());
    await expect.element(bar).toBeVisible();
    await expect.element(page.getByRole("main")).toHaveFocus();
    if (first === "failure") {
      tells();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await expect.element(page.getByRole("main")).toHaveFocus();
    }
    // Once the browser is online again, the session is read once more, and not before.
    expect(reads).toBe(1);
  });

  it("shows the look alone when the first read of the session fails", async () => {
    const { browser, client } = keptClient();
    browser.readable = false;
    await renderApp(client, "/login/recovery");
    await expect.element(look()).toBeVisible();
    expect(page.getByLabelText(t("recovery.email")).elements()).toEqual([]);
    // No page was hidden under it, so no focus moves, as at any page's first look.
    expect(document.activeElement).toBe(document.body);
    browser.readable = true;
    await retry().click();
    await expect.element(page.getByLabelText(t("recovery.email"))).toHaveFocus();
  });
});
