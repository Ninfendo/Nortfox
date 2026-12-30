// SPDX-License-Identifier: AGPL-3.0-only

// A switch from company A to company B in the frame (issue #13, I20's cache
// half; plan 2.1 and 2.5; D54): one selectCompany with a key, whose answer
// the session takes as it is, with no getSession. The cache of A goes, and
// the new cache holds nothing of A. No page loads: the route stays where it
// exists in B, and a route that names a record of A lands on Startsida,
// with no render of that route in B, also when another tab's news or a read
// on the tab's return moves the tab to B; a choice of A again keeps it. The
// sidebar collapsed to its icons stays so. A switch that fails after a
// click outside closed the popover, or after Esc closed it and the sheet,
// shows its failure once the switcher opens again, and "Försök igen" sends
// the same key. After the tab's own switch, focus
// goes to the switcher of B, or to "Öppna menyn" when the switch came from
// the sheet, which closes; a move that another tab's news or a read on the
// tab's return brings moves no focus. Another person in the same company
// drops the cache and the frame too, so nothing of the first person stays.
// A read of the session that began before the switch and answers after it
// is dropped. Of two choices that run at once, the second from the
// switcher opened again, the tab shows the company that the server took
// last, in either order of their answers: the tab reads the session once
// both have ended, and the other tabs hear of each choice that the server
// took, a dropped answer's too, so they show that company as well. When
// the server took the earlier one, of another company, the frame or the
// picker's page that the move brings shows the later one's failure, with
// its key; any other move, and a later frame, leaves it behind. So does a
// logout, of this tab or that another one tells of, also when an earlier
// choice's answer comes after it. When a third choice, of the earlier one's
// company, brings the move, the order of the answers changes nothing. A move
// while the later one still runs brings its key once it has failed:
// meanwhile a choice of its company there takes a key of its own, and the
// frame of that company shows no failure of it. The
// browser suite checks the page, storage and the Cache API
// through Caddy (e2e/switch.spec.ts).

import type { Company, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { useQuery } from "@tanstack/react-query";
import { useLayoutEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { MemoryRouter, useLocation } from "react-router";
import { render } from "vitest-browser-react";
import {
  ANOTHER_IN_COMPANY,
  COMPANY,
  COMPANY_B,
  MY_APPEARANCE,
  NO_LINKS,
  NO_METHODS,
  SESSION,
  SESSION_IN_B,
  SESSION_IN_COMPANY,
  choiceOf,
  companiesPage,
  deferred,
  fakeClient,
  madeUpCompanies,
  meIn,
  refusal,
} from "../../test/fake-client.ts";
import { renderSession, seenCaches } from "../../test/session-probe.tsx";
import { isNews } from "../../test/tab-news.ts";
import { chooseInUserMenu } from "../../test/user-menu.ts";
import { ClientContext } from "../api/client.ts";
import { AppRoutes } from "../app/router.tsx";
import { SessionProvider, useSession, type SessionApi } from "../app/session.tsx";
import { TAB_CHANNEL } from "../app/tabs.ts";
import type { MenuItem } from "../frame/menu.ts";

const { t } = translator("sv", sv);

/** A page that reads data of the company, which the cache keeps by its key. */
function CompanyData() {
  const { state } = useSession();
  const name = state.status === "signed-in" ? (state.session.company?.name ?? "") : "";
  const { data } = useQuery({ queryKey: ["made-up", "company-data"], queryFn: () => Promise.resolve({ company: name }) });
  return <p data-testid="company-data">{data?.company}</p>;
}

/** Each render of the record's page: the address and the company of the session it rendered in. */
const recordRenders: string[] = [];

/** A page that names a record of the company it shows, and reads that record by its address. */
function RecordPage() {
  const { state } = useSession();
  const { pathname } = useLocation();
  const name = state.status === "signed-in" ? (state.session.company?.name ?? "") : "";
  recordRenders.push(`${pathname} in ${name}`);
  useQuery({ queryKey: ["made-up", "record", pathname], queryFn: () => Promise.resolve({ record: pathname }) });
  return <p data-testid="company-data">{name}</p>;
}

/** Startsida, a page that every company has, and a page that names a record of the company it shows. */
const MENU: readonly MenuItem[] = [
  { id: "start", path: "/", label: "start.title", operation: null },
  { id: "kept", path: "/test/kept", label: "companies.title", operation: null },
  { id: "record", path: "/test/record", label: "companies.all", operation: null, namesRecord: true },
];

let here = "";

/** The address of what the screen shows: a move that React holds while a page's file loads counts once it shows. */
function Where() {
  const { pathname } = useLocation();
  useLayoutEffect(() => {
    here = pathname;
  }, [pathname]);
  return null;
}

/** The tab's session, as the page uses it: a test signs in through it, as the login page does. */
let tab: SessionApi | undefined;

function TabSession() {
  tab = useSession();
  return null;
}

/** A third made-up company of the person's. */
const [COMPANY_C] = madeUpCompanies(1) as [Company];

/** Another tab of the browser, in a session of its own: it shows the company that its session works in. */
function SecondTab() {
  const { state } = useSession();
  return <p data-testid="second-tab">{state.status === "signed-in" ? (state.session.company?.name ?? "") : state.status}</p>;
}

async function renderSwitch(path: string, companies = [COMPANY, COMPANY_B]) {
  recordRenders.length = 0;
  let current = SESSION_IN_COMPANY;
  const getSession = vi.fn(() => Promise.resolve(current));
  /** Moves the server's session, as another tab's choice does. */
  const moveTo = (session: Session) => {
    current = session;
  };
  const selectCompany = vi.fn<(input: { readonly companyId: string }, options: { readonly idempotencyKey: string }) => Promise<Session>>(() => {
    current = SESSION_IN_B;
    return Promise.resolve(SESSION_IN_B);
  });
  const client = fakeClient({
    getSession,
    getMe: () => Promise.resolve(meIn(current, [])),
    getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
    listCompanies: () => Promise.resolve(companiesPage(companies)),
    listRecentCompanies: () => Promise.resolve({ companies: [choiceOf(COMPANY_B)] }),
    selectCompany,
    logout: () => Promise.resolve(),
    getLoginMethods: () => Promise.resolve(NO_METHODS),
    getOperatorLinks: () => Promise.resolve(NO_LINKS),
  });
  await renderSession(
    client,
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes frame={{ menu: MENU, pages: { start: <CompanyData />, kept: <CompanyData />, record: <RecordPage /> } }} />
      <Where />
      <TabSession />
    </MemoryRouter>,
  );
  await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY.name);
  // The test's frame gains focus with its first click, and a tab that gains focus reads the session (D41): that read
  // comes first, so the switch's own calls are counted alone.
  await page.getByTestId("company-data").click();
  await expect.poll(() => document.hasFocus()).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 100));
  return { client, getSession, selectCompany, moveTo };
}

async function switchToB() {
  await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
  await page.getByRole("option", { name: new RegExp(`^${COMPANY_B.name}`) }).first().click();
  await expect.element(page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) })).toBeVisible();
}

// The sidebar beside the content, with the switcher in view.
beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(async () => {
  await page.viewport(1280, 800);
});

describe("a switch of company", () => {
  it("calls selectCompany once and getSession never, and the cache holds nothing of A (I20)", async () => {
    const { getSession, selectCompany } = await renderSwitch("/");
    const reads = getSession.mock.calls.length;
    const before = seenCaches.at(-1);
    await switchToB();
    await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_B.name);
    expect(selectCompany).toHaveBeenCalledTimes(1);
    expect(selectCompany.mock.calls[0]?.[0]).toEqual({ companyId: COMPANY_B.id });
    expect(getSession).toHaveBeenCalledTimes(reads);
    const now = seenCaches.at(-1);
    expect(now).not.toBe(before);
    expect(before?.getQueryCache().getAll()).toEqual([]);
    const kept = JSON.stringify(now?.getQueryCache().getAll().map((query) => [query.queryKey, query.state.data]));
    expect(kept).not.toContain(COMPANY.id);
    expect(kept).not.toContain(COMPANY.name);
    expect(kept).toContain(COMPANY_B.name);
    expect(document.body.textContent).not.toContain(COMPANY.name);
  });

  it("keeps the route that exists in B, with no page load", async () => {
    await renderSwitch("/test/kept");
    await switchToB();
    expect(here).toBe("/test/kept");
    await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toBeVisible();
  });

  it.each(["/test/record", "/test/record/", "/TEST/Record"])(
    "lands on Startsida from %s, a route that names a record of A, which never renders in B nor leaves its key in B's cache (D54)",
    async (path) => {
      await renderSwitch(path);
      await switchToB();
      await expect.poll(() => here).toBe("/");
      await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
      await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_B.name);
      expect(recordRenders.length).toBeGreaterThan(0);
      expect(recordRenders.filter((render) => render.endsWith(COMPANY_B.name))).toEqual([]);
      const keys = JSON.stringify(seenCaches.at(-1)?.getQueryCache().getAll().map((query) => query.queryKey));
      expect(keys).not.toContain("record");
    },
  );

  it.each(["another tab's news", "the tab's return"])(
    "lands on Startsida from a route that names a record of A when %s moves the tab to B, and that route never renders in B (D54, D41)",
    async (how) => {
      const { moveTo } = await renderSwitch("/test/record");
      expect(recordRenders.length).toBeGreaterThan(0);
      moveTo(SESSION_IN_B);
      const other = new BroadcastChannel(TAB_CHANNEL);
      if (how === "another tab's news") {
        other.postMessage({ news: "company" });
      } else {
        window.dispatchEvent(new Event("focus"));
      }
      await expect.element(page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) })).toBeVisible();
      await expect.poll(() => here).toBe("/");
      await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_B.name);
      expect(recordRenders.filter((render) => render.endsWith(COMPANY_B.name))).toEqual([]);
      const keys = JSON.stringify(seenCaches.at(-1)?.getQueryCache().getAll().map((query) => query.queryKey));
      expect(keys).not.toContain("record");
      other.close();
      // The landing is one move: the person may open the route in B afterwards.
      await page.getByRole("navigation").getByRole("link", { name: t("companies.all") }).click();
      await expect.poll(() => here).toBe("/test/record");
      await expect.poll(() => recordRenders.at(-1)).toBe(`/test/record in ${COMPANY_B.name}`);
    },
  );

  it.each([
    ["another tab's news", 1280],
    ["the tab's return", 1280],
    ["another tab's news", 360],
  ] as const)("moves no focus when %s moves the tab to B, at %i px", async (how, width) => {
    await page.viewport(width, 740);
    const { moveTo } = await renderSwitch("/");
    moveTo(SESSION_IN_B);
    const other = new BroadcastChannel(TAB_CHANNEL);
    if (how === "another tab's news") {
      other.postMessage({ news: "company" });
    } else {
      window.dispatchEvent(new Event("focus"));
    }
    await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_B.name);
    await new Promise((resolve) => setTimeout(resolve, 50));
    // Only the tab's own switch puts focus on the new switcher, or on the toggle when the switcher is in the closed sheet.
    const toggle = page.getByRole("button", { name: width === 360 ? t("frame.open-menu") : t("frame.menu"), exact: true }).element();
    const switchers = page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) }).elements();
    expect([toggle, ...switchers]).not.toContain(document.activeElement);
    other.close();
  });

  it("drops the cache and the frame when another tab signs another person in to the same company, and keeps nothing of the first person", async () => {
    const { moveTo } = await renderSwitch("/");
    const before = seenCaches.at(-1);
    expect(before?.getQueryData(["me"])).toEqual(meIn(SESSION_IN_COMPANY, []));
    moveTo(ANOTHER_IN_COMPANY);
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.postMessage({ news: "signed-in" });
    await expect.poll(() => seenCaches.at(-1)).not.toBe(before);
    expect(before?.getQueryCache().getAll()).toEqual([]);
    // The frame is new: it reads the new person's permissions.
    await expect.poll(() => seenCaches.at(-1)?.getQueryData(["me"])).toEqual(meIn(ANOTHER_IN_COMPANY, []));
    const kept = JSON.stringify(seenCaches.at(-1)?.getQueryCache().getAll().map((query) => [query.queryKey, query.state.data]));
    for (const trace of [SESSION_IN_COMPANY.user.id, SESSION_IN_COMPANY.user.name, SESSION_IN_COMPANY.user.email]) {
      expect(kept).not.toContain(trace);
      expect(document.body.textContent).not.toContain(trace);
    }
    other.close();
  });

  it("keeps the route that names a record when the tab's session stays in its company", async () => {
    await renderSwitch("/test/record");
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.postMessage({ news: "company" });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(here).toBe("/test/record");
    expect(recordRenders.filter((render) => !render.endsWith(COMPANY.name))).toEqual([]);
    other.close();
  });

  it.each(["the tab's own switch", "another tab's news"])("keeps the sidebar collapsed to its icons after %s, since a switch reloads data, not the app", async (how) => {
    const { moveTo } = await renderSwitch("/");
    const meny = page.getByRole("button", { name: t("frame.menu"), exact: true });
    const width = () => document.querySelector("[data-slot=sidebar-container]")?.getBoundingClientRect().width;
    await meny.click();
    await expect.element(meny).toHaveAttribute("aria-expanded", "false");
    await expect.poll(width).toBe(56);
    if (how === "the tab's own switch") {
      await switchToB();
    } else {
      moveTo(SESSION_IN_B);
      const other = new BroadcastChannel(TAB_CHANNEL);
      other.postMessage({ news: "company" });
      await expect.element(page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) })).toBeVisible();
      other.close();
    }
    await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_B.name);
    await expect.element(meny).toHaveAttribute("aria-expanded", "false");
    expect(document.querySelector("[data-slot=sidebar]")?.getAttribute("data-state")).toBe("collapsed");
    expect(width()).toBe(56);
    // The sidebar opens again from the toggle, and stays open after the next switch.
    await meny.click();
    await expect.poll(width).toBe(256);
    moveTo(SESSION_IN_COMPANY);
    const back = new BroadcastChannel(TAB_CHANNEL);
    back.postMessage({ news: "company" });
    await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY.name);
    back.close();
    await expect.element(meny).toHaveAttribute("aria-expanded", "true");
    expect(width()).toBe(256);
  });

  it("opens the sidebar for another person, though the first person collapsed it to its icons", async () => {
    const { moveTo } = await renderSwitch("/");
    const meny = page.getByRole("button", { name: t("frame.menu"), exact: true });
    const width = () => document.querySelector("[data-slot=sidebar-container]")?.getBoundingClientRect().width;
    await meny.click();
    await expect.element(meny).toHaveAttribute("aria-expanded", "false");
    await expect.poll(width).toBe(56);
    // Another tab signs another person in to the same company.
    moveTo(ANOTHER_IN_COMPANY);
    const other = new BroadcastChannel(TAB_CHANNEL);
    other.postMessage({ news: "signed-in" });
    await expect.poll(() => seenCaches.at(-1)?.getQueryData(["me"])).toEqual(meIn(ANOTHER_IN_COMPANY, []));
    other.close();
    await expect.element(meny).toHaveAttribute("aria-expanded", "true");
    expect(document.querySelector("[data-slot=sidebar]")?.getAttribute("data-state")).toBe("expanded");
    await expect.poll(width).toBe(256);
  });

  it.each([
    ["a click outside closed the popover", 1280],
    ["Esc closed the popover and the sheet", 360],
  ] as const)("shows a switch that failed after %s, at %i px, once the switcher opens again, and Försök igen sends the same key", async (_how, width) => {
    await page.viewport(width, 740);
    const { selectCompany, moveTo } = await renderSwitch("/");
    const keys: string[] = [];
    const answer = deferred<Session>();
    selectCompany.mockImplementation((_input, { idempotencyKey }) => {
      keys.push(idempotencyKey);
      if (keys.length === 1) {
        return answer.promise;
      }
      // The tab reads the session after a choice that is tried again (session.tsx).
      moveTo(SESSION_IN_B);
      return Promise.resolve(SESSION_IN_B);
    });
    const popover = () => page.getByRole("dialog", { name: t("companies.switch") });
    /** Opens the switcher: in the sheet with the keys, as a phone's screen reader does, since the sheet gives it focus. */
    const openSwitcher = async () => {
      if (width === 360) {
        await page.getByRole("button", { name: t("frame.open-menu"), exact: true }).click();
        await expect.element(page.getByRole("dialog", { name: t("frame.menu") }).getByRole("button", { name: new RegExp(`^${COMPANY.name}`) })).toHaveFocus();
        await userEvent.keyboard("{Enter}");
      } else {
        await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
      }
      await expect.element(popover().getByRole("combobox")).toHaveFocus();
    };
    await openSwitcher();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect.poll(() => keys.length).toBe(1);
    expect(selectCompany.mock.calls[0]?.[0]).toEqual({ companyId: COMPANY_B.id });
    if (width === 360) {
      await userEvent.keyboard("{Escape}");
      await expect.poll(() => page.getByRole("dialog", { name: t("companies.switch") }).elements().length).toBe(0);
      await userEvent.keyboard("{Escape}");
    } else {
      await page.getByTestId("company-data").click();
    }
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    answer.reject(refusal(500, "internal-error", t("problem.internal-error")));
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY.name);
    await openSwitcher();
    await expect.element(popover().getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
    await popover().getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_B.name);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it("keeps the route that names a record when the tab chooses the company that it shows again", async () => {
    const { selectCompany } = await renderSwitch("/test/record");
    selectCompany.mockImplementation(() => Promise.resolve(SESSION_IN_COMPANY));
    await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
    await page.getByRole("option", { name: new RegExp(`^${COMPANY.name}`) }).click();
    await expect.poll(() => selectCompany.mock.calls.length).toBe(1);
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(here).toBe("/test/record");
    await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY.name);
    expect(recordRenders.filter((render) => render !== `/test/record in ${COMPANY.name}`)).toEqual([]);
  });

  it("puts focus on the switcher of B after a switch made with the keys at 1280 px", async () => {
    await renderSwitch("/");
    await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
    await expect.element(page.getByRole("combobox")).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    const switcherOfB = page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) });
    await expect.element(switcherOfB).toBeVisible();
    await expect.element(switcherOfB).toHaveFocus();
  });

  it("puts focus on Öppna menyn after a switch from the sheet at 360 px, where the sheet closes", async () => {
    await page.viewport(360, 740);
    await renderSwitch("/");
    await page.getByRole("button", { name: t("frame.open-menu"), exact: true }).click();
    const switcherOfA = page.getByRole("dialog").getByRole("button", { name: new RegExp(`^${COMPANY.name}`) });
    await expect.element(switcherOfA).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("combobox")).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_B.name);
    expect(page.getByRole("dialog").elements()).toEqual([]);
    await expect.element(page.getByRole("button", { name: t("frame.open-menu"), exact: true })).toHaveFocus();
  });

  it.each([
    ["C's answer first", [COMPANY_C, COMPANY_B]],
    ["B's answer first", [COMPANY_B, COMPANY_C]],
  ] as const)(
    "takes the later of two choices that run at once in the tab, from the switcher opened again, with %s, and reads the session once both have ended",
    async (_order, answerOrder) => {
      const { getSession, selectCompany, moveTo } = await renderSwitch("/", [COMPANY, COMPANY_B, COMPANY_C]);
      const answers = new Map<string, () => void>();
      selectCompany.mockImplementation(({ companyId }) => {
        const chosen: Session = { ...SESSION_IN_COMPANY, company: [COMPANY_B, COMPANY_C].find((company) => company.id === companyId) ?? COMPANY };
        // The server takes each choice as it comes: B, then C.
        moveTo(chosen);
        const answer = deferred<Session>();
        answers.set(companyId, () => {
          answer.resolve(chosen);
        });
        return answer.promise;
      });
      const heard: unknown[] = [];
      const listener = new BroadcastChannel(TAB_CHANNEL);
      listener.onmessage = (event: MessageEvent) => {
        if (isNews(event.data)) {
          heard.push(event.data);
        }
      };
      const reads = getSession.mock.calls.length;
      await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
      await page.getByRole("option", { name: new RegExp(`^${COMPANY_B.name}`) }).first().click();
      await userEvent.keyboard("{Escape}");
      await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
      await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
      await page.getByRole("option", { name: new RegExp(`^${COMPANY_C.name}`) }).click();
      expect(selectCompany.mock.calls.map(([input]) => input.companyId)).toEqual([COMPANY_B.id, COMPANY_C.id]);
      for (const company of answerOrder) {
        answers.get(company.id)?.();
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      // The tab ends in the company that the server took last, and nothing of B shows.
      await expect.element(page.getByRole("button", { name: new RegExp(`^${COMPANY_C.name}`) })).toBeVisible();
      await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_C.name);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(document.body.textContent).not.toContain(COMPANY_B.name);
      expect(getSession).toHaveBeenCalledTimes(reads + 1);
      // The other tabs hear of each choice that the server took, and each reads the session.
      expect(heard).toEqual([{ news: "company" }, { news: "company" }]);
      listener.close();
    },
  );

  it.each([
    ["B answered, then C refused", "refused"],
    ["the server takes C, then B, and C's answer comes first", "taken"],
  ] as const)(
    "brings another tab to the company that the server took last when an earlier choice's answer is dropped: %s",
    async (_case, later) => {
      const { client, selectCompany, moveTo } = await renderSwitch("/", [COMPANY, COMPANY_B, COMPANY_C]);
      await render(
        <ClientContext value={client}>
          <SessionProvider>
            <SecondTab />
          </SessionProvider>
        </ClientContext>,
      );
      await expect.element(page.getByTestId("second-tab")).toHaveTextContent(COMPANY.name);
      const answers = new Map<string, () => void>();
      selectCompany.mockImplementation(({ companyId }) => {
        const answer = deferred<Session>();
        const company = [COMPANY_B, COMPANY_C].find((one) => one.id === companyId) ?? COMPANY;
        const chosen: Session = { ...SESSION_IN_COMPANY, company };
        answers.set(companyId, () => {
          if (company === COMPANY_C && later === "refused") {
            answer.reject(refusal(422, "company-not-available", t("problem.company-not-available", { field: "companyId" }), { pointer: "/companyId" }));
            return;
          }
          // The server takes the choice as its answer goes.
          moveTo(chosen);
          answer.resolve(chosen);
        });
        return answer.promise;
      });
      const heard: unknown[] = [];
      const listener = new BroadcastChannel(TAB_CHANNEL);
      listener.onmessage = (event: MessageEvent) => {
        if (isNews(event.data)) {
          heard.push(event.data);
        }
      };
      await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
      await page.getByRole("option", { name: new RegExp(`^${COMPANY_B.name}`) }).first().click();
      await userEvent.keyboard("{Escape}");
      await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
      await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
      await page.getByRole("option", { name: new RegExp(`^${COMPANY_C.name}`) }).click();
      expect(selectCompany.mock.calls.map(([input]) => input.companyId)).toEqual([COMPANY_B.id, COMPANY_C.id]);
      const order = later === "refused" ? [COMPANY_B, COMPANY_C] : [COMPANY_C, COMPANY_B];
      for (const company of order) {
        answers.get(company.id)?.();
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      // The server works in B, and so do both tabs.
      await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_B.name);
      await expect.element(page.getByTestId("second-tab")).toHaveTextContent(COMPANY_B.name);
      expect(heard).toContainEqual({ news: "company" });
      listener.close();
    },
  );

  it("tells the other tabs nothing of an earlier choice that the server refused while a later one ran", async () => {
    const { client, selectCompany, moveTo } = await renderSwitch("/", [COMPANY, COMPANY_B, COMPANY_C]);
    await render(
      <ClientContext value={client}>
        <SessionProvider>
          <SecondTab />
        </SessionProvider>
      </ClientContext>,
    );
    await expect.element(page.getByTestId("second-tab")).toHaveTextContent(COMPANY.name);
    const answers = new Map<string, () => void>();
    selectCompany.mockImplementation(({ companyId }) => {
      const answer = deferred<Session>();
      answers.set(companyId, () => {
        if (companyId === COMPANY_B.id) {
          answer.reject(refusal(422, "company-not-available", t("problem.company-not-available", { field: "companyId" }), { pointer: "/companyId" }));
          return;
        }
        const chosen: Session = { ...SESSION_IN_COMPANY, company: COMPANY_C };
        moveTo(chosen);
        answer.resolve(chosen);
      });
      return answer.promise;
    });
    const heard: unknown[] = [];
    const listener = new BroadcastChannel(TAB_CHANNEL);
    listener.onmessage = (event: MessageEvent) => {
      if (isNews(event.data)) {
        heard.push(event.data);
      }
    };
    await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
    await page.getByRole("option", { name: new RegExp(`^${COMPANY_B.name}`) }).first().click();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
    await page.getByRole("option", { name: new RegExp(`^${COMPANY_C.name}`) }).click();
    // B's refusal comes while C still runs, then C's answer.
    answers.get(COMPANY_B.id)?.();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(heard).toEqual([]);
    answers.get(COMPANY_C.id)?.();
    await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_C.name);
    await expect.element(page.getByTestId("second-tab")).toHaveTextContent(COMPANY_C.name);
    await new Promise((resolve) => setTimeout(resolve, 100));
    // The one choice that the server took.
    expect(heard).toEqual([{ news: "company" }]);
    listener.close();
  });

  describe("shows the state of the choice that started last, of two that run at once", () => {
    /** A held choice: the server takes it as its answer goes, or answers now a choice that it took earlier, or fails it with a 500, or refuses it. */
    interface Held {
      readonly take: () => void;
      readonly answer: () => void;
      readonly fail: () => void;
      readonly refuse: () => void;
    }

    /**
     * Holds each choice's answer, by its company and in the order of the
     * calls. As the server does (docs/api.md), a request whose key a running
     * request holds gets 409 idempotency-key-in-use at once.
     */
    async function renderHeld() {
      const { getSession, selectCompany, moveTo } = await renderSwitch("/", [COMPANY, COMPANY_B, COMPANY_C]);
      const answers = new Map<string, Held>();
      const calls: Held[] = [];
      const keys: [string, string][] = [];
      const running = new Set<string>();
      selectCompany.mockImplementation(({ companyId }, { idempotencyKey }) => {
        keys.push([companyId, idempotencyKey]);
        if (running.has(idempotencyKey)) {
          return Promise.reject(refusal(409, "idempotency-key-in-use", "Made-up detail of idempotency-key-in-use."));
        }
        running.add(idempotencyKey);
        const answer = deferred<Session>();
        const chosen: Session = { ...SESSION_IN_COMPANY, company: [COMPANY_B, COMPANY_C].find((company) => company.id === companyId) ?? COMPANY };
        const held: Held = {
          take: () => {
            running.delete(idempotencyKey);
            moveTo(chosen);
            answer.resolve(chosen);
          },
          answer: () => {
            running.delete(idempotencyKey);
            answer.resolve(chosen);
          },
          fail: () => {
            running.delete(idempotencyKey);
            answer.reject(refusal(500, "internal-error", t("problem.internal-error")));
          },
          refuse: () => {
            running.delete(idempotencyKey);
            answer.reject(refusal(422, "company-not-available", t("problem.company-not-available", { field: "companyId" }), { pointer: "/companyId" }));
          },
        };
        answers.set(companyId, held);
        calls.push(held);
        return answer.promise;
      });
      return { answers, calls, keys, moveTo, getSession };
    }

    const popover = () => page.getByRole("dialog", { name: t("companies.switch") });

    /** Chooses `earlier` in the switcher, closes it with Esc while the choice runs, and chooses C from the switcher opened again. */
    async function chooseTwice(earlier: Company) {
      await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
      await popover().getByRole("option", { name: new RegExp(`^${earlier.name}`) }).last().click();
      await userEvent.keyboard("{Escape}");
      await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
      await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
      await popover().getByRole("option", { name: new RegExp(`^${COMPANY_C.name}`) }).click();
    }

    it("shows no failure of the earlier choice that fails while the later one runs", async () => {
      const { answers, keys } = await renderHeld();
      await chooseTwice(COMPANY_B);
      expect(keys.map(([company]) => company)).toEqual([COMPANY_B.id, COMPANY_C.id]);
      answers.get(COMPANY_B.id)?.fail();
      await new Promise((resolve) => setTimeout(resolve, 200));
      // The person chose C last, and C still runs.
      expect(popover().getByRole("alert").elements()).toEqual([]);
      expect(popover().getByRole("button", { name: t("outside.retry") }).elements()).toEqual([]);
      answers.get(COMPANY_C.id)?.take();
      await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_C.name);
    });

    it("keeps the later choice's failure when the earlier choice, of the frame's own company, succeeds after it, and Försök igen sends the later one", async () => {
      const { answers, keys } = await renderHeld();
      await chooseTwice(COMPANY);
      expect(keys.map(([company]) => company)).toEqual([COMPANY.id, COMPANY_C.id]);
      answers.get(COMPANY_C.id)?.fail();
      await expect.element(popover().getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
      // The earlier choice keeps the frame in its company, so its frame stays, and so does C's failure.
      answers.get(COMPANY.id)?.take();
      await new Promise((resolve) => setTimeout(resolve, 200));
      await expect.element(popover().getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
      await popover().getByRole("button", { name: t("outside.retry") }).click();
      await expect.poll(() => keys.length).toBe(3);
      expect(keys[2]).toEqual(keys[1]);
      answers.get(COMPANY_C.id)?.take();
      await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_C.name);
    });

    it.each([
      ["C fails, then the server takes B", ["fail", "take"]],
      ["the server takes B, then C fails", ["take", "fail"]],
    ] as const)(
      "shows the later choice's failure in the switcher of the new frame when the server took the earlier one, of another company: %s",
      async (_case, order) => {
        const { answers, keys } = await renderHeld();
        await chooseTwice(COMPANY_B);
        expect(keys.map(([company]) => company)).toEqual([COMPANY_B.id, COMPANY_C.id]);
        const caches = seenCaches.length;
        for (const step of order) {
          if (step === "fail") {
            answers.get(COMPANY_C.id)?.fail();
          } else {
            answers.get(COMPANY_B.id)?.take();
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        // The session is read once both have ended: the server works in B, and so does the tab, in a frame of B's.
        await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_B.name);
        expect(seenCaches).toHaveLength(caches + 1);
        await page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) }).click();
        await expect.element(popover().getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
        await popover().getByRole("button", { name: t("outside.retry") }).click();
        await expect.poll(() => keys.length).toBe(3);
        expect(keys[2]).toEqual(keys[1]);
        answers.get(COMPANY_C.id)?.take();
        await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_C.name);
      },
    );

    it("shows the later choice's failure in the frame that the move brought, and in no frame of B that mounts after it", async () => {
      const { answers, keys } = await renderHeld();
      await chooseTwice(COMPANY_B);
      answers.get(COMPANY_C.id)?.fail();
      answers.get(COMPANY_B.id)?.take();
      await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_B.name);
      await page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) }).click();
      await expect.element(popover().getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
      // Through the picker's page, where the person chooses B again, to a new frame of B's.
      await popover().getByRole("link", { name: t("companies.all") }).click();
      await expect.poll(() => here).toBe("/companies");
      await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) }).click();
      await expect.poll(() => keys.length).toBe(3);
      answers.get(COMPANY_B.id)?.take();
      await expect.poll(() => here).toBe("/");
      await page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) }).click();
      await expect.element(popover().getByRole("option", { name: new RegExp(`^${COMPANY_C.name}`) })).toBeVisible();
      expect(popover().getByRole("alert").elements()).toEqual([]);
    });

    it("shows the later choice's failure under its row on the picker's page when the server took the earlier one, of another company, from the switcher", async () => {
      const { answers, keys } = await renderHeld();
      await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
      await popover().getByRole("option", { name: new RegExp(`^${COMPANY_B.name}`) }).last().click();
      // While B's choice runs, the person goes to the picker's page and chooses C there.
      await popover().getByRole("link", { name: t("companies.all") }).click();
      await expect.poll(() => here).toBe("/companies");
      const row = () => page.getByRole("region", { name: t("companies.all") }).getByRole("listitem").filter({ hasText: COMPANY_C.name });
      await row().getByRole("button", { name: new RegExp(`^${COMPANY_C.name}`) }).click();
      expect(keys.map(([company]) => company)).toEqual([COMPANY_B.id, COMPANY_C.id]);
      const caches = seenCaches.length;
      answers.get(COMPANY_C.id)?.fail();
      await expect.element(row().getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
      answers.get(COMPANY_B.id)?.take();
      // The tab works in B, on the picker's page of B's.
      await expect.poll(() => seenCaches.length).toBe(caches + 1);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(here).toBe("/companies");
      await expect.element(row().getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
      expect(page.getByRole("alert").elements()).toHaveLength(1);
      await row().getByRole("button", { name: t("outside.retry") }).click();
      await expect.poll(() => keys.length).toBe(3);
      expect(keys[2]).toEqual(keys[1]);
      answers.get(COMPANY_C.id)?.take();
      await expect.poll(() => here).toBe("/");
      await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_C.name);
    });

    it.each(["another tab's news moves the tab to C", "the person goes to the picker's page and chooses A there"] as const)(
      "leaves a failed switch behind, with its key, when %s, and a new frame mounts",
      async (how) => {
        const { answers, keys, moveTo } = await renderHeld();
        await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
        await popover().getByRole("option", { name: new RegExp(`^${COMPANY_B.name}`) }).last().click();
        answers.get(COMPANY_B.id)?.fail();
        await expect.element(popover().getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
        let now = COMPANY;
        if (how === "another tab's news moves the tab to C") {
          await userEvent.keyboard("{Escape}");
          await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
          moveTo({ ...SESSION_IN_COMPANY, company: COMPANY_C });
          const other = new BroadcastChannel(TAB_CHANNEL);
          other.postMessage({ news: "company" });
          other.close();
          now = COMPANY_C;
        } else {
          await popover().getByRole("link", { name: t("companies.all") }).click();
          await expect.poll(() => here).toBe("/companies");
          await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
          await expect.poll(() => keys.length).toBe(2);
          answers.get(COMPANY.id)?.take();
          await expect.poll(() => here).toBe("/");
        }
        await expect.element(page.getByTestId("company-data")).toHaveTextContent(now.name);
        await page.getByRole("button", { name: new RegExp(`^${now.name}`) }).click();
        await expect.element(popover().getByRole("option", { name: new RegExp(`^${COMPANY_B.name}`) }).last()).toBeVisible();
        expect(popover().getByRole("alert").elements()).toEqual([]);
        expect(popover().getByRole("button", { name: t("outside.retry") }).elements()).toEqual([]);
        // A choice of B again is a new request, with a new key.
        await popover().getByRole("option", { name: new RegExp(`^${COMPANY_B.name}`) }).last().click();
        await expect.poll(() => keys.filter(([company]) => company === COMPANY_B.id).length).toBe(2);
        const [first, second] = keys.filter(([company]) => company === COMPANY_B.id);
        expect(second?.[1]).not.toBe(first?.[1]);
      },
    );

    it.each(["the person signs in again in this tab and chooses B on the picker's page", "another tab signs in and chooses B"] as const)(
      "leaves a failed switch behind at the tab's own logout, though the earlier choice's answer comes after it, when %s",
      async (how) => {
        const { answers, keys, moveTo } = await renderHeld();
        await chooseTwice(COMPANY_B);
        answers.get(COMPANY_C.id)?.fail();
        await expect.element(popover().getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
        await userEvent.keyboard("{Escape}");
        await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
        // B's choice still runs when the person logs out.
        await chooseInUserMenu(t("session.logout"));
        await expect.poll(() => here).toBe("/login");
        if (how === "another tab signs in and chooses B") {
          // This tab reads the session once B's choice has ended.
          moveTo(SESSION_IN_B);
          const other = new BroadcastChannel(TAB_CHANNEL);
          other.postMessage({ news: "signed-in" });
          other.postMessage({ news: "company" });
          other.close();
          await new Promise((resolve) => setTimeout(resolve, 100));
          answers.get(COMPANY_B.id)?.take();
        } else {
          moveTo(SESSION);
          await tab?.signedIn();
          await expect.poll(() => here).toBe("/companies");
          // The server took B before the logout, and its answer comes now.
          answers.get(COMPANY_B.id)?.answer();
          await new Promise((resolve) => setTimeout(resolve, 100));
          await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) }).click();
          await expect.poll(() => keys.length).toBe(3);
          answers.get(COMPANY_B.id)?.take();
        }
        await expect.poll(() => here).toBe("/");
        await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_B.name);
        await page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) }).click();
        await expect.element(popover().getByRole("option", { name: new RegExp(`^${COMPANY_C.name}`) })).toBeVisible();
        expect(popover().getByRole("alert").elements()).toEqual([]);
        expect(popover().getByRole("button", { name: t("outside.retry") }).elements()).toEqual([]);
        // A choice of C in the new session is a new request, with a new key.
        await popover().getByRole("option", { name: new RegExp(`^${COMPANY_C.name}`) }).click();
        await expect.poll(() => keys.filter(([company]) => company === COMPANY_C.id).length).toBe(2);
        const [first, second] = keys.filter(([company]) => company === COMPANY_C.id);
        expect(second?.[1]).not.toBe(first?.[1]);
      },
    );

    it("leaves a failed switch of the next session behind when an answer from before the logout comes and another tab's news moves the tab to its company", async () => {
      const { answers, keys, moveTo } = await renderHeld();
      await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
      await popover().getByRole("option", { name: new RegExp(`^${COMPANY_B.name}`) }).last().click();
      await userEvent.keyboard("{Escape}");
      await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
      // B's choice still runs when the person logs out, and signs in again to A.
      await chooseInUserMenu(t("session.logout"));
      await expect.poll(() => here).toBe("/login");
      await tab?.signedIn();
      await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY.name);
      await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
      await popover().getByRole("option", { name: new RegExp(`^${COMPANY_C.name}`) }).click();
      answers.get(COMPANY_C.id)?.fail();
      await expect.element(popover().getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
      await userEvent.keyboard("{Escape}");
      await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
      // The server took B before the logout, and its answer comes now. Then another tab chooses B.
      answers.get(COMPANY_B.id)?.answer();
      await new Promise((resolve) => setTimeout(resolve, 100));
      moveTo(SESSION_IN_B);
      const other = new BroadcastChannel(TAB_CHANNEL);
      other.postMessage({ news: "company" });
      other.close();
      await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_B.name);
      await page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) }).click();
      await expect.element(popover().getByRole("option", { name: new RegExp(`^${COMPANY_C.name}`) })).toBeVisible();
      expect(popover().getByRole("alert").elements()).toEqual([]);
      expect(popover().getByRole("button", { name: t("outside.retry") }).elements()).toEqual([]);
      expect(keys.map(([company]) => company)).toEqual([COMPANY_B.id, COMPANY_C.id]);
    });

    /** Another tab logs out and signs in, as the same person, and the browser's session is as given. */
    function signInElsewhere(moveTo: (session: Session) => void, session: Session) {
      moveTo(session);
      const other = new BroadcastChannel(TAB_CHANNEL);
      other.postMessage({ news: "signed-out" });
      other.postMessage({ news: "signed-in" });
      other.postMessage({ news: "company" });
      other.close();
    }

    it("leaves a failed switch behind at another tab's logout and sign-in, though the earlier choice's answer comes after them and the tab moves straight to its company (#217)", async () => {
      const { answers, keys, moveTo } = await renderHeld();
      await chooseTwice(COMPANY_B);
      answers.get(COMPANY_C.id)?.fail();
      await expect.element(popover().getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
      await userEvent.keyboard("{Escape}");
      await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
      // B's choice still runs, so this tab reads the session only once it has ended.
      signInElsewhere(moveTo, SESSION_IN_B);
      await new Promise((resolve) => setTimeout(resolve, 100));
      answers.get(COMPANY_B.id)?.answer();
      await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_B.name);
      await page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) }).click();
      await expect.element(popover().getByRole("option", { name: new RegExp(`^${COMPANY_C.name}`) })).toBeVisible();
      expect(popover().getByRole("alert").elements()).toEqual([]);
      // A choice of C in the new session is a new request, with a new key.
      await popover().getByRole("option", { name: new RegExp(`^${COMPANY_C.name}`) }).click();
      await expect.poll(() => keys.length).toBe(3);
      expect(keys[2]?.[0]).toBe(COMPANY_C.id);
      expect(keys[2]?.[1]).not.toBe(keys[1]?.[1]);
    });

    it.each(["had failed", "still runs"] as const)("leaves a switch behind that %s at another tab's logout and sign-in, also when the tab stays in its company, and sends its key no more (#217)", async (state) => {
      const { calls, keys, moveTo } = await renderHeld();
      await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
      const row = () => popover().getByRole("option", { name: new RegExp(`^${COMPANY_C.name}`) });
      await row().click();
      await expect.element(row()).toHaveAttribute("aria-busy", "true");
      if (state === "had failed") {
        calls[0]?.fail();
        await expect.element(popover().getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
      }
      signInElsewhere(moveTo, SESSION_IN_COMPANY);
      await expect.element(row()).not.toHaveAttribute("aria-busy");
      await expect.poll(() => popover().getByRole("alert").elements()).toEqual([]);
      // The same row again is a new request, also while the one from before the logout runs.
      await row().click();
      await expect.poll(() => keys.length).toBe(2);
      expect(keys[1]?.[1]).not.toBe(keys[0]?.[1]);
      if (state === "still runs") {
        calls[0]?.fail();
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(popover().getByRole("alert").elements()).toEqual([]);
        await expect.element(row()).toHaveAttribute("aria-busy", "true");
        // Nor does its end free the row, whose new choice runs.
        await row().click();
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(keys).toHaveLength(2);
      }
      calls[1]?.take();
      await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_C.name);
    });

    /**
     * B, Esc and C from the switcher, then B again on the picker's page. The
     * server takes the first B, whose answer is dropped, then the third,
     * which moves the tab to B while C's choice still runs: the frame of B
     * shows C's choice, and takes it over.
     */
    async function carryWhileRunning() {
      const held = await renderHeld();
      const { calls, keys } = held;
      await chooseTwice(COMPANY_B);
      await popover().getByRole("link", { name: t("companies.all") }).click();
      await expect.poll(() => here).toBe("/companies");
      await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) }).click();
      expect(keys.map(([company]) => company)).toEqual([COMPANY_B.id, COMPANY_C.id, COMPANY_B.id]);
      calls[0]?.take();
      await new Promise((resolve) => setTimeout(resolve, 100));
      calls[2]?.take();
      await expect.poll(() => here).toBe("/");
      await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_B.name);
      return held;
    }

    it.each([
      ["the new choice of C fails, then the server takes the carried one", ["fail", "take"]],
      ["the server takes the carried choice of C, then the new one fails", ["take", "fail"]],
    ] as const)(
      "sends C with a key of its own from the frame that a move brought while the carried choice of C still runs, and shows no failure of C in the frame of C: %s",
      async (_case, order) => {
        const { calls, keys } = await carryWhileRunning();
        await page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) }).click();
        await popover().getByRole("option", { name: new RegExp(`^${COMPANY_C.name}`) }).click();
        await expect.poll(() => keys.length).toBe(4);
        // The server would refuse the key of C's first choice, which still runs.
        expect(keys[3]?.[0]).toBe(COMPANY_C.id);
        expect(keys[3]?.[1]).not.toBe(keys[1]?.[1]);
        for (const step of order) {
          if (step === "fail") {
            calls[3]?.fail();
          } else {
            calls[1]?.take();
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        // The server works in C, and so does the tab: its frame of C shows no failure of a choice of C.
        await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_C.name);
        await page.getByRole("button", { name: new RegExp(`^${COMPANY_C.name}`) }).click();
        await expect.element(popover().getByRole("option", { name: new RegExp(`^${COMPANY_B.name}`) }).last()).toBeVisible();
        expect(popover().getByRole("alert").elements()).toEqual([]);
        expect(popover().getByRole("button", { name: t("outside.retry") }).elements()).toEqual([]);
      },
    );

    it("shows the carried choice's failure in the frame that a move brought while it still ran, and Försök igen sends its key", async () => {
      const { calls, keys } = await carryWhileRunning();
      calls[1]?.fail();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) }).click();
      await expect.element(popover().getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
      await popover().getByRole("button", { name: t("outside.retry") }).click();
      await expect.poll(() => keys.length).toBe(4);
      expect(keys[3]).toEqual(keys[1]);
      calls[3]?.take();
      await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_C.name);
    });

    /** When the read of the session after the three choices answers: at once, so before the page has drawn the move that a third choice has just begun, or once the page shows it. */
    type ReadAnswers = "at once" | "once the page has moved";

    /** B, Esc and C from the switcher, then B again on the picker's page, and the steps given, one by one: each choice by its place among the three. Then the switcher of B, whose frame the third choice brings. */
    async function thirdChoiceMoves(steps: readonly (readonly [number, keyof Held])[], answers: ReadAnswers) {
      const held = await renderHeld();
      const read = held.getSession.getMockImplementation();
      if (answers === "once the page has moved") {
        held.getSession.mockImplementation(async () => {
          await expect.poll(() => here).toBe("/");
          return read?.() ?? SESSION_IN_COMPANY;
        });
      }
      await chooseTwice(COMPANY_B);
      await popover().getByRole("link", { name: t("companies.all") }).click();
      await expect.poll(() => here).toBe("/companies");
      await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) }).click();
      expect(held.keys.map(([company]) => company)).toEqual([COMPANY_B.id, COMPANY_C.id, COMPANY_B.id]);
      for (const [place, step] of steps) {
        held.calls[place - 1]?.[step]();
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      await expect.poll(() => here).toBe("/");
      await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_B.name);
      await page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) }).click();
      await expect.element(popover().getByRole("option", { name: new RegExp(`^${COMPANY_C.name}`) })).toBeVisible();
      return held;
    }

    const STEPS = [
      ["the first B, then the third, then C fails", [[1, "take"], [3, "take"], [2, "fail"]]],
      ["the third, then the first B, then C fails", [[3, "take"], [1, "answer"], [2, "fail"]]],
      ["the third, then C fails, then the first B", [[3, "take"], [2, "fail"], [1, "answer"]]],
      ["C fails, then the third, then the first B", [[2, "fail"], [3, "take"], [1, "answer"]]],
      ["C fails, then the first B, then the third", [[2, "fail"], [1, "take"], [3, "take"]]],
      ["the first B, then C fails, then the third", [[1, "take"], [2, "fail"], [3, "take"]]],
    ] as const;

    it.each(
      STEPS.flatMap(([order, steps]) => (["at once", "once the page has moved"] as const).map((answers) => [order, answers, steps] as const)),
    )("shows the later choice's failure in the frame that a third choice brings, of the earlier one's company, in each order of the answers (#217): %s, and the read after them answers %s", async (_order, answers, steps) => {
      const { calls, keys } = await thirdChoiceMoves(steps, answers);
      await expect.element(popover().getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
      await popover().getByRole("button", { name: t("outside.retry") }).click();
      await expect.poll(() => keys.length).toBe(4);
      expect(keys[3]).toEqual(keys[1]);
      calls[3]?.take();
      await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_C.name);
    });

    it("leaves the later choice's failure behind when the server had refused the earlier one, of the company that a third choice brings", async () => {
      await thirdChoiceMoves([[2, "fail"], [1, "refuse"], [3, "take"]], "once the page has moved");
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(popover().getByRole("alert").elements()).toEqual([]);
    });

    it("leaves a failed switch behind when another tab's news brings the company of a choice that had ended before it", async () => {
      const { calls, moveTo } = await renderHeld();
      const switchTo = async (company: Company, from: Company) => {
        const made = calls.length;
        await page.getByRole("button", { name: new RegExp(`^${from.name}`) }).click();
        await popover().getByRole("option", { name: new RegExp(`^${company.name}`) }).last().click();
        await expect.poll(() => calls.length).toBe(made + 1);
      };
      await switchTo(COMPANY_B, COMPANY);
      calls[0]?.take();
      await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_B.name);
      await switchTo(COMPANY, COMPANY_B);
      calls[1]?.take();
      await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY.name);
      await switchTo(COMPANY_C, COMPANY);
      calls[2]?.fail();
      await expect.element(popover().getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
      moveTo(SESSION_IN_B);
      const other = new BroadcastChannel(TAB_CHANNEL);
      other.postMessage({ news: "company" });
      other.close();
      await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY_B.name);
      await page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) }).click();
      await expect.element(popover().getByRole("option", { name: new RegExp(`^${COMPANY_C.name}`) })).toBeVisible();
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(popover().getByRole("alert").elements()).toEqual([]);
    });

    it("leaves a failed switch behind when the next choice brings the company of one that runs from before the tab's own logout", async () => {
      const { calls, keys } = await renderHeld();
      await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
      await popover().getByRole("option", { name: new RegExp(`^${COMPANY_B.name}`) }).last().click();
      await userEvent.keyboard("{Escape}");
      await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
      await chooseInUserMenu(t("session.logout"));
      await expect.poll(() => here).toBe("/login");
      await tab?.signedIn();
      await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY.name);
      // C fails in the new session, and then B, on the picker's page.
      await page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
      await popover().getByRole("option", { name: new RegExp(`^${COMPANY_C.name}`) }).click();
      calls[1]?.fail();
      await expect.element(popover().getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
      await popover().getByRole("link", { name: t("companies.all") }).click();
      await expect.poll(() => here).toBe("/companies");
      await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) }).click();
      await expect.poll(() => keys.length).toBe(3);
      calls[2]?.take();
      await expect.poll(() => here).toBe("/");
      await page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) }).click();
      await expect.element(popover().getByRole("option", { name: new RegExp(`^${COMPANY_C.name}`) })).toBeVisible();
      expect(popover().getByRole("alert").elements()).toEqual([]);
    });
  });

  it("stays in B when a read of the session that began before the switch answers after it", async () => {
    const { getSession } = await renderSwitch("/");
    const late = deferred<typeof SESSION_IN_COMPANY>();
    getSession.mockImplementationOnce(() => late.promise);
    const reads = getSession.mock.calls.length;
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getSession.mock.calls.length).toBe(reads + 1);
    await switchToB();
    // The server read the session before the switch.
    late.resolve(SESSION_IN_COMPANY);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await expect.element(page.getByRole("button", { name: new RegExp(`^${COMPANY_B.name}`) })).toBeVisible();
    expect(document.body.textContent).not.toContain(COMPANY.name);
    const kept = JSON.stringify(seenCaches.at(-1)?.getQueryCache().getAll().map((query) => [query.queryKey, query.state.data]));
    expect(kept).toContain(COMPANY_B.name);
    expect(kept).not.toContain(COMPANY.name);
  });
});
