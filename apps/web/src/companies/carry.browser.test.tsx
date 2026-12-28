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
// shows no row of the company. It waits for both lists, and then keeps its
// place, so a screen reader hears it once. The first tests of the carry are
// in switch.browser.test.tsx. The companies are made up, and so is the
// server, which moves Senaste with each choice that it takes.

import type { Company, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { lazy, Suspense } from "react";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";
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
import { renderApp } from "../../test/render-app.tsx";
import { renderSession } from "../../test/session-probe.tsx";
import { pageFiles } from "../app/router.tsx";
import { keyOf, useSession } from "../app/session.tsx";
// The file of the pages of /me is there before the first test, so no test's wait holds its load.
import "../me/routes.tsx";
import { useChoose, type Chooser } from "./choose.tsx";

const { t } = translator("sv", sv);

/** Two more made-up companies of the person's. */
const [COMPANY_C, COMPANY_D] = madeUpCompanies(2) as [Company, Company];

const FOUR = [COMPANY, COMPANY_B, COMPANY_C, COMPANY_D];

const FAILED = () => refusal(500, "internal-error", t("problem.internal-error"));

/** A choice that the server holds: it takes it, so its session works in that company, or it fails it. */
interface HeldChoice {
  readonly company: string;
  readonly key: string;
  readonly take: () => void;
  readonly fail: () => void;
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
      });
      return answer.promise;
    },
    leaveCompany: ({ companyId }) => {
      member = member.filter((one) => one.id !== companyId);
      return Promise.resolve();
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
  pageFiles.companies = companiesFile;
  await page.viewport(1280, 800);
});

describe("the list that takes a carried choice over (#213)", () => {
  // Before any test shows the picker's page, whose file the tab keeps once it has come.
  it("is none when the picker's page, whose file comes after the move, is what the move brings: the switcher's choice shows in no frame that opens later", async () => {
    const file = deferred<Awaited<ReturnType<typeof companiesFile>>>();
    pageFiles.companies = () => file.promise;
    const server = madeUpServer(FOUR);
    const app = await open(server);
    await chooseBThenC(server);
    await popover().getByRole("link", { name: t("companies.all") }).click();
    await expect.poll(() => app.location()).toBe("/companies");
    server.choices[0]?.take();
    await settle();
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
  /** B in the switcher, whose answer the server holds, and then C on the picker's page, from a row of Senaste, which fails. */
  async function chooseCInSenaste(server: Server) {
    const app = await open(server);
    await switchTo(COMPANY_B);
    await toPicker();
    await buttonIn(recent(), COMPANY_C).click();
    server.choices[1]?.fail();
    await expect.element(rowIn(recent(), COMPANY_C).getByRole("alert")).toBeVisible();
    return app;
  }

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
    expect(standsAboveTheLists(alerts()[0])).toBe(true);
    expect(heard).toHaveLength(1);
    expect(alerts()[0]).toBe(heard[0]);
    // A choice from C's own row is a new one of the person's, and shows there.
    await buttonIn(all(), COMPANY_C).click();
    await expect.poll(() => server.choices.length).toBe(4);
    await expect.element(buttonIn(all(), COMPANY_C)).toHaveAttribute("aria-busy", "true");
    server.choices[3]?.fail();
    await expect.element(rowIn(all(), COMPANY_C).getByRole("alert")).toBeVisible();
    expect(alerts()).toHaveLength(1);
    await rowIn(all(), COMPANY_C).getByRole("button", { name: t("outside.retry") }).click();
    await expect.poll(() => server.choices.length).toBe(5);
    server.choices[4]?.take();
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
    await rowIn(all(), COMPANY_C).getByRole("button", { name: t("companies.row-menu", { company: COMPANY_C.name }) }).click();
    await page.getByRole("menuitem", { name: t("companies.leave") }).click();
    await expect.element(page.getByText(t("companies.left", { company: COMPANY_C.name }))).toBeVisible();
    await settle();
    expect(alerts()).toEqual([]);
  });
});
