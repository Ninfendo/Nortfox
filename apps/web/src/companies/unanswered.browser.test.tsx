// SPDX-License-Identifier: AGPL-3.0-only

// A choice of company that got no answer, while the server may have taken
// it (issue #208; choose.tsx, session.tsx; login.md, section 5): a timeout,
// the network, a 5xx, or a 409 that says that the first request with the key
// still runs. The failure shows at once, and the tab reads the
// session once behind it. When the session works in the company chosen, the
// company opens as if the answer had come: from the switcher in its frame,
// and from the picker's page on Startsida; no failure of the choice is left
// or carried, and the other tabs hear of it: once when there is one choice, and
// at least once when two choices of the same company overlap, since the session
// may have been in another one between them. When the session works
// where it did, or cannot be read, the failure stays with its "Försök igen",
// which sends the same key, and the tab reads nothing more by itself. A
// refusal needs no read, and takes nothing from an earlier try that still waits
// for one. One rule says which earlier choice brings a later one's failure to
// its company, and until when (Started in choose.tsx). A read that
// answers from before the server took the
// choice says the old company, and the tab's next read, such as the one on
// its return, puts it right. A read that failed tells the choice nothing, so
// the next one does: once the browser, which was offline, is online again, or
// on the tab's return. A logout, of this tab or another, ends that. The other
// page that shows the picker, the consent of a client of the compatible API,
// chooses no company (oauth/compatible-consent.browser.test.tsx). The
// companies and the server are made up.

import { ApiError, type Company, type Operations, type Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import {
  COMPANY,
  COMPANY_B,
  MY_APPEARANCE,
  NO_LINKS,
  NO_METHODS,
  SESSION,
  SESSION_IN_COMPANY,
  SIGNED_OUT,
  companiesPage,
  deferred,
  fakeClient,
  madeUpCompanies,
  meIn,
  refusal,
} from "../../test/fake-client.ts";
import { dropped, goOffline, goOnline } from "../../test/online.ts";
import { renderApp } from "../../test/render-app.tsx";
import { CallFailed } from "../api/call.ts";
import { TAB_CHANNEL } from "../app/tabs.ts";
// The file of the pages of /me is there before the first test, so no test's wait holds its load.
import "../me/routes.tsx";

const { t } = translator("sv", sv);

/** A third made-up company of the person's. */
const [COMPANY_C] = madeUpCompanies(1) as [Company];

const FAILED = () => refusal(500, "internal-error", t("problem.internal-error"));
const NOT_AVAILABLE = () => refusal(422, "company-not-available", t("problem.company-not-available", { field: "companyId" }), { pointer: "/companyId" });

const KEY_IN_USE = () => refusal(409, "idempotency-key-in-use", t("problem.idempotency-key-in-use"));
const TOO_MANY = () => refusal(429, "too-many-requests", t("problem.too-many-requests"), {}, 1);

/** Each end of a call that tells nothing of what the server did. */
const NO_ANSWER = {
  "no answer in 30 seconds": () => new CallFailed({ kind: "timeout" }),
  "a network failure": dropped,
  "a 500": FAILED,
  "a 502 of a proxy": () => new ApiError(502, "answered 502."),
  "a 503 of a busy server": () => refusal(503, "server-busy", t("problem.server-busy"), {}, 1),
  // The first try with the key still runs, so the server may take it at any moment.
  "a 409 of a key in use": KEY_IN_USE,
} as const;
type NoAnswer = keyof typeof NO_ANSWER;
const ENDS = Object.keys(NO_ANSWER) as NoAnswer[];

/** A choice that the server holds. `take` moves its session, and tells the tab nothing; `answer` and `fail` end the call. */
interface HeldChoice {
  readonly company: string;
  readonly key: string;
  readonly take: () => void;
  readonly answer: () => void;
  readonly fail: (error: unknown) => void;
}

/** A made-up server with three companies of the person's, whose session starts as given. */
function madeUpServer(start: Session) {
  let session = start;
  const companies = [COMPANY, COMPANY_B, COMPANY_C];
  const choices: HeldChoice[] = [];
  const holds: ReturnType<typeof deferred<Session>>[] = [];
  const getSession = vi.fn(() => holds.shift()?.promise ?? Promise.resolve(session));
  const getMe = vi.fn(() => Promise.resolve(meIn(session, [])));
  const methods = {
    getSession,
    getMe,
    getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
    getLoginMethods: () => Promise.resolve(NO_METHODS),
    getOperatorLinks: () => Promise.resolve(NO_LINKS),
    logout: () => Promise.resolve(),
    listRecentCompanies: () => Promise.resolve({ companies: [] }),
    listCompanies: ({ query = "" } = {}) => Promise.resolve(companiesPage(companies.filter(({ name }) => name.includes(query)))),
    selectCompany: ({ companyId }, { idempotencyKey }) => {
      const answer = deferred<Session>();
      const company = companies.find((one) => one.id === companyId) ?? COMPANY;
      choices.push({
        company: company.name,
        key: idempotencyKey,
        take: () => {
          session = { ...session, company };
        },
        answer: () => {
          answer.resolve({ ...session, company });
        },
        fail: answer.reject,
      });
      return answer.promise;
    },
  } satisfies Partial<Operations>;
  return {
    client: fakeClient(methods),
    /** The client of the browser's other tab, whose reads of the session the test neither holds nor counts. */
    clientOfOtherTab: fakeClient({ ...methods, getSession: () => Promise.resolve(session) }),
    choices,
    getSession,
    getMe,
    /** Holds the next read of the session, which the test answers. */
    holdRead: () => {
      const hold = deferred<Session>();
      holds.push(hold);
      return hold;
    },
    /** The server's session as it is now. */
    now: () => session,
    /** Moves the server's session, as another tab does. */
    move: (company: Company) => {
      session = { ...session, company };
    },
    /** Changes the session's idle time, as a change of the company's rule does. */
    changeIdleTime: (idleTimeout: Session["idleTimeout"]) => {
      session = { ...session, idleTimeout };
    },
  };
}

type Server = ReturnType<typeof madeUpServer>;

const starting = (company: Company) => new RegExp(`^${company.name}`, "u");
const switcherOf = (company: Company) => page.getByRole("button", { name: starting(company) });
const popover = () => page.getByRole("dialog", { name: t("companies.switch") });
const all = () => page.getByRole("region", { name: t("companies.all") });
const search = () => page.getByRole("searchbox", { name: t("companies.search") });
const alerts = () => page.getByRole("alert").elements();
const failure = () => page.getByRole("alert");
const retry = () => failure().getByRole("button", { name: t("outside.retry") });
const settle = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));
/** How long a test waits for what a slow page takes its time to show: expect.poll gives up after one second by itself. */
const SLOW_MS = 10_000;

/** The places where a person chooses a company, and the session that each starts in. */
const PLACES = {
  "the switcher": { path: "/", start: SESSION_IN_COMPANY },
  "Välj företag, with no company yet": { path: "/companies", start: SESSION },
  "Välj företag, from another company": { path: "/companies", start: SESSION_IN_COMPANY },
} as const;
type PlaceName = keyof typeof PLACES;
const PLACE_NAMES = Object.keys(PLACES) as PlaceName[];

/** Opens the switcher of the company that the frame shows. */
async function openSwitcher(company: Company) {
  await switcherOf(company).click();
  await expect.element(popover().getByRole("combobox")).toHaveFocus();
  await expect.element(popover().getByRole("option", { name: starting(COMPANY_C) })).toBeVisible();
}

/** Chooses a company in the place that the app shows. */
async function choose(place: PlaceName, company: Company) {
  if (place === "the switcher") {
    await openSwitcher(COMPANY);
    await popover().getByRole("option", { name: starting(company) }).click();
  } else {
    await all().getByRole("button", { name: starting(company) }).click();
  }
}

/** The app in a place, with the focus in the test's frame, whose read of the session has ended; how many reads there were; and what another tab hears: the news, and the idle times too. */
async function open(place: PlaceName) {
  await page.viewport(1280, 800);
  const { path, start } = PLACES[place];
  const server = madeUpServer(start);
  const { location } = await renderApp(server.client, path);
  if (path === "/") {
    await expect.element(switcherOf(COMPANY)).toBeVisible();
    await page.getByRole("main").click();
  } else {
    await expect.element(search()).toHaveFocus();
  }
  await expect.poll(() => document.hasFocus()).toBe(true);
  await settle();
  const other = new BroadcastChannel(TAB_CHANNEL);
  const heard: unknown[] = [];
  const messages: unknown[] = [];
  other.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
    if (typeof data === "object" && data !== null && ("news" in data || "idleTimeout" in data)) {
      messages.push(data);
      if ("news" in data) {
        heard.push(data);
      }
    }
  });
  onTestFinished(() => {
    other.close();
  });
  const before = server.getSession.mock.calls.length;
  return { server, location, heard, messages, other, reads: () => server.getSession.mock.calls.length - before };
}

/** The browser's other tab: a second whole app, out of sight, with reads of its own. Gives the company that it shows. */
async function openOtherTab(server: Server): Promise<() => string | undefined> {
  const { shown } = await renderApp(server.clientOfOtherTab);
  shown.container.hidden = true;
  const company = () => [COMPANY, COMPANY_B, COMPANY_C].find(({ name }) => shown.container.textContent.includes(name))?.name;
  await expect.poll(company, { timeout: SLOW_MS }).toBe(server.now().company?.name);
  return company;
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

/** B is chosen in the place, and the server takes it, but the call gets no answer: the failure shows, and the read behind it waits for the test. */
async function loseAnswer(server: Server, place: PlaceName, end: NoAnswer = "no answer in 30 seconds") {
  await choose(place, COMPANY_B);
  await expect.poll(() => server.choices.length).toBe(1);
  const read = server.holdRead();
  server.choices[0]?.take();
  server.choices[0]?.fail(NO_ANSWER[end]());
  await expect.element(failure()).toBeVisible();
  return read;
}

/** From the switcher, which is open and whose choice may run, to the page of the picker. */
async function toPicker(location: () => string) {
  await popover().getByRole("link", { name: t("companies.all") }).click();
  await expect.poll(location, { timeout: SLOW_MS }).toBe("/companies");
}

/** From the page of the picker, whose choice may run, through Hantera NortFox ID, to Startsida of the company that the tab works in. */
async function toStart(company: Company) {
  await page.getByRole("link", { name: t("user-menu.nortfox-id"), exact: true }).click();
  await page.getByRole("link", { name: `Tillbaka till ${company.name}`, exact: true }).click();
  await expect.element(switcherOf(company)).toBeVisible();
}

/** The next choice, made on the page of the picker, from another company. */
async function chooseOnPicker(server: Server, company: Company) {
  const made = server.choices.length;
  await choose("Välj företag, from another company", company);
  await expect.poll(() => server.choices.length).toBe(made + 1);
  return server.choices[made];
}

/** The tab works in B, in a frame whose switcher shows no failure. */
async function worksInB(location: () => string) {
  // The page of the picker has a row of B too, with the same name as the switcher: so the page goes first.
  await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).not.toBeInTheDocument();
  await expect.element(switcherOf(COMPANY_B)).toBeVisible();
  expect(location()).toBe("/");
  await settle();
  expect(page.getByRole("dialog").elements()).toEqual([]);
  expect(alerts()).toEqual([]);
}

afterEach(async () => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
  await page.viewport(1280, 800);
});

describe("a choice of company that got no answer, and that the server took (#208)", () => {
  it.each([...ENDS.map((end) => ["the switcher", end] as const), ...PLACE_NAMES.slice(1).map((place) => [place, "no answer in 30 seconds"] as const), ["Välj företag, from another company", "a 500"] as const])(
    "shows its failure in %s at once, after %s, and opens the company once the tab has read the session: no failure is left, and the other tabs hear of it once",
    async (place, end) => {
      const { server, location, heard, reads } = await open(place);
      const read = await loseAnswer(server, place, end);
      const heardAlerts = said();
      await settle();
      // The tab stays where it is until the read has answered.
      expect(reads()).toBe(1);
      expect(location()).toBe(PLACES[place].path);
      expect(heard).toEqual([]);
      read.resolve(server.now());
      await worksInB(location);
      if (place === "the switcher") {
        // The tab's own switch, so the focus goes to the new switcher.
        await expect.element(switcherOf(COMPANY_B)).toHaveFocus();
      }
      await openSwitcher(COMPANY_B);
      expect(alerts()).toEqual([]);
      expect(heardAlerts).toEqual([]);
      expect(heard).toEqual([{ news: "company" }]);
      expect(reads()).toBe(1);
      // A choice of another company and back is a new one, with a key of its own.
      await popover().getByRole("option", { name: starting(COMPANY_B) }).click();
      await expect.poll(() => server.choices.length).toBe(2);
      expect(server.choices[1]?.key).not.toBe(server.choices[0]?.key);
    },
  );

  it("moves the person nowhere when they have gone to Hantera NortFox ID, and the company is chosen", async () => {
    const { server, location, heard } = await open("Välj företag, from another company");
    const read = await loseAnswer(server, "Välj företag, from another company");
    await page.getByRole("link", { name: t("user-menu.nortfox-id"), exact: true }).click();
    await expect.poll(location).toBe("/me");
    read.resolve(server.now());
    await expect.element(page.getByRole("link", { name: `Tillbaka till ${COMPANY_B.name}`, exact: true })).toBeVisible();
    await settle();
    expect(location()).toBe("/me");
    expect(heard).toEqual([{ news: "company" }]);
  });

  it("closes the switcher after a choice of the frame's own company, and reads the person's permissions again, since the server took them anew", async () => {
    const { server, reads } = await open("the switcher");
    await choose("the switcher", COMPANY);
    await expect.poll(() => server.choices.length).toBe(1);
    const me = server.getMe.mock.calls.length;
    server.choices[0]?.take();
    server.choices[0]?.fail(FAILED());
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    await expect.poll(() => server.getMe.mock.calls.length).toBe(me + 1);
    await openSwitcher(COMPANY);
    expect(alerts()).toEqual([]);
    expect(reads()).toBe(1);
  });

  it("opens the company by the answer of Försök igen, when it comes before the read's, whose answer changes nothing then: the other tabs hear of it once", async () => {
    const { server, location, heard } = await open("Välj företag, from another company");
    const read = await loseAnswer(server, "Välj företag, from another company");
    await retry().click();
    await expect.poll(() => server.choices.length).toBe(2);
    expect(server.choices[1]?.key).toBe(server.choices[0]?.key);
    server.choices[1]?.answer();
    await worksInB(location);
    read.resolve(SESSION_IN_COMPANY);
    await settle();
    await worksInB(location);
    expect(heard).toEqual([{ news: "company" }]);
  });

  it("is read again after Försök igen when the read answers while that try runs, and opens the company when it gets no answer either", async () => {
    const { server, location, heard, reads } = await open("Välj företag, from another company");
    const read = await loseAnswer(server, "Välj företag, from another company");
    await retry().click();
    await expect.poll(() => server.choices.length).toBe(2);
    read.resolve(server.now());
    await settle();
    // What the read says is older than the try that runs.
    expect(location()).toBe("/companies");
    expect(reads()).toBe(1);
    server.choices[1]?.fail(FAILED());
    await worksInB(location);
    expect(reads()).toBe(2);
    expect(heard).toEqual([{ news: "company" }]);
  });

  it.each([
    ["the key is in use", KEY_IN_USE, t("problem.idempotency-key-in-use")],
    ["too many requests", TOO_MANY, t("problem.too-many-requests")],
  ] as const)("opens the company on Startsida when Försök igen is refused while the read behind the first try runs: %s", async (_why, refuse, words) => {
    const { server, location, heard, reads } = await open("Välj företag, from another company");
    const read = await loseAnswer(server, "Välj företag, from another company");
    await retry().click();
    await expect.poll(() => server.choices.length).toBe(2);
    server.choices[1]?.fail(refuse());
    await expect.element(failure()).toHaveTextContent(words);
    // The read began before the second try, so it is made again.
    read.resolve(server.now());
    await worksInB(location);
    expect(reads()).toBe(2);
    expect(heard).toEqual([{ news: "company" }]);
  });

  it("opens the company on Startsida when the first read had said the old company, and the read after a second try whose key is in use finds the new one", async () => {
    const { server, location, heard, reads } = await open("Välj företag, from another company");
    await choose("Välj företag, from another company", COMPANY_B);
    await expect.poll(() => server.choices.length).toBe(1);
    server.choices[0]?.fail(NO_ANSWER["no answer in 30 seconds"]());
    await expect.poll(reads).toBe(1);
    await settle();
    await retry().click();
    await expect.poll(() => server.choices.length).toBe(2);
    server.choices[0]?.take();
    server.choices[1]?.fail(KEY_IN_USE());
    await worksInB(location);
    expect(reads()).toBe(2);
    expect(heard).toEqual([{ news: "company" }]);
  });
});

describe("a choice of company that got no answer, when the read does not say that the server took it (#208)", () => {
  it.each(
    PLACE_NAMES.flatMap((place) => (["says the company from before", "fails too"] as const).map((what) => [place, what] as const)),
  )("keeps its failure in %s, once the read %s, with the focus on Försök igen, which sends the same key; the tab reads nothing more by itself", async (place, what) => {
    const { server, location, heard, reads } = await open(place);
    await choose(place, COMPANY_B);
    await expect.poll(() => server.choices.length).toBe(1);
    const read = server.holdRead();
    server.choices[0]?.fail(NO_ANSWER["no answer in 30 seconds"]());
    await expect.element(failure()).toBeVisible();
    const [shown] = alerts();
    const heardAlerts = said();
    (retry().element() as HTMLElement).focus();
    if (what === "fails too") {
      read.reject(NO_ANSWER["no answer in 30 seconds"]());
    } else {
      read.resolve(server.now());
    }
    await settle(200);
    expect(alerts()).toEqual([shown]);
    expect(alerts()[0]).toBe(shown);
    expect(heardAlerts).toEqual([]);
    await expect.element(retry()).toHaveFocus();
    expect(location()).toBe(PLACES[place].path);
    expect(reads()).toBe(1);
    // A read that failed has told nothing, so the network's return brings one more; one that answered has.
    window.dispatchEvent(new Event("online"));
    await settle();
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(reads()).toBe(what === "fails too" ? 2 : 1);
    expect(alerts()[0]).toBe(shown);
    expect(heard).toEqual([]);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => server.choices.length).toBe(2);
    expect(server.choices[1]?.key).toBe(server.choices[0]?.key);
    server.choices[1]?.take();
    server.choices[1]?.answer();
    await worksInB(location);
  });

  it.each([
    ["the tab's return", "focus"],
    ["another tab's news", "news"],
  ] as const)("shows the old company when the read answers from before the server took it, and opens the new one by the read that %s brings, with no failure there", async (_how, how) => {
    const { server, location, heard, other, reads } = await open("the switcher");
    await choose("the switcher", COMPANY_B);
    await expect.poll(() => server.choices.length).toBe(1);
    server.choices[0]?.fail(NO_ANSWER["no answer in 30 seconds"]());
    await expect.element(failure()).toBeVisible();
    await expect.poll(reads).toBe(1);
    await settle();
    // The server takes it only now. The tab shows the failure in the old company.
    server.choices[0]?.take();
    await settle();
    await expect.element(retry()).toBeVisible();
    await expect.element(switcherOf(COMPANY)).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    if (how === "focus") {
      window.dispatchEvent(new Event("focus"));
    } else {
      other.postMessage({ news: "company" });
    }
    await worksInB(location);
    expect(reads()).toBe(2);
    await openSwitcher(COMPANY_B);
    expect(alerts()).toEqual([]);
    expect(heard).toEqual([]);
  });

  it.each([
    ["the person is not in the company any more", NOT_AVAILABLE],
    ["a 403", () => refusal(403, "permission-missing", "Made-up detail of permission-missing.", { permission: "made-up" })],
    ["too many requests", TOO_MANY],
  ] as const)("reads nothing after a refusal, which says that the server did not take the choice: %s", async (_why, refuse) => {
    const { server, reads } = await open("Välj företag, from another company");
    await choose("Välj företag, from another company", COMPANY_B);
    await expect.poll(() => server.choices.length).toBe(1);
    server.choices[0]?.fail(refuse());
    await expect.element(failure()).toBeVisible();
    window.dispatchEvent(new Event("online"));
    await settle(200);
    expect(reads()).toBe(0);
    expect(alerts()).toHaveLength(1);
  });

  it("opens the company when the read has failed, and the one on the tab's return finds it there: the other tabs hear of it once", async () => {
    const { server, location, heard, reads } = await open("Välj företag, from another company");
    const read = await loseAnswer(server, "Välj företag, from another company");
    read.reject(NO_ANSWER["a network failure"]());
    await settle();
    await expect.element(retry()).toBeVisible();
    window.dispatchEvent(new Event("focus"));
    await worksInB(location);
    expect(reads()).toBe(2);
    expect(heard).toEqual([{ news: "company" }]);
  });

  it("opens the company on Startsida when the read has failed, Försök igen is refused with a 429, and the read on the tab's return finds it there: the other tabs hear of it once", async () => {
    const { server, location, heard, reads } = await open("Välj företag, from another company");
    const read = await loseAnswer(server, "Välj företag, from another company");
    read.reject(NO_ANSWER["a network failure"]());
    await settle();
    await retry().click();
    await expect.poll(() => server.choices.length).toBe(2);
    server.choices[1]?.fail(TOO_MANY());
    await expect.element(failure()).toHaveTextContent(t("problem.too-many-requests"));
    await settle();
    // A 429 brings no read of its own.
    expect(reads()).toBe(1);
    window.dispatchEvent(new Event("focus"));
    await worksInB(location);
    expect(reads()).toBe(2);
    expect(heard).toEqual([{ news: "company" }]);
  });

  it("reads again when the browser is online again after a choice that failed offline, once, also when the tab came back meanwhile", async () => {
    const { server, location, heard, reads } = await open("the switcher");
    await choose("the switcher", COMPANY_B);
    await expect.poll(() => server.choices.length).toBe(1);
    goOffline();
    server.getSession.mockImplementation(() => Promise.reject(dropped()));
    server.choices[0]?.take();
    server.choices[0]?.fail(dropped());
    await settle();
    window.dispatchEvent(new Event("focus"));
    await settle();
    // The bar says it, and the tab stays in the old company.
    expect(alerts()).toEqual([]);
    await expect.element(switcherOf(COMPANY)).toBeInTheDocument();
    server.getSession.mockImplementation(() => Promise.resolve(server.now()));
    const before = reads();
    goOnline();
    await worksInB(location);
    expect(reads()).toBe(before + 1);
    expect(heard).toEqual([{ news: "company" }]);
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(reads()).toBe(before + 1);
  });

  it.each(["this tab's logout", "another tab's logout and sign-in"] as const)("tells the choice nothing after %s, though the session works in its company then", async (how) => {
    const { server, location, heard, other, reads } = await open("Välj företag, from another company");
    const read = await loseAnswer(server, "Välj företag, from another company");
    if (how === "this tab's logout") {
      await page.getByRole("button", { name: t("session.logout") }).click();
      await expect.poll(location).toBe("/login");
      read.resolve(server.now());
      await settle();
      expect(location()).toBe("/login");
      expect(heard).toEqual([{ news: "signed-out" }]);
      // Nothing waits for the network either.
      const before = reads();
      window.dispatchEvent(new Event("online"));
      await settle();
      expect(reads()).toBe(before);
    } else {
      other.postMessage({ news: "signed-out" });
      other.postMessage({ news: "signed-in" });
      await settle();
      read.resolve(server.now());
      // The tab takes the new session's company, and stays on the page.
      await expect.poll(reads).toBe(2);
      await settle();
      expect(location()).toBe("/companies");
      expect(alerts()).toEqual([]);
      expect(heard).toEqual([]);
    }
  });

  it("shows the login page when the read finds that the session has ended", async () => {
    const { server, location } = await open("the switcher");
    const read = await loseAnswer(server, "the switcher");
    read.reject(SIGNED_OUT());
    await expect.poll(location).toBe("/login");
  });
});

describe("two choices of the same company at once, from the switcher and then from Välj företag, of which one or both got no answer (#208)", () => {
  /** B in the switcher, and then B on Välj företag: both run. */
  async function chooseBTwice(server: Server, location: () => string) {
    await choose("the switcher", COMPANY_B);
    await popover().getByRole("link", { name: t("companies.all") }).click();
    await expect.poll(location).toBe("/companies");
    await choose("Välj företag, from another company", COMPANY_B);
    await expect.poll(() => server.choices.length).toBe(2);
    expect(server.choices[1]?.key).not.toBe(server.choices[0]?.key);
  }

  it.each([
    ["the later one fails first", ["later", "earlier"]],
    ["the earlier one fails first", ["earlier", "later"]],
  ] as const)("opens the company on Startsida, as the later one does, with one read, and tells the other tabs once: %s", async (_case, order) => {
    const { server, location, heard, reads } = await open("the switcher");
    await chooseBTwice(server, location);
    server.choices[0]?.take();
    for (const which of order) {
      expect(reads()).toBe(0);
      server.choices[which === "earlier" ? 0 : 1]?.fail(FAILED());
      await settle();
    }
    await worksInB(location);
    expect(reads()).toBe(1);
    expect(heard).toEqual([{ news: "company" }]);
  });

  it("opens the company on Startsida when the later one gets no answer and the earlier one's answer comes after it, and tells the other tabs of each", async () => {
    const { server, location, heard, reads } = await open("the switcher");
    await chooseBTwice(server, location);
    server.choices[1]?.fail(FAILED());
    await expect.element(failure()).toBeVisible();
    server.choices[0]?.take();
    server.choices[0]?.answer();
    await worksInB(location);
    expect(reads()).toBe(1);
    expect(heard).toEqual([{ news: "company" }, { news: "company" }]);
  });

  it("opens the company on Startsida when the earlier one's answer comes first and the later one gets none, and tells the other tabs at that answer and after the read", async () => {
    const { server, location, heard, reads } = await open("the switcher");
    await chooseBTwice(server, location);
    server.choices[0]?.take();
    server.choices[0]?.answer();
    await settle();
    // The later one still runs, so the tab waits for it. The other tabs do not.
    expect(location()).toBe("/companies");
    expect(heard).toEqual([{ news: "company" }]);
    server.choices[1]?.fail(FAILED());
    await worksInB(location);
    expect(reads()).toBe(1);
    expect(heard).toEqual([{ news: "company" }, { news: "company" }]);
  });

  it("tells the other tabs the idle time that the read finds, and then the news, when the earlier one was answered with an older idle time", async () => {
    const { server, location, messages } = await open("the switcher");
    await chooseBTwice(server, location);
    server.choices[0]?.take();
    server.choices[0]?.answer();
    await expect.poll(() => messages).toEqual([{ idleTimeout: SESSION.idleTimeout }, { news: "company" }]);
    server.changeIdleTime(60);
    server.choices[1]?.fail(FAILED());
    await worksInB(location);
    expect(messages.slice(2)).toEqual([{ idleTimeout: 60 }, { news: "company" }]);
  });

  it("shows the failure of a choice made while the read behind both runs in the company that it finds, since the later one still waits for it", async () => {
    const { server, location, reads } = await open("the switcher");
    await chooseBTwice(server, location);
    server.choices[1]?.fail(FAILED());
    await expect.element(failure()).toBeVisible();
    server.choices[0]?.take();
    const read = server.holdRead();
    server.choices[0]?.answer();
    await expect.poll(reads).toBe(1);
    await choose("Välj företag, from another company", COMPANY_C);
    await expect.poll(() => server.choices.length).toBe(3);
    server.choices[2]?.fail(NOT_AVAILABLE());
    await expect.element(failure()).toHaveTextContent(t("companies.not-available"));
    const [before] = alerts();
    // The read began before that choice, so it is made again.
    read.resolve(server.now());
    await expect.poll(() => before?.isConnected).toBe(false);
    await expect.element(failure()).toHaveTextContent(t("companies.not-available"));
    await settle();
    expect(reads()).toBe(2);
    expect(alerts()).toHaveLength(1);
  });

  it("shows the failure of a choice made after one of the two was answered in the company that the other one, which still runs, brings", async () => {
    const { server, location } = await open("Välj företag, from another company");
    await choose("Välj företag, from another company", COMPANY_B);
    await expect.poll(() => server.choices.length).toBe(1);
    await page.getByRole("link", { name: t("user-menu.nortfox-id"), exact: true }).click();
    await page.getByRole("link", { name: `Tillbaka till ${COMPANY.name}`, exact: true }).click();
    await choose("the switcher", COMPANY_B);
    await expect.poll(() => server.choices.length).toBe(2);
    await popover().getByRole("link", { name: t("companies.all") }).click();
    await expect.poll(location).toBe("/companies");
    await choose("Välj företag, from another company", COMPANY_C);
    await expect.poll(() => server.choices.length).toBe(3);
    server.choices[1]?.take();
    server.choices[1]?.answer();
    server.choices[2]?.fail(NOT_AVAILABLE());
    await expect.element(failure()).toHaveTextContent(t("companies.not-available"));
    await choose("Välj företag, from another company", COMPANY_C);
    await expect.poll(() => server.choices.length).toBe(4);
    server.choices[3]?.fail(NOT_AVAILABLE());
    await settle();
    const [before] = alerts();
    server.choices[0]?.answer();
    await expect.poll(() => before?.isConnected).toBe(false);
    await expect.element(failure()).toHaveTextContent(t("companies.not-available"));
    await settle();
    expect(alerts()).toHaveLength(1);
  });

  it.each([
    ["the session has worked there since", false],
    ["another tab has chosen another company since", true],
  ] as const)("stays in the company that the later one's answer opened when the earlier one gets no answer after it, and tells the other tabs again: %s", async (_what, moved) => {
    const { server, location, heard, other, reads } = await open("the switcher");
    await chooseBTwice(server, location);
    server.choices[1]?.take();
    server.choices[1]?.answer();
    await worksInB(location);
    expect(heard).toEqual([{ news: "company" }]);
    if (moved) {
      // The server takes the earlier one only after the other tab's choice. This tab has not read the session meanwhile, since that one still runs.
      server.move(COMPANY);
      other.postMessage({ news: "company" });
      await settle();
      server.choices[0]?.take();
    }
    server.choices[0]?.fail(NO_ANSWER["no answer in 30 seconds"]());
    await expect.poll(reads).toBe(1);
    await worksInB(location);
    expect(reads()).toBe(1);
    expect(heard).toEqual([{ news: "company" }, { news: "company" }]);
  });

  it("goes back to the company, and tells the other tabs again, when the server took the earlier one after a third choice, of another company, that they have heard of since", async () => {
    const { server, location, heard } = await open("the switcher");
    await chooseBTwice(server, location);
    server.choices[1]?.take();
    server.choices[1]?.answer();
    await worksInB(location);
    await openSwitcher(COMPANY_B);
    await popover().getByRole("option", { name: starting(COMPANY_C) }).click();
    await expect.poll(() => server.choices.length).toBe(3);
    server.choices[2]?.take();
    server.choices[2]?.answer();
    await expect.element(switcherOf(COMPANY_C)).toBeVisible();
    await settle();
    expect(heard).toEqual([{ news: "company" }, { news: "company" }]);
    server.choices[0]?.take();
    server.choices[0]?.fail(NO_ANSWER["no answer in 30 seconds"]());
    await worksInB(location);
    expect(heard).toEqual([{ news: "company" }, { news: "company" }, { news: "company" }]);
  });

  it("tells the other tabs again of a later choice of the company that the tab works in, whose answer does not come: the server took the person's permissions anew", async () => {
    const { server, location, heard, reads } = await open("the switcher");
    await choose("the switcher", COMPANY_B);
    await expect.poll(() => server.choices.length).toBe(1);
    server.choices[0]?.take();
    server.choices[0]?.answer();
    await worksInB(location);
    await openSwitcher(COMPANY_B);
    await popover().getByRole("option", { name: starting(COMPANY_B) }).click();
    await expect.poll(() => server.choices.length).toBe(2);
    server.choices[1]?.fail(FAILED());
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    await worksInB(location);
    expect(reads()).toBe(1);
    expect(heard).toEqual([{ news: "company" }, { news: "company" }]);
  });
});

describe("two choices of the same company, of which one was answered and told, and one got no answer, with another company between them: the browser's other tab follows the server to the first company again (#208)", () => {
  const news = { news: "company" };

  it("when the third choice, of the company between, got no answer either, and the server took the first one last", async () => {
    const { server, location } = await open("the switcher");
    await choose("the switcher", COMPANY_B);
    await toPicker(location);
    await chooseOnPicker(server, COMPANY_B);
    server.choices[1]?.take();
    server.choices[1]?.answer();
    await worksInB(location);
    await openSwitcher(COMPANY_B);
    await popover().getByRole("option", { name: starting(COMPANY_C) }).click();
    await expect.poll(() => server.choices.length).toBe(3);
    server.choices[2]?.take();
    server.choices[2]?.fail(NO_ANSWER["no answer in 30 seconds"]());
    // The other tab opens now, so it reads the session in C.
    const other = await openOtherTab(server);
    expect(other()).toBe(COMPANY_C.name);
    server.choices[0]?.take();
    server.choices[0]?.fail(NO_ANSWER["no answer in 30 seconds"]());
    await expect.poll(other, { timeout: SLOW_MS }).toBe(COMPANY_B.name);
    await expect.element(switcherOf(COMPANY_B)).toBeInTheDocument();
  });

  it("when the first one had got no answer before the second one's came, which the tab dropped, and the server took the first one last, after a third choice, of the company between, that got no answer either", async () => {
    const { server, location } = await open("the switcher");
    await choose("the switcher", COMPANY_B);
    await expect.poll(() => server.choices.length).toBe(1);
    server.holdRead().reject(FAILED());
    server.choices[0]?.fail(NO_ANSWER["no answer in 30 seconds"]());
    await expect.element(failure()).toBeVisible();
    await settle();
    await toPicker(location);
    const second = await chooseOnPicker(server, COMPANY_B);
    await toStart(COMPANY);
    await choose("the switcher", COMPANY_C);
    await expect.poll(() => server.choices.length).toBe(3);
    second?.take();
    second?.answer();
    await settle();
    server.choices[2]?.take();
    const other = await openOtherTab(server);
    expect(other()).toBe(COMPANY_C.name);
    server.choices[0]?.take();
    server.choices[2]?.fail(NO_ANSWER["no answer in 30 seconds"]());
    await expect.element(switcherOf(COMPANY_B)).toBeInTheDocument();
    await expect.poll(other, { timeout: SLOW_MS }).toBe(COMPANY_B.name);
  });

  it.each(["before", "after"] as const)("when the other tab chose the company between, and its news came before the first one's answer, %s the second one was made", async (when) => {
    const { server, location, other: channel } = await open("the switcher");
    const other = await openOtherTab(server);
    await choose("the switcher", COMPANY_B);
    await toPicker(location);
    if (when === "after") {
      await chooseOnPicker(server, COMPANY_B);
    }
    server.choices[0]?.take();
    server.move(COMPANY_C);
    channel.postMessage(news);
    await expect.poll(other, { timeout: SLOW_MS }).toBe(COMPANY_C.name);
    if (when === "before") {
      await chooseOnPicker(server, COMPANY_B);
    }
    server.choices[0]?.answer();
    await settle();
    expect(other()).toBe(COMPANY_C.name);
    server.choices[1]?.take();
    server.choices[1]?.fail(FAILED());
    await worksInB(location);
    await expect.poll(other, { timeout: SLOW_MS }).toBe(COMPANY_B.name);
  });

  it("when this tab chose the company between, whose answer came before the first one's", async () => {
    const { server, location } = await open("the switcher");
    const other = await openOtherTab(server);
    await choose("the switcher", COMPANY_B);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    await choose("the switcher", COMPANY_C);
    await toPicker(location);
    await chooseOnPicker(server, COMPANY_B);
    server.choices[0]?.take();
    server.choices[1]?.take();
    server.choices[1]?.answer();
    await expect.poll(other, { timeout: SLOW_MS }).toBe(COMPANY_C.name);
    server.choices[0]?.answer();
    await settle();
    expect(other()).toBe(COMPANY_C.name);
    server.choices[2]?.take();
    server.choices[2]?.fail(FAILED());
    await worksInB(location);
    await expect.poll(other, { timeout: SLOW_MS }).toBe(COMPANY_B.name);
  });
});

describe("a choice of company that got no answer, once the reads behind the tab's choices have answered: it brings no later choice's failure to its company (#208)", () => {
  /** B, which gets no answer; the read behind it says A. */
  async function loseB(server: Server) {
    await choose("the switcher", COMPANY_B);
    await expect.poll(() => server.choices.length).toBe(1);
    server.choices[0]?.fail(FAILED());
    await expect.element(failure()).toBeVisible();
    await settle();
  }

  /** The next choice in the switcher that is open, or that the test opens. */
  async function chooseNext(server: Server, company: Company) {
    const made = server.choices.length;
    await popover().getByRole("option", { name: starting(company) }).click();
    await expect.poll(() => server.choices.length).toBe(made + 1);
    return server.choices[made];
  }

  /** A choice in the switcher of COMPANY's frame, which the test opens first. */
  async function openAndChoose(server: Server, company: Company) {
    await openSwitcher(COMPANY);
    return chooseNext(server, company);
  }

  /** Another tab chooses a company, and this one follows. */
  function chooseElsewhere(server: Server, other: BroadcastChannel, company: Company) {
    server.move(company);
    other.postMessage({ news: "company" });
  }

  /** The tab works in B, whose switcher shows no failure. */
  async function showsNoFailureInB() {
    await expect.element(switcherOf(COMPANY_B)).toBeVisible();
    await settle();
    await openSwitcher(COMPANY_B);
    expect(alerts()).toEqual([]);
  }

  it.each(["the switcher", "Välj företag"] as const)("also when that choice got no answer either, and another tab then chooses the company: a list in %s", async (list) => {
    const { server, location, other, reads } = await open("the switcher");
    await loseB(server);
    if (list === "the switcher") {
      const chosen = await chooseNext(server, COMPANY_C);
      chosen?.fail(FAILED());
    } else {
      await popover().getByRole("link", { name: t("companies.all") }).click();
      await expect.poll(location).toBe("/companies");
      await choose("Välj företag, from another company", COMPANY_C);
      await expect.poll(() => server.choices.length).toBe(2);
      server.choices[1]?.fail(FAILED());
    }
    await expect.poll(reads).toBe(2);
    await expect.element(failure()).toBeVisible();
    await settle();
    const heardAlerts = said();
    chooseElsewhere(server, other, COMPANY_B);
    if (list === "the switcher") {
      await showsNoFailureInB();
    } else {
      await expect.poll(alerts).toEqual([]);
      await expect.element(all().getByRole("button", { name: starting(COMPANY_C) })).toBeVisible();
      await settle();
      expect(alerts()).toEqual([]);
    }
    expect(heardAlerts).toEqual([]);
  });

  it.each(["the server refuses that choice", "that choice gets no answer, and the read behind it finds the company that another tab has chosen"] as const)("also when the person has worked on in other companies since, and %s", async (end) => {
    const { server, other } = await open("the switcher");
    await loseB(server);
    const toC = await chooseNext(server, COMPANY_C);
    toC?.take();
    toC?.answer();
    await expect.element(switcherOf(COMPANY_C)).toBeVisible();
    await openSwitcher(COMPANY_C);
    const toA = await chooseNext(server, COMPANY);
    toA?.take();
    toA?.answer();
    await expect.element(switcherOf(COMPANY)).toBeVisible();
    await openSwitcher(COMPANY);
    const last = await chooseNext(server, COMPANY_C);
    if (end === "the server refuses that choice") {
      last?.fail(NOT_AVAILABLE());
      await expect.element(failure()).toHaveTextContent(t("companies.not-available"));
      await userEvent.keyboard("{Escape}");
      chooseElsewhere(server, other, COMPANY_B);
    } else {
      server.move(COMPANY_B);
      last?.fail(FAILED());
    }
    await showsNoFailureInB();
  });

  it("also once it has brought one: the next choice's failure stays behind when another tab chooses the company again", async () => {
    const { server, other } = await open("the switcher");
    await loseB(server);
    // The server takes B only now, so the read behind C finds it, and C's failure comes with the move.
    server.choices[0]?.take();
    const late = await chooseNext(server, COMPANY_C);
    late?.fail(FAILED());
    await expect.element(switcherOf(COMPANY_B)).toBeVisible();
    await settle();
    await openSwitcher(COMPANY_B);
    await expect.element(popover().getByRole("alert")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    chooseElsewhere(server, other, COMPANY);
    await expect.element(switcherOf(COMPANY)).toBeVisible();
    await settle();
    await openSwitcher(COMPANY);
    const refused = await chooseNext(server, COMPANY_C);
    refused?.fail(NOT_AVAILABLE());
    await expect.element(failure()).toHaveTextContent(t("companies.not-available"));
    await userEvent.keyboard("{Escape}");
    chooseElsewhere(server, other, COMPANY_B);
    await showsNoFailureInB();
  });

  it.each(["is refused, and the tab's return finds the company", "is answered while that choice runs"] as const)("also once a second try has brought one, which %s: the next choice's failure stays behind when another tab chooses the company again", async (end) => {
    const { server, other } = await open("the switcher");
    // The server took B, and the read behind it fails, so B's first try has not heard of it.
    const read = await loseAnswer(server, "the switcher");
    read.reject(FAILED());
    await settle();
    await retry().click();
    await expect.poll(() => server.choices.length).toBe(2);
    if (end === "is answered while that choice runs") {
      await userEvent.keyboard("{Escape}");
      await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
      await openSwitcher(COMPANY);
      const chosen = await chooseNext(server, COMPANY_C);
      server.choices[1]?.answer();
      await settle();
      chosen?.fail(NOT_AVAILABLE());
    } else {
      server.choices[1]?.fail(TOO_MANY());
      await expect.element(failure()).toHaveTextContent(t("problem.too-many-requests"));
      const chosen = await chooseNext(server, COMPANY_C);
      chosen?.fail(NOT_AVAILABLE());
      await expect.element(failure()).toHaveTextContent(t("companies.not-available"));
      await userEvent.keyboard("{Escape}");
      window.dispatchEvent(new Event("focus"));
    }
    // The move is B's, so C's failure comes with it, this once.
    await expect.element(switcherOf(COMPANY_B)).toBeVisible();
    await settle();
    await openSwitcher(COMPANY_B);
    await expect.element(popover().getByRole("alert")).toHaveTextContent(t("companies.not-available"));
    await userEvent.keyboard("{Escape}");
    chooseElsewhere(server, other, COMPANY);
    await expect.element(switcherOf(COMPANY)).toBeVisible();
    await settle();
    await openSwitcher(COMPANY);
    const refused = await chooseNext(server, COMPANY_C);
    refused?.fail(NOT_AVAILABLE());
    await expect.element(failure()).toHaveTextContent(t("companies.not-available"));
    await userEvent.keyboard("{Escape}");
    chooseElsewhere(server, other, COMPANY_B);
    await showsNoFailureInB();
  });

  it("also when the server has answered a choice of a third company meanwhile, from which another tab then moved the session back", async () => {
    const { server, other, reads } = await open("the switcher");
    const toC = await openAndChoose(server, COMPANY_C);
    server.holdRead().reject(FAILED());
    toC?.fail(FAILED());
    await expect.element(failure()).toBeVisible();
    await settle();
    // B, and then the frame's own company from the switcher opened again, while B runs.
    const toB = await chooseNext(server, COMPANY_B);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    const last = await openAndChoose(server, COMPANY);
    toB?.take();
    toB?.answer();
    await settle();
    server.move(COMPANY);
    last?.fail(TOO_MANY());
    await expect.element(failure()).toHaveTextContent(t("problem.too-many-requests"));
    await expect.poll(reads).toBe(2);
    await settle();
    await userEvent.keyboard("{Escape}");
    chooseElsewhere(server, other, COMPANY_C);
    await expect.element(switcherOf(COMPANY_C)).toBeVisible();
    await settle();
    await switcherOf(COMPANY_C).click();
    await expect.element(popover().getByRole("option", { name: starting(COMPANY_B) })).toBeVisible();
    expect(alerts()).toEqual([]);
  });

  it.each(["before that choice started", "while that choice ran"] as const)("nor does one that the server refused %s, when the read behind that choice finds its company, which another tab has chosen", async (when) => {
    const { server } = await open("the switcher");
    await choose("the switcher", COMPANY_B);
    await expect.poll(() => server.choices.length).toBe(1);
    if (when === "before that choice started") {
      server.choices[0]?.fail(NOT_AVAILABLE());
      await expect.element(failure()).toBeVisible();
    } else {
      await userEvent.keyboard("{Escape}");
      await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
      await openSwitcher(COMPANY);
    }
    const chosen = await chooseNext(server, COMPANY_C);
    if (when === "while that choice ran") {
      server.choices[0]?.fail(NOT_AVAILABLE());
      await settle();
    }
    server.move(COMPANY_B);
    chosen?.fail(FAILED());
    await showsNoFailureInB();
  });

  it.each([
    ["before that choice was refused", false],
    ["after that choice was refused", true],
  ] as const)("also when its read answered %s", async (_when, late) => {
    const { server, other, reads } = await open("the switcher");
    await choose("the switcher", COMPANY_B);
    await expect.poll(() => server.choices.length).toBe(1);
    const read = server.holdRead();
    server.choices[0]?.fail(FAILED());
    await expect.element(failure()).toBeVisible();
    if (!late) {
      read.resolve(server.now());
      await settle();
    }
    const chosen = await chooseNext(server, COMPANY_C);
    chosen?.fail(NOT_AVAILABLE());
    await expect.element(failure()).toHaveTextContent(t("companies.not-available"));
    if (late) {
      // The read began before that choice, so it is made again, and says A.
      read.resolve(server.now());
      await expect.poll(reads).toBe(2);
    }
    await settle();
    await userEvent.keyboard("{Escape}");
    chooseElsewhere(server, other, COMPANY_B);
    await showsNoFailureInB();
  });

  it("also when Försök igen was refused, and the read that both tries waited for says the old company", async () => {
    const { server, other } = await open("the switcher");
    await choose("the switcher", COMPANY_B);
    await expect.poll(() => server.choices.length).toBe(1);
    const read = server.holdRead();
    server.choices[0]?.fail(FAILED());
    await expect.element(failure()).toBeVisible();
    read.reject(FAILED());
    await settle();
    await retry().click();
    await expect.poll(() => server.choices.length).toBe(2);
    server.choices[1]?.fail(TOO_MANY());
    await expect.element(failure()).toHaveTextContent(t("problem.too-many-requests"));
    window.dispatchEvent(new Event("focus"));
    await settle();
    const chosen = await chooseNext(server, COMPANY_C);
    chosen?.fail(NOT_AVAILABLE());
    await expect.element(failure()).toHaveTextContent(t("companies.not-available"));
    await userEvent.keyboard("{Escape}");
    chooseElsewhere(server, other, COMPANY_B);
    await showsNoFailureInB();
  });

  it.each(["when the read behind both finds it there", "when another tab has moved the session back before that read, and then chooses it again"] as const)("nor the refusal of a choice made between its two tries, once the server has answered the second one, whose answer a later choice made the tab drop: %s", async (when) => {
    const { server, location, other, reads } = await open("the switcher");
    await choose("the switcher", COMPANY_B);
    await expect.poll(() => server.choices.length).toBe(1);
    server.holdRead().reject(FAILED());
    server.choices[0]?.fail(FAILED());
    await expect.element(failure()).toBeVisible();
    await settle();
    const refused = await chooseNext(server, COMPANY_C);
    refused?.fail(NOT_AVAILABLE());
    await expect.element(failure()).toHaveTextContent(t("companies.not-available"));
    await toPicker(location);
    const second = await chooseOnPicker(server, COMPANY_B);
    // A new page of the picker, where the person chooses C while B's second try runs; and then the frame, whose switcher keeps the refusal.
    await toStart(COMPANY);
    await openSwitcher(COMPANY);
    await toPicker(location);
    const last = await chooseOnPicker(server, COMPANY_C);
    await toStart(COMPANY);
    second?.take();
    second?.answer();
    await settle();
    if (when !== "when the read behind both finds it there") {
      server.move(COMPANY);
    }
    last?.fail(FAILED());
    await expect.poll(reads).toBe(2);
    await settle();
    if (when !== "when the read behind both finds it there") {
      chooseElsewhere(server, other, COMPANY_B);
    }
    await showsNoFailureInB();
  });

  it("nor another choice with no answer, made between its two tries, when the server has answered the second one, whose answer a later choice made the tab drop, and the read behind them all finds it there", async () => {
    const { server, location } = await open("the switcher");
    await choose("the switcher", COMPANY_B);
    await expect.poll(() => server.choices.length).toBe(1);
    server.holdRead().reject(FAILED());
    server.choices[0]?.fail(FAILED());
    await expect.element(failure()).toBeVisible();
    await settle();
    const between = await chooseNext(server, COMPANY_C);
    server.holdRead().reject(FAILED());
    between?.fail(FAILED());
    await expect.element(failure()).toBeVisible();
    await settle();
    await toPicker(location);
    const second = await chooseOnPicker(server, COMPANY_B);
    await toStart(COMPANY);
    await openSwitcher(COMPANY);
    await toPicker(location);
    const last = await chooseOnPicker(server, COMPANY);
    await toStart(COMPANY);
    second?.take();
    second?.answer();
    await settle();
    last?.fail(NOT_AVAILABLE());
    await showsNoFailureInB();
  });

  it.each(["the server has taken another choice since", "its own second try got no answer either, and the read finds it there"] as const)("nor another choice with no answer, made after it, when no read has answered since that one, and %s", async (what) => {
    const { server, location, other } = await open("the switcher");
    await loseB(server);
    const between = await chooseNext(server, COMPANY_C);
    server.holdRead().reject(FAILED());
    between?.fail(FAILED());
    await expect.element(failure()).toBeVisible();
    await settle();
    await toPicker(location);
    const last = await chooseOnPicker(server, what === "the server has taken another choice since" ? COMPANY : COMPANY_B);
    last?.take();
    if (what === "the server has taken another choice since") {
      last?.answer();
      await expect.poll(location, { timeout: SLOW_MS }).toBe("/");
      await expect.element(switcherOf(COMPANY)).toBeVisible();
      await settle();
      chooseElsewhere(server, other, COMPANY_B);
    } else {
      last?.fail(FAILED());
      await worksInB(location);
    }
    await showsNoFailureInB();
  });

  it("nor does one that the server answered, but whose answer a later choice made the tab drop, once the read behind both has found the company that another tab has chosen meanwhile", async () => {
    const { server, other, reads } = await open("the switcher");
    const toB = await openAndChoose(server, COMPANY_B);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    const toC = await openAndChoose(server, COMPANY_C);
    toB?.take();
    toB?.answer();
    await settle();
    server.move(COMPANY);
    toC?.fail(NOT_AVAILABLE());
    await expect.element(failure()).toHaveTextContent(t("companies.not-available"));
    await expect.poll(reads).toBe(1);
    await settle();
    await userEvent.keyboard("{Escape}");
    chooseElsewhere(server, other, COMPANY_B);
    await showsNoFailureInB();
  });

  it.each(["before", "after"] as const)("nor an older refusal, which came %s its read answered, when the read behind a later choice, in the other list, finds its company", async (when) => {
    const { server, location, reads } = await open("the switcher");
    await choose("the switcher", COMPANY_B);
    await expect.poll(() => server.choices.length).toBe(1);
    const read = server.holdRead();
    server.choices[0]?.fail(FAILED());
    await expect.element(failure()).toBeVisible();
    if (when === "after") {
      read.resolve(server.now());
      await settle();
    }
    const refused = await chooseNext(server, COMPANY_C);
    refused?.fail(NOT_AVAILABLE());
    await expect.element(failure()).toHaveTextContent(t("companies.not-available"));
    if (when === "before") {
      // The read began before that choice, so it is made again.
      read.resolve(server.now());
      await expect.poll(reads).toBe(2);
      await settle();
    }
    await toPicker(location);
    const last = await chooseOnPicker(server, COMPANY);
    await toStart(COMPANY);
    server.move(COMPANY_B);
    last?.fail(FAILED());
    await showsNoFailureInB();
  });
});

describe("two choices of company at once, of which one got no answer (#208)", () => {
  /** B in the switcher, which runs, and then C from the switcher opened again. */
  async function chooseBThenC(server: Server) {
    await choose("the switcher", COMPANY_B);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    await choose("the switcher", COMPANY_C);
    await expect.poll(() => server.choices.length).toBe(2);
  }

  /** The tab works in B, and its switcher shows C's failure. */
  async function showsCsFailureInB() {
    await expect.element(switcherOf(COMPANY_B)).toBeVisible();
    await settle();
    await openSwitcher(COMPANY_B);
    await expect.element(popover().getByRole("alert")).toBeVisible();
  }

  it.each([
    ["B gets no answer, then C is refused", ["B", "C"]],
    ["C is refused, then B gets no answer", ["C", "B"]],
  ] as const)("opens the earlier one's company, which the server took, with the later one's refusal, and tells the other tabs once: %s", async (_case, order) => {
    const { server, heard } = await open("the switcher");
    await chooseBThenC(server);
    server.choices[0]?.take();
    for (const which of order) {
      server.choices[which === "B" ? 0 : 1]?.fail(which === "B" ? FAILED() : NOT_AVAILABLE());
      await settle();
    }
    await showsCsFailureInB();
    await expect.element(popover().getByRole("alert")).toHaveTextContent(t("companies.not-available"));
    expect(heard).toEqual([{ news: "company" }]);
  });

  it("opens the later one's company, which the server took last, with no failure of either", async () => {
    const { server, location, heard } = await open("the switcher");
    await chooseBThenC(server);
    server.choices[0]?.fail(FAILED());
    server.choices[1]?.take();
    server.choices[1]?.fail(FAILED());
    await expect.element(switcherOf(COMPANY_C)).toBeVisible();
    await expect.poll(location).toBe("/");
    await settle();
    expect(page.getByRole("dialog").elements()).toEqual([]);
    await switcherOf(COMPANY_C).click();
    await expect.element(popover().getByRole("option", { name: starting(COMPANY_B) })).toBeVisible();
    expect(alerts()).toEqual([]);
    expect(heard).toEqual([{ news: "company" }]);
  });

  it.each(["the earlier one's only try", "the earlier one's second try, whose first got no answer"] as const)("shows the failure of Försök igen on the later one in the earlier one's company, also when the person pressed it after the answer to the earlier one and before that of the read behind both: %s", async (what) => {
    const { server } = await open("the switcher");
    await choose("the switcher", COMPANY_B);
    await expect.poll(() => server.choices.length).toBe(1);
    if (what !== "the earlier one's only try") {
      server.holdRead().reject(FAILED());
      server.choices[0]?.fail(FAILED());
      await expect.element(failure()).toBeVisible();
      await settle();
      await retry().click();
      await expect.poll(() => server.choices.length).toBe(2);
    }
    const toB = server.choices.at(-1);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    await choose("the switcher", COMPANY_C);
    await expect.poll(() => server.choices.at(-1)?.company).toBe(COMPANY_C.name);
    const made = server.choices.length;
    toB?.take();
    toB?.answer();
    await settle();
    const read = server.holdRead();
    server.choices.at(-1)?.fail(FAILED());
    await expect.element(failure()).toBeVisible();
    await retry().click();
    await expect.poll(() => server.choices.length).toBe(made + 1);
    server.choices.at(-1)?.fail(NOT_AVAILABLE());
    await expect.element(failure()).toHaveTextContent(t("companies.not-available"));
    // The read began before that try, so it is made again.
    read.resolve(server.now());
    await showsCsFailureInB();
    await expect.element(popover().getByRole("alert")).toHaveTextContent(t("companies.not-available"));
  });

  it("shows the later one's failure in the company of an earlier one that still ran when the server took a choice between them, and that the server took last", async () => {
    const { server } = await open("the switcher");
    await choose("the switcher", COMPANY_B);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    await choose("the switcher", COMPANY);
    await expect.poll(() => server.choices.length).toBe(2);
    server.choices[1]?.take();
    server.choices[1]?.answer();
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    await choose("the switcher", COMPANY_C);
    await expect.poll(() => server.choices.length).toBe(3);
    server.choices[2]?.fail(NOT_AVAILABLE());
    await expect.element(failure()).toHaveTextContent(t("companies.not-available"));
    server.choices[0]?.take();
    server.choices[0]?.answer();
    await showsCsFailureInB();
    await expect.element(popover().getByRole("alert")).toHaveTextContent(t("companies.not-available"));
  });

  it("shows the later one's failure where its own read brings the tab, when the server took the earlier one after that one's read", async () => {
    const { server } = await open("the switcher");
    await choose("the switcher", COMPANY_B);
    await expect.poll(() => server.choices.length).toBe(1);
    server.choices[0]?.fail(NO_ANSWER["no answer in 30 seconds"]());
    await expect.element(failure()).toBeVisible();
    await settle();
    // The read said the old company. The server takes B only now, and then fails C.
    server.choices[0]?.take();
    await popover().getByRole("option", { name: starting(COMPANY_C) }).click();
    await expect.poll(() => server.choices.length).toBe(2);
    server.choices[1]?.fail(FAILED());
    await showsCsFailureInB();
    await popover().getByRole("alert").getByRole("button", { name: t("outside.retry") }).click();
    await expect.poll(() => server.choices.length).toBe(3);
    expect(server.choices[2]?.key).toBe(server.choices[1]?.key);
    expect(server.choices[2]?.company).toBe(COMPANY_C.name);
  });

  it("shows the later one's failure on Välj företag, where its own read brings the tab of a person who had chosen no company yet, when the server took the earlier one after that one's read", async () => {
    const { server, location } = await open("Välj företag, with no company yet");
    await choose("Välj företag, with no company yet", COMPANY_B);
    await expect.poll(() => server.choices.length).toBe(1);
    server.choices[0]?.fail(NO_ANSWER["no answer in 30 seconds"]());
    await expect.element(failure()).toBeVisible();
    await settle();
    server.choices[0]?.take();
    await choose("Välj företag, with no company yet", COMPANY_C);
    await expect.poll(() => server.choices.length).toBe(2);
    const read = server.holdRead();
    server.choices[1]?.fail(FAILED());
    await expect.element(failure()).toBeVisible();
    const [before] = alerts();
    read.resolve(server.now());
    // The page of B is a new one, with C's failure under its row there.
    await expect.poll(() => before?.isConnected).toBe(false);
    await expect.element(failure()).toBeVisible();
    await settle();
    expect(location()).toBe("/companies");
    expect(alerts()).toHaveLength(1);
    await expect.element(all().getByRole("listitem").filter({ hasText: COMPANY_C.name }).getByRole("alert")).toBeVisible();
  });

  it("leaves the later one's failure behind when the person chooses the earlier one's company again, though the server may have taken that choice late", async () => {
    const { server, location } = await open("the switcher");
    await choose("the switcher", COMPANY_B);
    await expect.poll(() => server.choices.length).toBe(1);
    server.choices[0]?.fail(FAILED());
    await expect.element(failure()).toBeVisible();
    await popover().getByRole("option", { name: starting(COMPANY_C) }).click();
    await expect.poll(() => server.choices.length).toBe(2);
    server.choices[1]?.fail(FAILED());
    await settle();
    await popover().getByRole("link", { name: t("companies.all") }).click();
    await expect.poll(location).toBe("/companies");
    await all().getByRole("button", { name: starting(COMPANY_B) }).click();
    await expect.poll(() => server.choices.length).toBe(3);
    server.choices[2]?.take();
    server.choices[2]?.answer();
    await worksInB(location);
    await openSwitcher(COMPANY_B);
    expect(alerts()).toEqual([]);
  });

  it("stays in the later one's company, and tells the other tabs of that one alone, when the read behind the earlier one began before the later one's answer and comes after it", async () => {
    const { server, heard } = await open("the switcher");
    const read = await loseAnswer(server, "the switcher");
    const then = server.now();
    await popover().getByRole("option", { name: starting(COMPANY_C) }).click();
    await expect.poll(() => server.choices.length).toBe(2);
    server.choices[1]?.take();
    server.choices[1]?.answer();
    await expect.element(switcherOf(COMPANY_C)).toBeVisible();
    await settle();
    read.resolve(then);
    await settle(200);
    await expect.element(switcherOf(COMPANY_C)).toBeVisible();
    expect(heard).toEqual([{ news: "company" }]);
  });

  it("opens the earlier one's company, and tells the other tabs of it too, when the server took it after the later one, whose answer they have heard of", async () => {
    const { server, location, heard } = await open("the switcher");
    await chooseBThenC(server);
    server.choices[1]?.take();
    server.choices[1]?.answer();
    await expect.element(switcherOf(COMPANY_C)).toBeVisible();
    await settle();
    expect(heard).toEqual([{ news: "company" }]);
    server.choices[0]?.take();
    server.choices[0]?.fail(NO_ANSWER["no answer in 30 seconds"]());
    await worksInB(location);
    expect(heard).toEqual([{ news: "company" }, { news: "company" }]);
  });

  it("tells nothing of an earlier choice whose company the session does not work in, and leaves its failure behind", async () => {
    const { server, heard } = await open("the switcher");
    await chooseBThenC(server);
    server.choices[0]?.fail(FAILED());
    server.choices[1]?.take();
    server.choices[1]?.answer();
    await expect.element(switcherOf(COMPANY_C)).toBeVisible();
    await settle();
    expect(heard).toEqual([{ news: "company" }]);
    await switcherOf(COMPANY_C).click();
    await expect.element(popover().getByRole("option", { name: starting(COMPANY_B) })).toBeVisible();
    expect(alerts()).toEqual([]);
  });
});
