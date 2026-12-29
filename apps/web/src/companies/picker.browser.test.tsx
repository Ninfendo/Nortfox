// SPDX-License-Identifier: AGPL-3.0-only

// The company picker's page, /companies (issue #13, I15, I17 and I18; plan
// 2.5; docs/design/screens/login.md, section 5): a page of its own, without
// the frame. Focus starts in the search field, whose query goes to
// listCompanies as typed, once per pause of 200 ms. Down during the pause
// sends the search at once and moves to no row of the last query, and a
// new query or a new read that takes away the row with focus, or the row
// whose menu is open, gives focus back to the search field. "Senaste" comes from listRecentCompanies and hides while a
// search runs; while it is read again, its rows stay with the thin line at
// the top. "Alla företag" loads more as the page scrolls, and the count
// line shows when the total is more than the rows shown, in a status that
// stays while a search loads. A next page refused for its cursor, as after
// a restart of the server, starts the list again and keeps its rows, once.
// A row shows the initials, the name, the organisation
// number and "Systemadministratör" where the person has an admin level
// (D7). Up and Down move between the rows, which are one Tab stop, followed
// by the row's menu; the stop stays on the row with focus when Senaste
// comes after Alla företag or grows after a leave, and goes to the row in
// its place, or the last one, when a new query takes that row away. Enter chooses: selectCompany with
// a key, whose answer the session takes as it is, and the page lands on
// Startsida, with no second render of the picker. A choice that ends once
// the person has gone on to Hantera NortFox ID leaves them there. A failure
// of a row shows under the row that the person used alone. The search takes
// at most the
// 200 characters that listCompanies takes, and a failure of the lists
// keeps it: a refusal shows the server's text, on the field when its
// pointer is the query. A failure of Senaste hides no search's matches.
// The empty state puts focus on the heading when the search field had it.
// A failed choice or leave shows under its own row, also after a click on
// another row while it ran. Who is signed in, the entry of Hantera NortFox
// ID beside it (slice 2g, E1) and the logout show in every state, and a
// long address or a long word of a search breaks at 360 px, so the page
// never scrolls sideways (I36).

import type { Company, CompanyChoice, Operations, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { initialsOf } from "@nortfox/ui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import {
  COMPANY,
  COMPANY_B,
  MY_APPEARANCE,
  NO_LINKS,
  NO_METHODS,
  SESSION,
  SIGNED_OUT,
  SESSION_IN_COMPANY,
  choiceOf,
  companiesPage,
  deferred,
  fakeClient,
  madeUpCompanies,
  meIn,
  refusal,
} from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";
import { holdSearchWait } from "../../test/search-wait.ts";
import { SEARCH_MAX_LENGTH, SEARCH_PAUSE_MS, searchWait } from "./lists.ts";
// The file of the pages of /me is there before the first test, so no test's wait holds its load.
import "../me/routes.tsx";

const { t } = translator("sv", sv);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type ListInput = { readonly query?: string; readonly limit?: number; readonly cursor?: string } | undefined;

/** A client of a person with the given companies, of which `recent` were chosen last, and what the test gives beside. */
function pickerClient(companies: readonly Company[], recent: readonly Company[] = [], session: Session = SESSION, more: Partial<Operations> = {}) {
  const listCompanies = vi.fn((input: ListInput) => {
    const query = input?.query;
    const digits = (text: string) => text.replaceAll("-", "");
    const found =
      query === undefined ? companies : companies.filter((company) => company.name.includes(query.trim()) || digits(company.organizationNumber).includes(digits(query)));
    return Promise.resolve(companiesPage(found.slice(0, input?.limit ?? 100), found.length));
  });
  const selectCompany = vi.fn<(input: { readonly companyId: string }, options: { readonly idempotencyKey: string }) => Promise<Session>>((input) =>
    Promise.resolve<Session>({ ...SESSION, company: companies.find((company) => company.id === input.companyId) ?? COMPANY }),
  );
  const getSession = vi.fn(() => Promise.resolve(session));
  const listRecentCompanies = vi.fn(() => Promise.resolve({ companies: recent.map((company) => choiceOf(company)) }));
  const client = fakeClient({
    getSession,
    listCompanies,
    listRecentCompanies,
    selectCompany,
    getMe: () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])),
    getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
    ...more,
  });
  return { client, listCompanies, listRecentCompanies, selectCompany, getSession };
}

const search = () => page.getByRole("searchbox", { name: t("companies.search") });
const rowOf = (name: string) => page.getByRole("button", { name: new RegExp(`^${name}`) });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the company picker's page", () => {
  it("lists the person's companies, Senaste first, with focus in the search field (I15)", async () => {
    const { client, listCompanies } = pickerClient([COMPANY, COMPANY_B], [COMPANY_B]);
    const app = await renderApp(client, "/companies");
    await expect.element(page.getByRole("heading", { name: t("companies.recent") })).toBeVisible();
    await expect.element(page.getByRole("heading", { name: t("companies.all") })).toBeVisible();
    await expect.element(search()).toHaveFocus();
    const recent = page.getByRole("region", { name: t("companies.recent") });
    const all = page.getByRole("region", { name: t("companies.all") });
    expect(recent.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) }).elements()).toHaveLength(1);
    expect(all.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).elements()).toHaveLength(1);
    expect(all.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) }).elements()).toHaveLength(1);
    expect(listCompanies).toHaveBeenCalledWith({ limit: 40 }, expect.anything());
    expect(app.location()).toBe("/companies");
  });

  it("shows a row's initials, name, organisation number and Systemadministratör only where the person has an admin level (D7)", async () => {
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => Promise.resolve({ items: [choiceOf(COMPANY, "owner"), choiceOf(COMPANY_B)], total: 2 }),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
    });
    await renderApp(client, "/companies");
    const owned = rowOf(COMPANY.name);
    await expect.element(owned).toHaveTextContent(`${initialsOf(COMPANY.name)}${COMPANY.name}${COMPANY.organizationNumber}${t("companies.system-administrator")}`);
    await expect.element(rowOf(COMPANY_B.name)).toHaveTextContent(`${initialsOf(COMPANY_B.name)}${COMPANY_B.name}${COMPANY_B.organizationNumber}`);
    expect(rowOf(COMPANY_B.name).element().textContent).not.toContain(t("companies.system-administrator"));
    expect(page.getByRole("heading", { name: t("companies.recent") }).elements()).toEqual([]);
  });

  it("sends the query as typed, and hides Senaste while a search runs (I15)", async () => {
    const { client, listCompanies } = pickerClient([COMPANY, COMPANY_B], [COMPANY_B]);
    await renderApp(client, "/companies");
    await expect.element(page.getByRole("heading", { name: t("companies.recent") })).toBeVisible();
    listCompanies.mockClear();
    await search().fill("5999990129");
    await expect.poll(() => listCompanies.mock.calls.length).toBe(1);
    expect(listCompanies.mock.calls[0]?.[0]).toEqual({ query: "5999990129", limit: 40 });
    await expect.element(rowOf(COMPANY_B.name)).toBeVisible();
    expect(page.getByRole("heading", { name: t("companies.recent") }).elements()).toEqual([]);
    expect(rowOf(COMPANY.name).elements()).toEqual([]);
    await search().fill(" Lambda ");
    await expect.poll(() => listCompanies.mock.calls.at(-1)?.[0]).toEqual({ query: " Lambda ", limit: 40 });
  });

  it("asks the server once per pause of 200 ms, not once per key (I15)", async () => {
    const { client, listCompanies } = pickerClient([COMPANY, COMPANY_B]);
    await renderApp(client, "/companies");
    await expect.element(rowOf(COMPANY.name)).toBeVisible();
    listCompanies.mockClear();
    // The test's own wait: each key starts one, and the test ends them.
    const waits = new Map<number, { readonly end: () => void; readonly ms: number }>();
    let next = 0;
    vi.spyOn(searchWait, "start").mockImplementation((end, ms) => {
      next += 1;
      waits.set(next, { end, ms });
      return next;
    });
    vi.spyOn(searchWait, "stop").mockImplementation((wait) => {
      waits.delete(wait);
    });
    for (const text of ["L", "La", "Lam"]) {
      await search().fill(text);
    }
    // Each key stopped the wait of the key before it: one wait is left, of 200 ms, and no call has gone.
    expect([...waits.values()].map((wait) => wait.ms)).toEqual([SEARCH_PAUSE_MS]);
    expect(SEARCH_PAUSE_MS).toBe(200);
    expect(listCompanies).not.toHaveBeenCalled();
    for (const wait of waits.values()) {
      wait.end();
    }
    await expect.poll(() => listCompanies.mock.calls.length).toBe(1);
    expect(listCompanies.mock.calls[0]?.[0]).toEqual({ query: "Lam", limit: 40 });
  });

  it("moves to no row of the last query with Down while the search pauses: the search goes at once, and Down moves once its rows have come", async () => {
    const { client, listCompanies, selectCompany } = pickerClient([COMPANY, COMPANY_B], [COMPANY_B]);
    await renderApp(client, "/companies");
    await expect.element(page.getByRole("region", { name: t("companies.recent") })).toBeVisible();
    const wait = holdSearchWait();
    listCompanies.mockClear();
    await search().fill("Lambda");
    await userEvent.keyboard("{ArrowDown}");
    // Senaste's row, which "Lambda" does not match, takes no focus, and the pause ends with the key.
    await expect.element(search()).toHaveFocus();
    expect(wait.waiting()).toBe(0);
    await expect.poll(() => listCompanies.mock.calls.at(-1)?.[0]).toEqual({ query: "Lambda", limit: 40 });
    await expect.element(rowOf(COMPANY.name)).toBeVisible();
    expect(page.getByRole("heading", { name: t("companies.recent") }).elements()).toEqual([]);
    await expect.element(search()).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(rowOf(COMPANY.name)).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => selectCompany.mock.calls.length).toBe(1);
    expect(selectCompany.mock.calls[0]?.[0]).toEqual({ companyId: COMPANY.id });
  });

  it("shows the thin line while Senaste alone is read again, and keeps its rows (rules.md, section 5)", async () => {
    const { client, listRecentCompanies } = pickerClient([COMPANY, COMPANY_B], [COMPANY_B]);
    await renderApp(client, "/companies");
    const recent = page.getByRole("region", { name: t("companies.recent") });
    await expect.element(recent).toBeVisible();
    const wait = holdSearchWait();
    await search().fill("Lambda");
    wait.end();
    await expect.element(recent).not.toBeInTheDocument();
    // The search goes: Senaste is read again, and its answer is held, while Alla företag answers at once.
    const again = deferred<{ companies: CompanyChoice[] }>();
    listRecentCompanies.mockImplementationOnce(() => again.promise);
    await search().fill("");
    wait.end();
    await expect.poll(() => listRecentCompanies.mock.calls.length).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(document.querySelector("[data-slot=refreshing]")).not.toBeNull();
    await expect.element(recent.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) })).toBeVisible();
    again.resolve({ companies: [choiceOf(COMPANY_B)] });
    await expect.poll(() => document.querySelector("[data-slot=refreshing]")).toBeNull();
  });

  it("gives focus back to the search field when a new query takes away the row that had it", async () => {
    const { client } = pickerClient([COMPANY, COMPANY_B], [COMPANY_B]);
    await renderApp(client, "/companies");
    const recentRow = page.getByRole("region", { name: t("companies.recent") }).getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) });
    await expect.element(recentRow).toBeVisible();
    const wait = holdSearchWait();
    await search().fill("Lambda");
    await userEvent.tab();
    await expect.element(recentRow).toHaveFocus();
    // The pause ends: Senaste hides, and its row with it.
    wait.end();
    await expect.element(rowOf(COMPANY.name)).toBeVisible();
    await expect.element(search()).toHaveFocus();
  });

  it("leaves focus that the person put outside the rows where it is when a new query comes", async () => {
    const { client } = pickerClient([COMPANY, COMPANY_B], [COMPANY_B]);
    await renderApp(client, "/companies");
    await expect.element(page.getByRole("region", { name: t("companies.recent") })).toBeVisible();
    const wait = holdSearchWait();
    await search().fill("Lambda");
    const logout = page.getByRole("button", { name: t("session.logout") });
    (logout.element() as HTMLElement).focus();
    wait.end();
    await expect.element(rowOf(COMPANY.name)).toBeVisible();
    await expect.element(logout).toHaveFocus();
  });

  it("gives the focus to the search field also when the row that had it goes while the person is in another window", async () => {
    const { client } = pickerClient([COMPANY, COMPANY_B], [COMPANY_B]);
    await renderApp(client, "/companies");
    const recentRow = page.getByRole("region", { name: t("companies.recent") }).getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) });
    await expect.element(recentRow).toBeVisible();
    const wait = holdSearchWait();
    await search().fill("Lambda");
    await userEvent.tab();
    await expect.element(recentRow).toHaveFocus();
    // The window loses the focus: the browser tells the row so, and the row stays the document's active element.
    recentRow.element().dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    wait.end();
    await expect.poll(() => recentRow.elements()).toEqual([]);
    await expect.element(search()).toHaveFocus();
  });

  it("moves no focus when a new query takes away a row that the person has moved on from, and nothing has the focus", async () => {
    const { client } = pickerClient([COMPANY, COMPANY_B], [COMPANY_B]);
    await renderApp(client, "/companies");
    const recentRow = page.getByRole("region", { name: t("companies.recent") }).getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) });
    await expect.element(recentRow).toBeVisible();
    const wait = holdSearchWait();
    await search().fill("Lambda");
    await userEvent.tab();
    await expect.element(recentRow).toHaveFocus();
    (recentRow.element() as HTMLElement).blur();
    wait.end();
    await expect.poll(() => recentRow.elements()).toEqual([]);
    await expect.element(rowOf(COMPANY.name)).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(document.activeElement).toBe(document.body);
  });

  it("gives the focus to the search field when a new read of the lists takes away the row that had it", async () => {
    const { client, listRecentCompanies } = pickerClient([COMPANY, COMPANY_B], [COMPANY_B]);
    await renderApp(client, "/companies");
    const recentRow = page.getByRole("region", { name: t("companies.recent") }).getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) });
    await expect.element(recentRow).toBeVisible();
    // A search hides Senaste, and its end shows the rows from before while they are read again.
    const again = deferred<{ companies: never[] }>();
    listRecentCompanies.mockImplementation(() => again.promise);
    await search().fill("Lambda");
    await expect.poll(() => recentRow.elements()).toEqual([]);
    await search().fill("");
    await expect.element(recentRow).toBeVisible();
    (recentRow.element() as HTMLElement).focus();
    again.resolve({ companies: [] });
    await expect.poll(() => recentRow.elements()).toEqual([]);
    await expect.element(search()).toHaveFocus();
  });

  it("gives the focus to the search field when a new read of the lists takes away the row whose menu is open", async () => {
    const { client, listRecentCompanies } = pickerClient([COMPANY, COMPANY_B], [COMPANY_B]);
    await renderApp(client, "/companies");
    const recent = page.getByRole("region", { name: t("companies.recent") });
    await expect.element(recent).toBeVisible();
    const again = deferred<{ companies: never[] }>();
    listRecentCompanies.mockImplementation(() => again.promise);
    await search().fill("Lambda");
    await expect.poll(() => recent.elements()).toEqual([]);
    await search().fill("");
    await expect.element(recent).toBeVisible();
    (recent.getByRole("button", { name: t("companies.row-menu", { company: COMPANY_B.name }) }).element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("menuitem", { name: t("companies.leave") })).toHaveFocus();
    again.resolve({ companies: [] });
    await expect.poll(() => recent.elements()).toEqual([]);
    expect(page.getByRole("menuitem").elements()).toEqual([]);
    await expect.element(search()).toHaveFocus();
  });

  it("keeps the count's status while a search loads, and changes only its text, so a screen reader reads the new count (login.md, section 5)", async () => {
    const companies = madeUpCompanies(40);
    const answer = deferred<ReturnType<typeof companiesPage>>();
    const listCompanies = vi.fn((input: ListInput) => (input?.query === undefined ? Promise.resolve(companiesPage(companies, 100, "page-2")) : answer.promise));
    const client = fakeClient({ getSession: () => Promise.resolve(SESSION), listCompanies, listRecentCompanies: () => Promise.resolve({ companies: [] }) });
    await renderApp(client, "/companies");
    await expect.element(page.getByText(t("companies.count", { shown: 40, total: 100 }))).toBeVisible();
    const heading = page.getByRole("heading", { name: t("companies.all") }).element();
    const status = heading.parentElement?.querySelector("[role=status]");
    expect(status?.textContent).toBe(t("companies.count", { shown: 40, total: 100 }));
    await search().fill("Nummer");
    await expect.poll(() => listCompanies.mock.calls.length).toBe(2);
    // While the search's answer loads, the heading row and its status stay, with no count of the last query.
    expect(status?.isConnected).toBe(true);
    expect(status?.textContent).toBe("");
    answer.resolve(companiesPage(companies, 60, "page-2"));
    await expect.poll(() => status?.textContent).toBe(t("companies.count", { shown: 40, total: 60 }));
    expect(status?.isConnected).toBe(true);
    expect(page.getByRole("heading", { name: t("companies.all") }).element().parentElement?.querySelector("[role=status]")).toBe(status);
  });

  it("shows the count line while the total is more than the rows shown, and loads more as the page scrolls (I15, D30)", async () => {
    const companies = madeUpCompanies(50);
    const listCompanies = vi.fn((input: ListInput) =>
      Promise.resolve(input?.cursor === undefined ? companiesPage(companies.slice(0, 40), 50, "page-2") : companiesPage(companies.slice(40), 50)),
    );
    const client = fakeClient({ getSession: () => Promise.resolve(SESSION), listCompanies, listRecentCompanies: () => Promise.resolve({ companies: [] }) });
    await renderApp(client, "/companies");
    await expect.element(page.getByRole("status").getByText(t("companies.count", { shown: 40, total: 50 }))).toBeVisible();
    expect(page.getByRole("region", { name: t("companies.all") }).getByRole("listitem").elements()).toHaveLength(40);
    // The heading row carries the count (login.md, section 5): beside the heading, above the rows.
    const heading = page.getByRole("heading", { name: t("companies.all") }).element();
    const count = page.getByRole("status").filter({ hasText: t("companies.count", { shown: 40, total: 50 }) }).element();
    expect(heading.parentElement?.contains(count)).toBe(true);
    const [headingBox, countBox, firstRow] = [heading.getBoundingClientRect(), count.getBoundingClientRect(), rowOf("Testbolaget Nummer 1 AB").element().getBoundingClientRect()];
    expect(countBox.top).toBeLessThan(headingBox.bottom);
    expect(countBox.bottom).toBeGreaterThan(headingBox.top);
    expect(countBox.bottom).toBeLessThanOrEqual(firstRow.top);
    rowOf("Testbolaget Nummer 40 AB").element().scrollIntoView();
    await expect.poll(() => listCompanies.mock.calls.length).toBe(2);
    expect(listCompanies.mock.calls[1]?.[0]).toEqual({ limit: 40, cursor: "page-2" });
    await expect.element(rowOf("Testbolaget Nummer 50 AB")).toBeVisible();
    expect(page.getByText(t("companies.count", { shown: 40, total: 50 })).elements()).toEqual([]);
    // With every row shown, the heading row's status says nothing.
    await expect.poll(() => heading.parentElement?.querySelector("[role=status]")?.textContent).toBe("");
    expect(page.getByText(t("companies.count", { shown: 50, total: 50 })).elements()).toEqual([]);
  });

  it("says Hämtar fler företag while the next page loads", async () => {
    const companies = madeUpCompanies(41);
    const next = deferred<ReturnType<typeof companiesPage>>();
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: (input) => (input?.cursor === undefined ? Promise.resolve(companiesPage(companies.slice(0, 40), 41, "page-2")) : next.promise),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
    });
    await renderApp(client, "/companies");
    await expect.element(rowOf("Testbolaget Nummer 40 AB")).toBeInTheDocument();
    rowOf("Testbolaget Nummer 40 AB").element().scrollIntoView();
    await expect.element(page.getByText(t("companies.loading-more"))).toBeVisible();
    next.resolve(companiesPage(companies.slice(40), 41));
    await expect.element(rowOf("Testbolaget Nummer 41 AB")).toBeVisible();
    expect(page.getByText(t("companies.loading-more")).elements()).toEqual([]);
  });

  it.each([
    ["starts the list again without it, as after a restart of the server, and keeps its rows", "once"],
    ["shows the refusal when the cursor of the page that the list started again with is refused too", "again"],
  ] as const)("when a next page is refused for its cursor, %s (docs/api.md, Lists)", async (_case, refused) => {
    const companies = madeUpCompanies(50);
    const detail = "Made-up detail of invalid-request.";
    const cursorInvalid = () => refusal(400, "invalid-request", detail, { errors: [{ code: "cursor-invalid", detail: "Made-up detail of cursor-invalid.", pointer: "/cursor" }] });
    let firstPages = 0;
    const listCompanies = vi.fn((input: ListInput) => {
      if (input?.cursor === undefined) {
        firstPages += 1;
        return Promise.resolve(companiesPage(companies.slice(0, 40), 50, firstPages === 1 ? "made-before-the-restart" : "made-after-the-restart"));
      }
      return input.cursor === "made-before-the-restart" || refused === "again" ? Promise.reject(cursorInvalid()) : Promise.resolve(companiesPage(companies.slice(40), 50));
    });
    const client = fakeClient({ getSession: () => Promise.resolve(SESSION), listCompanies, listRecentCompanies: () => Promise.resolve({ companies: [] }) });
    await renderApp(client, "/companies");
    await expect.element(rowOf("Testbolaget Nummer 40 AB")).toBeInTheDocument();
    const firstRow = rowOf("Testbolaget Nummer 1 AB").element();
    const alerts: string[] = [];
    const watch = new MutationObserver(() => {
      alerts.push(...[...document.querySelectorAll("[role=alert]")].map((alert) => alert.textContent));
    });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    rowOf("Testbolaget Nummer 40 AB").element().scrollIntoView();
    if (refused === "once") {
      await expect.element(rowOf("Testbolaget Nummer 50 AB")).toBeVisible();
      expect(listCompanies.mock.calls.map(([input]) => input)).toEqual([
        { limit: 40 },
        { limit: 40, cursor: "made-before-the-restart" },
        { limit: 40 },
        { limit: 40, cursor: "made-after-the-restart" },
      ]);
      // The rows that showed stayed while the list started again, and no failure showed.
      expect(rowOf("Testbolaget Nummer 1 AB").element()).toBe(firstRow);
      expect(page.getByRole("region", { name: t("companies.all") }).getByRole("listitem").elements()).toHaveLength(50);
      expect(alerts).toEqual([]);
    } else {
      await expect.element(page.getByRole("alert")).toHaveTextContent(detail);
      // The list starts again once, so a server that refuses each cursor gets no endless run of calls.
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(listCompanies).toHaveBeenCalledTimes(4);
    }
    watch.disconnect();
  });

  it("keeps every row shown, and the focus on its row, while the list starts again after three pages, when the fourth page's cursor is refused (docs/api.md, Lists)", async () => {
    const companies = madeUpCompanies(130);
    const cursorInvalid = () =>
      refusal(400, "invalid-request", "Made-up detail of invalid-request.", { errors: [{ code: "cursor-invalid", detail: "Made-up detail of cursor-invalid.", pointer: "/cursor" }] });
    const held = deferred<ReturnType<typeof companiesPage>>();
    let firstPages = 0;
    // The pages before the restart, and after it: the server refuses the cursors that it made before.
    const listCompanies = vi.fn((input: ListInput) => {
      switch (input?.cursor) {
        case undefined:
          firstPages += 1;
          return Promise.resolve(companiesPage(companies.slice(0, 40), 130, firstPages === 1 ? "old-2" : "new-2"));
        case "old-2":
          return Promise.resolve(companiesPage(companies.slice(40, 80), 130, "old-3"));
        case "old-3":
          return Promise.resolve(companiesPage(companies.slice(80, 120), 130, "old-4"));
        case "new-2":
          return held.promise;
        case "new-3":
          return Promise.resolve(companiesPage(companies.slice(80, 120), 130, "new-4"));
        case "new-4":
          return Promise.resolve(companiesPage(companies.slice(120), 130));
        default:
          return Promise.reject(cursorInvalid());
      }
    });
    const client = fakeClient({ getSession: () => Promise.resolve(SESSION), listCompanies, listRecentCompanies: () => Promise.resolve({ companies: [] }) });
    await renderApp(client, "/companies");
    const all = page.getByRole("region", { name: t("companies.all") });
    await expect.element(rowOf("Testbolaget Nummer 40 AB")).toBeInTheDocument();
    rowOf("Testbolaget Nummer 40 AB").element().scrollIntoView();
    await expect.element(rowOf("Testbolaget Nummer 80 AB")).toBeInTheDocument();
    rowOf("Testbolaget Nummer 80 AB").element().scrollIntoView();
    await expect.element(rowOf("Testbolaget Nummer 120 AB")).toBeInTheDocument();
    const focused = rowOf("Testbolaget Nummer 100 AB").element();
    focused.focus();
    // The fewest rows that the list shows from now on, and every failure that shows.
    let fewest = all.getByRole("listitem").elements().length;
    const alerts: string[] = [];
    const watch = new MutationObserver(() => {
      fewest = Math.min(fewest, all.getByRole("listitem").elements().length);
      alerts.push(...[...document.querySelectorAll("[role=alert]")].map((alert) => alert.textContent));
    });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    expect(fewest).toBe(120);
    rowOf("Testbolaget Nummer 120 AB").element().scrollIntoView();
    // The fourth page's cursor is refused, and the list starts again: its second page is held.
    await expect.poll(() => listCompanies.mock.calls.length).toBe(6);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(all.getByRole("listitem").elements()).toHaveLength(120);
    expect(document.activeElement).toBe(focused);
    held.resolve(companiesPage(companies.slice(40, 80), 130, "new-3"));
    await expect.element(rowOf("Testbolaget Nummer 130 AB")).toBeInTheDocument();
    expect(listCompanies.mock.calls.map(([input]) => input)).toEqual([
      { limit: 40 },
      { limit: 40, cursor: "old-2" },
      { limit: 40, cursor: "old-3" },
      { limit: 40, cursor: "old-4" },
      { limit: 40 },
      { limit: 40, cursor: "new-2" },
      { limit: 40, cursor: "new-3" },
      { limit: 40, cursor: "new-4" },
    ]);
    // The rows stayed, their nodes too, and so did the focus.
    expect(fewest).toBe(120);
    expect(rowOf("Testbolaget Nummer 100 AB").element()).toBe(focused);
    expect(document.activeElement).toBe(focused);
    expect(all.getByRole("listitem").elements()).toHaveLength(130);
    expect(alerts).toEqual([]);
    watch.disconnect();
  });

  it("says that no company matches a search with no hits", async () => {
    const { client } = pickerClient([COMPANY]);
    await renderApp(client, "/companies");
    await search().fill("Zeta");
    await expect.element(page.getByText(t("companies.no-match", { text: "Zeta" }))).toBeVisible();
    // With no row to move to, Down keeps focus in the search.
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(search()).toHaveFocus();
  });

  it("shows the empty state, who is signed in and the logout to a person with no company (I17)", async () => {
    const { client } = pickerClient([]);
    await renderApp(client, "/companies");
    await expect.element(page.getByText(t("companies.none"))).toBeVisible();
    await expect.element(page.getByText(`${SESSION.user.name}, ${SESSION.user.email}`)).toBeVisible();
    await expect.element(page.getByRole("button", { name: t("session.logout") })).toBeVisible();
    expect(search().elements()).toEqual([]);
    // The search field had focus while the lists loaded, and went with the empty state: focus goes to the heading.
    await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toHaveFocus();
  });

  /** The lists of each state of the picker's page. */
  const STATES = [
    ["with companies", () => Promise.resolve(companiesPage([COMPANY, COMPANY_B]))],
    ["with no company", () => Promise.resolve(companiesPage([]))],
    ["while the lists load", () => new Promise<never>(() => undefined)],
    ["when the lists failed", () => Promise.reject(refusal(500, "internal-error", t("problem.internal-error")))],
  ] as const;

  it.each(STATES)("the picker offers Hantera NortFox ID in every state, with no company too: %s (slice 2g, E1)", async (state, listCompanies) => {
    await page.viewport(1280, 800);
    const app = await renderApp(
      fakeClient({
        getSession: () => Promise.resolve(SESSION),
        listCompanies,
        listRecentCompanies: () => Promise.resolve({ companies: [] }),
        getMe: () => Promise.resolve(meIn(SESSION, [])),
        getOperatorLinks: () => Promise.resolve(NO_LINKS),
        getLoginMethods: () => Promise.resolve(NO_METHODS),
      }),
      "/companies",
    );
    const entry = page.getByRole("link", { name: "Hantera NortFox ID", exact: true });
    await expect.element(entry).toBeVisible();
    if (state === "with companies") {
      await expect.element(rowOf(COMPANY.name)).toBeVisible();
    } else if (state === "with no company") {
      await expect.element(page.getByText(t("companies.none"))).toBeVisible();
    } else if (state === "when the lists failed") {
      await expect.element(page.getByText(t("companies.list-failed"))).toBeVisible();
    }
    // Beside who is signed in, above the logout.
    const signedIn = page.getByText(`${SESSION.user.name}, ${SESSION.user.email}`).element().getBoundingClientRect();
    const place = entry.element().getBoundingClientRect();
    expect(place.top).toBeLessThan(signedIn.bottom);
    expect(place.left).toBeGreaterThanOrEqual(signedIn.right);
    expect(place.bottom).toBeLessThanOrEqual(page.getByRole("button", { name: t("session.logout") }).element().getBoundingClientRect().top);
    await entry.click();
    await expect.element(page.getByRole("heading", { level: 1, name: "Hantera ditt NortFox ID", exact: true })).toBeVisible();
    expect(app.location()).toBe("/me");
  });

  it("a choice that ends after the person has gone on to Hantera NortFox ID leaves them there, in the chosen company (login.md, section 5)", async () => {
    const answer = deferred<Session>();
    const { client, selectCompany } = pickerClient([COMPANY, COMPANY_B], [], SESSION, { getOperatorLinks: () => Promise.resolve(NO_LINKS), getLoginMethods: () => Promise.resolve(NO_METHODS) });
    selectCompany.mockImplementation(() => answer.promise);
    const app = await renderApp(client, "/companies");
    await rowOf(COMPANY_B.name).click();
    await expect.element(rowOf(COMPANY_B.name)).toHaveAttribute("aria-busy", "true");
    await page.getByRole("link", { name: "Hantera NortFox ID", exact: true }).click();
    const profile = page.getByRole("heading", { level: 1, name: "Hantera ditt NortFox ID", exact: true });
    await expect.element(profile).toBeVisible();
    await expect.element(page.getByRole("link", { name: "Tillbaka till Välj företag", exact: true })).toBeVisible();
    answer.resolve({ ...SESSION, company: COMPANY_B });
    // The tab takes the company, so the link back leads to it, and the page stays.
    await expect.element(page.getByRole("link", { name: `Tillbaka till ${COMPANY_B.name}`, exact: true })).toBeVisible();
    await expect.element(profile).toBeVisible();
    expect(app.location()).toBe("/me");
  });

  it("gives focus to the heading when the empty state comes while the search field has focus", async () => {
    const lists = deferred<ReturnType<typeof companiesPage>>();
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => lists.promise,
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
    });
    await renderApp(client, "/companies");
    await expect.element(search()).toHaveFocus();
    lists.resolve(companiesPage([]));
    await expect.element(page.getByText(t("companies.none"))).toBeVisible();
    await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toHaveFocus();
  });

  it("leaves focus that the person put elsewhere where it is when the empty state comes", async () => {
    const lists = deferred<ReturnType<typeof companiesPage>>();
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => lists.promise,
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
    });
    await renderApp(client, "/companies");
    await expect.element(search()).toHaveFocus();
    const logout = page.getByRole("button", { name: t("session.logout") });
    (logout.element() as HTMLElement).focus();
    lists.resolve(companiesPage([]));
    await expect.element(page.getByText(t("companies.none"))).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await expect.element(logout).toHaveFocus();
  });

  it("is a page of its own, with no frame (I18)", async () => {
    const { client } = pickerClient([COMPANY, COMPANY_B]);
    await renderApp(client, "/companies");
    await expect.element(rowOf(COMPANY.name)).toBeVisible();
    expect(document.querySelector("[data-slot=sidebar], [data-slot=sidebar-wrapper]")).toBeNull();
    expect(page.getByRole("navigation").elements()).toEqual([]);
    expect(page.getByRole("button", { name: t("frame.menu") }).elements()).toEqual([]);
    expect(page.getByRole("button", { name: t("frame.open-menu") }).elements()).toEqual([]);
    expect(page.getByRole("heading", { level: 1 }).elements().map((heading) => heading.textContent)).toEqual([t("companies.title")]);
  });

  it("shows who is signed in and the logout while the lists load, and when they fail", async () => {
    const lists = deferred<ReturnType<typeof companiesPage>>();
    let fail = false;
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => (fail ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) : lists.promise),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
    });
    const app = await renderApp(client, "/companies");
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    await expect.element(page.getByText(`${SESSION.user.name}, ${SESSION.user.email}`)).toBeVisible();
    await expect.element(page.getByRole("button", { name: t("session.logout") })).toBeVisible();
    await app.shown.unmount();
    fail = true;
    await renderApp(client, "/companies");
    await expect.element(page.getByRole("alert").getByText(t("companies.list-failed"))).toBeVisible();
    await expect.element(page.getByText(`${SESSION.user.name}, ${SESSION.user.email}`)).toBeVisible();
    await expect.element(page.getByRole("button", { name: t("session.logout") })).toBeVisible();
    // The failure stands in place of the lists: the search stays.
    await expect.element(search()).toBeVisible();
    fail = false;
    lists.resolve(companiesPage([COMPANY]));
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(rowOf(COMPANY.name)).toBeVisible();
  });

  it("shows a search's matches when Senaste failed, since Senaste hides while a search runs", async () => {
    const detail = "Made-up detail of service-unavailable.";
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: (input) => Promise.resolve(companiesPage([COMPANY, COMPANY_B].filter((company) => company.name.includes(input?.query ?? "")))),
      listRecentCompanies: () => Promise.reject(refusal(503, "service-unavailable", detail)),
    });
    await renderApp(client, "/companies");
    await expect.element(page.getByRole("alert")).toHaveTextContent(detail);
    await search().fill("My");
    await expect.element(rowOf(COMPANY_B.name)).toBeVisible();
    expect(page.getByRole("alert").elements()).toEqual([]);
    expect(rowOf(COMPANY.name).elements()).toEqual([]);
    await search().fill("");
    await expect.element(page.getByRole("alert")).toHaveTextContent(detail);
  });

  it("moves with Down and Up between the search and the rows, which are one Tab stop", async () => {
    const { client } = pickerClient([COMPANY, COMPANY_B], [COMPANY_B]);
    await renderApp(client, "/companies");
    await expect.element(search()).toHaveFocus();
    await expect.element(rowOf(COMPANY.name)).toBeVisible();
    const rows = page.getByRole("listitem").getByRole("button", { name: /^T/ });
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(rows.nth(0)).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(rows.nth(1)).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");
    await expect.element(rows.nth(2)).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(rows.nth(1)).toHaveFocus();
    expect(rows.elements().map((row) => row.tabIndex)).toEqual([-1, 0, -1]);
    // The row's own menu follows it in the Tab order, and the next Tab leaves the rows.
    await userEvent.tab();
    await expect.element(page.getByRole("button", { name: t("companies.row-menu", { company: COMPANY.name }) })).toHaveFocus();
    await userEvent.tab({ shift: true });
    await userEvent.keyboard("{ArrowUp}{ArrowUp}");
    await expect.element(search()).toHaveFocus();
  });

  it("keeps the row with focus as the Tab stop when Senaste comes after Alla företag, so Tab goes on to its menu (login.md, section 5)", async () => {
    const recent = deferred<{ companies: CompanyChoice[] }>();
    const { client, listRecentCompanies } = pickerClient([COMPANY, COMPANY_B]);
    listRecentCompanies.mockImplementation(() => recent.promise);
    await renderApp(client, "/companies");
    await expect.element(search()).toHaveFocus();
    // Alla företag has answered, and Senaste has not.
    await expect.element(rowOf(COMPANY_B.name)).toBeVisible();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect.element(rowOf(COMPANY_B.name)).toHaveFocus();
    recent.resolve({ companies: [choiceOf(COMPANY)] });
    await expect.element(page.getByRole("heading", { name: t("companies.recent") })).toBeVisible();
    // The rows of Alla företag moved down, and the Tab stop moved with the row that has focus.
    const rows = page.getByRole("listitem").getByRole("button", { name: /^T/ });
    expect(rows.elements().map((row) => row.tabIndex)).toEqual([-1, -1, 0]);
    await expect.element(rowOf(COMPANY_B.name)).toHaveFocus();
    await userEvent.tab();
    await expect.element(page.getByRole("button", { name: t("companies.row-menu", { company: COMPANY_B.name }) })).toHaveFocus();
  });

  it.each([
    ["the row now in its place", 1, "Testbolaget Nummer", "Testbolaget Nummer 2 AB"],
    ["the last row, when there are fewer rows", 4, "Testbolaget M", COMPANY_B.name],
  ])("gives the Tab stop to %s once a new query has taken away the row that had it (#215)", async (_what, index, query, next) => {
    // Two companies match the shorter query, so its last row is not its first.
    const other: Company = { ...COMPANY, id: "7a2c4e6f-8b1d-4f3a-9c5e-2d4f6a8b0c1e", name: "Testbolaget Mora AB" };
    const { client } = pickerClient([other, COMPANY, COMPANY_B, ...madeUpCompanies(3)]);
    await renderApp(client, "/companies");
    await expect.element(rowOf(COMPANY.name)).toBeVisible();
    const rows = page.getByRole("listitem").getByRole("button", { name: /^T/ });
    await userEvent.keyboard("{ArrowDown}".repeat(index + 1));
    await expect.element(rows.nth(index)).toHaveFocus();
    const stop = rows.nth(index).element();
    await search().fill(query);
    await expect.poll(() => stop.isConnected).toBe(false);
    await expect.element(rowOf(next)).toBeVisible();
    await userEvent.tab();
    await expect.element(rowOf(next)).toHaveFocus();
    expect(rows.elements().filter((row) => row.tabIndex === 0)).toEqual([rowOf(next).element()]);
    // The stop is not back at the first row.
    expect(rows.elements().indexOf(rowOf(next).element())).toBe(1);
  });

  it("keeps the row with focus as the Tab stop when Senaste grows after a leave", async () => {
    const [ONE, TWO, THREE] = madeUpCompanies(3) as [Company, Company, Company];
    let member = [COMPANY, COMPANY_B, ONE, TWO, THREE];
    // The person's last four choices: Senaste shows the first three of them where the person is still a member.
    const chosen = [COMPANY, ONE, TWO, THREE];
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => Promise.resolve(companiesPage(member)),
      listRecentCompanies: () => Promise.resolve({ companies: chosen.filter((company) => member.includes(company)).slice(0, 3).map((company) => choiceOf(company)) }),
      leaveCompany: (input) => {
        member = member.filter((company) => company.id !== input.companyId);
        return Promise.resolve();
      },
    });
    await renderApp(client, "/companies");
    const all = page.getByRole("region", { name: t("companies.all") });
    await expect.element(all.getByRole("button", { name: new RegExp(`^${THREE.name}`) })).toBeVisible();
    await expect.element(page.getByRole("region", { name: t("companies.recent") }).getByRole("button", { name: new RegExp(`^${TWO.name}`) })).toBeVisible();
    // Down to Alla företag's first row, Lambda, then Tab to its menu, and "Koppla bort användaren".
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}");
    await expect.element(all.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) })).toHaveFocus();
    await userEvent.tab();
    await all.getByRole("button", { name: t("companies.row-menu", { company: COMPANY.name }) }).click();
    await page.getByRole("menuitem", { name: t("companies.leave") }).click();
    // Senaste grows from two rows to three, ONE, TWO and THREE, and the row with focus, in Alla företag, moves down.
    await expect.poll(() => page.getByRole("region", { name: t("companies.recent") }).getByRole("listitem").elements().length).toBe(3);
    const focused = document.activeElement;
    if (!(focused instanceof HTMLButtonElement) || !all.element().contains(focused)) {
      throw new Error("No row of Alla företag has focus.");
    }
    const rows = page.getByRole("listitem").getByRole("button", { name: /^T/ }).elements();
    expect(rows.filter((row) => row.tabIndex === 0)).toEqual([focused]);
    // Tab goes on to the menu of the row with focus.
    await userEvent.tab();
    const menu = document.activeElement;
    expect(menu).not.toBe(focused);
    expect(menu?.getAttribute("aria-label")?.startsWith(t("companies.row-menu", { company: "" }))).toBe(true);
    expect(focused.closest("li")?.contains(menu)).toBe(true);
  });

  it("chooses with Enter: selectCompany with a key, the session takes its answer, and the page lands on Startsida", async () => {
    const { client, selectCompany, getSession } = pickerClient([COMPANY, COMPANY_B], [], SESSION);
    const app = await renderApp(client, "/companies");
    await expect.element(rowOf(COMPANY_B.name)).toBeVisible();
    // The search's focus gives the test's frame focus, and a tab that gains focus reads the session (D41): that read
    // comes first, so the choice's own calls are counted alone.
    await expect.poll(() => document.hasFocus()).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const reads = getSession.mock.calls.length;
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    await expect.poll(() => app.location()).toBe("/");
    expect(selectCompany).toHaveBeenCalledTimes(1);
    expect(selectCompany.mock.calls[0]?.[0]).toEqual({ companyId: COMPANY_B.id });
    expect(selectCompany.mock.calls[0]?.[1]).toMatchObject({ idempotencyKey: expect.stringMatching(UUID) as string });
    expect(getSession).toHaveBeenCalledTimes(reads);
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  });

  it("sends one choice at a time", async () => {
    const answer = deferred<Session>();
    const selectCompany = vi.fn(() => answer.promise);
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      selectCompany,
      getMe: () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])),
      getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
    });
    const app = await renderApp(client, "/companies");
    await rowOf(COMPANY.name).click();
    await rowOf(COMPANY_B.name).click();
    await rowOf(COMPANY.name).click();
    expect(selectCompany).toHaveBeenCalledTimes(1);
    answer.resolve(SESSION_IN_COMPANY);
    await expect.poll(() => app.location()).toBe("/");
  });

  it("shows a failed choice under its own row when the person clicked another row while it ran", async () => {
    const answer = deferred<Session>();
    const selectCompany = vi.fn(() => answer.promise);
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      selectCompany,
    });
    await renderApp(client, "/companies");
    await rowOf(COMPANY.name).click();
    // The choice runs, so this click starts nothing.
    await rowOf(COMPANY_B.name).click();
    expect(selectCompany).toHaveBeenCalledTimes(1);
    await expect.element(rowOf(COMPANY.name)).toHaveAttribute("aria-busy", "true");
    answer.reject(refusal(422, "company-not-available", t("problem.company-not-available", { field: "companyId" }), { pointer: "/companyId" }));
    const item = page.getByRole("listitem").filter({ hasText: COMPANY.name });
    await expect.element(item.getByRole("alert")).toHaveTextContent(t("companies.not-available"));
    expect(page.getByRole("alert").elements()).toHaveLength(1);
  });

  it("shows a failed choice under its own row when the person left another company while it ran", async () => {
    const answer = deferred<Session>();
    let member = [COMPANY, COMPANY_B];
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => Promise.resolve(companiesPage(member)),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      selectCompany: () => answer.promise,
      leaveCompany: (input) => {
        member = member.filter((company) => company.id !== input.companyId);
        return Promise.resolve();
      },
    });
    await renderApp(client, "/companies");
    await rowOf(COMPANY.name).click();
    await page.getByRole("button", { name: t("companies.row-menu", { company: COMPANY_B.name }) }).click();
    await page.getByRole("menuitem", { name: t("companies.leave") }).click();
    await expect.poll(() => rowOf(COMPANY_B.name).elements().length).toBe(0);
    answer.reject(refusal(422, "company-not-available", t("problem.company-not-available", { field: "companyId" }), { pointer: "/companyId" }));
    const item = page.getByRole("listitem").filter({ hasText: COMPANY.name });
    await expect.element(item.getByRole("alert")).toHaveTextContent(t("companies.not-available"));
    expect(page.getByRole("alert").elements()).toHaveLength(1);
  });

  it("shows the login page when the choice finds the session ended", async () => {
    let signedIn = true;
    const client = fakeClient({
      getSession: () => (signedIn ? Promise.resolve(SESSION) : Promise.reject(SIGNED_OUT())),
      getLoginMethods: () => Promise.resolve(NO_METHODS),
      getOperatorLinks: () => Promise.resolve(NO_LINKS),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      selectCompany: () => {
        signedIn = false;
        return Promise.reject(SIGNED_OUT());
      },
    });
    const app = await renderApp(client, "/companies");
    await rowOf(COMPANY.name).click();
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    expect(app.location()).toBe("/login");
  });

  it("shows company-not-available under the row, and keeps the row", async () => {
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      selectCompany: () => Promise.reject(refusal(422, "company-not-available", t("problem.company-not-available", { field: "companyId" }), { pointer: "/companyId" })),
    });
    const app = await renderApp(client, "/companies");
    await rowOf(COMPANY_B.name).click();
    const item = page.getByRole("listitem").filter({ hasText: COMPANY_B.name });
    await expect.element(item.getByText(t("companies.not-available"))).toBeVisible();
    await expect.element(rowOf(COMPANY_B.name)).toBeVisible();
    expect(app.location()).toBe("/companies");
  });

  it("shows the server-failed look under the row when the choice fails, and Försök igen sends the same key", async () => {
    const keys: string[] = [];
    const client = fakeClient({
      // The page reads the session after a choice that is tried again (session.tsx).
      getSession: () => Promise.resolve(keys.length < 2 ? SESSION : SESSION_IN_COMPANY),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      selectCompany: (_input, { idempotencyKey }) => {
        keys.push(idempotencyKey);
        return keys.length === 1 ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) : Promise.resolve(SESSION_IN_COMPANY);
      },
      getMe: () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])),
      getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
    });
    const app = await renderApp(client, "/companies");
    await rowOf(COMPANY.name).click();
    await expect.element(page.getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.poll(() => app.location()).toBe("/");
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it("mounts the picker no second time after a choice: one listCompanies and one listRecentCompanies", async () => {
    const { client, listCompanies, listRecentCompanies } = pickerClient([COMPANY, COMPANY_B], [COMPANY_B]);
    const app = await renderApp(client, "/companies");
    await expect.element(page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: new RegExp(`^${COMPANY.name}`) })).toBeVisible();
    await expect.poll(() => document.hasFocus()).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(listCompanies).toHaveBeenCalledTimes(1);
    expect(listRecentCompanies).toHaveBeenCalledTimes(1);
    await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
    await expect.poll(() => app.location()).toBe("/");
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(listCompanies).toHaveBeenCalledTimes(1);
    expect(listRecentCompanies).toHaveBeenCalledTimes(1);
  });

  it("shows a failed choice of a company in both lists under the row that the person used alone", async () => {
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
      listRecentCompanies: () => Promise.resolve({ companies: [choiceOf(COMPANY_B)] }),
      selectCompany: () => Promise.reject(refusal(422, "company-not-available", t("problem.company-not-available", { field: "companyId" }), { pointer: "/companyId" })),
    });
    await renderApp(client, "/companies");
    const recent = page.getByRole("region", { name: t("companies.recent") });
    await recent.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) }).click();
    await expect.element(recent.getByRole("alert")).toHaveTextContent(t("companies.not-available"));
    expect(page.getByRole("alert").elements()).toHaveLength(1);
    expect(document.querySelectorAll("[aria-busy=true]")).toHaveLength(0);
  });

  it("takes at most the 200 characters that listCompanies takes in its search", async () => {
    const { client } = pickerClient([COMPANY]);
    await renderApp(client, "/companies");
    await expect.element(search()).toBeVisible();
    expect(SEARCH_MAX_LENGTH).toBe(200);
    expect((search().element() as HTMLInputElement).maxLength).toBe(SEARCH_MAX_LENGTH);
  });

  it("shows a refusal of the search on the search field, with the server's text and no Försök igen", async () => {
    const detail = "Made-up detail of the query's limit.";
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: (input) =>
        input?.query === undefined
          ? Promise.resolve(companiesPage([COMPANY]))
          : Promise.reject(refusal(400, "invalid-request", "Made-up detail of invalid-request.", { errors: [{ code: "too-long", detail, pointer: "/query" }] })),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
    });
    await renderApp(client, "/companies");
    await expect.element(rowOf(COMPANY.name)).toBeVisible();
    await search().fill("Lambda");
    await expect.element(search()).toHaveAttribute("aria-invalid", "true");
    const described = document.getElementById(search().element().getAttribute("aria-describedby") ?? "");
    expect(described?.textContent).toBe(detail);
    expect(page.getByText(t("companies.list-failed")).elements()).toEqual([]);
    expect(page.getByRole("button", { name: t("outside.retry") }).elements()).toEqual([]);
    await search().fill("");
    await expect.element(rowOf(COMPANY.name)).toBeVisible();
    await expect.element(search()).toHaveAttribute("aria-invalid", "false");
  });

  it.each([
    ["a busy server", "warning", refusal(503, "service-unavailable", "Made-up detail of service-unavailable.")],
    ["a problem of another parameter", "refusal", refusal(400, "invalid-request", "Made-up detail of invalid-request.", { errors: [{ code: "bad", detail: "Made-up detail of the cursor.", pointer: "/cursor" }] })],
  ])("shows a refusal of the lists for %s with the server's text in place of the lists, and keeps the search", async (_name, look, refused) => {
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION),
      listCompanies: () => Promise.reject(refused),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
    });
    await renderApp(client, "/companies");
    await expect.element(page.getByRole("alert")).toHaveTextContent(refused.problem?.detail ?? "");
    await expect.element(page.getByRole("alert")).toHaveAttribute("data-look", look);
    await expect.element(search()).toHaveAttribute("aria-invalid", "false");
    expect(page.getByText(t("companies.list-failed")).elements()).toEqual([]);
  });

  it("never scrolls sideways at 360 px, for a person with a long e-mail address, a search that matches nothing on a long word, and the reason of its rows while offline (I36)", async () => {
    await page.viewport(360, 740);
    const email = "elisabet.fjallstrom@redovisningsbyran.example.com";
    const { client } = pickerClient([COMPANY, COMPANY_B], [COMPANY_B], { ...SESSION, user: { ...SESSION.user, email } });
    await renderApp(client, "/companies");
    await expect.element(rowOf(COMPANY.name)).toBeVisible();
    await expect.element(page.getByText(email, { exact: false })).toBeVisible();
    expect(document.documentElement.scrollWidth).toBe(360);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    await expect.element(rowOf(COMPANY.name)).toHaveAttribute("aria-disabled", "true");
    expect(document.documentElement.scrollWidth).toBe(360);
    vi.restoreAllMocks();
    window.dispatchEvent(new Event("online"));
    const word = "fastighetsforvaltningsaktiebolagskoncernen";
    await search().fill(word);
    await expect.element(page.getByText(t("companies.no-match", { text: word }))).toBeVisible();
    expect(document.documentElement.scrollWidth).toBe(360);
    await page.viewport(1280, 800);
  });
});
