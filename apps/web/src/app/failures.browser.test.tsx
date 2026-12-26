// SPDX-License-Identifier: AGPL-3.0-only

// The three failure looks (issue #13, I30; S2's frame half; plan 2.9;
// docs/design/rules.md, section 5). In the frame: a 403 shows the
// you-may-not look, with the label of the permission that is needed, that a
// system administrator can grant it, and no retry; a 500 the
// server-failed look, with "Försök igen" and "Kopiera fel-ID", which copies
// the answer's error id; a timeout the same look with no error id; offline
// one bar under the top bar, in the warning look with wifi-off, and every
// action that needs the server says "Kräver anslutning" where a person sees
// it, beside the action or as a button's tooltip, and sends nothing;
// a call that the browser's going offline failed shows the bar alone, never
// the server-failed look, and lists that it would have read again keep
// their rows; where a read has given nothing yet, the permissions that the
// menu needs among them, "Kräver anslutning" stands
// in its place, not a skeleton that never ends; a session that could not be
// read so shows the offline bar, and is read again once the browser is
// online; a refusal whose pointer names a field on the screen shows on that
// field.
// The company picker's page, outside the frame, keeps login.md's way: a bar
// at the top, and the same reason on its actions. The people and companies
// are made up.

import type { Company, Me, MyAppearance, Operations, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { COMPANY, COMPANY_B, MY_APPEARANCE, NO_METHODS, SESSION, SESSION_IN_COMPANY, choiceOf, companiesPage, deferred, fakeClient, madeUpCompanies, meIn, refusal } from "../../test/fake-client.ts";
import { dropped, goOffline, goOnline } from "../../test/online.ts";
import { readsAgain } from "../../test/read-again.ts";
import { renderApp } from "../../test/render-app.tsx";
import { openUserMenu } from "../../test/user-menu.ts";
import { CallFailed } from "../api/call.ts";
import { SKELETON_AFTER_MS } from "./loading.tsx";
import { TAB_CHANNEL } from "./tabs.ts";

const { t } = translator("sv", sv);

/** A third company, which a later read of the lists gives. */
const [COMPANY_C] = madeUpCompanies(1) as [Company];

const ERROR_ID = "0c0ffee0-0000-4000-8000-0000000000e2";

/** The frame in COMPANY, whose getMe answers as `me` gives. */
function frameClient(me: () => Promise<Me>, more: Partial<Operations> = {}) {
  return fakeClient({
    getSession: () => Promise.resolve(SESSION_IN_COMPANY),
    getMe: me,
    getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
    listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
    listRecentCompanies: () => Promise.resolve({ companies: [] }),
    ...more,
  });
}

const content = () => document.querySelector("#content");

/** Expects that `element` shows "Kräver anslutning" beside its own text, in the window. */
async function expectReasonIn(element: ReturnType<typeof page.getByRole>): Promise<void> {
  await expect.element(element.getByText(t("outside.needs-connection"))).toBeVisible();
}

/** The tooltip of a button that cannot be used now. */
const tip = () => document.querySelector("[data-slot=reason-tip]");

afterEach(async () => {
  vi.restoreAllMocks();
  // The data cache hears the browser's online event too, and pauses its reads while offline: the next test starts online.
  window.dispatchEvent(new Event("online"));
  await page.viewport(1280, 800);
});

describe("the failures in the frame (I30)", () => {
  it("shows the you-may-not look for a 403: the permission's label, who can grant it, and no retry (D44)", async () => {
    await page.viewport(1280, 800);
    const permission = "users:read";
    await renderApp(frameClient(() => Promise.reject(refusal(403, "permission-missing", t("problem.permission-missing", { permission }), { permission }))), "/");
    const look = page.getByRole("alert").filter({ hasText: t("not-allowed.needs", { permission: t("permission.users:read") }) });
    await expect.element(look).toBeVisible();
    // The permission's name in the API is no word of the screen's.
    expect(look.element().textContent).not.toContain(permission);
    expect(look.element().getAttribute("data-look")).toBe("not-allowed");
    expect(content()?.contains(look.element())).toBe(true);
    expect(page.getByRole("button", { name: t("outside.retry") }).elements()).toEqual([]);
    expect(page.getByText(t("frame.me-failed")).elements()).toEqual([]);
  });

  it("shows the server-failed look for a 500, whose Kopiera fel-ID copies the answer's error id, and Försök igen reads again (S2)", async () => {
    await page.viewport(1280, 800);
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    let fail = true;
    await renderApp(frameClient(() => (fail ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error"), { errorId: ERROR_ID })) : Promise.resolve(meIn(SESSION_IN_COMPANY, [])))), "/");
    const look = page.getByRole("alert").filter({ hasText: t("frame.me-failed") });
    await expect.element(look).toBeVisible();
    expect(content()?.contains(look.element())).toBe(true);
    await look.getByRole("button", { name: t("outside.copy-error-id") }).click();
    expect(writeText).toHaveBeenCalledWith(ERROR_ID);
    fail = false;
    await look.getByRole("button", { name: t("outside.retry") }).click();
    await expect.poll(() => page.getByRole("alert").elements()).toEqual([]);
  });

  it("shows the same look for a timeout, with no error id", async () => {
    await page.viewport(1280, 800);
    await renderApp(frameClient(() => Promise.reject(new CallFailed({ kind: "timeout" }))), "/");
    const look = page.getByRole("alert").filter({ hasText: t("frame.me-failed") });
    await expect.element(look).toBeVisible();
    await expect.element(look.getByRole("button", { name: t("outside.retry") })).toBeVisible();
    expect(look.getByRole("button", { name: t("outside.copy-error-id") }).elements()).toEqual([]);
  });

  it("shows one bar under the top bar while offline, and Kräver anslutning on the actions that need the server, which send nothing", async () => {
    await page.viewport(1280, 800);
    const selectCompany = vi.fn(() => Promise.resolve(SESSION_IN_COMPANY));
    const app = await renderApp(frameClient(() => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))), { selectCompany }), "/");
    await expect.element(page.getByRole("alert").filter({ hasText: t("frame.me-failed") })).toBeVisible();
    // The switcher's lists are read while online, so its rows show while offline, where the cache reads nothing new.
    const switcher = page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") });
    await switcher.click();
    await expect.element(page.getByRole("option", { name: new RegExp(`^${COMPANY_B.name}`, "u") })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    // A screen reader reads the text that comes into a status that stood there, empty, before it.
    const header = document.querySelector("header");
    const status = header?.nextElementSibling;
    expect([status?.getAttribute("role"), status?.textContent]).toEqual(["status", ""]);
    goOffline();
    const bar = page.getByText(t("frame.offline"));
    await expect.element(bar).toBeVisible();
    expect(status?.contains(bar.element())).toBe(true);
    const look = bar.element().closest("[data-look=offline]");
    expect(look).not.toBeNull();
    expect(look?.querySelector("svg")).not.toBeNull();
    // Directly under the top bar, the whole width of the content.
    expect(look?.getBoundingClientRect().top).toBe(header?.getBoundingClientRect().bottom);
    expect(look?.getBoundingClientRect().width).toBe(header?.getBoundingClientRect().width);
    expect(content()?.contains(look ?? null)).toBe(false);
    // Försök igen of the failure.
    await expect.element(page.getByRole("button", { name: t("outside.retry") })).toHaveAccessibleDescription(t("outside.needs-connection"));
    await expect.element(page.getByRole("button", { name: t("outside.retry") })).toHaveAttribute("aria-disabled", "true");
    await page.getByRole("button", { name: t("outside.retry") }).hover();
    await expect.poll(() => tip()?.textContent).toBe(t("outside.needs-connection"));
    // The switcher's rows.
    await switcher.click();
    const row = page.getByRole("option", { name: new RegExp(`^${COMPANY_B.name}`, "u") });
    await expect.element(row).toHaveAttribute("aria-disabled", "true");
    await expect.element(row).toHaveAccessibleDescription(t("outside.needs-connection"));
    await expectReasonIn(row);
    await row.click({ force: true });
    // Enter in the search, with the row active, chooses it no more than a click.
    await page.getByRole("combobox", { name: t("companies.search") }).click();
    await userEvent.keyboard("{ArrowUp}{ArrowUp}{ArrowUp}{ArrowDown}");
    await expect.element(row).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Enter}");
    // Nor does the foot leave for the picker's page, whose file and lists need the server.
    const foot = page.getByRole("link", { name: t("companies.all") });
    await expect.element(foot).toHaveAttribute("aria-disabled", "true");
    await expect.element(foot).toHaveAccessibleDescription(t("outside.needs-connection"));
    await expectReasonIn(foot);
    await foot.click({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(selectCompany).not.toHaveBeenCalled();
    expect(app.location()).toBe("/");
    // The bar goes by itself once the browser is online again, and the foot leads to the picker's page.
    goOnline();
    await expect.element(bar).not.toBeInTheDocument();
    await foot.click();
    // The page's file may take a while to come.
    await expect.poll(() => app.location(), { timeout: 10_000 }).toBe("/companies");
  });

  it("shows a refusal whose pointer names a field on that field: the switcher's search", async () => {
    await page.viewport(1280, 800);
    const detail = "Made-up detail of invalid-value at /query.";
    const problem = refusal(400, "invalid-request", "Made-up detail of invalid-request.", { errors: [{ code: "invalid-value", pointer: "/query", detail }] });
    await renderApp(frameClient(() => Promise.resolve(meIn(SESSION_IN_COMPANY, [])), { listCompanies: () => Promise.reject(problem) }), "/");
    await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") }).click();
    const search = page.getByRole("combobox", { name: t("companies.search") });
    await expect.element(search).toHaveAttribute("aria-invalid", "true");
    await expect.element(search).toHaveAccessibleDescription(detail);
  });
});

describe("the company picker's page while offline", () => {
  it("shows a bar at the top, and Kräver anslutning on the rows, the leave and the logout, which send nothing", async () => {
    const selectCompany = vi.fn(() => Promise.resolve(SESSION_IN_COMPANY));
    const leaveCompany = vi.fn(() => Promise.resolve());
    const logout = vi.fn(() => Promise.resolve());
    await renderApp(
      fakeClient({
        getSession: () => Promise.resolve(SESSION),
        listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
        listRecentCompanies: () => Promise.resolve({ companies: [choiceOf(COMPANY_B)] }),
        selectCompany,
        leaveCompany,
        logout,
        getLoginMethods: () => Promise.resolve(NO_METHODS),
      }),
      "/companies",
    );
    const row = page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") });
    await expect.element(row).toBeVisible();
    goOffline();
    const bar = page.getByText(t("companies.offline"));
    await expect.element(bar).toBeVisible();
    expect(bar.element().closest("[data-look=offline]")).not.toBeNull();
    // The bar stands at the top of the card, before the heading.
    expect(bar.element().compareDocumentPosition(page.getByRole("heading", { level: 1 }).element())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await expect.element(row).toHaveAttribute("aria-disabled", "true");
    await expect.element(row).toHaveAccessibleDescription(t("outside.needs-connection"));
    await expectReasonIn(row);
    await row.hover();
    // A row that chooses nothing does not look as if it did.
    expect(getComputedStyle(row.element()).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    await row.click({ force: true });
    const out = page.getByRole("button", { name: t("session.logout") });
    await expect.element(out).toHaveAccessibleDescription(t("outside.needs-connection"));
    await out.hover();
    await expect.poll(() => tip()?.textContent).toBe(t("outside.needs-connection"));
    await out.click({ force: true });
    await page.getByRole("button", { name: t("companies.row-menu", { company: COMPANY.name }) }).click();
    const leave = page.getByRole("menuitem", { name: t("companies.leave") });
    await expect.element(leave).toHaveAttribute("aria-disabled", "true");
    await expect.element(leave).toHaveAccessibleDescription(t("outside.needs-connection"));
    await expectReasonIn(leave);
    await leave.click({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(selectCompany).not.toHaveBeenCalled();
    expect(leaveCompany).not.toHaveBeenCalled();
    expect(logout).not.toHaveBeenCalled();
  });
});

describe("a call that fails because the browser went offline while it ran", () => {
  it.each(["Språk", "the logout", "the permissions' read", "Kortkommandon's read of the switch"] as const)(
    "shows %s's failure as the bar alone, not the server-failed look (rules.md, section 5)",
    async (what) => {
      await page.viewport(1280, 800);
      const held = deferred<never>();
      const client = frameClient(() => (what === "the permissions' read" ? held.promise : Promise.resolve(meIn(SESSION_IN_COMPANY, []))), {
        updateMe: () => held.promise,
        logout: () => held.promise,
        getMyAppearance: () => (what === "Kortkommandon's read of the switch" ? held.promise : Promise.resolve(MY_APPEARANCE)),
      });
      await renderApp(client, "/");
      await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
      if (what === "Språk") {
        await openUserMenu();
        await page.getByRole("menuitem", { name: new RegExp(`^${t("user-menu.language")}`, "u") }).click();
        await page.getByRole("menuitemradio", { name: t("language.en") }).click();
      } else if (what === "the logout") {
        await openUserMenu();
        await page.getByRole("menuitem", { name: t("session.logout") }).click();
      } else if (what === "Kortkommandon's read of the switch") {
        await openUserMenu();
        await page.getByRole("menuitem", { name: new RegExp(`^${t("user-menu.shortcuts")}`, "u") }).click();
        await expect.element(page.getByRole("dialog", { name: t("shortcuts.title") })).toBeVisible();
      }
      await expect.poll(() => page.getByRole("menu").elements()).toEqual([]);
      goOffline();
      held.reject(dropped());
      await expect.element(page.getByText(t("frame.offline"))).toBeVisible();
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(page.getByRole("alert").elements()).toEqual([]);
      expect(document.querySelector(".lucide-server-off")).toBeNull();
      expect(document.body.textContent).not.toContain(t("outside.retry"));
    },
  );

  it("keeps the switcher's rows when the network drops the read that an opening makes again, and reads it once more when the browser is online", async () => {
    await page.viewport(1280, 800);
    let answer: () => Promise<ReturnType<typeof companiesPage>> = () => Promise.resolve(companiesPage([COMPANY, COMPANY_B]));
    const listCompanies = vi.fn(() => answer());
    await renderApp(frameClient(() => Promise.resolve(meIn(SESSION_IN_COMPANY, [])), { listCompanies }), "/");
    const switcher = page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") });
    const options = page.getByRole("option");
    await switcher.click();
    await expect.poll(() => options.elements().length).toBe(2);
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    const held = deferred<never>();
    answer = () => held.promise;
    await switcher.click();
    await expect.poll(() => listCompanies.mock.calls.length).toBe(2);
    goOffline();
    held.reject(dropped());
    await expect.element(page.getByText(t("frame.offline"))).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(options.elements()).toHaveLength(2);
    expect(page.getByRole("alert").elements()).toEqual([]);
    answer = () => Promise.resolve(companiesPage([COMPANY, COMPANY_B, COMPANY_C]));
    goOnline();
    await expect.poll(() => options.elements().length).toBe(3);
  });

  it("says Kräver anslutning where the switcher's rows go when it opens for the first time while offline, with no skeleton, and reads them once the browser is online", async () => {
    await page.viewport(1280, 800);
    await renderApp(frameClient(() => Promise.resolve(meIn(SESSION_IN_COMPANY, []))), "/");
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    goOffline();
    await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") }).click();
    const popover = page.getByRole("dialog", { name: t("companies.switch") });
    await expect.element(popover.getByRole("status")).toHaveTextContent(t("outside.needs-connection"));
    // A listbox holds rows alone, so there is none without a row, and the search, which has focus, says why.
    const list = page.getByRole("listbox", { name: t("companies.switch") });
    expect(list.elements()).toEqual([]);
    const search = popover.getByRole("combobox");
    await expect.element(search).toHaveAttribute("aria-expanded", "false");
    await expect.element(search).not.toHaveAttribute("aria-controls");
    await expect.element(search).toHaveAccessibleDescription(t("outside.needs-connection"));
    await new Promise((resolve) => setTimeout(resolve, SKELETON_AFTER_MS + 100));
    expect(popover.element().querySelector("[data-slot=loading], [aria-busy=true]")).toBeNull();
    goOnline();
    await expect.poll(() => list.getByRole("option").elements().length).toBe(2);
    await expect.element(search).toHaveAttribute("aria-expanded", "true");
    expect(popover.getByRole("status").elements()).toEqual([]);
  });

  it("says Kräver anslutning, and shows no failure, when the network drops the first read of both lists, and keeps the rows of both when it drops the next", async () => {
    await page.viewport(1280, 800);
    let all = deferred<ReturnType<typeof companiesPage>>();
    let recent = deferred<{ readonly companies: ReturnType<typeof choiceOf>[] }>();
    const listCompanies = vi.fn(() => all.promise);
    const listRecentCompanies = vi.fn(() => recent.promise);
    await renderApp(frameClient(() => Promise.resolve(meIn(SESSION_IN_COMPANY, [])), { listCompanies, listRecentCompanies }), "/");
    const switcher = page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") });
    await switcher.click();
    await expect.poll(() => listRecentCompanies.mock.calls.length).toBe(1);
    const popover = page.getByRole("dialog", { name: t("companies.switch") });
    const drop = () => {
      goOffline();
      all.reject(dropped());
      recent.reject(dropped());
    };
    drop();
    await expect.element(popover.getByRole("status")).toHaveTextContent(t("outside.needs-connection"));
    expect(page.getByRole("alert").elements()).toEqual([]);
    all = deferred();
    recent = deferred();
    goOnline();
    all.resolve(companiesPage([COMPANY, COMPANY_B]));
    recent.resolve({ companies: [choiceOf(COMPANY_B)] });
    await expect.poll(() => popover.getByRole("option").elements().length).toBe(3);
    // The next opening reads both again, and the network drops both reads.
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    const calls = listRecentCompanies.mock.calls.length;
    all = deferred();
    recent = deferred();
    await switcher.click();
    await expect.poll(() => listRecentCompanies.mock.calls.length).toBe(calls + 1);
    drop();
    await expect.element(page.getByText(t("frame.offline"))).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(popover.getByRole("option").elements()).toHaveLength(3);
    expect(popover.getByRole("status").elements()).toEqual([]);
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("keeps Senaste's rows in the switcher's listbox, and says Kräver anslutning beside it, when the network drops Alla företag alone", async () => {
    await page.viewport(1280, 800);
    const all = deferred<never>();
    await renderApp(
      frameClient(() => Promise.resolve(meIn(SESSION_IN_COMPANY, [])), { listCompanies: () => all.promise, listRecentCompanies: () => Promise.resolve({ companies: [choiceOf(COMPANY_B)] }) }),
      "/",
    );
    await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") }).click();
    const list = page.getByRole("listbox", { name: t("companies.switch") });
    await expect.element(list.getByRole("option")).toBeVisible();
    goOffline();
    all.reject(dropped());
    const line = page.getByRole("dialog", { name: t("companies.switch") }).getByRole("status");
    await expect.element(line).toHaveTextContent(t("outside.needs-connection"));
    expect(list.element().contains(line.element())).toBe(false);
    expect(list.element().compareDocumentPosition(line.element())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // Its children are what ARIA lets a listbox hold: groups of rows, and rows.
    expect([...list.element().children].map((child) => child.getAttribute("role"))).toEqual(["group"]);
    await expect.element(list.getByRole("option")).toBeVisible();
  });

  it("keeps the picker's rows when the network drops a read of them again, and says Kräver anslutning in their place when it drops the first read", async () => {
    let answer: () => Promise<ReturnType<typeof companiesPage>> = () => Promise.resolve(companiesPage([COMPANY, COMPANY_B]));
    const listCompanies = vi.fn(() => answer());
    const client = fakeClient({ getSession: () => Promise.resolve(SESSION), listCompanies, listRecentCompanies: () => Promise.resolve({ companies: [choiceOf(COMPANY_B)] }) });
    const readAgain = readsAgain();
    const first = await renderApp(client, "/companies");
    const rows = page.getByRole("button", { name: /^Testbolaget/u });
    await expect.poll(() => rows.elements().length).toBe(3);
    let held = deferred<never>();
    answer = () => held.promise;
    readAgain();
    await expect.poll(() => listCompanies.mock.calls.length).toBe(2);
    goOffline();
    held.reject(dropped());
    await expect.element(page.getByText(t("companies.offline"))).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(rows.elements()).toHaveLength(3);
    expect(page.getByRole("alert").elements()).toEqual([]);
    await first.shown.unmount();
    // A page that has read no list yet, which the data cache reads once it hears that the browser is online.
    held = deferred<never>();
    await renderApp(client, "/companies");
    await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toBeVisible();
    goOnline();
    await expect.poll(() => listCompanies.mock.calls.length).toBe(3);
    goOffline();
    held.reject(dropped());
    await expect.poll(() => [...document.querySelectorAll("p")].some((line) => line.textContent === t("outside.needs-connection") && line.checkVisibility())).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, SKELETON_AFTER_MS + 100));
    expect(document.querySelector("[data-slot=loading]")).toBeNull();
    // Senaste has its row, and the line stands where Alla företag goes.
    expect(rows.elements()).toHaveLength(1);
    answer = () => Promise.resolve(companiesPage([COMPANY, COMPANY_B]));
    goOnline();
    await expect.poll(() => rows.elements().length).toBe(3);
  });

  it.each(["waits for the connection", "is dropped by the network"] as const)(
    "says Kräver anslutning in the menu, with no skeleton and nothing busy, when the first read of the permissions %s, and reads them once the browser is online",
    async (how) => {
      await page.viewport(1280, 800);
      const session = deferred<Session>();
      let me = deferred<Me>();
      const getMe = vi.fn(() => me.promise);
      await renderApp(frameClient(getMe, { getSession: () => session.promise }), "/");
      if (how === "waits for the connection") {
        // The data cache holds the frame's reads back, as it does when a frame comes just as the browser goes offline.
        goOffline();
        session.resolve(SESSION_IN_COMPANY);
      } else {
        session.resolve(SESSION_IN_COMPANY);
        await expect.poll(() => getMe.mock.calls.length).toBe(1);
        goOffline();
        me.reject(dropped());
        me = deferred();
      }
      const calls = how === "waits for the connection" ? 0 : 1;
      const nav = page.getByRole("navigation", { name: t("frame.menu") });
      await expect.element(nav.getByRole("status")).toHaveTextContent(t("outside.needs-connection"));
      await expect.element(nav.getByText(t("outside.needs-connection"))).toBeVisible();
      await new Promise((resolve) => setTimeout(resolve, SKELETON_AFTER_MS + 100));
      expect(nav.element().getAttribute("aria-busy")).toBeNull();
      expect(nav.element().querySelector("[data-slot=loading]")).toBeNull();
      expect(getMe).toHaveBeenCalledTimes(calls);
      // The entry that needs no permission stays.
      await expect.element(nav.getByRole("link", { name: t("start.title") })).toBeVisible();
      // Collapsed to its icons, the sidebar has room for an icon, and the words show as its tooltip, as the entries' do.
      await page.getByRole("button", { name: t("frame.menu"), exact: true }).click();
      await expect.poll(() => document.querySelector("[data-slot=sidebar-container]")?.getBoundingClientRect().width).toBe(56);
      const words = nav.getByText(t("outside.needs-connection"));
      await expect.poll(() => words.element().getBoundingClientRect().width).toBe(1);
      const icon = nav.getByRole("status").element().querySelector("svg");
      expect(icon?.checkVisibility()).toBe(true);
      const drawn = icon?.getBoundingClientRect();
      expect(drawn?.left).toBeGreaterThanOrEqual(0);
      expect(drawn?.right).toBeLessThanOrEqual(56);
      await nav.getByRole("status").hover();
      await expect.poll(() => document.querySelector("[data-slot=tooltip-content]")?.textContent).toBe(t("outside.needs-connection"));
      goOnline();
      await expect.poll(() => getMe.mock.calls.length).toBe(calls + 1);
      await expect.element(nav.getByRole("status")).not.toBeInTheDocument();
      await expect.element(nav).toHaveAttribute("aria-busy", "true");
      me.resolve(meIn(SESSION_IN_COMPANY, []));
      await expect.element(nav).not.toHaveAttribute("aria-busy");
      expect(page.getByRole("alert").elements()).toEqual([]);
    },
  );

  it("says Kräver anslutning where Kortkommandon's switch goes, and reads it again once the browser is online, with a skeleton meanwhile", async () => {
    await page.viewport(1280, 800);
    let held = deferred<MyAppearance>();
    const getMyAppearance = vi.fn(() => held.promise);
    await renderApp(frameClient(() => Promise.resolve(meIn(SESSION_IN_COMPANY, [])), { getMyAppearance }), "/");
    await openUserMenu();
    await page.getByRole("menuitem", { name: new RegExp(`^${t("user-menu.shortcuts")}`, "u") }).click();
    const dialog = page.getByRole("dialog", { name: t("shortcuts.title") });
    await expect.element(dialog).toBeVisible();
    goOffline();
    held.reject(dropped());
    await expect.element(page.getByText(t("frame.offline"))).toBeVisible();
    await expect.element(dialog.getByRole("status")).toHaveTextContent(t("outside.needs-connection"));
    expect(dialog.element().querySelector("[aria-busy=true]")).toBeNull();
    held = deferred<MyAppearance>();
    vi.restoreAllMocks();
    window.dispatchEvent(new Event("online"));
    await expect.poll(() => getMyAppearance.mock.calls.length).toBe(2);
    await expect.poll(() => dialog.element().querySelector("[aria-busy=true] [data-slot=loading]")).not.toBeNull();
    held.resolve(MY_APPEARANCE);
    await expect.element(dialog.getByRole("switch", { name: t("shortcuts.single-key") })).toBeVisible();
    expect(dialog.element().querySelector("[data-slot=loading]")).toBeNull();
  });

  it("says Kräver anslutning where Kortkommandon's switch goes while its first read waits for the connection, with no skeleton", async () => {
    await page.viewport(1280, 800);
    const session = deferred<Session>();
    const getMyAppearance = vi.fn(() => Promise.resolve(MY_APPEARANCE));
    await renderApp(frameClient(() => Promise.resolve(meIn(SESSION_IN_COMPANY, [])), { getSession: () => session.promise, getMyAppearance }), "/");
    // The data cache holds the frame's reads back, as it does when the frame of another company comes just as the browser goes offline.
    goOffline();
    session.resolve(SESSION_IN_COMPANY);
    await openUserMenu();
    await page.getByRole("menuitem", { name: new RegExp(`^${t("user-menu.shortcuts")}`, "u") }).click();
    const dialog = page.getByRole("dialog", { name: t("shortcuts.title") });
    await expect.element(dialog.getByRole("status")).toHaveTextContent(t("outside.needs-connection"));
    expect(getMyAppearance).not.toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, SKELETON_AFTER_MS + 100));
    expect(dialog.element().querySelector("[data-slot=loading], [aria-busy=true]")).toBeNull();
    goOnline();
    await expect.element(dialog.getByRole("switch", { name: t("shortcuts.single-key") })).toBeVisible();
  });
});

describe("a session that cannot be read because the browser went offline", () => {
  const bar = () => page.getByRole("status").filter({ hasText: t("app.session-offline") });

  it.each(["the first read", "the read that another tab's news brings"] as const)("shows the offline bar, not the server-failed look, for %s, and reads the session once more when the browser is online", async (which) => {
    await page.viewport(1280, 800);
    let read = deferred<Session>();
    const getSession = vi.fn(() => read.promise);
    await renderApp(frameClient(() => Promise.resolve(meIn(SESSION_IN_COMPANY, [])), { getSession }), "/");
    if (which === "the read that another tab's news brings") {
      read.resolve(SESSION_IN_COMPANY);
      await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
      read = deferred();
      const other = new BroadcastChannel(TAB_CHANNEL);
      other.postMessage({ news: "company" });
      other.close();
    }
    const calls = which === "the first read" ? 1 : 2;
    await expect.poll(() => getSession.mock.calls.length).toBe(calls);
    goOffline();
    read.reject(dropped());
    await expect.element(bar()).toBeVisible();
    // The person may be signed in: the bar says nothing of a sign-in, as the login page's does (#242).
    expect(document.body.textContent).not.toContain(t("outside.offline"));
    expect(bar().element().getAttribute("data-look")).toBe("offline");
    expect(page.getByRole("alert").elements()).toEqual([]);
    expect(page.getByRole("button", { name: t("outside.retry") }).elements()).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(getSession).toHaveBeenCalledTimes(calls);
    // A read that the network drops again waits for the next time that the browser is online.
    read = deferred();
    goOnline();
    await expect.poll(() => getSession.mock.calls.length).toBe(calls + 1);
    goOffline();
    read.reject(dropped());
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.element(bar()).toBeVisible();
    read = deferred();
    read.resolve(SESSION_IN_COMPANY);
    goOnline();
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    expect(getSession).toHaveBeenCalledTimes(calls + 2);
    expect(bar().elements()).toEqual([]);
  });

  it("reads the session at once when the browser is back before the failure shows", async () => {
    const getSession = vi.fn(() => Promise.resolve(SESSION_IN_COMPANY)).mockImplementationOnce(() => {
      // The network dropped the read, and the browser hears that it is online again before React shows the failure.
      vi.spyOn(navigator, "onLine", "get").mockReturnValueOnce(false).mockReturnValue(true);
      return Promise.reject(dropped());
    });
    await renderApp(frameClient(() => Promise.resolve(meIn(SESSION_IN_COMPANY, [])), { getSession }), "/");
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    expect(getSession).toHaveBeenCalledTimes(2);
  });
});

describe("the user menu while offline", () => {
  it("is in the frame with the bar, and says Kräver anslutning on the logout", async () => {
    await page.viewport(1280, 800);
    await renderApp(frameClient(() => Promise.resolve(meIn(SESSION_IN_COMPANY, []))), "/");
    goOffline();
    await expect.element(page.getByText(t("frame.offline"))).toBeVisible();
    await openUserMenu();
    await expect.element(page.getByRole("menuitem", { name: t("session.logout") })).toHaveAccessibleDescription(t("outside.needs-connection"));
  });
});
