// SPDX-License-Identifier: AGPL-3.0-only

// The company switcher at the top of the sidebar (issue #13; plan 2.5;
// docs/design/app-shell.md, Company switcher): the current company's
// initials, name and organisation number. It opens a popover, 300 px wide
// and never wider than the screen less 32 px (D54), with focus in its
// search; on a short screen its search, its count line and its foot stay
// in view, and the list scrolls between them, and is no Tab stop. Without a
// search it shows "Senaste" and up to 12 rows of "Alla företag", with the
// count line when there are more; with one, the matches, up to 12. The current company has a check, and the count line shows only
// while there are more rows than it shows. Up and Down move, and the active
// row stays in view, and stays the same row, still in view, when Senaste
// comes after Alla företag; Enter switches, but to no row once the active
// one has gone. During the search's pause Up, Down and
// Enter send the search at once and reach no row of the last query. Esc
// closes and gives focus back to the switcher, and "Alla företag" at its
// foot opens the picker's page. An opening reads the lists again, with the
// rows it showed and the thin line at the top while it does. The
// search takes at most the 200 characters that listCompanies takes, and a
// refusal whose pointer is the query shows on it. A failure of Senaste
// hides no search's matches. While a failure stands in place of the lists,
// the keys reach no row and no count line shows. A switch that fails after
// Esc closed the popover shows its failure once the popover opens again,
// with the same key for "Försök igen"; while a company's choice runs, the
// popover opened again chooses it no second time. useChoose needs the
// provider that keeps the choices above the routes. The switch itself, its
// cache, its route and the focus after it, is switch.browser.test.tsx's.

import type { Company, RecentCompanies, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { initialsOf, SidebarProvider } from "@nortfox/ui";
import { Component, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { MemoryRouter, useLocation } from "react-router";
import { render } from "vitest-browser-react";
import { setColourScheme } from "../../test/colour-scheme.ts";
import { motionEnded } from "../../test/contrast.ts";
import { COMPANY, COMPANY_B, SESSION, SESSION_IN_B, SESSION_IN_COMPANY, choiceOf, companiesPage, deferred, fakeClient, madeUpCompanies, refusal } from "../../test/fake-client.ts";
import { FOCUS_RING, focusRingOf } from "../../test/focus-ring.ts";
import { setForcedColours } from "../../test/forced-colours.ts";
import { holdSearchWait } from "../../test/search-wait.ts";
import { renderSession } from "../../test/session-probe.tsx";
import { ClientContext } from "../api/client.ts";
import { SessionProvider, useSession } from "../app/session.tsx";
import { useChoose } from "./choose.tsx";
import { SEARCH_MAX_LENGTH } from "./lists.ts";
import { CompanySwitcher } from "./switcher.tsx";

const { t } = translator("sv", sv);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type ListInput = { readonly query?: string; readonly limit?: number; readonly cursor?: string } | undefined;

let here = "";

/** The switcher of the session's company, and where the app is. */
function Shown({ onChosen }: { readonly onChosen: (session: Session) => void }) {
  const { state } = useSession();
  const location = useLocation();
  // The frame keeps the switcher's choice (frame.tsx).
  const { choice, choose } = useChoose("switcher", onChosen);
  here = location.pathname;
  return state.status === "signed-in" && state.session.company !== undefined ? (
    <SidebarProvider className="contents">
      <CompanySwitcher company={state.session.company} choice={choice} choose={choose} />
    </SidebarProvider>
  ) : null;
}

/** The switcher of a person with the given companies, in a session that works in COMPANY. */
async function renderSwitcher(companies: readonly Company[], recent: readonly Company[] = [], onChosen: (session: Session) => void = () => undefined) {
  const listCompanies = vi.fn((input: ListInput) => {
    const query = input?.query;
    const found = query === undefined ? companies : companies.filter((company) => company.name.includes(query));
    return Promise.resolve(companiesPage(found.slice(0, input?.limit ?? 100), found.length));
  });
  const selectCompany = vi.fn<(input: { readonly companyId: string }, options: { readonly idempotencyKey: string }) => Promise<Session>>((input) =>
    Promise.resolve<Session>({ ...SESSION, company: companies.find((company) => company.id === input.companyId) ?? COMPANY }),
  );
  const client = fakeClient({
    getSession: () => Promise.resolve(SESSION_IN_COMPANY),
    listCompanies,
    listRecentCompanies: () => Promise.resolve({ companies: recent.map((company) => choiceOf(company)) }),
    selectCompany,
  });
  here = "/";
  await renderSession(
    client,
    <MemoryRouter initialEntries={["/"]}>
      <Shown onChosen={onChosen} />
    </MemoryRouter>,
  );
  return { listCompanies, selectCompany };
}

const switcher = () => page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) });
const search = () => page.getByRole("combobox", { name: t("companies.search") });
const option = (name: string) => page.getByRole("option", { name: new RegExp(`^${name}`) });

async function open() {
  await switcher().click();
  await expect.element(search()).toHaveFocus();
}

/** Opens the switcher and waits until its popover has grown to its size, as a person sees it. */
async function openWhole() {
  await open();
  await motionEnded();
}

afterEach(async () => {
  vi.restoreAllMocks();
  await page.viewport(1280, 800);
});

describe("the company switcher", () => {
  it("shows the current company's initials, name and organisation number, and opens with focus in its search", async () => {
    await renderSwitcher([COMPANY, COMPANY_B]);
    await expect.element(switcher()).toHaveTextContent(`${initialsOf(COMPANY.name)}${COMPANY.name}${COMPANY.organizationNumber}`);
    await open();
    await expect.element(page.getByRole("dialog", { name: t("companies.switch") })).toBeVisible();
  });

  it("breaks a long word of a search that matches nothing, so its popover never scrolls sideways", async () => {
    await page.viewport(360, 740);
    await renderSwitcher([COMPANY, COMPANY_B]);
    await open();
    const word = "fastighetsforvaltningsaktiebolagskoncernen".repeat(2);
    await search().fill(word);
    await expect.element(page.getByText(t("companies.no-match", { text: word }))).toBeVisible();
    const popover = page.getByRole("dialog", { name: t("companies.switch") }).element();
    expect(popover.scrollWidth).toBe(popover.clientWidth);
    expect(document.documentElement.scrollWidth).toBe(360);
  });

  it("shows the app's one focus ring from the keyboard: the outline in --ring, and no ring of the sidebar's own (rules.md, section 9; #207)", async () => {
    await renderSwitcher([COMPANY, COMPANY_B]);
    await expect.element(switcher()).toBeVisible();
    await userEvent.tab();
    await expect.element(switcher()).toHaveFocus();
    expect(focusRingOf(switcher().element())).toEqual(FOCUS_RING);
  });

  it("shows its focus with an outline in the system's own colour in a contrast theme (rules.md, section 9)", async () => {
    await setForcedColours("active");
    try {
      await renderSwitcher([COMPANY, COMPANY_B]);
      await expect.element(switcher()).toBeVisible();
      await userEvent.tab();
      await expect.element(switcher()).toHaveFocus();
      const style = getComputedStyle(switcher().element());
      expect([style.outlineStyle, style.outlineWidth, style.boxShadow]).toEqual(["solid", "2px", "none"]);
    } finally {
      await setForcedColours("none");
    }
  });

  it.each(["light", "dark"] as const)("marks the row that Enter chooses with an outline in a %s contrast theme, which takes the row's own colours away", async (scheme) => {
    await setColourScheme(scheme);
    await setForcedColours("active");
    try {
      await renderSwitcher([COMPANY, COMPANY_B]);
      await open();
      await expect.element(option(COMPANY_B.name)).toBeVisible();
      await userEvent.keyboard("{ArrowDown}{ArrowDown}");
      await expect.element(option(COMPANY_B.name)).toHaveAttribute("aria-selected", "true");
      const outlineOf = (name: string) => {
        const { outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(option(name).element());
        return [outlineStyle, outlineWidth, outlineOffset];
      };
      // Inside the row, so the list that scrolls cuts none of it.
      expect(outlineOf(COMPANY_B.name)).toEqual(["solid", "2px", "-2px"]);
      expect(outlineOf(COMPANY.name)[0]).toBe("none");
      await setForcedColours("none");
      await expect.poll(() => outlineOf(COMPANY_B.name)[0]).toBe("none");
    } finally {
      await setForcedColours("none");
      await setColourScheme("light");
    }
  });

  it("lists Senaste and 12 rows of Alla företag, with the count line, and a check on the current company", async () => {
    const companies = [COMPANY, ...madeUpCompanies(13)];
    const { listCompanies } = await renderSwitcher(companies, [COMPANY_B]);
    await open();
    await expect.element(page.getByRole("group", { name: t("companies.recent") }).getByRole("option")).toHaveAccessibleName(new RegExp(`^${COMPANY_B.name}`));
    const all = page.getByRole("group", { name: t("companies.all") }).getByRole("option");
    await expect.poll(() => all.elements().length).toBe(12);
    expect(listCompanies).toHaveBeenCalledWith({ limit: 12 }, expect.anything());
    await expect.element(page.getByText(t("companies.count-search-more", { shown: 12, total: 14 }))).toBeVisible();
    await expect.element(option(COMPANY.name)).toHaveAttribute("aria-checked", "true");
    await expect.element(option(COMPANY_B.name)).toHaveAttribute("aria-checked", "false");
    // The check that a sighted person sees, on the current company's row alone.
    expect(option(COMPANY.name).element().querySelectorAll("svg.lucide-check")).toHaveLength(1);
    const checked = page.getByRole("option").elements().filter((row) => row.querySelector("svg.lucide-check") !== null);
    expect(checked).toEqual([option(COMPANY.name).element()]);
  });

  it("shows the matches of a search in place of the lists, up to 12, with the count line", async () => {
    const companies = [COMPANY, ...madeUpCompanies(40)];
    const { listCompanies } = await renderSwitcher(companies, [COMPANY_B]);
    await open();
    await search().fill("Nummer");
    await expect.poll(() => listCompanies.mock.calls.at(-1)?.[0]).toEqual({ query: "Nummer", limit: 12 });
    await expect.element(page.getByText(t("companies.count", { shown: 12, total: 40 }))).toBeVisible();
    expect(page.getByRole("group", { name: t("companies.recent") }).elements()).toEqual([]);
    expect(page.getByRole("option").elements()).toHaveLength(12);
  });

  it("shows no count line while every row shows, with a search and without", async () => {
    const companies = [COMPANY, ...madeUpCompanies(5)];
    await renderSwitcher(companies);
    await open();
    await expect.poll(() => page.getByRole("option").elements().length).toBe(6);
    const counts = () => [6, 5, 0].flatMap((total) => [t("companies.count-search-more", { shown: total, total }), t("companies.count", { shown: total, total })]);
    expect(counts().filter((text) => document.body.textContent.includes(text))).toEqual([]);
    await search().fill("Nummer");
    await expect.poll(() => page.getByRole("option").elements().length).toBe(5);
    expect(counts().filter((text) => document.body.textContent.includes(text))).toEqual([]);
    await search().fill("Zeta");
    await expect.element(page.getByText(t("companies.no-match", { text: "Zeta" }))).toBeVisible();
    expect(counts().filter((text) => document.body.textContent.includes(text))).toEqual([]);
  });

  it("says that no company matches a search with no hits", async () => {
    await renderSwitcher([COMPANY, COMPANY_B]);
    await open();
    await search().fill("Zeta");
    await expect.element(page.getByText(t("companies.no-match", { text: "Zeta" }))).toBeVisible();
  });

  it("moves with Up and Down, and switches with Enter: selectCompany with a key, once", async () => {
    const onChosen = vi.fn();
    const { selectCompany } = await renderSwitcher([COMPANY, COMPANY_B], [], onChosen);
    await open();
    await expect.element(option(COMPANY_B.name)).toBeVisible();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(search()).toHaveAttribute("aria-activedescendant", option(COMPANY.name).element().id);
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect.element(search()).toHaveAttribute("aria-activedescendant", option(COMPANY_B.name).element().id);
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(search()).toHaveAttribute("aria-activedescendant", option(COMPANY.name).element().id);
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect.poll(() => onChosen.mock.calls.length).toBe(1);
    expect(onChosen.mock.calls[0]?.[0]).toEqual({ ...SESSION, company: COMPANY_B });
    expect(selectCompany).toHaveBeenCalledTimes(1);
    expect(selectCompany.mock.calls[0]?.[0]).toEqual({ companyId: COMPANY_B.id });
    expect(selectCompany.mock.calls[0]?.[1]).toMatchObject({ idempotencyKey: expect.stringMatching(UUID) as string });
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
  });

  it.each([1, 2])("keeps the row that Down made active when %i rows of Senaste come after Alla företag, and Enter switches to it", async (count) => {
    const [ONE] = madeUpCompanies(1) as [Company];
    const recent = deferred<RecentCompanies>();
    const selectCompany = vi.fn<(input: { readonly companyId: string }) => Promise<Session>>(() => Promise.resolve(SESSION_IN_B));
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION_IN_COMPANY),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B, ONE])),
      listRecentCompanies: () => recent.promise,
      selectCompany,
    });
    await renderSession(
      client,
      <MemoryRouter initialEntries={["/"]}>
        <Shown onChosen={() => undefined} />
      </MemoryRouter>,
    );
    await open();
    // Alla företag has answered, and Senaste has not.
    await expect.element(option(ONE.name)).toBeVisible();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect.element(search()).toHaveAttribute("aria-activedescendant", option(COMPANY_B.name).element().id);
    recent.resolve({ companies: [COMPANY, ONE].slice(0, count).map((company) => choiceOf(company)) });
    await expect.element(page.getByRole("group", { name: t("companies.recent") })).toBeVisible();
    // The rows of Alla företag moved down, and the active row moved with them.
    await expect.element(search()).toHaveAttribute("aria-activedescendant", option(COMPANY_B.name).element().id);
    expect(page.getByRole("option").elements().filter((row) => row.getAttribute("aria-selected") === "true")).toEqual([option(COMPANY_B.name).element()]);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => selectCompany.mock.calls.length).toBe(1);
    expect(selectCompany.mock.calls[0]?.[0]).toEqual({ companyId: COMPANY_B.id });
  });

  it.each([
    [320, 568],
    [1280, 800],
  ])("keeps the active row in view as Down and Up move at %i px", async (width, height) => {
    await page.viewport(width, height);
    await renderSwitcher([COMPANY, ...madeUpCompanies(13)], [...madeUpCompanies(2, 50), COMPANY_B]);
    await open();
    await expect.poll(() => page.getByRole("option").elements().length).toBe(15);
    const list = page.getByRole("listbox").element();
    const inView = () => {
      const active = document.getElementById(search().element().getAttribute("aria-activedescendant") ?? "");
      const box = active?.getBoundingClientRect();
      const shown = list.getBoundingClientRect();
      return box !== undefined && box.top >= shown.top - 1 && box.bottom <= shown.bottom + 1;
    };
    for (let press = 0; press < 15; press += 1) {
      await userEvent.keyboard("{ArrowDown}");
      await expect.poll(inView).toBe(true);
    }
    expect(search().element().getAttribute("aria-activedescendant")).toBe(page.getByRole("option").nth(14).element().id);
    for (let press = 0; press < 14; press += 1) {
      await userEvent.keyboard("{ArrowUp}");
      await expect.poll(inView).toBe(true);
    }
  });

  it.each(
    [
      [320, 568],
      [1280, 800],
    ].flatMap(([width = 0, height = 0]) => [1, 2, 3].map((count) => [width, height, count] as const)),
  )("keeps the active row in view at %i x %i px when %i rows of Senaste come after Alla företag and move it down (#215)", async (width, height, count) => {
    await page.viewport(width, height);
    const recent = deferred<RecentCompanies>();
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION_IN_COMPANY),
      listCompanies: (input) => Promise.resolve(companiesPage([COMPANY, ...madeUpCompanies(13)].slice(0, input?.limit ?? 100), 14)),
      listRecentCompanies: () => recent.promise,
    });
    await renderSession(
      client,
      <MemoryRouter initialEntries={["/"]}>
        <Shown onChosen={() => undefined} />
      </MemoryRouter>,
    );
    await openWhole();
    await expect.poll(() => page.getByRole("option").elements().length).toBe(12);
    const list = page.getByRole("listbox").element();
    const inView = (row: Element | null) => {
      const box = row?.getBoundingClientRect();
      const shown = list.getBoundingClientRect();
      return box !== undefined && box.top >= shown.top - 1 && box.bottom <= shown.bottom + 1;
    };
    // Down to the last row that shows whole, so the list has not scrolled.
    const whole = page.getByRole("option").elements().filter(inView);
    expect(whole.length).toBeGreaterThan(1);
    expect(whole.length).toBeLessThan(12);
    await userEvent.keyboard("{ArrowDown}".repeat(whole.length));
    const active = () => document.getElementById(search().element().getAttribute("aria-activedescendant") ?? "");
    await expect.poll(active).toBe(whole.at(-1));
    expect(list.scrollTop).toBe(0);
    recent.resolve({ companies: madeUpCompanies(count, 50).map((company) => choiceOf(company)) });
    await expect.poll(() => page.getByRole("option").elements().length).toBe(12 + count);
    await expect.poll(() => inView(active())).toBe(true);
    // The rows moved down, and the list scrolled after the row, which is still the active one.
    expect(active()).toBe(whole.at(-1));
    expect(list.scrollTop).toBeGreaterThan(0);
  });

  it("has no active row, and Enter switches to none, once a new read of Alla företag has taken the active row away (#215)", async () => {
    const onChosen = vi.fn();
    const { listCompanies, selectCompany } = await renderSwitcher([COMPANY, COMPANY_B], [], onChosen);
    await open();
    await expect.element(option(COMPANY_B.name)).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    // The next opening shows the rows it has while it reads them again.
    const again = deferred<ReturnType<typeof companiesPage>>();
    listCompanies.mockImplementationOnce(() => again.promise);
    await open();
    await expect.poll(() => listCompanies.mock.calls.length).toBe(2);
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect.element(search()).toHaveAttribute("aria-activedescendant", option(COMPANY_B.name).element().id);
    // The person has lost B meanwhile.
    again.resolve(companiesPage([COMPANY]));
    await expect.poll(() => option(COMPANY_B.name).elements().length).toBe(0);
    await expect.element(option(COMPANY.name)).toBeVisible();
    await expect.element(search()).not.toHaveAttribute("aria-activedescendant");
    expect(page.getByRole("option", { selected: true }).elements()).toEqual([]);
    await userEvent.keyboard("{Enter}");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(selectCompany).not.toHaveBeenCalled();
    expect(onChosen).not.toHaveBeenCalled();
    await expect.element(page.getByRole("dialog")).toBeVisible();
  });

  it.each(["{ArrowDown}", "{ArrowUp}"])("switches to no row of the last query with %s and Enter while the search pauses: the search goes at once", async (key) => {
    const onChosen = vi.fn();
    const { listCompanies, selectCompany } = await renderSwitcher([COMPANY, COMPANY_B], [COMPANY_B], onChosen);
    await open();
    await expect.element(page.getByRole("group", { name: t("companies.recent") })).toBeVisible();
    const wait = holdSearchWait();
    listCompanies.mockClear();
    await search().fill("Lambda");
    await userEvent.keyboard(`${key}{Enter}`);
    // Senaste's row, which "Lambda" does not match, is neither active nor chosen, and the pause ends with the key.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(selectCompany).not.toHaveBeenCalled();
    await expect.poll(() => listCompanies.mock.calls.at(-1)?.[0]).toEqual({ query: "Lambda", limit: 12 });
    expect(wait.waiting()).toBe(0);
    await expect.element(option(COMPANY.name)).toBeVisible();
    expect(page.getByRole("group", { name: t("companies.recent") }).elements()).toEqual([]);
    expect(search().element().getAttribute("aria-activedescendant")).toBeNull();
    expect(selectCompany).not.toHaveBeenCalled();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect.poll(() => selectCompany.mock.calls.length).toBe(1);
    expect(selectCompany.mock.calls[0]?.[0]).toEqual({ companyId: COMPANY.id });
  });

  it("switches to no row of the last query with Enter alone while the search pauses, though the pointer made one active", async () => {
    const onChosen = vi.fn();
    const { listCompanies, selectCompany } = await renderSwitcher([COMPANY, COMPANY_B], [COMPANY_B], onChosen);
    await open();
    await expect.element(page.getByRole("group", { name: t("companies.recent") })).toBeVisible();
    const wait = holdSearchWait();
    listCompanies.mockClear();
    await search().fill("Lambda");
    // The pointer on Senaste's row, which "Lambda" does not match, makes it active.
    const recentRow = page.getByRole("group", { name: t("companies.recent") }).getByRole("option");
    await recentRow.hover();
    await expect.element(search()).toHaveAttribute("aria-activedescendant", recentRow.element().id);
    await expect.element(search()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(selectCompany).not.toHaveBeenCalled();
    expect(onChosen).not.toHaveBeenCalled();
    expect(wait.waiting()).toBe(0);
    await expect.poll(() => listCompanies.mock.calls.at(-1)?.[0]).toEqual({ query: "Lambda", limit: 12 });
    await expect.element(option(COMPANY.name)).toBeVisible();
    expect(selectCompany).not.toHaveBeenCalled();
  });

  it("switches nothing with Enter before a row is chosen", async () => {
    const { selectCompany } = await renderSwitcher([COMPANY, COMPANY_B]);
    await open();
    await expect.element(option(COMPANY_B.name)).toBeVisible();
    await userEvent.keyboard("{Enter}");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(selectCompany).not.toHaveBeenCalled();
    await expect.element(page.getByRole("dialog")).toBeVisible();
  });

  it("switches with a click on a row", async () => {
    const onChosen = vi.fn();
    await renderSwitcher([COMPANY, COMPANY_B], [], onChosen);
    await open();
    await option(COMPANY_B.name).click();
    await expect.poll(() => onChosen.mock.calls.length).toBe(1);
  });

  it("closes with Esc, and focus goes back to the switcher", async () => {
    await renderSwitcher([COMPANY, COMPANY_B]);
    await open();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    await expect.element(switcher()).toHaveFocus();
  });

  it("keeps the rows it showed while it reads the lists again at its next opening, with the thin line at the top (rules.md, section 5)", async () => {
    const { listCompanies } = await renderSwitcher([COMPANY, COMPANY_B]);
    await open();
    await expect.element(option(COMPANY_B.name)).toBeVisible();
    expect(document.querySelector("[data-slot=refreshing]")).toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    const again = deferred<ReturnType<typeof companiesPage>>();
    listCompanies.mockImplementationOnce(() => again.promise);
    await open();
    await expect.poll(() => listCompanies.mock.calls.length).toBe(2);
    await expect.element(option(COMPANY_B.name)).toBeVisible();
    const line = () => page.getByRole("dialog", { name: t("companies.switch") }).element().querySelector("[data-slot=refreshing]");
    await expect.poll(line).not.toBeNull();
    again.resolve(companiesPage([COMPANY, COMPANY_B]));
    await expect.poll(line).toBeNull();
  });

  it("opens the picker's page from Alla företag at its foot", async () => {
    await renderSwitcher([COMPANY, COMPANY_B]);
    await open();
    await page.getByRole("dialog").getByRole("link", { name: t("companies.all") }).click();
    await expect.poll(() => here).toBe("/companies");
  });

  it("is 300 px wide, and no wider than the screen less 32 px at 320 px (D54)", async () => {
    await renderSwitcher([COMPANY, COMPANY_B]);
    await openWhole();
    expect(page.getByRole("dialog").element().getBoundingClientRect().width).toBe(300);
    await userEvent.keyboard("{Escape}");
    await page.viewport(320, 640);
    await openWhole();
    const box = page.getByRole("dialog").element().getBoundingClientRect();
    expect(box.width).toBeLessThanOrEqual(320 - 32);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(320);
  });

  it.each([
    [568, 320],
    [320, 256],
  ])("keeps its search, its count line and Alla företag on a screen of %i x %i px, and the list scrolls between them", async (width, height) => {
    await page.viewport(width, height);
    await renderSwitcher([COMPANY, ...madeUpCompanies(13)], [...madeUpCompanies(2, 50), COMPANY_B]);
    await openWhole();
    await expect.poll(() => page.getByRole("option").elements().length).toBe(15);
    const count = page.getByText(t("companies.count-search-more", { shown: 12, total: 14 }));
    const all = page.getByRole("dialog").getByRole("link", { name: t("companies.all") });
    for (const shown of [search(), count, all]) {
      const box = shown.element().getBoundingClientRect();
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.bottom).toBeLessThanOrEqual(height);
      expect(box.height).toBeGreaterThan(0);
      expect(shown.element().contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))).toBe(true);
    }
    // The search keeps its own height, and the list scrolls in the room that is left.
    expect(search().element().getBoundingClientRect().height).toBe(36);
    const list = page.getByRole("listbox").element();
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
  });

  it("goes from its search to Alla företag with Tab, and back, past a list that scrolls, whose rows Up and Down reach (rules.md, section 9)", async () => {
    await page.viewport(1280, 400);
    await renderSwitcher([COMPANY, ...madeUpCompanies(13)], [COMPANY_B]);
    await open();
    await expect.poll(() => page.getByRole("option").elements().length).toBe(13);
    const list = page.getByRole("listbox").element();
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
    await userEvent.tab();
    await expect.element(page.getByRole("dialog").getByRole("link", { name: t("companies.all") })).toHaveFocus();
    await userEvent.tab({ shift: true });
    await expect.element(search()).toHaveFocus();
  });

  it("shows the server-failed look when the lists cannot be read, and Försök igen reads them again", async () => {
    let fail = true;
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION_IN_COMPANY),
      listCompanies: () => (fail ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) : Promise.resolve(companiesPage([COMPANY, COMPANY_B]))),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
    });
    await renderSession(
      client,
      <MemoryRouter initialEntries={["/"]}>
        <Shown onChosen={() => undefined} />
      </MemoryRouter>,
    );
    await open();
    await expect.element(page.getByRole("dialog").getByText(t("companies.list-failed"))).toBeVisible();
    fail = false;
    await page.getByRole("dialog").getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(option(COMPANY_B.name)).toBeVisible();
  });

  it("shows a search's matches when Senaste failed, since Senaste hides while a search runs", async () => {
    const detail = "Made-up detail of service-unavailable.";
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION_IN_COMPANY),
      listCompanies: (input) => Promise.resolve(companiesPage([COMPANY, COMPANY_B].filter((company) => company.name.includes(input?.query ?? "")))),
      listRecentCompanies: () => Promise.reject(refusal(503, "service-unavailable", detail)),
    });
    await renderSession(
      client,
      <MemoryRouter initialEntries={["/"]}>
        <Shown onChosen={() => undefined} />
      </MemoryRouter>,
    );
    await open();
    await expect.element(page.getByRole("dialog").getByRole("alert")).toHaveTextContent(detail);
    await search().fill("My");
    await expect.element(option(COMPANY_B.name)).toBeVisible();
    expect(page.getByRole("dialog").getByRole("alert").elements()).toEqual([]);
    expect(page.getByRole("option").elements()).toHaveLength(1);
  });

  it("moves to no row and switches to none while a failure of the lists stands in their place", async () => {
    const detail = "Made-up detail of service-unavailable.";
    const onChosen = vi.fn();
    const selectCompany = vi.fn(() => Promise.resolve<Session>(SESSION_IN_B));
    // Senaste holds a company, but the list of all companies failed, so no row shows.
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION_IN_COMPANY),
      listCompanies: () => Promise.reject(refusal(503, "service-unavailable", detail)),
      listRecentCompanies: () => Promise.resolve({ companies: [choiceOf(COMPANY_B)] }),
      selectCompany,
    });
    await renderSession(
      client,
      <MemoryRouter initialEntries={["/"]}>
        <Shown onChosen={onChosen} />
      </MemoryRouter>,
    );
    await open();
    await expect.element(page.getByRole("dialog").getByRole("alert")).toHaveTextContent(detail);
    expect(page.getByRole("option").elements()).toEqual([]);
    await userEvent.keyboard("{ArrowDown}");
    expect(search().element().getAttribute("aria-activedescendant")).toBeNull();
    await userEvent.keyboard("{Enter}");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(selectCompany).not.toHaveBeenCalled();
    expect(onChosen).not.toHaveBeenCalled();
    // No list shows, so the search names none.
    expect(search().element().getAttribute("aria-expanded")).toBe("false");
    expect(search().element().getAttribute("aria-controls")).toBeNull();
  });

  it("shows no count line while a failure of the lists stands in their place", async () => {
    const detail = "Made-up detail of service-unavailable.";
    // Alla företag holds more companies than the popover shows, but Senaste failed, so no row shows.
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION_IN_COMPANY),
      listCompanies: (input) => Promise.resolve(companiesPage([COMPANY, ...madeUpCompanies(14)].slice(0, input?.limit ?? 100), 15)),
      listRecentCompanies: () => Promise.reject(refusal(503, "service-unavailable", detail)),
    });
    await renderSession(
      client,
      <MemoryRouter initialEntries={["/"]}>
        <Shown onChosen={() => undefined} />
      </MemoryRouter>,
    );
    await open();
    await expect.element(page.getByRole("dialog").getByRole("alert")).toHaveTextContent(detail);
    expect(page.getByRole("option").elements()).toEqual([]);
    expect(document.body.textContent).not.toContain(t("companies.count-search-more", { shown: 12, total: 15 }));
  });

  it("takes at most 200 characters in its search, and shows a refusal of the query on the search field", async () => {
    const detail = "Made-up detail of the query's limit.";
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION_IN_COMPANY),
      listCompanies: (input) =>
        input?.query === undefined
          ? Promise.resolve(companiesPage([COMPANY, COMPANY_B]))
          : Promise.reject(refusal(400, "invalid-request", "Made-up detail of invalid-request.", { errors: [{ code: "too-long", detail, pointer: "/query" }] })),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
    });
    await renderSession(
      client,
      <MemoryRouter initialEntries={["/"]}>
        <Shown onChosen={() => undefined} />
      </MemoryRouter>,
    );
    await open();
    expect((search().element() as HTMLInputElement).maxLength).toBe(SEARCH_MAX_LENGTH);
    await expect.element(search()).toHaveAttribute("aria-invalid", "false");
    await search().fill("Lambda");
    await expect.element(search()).toHaveAttribute("aria-invalid", "true");
    const described = document.getElementById(search().element().getAttribute("aria-describedby") ?? "");
    expect(described?.textContent).toBe(detail);
    // Its border is the error's whole colour, as every field's is (rules.md, section 3; #228): the field has classes of its own.
    const inkProbe = document.body.appendChild(Object.assign(document.createElement("i"), { className: "text-destructive-ink" }));
    const { color: ink } = getComputedStyle(inkProbe);
    inkProbe.remove();
    await expect.poll(() => getComputedStyle(search().element()).borderColor).toBe(ink);
    expect(page.getByRole("dialog").getByText(t("companies.list-failed")).elements()).toEqual([]);
    expect(page.getByRole("dialog").getByRole("button", { name: t("outside.retry") }).elements()).toEqual([]);
  });

  it("shows a refused switch in the popover, and Försök igen sends the same key", async () => {
    const keys: string[] = [];
    const onChosen = vi.fn();
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION_IN_COMPANY),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      selectCompany: (_input, { idempotencyKey }) => {
        keys.push(idempotencyKey);
        if (keys.length === 1) {
          return Promise.reject(refusal(422, "company-not-available", t("problem.company-not-available", { field: "companyId" }), { pointer: "/companyId" }));
        }
        return keys.length === 2 ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) : Promise.resolve({ ...SESSION, company: COMPANY_B });
      },
    });
    await renderSession(
      client,
      <MemoryRouter initialEntries={["/"]}>
        <Shown onChosen={onChosen} />
      </MemoryRouter>,
    );
    await open();
    await option(COMPANY_B.name).click();
    await expect.element(page.getByRole("dialog").getByText(t("companies.not-available"))).toBeVisible();
    await option(COMPANY_B.name).click();
    await expect.element(page.getByRole("dialog").getByText(t("companies.choose-failed"))).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: t("outside.retry") }).click();
    await expect.poll(() => onChosen.mock.calls.length).toBe(1);
    expect(new Set(keys).size).toBe(1);
  });

  it("shows a switch that failed after Esc closed the popover once the switcher opens again, and Försök igen sends the same key", async () => {
      const keys: string[] = [];
      const onChosen = vi.fn();
      const answer = deferred<Session>();
      const client = fakeClient({
        getSession: () => Promise.resolve(SESSION_IN_COMPANY),
        listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
        listRecentCompanies: () => Promise.resolve({ companies: [] }),
        selectCompany: (_input, { idempotencyKey }) => {
          keys.push(idempotencyKey);
          return keys.length === 1 ? answer.promise : Promise.resolve({ ...SESSION, company: COMPANY_B });
        },
      });
      await renderSession(
        client,
        <MemoryRouter initialEntries={["/"]}>
          <Shown onChosen={onChosen} />
        </MemoryRouter>,
      );
      await open();
      await option(COMPANY_B.name).click();
      await expect.poll(() => keys.length).toBe(1);
      await userEvent.keyboard("{Escape}");
      await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
      answer.reject(refusal(500, "internal-error", t("problem.internal-error")));
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(onChosen).not.toHaveBeenCalled();
      await open();
      await expect.element(page.getByRole("dialog").getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
      await page.getByRole("dialog").getByRole("button", { name: t("outside.retry") }).click();
      await expect.poll(() => onChosen.mock.calls.length).toBe(1);
      expect(keys).toHaveLength(2);
      expect(keys[1]).toBe(keys[0]);
  });

  it("chooses nothing new from the switcher opened again while the same company's choice runs, whose key is in flight", async () => {
    const keys: string[] = [];
    const onChosen = vi.fn();
    const answer = deferred<Session>();
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION_IN_COMPANY),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      selectCompany: (_input, { idempotencyKey }) => {
        keys.push(idempotencyKey);
        return answer.promise;
      },
    });
    await renderSession(
      client,
      <MemoryRouter initialEntries={["/"]}>
        <Shown onChosen={onChosen} />
      </MemoryRouter>,
    );
    await open();
    await option(COMPANY_B.name).click();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    await open();
    await option(COMPANY_B.name).click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(keys).toHaveLength(1);
    answer.resolve({ ...SESSION, company: COMPANY_B });
    await expect.poll(() => onChosen.mock.calls.length).toBe(1);
  });
});

/** Shows the message of an error that its children throw while they render. */
class Caught extends Component<{ readonly children: ReactNode }, { readonly error?: string }> {
  override state: { readonly error?: string } = {};
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : "" };
  }
  override render() {
    return this.state.error === undefined ? this.props.children : <output data-error={this.state.error} />;
  }
}

describe("useChoose", () => {
  it("needs a ChoicesProvider, which keeps the choices above the routes", async () => {
    function Lost() {
      useChoose("switcher", () => undefined);
      return null;
    }
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const client = fakeClient({ getSession: () => Promise.resolve(SESSION_IN_COMPANY) });
    const shown = await render(
      <ClientContext value={client}>
        <SessionProvider>
          <Caught>
            <Lost />
          </Caught>
        </SessionProvider>
      </ClientContext>,
    );
    expect(shown.container.querySelector("output[data-error]")?.getAttribute("data-error")).toBe("useChoose needs a ChoicesProvider.");
  });
});
