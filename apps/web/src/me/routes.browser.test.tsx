// SPDX-License-Identifier: AGPL-3.0-only

// The routes of Hantera NortFox ID (issue #148, E2's half; docs/design/
// screens/profile.md, The page): each section of the issue that is built
// shows at its own address, with a company and with none, and sets the
// document's title; any other address under /me, a section's not yet built
// among them, goes to Personuppgifter; a signed-out visit shows the login
// page and keeps nothing; a signed-in one never goes to the company picker;
// and the title that stood before comes back when the person leaves. The
// test writes the sections of the issue itself, so a section that falls out
// of the app's own list fails it. The pages are the person's: a company
// that another tab chooses changes the cache under them and leaves what
// stands on them, and another person gets them anew (plan 2.2). The people
// and companies are made up.

import type { Me, Operations, Session } from "@nortfox/client";
import { sv } from "@nortfox/i18n";
import { meEn, meSv } from "@nortfox/i18n/me";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { ANOTHER_IN_COMPANY, BOTH_LINKS, NO_METHODS, SESSION, SESSION_IN_B, SESSION_IN_COMPANY, SIGNED_OUT, deferred, meIn, refusal } from "../../test/fake-client.ts";
import { expectNowhere } from "../../test/nowhere.ts";
import { dropped, goOffline, goOnline } from "../../test/online.ts";
import { CODE, EXPIRES_AT, PASSWORD, changeEnded, field, open, password, profileOf, row } from "../../test/personal-rows.ts";
import { BESIDE_THE_PROFILE, ME_TEXTS, anotherTabTells, profileClient } from "../../test/profile.ts";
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
    const { becomes, getOperatorLinks } = await shown("070-000 00 01");
    await page.getByRole("link", { name: meSv["me.sections.about"], exact: true }).click();
    await page.getByRole("link", { name: meSv["me.sections.personal"], exact: true }).click();
    // The section's heading has the focus, which a page that mounts anew would lose.
    await expect.element(heading(t("me.personal.title"))).toHaveFocus();
    await expect.poll(mobile).toBe("070-000 00 01");
    const name = row("Namn");
    becomes(SESSION_IN_B, "company");
    await expect.element(backLink("Testbolaget My AB")).toBeVisible();
    await expect.element(heading(t("me.personal.title"))).toHaveFocus();
    expect(row("Namn")).toBe(name);
    // The sections of the operator's links stay in the menu too, from the one read of the visit.
    expect(page.getByRole("link", { name: meSv["me.sections.privacy"], exact: true }).elements()).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(getOperatorLinks).toHaveBeenCalledTimes(1);
  });

  it("a company chosen in another tab leaves a row half filled in, and an open dialog with its password, whose change is then saved into the new company's cache", async () => {
    const { becomes, getMe, updateMe } = await shown("070-000 00 01");
    await open("Ändra namn");
    await userEvent.fill(field("Förnamn"), "Elina");
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), "070-000 00 05");
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    await userEvent.fill(password(), PASSWORD);
    getMe.mockImplementation(() => Promise.resolve(meWith(SESSION_IN_B, "070-000 00 01")));
    becomes(SESSION_IN_B, "company");
    // The page behind the dialog, which a screen reader does not reach now.
    await expect.poll(() => document.querySelector("header a[href='/']")?.textContent).toBe("Tillbaka till Testbolaget My AB");
    await expect.poll(() => getMe.mock.calls.length).toBe(2);
    await expect.poll(line).toBeNull();
    await expect.element(password()).toHaveFocus();
    expect((password().element() as HTMLInputElement).value).toBe(PASSWORD);
    updateMe.mockImplementation(() => Promise.resolve(profileOf(meWith(SESSION_IN_B, "070-000 00 05"))));
    await userEvent.keyboard("{Enter}");
    await expect.poll(mobile).toBe("070-000 00 05");
    await expect.element(field("Förnamn")).toHaveValue("Elina");
    // The new cache has the answer, with nothing read again.
    expect(updateMe).toHaveBeenCalledTimes(1);
    expect(getMe).toHaveBeenCalledTimes(2);
  });

  it("a company chosen in another tab leaves the code step of a new e-mail address with the code typed so far, whose answer goes into the new company's cache", async () => {
    const waiting = { emailChange: { email: "elin.ny@example.org", expiresAt: EXPIRES_AT } };
    const { becomes, getMe, confirmPersonalEmail } = await shown("070-000 00 01", waiting);
    await userEvent.fill(field("Verifieringskod"), CODE.slice(0, 4));
    becomes(SESSION_IN_B, "company");
    await expect.element(backLink("Testbolaget My AB")).toBeVisible();
    await expect.poll(() => getMe.mock.calls.length).toBe(2);
    await expect.poll(line).toBeNull();
    await expect.element(field("Verifieringskod")).toHaveFocus();
    await expect.element(field("Verifieringskod")).toHaveValue(CODE.slice(0, 4));
    confirmPersonalEmail.mockImplementation(() => Promise.resolve(profileOf(changeEnded({ ...meWith(SESSION_IN_B, "070-000 00 01"), ...waiting }, "confirmed"))));
    await userEvent.type(field("Verifieringskod"), CODE.slice(4));
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => row("Personlig e-post")?.querySelector("dd")?.textContent).toBe("elin.ny@example.org");
    expect(confirmPersonalEmail.mock.calls.map(([body]) => body)).toEqual([{ code: CODE }]);
    expect(getMe).toHaveBeenCalledTimes(2);
  });

  it("the rows then show the new cache's answer", async () => {
    const { becomes, getMe } = await shown("070-000 00 01");
    const again = deferred<Me>();
    getMe.mockImplementation(() => again.promise);
    const before = row("Mobilnummer");
    becomes(SESSION_IN_B, "company");
    await expect.element(backLink("Testbolaget My AB")).toBeVisible();
    // The values wait for the new cache's read, with the thin line over them, and the rows stay.
    await expect.poll(line).not.toBeNull();
    expect(row("Mobilnummer")).toBe(before);
    expect(mobile()).toBe("070-000 00 01");
    again.resolve(meWith(SESSION_IN_B, "070-000 00 02"));
    await expect.poll(mobile).toBe("070-000 00 02");
    expect(line()).toBeNull();
    expect(row("Mobilnummer")).toBe(before);
    // They follow the new cache from here on: the tab's return reads it again.
    getMe.mockImplementation(() => Promise.resolve(meWith(SESSION_IN_B, "070-000 00 03")));
    window.dispatchEvent(new Event("focus"));
    await expect.poll(mobile).toBe("070-000 00 03");
    expect(getMe).toHaveBeenCalledTimes(3);
  });

  it("another tab's choice of the same company, which empties getMe's answer, leaves the rows while it is read again (plan 2.5)", async () => {
    const { becomes, getMe } = await shown("070-000 00 01");
    const again = deferred<Me>();
    getMe.mockImplementation(() => again.promise);
    const before = row("Mobilnummer");
    becomes(SESSION_IN_COMPANY, "company");
    await expect.poll(() => getMe.mock.calls.length).toBe(2);
    await expect.poll(line).not.toBeNull();
    expect(row("Mobilnummer")).toBe(before);
    again.resolve(meWith(SESSION_IN_COMPANY, "070-000 00 02"));
    await expect.poll(mobile).toBe("070-000 00 02");
    expect(row("Mobilnummer")).toBe(before);
  });

  it("a getMe of the new cache that fails leaves the rows, and says that they may be old", async () => {
    const { becomes, getMe } = await shown("070-000 00 01");
    getMe.mockImplementation(() => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))));
    becomes(SESSION_IN_B, "company");
    await expect.element(page.getByRole("alert").filter({ hasText: t("me.page.old") })).toBeVisible();
    expect(mobile()).toBe("070-000 00 01");
    expect(line()).toBeNull();
  });

  it("a getMe of the new cache that waits for the connection leaves the rows, with nothing more than the offline bar", async () => {
    const { becomes, getMe } = await shown("070-000 00 01");
    const read = deferred<Me>();
    getMe.mockImplementation(() => read.promise);
    becomes(SESSION_IN_B, "company");
    await expect.poll(() => getMe.mock.calls.length).toBe(2);
    await expect.element(backLink("Testbolaget My AB")).toBeVisible();
    goOffline();
    read.reject(dropped());
    await expect.element(page.getByText(t("me.page.offline"), { exact: true })).toBeVisible();
    await expect.poll(line).toBeNull();
    expect(mobile()).toBe("070-000 00 01");
    expect(document.querySelector("#content [role=status]")).toBeNull();
    getMe.mockImplementation(() => Promise.resolve(meWith(SESSION_IN_B, "070-000 00 02")));
    goOnline();
    await expect.poll(mobile).toBe("070-000 00 02");
  });

  it("another person signed in in another tab gets /me anew", async () => {
    const { becomes, getMe } = await shown("070-000 00 01");
    const theirs = deferred<Me>();
    getMe.mockImplementation(() => theirs.promise);
    becomes(ANOTHER_IN_COMPANY, "signed-in");
    await expect.element(page.getByText(t("me.page.welcome", { name: "Måns" }), { exact: true })).toBeVisible();
    // Nothing of the first person's stays, and nothing of the other's shows before it has come.
    expect(row("Mobilnummer")).toBeUndefined();
    expect(document.body.textContent).not.toContain("070-000 00 01");
    theirs.resolve(meWith(ANOTHER_IN_COMPANY, "070-000 00 04"));
    await expect.poll(mobile).toBe("070-000 00 04");
    expect(row("Namn")?.querySelector("dd")?.textContent).toBe("Måns Ek Fjällsta");
  });
});
