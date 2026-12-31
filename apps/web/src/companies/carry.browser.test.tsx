// SPDX-License-Identifier: AGPL-3.0-only

// Where the failure of a choice of company shows when two choices ran at
// once and the server took the earlier one (choose.tsx; issues #213 and
// #214). The read after both moves the tab to the earlier one's company,
// and the list that the move brings takes the later one's failure over: the
// frame's switcher or the picker's page, whichever the tab shows then, also
// when it comes in a later render than the move. A list that opens after
// that shows none of it, and neither does any list when the tab moved on a
// page that has none, such as Hantera NortFox ID. A choice from before the
// one that the server took, and a move to another company, bring no failure
// with them. On the picker's page (companies-page.tsx, picker.tsx) the
// failure stands under the row that the person used. When that row has gone,
// as from Senaste, whose first row the move's company takes, it stands under
// the company's row in the other list, and above the lists when the page
// shows no row of the company. It waits for both lists, also when they are
// read again, and then keeps its place, so a screen reader hears it once. When
// its "Försök igen" goes with the focus, the company's row takes the focus, or
// the search field when that row goes too or the failure stood above the
// lists. Nothing brings back the failure of a choice of a company that the
// person has left, or one whose place a later leave from the same row has
// taken; nor a refusal that says that the person is not in the company any
// more, once it has shown and is over: the person has left another company
// since, by a leave that started after it had shown, and the refusal stood above
// the lists, or the lists say so too. That refusal goes back to no row that a
// search which ends shows from before it, also while the browser is offline. The confirmation of a leave from
// before a choice goes as the choice starts, so no search brings a refusal of
// it under that, and stays when a choice that ran already ends. The first tests
// of the carry are in switch.browser.test.tsx. The companies are made up, and so is
// the server, which moves Senaste with each choice that it takes.

import type { Company, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { Fragment, lazy, startTransition, Suspense, useState } from "react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import {
  COMPANY,
  COMPANY_B,
  MY_APPEARANCE,
  NO_LINKS,
  NO_METHODS,
  SESSION_IN_COMPANY,
  choiceOf,
  companiesPage,
  deferred,
  fakeClient,
  madeUpCompanies,
  meIn,
  refusal,
} from "../../test/fake-client.ts";
import { goOffline, goOnline } from "../../test/online.ts";
import { renderApp } from "../../test/render-app.tsx";
import { holdSearchWait } from "../../test/search-wait.ts";
import { renderSession } from "../../test/session-probe.tsx";
import { pageFiles } from "../app/router.tsx";
import { keyOf, useSession } from "../app/session.tsx";
// The file of the pages of /me is there before the first test, so no test's wait holds its load.
import "../me/routes.tsx";
import { ChoicesProvider, useChoose, type Chooser } from "./choose.tsx";

const { t } = translator("sv", sv);

/** Two more made-up companies of the person's. */
const [COMPANY_C, COMPANY_D] = madeUpCompanies(2) as [Company, Company];

const FOUR = [COMPANY, COMPANY_B, COMPANY_C, COMPANY_D];

const FAILED = () => refusal(500, "internal-error", t("problem.internal-error"));
const NOT_AVAILABLE = () => refusal(422, "company-not-available", t("problem.company-not-available", { field: "companyId" }), { pointer: "/companyId" });
const LAST_ADMINISTRATOR = () => refusal(422, "last-system-administrator", t("problem.last-system-administrator"));

/** A choice that the server holds: it takes it, so its session works in that company, or it fails it, or it refuses it, since the person is not in the company any more. */
interface HeldChoice {
  readonly company: string;
  readonly key: string;
  readonly take: () => void;
  readonly fail: () => void;
  readonly refuse: () => void;
}

/** What the test holds or fails of the lists from now on. */
interface Lists {
  recent?: Promise<unknown>;
  all?: Promise<unknown>;
}

/** A made-up server, whose session starts in COMPANY: `recent` are the companies that the person chose last, the latest first. */
function madeUpServer(companies: readonly Company[], recent: readonly Company[] = []) {
  let session: Session = SESSION_IN_COMPANY;
  let chosen = recent;
  let member = companies;
  let mayLeave = true;
  let leaving: Promise<unknown> | undefined;
  const lists: Lists = {};
  const choices: HeldChoice[] = [];
  const client = fakeClient({
    getSession: () => Promise.resolve(session),
    getMe: () => Promise.resolve(meIn(session, [])),
    getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
    getLoginMethods: () => Promise.resolve(NO_METHODS),
    getOperatorLinks: () => Promise.resolve(NO_LINKS),
    listRecentCompanies: async () => {
      await lists.recent;
      return { companies: chosen.filter((one) => member.includes(one)).slice(0, 3).map((one) => choiceOf(one)) };
    },
    listCompanies: async (input) => {
      await lists.all;
      const { query = "", limit = 40, cursor = "0" } = input ?? {};
      const found = member.filter((one) => one.name.includes(query));
      const end = Number(cursor) + limit;
      return companiesPage(found.slice(Number(cursor), end), found.length, end < found.length ? String(end) : undefined);
    },
    selectCompany: ({ companyId }, { idempotencyKey }) => {
      const answer = deferred<Session>();
      const company = companies.find((one) => one.id === companyId) ?? COMPANY;
      choices.push({
        company: company.name,
        key: idempotencyKey,
        take: () => {
          session = { ...session, company };
          chosen = [company, ...chosen.filter((one) => one !== company)];
          answer.resolve(session);
        },
        fail: () => {
          answer.reject(FAILED());
        },
        refuse: () => {
          answer.reject(NOT_AVAILABLE());
        },
      });
      return answer.promise;
    },
    leaveCompany: async ({ companyId }) => {
      await leaving;
      if (!mayLeave) {
        throw LAST_ADMINISTRATOR();
      }
      member = member.filter((one) => one.id !== companyId);
    },
  });
  return {
    client,
    lists,
    choices,
    /** Changes the server's session, as another tab does. */
    change: (more: Partial<Session>) => {
      session = { ...session, ...more };
    },
    /** The person is not in the company any more, which a page that has read its lists does not know. */
    lose: (company: Company) => {
      member = member.filter((one) => one !== company);
    },
    /** The person chooses the companies on another device, one by one, which moves Senaste and no session of this one. */
    chooseElsewhere: (...companies: readonly Company[]) => {
      chosen = [...companies.toReversed(), ...chosen.filter((one) => !companies.includes(one))];
    },
    /** Refuses each leave from now on, as that of a company's last system administrator, or takes them again. */
    refuseLeaves: (refuse = true) => {
      mayLeave = !refuse;
    },
    /** Holds each leave that starts from now on until the promise ends, or none. */
    holdLeaves: (until?: Promise<unknown>) => {
      leaving = until;
    },
  };
}

type Server = ReturnType<typeof madeUpServer>;

const starting = (name: string) => new RegExp(`^${name}`, "u");
const switcherOf = (company: Company) => page.getByRole("button", { name: starting(company.name) });
const popover = () => page.getByRole("dialog", { name: t("companies.switch") });
const recent = () => page.getByRole("region", { name: t("companies.recent") });
const all = () => page.getByRole("region", { name: t("companies.all") });
const search = () => page.getByRole("searchbox", { name: t("companies.search") });
/** A company's row in a list of the picker's page, with what stands under it. */
const rowIn = (list: ReturnType<typeof all>, company: Company) => list.getByRole("listitem").filter({ hasText: company.name });
/** The button of a company's row. */
const buttonIn = (list: ReturnType<typeof all>, company: Company) => list.getByRole("button", { name: starting(company.name) });
/** Leaves a company from its row in a list of the picker's page. */
async function leaveFrom(list: ReturnType<typeof all>, company: Company) {
  await list.getByRole("button", { name: t("companies.row-menu", { company: company.name }) }).click();
  await page.getByRole("menuitem", { name: t("companies.leave") }).click();
}
/** Scrolls to the last of the rows that have come in Alla företag, of a list with more pages, so the next page comes. */
async function toLastRow() {
  await expect.poll(() => all().getByRole("listitem").elements().length).toBe(40);
  all().getByRole("listitem").elements().at(-1)?.scrollIntoView();
}
const alerts = () => page.getByRole("alert").elements();
const settle = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));

/** The app in COMPANY's frame, or on the picker's page. The test's frame has the focus, whose read of the session has ended. */
async function open(server: Server, path = "/") {
  await page.viewport(1280, 800);
  const app = await renderApp(server.client, path);
  if (path === "/") {
    await expect.element(switcherOf(COMPANY)).toBeVisible();
    await page.getByRole("main").click();
  } else {
    await expect.element(search()).toHaveFocus();
  }
  await expect.poll(() => document.hasFocus()).toBe(true);
  await settle();
  return app;
}

/** Opens the switcher of the company that the frame shows. */
async function openSwitcher(company: Company) {
  await switcherOf(company).click();
  await expect.element(popover().getByRole("combobox")).toHaveFocus();
}

/** Chooses a company in the switcher of COMPANY's frame, whose popover stays open. */
async function switchTo(company: Company) {
  await openSwitcher(COMPANY);
  await popover().getByRole("option", { name: starting(company.name) }).last().click();
}

/** From the frame's popover to the picker's page. */
async function toPicker() {
  await popover().getByRole("link", { name: t("companies.all") }).click();
  await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toBeVisible();
}

/** From the picker's page to Hantera NortFox ID. */
async function toMe() {
  await page.getByRole("link", { name: t("user-menu.nortfox-id"), exact: true }).click();
  await expect.element(page.getByRole("heading", { level: 1, name: "Hantera ditt NortFox ID", exact: true })).toBeVisible();
}

/** From Hantera NortFox ID to the frame of a company. */
async function backTo(company: Company) {
  await page.getByRole("link", { name: `Tillbaka till ${company.name}`, exact: true }).click();
  await expect.element(switcherOf(company)).toBeVisible();
}

/** B, whose answer the server holds, and then C, which fails, both in the switcher, whose popover stays open. */
async function chooseBThenC(server: Server) {
  await switchTo(COMPANY_B);
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
  await switchTo(COMPANY_C);
  server.choices[1]?.fail();
  await expect.element(popover().getByRole("alert")).toBeVisible();
}

/** Each alert that comes on the page from now on: what a screen reader says. */
function said(): Element[] {
  const heard: Element[] = [];
  const watch = new MutationObserver((changes) => {
    for (const node of changes.flatMap((change) => [...change.addedNodes])) {
      if (node instanceof Element) {
        heard.push(...(node.matches("[role=alert]") ? [node] : []), ...node.querySelectorAll("[role=alert]"));
      }
    }
  });
  watch.observe(document.body, { childList: true, subtree: true });
  onTestFinished(() => {
    watch.disconnect();
  });
  return heard;
}

const { companies: companiesFile } = pageFiles;

afterEach(async () => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
  pageFiles.companies = companiesFile;
  await page.viewport(1280, 800);
});

describe("the list that takes a carried choice over (#213)", () => {
  // The first test that shows the picker's page: the tab keeps the page's file once it has come, and asks for it no more.
  it("is none when the picker's page, whose file comes after the move, is what the move brings: the switcher's choice shows in no frame that opens later", async () => {
    const file = deferred<Awaited<ReturnType<typeof companiesFile>>>();
    const asked = vi.fn(() => file.promise);
    pageFiles.companies = asked;
    const server = madeUpServer(FOUR);
    const app = await open(server);
    await chooseBThenC(server);
    await popover().getByRole("link", { name: t("companies.all") }).click();
    await expect.poll(() => app.location()).toBe("/companies");
    server.choices[0]?.take();
    await settle();
    // The move has come, and the page has not: a test before this one that shows the page would leave nothing to hold.
    expect(asked).toHaveBeenCalledTimes(1);
    expect(page.getByRole("heading", { level: 1, name: t("companies.title") }).elements()).toEqual([]);
    file.resolve(await companiesFile());
    await expect.element(buttonIn(all(), COMPANY_C)).toBeVisible();
    expect(alerts()).toEqual([]);
    await toMe();
    await backTo(COMPANY_B);
    await openSwitcher(COMPANY_B);
    await expect.element(popover().getByRole("option", { name: starting(COMPANY_C.name) })).toBeVisible();
    expect(alerts()).toEqual([]);
  });

  it("is not a picker's page that opens after the move, which came in the frame", async () => {
    const server = madeUpServer(FOUR);
    await open(server);
    await switchTo(COMPANY_B);
    await toPicker();
    await buttonIn(all(), COMPANY_C).click();
    server.choices[1]?.fail();
    await expect.element(rowIn(all(), COMPANY_C).getByRole("alert")).toBeVisible();
    // Back in the frame of A while B still runs.
    await toMe();
    await backTo(COMPANY);
    server.choices[0]?.take();
    await openSwitcher(COMPANY_B);
    await toPicker();
    await buttonIn(all(), COMPANY_C).click();
    // No failure of the choice before, and a key of its own.
    await expect.poll(() => server.choices.length).toBe(3);
    expect(alerts()).toEqual([]);
    expect(server.choices[2]?.company).toBe(COMPANY_C.name);
    expect(server.choices[2]?.key).not.toBe(server.choices[1]?.key);
  });

  it("is not a frame that opens after the move, which came on the picker's page", async () => {
    const server = madeUpServer(FOUR);
    await open(server);
    await chooseBThenC(server);
    await toPicker();
    server.choices[0]?.take();
    await expect.element(buttonIn(recent(), COMPANY_B)).toBeVisible();
    await toMe();
    await backTo(COMPANY_B);
    await openSwitcher(COMPANY_B);
    await expect.element(popover().getByRole("option", { name: starting(COMPANY_C.name) })).toBeVisible();
    expect(alerts()).toEqual([]);
  });

  it.each(["the switcher", "the picker's page"] as const)("is none when the tab moved on Hantera NortFox ID, which has no list: a choice in %s", async (place) => {
    const server = madeUpServer(FOUR);
    await open(server);
    if (place === "the switcher") {
      await chooseBThenC(server);
      await toPicker();
    } else {
      await switchTo(COMPANY_B);
      await toPicker();
      await buttonIn(all(), COMPANY_C).click();
      server.choices[1]?.fail();
      await expect.element(rowIn(all(), COMPANY_C).getByRole("alert")).toBeVisible();
    }
    await toMe();
    server.choices[0]?.take();
    await backTo(COMPANY_B);
    await openSwitcher(COMPANY_B);
    await expect.element(popover().getByRole("option", { name: starting(COMPANY_C.name) })).toBeVisible();
    expect(alerts()).toEqual([]);
    await toPicker();
    await expect.element(buttonIn(all(), COMPANY_C)).toBeVisible();
    expect(alerts()).toEqual([]);
  });

  it("is the one that the move brings, also when it comes in a later render, since its file loads", async () => {
    const server = madeUpServer(FOUR);
    const file = deferred<undefined>();
    let list: Chooser | undefined;
    function List() {
      const { chose } = useSession();
      list = useChoose("picker", chose);
      return <output data-testid="failed">{list.choice?.failure !== undefined && list.choice.companyId}</output>;
    }
    // A made-up page with a list of the picker's kind, whose file for B comes late.
    const InA = lazy(() => Promise.resolve({ default: List }));
    const InB = lazy(async () => {
      await file.promise;
      return { default: List };
    });
    function Page() {
      const { state } = useSession();
      if (state.status !== "signed-in") {
        return null;
      }
      const File = state.session.company?.id === COMPANY_B.id ? InB : InA;
      return (
        <Suspense key={keyOf(state.session)} fallback={<output data-testid="loads" />}>
          <File />
        </Suspense>
      );
    }
    await renderSession(server.client, <Page />);
    const failed = page.getByTestId("failed");
    await expect.element(failed).toBeEmptyDOMElement();
    // Two at once, as from two openings of a list.
    list?.choose(COMPANY_B.id, { chosen: () => undefined });
    list?.choose(COMPANY_C.id, { chosen: () => undefined });
    server.choices[1]?.fail();
    await expect.element(failed).toHaveTextContent(COMPANY_C.id);
    server.choices[0]?.take();
    await expect.element(page.getByTestId("loads")).toBeInTheDocument();
    await settle();
    file.resolve(undefined);
    await expect.element(failed).toHaveTextContent(COMPANY_C.id);
    // Its key too, so the same choice again is the same request.
    list?.choose(COMPANY_C.id);
    expect(server.choices[2]?.key).toBe(server.choices[1]?.key);
  });

  it.each([
    ["the earlier choice's answer", "answer"],
    ["the later choice's own failure", "failure"],
  ] as const)("takes the choice over, alone, also when %s comes while the page draws the move, which a third choice has begun in a transition", async (_what, end) => {
    const server = madeUpServer(FOUR);
    const choosers: Partial<Record<"earlier" | "later" | "third" | "next", Chooser>> = {};
    let whileItDraws: (() => void) | undefined;
    /** Takes long to draw in B, so React lets other work run before it draws the rest. */
    function Part() {
      const { state } = useSession();
      if (state.status === "signed-in" && state.session.company?.id === COMPANY_B.id) {
        whileItDraws?.();
        whileItDraws = undefined;
        const until = performance.now() + 20;
        while (performance.now() < until);
      }
      return null;
    }
    function List({ as }: { readonly as: keyof typeof choosers }) {
      const { chose } = useSession();
      const list = useChoose(as === "later" || as === "next" ? "picker" : "switcher", (session) => {
        startTransition(() => {
          chose(session);
        });
      });
      choosers[as] = list;
      return <output data-testid={as}>{list.choice?.failure !== undefined && list.choice.companyId}</output>;
    }
    const lists: { openNext?: () => void } = {};
    /** Three lists in A, and in B the one whose choice failed, with another one of its kind that opens later. */
    function Page() {
      const { state } = useSession();
      const [next, setNext] = useState(false);
      lists.openNext = () => {
        setNext(true);
      };
      if (state.status !== "signed-in") {
        return null;
      }
      return (
        <Fragment key={keyOf(state.session)}>
          <List as="later" />
          {state.session.company?.id === COMPANY.id && (
            <>
              <List as="earlier" />
              <List as="third" />
            </>
          )}
          {next && <List as="next" />}
        </Fragment>
      );
    }
    await renderSession(
      server.client,
      <>
        <Part />
        <ChoicesProvider>
          <Page />
        </ChoicesProvider>
      </>,
    );
    await expect.element(page.getByTestId("third")).toBeEmptyDOMElement();
    choosers.earlier?.choose(COMPANY_B.id);
    choosers.later?.choose(COMPANY_C.id);
    choosers.third?.choose(COMPANY_B.id);
    expect(server.choices.map(({ company }) => company)).toEqual([COMPANY_B.name, COMPANY_C.name, COMPANY_B.name]);
    const ends = { answer: server.choices[0]?.take, failure: server.choices[1]?.fail };
    if (end === "answer") {
      ends.failure?.();
      await expect.element(page.getByTestId("later")).toHaveTextContent(COMPANY_C.id);
    }
    whileItDraws = () => {
      ends[end]?.();
    };
    server.choices[2]?.take();
    await expect.poll(() => page.getByTestId("third").elements()).toEqual([]);
    await settle();
    if (end === "failure") {
      ends.answer?.();
    }
    await expect.element(page.getByTestId("later")).toHaveTextContent(COMPANY_C.id);
    await settle();
    await expect.element(page.getByTestId("later")).toHaveTextContent(COMPANY_C.id);
    lists.openNext?.();
    await expect.element(page.getByTestId("next")).toBeInTheDocument();
    await settle();
    await expect.element(page.getByTestId("next")).toBeEmptyDOMElement();
    await expect.element(page.getByTestId("later")).toHaveTextContent(COMPANY_C.id);
    // Its key too, so the same choice again is the same request.
    choosers.later?.choose(COMPANY_C.id);
    expect(server.choices[3]?.key).toBe(server.choices[1]?.key);
  });

  it("is none once the tab has moved to another company than the one that the server took: a later move to that one leaves the failure behind", async () => {
    const server = madeUpServer(FOUR);
    const app = await open(server);
    await chooseBThenC(server);
    // The server took B, and another tab moved the session to D before this tab read it.
    server.choices[0]?.take();
    server.change({ company: COMPANY_D });
    await openSwitcher(COMPANY_D);
    expect(alerts()).toEqual([]);
    await toPicker();
    await buttonIn(all(), COMPANY_B).click();
    server.choices[2]?.take();
    await expect.poll(() => app.location()).toBe("/");
    await openSwitcher(COMPANY_B);
    await expect.element(popover().getByRole("option", { name: starting(COMPANY_C.name) })).toBeVisible();
    expect(alerts()).toEqual([]);
  });

  it("takes no failure of a choice in the picker's page from before the one that the server took", async () => {
    const server = madeUpServer(FOUR);
    await open(server, "/companies");
    await buttonIn(all(), COMPANY_D).click();
    server.choices[0]?.fail();
    await expect.element(rowIn(all(), COMPANY_D).getByRole("alert")).toBeVisible();
    await toMe();
    await backTo(COMPANY);
    await switchTo(COMPANY_B);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    await switchTo(COMPANY_C);
    server.choices[2]?.fail();
    server.choices[1]?.take();
    await openSwitcher(COMPANY_B);
    await expect.element(popover().getByRole("alert")).toBeVisible();
    await toPicker();
    await expect.element(buttonIn(all(), COMPANY_D)).toBeVisible();
    expect(alerts()).toEqual([]);
  });

  it("takes no failure of a choice in the switcher from before the one that the server took", async () => {
    const server = madeUpServer(FOUR);
    await open(server);
    await switchTo(COMPANY_D);
    server.choices[0]?.fail();
    await expect.element(popover().getByRole("alert")).toBeVisible();
    // B and then C, each on a picker's page of its own, and back in the frame while B still runs.
    await toPicker();
    await buttonIn(all(), COMPANY_B).click();
    await toMe();
    await backTo(COMPANY);
    await openSwitcher(COMPANY);
    await toPicker();
    await buttonIn(all(), COMPANY_C).click();
    server.choices[2]?.fail();
    await expect.element(rowIn(all(), COMPANY_C).getByRole("alert")).toBeVisible();
    await toMe();
    await backTo(COMPANY);
    server.choices[1]?.take();
    await openSwitcher(COMPANY_B);
    await expect.element(popover().getByRole("option", { name: starting(COMPANY_D.name) })).toBeVisible();
    expect(server.choices.map(({ company }) => company)).toEqual([COMPANY_D, COMPANY_B, COMPANY_C].map(({ name }) => name));
    expect(alerts()).toEqual([]);
  });
});

/** Whether the element stands above the lists: after the search field, before the first list, and in no row. */
function standsAboveTheLists(element: Element | undefined): boolean {
  const follows = (one: Element, other: Element) => (one.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  const first = page.getByRole("region").elements()[0];
  return element !== undefined && first !== undefined && follows(search().element(), element) && follows(element, first) && element.closest("li, section") === null;
}

describe("the place of a choice's failure on the picker's page when its row has gone (#214)", () => {
  /** B in the switcher, whose answer the server holds, and then C on the picker's page, from a row of Senaste, or of the list given, which fails. */
  async function chooseCInSenaste(server: Server, list = recent) {
    const app = await open(server);
    await switchTo(COMPANY_B);
    await toPicker();
    await buttonIn(list(), COMPANY_C).click();
    server.choices[1]?.fail();
    await expect.element(rowIn(list(), COMPANY_C).getByRole("alert")).toBeVisible();
    return app;
  }

  /** The picker's page, where a choice of C in Senaste has failed, and a search that finds no row of C, so the failure stands above the lists. Gives the wait of the next search. */
  async function failAboveTheLists(server: Server) {
    await open(server, "/companies");
    await buttonIn(recent(), COMPANY_C).click();
    server.choices[0]?.fail();
    await expect.element(rowIn(recent(), COMPANY_C).getByRole("alert")).toBeVisible();
    const wait = holdSearchWait();
    await search().fill("My");
    wait.end();
    await expect.poll(() => standsAboveTheLists(alerts()[0])).toBe(true);
    return wait;
  }

  const retryButton = () => page.getByRole("alert").getByRole("button", { name: t("outside.retry") });
  /** Of the alerts that came, those of a failed choice. */
  const ofAChoice = (heard: readonly Element[]) => heard.filter((alert) => alert.textContent.includes(t("companies.choose-failed")));

  it("is under the company's row in Alla företag when the move pushed its row out of Senaste, and Försök igen sends its key and keeps the look and the focus", async () => {
    const server = madeUpServer(FOUR, [COMPANY, COMPANY_D, COMPANY_C]);
    const app = await chooseCInSenaste(server);
    server.choices[0]?.take();
    // Senaste holds B, A and D now, on the picker's page of B.
    await expect.element(buttonIn(recent(), COMPANY_B)).toBeVisible();
    await expect.poll(() => buttonIn(recent(), COMPANY_C).elements().length).toBe(0);
    const look = rowIn(all(), COMPANY_C).getByRole("alert");
    await expect.element(look.getByText(t("companies.choose-failed"))).toBeVisible();
    expect(alerts()).toHaveLength(1);
    const retry = look.getByRole("button", { name: t("outside.retry") });
    (retry.element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => server.choices.length).toBe(3);
    expect(server.choices[2]?.key).toBe(server.choices[1]?.key);
    await expect.element(retry).toHaveAttribute("aria-busy", "true");
    await expect.element(retry).toHaveFocus();
    // The row that stands in is the one that runs.
    await expect.element(buttonIn(all(), COMPANY_C)).toHaveAttribute("aria-busy", "true");
    server.choices[2]?.fail();
    await expect.element(retry).not.toHaveAttribute("aria-busy");
    await expect.element(retry).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => server.choices.length).toBe(4);
    server.choices[3]?.take();
    await expect.poll(() => app.location()).toBe("/");
    await expect.element(switcherOf(COMPANY_C)).toBeVisible();
  });

  it("is under the company's row in Senaste when the person used its row in Alla företag, which the first rows of the new company's page do not hold", async () => {
    const server = madeUpServer([COMPANY, COMPANY_B, ...madeUpCompanies(45, 3), COMPANY_C], [COMPANY, COMPANY_C]);
    await open(server);
    await switchTo(COMPANY_B);
    await toPicker();
    await toLastRow();
    await buttonIn(all(), COMPANY_C).click();
    server.choices[1]?.fail();
    await expect.element(rowIn(all(), COMPANY_C).getByRole("alert")).toBeVisible();
    const heard = said();
    server.choices[0]?.take();
    await expect.element(rowIn(recent(), COMPANY_C).getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
    await settle();
    expect(buttonIn(all(), COMPANY_C).elements()).toEqual([]);
    expect(heard).toEqual(alerts());
    expect(alerts()).toHaveLength(1);
  });

  it.each([
    ["Alla företag", "Senaste first, then Alla företag", [COMPANY, COMPANY_D, COMPANY_C], ["recent", "all"]],
    ["Alla företag", "Alla företag first, then Senaste", [COMPANY, COMPANY_D, COMPANY_C], ["all", "recent"]],
    ["Senaste", "Senaste first, then Alla företag", [COMPANY, COMPANY_C, COMPANY_D], ["recent", "all"]],
    ["Senaste", "Alla företag first, then Senaste", [COMPANY, COMPANY_C, COMPANY_D], ["all", "recent"]],
  ] as const)("comes once, under the company's row in %s, when the new company's lists answer one by one: %s", async (where, _order, chosen, order) => {
    const server = madeUpServer(FOUR, chosen);
    await chooseCInSenaste(server);
    const holds = { recent: deferred<undefined>(), all: deferred<undefined>() };
    server.lists.recent = holds.recent.promise;
    server.lists.all = holds.all.promise;
    const heard = said();
    server.choices[0]?.take();
    await expect.poll(alerts).toEqual([]);
    for (const list of order) {
      await settle();
      holds[list].resolve(undefined);
    }
    const list = where === "Senaste" ? recent : all;
    await expect.element(rowIn(list(), COMPANY_C).getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
    await settle();
    expect(alerts()).toHaveLength(1);
    // The one that came is the one that stands.
    expect(heard).toHaveLength(1);
    expect(alerts()[0]).toBe(heard[0]);
  });

  it("is above the lists when the page shows no row of the company, once, also when the next page brings its row", async () => {
    const more = madeUpCompanies(45, 3);
    // C is in neither Senaste nor the first 40 rows of Alla företag.
    const server = madeUpServer([COMPANY, COMPANY_B, COMPANY_D, ...more, COMPANY_C], [COMPANY, COMPANY_D, COMPANY_C]);
    const app = await chooseCInSenaste(server);
    const heard = said();
    server.choices[0]?.take();
    await expect.element(buttonIn(recent(), COMPANY_B)).toBeVisible();
    await expect.element(page.getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
    expect(rowIn(all(), COMPANY_C).elements()).toEqual([]);
    expect(standsAboveTheLists(alerts()[0])).toBe(true);
    const retry = page.getByRole("alert").getByRole("button", { name: t("outside.retry") });
    await retry.click();
    await expect.poll(() => server.choices.length).toBe(3);
    expect(server.choices[2]?.key).toBe(server.choices[1]?.key);
    await expect.element(retry).toHaveAttribute("aria-busy", "true");
    server.choices[2]?.fail();
    await expect.element(retry).not.toHaveAttribute("aria-busy");
    // The next page of Alla företag holds C's row. The failure stays where it was said.
    await toLastRow();
    await expect.element(buttonIn(all(), COMPANY_C)).toBeInTheDocument();
    await settle();
    const stays = () => {
      expect(standsAboveTheLists(alerts()[0])).toBe(true);
      expect(heard).toHaveLength(1);
      expect(alerts()[0]).toBe(heard[0]);
    };
    stays();
    // Nor does a try again move it, now that C has a row, or a click on another row meanwhile, which starts nothing.
    (retry.element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => server.choices.length).toBe(4);
    await expect.element(retry).toHaveAttribute("aria-busy", "true");
    stays();
    await buttonIn(all(), COMPANY_D).click();
    await settle();
    expect(server.choices).toHaveLength(4);
    stays();
    (retry.element() as HTMLElement).focus();
    server.choices[3]?.fail();
    await expect.element(retry).not.toHaveAttribute("aria-busy");
    await expect.element(retry).toHaveFocus();
    stays();
    // A choice from C's own row is a new one of the person's, and shows there.
    await buttonIn(all(), COMPANY_C).click();
    await expect.poll(() => server.choices.length).toBe(5);
    await expect.element(buttonIn(all(), COMPANY_C)).toHaveAttribute("aria-busy", "true");
    server.choices[4]?.fail();
    await expect.element(rowIn(all(), COMPANY_C).getByRole("alert")).toBeVisible();
    expect(alerts()).toHaveLength(1);
    await rowIn(all(), COMPANY_C).getByRole("button", { name: t("outside.retry") }).click();
    await expect.poll(() => server.choices.length).toBe(6);
    server.choices[5]?.take();
    await expect.poll(() => app.location()).toBe("/");
  });

  it("is under the row that the person uses next, also when it is the one that they used before the move and the next page brings it back", async () => {
    // The person used the row in Alla företag, on its second page, which the page of the new company does not show at first.
    const server = madeUpServer([COMPANY, COMPANY_B, ...madeUpCompanies(45, 3), COMPANY_C], [COMPANY]);
    await open(server);
    await switchTo(COMPANY_B);
    await toPicker();
    await toLastRow();
    await buttonIn(all(), COMPANY_C).click();
    server.choices[1]?.fail();
    await expect.element(rowIn(all(), COMPANY_C).getByRole("alert")).toBeVisible();
    server.choices[0]?.take();
    await expect.element(buttonIn(recent(), COMPANY_B)).toBeVisible();
    await expect.poll(() => standsAboveTheLists(alerts()[0])).toBe(true);
    await toLastRow();
    await buttonIn(all(), COMPANY_C).click();
    await expect.poll(() => server.choices.length).toBe(3);
    await expect.element(buttonIn(all(), COMPANY_C)).toHaveAttribute("aria-busy", "true");
    server.choices[2]?.fail();
    await expect.element(rowIn(all(), COMPANY_C).getByRole("alert")).toBeVisible();
    expect(alerts()).toHaveLength(1);
  });

  it.each([
    ["from which its row has gone", [COMPANY, COMPANY_D, COMPANY_C]],
    ["where its row stays", [COMPANY, COMPANY_C, COMPANY_D]],
  ] as const)("is above the lists while Alla företag of the new company has failed, and stays there once it has come, for a choice in Senaste, %s", async (_what, chosen) => {
    const server = madeUpServer(FOUR, chosen);
    await chooseCInSenaste(server);
    server.lists.all = Promise.reject(FAILED());
    server.lists.all.catch(() => undefined);
    const heard = said();
    server.choices[0]?.take();
    const lists = page.getByRole("alert").filter({ hasText: t("companies.list-failed") });
    await expect.element(lists).toBeVisible();
    const choice = page.getByRole("alert").filter({ hasText: t("companies.choose-failed") });
    await expect.element(choice).toBeVisible();
    expect(choice.element().compareDocumentPosition(lists.element()) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    delete server.lists.all;
    await lists.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(buttonIn(all(), COMPANY_C)).toBeVisible();
    await settle();
    expect(standsAboveTheLists(alerts()[0])).toBe(true);
    const ofTheChoice = heard.filter((alert) => alert.textContent.includes(t("companies.choose-failed")));
    expect(ofTheChoice).toHaveLength(1);
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]).toBe(ofTheChoice[0]);
  });

  it("follows a search: under the company's row in Alla företag when it matches, above the lists when it does not, and under the row that was used once the search ends", async () => {
    const server = madeUpServer(FOUR, [COMPANY, COMPANY_D, COMPANY_C]);
    await open(server, "/companies");
    await buttonIn(recent(), COMPANY_C).click();
    server.choices[0]?.fail();
    const look = rowIn(recent(), COMPANY_C).getByRole("alert");
    await expect.element(look).toBeVisible();
    // Senaste hides while a search runs.
    await search().fill("Nummer");
    await expect.element(rowIn(all(), COMPANY_C).getByRole("alert")).toBeVisible();
    expect(recent().elements()).toEqual([]);
    expect(alerts()).toHaveLength(1);
    await search().fill("Lambda");
    await expect.poll(() => buttonIn(all(), COMPANY_C).elements().length).toBe(0);
    await expect.poll(() => standsAboveTheLists(alerts()[0])).toBe(true);
    // The next search with no row of the company moves it nowhere.
    const [above] = alerts();
    const heard = said();
    await search().fill("My");
    await expect.element(buttonIn(all(), COMPANY_B)).toBeVisible();
    await settle();
    expect(alerts()[0]).toBe(above);
    expect(heard).toEqual([]);
    await search().fill("");
    await expect.element(look).toBeVisible();
    expect(alerts()).toHaveLength(1);
  });

  it("goes with the company that the person leaves, whose rows are gone", async () => {
    const server = madeUpServer(FOUR, [COMPANY_D, COMPANY_C]);
    await open(server, "/companies");
    await buttonIn(recent(), COMPANY_C).click();
    server.choices[0]?.fail();
    await expect.element(rowIn(recent(), COMPANY_C).getByRole("alert")).toBeVisible();
    await leaveFrom(all(), COMPANY_C);
    await expect.element(page.getByText(t("companies.left", { company: COMPANY_C.name }))).toBeVisible();
    await settle();
    expect(alerts()).toEqual([]);
  });

  it.each(["the picker's page", "the switcher"] as const)("comes with no move once the person has left the company: a choice in %s", async (place) => {
    const server = madeUpServer(FOUR, [COMPANY, COMPANY_C, COMPANY_D]);
    if (place === "the switcher") {
      await open(server);
      await chooseBThenC(server);
      await toPicker();
    } else {
      await chooseCInSenaste(server);
    }
    await leaveFrom(recent(), COMPANY_C);
    await expect.element(page.getByText(t("companies.left", { company: COMPANY_C.name }))).toBeVisible();
    if (place === "the switcher") {
      await toMe();
      await backTo(COMPANY);
    }
    server.choices[0]?.take();
    if (place === "the switcher") {
      await openSwitcher(COMPANY_B);
      await expect.element(popover().getByRole("option", { name: starting(COMPANY_D.name) }).first()).toBeVisible();
    } else {
      await expect.element(buttonIn(recent(), COMPANY_B)).toBeVisible();
      await expect.element(buttonIn(all(), COMPANY_D)).toBeVisible();
    }
    await settle();
    expect(alerts()).toEqual([]);
  });

  it.each([
    ["the end of a search", "", recent],
    ["the next search", "Nummer", all],
  ] as const)("gives the focus of its Försök igen above the lists to the search field when %s brings the company's row", async (_what, text, list) => {
    const wait = await failAboveTheLists(madeUpServer(FOUR, [COMPANY, COMPANY_D, COMPANY_C]));
    await search().fill(text);
    await userEvent.keyboard("{Tab}");
    await expect.element(retryButton()).toHaveFocus();
    wait.end();
    await expect.element(rowIn(list(), COMPANY_C).getByRole("alert")).toBeVisible();
    await expect.element(search()).toHaveFocus();
    expect(alerts()).toHaveLength(1);
  });

  it("gives the focus of its Försök igen above the lists to the search field when the next try is refused, whose look has no button", async () => {
    const server = madeUpServer(FOUR, [COMPANY, COMPANY_D, COMPANY_C]);
    await failAboveTheLists(server);
    (retryButton().element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => server.choices.length).toBe(2);
    server.choices[1]?.refuse();
    await expect.element(page.getByRole("alert")).toHaveTextContent(t("companies.not-available"));
    expect(standsAboveTheLists(alerts()[0])).toBe(true);
    await expect.element(search()).toHaveFocus();
  });

  it.each([
    ["in Senaste, which had failed", recent, "failed"],
    ["in Alla företag, which had failed", all, "failed"],
    ["in Senaste, which still ran", recent, "ran"],
  ] as const)("comes back with no search, no other leave and no move once a leave from the same row has taken its place: a choice %s", async (_what, list, state) => {
    const server = madeUpServer(FOUR, [COMPANY, COMPANY_C, COMPANY_D]);
    if (state === "failed") {
      await chooseCInSenaste(server, list);
    } else {
      await open(server);
      await switchTo(COMPANY_B);
      await toPicker();
      await buttonIn(list(), COMPANY_C).click();
    }
    const heard = said();
    server.refuseLeaves();
    await leaveFrom(list(), COMPANY_C);
    const refused = t("problem.last-system-administrator");
    await expect.element(rowIn(list(), COMPANY_C).getByRole("alert")).toHaveTextContent(refused);
    if (state === "ran") {
      // The row still says that its choice runs.
      await expect.element(buttonIn(list(), COMPANY_C)).toHaveAttribute("aria-busy", "true");
      server.choices[1]?.fail();
      await expect.element(buttonIn(list(), COMPANY_C)).not.toHaveAttribute("aria-busy");
    }
    await search().fill("Nummer");
    await expect.poll(() => recent().elements().length).toBe(0);
    await expect.element(buttonIn(all(), COMPANY_C)).toBeVisible();
    await settle();
    // The leave's refusal stands under its own row alone.
    expect(alerts().map((alert) => alert.textContent)).toEqual(list === all ? [refused] : []);
    await search().fill("My");
    await expect.poll(() => buttonIn(all(), COMPANY_C).elements().length).toBe(0);
    await expect.element(buttonIn(all(), COMPANY_B)).toBeVisible();
    await settle();
    expect(alerts()).toEqual([]);
    await search().fill("");
    await expect.element(rowIn(list(), COMPANY_C).getByRole("alert")).toHaveTextContent(refused);
    // The page shows the last leave's refusal alone.
    await leaveFrom(all(), COMPANY_D);
    await expect.element(rowIn(all(), COMPANY_D).getByRole("alert")).toHaveTextContent(refused);
    await settle();
    expect(alerts()).toHaveLength(1);
    server.choices[0]?.take();
    await expect.element(buttonIn(recent(), COMPANY_B)).toBeVisible();
    await expect.element(buttonIn(all(), COMPANY_C)).toBeVisible();
    await settle();
    expect(alerts()).toEqual([]);
    expect(ofAChoice(heard)).toEqual([]);
  });

  it("shows again when the person picks a row whose failure a leave had replaced, and only once that choice has failed", async () => {
    const server = madeUpServer(FOUR, [COMPANY, COMPANY_C, COMPANY_D]);
    await open(server, "/companies");
    await buttonIn(recent(), COMPANY_C).click();
    server.choices[0]?.fail();
    await expect.element(rowIn(recent(), COMPANY_C).getByRole("alert")).toBeVisible();
    server.refuseLeaves();
    await leaveFrom(recent(), COMPANY_C);
    await expect.element(rowIn(recent(), COMPANY_C).getByRole("alert")).toHaveTextContent(t("problem.last-system-administrator"));
    await buttonIn(recent(), COMPANY_C).click();
    await expect.element(buttonIn(recent(), COMPANY_C)).toHaveAttribute("aria-busy", "true");
    expect(alerts()).toEqual([]);
    expect(server.choices[1]?.key).toBe(server.choices[0]?.key);
    server.choices[1]?.fail();
    await expect.element(rowIn(recent(), COMPANY_C).getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
    expect(alerts()).toHaveLength(1);
  });

  /** B in the switcher, whose answer the server holds, and then C in Senaste on the picker's page, which ends as given, for a company that the person is not in any more; and then a leave of D, after which the lists are read again, one by one in the order given. */
  async function loseCAndLeaveD(server: Server, end: "refuse" | "fail", order: readonly (keyof Lists)[]) {
    await open(server);
    await switchTo(COMPANY_B);
    await toPicker();
    await buttonIn(recent(), COMPANY_C).click();
    server.lose(COMPANY_C);
    server.choices[1]?.[end]();
    await expect.element(rowIn(recent(), COMPANY_C).getByRole("alert")).toBeVisible();
    const holds = { recent: deferred<undefined>(), all: deferred<undefined>() };
    server.lists.recent = holds.recent.promise;
    server.lists.all = holds.all.promise;
    const heard = said();
    await leaveFrom(all(), COMPANY_D);
    await expect.element(page.getByText(t("companies.left", { company: COMPANY_D.name }))).toBeVisible();
    for (const list of order) {
      await settle();
      holds[list].resolve(undefined);
    }
    await expect.poll(() => page.getByRole("button", { name: starting(COMPANY_C.name) }).elements().length).toBe(0);
    await settle();
    return heard;
  }

  const ORDERS = [
    ["Senaste first, then Alla företag", ["recent", "all"]],
    ["Alla företag first, then Senaste", ["all", "recent"]],
  ] as const;

  it.each(ORDERS)("that says that the person is not in the company any more goes with the company's last row when the lists are read again, and no search and no move brings it back: %s", async (_order, order) => {
    const server = madeUpServer(FOUR, [COMPANY, COMPANY_D, COMPANY_C]);
    const heard = await loseCAndLeaveD(server, "refuse", order);
    expect(alerts()).toEqual([]);
    await search().fill("My");
    await expect.poll(() => buttonIn(all(), COMPANY).elements().length).toBe(0);
    await expect.element(buttonIn(all(), COMPANY_B)).toBeVisible();
    await settle();
    expect(alerts()).toEqual([]);
    server.choices[0]?.take();
    await expect.element(buttonIn(recent(), COMPANY_B)).toBeVisible();
    await expect.element(buttonIn(all(), COMPANY)).toBeVisible();
    await settle();
    expect(alerts()).toEqual([]);
    expect(heard).toEqual([]);
  });

  it.each(ORDERS)("with Försök igen goes above the lists, and is heard there once, when they are read again and have no row of the company: %s", async (_order, order) => {
    const server = madeUpServer(FOUR, [COMPANY, COMPANY_D, COMPANY_C]);
    const heard = await loseCAndLeaveD(server, "fail", order);
    expect(alerts()).toHaveLength(1);
    expect(standsAboveTheLists(alerts()[0])).toBe(true);
    expect(heard).toEqual(alerts());
    // The leave of D takes nothing from the choice of C: the move brings its failure.
    server.choices[0]?.take();
    await expect.element(buttonIn(recent(), COMPANY_B)).toBeVisible();
    await expect.poll(() => heard.length).toBe(2);
    await settle();
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]).toBe(heard[1]);
    expect(standsAboveTheLists(heard[1])).toBe(true);
  });

  it("waits for Alla företag, which has not answered yet, when Senaste is read again and has lost the row that was used", async () => {
    const [E] = madeUpCompanies(1, 3) as [Company];
    const server = madeUpServer([...FOUR, E], [COMPANY, COMPANY_D, COMPANY_C]);
    const hold = deferred<undefined>();
    server.lists.all = hold.promise;
    await open(server, "/companies");
    await buttonIn(recent(), COMPANY_C).click();
    server.choices[0]?.fail();
    await expect.element(rowIn(recent(), COMPANY_C).getByRole("alert")).toBeVisible();
    const heard = said();
    server.chooseElsewhere(COMPANY_B, E);
    await leaveFrom(recent(), COMPANY_D);
    await expect.element(buttonIn(recent(), E)).toBeVisible();
    await expect.poll(() => buttonIn(recent(), COMPANY_C).elements().length).toBe(0);
    await settle();
    expect(alerts()).toEqual([]);
    hold.resolve(undefined);
    await expect.element(rowIn(all(), COMPANY_C).getByRole("alert")).toBeVisible();
    expect(heard).toEqual(alerts());
  });

  it("that says that the person is not in the company any more waits for the rows when the lists cannot be read again", async () => {
    const server = madeUpServer(FOUR, [COMPANY, COMPANY_D, COMPANY_C]);
    await open(server, "/companies");
    await buttonIn(recent(), COMPANY_C).click();
    server.choices[0]?.refuse();
    const look = rowIn(recent(), COMPANY_C).getByRole("alert");
    await expect.element(look).toHaveTextContent(t("companies.not-available"));
    server.lists.all = Promise.reject(FAILED());
    server.lists.all.catch(() => undefined);
    await leaveFrom(all(), COMPANY_D);
    const failed = page.getByRole("alert").filter({ hasText: t("companies.list-failed") });
    await expect.element(failed).toBeVisible();
    await settle();
    expect(alerts()).toHaveLength(1);
    // The server's lists still hold C, so the refusal is under its row again.
    delete server.lists.all;
    await failed.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(look).toHaveTextContent(t("companies.not-available"));
    expect(alerts()).toHaveLength(1);
  });

  it("that says that the person is not in the company any more is above the lists of the page that the move brings, which has no row of it", async () => {
    const server = madeUpServer(FOUR, [COMPANY, COMPANY_D, COMPANY_C]);
    await open(server);
    await switchTo(COMPANY_B);
    await toPicker();
    await buttonIn(recent(), COMPANY_C).click();
    server.lose(COMPANY_C);
    server.choices[1]?.refuse();
    await expect.element(rowIn(recent(), COMPANY_C).getByRole("alert")).toBeVisible();
    const heard = said();
    server.choices[0]?.take();
    await expect.element(buttonIn(recent(), COMPANY_B)).toBeVisible();
    await expect.element(page.getByRole("alert")).toHaveTextContent(t("companies.not-available"));
    await settle();
    expect(standsAboveTheLists(alerts()[0])).toBe(true);
    expect(heard).toHaveLength(1);
    expect(alerts()[0]).toBe(heard[0]);
  });

  it("is above the lists when a search starts before Senaste has answered, and finds no row of the company", async () => {
    const server = madeUpServer(FOUR);
    server.lists.recent = deferred<undefined>().promise;
    await open(server, "/companies");
    await buttonIn(all(), COMPANY_C).click();
    server.choices[0]?.fail();
    await expect.element(rowIn(all(), COMPANY_C).getByRole("alert")).toBeVisible();
    await search().fill("My");
    await expect.poll(() => buttonIn(all(), COMPANY_C).elements().length).toBe(0);
    await expect.element(buttonIn(all(), COMPANY_B)).toBeVisible();
    await expect.poll(() => standsAboveTheLists(alerts()[0])).toBe(true);
    expect(alerts()).toHaveLength(1);
  });

  it("shows nowhere on the page of a person who has no company left", async () => {
    const server = madeUpServer(FOUR, [COMPANY, COMPANY_D, COMPANY_C]);
    await chooseCInSenaste(server);
    for (const company of FOUR) {
      server.lose(company);
    }
    server.choices[0]?.take();
    await expect.element(page.getByText(t("companies.none"))).toBeVisible();
    await settle();
    expect(alerts()).toEqual([]);
  });

  it("stays in the switcher when a refused leave takes the place of a choice's failure on the picker's page", async () => {
    const server = madeUpServer(FOUR, [COMPANY, COMPANY_D]);
    await open(server);
    // C fails in the switcher, and D on the picker's page, where a refused leave then takes its place.
    await chooseBThenC(server);
    await toPicker();
    await buttonIn(all(), COMPANY_D).click();
    server.choices[2]?.fail();
    await expect.element(rowIn(all(), COMPANY_D).getByRole("alert")).toBeVisible();
    server.refuseLeaves();
    await leaveFrom(all(), COMPANY_D);
    await expect.element(rowIn(all(), COMPANY_D).getByRole("alert")).toHaveTextContent(t("problem.last-system-administrator"));
    await toMe();
    await backTo(COMPANY);
    server.choices[0]?.take();
    await openSwitcher(COMPANY_B);
    await expect.element(popover().getByRole("alert").getByText(t("companies.choose-failed"))).toBeVisible();
    await popover().getByRole("button", { name: t("outside.retry") }).click();
    await expect.poll(() => server.choices.length).toBe(4);
    expect(server.choices[3]?.key).toBe(server.choices[1]?.key);
  });

  it.each([
    ["the row that was used", [COMPANY, COMPANY_C, COMPANY_D], recent],
    ["the row that stands in for it", [COMPANY, COMPANY_D, COMPANY_C], all],
  ] as const)("gives the focus of its Försök igen to the company's row when the next try is refused, whose look has no button: under %s", async (_what, chosen, list) => {
    const server = madeUpServer(FOUR, chosen);
    await chooseCInSenaste(server);
    server.choices[0]?.take();
    await expect.element(buttonIn(recent(), COMPANY_B)).toBeVisible();
    await expect.element(rowIn(list(), COMPANY_C).getByRole("alert")).toBeVisible();
    (retryButton().element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => server.choices.length).toBe(3);
    server.choices[2]?.refuse();
    await expect.element(rowIn(list(), COMPANY_C).getByRole("alert")).toHaveTextContent(t("companies.not-available"));
    await expect.element(buttonIn(list(), COMPANY_C)).toHaveFocus();
  });

  /** The switcher of COMPANY's frame has read Senaste, before the person lost the companies given, and the test holds both lists: the picker's page shows Senaste as it was read then, and no Alla företag yet. C is chosen there. */
  async function chooseCInSenasteFromBefore(server: Server, ...lost: readonly Company[]) {
    await open(server);
    await openSwitcher(COMPANY);
    await expect.element(popover().getByRole("option", { name: starting(COMPANY_C.name) }).first()).toBeVisible();
    for (const company of lost) {
      server.lose(company);
    }
    const holds = { recent: deferred<undefined>(), all: deferred<undefined>() };
    server.lists.recent = holds.recent.promise;
    server.lists.all = holds.all.promise;
    await toPicker();
    await buttonIn(recent(), COMPANY_C).click();
    return holds;
  }

  it("gives the focus of its Försök igen to the search field when a new read of Senaste has no row of the company, and the failure goes to its row in Alla företag", async () => {
    const [E] = madeUpCompanies(1, 3) as [Company];
    const server = madeUpServer([...FOUR, E], [COMPANY, COMPANY_D, COMPANY_C]);
    const holds = await chooseCInSenasteFromBefore(server);
    server.choices[0]?.fail();
    await expect.element(rowIn(recent(), COMPANY_C).getByRole("alert")).toBeVisible();
    (retryButton().element() as HTMLElement).focus();
    server.chooseElsewhere(COMPANY_B, E);
    holds.recent.resolve(undefined);
    await expect.element(buttonIn(recent(), E)).toBeVisible();
    await expect.element(search()).toHaveFocus();
    holds.all.resolve(undefined);
    await expect.element(rowIn(all(), COMPANY_C).getByRole("alert")).toBeVisible();
    await expect.element(search()).toHaveFocus();
  });

  it.each(["the page has opened", "the person has left another company"] as const)("that says that the person is not in the company any more is above the lists, and is heard once, when it comes after its row has gone and before both lists have been read since %s", async (since) => {
    const server = madeUpServer(FOUR, [COMPANY, COMPANY_D, COMPANY_C]);
    let holds = { recent: deferred<undefined>(), all: deferred<undefined>() };
    if (since === "the page has opened") {
      holds = await chooseCInSenasteFromBefore(server, COMPANY_C);
    } else {
      await open(server, "/companies");
      await buttonIn(recent(), COMPANY_C).click();
      server.lose(COMPANY_C);
      server.lists.recent = holds.recent.promise;
      server.lists.all = holds.all.promise;
      await leaveFrom(all(), COMPANY_D);
    }
    const heard = said();
    holds.recent.resolve(undefined);
    await expect.poll(() => buttonIn(recent(), COMPANY_C).elements().length).toBe(0);
    server.choices[0]?.refuse();
    await settle();
    holds.all.resolve(undefined);
    await expect.element(buttonIn(all(), COMPANY_B)).toBeVisible();
    await expect.element(page.getByRole("alert")).toHaveTextContent(t("companies.not-available"));
    await settle();
    expect(standsAboveTheLists(alerts()[0])).toBe(true);
    expect(heard).toEqual(alerts());
    expect(alerts()).toHaveLength(1);
  });

  it("that says that the person is not in the company any more is above the lists' own failure when it comes after its row has gone and before Alla företag fails, and stays there once the lists have come", async () => {
    const server = madeUpServer(FOUR, [COMPANY, COMPANY_D, COMPANY_C]);
    await open(server, "/companies");
    await buttonIn(recent(), COMPANY_C).click();
    server.lose(COMPANY_C);
    const hold = deferred<undefined>();
    server.lists.all = hold.promise;
    await leaveFrom(all(), COMPANY_D);
    await expect.poll(() => buttonIn(recent(), COMPANY_C).elements().length).toBe(0);
    server.choices[0]?.refuse();
    await settle();
    expect(alerts()).toEqual([]);
    hold.reject(FAILED());
    const failed = page.getByRole("alert").filter({ hasText: t("companies.list-failed") });
    await expect.element(failed).toBeVisible();
    const refused = page.getByRole("alert").filter({ hasText: t("companies.not-available") });
    await expect.element(refused).toBeVisible();
    expect(refused.element().compareDocumentPosition(failed.element()) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    const [stands] = refused.elements();
    delete server.lists.all;
    await failed.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(buttonIn(all(), COMPANY_B)).toBeVisible();
    await settle();
    expect(alerts()).toEqual([stands]);
    expect(standsAboveTheLists(stands)).toBe(true);
  });

  it("that says that the person is not in the company any more stays while the person tries its row again, also when that row goes meanwhile", async () => {
    const server = madeUpServer(FOUR, [COMPANY, COMPANY_D, COMPANY_C]);
    await open(server, "/companies");
    await buttonIn(recent(), COMPANY_C).click();
    server.lose(COMPANY_C);
    server.choices[0]?.refuse();
    await expect.element(rowIn(recent(), COMPANY_C).getByRole("alert")).toBeVisible();
    const hold = deferred<undefined>();
    server.lists.recent = hold.promise;
    server.lists.all = hold.promise;
    await leaveFrom(all(), COMPANY_D);
    await expect.element(page.getByText(t("companies.left", { company: COMPANY_D.name }))).toBeVisible();
    await buttonIn(recent(), COMPANY_C).click();
    await expect.poll(() => server.choices.length).toBe(2);
    hold.resolve(undefined);
    await expect.poll(() => page.getByRole("button", { name: starting(COMPANY_C.name) }).elements().length).toBe(0);
    await settle();
    server.choices[1]?.refuse();
    await settle();
    expect(alerts()).toHaveLength(1);
    await expect.element(page.getByRole("alert")).toHaveTextContent(t("companies.not-available"));
    expect(standsAboveTheLists(alerts()[0])).toBe(true);
  });

  it.each([
    ["on the page that a move brings", "move"],
    ["during a search", "search"],
  ] as const)("that says that the person is not in the company any more ends above the lists with the next leave, under whose confirmation it would stand, and no search and no move brings it back: %s", async (_where, way) => {
    const server = madeUpServer(FOUR, [COMPANY, COMPANY_D, COMPANY_C]);
    await open(server);
    await switchTo(COMPANY_B);
    await toPicker();
    await buttonIn(recent(), COMPANY_C).click();
    server.lose(COMPANY_C);
    server.choices[1]?.refuse();
    await expect.element(rowIn(recent(), COMPANY_C).getByRole("alert")).toBeVisible();
    if (way === "move") {
      server.choices[0]?.take();
      await expect.element(buttonIn(recent(), COMPANY_B)).toBeVisible();
    } else {
      await search().fill(COMPANY_D.name);
    }
    await expect.poll(() => standsAboveTheLists(alerts()[0])).toBe(true);
    const heard = said();
    const hold = deferred<undefined>();
    server.lists.recent = hold.promise;
    server.lists.all = hold.promise;
    await leaveFrom(all(), COMPANY_D);
    await expect.element(page.getByText(t("companies.left", { company: COMPANY_D.name }))).toBeVisible();
    // At once, before the lists are read again.
    expect(alerts()).toEqual([]);
    hold.resolve(undefined);
    await search().fill("My");
    await expect.element(buttonIn(all(), COMPANY_B)).toBeVisible();
    await settle();
    expect(alerts()).toEqual([]);
    if (way === "search") {
      server.choices[0]?.take();
      await expect.element(buttonIn(recent(), COMPANY_B)).toBeVisible();
      await expect.element(buttonIn(all(), COMPANY)).toBeVisible();
      await settle();
    }
    expect(alerts()).toEqual([]);
    expect(heard).toEqual([]);
  });

  /** The status that names the company left last, and stays when its text goes. */
  const confirmation = (company: Company) => page.getByRole("status").filter({ hasText: t("companies.left", { company: company.name }) });

  it.each(["a row", "Försök igen"] as const)("that says that the person is not in the company any more stands under no confirmation of a leave from before the choice, which goes when the choice starts from %s, and comes again with the next leave (#299)", async (from) => {
    const server = madeUpServer(FOUR, [COMPANY, COMPANY_D, COMPANY_C]);
    await open(server, "/companies");
    if (from === "Försök igen") {
      await buttonIn(recent(), COMPANY_C).click();
      server.choices[0]?.fail();
      await expect.element(rowIn(recent(), COMPANY_C).getByRole("alert")).toBeVisible();
    }
    await leaveFrom(all(), COMPANY_D);
    await expect.element(confirmation(COMPANY_D)).toBeVisible();
    const status = confirmation(COMPANY_D).element();
    server.lose(COMPANY_C);
    await (from === "a row" ? buttonIn(recent(), COMPANY_C) : retryButton()).click();
    await expect.poll(() => server.choices.length).toBe(from === "a row" ? 1 : 2);
    await expect.poll(() => status.textContent).toBe("");
    server.choices.at(-1)?.refuse();
    await expect.element(rowIn(recent(), COMPANY_C).getByRole("alert")).toHaveTextContent(t("companies.not-available"));
    await search().fill("Nummer");
    await expect.poll(() => standsAboveTheLists(alerts()[0])).toBe(true);
    // Its words are right after the status, which says nothing.
    expect(status.isConnected).toBe(true);
    expect(page.getByText(t("companies.left", { company: COMPANY_D.name })).elements()).toEqual([]);
    await search().fill("My");
    await leaveFrom(all(), COMPANY_B);
    await expect.poll(() => status.textContent).toBe(t("companies.left", { company: COMPANY_B.name }));
    expect(alerts()).toEqual([]);
  });

  it.each(["is refused", "fails"] as const)("keeps a leave's confirmation when a click on a row starts no choice, since one runs, and when that one %s", async (end) => {
    const server = madeUpServer(FOUR);
    await open(server, "/companies");
    await buttonIn(all(), COMPANY_C).click();
    await leaveFrom(all(), COMPANY_D);
    await expect.element(confirmation(COMPANY_D)).toBeVisible();
    const status = confirmation(COMPANY_D).element();
    await buttonIn(all(), COMPANY_B).click();
    await settle();
    expect(server.choices).toHaveLength(1);
    await expect.element(confirmation(COMPANY_D)).toBeVisible();
    // Each text that the status has from now on: a screen reader may not have said the first one yet.
    const texts: (string | null)[] = [];
    const watch = new MutationObserver(() => {
      texts.push(status.textContent);
    });
    watch.observe(status, { childList: true, characterData: true, subtree: true });
    onTestFinished(() => {
      watch.disconnect();
    });
    if (end === "is refused") {
      server.choices[0]?.refuse();
    } else {
      server.choices[0]?.fail();
    }
    await expect.element(rowIn(all(), COMPANY_C).getByRole("alert").getByText(end === "is refused" ? t("companies.not-available") : t("companies.choose-failed"))).toBeVisible();
    await settle();
    await expect.element(confirmation(COMPANY_D)).toBeVisible();
    expect(confirmation(COMPANY_D).element()).toBe(status);
    expect(texts).toEqual([]);
  });

  it.each(
    ORDERS.flatMap(([name, order]) => (["at once", "once the browser, which was offline as the search ended, is online again"] as const).map((when) => [name, when, order] as const)),
  )("that says that the person is not in the company any more stays above the lists, and is heard there once, when a search that took its row away ends, and Senaste, not read again yet, still has the row (#299): %s, which are read %s", async (_order, when, order) => {
    const server = madeUpServer(FOUR, [COMPANY, COMPANY_D, COMPANY_C]);
    await open(server, "/companies");
    await buttonIn(recent(), COMPANY_C).click();
    server.lose(COMPANY_C);
    server.choices[0]?.refuse();
    await expect.element(rowIn(recent(), COMPANY_C).getByRole("alert")).toHaveTextContent(t("companies.not-available"));
    const heard = said();
    await search().fill("My");
    await expect.poll(() => standsAboveTheLists(alerts()[0])).toBe(true);
    const [refused] = alerts();
    const holds = { recent: deferred<undefined>(), all: deferred<undefined>() };
    server.lists.recent = holds.recent.promise;
    server.lists.all = holds.all.promise;
    if (when !== "at once") {
      goOffline();
    }
    await search().fill("");
    await expect.element(buttonIn(recent(), COMPANY_C)).toBeVisible();
    if (when !== "at once") {
      await settle();
      expect(alerts()).toEqual([refused]);
      expect(standsAboveTheLists(refused)).toBe(true);
      goOnline();
    }
    for (const list of order) {
      await settle();
      expect(alerts()).toEqual([refused]);
      holds[list].resolve(undefined);
    }
    await expect.poll(() => page.getByRole("button", { name: starting(COMPANY_C.name) }).elements().length).toBe(0);
    await settle();
    expect(alerts()).toEqual([refused]);
    expect(standsAboveTheLists(refused)).toBe(true);
    expect(heard).toEqual([refused]);
    // With no leave the refusal stays, and the next one ends it.
    delete server.lists.recent;
    delete server.lists.all;
    await leaveFrom(all(), COMPANY_D);
    await expect.element(confirmation(COMPANY_D)).toBeVisible();
    expect(alerts()).toEqual([]);
  });

  it("that says that the person is not in the company any more goes from above the lists to the company's row when a new search finds it, since the person has got the company back", async () => {
    // The lists hold C all the while: as the server refuses the choice, the person is not in it.
    const server = madeUpServer(FOUR, [COMPANY, COMPANY_D, COMPANY_C]);
    await open(server, "/companies");
    await buttonIn(recent(), COMPANY_C).click();
    server.choices[0]?.refuse();
    await expect.element(rowIn(recent(), COMPANY_C).getByRole("alert")).toHaveTextContent(t("companies.not-available"));
    await search().fill("My");
    await expect.poll(() => standsAboveTheLists(alerts()[0])).toBe(true);
    await search().fill("Nummer");
    await expect.element(rowIn(all(), COMPANY_C).getByRole("alert")).toHaveTextContent(t("companies.not-available"));
    expect(alerts()).toHaveLength(1);
  });

  it.each(["is taken", "is refused"] as const)("that says that the person is not in the company any more stays above the lists when a leave that ran before it showed %s, and ends with the next leave (#299)", async (end) => {
    const server = madeUpServer(FOUR, [COMPANY, COMPANY_D, COMPANY_C]);
    await open(server, "/companies");
    await buttonIn(recent(), COMPANY_C).click();
    await search().fill("Nummer");
    await expect.poll(() => recent().elements().length).toBe(0);
    await expect.element(buttonIn(all(), COMPANY_D)).toBeVisible();
    const hold = deferred<undefined>();
    server.holdLeaves(hold.promise);
    server.lose(COMPANY_C);
    await leaveFrom(all(), COMPANY_D);
    const heard = said();
    server.choices[0]?.refuse();
    await expect.element(page.getByRole("alert")).toHaveTextContent(t("companies.not-available"));
    await search().fill(COMPANY_D.name);
    await expect.poll(() => buttonIn(all(), COMPANY_C).elements().length).toBe(0);
    await expect.poll(() => standsAboveTheLists(alerts()[0])).toBe(true);
    const [refused] = alerts();
    server.refuseLeaves(end === "is refused");
    hold.resolve(undefined);
    if (end === "is taken") {
      await expect.element(confirmation(COMPANY_D)).toBeVisible();
    } else {
      await expect.element(rowIn(all(), COMPANY_D).getByRole("alert")).toHaveTextContent(t("problem.last-system-administrator"));
    }
    await settle();
    expect(alerts()[0]).toBe(refused);
    expect(refused?.isConnected).toBe(true);
    expect(heard.at(-1)).toBe(alerts().at(-1));
    // A leave that starts now ends it as its confirmation comes, and not before: not while it runs, nor when it is refused.
    const next = deferred<undefined>();
    server.holdLeaves(next.promise);
    server.refuseLeaves();
    await search().fill("My");
    await expect.poll(() => buttonIn(all(), COMPANY_D).elements().length).toBe(0);
    expect(standsAboveTheLists(alerts()[0])).toBe(true);
    await leaveFrom(all(), COMPANY_B);
    await settle();
    expect(alerts()).toEqual([refused]);
    next.resolve(undefined);
    await expect.element(rowIn(all(), COMPANY_B).getByRole("alert")).toHaveTextContent(t("problem.last-system-administrator"));
    await settle();
    expect(alerts()[0]).toBe(refused);
    expect(standsAboveTheLists(refused)).toBe(true);
    server.refuseLeaves(false);
    server.holdLeaves();
    await leaveFrom(all(), COMPANY_B);
    await expect.element(confirmation(COMPANY_B)).toBeVisible();
    expect(alerts()).toEqual([]);
  });

  it.each(ORDERS)("that says that the person is not in the company any more goes above the lists, and stays there, when a leave that ran before it showed under its row succeeds, and the lists, read again, have no row of the company (#299): %s", async (_order, order) => {
    const server = madeUpServer(FOUR, [COMPANY, COMPANY_D, COMPANY_C]);
    await open(server, "/companies");
    await buttonIn(recent(), COMPANY_C).click();
    server.lose(COMPANY_C);
    const hold = deferred<undefined>();
    server.holdLeaves(hold.promise);
    await leaveFrom(all(), COMPANY_D);
    server.choices[0]?.refuse();
    await expect.element(rowIn(recent(), COMPANY_C).getByRole("alert")).toHaveTextContent(t("companies.not-available"));
    const heard = said();
    const holds = { recent: deferred<undefined>(), all: deferred<undefined>() };
    server.lists.recent = holds.recent.promise;
    server.lists.all = holds.all.promise;
    hold.resolve(undefined);
    await expect.element(confirmation(COMPANY_D)).toBeVisible();
    for (const list of order) {
      await settle();
      holds[list].resolve(undefined);
    }
    await expect.poll(() => page.getByRole("button", { name: starting(COMPANY_C.name) }).elements().length).toBe(0);
    await expect.element(page.getByRole("alert")).toHaveTextContent(t("companies.not-available"));
    await settle();
    expect(standsAboveTheLists(alerts()[0])).toBe(true);
    expect(heard).toEqual(alerts());
    expect(heard).toHaveLength(1);
    // The next leave ends it.
    server.holdLeaves();
    await leaveFrom(all(), COMPANY_B);
    await expect.element(confirmation(COMPANY_B)).toBeVisible();
    expect(alerts()).toEqual([]);
  });

  it("that says that the person is not in the company any more comes under no leave's confirmation when a search hides its row before the lists have been read since", async () => {
    const server = madeUpServer(FOUR, [COMPANY, COMPANY_D, COMPANY_C]);
    await open(server, "/companies");
    await buttonIn(recent(), COMPANY_C).click();
    server.lose(COMPANY_C);
    server.choices[0]?.refuse();
    await expect.element(rowIn(recent(), COMPANY_C).getByRole("alert")).toBeVisible();
    const heard = said();
    const hold = deferred<undefined>();
    server.lists.recent = hold.promise;
    server.lists.all = hold.promise;
    await leaveFrom(all(), COMPANY_D);
    await expect.element(page.getByText(t("companies.left", { company: COMPANY_D.name }))).toBeVisible();
    await search().fill("My");
    await expect.poll(() => recent().elements().length).toBe(0);
    await settle();
    hold.resolve(undefined);
    await expect.element(buttonIn(all(), COMPANY_B)).toBeVisible();
    await settle();
    expect(alerts()).toEqual([]);
    expect(heard).toEqual([]);
  });
});
