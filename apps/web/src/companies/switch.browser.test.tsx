// SPDX-License-Identifier: AGPL-3.0-only

// A switch from company A to company B in the frame (issue #13, I20's cache
// half; plan 2.1 and 2.5; D54): one selectCompany with a key, whose answer
// the session takes as it is, with no getSession. The cache of A goes, and
// the new cache holds nothing of A. No page loads: the route stays where it
// exists in B, and a route that names a record of A lands on Startsida,
// with no render of that route in B, also when another tab's news or a read
// on the tab's return moves the tab to B. After the tab's own switch, focus
// goes to the switcher of B, or to "Öppna menyn" when the switch came from
// the sheet, which closes; a move that another tab's news or a read on the
// tab's return brings moves no focus. Another person in the same company
// drops the cache and the frame too, so nothing of the first person stays.
// A read of the session that began before the switch and answers after it
// is dropped. Of two choices that run at once, the second from the
// switcher opened again, the later wins, in either order of their answers:
// the tab reads the session once both have ended, and the other tabs hear
// of one switch. The browser suite checks the page, storage and the Cache API
// through Caddy (e2e/switch.spec.ts).

import type { Company, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { useQuery } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { MemoryRouter, useLocation } from "react-router";
import {
  ANOTHER_IN_COMPANY,
  COMPANY,
  COMPANY_B,
  SESSION_IN_B,
  SESSION_IN_COMPANY,
  choiceOf,
  companiesPage,
  deferred,
  fakeClient,
  madeUpCompanies,
  meIn,
} from "../../test/fake-client.ts";
import { renderSession, seenCaches } from "../../test/session-probe.tsx";
import { AppRoutes } from "../app/router.tsx";
import { useSession } from "../app/session.tsx";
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

function Where() {
  here = useLocation().pathname;
  return null;
}

/** A third made-up company of the person's. */
const [COMPANY_C] = madeUpCompanies(1) as [Company];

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
    listCompanies: () => Promise.resolve(companiesPage(companies)),
    listRecentCompanies: () => Promise.resolve({ companies: [choiceOf(COMPANY_B)] }),
    selectCompany,
  });
  await renderSession(
    client,
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes frame={{ menu: MENU, pages: { start: <CompanyData />, kept: <CompanyData />, record: <RecordPage /> } }} />
      <Where />
    </MemoryRouter>,
  );
  await expect.element(page.getByTestId("company-data")).toHaveTextContent(COMPANY.name);
  // The test's frame gains focus with its first click, and a tab that gains focus reads the session (D41): that read
  // comes first, so the switch's own calls are counted alone.
  await page.getByTestId("company-data").click();
  await expect.poll(() => document.hasFocus()).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 100));
  return { getSession, selectCompany, moveTo };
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
        heard.push(event.data);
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
      // The other tabs hear of the one switch that the tab took.
      expect(heard).toEqual([{ news: "company" }]);
      listener.close();
    },
  );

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
