// SPDX-License-Identifier: AGPL-3.0-only

// The routes of Hantera NortFox ID (issue #148, E2's half; docs/design/
// screens/profile.md, The page): each section of the issue that is built,
// and the link page, shows at its own address, with a company and with none,
// and sets the document's title; any other address under /me goes to
// Personuppgifter; a signed-out visit shows the login
// page and keeps nothing; a signed-in one never goes to the company picker;
// and the title that stood before comes back when the person leaves. The
// test writes the sections of the issue itself, so a section that falls out
// of the app's own list fails it. The pages are the person's: a company
// that another tab chooses changes the cache under them and leaves what
// stands on them, and another person gets them anew (plan 2.2). The people
// and companies are made up.

import type { Me, Operations, Profile, Session } from "@nortfox/client";
import { sv } from "@nortfox/i18n";
import { meEn, meSv } from "@nortfox/i18n/me";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { ANOTHER_IN_COMPANY, BOTH_LINKS, NO_METHODS, SESSION, SESSION_IN_B, SESSION_IN_COMPANY, SIGNED_OUT, deferred, meIn, refusal } from "../../test/fake-client.ts";
import { expectNowhere } from "../../test/nowhere.ts";
import { dropped, goOffline, goOnline } from "../../test/online.ts";
import { CODE, EXPIRES_AT, PASSWORD, changeEnded, field, notice, open, password, profileOf, row, verify } from "../../test/personal-rows.ts";
import { BESIDE_THE_PROFILE, ME_TEXTS, anotherTabTells, profileClient } from "../../test/profile.ts";
import { renderApp, renderAppInHistory } from "../../test/render-app.tsx";
import { CALLBACK, PROVIDERS, callbackOf } from "../../test/security-cards.ts";
import { chooseInUserMenu } from "../../test/user-menu.ts";
import { resize } from "../../test/window-size.ts";

const { t } = ME_TEXTS.sv;

/**
 * The issue's sections, as literals: the address, the key of the name in the
 * side menu, and the key of the heading. Avtal och villkor (/me/terms) is
 * there only when the operator has set its address, which no test here does:
 * operator-links.browser.test.tsx has it.
 */
const SECTIONS = [
  ["/me", "me.sections.personal", "me.personal.title"],
  ["/me/security", "me.sections.security", "me.sections.security"],
  ["/me/activity", "me.sections.activity", "me.sections.activity"],
  ["/me/privacy", "me.sections.privacy", "me.sections.privacy"],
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
  window.dispatchEvent(new Event("online"));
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

  it.each([
    ["in a company", SESSION_IN_COMPANY],
    ["with no company", SESSION],
  ])("the link page shows with and without a company, and its title names the provider, or the card when the install has no such one: %s (E2)", async (_where, session) => {
    document.title = TITLE;
    const client = profileClient(session, { getLoginMethods: () => Promise.resolve(PROVIDERS) });
    const known = await renderApp(client, callbackOf());
    await expect.element(page.getByRole("heading", { level: 1, name: "Koppla Google-kontot", exact: true })).toBeVisible();
    await expect.poll(known.location).toBe("/me/oidc/google/callback");
    expect(document.title).toBe("Koppla Google-kontot | Hantera NortFox ID");
    await known.shown.unmount();
    expect(document.title).toBe(TITLE);
    await renderApp(client, "/me/oidc/none/callback");
    await expect.element(page.getByRole("heading", { level: 1, name: "Kopplade konton", exact: true })).toBeVisible();
    expect(document.title).toBe("Kopplade konton | Hantera NortFox ID");
  });

  it("sets the title in the person's language", async () => {
    await renderApp(profileClient({ ...SESSION, user: { ...SESSION.user, language: "en" } }, CALLS), "/me/activity");
    await expect.element(page.getByRole("heading", { level: 2, name: meEn["me.sections.activity"], exact: true })).toBeVisible();
    expect(document.title).toBe(`${meEn["me.sections.activity"]} | Manage NortFox ID`);
  });

  it.each(["/me/terms", "/me/oidc/google", "/me/oidc/google/callback/more", "/me/none", "/me/activity/more", "/me/%FF"])(
    "another path under /me, the terms' among them when they are not set, goes to /me in place of its own address: %s",
    async (path) => {
      const length = history.length;
      const app = await renderAppInHistory(profileClient(SESSION_IN_COMPANY), path);
      await expect.element(page.getByRole("heading", { level: 2, name: t("me.personal.title"), exact: true })).toBeVisible();
      expect(app.location()).toBe("/me");
      expect(location.pathname).toBe("/me");
      expect(history.length).toBe(length);
    },
  );

  it.each([...SECTIONS.map(([path]) => path), "/me/oidc/google/callback"])("a signed-out visit shows the login page and keeps nothing: %s", async (path) => {
    const values = ["made-up-value-of-an-address", CALLBACK.state];
    const [code, state] = values;
    const app = await renderAppInHistory(
      profileClient(SESSION, { getSession: () => Promise.reject(SIGNED_OUT()), getLoginMethods: () => Promise.resolve(NO_METHODS) }),
      `${path}?code=${String(code)}&state=${String(state)}`,
    );
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    expect(app.location()).toBe("/login");
    for (const value of values) {
      expect(location.href).not.toContain(value);
      await expectNowhere(value);
    }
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

describe("the session that changes under /me", () => {
  const heading = (name: string) => page.getByRole("heading", { level: 2, name, exact: true });
  const backLink = (company: string) => page.getByRole("link", { name: `Tillbaka till ${company}`, exact: true });
  const mobile = () => row("Mobilnummer")?.querySelector("dd")?.textContent;
  const line = () => document.querySelector("#content [data-slot=refreshing]");
  const meWith = (session: Session, number: string): Me => ({ ...meIn(session, []), mobile: number });

  /** Shows /me to a person in Testbolaget Lambda AB, with getMe as the test answers it, until another tab changes the session. */
  async function shown(number: string, more: Partial<Me> = {}) {
    let session: Session = SESSION_IN_COMPANY;
    const getMe = vi.fn<Operations["getMe"]>(() => Promise.resolve({ ...meWith(session, number), ...more }));
    const getOperatorLinks = vi.fn<Operations["getOperatorLinks"]>(() => Promise.resolve(BOTH_LINKS));
    const updateMe = vi.fn<Operations["updateMe"]>();
    const confirmPersonalEmail = vi.fn<Operations["confirmPersonalEmail"]>();
    await renderApp(profileClient(SESSION, { ...CALLS, getSession: () => Promise.resolve(session), getMe, getOperatorLinks, updateMe, confirmPersonalEmail }), "/me");
    await expect.element(backLink("Testbolaget Lambda AB")).toBeVisible();
    await expect.poll(mobile).toBe(number);
    return {
      getMe,
      getOperatorLinks,
      updateMe,
      confirmPersonalEmail,
      becomes: (next: Session, news: "company" | "signed-in") => {
        session = next;
        anotherTabTells(news);
      },
    };
  }

  it("a company chosen in another tab keeps the page's own state, and the back link names the new company", async () => {
    const { becomes, getOperatorLinks } = await shown("070-174 06 11");
    await page.getByRole("link", { name: meSv["me.sections.about"], exact: true }).click();
    await page.getByRole("link", { name: meSv["me.sections.personal"], exact: true }).click();
    // The section's heading has the focus, which a page that mounts anew would lose.
    await expect.element(heading(t("me.personal.title"))).toHaveFocus();
    await expect.poll(mobile).toBe("070-174 06 11");
    const name = row("Namn");
    becomes(SESSION_IN_B, "company");
    await expect.element(backLink("Testbolaget My AB")).toBeVisible();
    await expect.element(heading(t("me.personal.title"))).toHaveFocus();
    expect(row("Namn")).toBe(name);
    // The section that is there for the operator's link stays in the menu too, from the one read of the visit.
    expect(page.getByRole("link", { name: meSv["me.sections.terms"], exact: true }).elements()).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(getOperatorLinks).toHaveBeenCalledTimes(1);
  });

  it("a company chosen in another tab leaves a row half filled in, and an open dialog with its password, whose change is then saved into the new company's cache", async () => {
    const { becomes, getMe, updateMe } = await shown("070-174 06 11");
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), "070-174 06 15");
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    await userEvent.fill(password(), PASSWORD);
    getMe.mockImplementation(() => Promise.resolve(meWith(SESSION_IN_B, "070-174 06 11")));
    becomes(SESSION_IN_B, "company");
    // The page behind the dialog, which a screen reader does not reach now.
    await expect.poll(() => document.querySelector("header a[href='/']")?.textContent).toBe("Tillbaka till Testbolaget My AB");
    await expect.poll(() => getMe.mock.calls.length).toBe(2);
    await expect.poll(line).toBeNull();
    await expect.element(password()).toHaveFocus();
    expect((password().element() as HTMLInputElement).value).toBe(PASSWORD);
    updateMe.mockImplementation(() => Promise.resolve(profileOf(meWith(SESSION_IN_B, "070-174 06 15"))));
    await userEvent.keyboard("{Enter}");
    await expect.poll(mobile).toBe("070-174 06 15");
    await expect.element(field("Förnamn")).toHaveValue("Elina");
    // The new cache has the answer, with nothing read again.
    expect(updateMe).toHaveBeenCalledTimes(1);
    expect(getMe).toHaveBeenCalledTimes(2);
  });

  it("a company chosen in another tab leaves the code step of a new e-mail address with the code typed so far, whose answer goes into the new company's cache", async () => {
    const waiting = { emailChange: { email: "elin.ny@example.org", expiresAt: EXPIRES_AT } };
    const { becomes, getMe, confirmPersonalEmail } = await shown("070-174 06 11", waiting);
    await userEvent.fill(field("Verifieringskod"), CODE.slice(0, 4));
    becomes(SESSION_IN_B, "company");
    await expect.element(backLink("Testbolaget My AB")).toBeVisible();
    await expect.poll(() => getMe.mock.calls.length).toBe(2);
    await expect.poll(line).toBeNull();
    await expect.element(field("Verifieringskod")).toHaveFocus();
    await expect.element(field("Verifieringskod")).toHaveValue(CODE.slice(0, 4));
    confirmPersonalEmail.mockImplementation(() => Promise.resolve(profileOf(changeEnded({ ...meWith(SESSION_IN_B, "070-174 06 11"), ...waiting }, "confirmed"))));
    await userEvent.type(field("Verifieringskod"), CODE.slice(4));
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => row("Personlig e-post")?.querySelector("dd")?.textContent).toBe("elin.ny@example.org");
    expect(confirmPersonalEmail.mock.calls.map(([body]) => body)).toEqual([{ code: CODE }]);
    expect(getMe).toHaveBeenCalledTimes(2);
  });

  it("a change that is saved before the new company's cache has its answer shows in its row at once, stays when that read fails, and gives way to what the server then answers", async () => {
    const { becomes, getMe, updateMe } = await shown("070-174 06 11", { oidcLinks: [], permissions: ["settings:read"] });
    const change = deferred<Profile>();
    const again = deferred<Me>();
    updateMe.mockImplementation(() => change.promise);
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), "070-174 06 15");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => updateMe.mock.calls.length).toBe(1);
    const mounted = vi.spyOn(QueryClient.prototype, "mount");
    getMe.mockImplementation(() => again.promise);
    becomes(SESSION_IN_B, "company");
    await expect.poll(() => document.querySelector("header a[href='/']")?.textContent).toBe("Tillbaka till Testbolaget My AB");
    await expect.poll(() => getMe.mock.calls.length).toBe(2);
    change.resolve(profileOf(meWith(SESSION_IN_B, "070-174 06 15")));
    await expect.element(notice("Mobilnumret är sparat.")).toBeVisible();
    await expect.poll(mobile).toBe("070-174 06 15");
    // The new company's cache holds nothing of the company before, such as its permissions, which its frame would read.
    const cache = mounted.mock.contexts.at(-1) as QueryClient | undefined;
    expect(cache?.getQueryData(["me"])).toBeUndefined();
    again.reject(refusal(500, "internal-error", t("problem.internal-error")));
    await expect.element(page.getByRole("alert").filter({ hasText: t("me.page.old") })).toBeVisible();
    expect(mobile()).toBe("070-174 06 15");
    getMe.mockImplementation(() => Promise.resolve(meWith(SESSION_IN_B, "070-174 06 12")));
    await userEvent.click(page.getByRole("button", { name: t("outside.retry"), exact: true }));
    await expect.poll(mobile).toBe("070-174 06 12");
    // What the change gave is over: the next empty cache shows what the server gave last.
    const third = deferred<Me>();
    getMe.mockImplementation(() => third.promise);
    becomes(SESSION_IN_COMPANY, "company");
    await expect.element(backLink("Testbolaget Lambda AB")).toBeVisible();
    expect(mobile()).toBe("070-174 06 12");
  });

  it("the rows then show the new cache's answer", async () => {
    const { becomes, getMe } = await shown("070-174 06 11");
    const again = deferred<Me>();
    getMe.mockImplementation(() => again.promise);
    const before = row("Mobilnummer");
    becomes(SESSION_IN_B, "company");
    await expect.element(backLink("Testbolaget My AB")).toBeVisible();
    // The values wait for the new cache's read, with the thin line over them, and the rows stay.
    await expect.poll(line).not.toBeNull();
    expect(row("Mobilnummer")).toBe(before);
    expect(mobile()).toBe("070-174 06 11");
    again.resolve(meWith(SESSION_IN_B, "070-174 06 12"));
    await expect.poll(mobile).toBe("070-174 06 12");
    expect(line()).toBeNull();
    expect(row("Mobilnummer")).toBe(before);
    // They follow the new cache from here on: the tab's return reads it again.
    getMe.mockImplementation(() => Promise.resolve(meWith(SESSION_IN_B, "070-174 06 13")));
    window.dispatchEvent(new Event("focus"));
    await expect.poll(mobile).toBe("070-174 06 13");
    expect(getMe).toHaveBeenCalledTimes(3);
  });

  it("another tab's choice of the same company, which empties getMe's answer, leaves the rows while it is read again (plan 2.5)", async () => {
    const { becomes, getMe } = await shown("070-174 06 11");
    const again = deferred<Me>();
    getMe.mockImplementation(() => again.promise);
    const before = row("Mobilnummer");
    becomes(SESSION_IN_COMPANY, "company");
    await expect.poll(() => getMe.mock.calls.length).toBe(2);
    await expect.poll(line).not.toBeNull();
    expect(row("Mobilnummer")).toBe(before);
    again.resolve(meWith(SESSION_IN_COMPANY, "070-174 06 12"));
    await expect.poll(mobile).toBe("070-174 06 12");
    expect(row("Mobilnummer")).toBe(before);
  });

  it("a getMe of the new cache that fails leaves the rows, and says that they may be old", async () => {
    const { becomes, getMe } = await shown("070-174 06 11");
    getMe.mockImplementation(() => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))));
    becomes(SESSION_IN_B, "company");
    await expect.element(page.getByRole("alert").filter({ hasText: t("me.page.old") })).toBeVisible();
    expect(mobile()).toBe("070-174 06 11");
    expect(line()).toBeNull();
  });

  it("a getMe of the new cache that waits for the connection leaves the rows, with nothing more than the offline bar", async () => {
    const { becomes, getMe } = await shown("070-174 06 11");
    const read = deferred<Me>();
    getMe.mockImplementation(() => read.promise);
    becomes(SESSION_IN_B, "company");
    await expect.poll(() => getMe.mock.calls.length).toBe(2);
    await expect.element(backLink("Testbolaget My AB")).toBeVisible();
    goOffline();
    read.reject(dropped());
    await expect.element(page.getByText(t("me.page.offline"), { exact: true })).toBeVisible();
    await expect.poll(line).toBeNull();
    expect(mobile()).toBe("070-174 06 11");
    expect(document.querySelector("#content [role=status]")).toBeNull();
    getMe.mockImplementation(() => Promise.resolve(meWith(SESSION_IN_B, "070-174 06 12")));
    goOnline();
    await expect.poll(mobile).toBe("070-174 06 12");
  });

  it("another person signed in in another tab gets /me anew", async () => {
    const { becomes, getMe } = await shown("070-174 06 11");
    const theirs = deferred<Me>();
    getMe.mockImplementation(() => theirs.promise);
    becomes(ANOTHER_IN_COMPANY, "signed-in");
    await expect.element(page.getByText(t("me.page.welcome", { name: "Måns" }), { exact: true })).toBeVisible();
    // Nothing of the first person's stays, and nothing of the other's shows before it has come.
    expect(row("Mobilnummer")).toBeUndefined();
    expect(document.body.textContent).not.toContain("070-174 06 11");
    theirs.resolve(meWith(ANOTHER_IN_COMPANY, "070-174 06 14"));
    await expect.poll(mobile).toBe("070-174 06 14");
    expect(row("Namn")?.querySelector("dd")?.textContent).toBe("Måns Ek Fjällsta");
  });
});

describe("a session that cannot be read after another tab's news (issue #148, plan 2.2)", () => {
  const MOBILE = "070-174 06 11";
  const look = () => page.getByRole("alert").filter({ hasText: t("app.session-failed") });
  const retry = () => page.getByRole("button", { name: t("outside.retry"), exact: true });
  const bar = () => page.getByRole("status").filter({ hasText: t("app.session-offline") });
  const greeting = (name: string) => page.getByText(t("me.page.welcome", { name }), { exact: true });
  const failure = () => refusal(500, "internal-error", t("problem.internal-error"));

  /** Shows a page of /me to a person in Testbolaget Lambda AB, whose session can be read until `fails` says why not. */
  async function shown(path = "/me", more: Partial<Operations> = {}) {
    const browser: { session: Session | undefined; fails: (() => Error) | undefined } = { session: SESSION_IN_COMPANY, fails: undefined };
    const getSession = vi.fn<Operations["getSession"]>(() =>
      browser.fails !== undefined ? Promise.reject(browser.fails()) : browser.session === undefined ? Promise.reject(SIGNED_OUT()) : Promise.resolve(browser.session),
    );
    const getMe = vi.fn<Operations["getMe"]>(() => Promise.resolve({ ...meIn(browser.session ?? SESSION, []), mobile: MOBILE }));
    const updateMe = vi.fn<Operations["updateMe"]>();
    const app = await renderApp(profileClient(SESSION, { ...CALLS, getSession, getMe, updateMe, ...more }), path);
    await expect.element(page.getByRole("heading", { level: 1, name: t("me.page.title") })).toBeVisible();
    return { app, browser, getSession, getMe, updateMe };
  }

  /** Another tab chooses a company, and the read of the session fails once. */
  async function newsFails({ browser }: { readonly browser: { fails: (() => Error) | undefined } }) {
    browser.fails = failure;
    anotherTabTells("company");
    await expect.element(look()).toBeVisible();
  }

  /** What stands on the page under the look, or the bar, that a person can see or reach. */
  const reachable = () => [...document.querySelectorAll("input, button, a, [role=dialog], [role=listbox], [role=tooltip]")].filter((one) => one.checkVisibility()).map((one) => one.textContent);

  it("leaves a row half filled in, which the look hides, and gives the focus back to it", async () => {
    const tab = await shown();
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    const reads = tab.getMe.mock.calls.length;
    await newsFails(tab);
    await expect.element(look()).toHaveFocus();
    expect(page.getByRole("form").elements()).toEqual([]);
    await expect.poll(reachable).toEqual([t("outside.skip"), t("outside.retry")]);
    // Nothing is read for the hidden page while nobody knows whose session it is.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(tab.getMe).toHaveBeenCalledTimes(reads);
    tab.browser.fails = undefined;
    tab.browser.session = SESSION_IN_B;
    await userEvent.click(retry());
    await expect.element(field("Förnamn")).toHaveFocus();
    await expect.element(field("Förnamn")).toHaveValue("Elina");
    // The page is the new company's now, and reads the person again.
    await expect.element(page.getByRole("link", { name: "Tillbaka till Testbolaget My AB", exact: true })).toBeVisible();
    await expect.poll(() => tab.getMe.mock.calls.length).toBe(reads + 1);
    await expect.poll(() => row("Mobilnummer")?.querySelector("dd")?.textContent).toBe(MOBILE);
  });

  it("takes an open dialog from over the look, and gives it back with its password, whose change then goes", async () => {
    const tab = await shown();
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), "070-174 06 15");
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    await userEvent.fill(password(), PASSWORD);
    await newsFails(tab);
    await expect.poll(reachable).toEqual([t("outside.skip"), t("outside.retry")]);
    // The look is the whole page now: a screen reader reads it, and a press there is not held back, as it is beside a dialog that shows.
    expect(look().element().closest("[aria-hidden=true], [inert]")).toBeNull();
    expect(look().element().dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }))).toBe(true);
    await expect.element(look()).toHaveFocus();
    await userEvent.keyboard("{Tab}");
    await expect.element(retry()).toHaveFocus();
    const reads = tab.getSession.mock.calls.length;
    await userEvent.click(retry());
    await expect.poll(() => tab.getSession.mock.calls.length).toBe(reads + 1);
    await expect.element(retry()).not.toHaveAttribute("aria-busy", "true");
    await expect.element(look()).toBeVisible();
    tab.browser.fails = undefined;
    await userEvent.click(retry());
    await expect.element(page.getByRole("dialog", { name: "Verifiera din identitet", exact: true })).toBeVisible();
    await expect.element(password()).toHaveFocus();
    expect((password().element() as HTMLInputElement).value).toBe(PASSWORD);
    tab.updateMe.mockImplementation(() => Promise.resolve(profileOf({ ...meIn(SESSION_IN_COMPANY, []), mobile: "070-174 06 15" })));
    await userEvent.keyboard("{Enter}");
    await expect.element(notice("Mobilnumret är sparat.")).toBeVisible();
    expect(tab.updateMe.mock.calls.map(([body]) => body)).toEqual([{ mobile: "070-174 06 15", verification: { password: PASSWORD } }]);
    // It closes as ever.
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    await expect.element(page.getByRole("button", { name: "Ändra mobilnummer", exact: true })).toHaveFocus();
    expect(document.body.outerHTML).not.toContain(PASSWORD);
  });

  it("keeps both offline too, under the bar, until the browser is online again, with no press", async () => {
    const tab = await shown();
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    await userEvent.fill(password(), PASSWORD);
    tab.browser.fails = dropped;
    goOffline();
    anotherTabTells("company");
    await expect.element(bar()).toBeVisible();
    await expect.poll(reachable).toEqual([t("outside.skip")]);
    tab.browser.fails = undefined;
    goOnline();
    await expect.element(password()).toHaveFocus();
    expect((password().element() as HTMLInputElement).value).toBe(PASSWORD);
    await userEvent.keyboard("{Escape}");
    await expect.element(field("Förnamn")).toHaveValue("Elina");
  });

  it("a password in such a hidden dialog goes when the browser leaves the page", async () => {
    const tab = await shown();
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    await userEvent.fill(password(), PASSWORD);
    await newsFails(tab);
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    expect([...document.querySelectorAll("input")].map((one) => one.value)).not.toContain(PASSWORD);
    tab.browser.fails = undefined;
    await userEvent.click(retry());
    await expect.element(field("Förnamn")).toHaveValue("Elina");
    expect(page.getByRole("dialog").elements()).toEqual([]);
  });

  it("a change whose answer comes under the look is in its row once the session has been read", async () => {
    const tab = await shown();
    const answer = deferred<Profile>();
    tab.updateMe.mockImplementation(() => answer.promise);
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), "070-174 06 15");
    await userEvent.keyboard("{Enter}");
    await verify();
    await expect.poll(() => tab.updateMe.mock.calls.length).toBe(1);
    await newsFails(tab);
    answer.resolve(profileOf({ ...meIn(SESSION_IN_COMPANY, []), mobile: "070-174 06 15" }));
    tab.getMe.mockImplementation(() => new Promise(() => undefined));
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.poll(reachable).toEqual([t("outside.skip"), t("outside.retry")]);
    tab.browser.fails = undefined;
    await userEvent.click(retry());
    await expect.element(notice("Mobilnumret är sparat.")).toBeVisible();
    expect(row("Mobilnummer")?.querySelector("dd")?.textContent).toBe("070-174 06 15");
    expect(page.getByRole("dialog").elements()).toEqual([]);
  });

  it.each([
    ["Språk", "/me", 1280],
    ["Avsnitt", "/me", 360],
  ])("closes the open list of %s, which stands over the look else", async (label, path, width) => {
    await resize(width, 740);
    const tab = await shown(path);
    const control = page.getByRole("combobox", { name: label, exact: true });
    await userEvent.click(control);
    await expect.element(page.getByRole("listbox")).toBeVisible();
    await newsFails(tab);
    await expect.poll(reachable).toEqual([t("outside.skip"), t("outside.retry")]);
    expect(look().element().closest("[aria-hidden=true], [inert]")).toBeNull();
    await expect.element(look()).toHaveFocus();
    tab.browser.fails = undefined;
    await userEvent.click(retry());
    await expect.element(control).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(page.getByRole("listbox").elements()).toEqual([]);
    // The list opens again as ever.
    await userEvent.click(control);
    await expect.element(page.getByRole("listbox")).toBeVisible();
  });

  it("another person, whose session it then is, gets /me anew, with nothing of the first one's", async () => {
    const tab = await shown();
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    await userEvent.fill(password(), PASSWORD);
    await newsFails(tab);
    tab.browser.fails = undefined;
    tab.browser.session = ANOTHER_IN_COMPANY;
    const theirs = deferred<Me>();
    tab.getMe.mockImplementation(() => theirs.promise);
    await userEvent.click(retry());
    await expect.element(greeting("Måns")).toBeVisible();
    expect(page.getByRole("dialog").elements()).toEqual([]);
    expect(document.querySelectorAll("form, input")).toHaveLength(0);
    expect(document.body.textContent).not.toContain(MOBILE);
    expect(document.body.textContent).not.toContain("Elin");
    theirs.resolve(meIn(ANOTHER_IN_COMPANY, []));
    await expect.poll(() => row("Namn")?.querySelector("dd")?.textContent).toBe("Måns Ek Fjällsta");
  });

  it("nobody, when the session has ended, gets the login page, with nothing of the first one's", async () => {
    const tab = await shown("/me", { getLoginMethods: () => Promise.resolve(NO_METHODS) });
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await newsFails(tab);
    tab.browser.fails = undefined;
    tab.browser.session = undefined;
    await userEvent.click(retry());
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    expect(tab.app.location()).toBe("/login");
    expect(document.body.textContent).not.toContain("Elin");
    expect([...document.querySelectorAll("input")].map((one) => one.value)).not.toContain("Elina");
  });

  it("Kontoaktivitet, which holds nothing to lose, is read anew then, and not under the look", async () => {
    const listMyActivity = vi.fn<Operations["listMyActivity"]>(() => Promise.resolve({ events: [] }));
    const tab = await shown("/me/activity", { listMyActivity });
    await expect.poll(() => listMyActivity.mock.calls.length).toBe(1);
    await newsFails(tab);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(listMyActivity).toHaveBeenCalledTimes(1);
    tab.browser.fails = undefined;
    await userEvent.click(retry());
    await expect.element(page.getByText(t("me.activity.none"), { exact: true })).toBeVisible();
    expect(listMyActivity).toHaveBeenCalledTimes(2);
  });

  it("the look stands alone when the first read of the session fails", async () => {
    const getSession = vi.fn<Operations["getSession"]>(() => Promise.reject(failure()));
    await renderApp(profileClient(SESSION, { getSession }), "/me");
    await expect.element(look()).toBeVisible();
    expect(document.querySelectorAll("[hidden] h1")).toHaveLength(0);
    getSession.mockImplementation(() => Promise.resolve(SESSION));
    await userEvent.click(retry());
    await expect.poll(() => row("Namn")).toBeDefined();
  });
});
