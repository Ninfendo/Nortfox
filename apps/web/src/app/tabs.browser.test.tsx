// SPDX-License-Identifier: AGPL-3.0-only

// The browser's other tabs (issue #13, T1's cache half; plan 2.1 and D41).
// A tab tells the others of a sign-in, a company choice and a logout on a
// BroadcastChannel, and never hears its own news. A tab that hears one, or
// that gains focus or becomes visible, reads the session again before
// anything else; when the person or the company differs, it drops its
// cache, so nothing of the old company stays. The tab hears news from its
// start: while its first read runs and while the failed look shows too.
// News or a return that comes while a read runs, or while the tab's own
// choice runs, brings one more read after it, and an answer older than the
// tab's own change is dropped, and so is a choice's answer that comes after
// the tab's own logout or the end of its session. A new person in the same
// company drops the cache too. A read whose answer comes while the tab's own
// choice runs is read again once the choice has ended, since the choice may
// fail, and a choice that got no answer brings one read of its own
// (companies/unanswered.browser.test.tsx). A read or a choice that runs while the person's own data changes,
// such as the language, may answer with the person as they were: the read
// is made again as it was asked; the tab keeps the person as it has them
// when it takes the choice's answer, and reads the session after it, so
// neither the change nor another tab's news is lost. A read after news that
// fails, but for a 401, shows the session-failed look. What has to know the
// newest session, such as a save of the appearance, can wait until the reads
// that run have ended. The news holds no data, and anything else on the
// channel is no news: the idle time that another tab read changes the tab's
// own, and nothing more (U1). The browser suite shows two real tabs through Caddy
// (e2e/tabs.spec.ts).

import type { Company, Session } from "@nortfox/client";
import { useQuery } from "@tanstack/react-query";
import { startTransition } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { ANOTHER_IN_COMPANY, COMPANY_B, SESSION, SESSION_IN_B, SESSION_IN_COMPANY, SIGNED_OUT, WHOLE_NAME_ONLY, deferred, fakeClient, refusal } from "../../test/fake-client.ts";
import { renderSession, seenCaches, shownStatus } from "../../test/session-probe.tsx";
import { isNews } from "../../test/tab-news.ts";
import { useChoose, type Chooser } from "../companies/choose.tsx";
import { useSession, type SessionApi } from "./session.tsx";
import { TAB_CHANNEL } from "./tabs.ts";

/** A third company of the same person, where another tab moves the session. */
const COMPANY_C: Company = { id: "2e4a6c8e-0f1b-4d3c-8a5e-7b9d1f3a5c7e", name: "Testbolaget Ny AB", organizationNumber: "556000-0167", databaseNumber: 3 };

const SESSION_IN_C: Session = { ...SESSION, company: COMPANY_C };

/** The person after a change of the language to English, as updateMe answers it. */
const ENGLISH = { ...SESSION.user, language: "en" as const };

/** Another tab of the same browser: its own end of the channel, with the news that it hears, and the idle times. */
function anotherTab() {
  const channel = new BroadcastChannel(TAB_CHANNEL);
  const heard: unknown[] = [];
  const idleTimes: unknown[] = [];
  channel.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
    if (isNews(data)) {
      heard.push(data);
    }
    if (typeof data === "object" && data !== null && "idleTimeout" in data) {
      idleTimes.push(data.idleTimeout);
    }
  });
  return {
    heard,
    idleTimes,
    post: (data: unknown) => {
      channel.postMessage(data);
    },
    close: () => {
      channel.close();
    },
  };
}

let api: SessionApi | undefined;
let choose: Chooser["choose"] | undefined;

/** Gives the test the session's API, and a choice of company as the picker and the switcher make it. */
function Grab() {
  api = useSession();
  choose = useChoose("picker", api.chose).choose;
  return null;
}

/** Data of the session's company, read with a call that the test counts, under a key of the person and the company, as the router keys the frame. */
function CompanyData({ calls }: { readonly calls: string[] }) {
  const { state } = useSession();
  return state.status === "signed-in" ? <CompanyQuery key={`${state.session.user.id}/${state.session.company?.id ?? ""}`} calls={calls} /> : null;
}

function CompanyQuery({ calls }: { readonly calls: string[] }) {
  useQuery({
    queryKey: ["made-up", "company-data"],
    queryFn: () => {
      calls.push("getMe");
      return Promise.resolve({ read: true });
    },
  });
  return null;
}

/** The session's tree, whose getSession gives what `answer` gives, and each call of the client in order. */
async function renderTab(answer: () => Promise<Session>, selectCompany: () => Promise<Session> = () => Promise.reject(new Error("The test chose no company."))) {
  const calls: string[] = [];
  const getSession = vi.fn(() => {
    calls.push("getSession");
    return answer();
  });
  await renderSession(
    fakeClient({ getSession, selectCompany, logout: () => Promise.resolve() }),
    <>
      <Grab />
      <CompanyData calls={calls} />
    </>,
  );
  await expect.poll(shownStatus).not.toBe("loading");
  return { calls, getSession };
}

/** A getSession that answers `first` at once, and each later call through a promise that the test settles, in `held`. */
function heldReads(first: Session) {
  const held: ReturnType<typeof deferred<Session>>[] = [];
  let answered = false;
  const answer = () => {
    if (!answered) {
      answered = true;
      return Promise.resolve(first);
    }
    const one = deferred<Session>();
    held.push(one);
    return one.promise;
  };
  return { answer, held };
}

const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

const shownCompany = () => document.querySelector("output")?.getAttribute("data-status");

describe("the other tabs", () => {
  it("reads the session again on another tab's choice, and a new company drops the cache (T1)", async () => {
    let session = SESSION_IN_COMPANY;
    const { getSession } = await renderTab(() => Promise.resolve(session));
    await expect.poll(shownStatus).toBe("signed-in");
    const first = seenCaches.at(-1);
    await expect.poll(() => first?.getQueryCache().getAll().length).toBe(2);
    session = SESSION_IN_B;
    const other = anotherTab();
    other.post({ news: "company" });
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    await expect.poll(() => seenCaches.at(-1)).not.toBe(first);
    expect(first?.getQueryCache().getAll()).toEqual([]);
    expect(JSON.stringify(seenCaches.at(-1)?.getQueryCache().getAll().map((query) => query.state.data))).toContain(SESSION_IN_B.company?.name);
    expect(api?.state).toEqual({ status: "signed-in", session: SESSION_IN_B });
    other.close();
  });

  it("drops the cache when another tab signs another person in to the same company, and keeps nothing of the first person (T1)", async () => {
    let session = SESSION_IN_COMPANY;
    const { getSession } = await renderTab(() => Promise.resolve(session));
    const first = seenCaches.at(-1);
    await expect.poll(() => first?.getQueryCache().getAll().length).toBe(2);
    session = ANOTHER_IN_COMPANY;
    const other = anotherTab();
    other.post({ news: "signed-in" });
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    await expect.poll(() => seenCaches.at(-1)).not.toBe(first);
    expect(first?.getQueryCache().getAll()).toEqual([]);
    const kept = JSON.stringify(seenCaches.at(-1)?.getQueryCache().getAll().map((query) => [query.queryKey, query.state.data]));
    expect(kept).toContain(ANOTHER_IN_COMPANY.user.id);
    expect(kept).not.toContain(SESSION.user.id);
    expect(api?.state).toEqual({ status: "signed-in", session: ANOTHER_IN_COMPANY });
    other.close();
  });

  it("keeps the cache when the session is the same person in the same company", async () => {
    const { getSession } = await renderTab(() => Promise.resolve(SESSION_IN_COMPANY));
    const first = seenCaches.at(-1);
    const other = anotherTab();
    other.post({ news: "signed-in" });
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    expect(seenCaches.at(-1)).toBe(first);
    other.close();
  });

  it("shows the login page on another tab's logout", async () => {
    let signedIn = true;
    await renderTab(() => (signedIn ? Promise.resolve(SESSION_IN_COMPANY) : Promise.reject(SIGNED_OUT())));
    const first = seenCaches.at(-1);
    signedIn = false;
    const other = anotherTab();
    other.post({ news: "signed-out" });
    await expect.poll(shownStatus).toBe("signed-out");
    expect(first?.getQueryCache().getAll()).toEqual([]);
    other.close();
  });

  it("signs a signed-out tab in when another tab signs in", async () => {
    let signedIn = false;
    await renderTab(() => (signedIn ? Promise.resolve(SESSION) : Promise.reject(SIGNED_OUT())));
    await expect.poll(shownStatus).toBe("signed-out");
    signedIn = true;
    const other = anotherTab();
    other.post({ news: "signed-in" });
    await expect.poll(shownStatus).toBe("signed-in");
    other.close();
  });

  it("reads the session again when the tab gains focus or becomes visible, before any other call", async () => {
    const { calls } = await renderTab(() => Promise.resolve(SESSION_IN_COMPANY));
    await expect.poll(() => calls).toEqual(["getSession", "getMe"]);
    calls.length = 0;
    window.dispatchEvent(new Event("focus"));
    await pause(100);
    expect(calls).toEqual(["getSession"]);
    calls.length = 0;
    // The browser's own event bubbles to the window, where the cache would hear it if it refetched on focus.
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    await pause(100);
    expect(calls).toEqual(["getSession"]);
  });

  it("reads nothing when the tab becomes hidden", async () => {
    const { getSession } = await renderTab(() => Promise.resolve(SESSION_IN_COMPANY));
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(getSession).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });

  it("reads the session once at a time, and once more after a read when the tab came back meanwhile", async () => {
    const { answer, held } = heldReads(SESSION_IN_COMPANY);
    const { getSession } = await renderTab(answer);
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    await pause();
    expect(getSession).toHaveBeenCalledTimes(2);
    held[0]?.resolve(SESSION_IN_COMPANY);
    await expect.poll(() => getSession.mock.calls.length).toBe(3);
    held[1]?.resolve(SESSION_IN_COMPANY);
    await pause();
    expect(getSession).toHaveBeenCalledTimes(3);
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getSession.mock.calls.length).toBe(4);
  });

  it("says that the reads have ended once the last one has, a read that came after it among them, and at once when none runs", async () => {
    const { answer, held } = heldReads(SESSION_IN_COMPANY);
    const { getSession } = await renderTab(answer);
    await api?.readsEnded();
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    const companies: (string | undefined)[] = [];
    const ended = api?.readsEnded().then(() => {
      companies.push(api?.state.status === "signed-in" ? api.state.session.company?.id : undefined);
    });
    held[0]?.resolve(SESSION_IN_COMPANY);
    await expect.poll(() => getSession.mock.calls.length).toBe(3);
    await pause();
    expect(companies).toEqual([]);
    held[1]?.resolve(SESSION_IN_B);
    await ended;
    // The page has the last one's answer by then.
    expect(companies).toEqual([COMPANY_B.id]);
  });

  it.each(["before the choice", "while the choice runs"])("says that the reads have ended only after the one that a choice of company puts off, of a tab that came back %s (#253)", async (when) => {
    const { answer, held } = heldReads(SESSION_IN_COMPANY);
    const choice = deferred<Session>();
    const { getSession } = await renderTab(answer, () => choice.promise);
    if (when === "before the choice") {
      window.dispatchEvent(new Event("focus"));
      await expect.poll(() => getSession.mock.calls.length).toBe(2);
    }
    choose?.(COMPANY_B.id);
    window.dispatchEvent(new Event("focus"));
    let ended = false;
    void api?.readsEnded().then(() => {
      ended = true;
    });
    // The read from before the choice may hold the company from before it, so it is made again after the choice.
    held[0]?.resolve(SESSION_IN_COMPANY);
    await pause();
    expect(ended).toBe(false);
    const before = held.length;
    choice.resolve(SESSION_IN_B);
    await expect.poll(() => held.length).toBe(before + 1);
    await pause();
    expect(ended).toBe(false);
    held.at(-1)?.resolve(SESSION_IN_B);
    await expect.poll(() => ended).toBe(true);
  });

  /**
   * A page in A that takes long to draw, in parts, whose session the server
   * reads as given. `tasks` gets the browser's task of each part: React draws
   * what comes at once in one task, and lets others run between the parts of
   * what comes in a transition.
   */
  async function renderSlowPage(read: Session) {
    let task = 0;
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      task += 1;
      port2.postMessage(null);
    };
    onTestFinished(() => {
      port1.close();
    });
    const tasks: number[] = [];
    function Part() {
      useSession();
      const until = performance.now() + 20;
      while (performance.now() < until);
      tasks.push(task);
      return null;
    }
    function ShownCompany() {
      const { state } = useSession();
      return <p data-testid="shown-company">{state.status === "signed-in" && state.session.company?.name}</p>;
    }
    let answer = SESSION_IN_COMPANY;
    await renderSession(
      fakeClient({ getSession: () => Promise.resolve(answer) }),
      <>
        <Grab />
        <Part />
        <Part />
        <Part />
        <ShownCompany />
      </>,
    );
    const shown = () => document.querySelector("[data-testid=shown-company]")?.textContent;
    await expect.poll(shown).toBe(SESSION_IN_COMPANY.company?.name);
    await pause(100);
    answer = read;
    port2.postMessage(null);
    tasks.length = 0;
    return { shown, tasks };
  }

  it("says that the reads have ended once the page shows the company that the last one found, also when the tab moves there in a transition, as the picker does", async () => {
    const { shown, tasks } = await renderSlowPage(SESSION_IN_B);
    startTransition(() => {
      api?.chose(SESSION_IN_B);
    });
    window.dispatchEvent(new Event("focus"));
    await api?.readsEnded();
    expect(shown()).toBe(COMPANY_B.name);
    expect(new Set(tasks).size).toBeGreaterThan(1);
  });

  it("draws at once what a read says of the company that the page shows", async () => {
    const { tasks } = await renderSlowPage({ ...SESSION_IN_COMPANY, idleTimeout: 60 });
    window.dispatchEvent(new Event("focus"));
    await api?.readsEnded();
    expect(api?.idleTimeout).toBe(60);
    expect(tasks).toHaveLength(3);
    expect(new Set(tasks).size).toBe(1);
  });

  it("reads once more when another tab's news comes while a read runs, and shows the last session (T1)", async () => {
    const { answer, held } = heldReads(SESSION_IN_COMPANY);
    const { getSession } = await renderTab(answer);
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    const other = anotherTab();
    other.post({ news: "company" });
    await pause();
    // The server read the session before the other tab's choice.
    held[0]?.resolve(SESSION_IN_COMPANY);
    await expect.poll(() => getSession.mock.calls.length).toBe(3);
    held[1]?.resolve(SESSION_IN_C);
    await expect.poll(() => api?.state).toEqual({ status: "signed-in", session: SESSION_IN_C });
    other.close();
  });

  it("shows the login page when another tab's logout comes while a read runs (T1)", async () => {
    const { answer, held } = heldReads(SESSION_IN_COMPANY);
    const { getSession } = await renderTab(answer);
    const first = seenCaches.at(-1);
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    const other = anotherTab();
    other.post({ news: "signed-out" });
    await pause();
    held[0]?.resolve(SESSION_IN_COMPANY);
    await expect.poll(() => getSession.mock.calls.length).toBe(3);
    held[1]?.reject(SIGNED_OUT());
    await expect.poll(shownStatus).toBe("signed-out");
    expect(first?.getQueryCache().getAll()).toEqual([]);
    other.close();
  });

  it("takes news and a return that came while a read ran for news, so a failure of the read after them shows the failed look", async () => {
    const { answer, held } = heldReads(SESSION_IN_COMPANY);
    const { getSession } = await renderTab(answer);
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    // A channel opened after the tab's own hears each message after it, so the tab has heard the news once this one has.
    const listener = anotherTab();
    const other = anotherTab();
    other.post({ news: "company" });
    await expect.poll(() => listener.heard).toEqual([{ news: "company" }]);
    window.dispatchEvent(new Event("focus"));
    held[0]?.resolve(SESSION_IN_COMPANY);
    await expect.poll(() => getSession.mock.calls.length).toBe(3);
    held[1]?.reject(refusal(500, "internal-error", "Made-up detail of internal-error."));
    await expect.poll(shownStatus).toBe("failed");
    other.close();
    listener.close();
  });

  it("drops a read's answer that comes after the tab's own logout", async () => {
    const { answer, held } = heldReads(SESSION_IN_COMPANY);
    const { getSession } = await renderTab(answer);
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    api?.loggedOut();
    await expect.poll(shownStatus).toBe("signed-out");
    held[0]?.resolve(SESSION_IN_COMPANY);
    await pause();
    expect(shownStatus()).toBe("signed-out");
  });

  it.each([
    ["logout", "a first try"],
    ["end of the session", "a first try"],
    ["logout", "one that is tried again"],
    ["end of the session", "one that is tried again"],
  ])("drops a choice's answer that comes after the tab's own %s, tells no tab, and reads no session: %s", async (how, which) => {
    const chosen = deferred<Session>();
    const failed = which === "a first try" ? [] : [refusal(500, "internal-error", "Made-up detail of internal-error.")];
    const { getSession } = await renderTab(
      () => Promise.resolve(SESSION_IN_COMPANY),
      () => {
        const failure = failed.shift();
        return failure === undefined ? chosen.promise : Promise.reject(failure);
      },
    );
    const other = anotherTab();
    choose?.(COMPANY_B.id);
    await pause();
    if (which !== "a first try") {
      choose?.(COMPANY_B.id);
      await pause();
    }
    if (how === "logout") {
      api?.loggedOut();
    } else {
      api?.ended();
    }
    await expect.poll(shownStatus).toBe("signed-out");
    await expect.poll(() => other.heard).toEqual(how === "logout" ? [{ news: "signed-out" }] : []);
    const signedOut = seenCaches.at(-1);
    // The server took the choice before the logout, and its answer came after.
    chosen.resolve(SESSION_IN_B);
    await pause();
    expect(shownStatus()).toBe("signed-out");
    expect(seenCaches.at(-1)).toBe(signedOut);
    expect(other.heard).toEqual(how === "logout" ? [{ news: "signed-out" }] : []);
    // The first try got no answer, and brought a read before the end (issue #208).
    expect(getSession).toHaveBeenCalledTimes(which === "a first try" ? 1 : 2);
    other.close();
  });

  it.each([
    ["this tab's logout", "an answer"],
    ["this tab's logout", "no answer"],
    ["another tab's logout and sign-in", "an answer"],
    ["another tab's logout and sign-in", "no answer"],
  ])("takes nothing from a choice that ends after %s, and brings no read for it nor tells the other tabs of it: %s", async (how, end) => {
    const own = how === "this tab's logout";
    // The session made by the other tab's sign-in works where the choice would not have brought it, or in the choice's company by itself.
    const since = end === "an answer" ? SESSION_IN_COMPANY : SESSION_IN_B;
    let session = SESSION_IN_COMPANY;
    const chosen = deferred<Session>();
    const { getSession } = await renderTab(
      () => Promise.resolve(session),
      () => chosen.promise,
    );
    const other = anotherTab();
    choose?.(COMPANY_B.id);
    await pause();
    if (own) {
      api?.loggedOut();
    } else {
      other.post({ news: "signed-out" });
      session = since;
      other.post({ news: "signed-in" });
    }
    await pause();
    // The news waits for the choice that runs.
    expect(getSession).toHaveBeenCalledTimes(1);
    if (end === "an answer") {
      chosen.resolve(SESSION_IN_B);
    } else {
      chosen.reject(refusal(500, "internal-error", "Made-up detail of internal-error."));
    }
    await pause();
    expect(getSession).toHaveBeenCalledTimes(own ? 1 : 2);
    expect(api?.state).toEqual(own ? { status: "signed-out" } : { status: "signed-in", session: since });
    expect(other.heard).toEqual(own ? [{ news: "signed-out" }] : []);
    other.close();
  });

  it("drops a read's answer that comes after the tab's own choice, so the page stays in the new company", async () => {
    const { answer, held } = heldReads(SESSION_IN_COMPANY);
    const { getSession } = await renderTab(answer);
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    api?.chose(SESSION_IN_B);
    await expect.poll(() => api?.state).toEqual({ status: "signed-in", session: SESSION_IN_B });
    const inB = seenCaches.at(-1);
    // The server read the session before the choice.
    held[0]?.resolve(SESSION_IN_COMPANY);
    await pause();
    expect(api?.state).toEqual({ status: "signed-in", session: SESSION_IN_B });
    expect(seenCaches.at(-1)).toBe(inB);
    expect(getSession).toHaveBeenCalledTimes(2);
  });

  it("reads the session after its own choice when another tab's news came while the choice ran", async () => {
    const { answer, held } = heldReads(SESSION_IN_COMPANY);
    const chosen = deferred<Session>();
    const { getSession } = await renderTab(answer, () => chosen.promise);
    choose?.(COMPANY_B.id);
    await pause();
    const other = anotherTab();
    other.post({ news: "company" });
    await pause();
    // No read while the choice runs: the choice's answer would come after it.
    expect(getSession).toHaveBeenCalledTimes(1);
    chosen.resolve(SESSION_IN_B);
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    // The other tab's choice came last on the server.
    held[0]?.resolve(SESSION_IN_C);
    await expect.poll(() => api?.state).toEqual({ status: "signed-in", session: SESSION_IN_C });
    other.close();
  });

  it("reads once more when another tab's news comes while the first read runs, and shows the last session (T1)", async () => {
    const held: ReturnType<typeof deferred<Session>>[] = [];
    const getSession = vi.fn(() => {
      const one = deferred<Session>();
      held.push(one);
      return one.promise;
    });
    await renderSession(fakeClient({ getSession }), <Grab />);
    await expect.poll(() => getSession.mock.calls.length).toBe(1);
    const other = anotherTab();
    other.post({ news: "company" });
    await pause();
    // The server read the session before the other tab's choice.
    held[0]?.resolve(SESSION_IN_COMPANY);
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    held[1]?.resolve(SESSION_IN_C);
    await expect.poll(() => api?.state).toEqual({ status: "signed-in", session: SESSION_IN_C });
    other.close();
  });

  it("hears another tab while the session-failed look shows, and while its read again runs (T1)", async () => {
    const held: ReturnType<typeof deferred<Session>>[] = [];
    const getSession = vi.fn(() => {
      if (getSession.mock.calls.length === 1) {
        return Promise.reject(refusal(500, "internal-error", "Made-up detail of internal-error."));
      }
      const one = deferred<Session>();
      held.push(one);
      return one.promise;
    });
    await renderSession(fakeClient({ getSession }), <Grab />);
    await expect.poll(shownStatus).toBe("failed");
    const other = anotherTab();
    // A logout in another tab: the tab shows the login page.
    other.post({ news: "signed-out" });
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    held[0]?.reject(SIGNED_OUT());
    await expect.poll(shownStatus).toBe("signed-out");
    // A sign-in and a choice in another tab while the tab's own read runs, as "Försök igen" makes it.
    const read = api?.read();
    await expect.poll(() => getSession.mock.calls.length).toBe(3);
    other.post({ news: "company" });
    await pause();
    held[1]?.resolve(SESSION_IN_COMPANY);
    await read;
    await expect.poll(() => getSession.mock.calls.length).toBe(4);
    held[2]?.resolve(SESSION_IN_C);
    await expect.poll(() => api?.state).toEqual({ status: "signed-in", session: SESSION_IN_C });
    other.close();
  });

  it("drops the answer of its own read when the tab's session changed meanwhile", async () => {
    const { answer, held } = heldReads(SESSION_IN_COMPANY);
    const { getSession } = await renderTab(answer);
    const read = api?.read();
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    api?.loggedOut();
    await expect.poll(shownStatus).toBe("signed-out");
    held[0]?.resolve(SESSION_IN_COMPANY);
    await read;
    await pause();
    expect(shownStatus()).toBe("signed-out");
  });

  it.each(["before", "after"])("reads again when the tab's own choice fails, after another tab's news was read while it ran: the read answers %s the choice fails", async (order) => {
    const { answer, held } = heldReads(SESSION_IN_COMPANY);
    const chosen = deferred<Session>();
    const { getSession } = await renderTab(answer, () => chosen.promise);
    const other = anotherTab();
    other.post({ news: "company" });
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    choose?.(COMPANY_B.id);
    await pause();
    const refused = refusal(422, "company-not-available", "Made-up detail of company-not-available.");
    // The server read the session after the other tab's choice of C, and refused this tab's choice of B.
    if (order === "before") {
      held[0]?.resolve(SESSION_IN_C);
      await pause();
      chosen.reject(refused);
    } else {
      chosen.reject(refused);
      await pause();
      held[0]?.resolve(SESSION_IN_C);
    }
    await expect.poll(() => getSession.mock.calls.length).toBe(3);
    held[1]?.resolve(SESSION_IN_C);
    await expect.poll(() => api?.state).toEqual({ status: "signed-in", session: SESSION_IN_C });
    other.close();
  });

  it("takes the choice's session when another tab's news was read while the choice ran, and the choice succeeded", async () => {
    const { answer, held } = heldReads(SESSION_IN_COMPANY);
    const chosen = deferred<Session>();
    const { getSession } = await renderTab(answer, () => chosen.promise);
    const other = anotherTab();
    other.post({ news: "company" });
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    choose?.(COMPANY_B.id);
    await pause();
    // The server read the session after the other tab's choice of C, and then took this tab's choice of B.
    held[0]?.resolve(SESSION_IN_C);
    await pause();
    expect(api?.state).toEqual({ status: "signed-in", session: SESSION_IN_COMPANY });
    chosen.resolve(SESSION_IN_B);
    await expect.poll(() => api?.state).toEqual({ status: "signed-in", session: SESSION_IN_B });
    await expect.poll(() => getSession.mock.calls.length).toBe(3);
    held[1]?.resolve(SESSION_IN_B);
    await pause();
    expect(api?.state).toEqual({ status: "signed-in", session: SESSION_IN_B });
    other.close();
  });

  it("reads again when the person's own data changed while a read for another tab's news ran, so the other tab's choice is taken (D41)", async () => {
    const { answer, held } = heldReads(SESSION_IN_COMPANY);
    const { getSession } = await renderTab(answer);
    const other = anotherTab();
    other.post({ news: "company" });
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    api?.languageChanged(ENGLISH);
    await expect.poll(() => api?.state).toEqual({ status: "signed-in", session: { ...SESSION_IN_COMPANY, user: ENGLISH } });
    // The server read the session after the other tab's choice of B, and before the change of the language.
    held[0]?.resolve(SESSION_IN_B);
    await expect.poll(() => getSession.mock.calls.length).toBe(3);
    held[1]?.resolve({ ...SESSION_IN_B, user: ENGLISH });
    await expect.poll(() => api?.state).toEqual({ status: "signed-in", session: { ...SESSION_IN_B, user: ENGLISH } });
    other.close();
  });

  it("drops a read's answer that began before the person's own data changed, and reads again as it was asked, so a failure keeps the page", async () => {
    const { answer, held } = heldReads(SESSION_IN_COMPANY);
    const { getSession } = await renderTab(answer);
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    api?.languageChanged(ENGLISH);
    await expect.poll(() => api?.state).toEqual({ status: "signed-in", session: { ...SESSION_IN_COMPANY, user: ENGLISH } });
    // The server read the person before the change of the language was saved.
    held[0]?.resolve(SESSION_IN_COMPANY);
    await expect.poll(() => getSession.mock.calls.length).toBe(3);
    await pause();
    expect(api?.state).toEqual({ status: "signed-in", session: { ...SESSION_IN_COMPANY, user: ENGLISH } });
    // The read again is the tab's return's: its failure keeps the page as it is.
    held[1]?.reject(refusal(500, "internal-error", "Made-up detail of internal-error."));
    await pause();
    expect(api?.state).toEqual({ status: "signed-in", session: { ...SESSION_IN_COMPANY, user: ENGLISH } });
  });

  it("reads the session after its own choice when the person's own data changed while the choice ran", async () => {
    const { answer, held } = heldReads(SESSION_IN_COMPANY);
    const chosen = deferred<Session>();
    const { getSession } = await renderTab(answer, () => chosen.promise);
    choose?.(COMPANY_B.id);
    await pause();
    api?.languageChanged(ENGLISH);
    // The server read the person for the choice before the change of the language was saved.
    chosen.resolve(SESSION_IN_B);
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    held[0]?.resolve({ ...SESSION_IN_B, user: ENGLISH });
    await expect.poll(() => api?.state).toEqual({ status: "signed-in", session: { ...SESSION_IN_B, user: ENGLISH } });
  });

  it("keeps the person as the tab has them when a choice's answer holds them as they were, and reads the session once more; a failure of that read keeps the page", async () => {
    const { answer, held } = heldReads(SESSION_IN_COMPANY);
    const { getSession } = await renderTab(answer, () => Promise.resolve(SESSION_IN_B));
    api?.languageChanged(ENGLISH);
    // The choice starts after the change: its key's first answer, from before the change, comes again (D18).
    choose?.(COMPANY_B.id);
    await expect.poll(() => api?.state).toEqual({ status: "signed-in", session: { ...SESSION_IN_B, user: ENGLISH } });
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    held[0]?.reject(refusal(500, "internal-error", "Made-up detail of internal-error."));
    await pause();
    expect(api?.state).toEqual({ status: "signed-in", session: { ...SESSION_IN_B, user: ENGLISH } });
  });

  it.each([
    ["with a first and a last name, where the tab has only the whole name", WHOLE_NAME_ONLY, SESSION.user],
    ["with only the whole name, where the tab has a first and a last name", SESSION.user, WHOLE_NAME_ONLY],
  ])("reads the session once more when a choice's answer holds the person %s, and takes the read's person (issue #243)", async (_how, before, after) => {
    const { answer, held } = heldReads({ ...SESSION_IN_COMPANY, user: before });
    const { getSession } = await renderTab(answer, () => Promise.resolve({ ...SESSION_IN_B, user: after }));
    choose?.(COMPANY_B.id);
    await expect.poll(() => api?.state).toEqual({ status: "signed-in", session: { ...SESSION_IN_B, user: before } });
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    held[0]?.resolve({ ...SESSION_IN_B, user: after });
    await expect.poll(() => api?.state).toEqual({ status: "signed-in", session: { ...SESSION_IN_B, user: after } });
  });

  it("takes the person of a choice's answer when it is another, who signed in meanwhile, with no second read", async () => {
    const theirs: Session = { ...ANOTHER_IN_COMPANY, company: COMPANY_B };
    const { answer } = heldReads(SESSION_IN_COMPANY);
    const { getSession } = await renderTab(answer, () => Promise.resolve(theirs));
    choose?.(COMPANY_B.id);
    await expect.poll(() => api?.state).toEqual({ status: "signed-in", session: theirs });
    await pause();
    expect(getSession).toHaveBeenCalledTimes(1);
  });

  it("takes a sign-in's read when the answer to a change of the person's data from before the logout comes while it runs", async () => {
    const { answer, held } = heldReads(SESSION_IN_COMPANY);
    const { getSession } = await renderTab(answer);
    api?.loggedOut();
    await expect.poll(shownStatus).toBe("signed-out");
    const signedIn = api?.signedIn();
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    api?.languageChanged(ENGLISH);
    held[0]?.resolve(SESSION_IN_COMPANY);
    await signedIn;
    await expect.poll(() => getSession.mock.calls.length).toBe(3);
    held[1]?.resolve(SESSION_IN_COMPANY);
    await expect.poll(() => api?.state).toEqual({ status: "signed-in", session: SESSION_IN_COMPANY });
  });

  it.each(["company", "signed-in", "signed-out"])("shows the session-failed look and drops the cache when the read after another tab's %s news fails but for a 401", async (news) => {
    let fail = false;
    const { getSession } = await renderTab(() => (fail ? Promise.reject(refusal(500, "internal-error", "Made-up detail of internal-error.")) : Promise.resolve(SESSION_IN_COMPANY)));
    const first = seenCaches.at(-1);
    await expect.poll(() => first?.getQueryCache().getAll().length).toBeGreaterThan(0);
    fail = true;
    const other = anotherTab();
    other.post({ news });
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    await expect.poll(shownStatus).toBe("failed");
    expect(first?.getQueryCache().getAll()).toEqual([]);
    other.close();
  });

  it("keeps the page as it is when the read again fails but for a 401", async () => {
    let fail = false;
    const { getSession } = await renderTab(() => (fail ? Promise.reject(refusal(500, "internal-error", "Made-up detail of internal-error.")) : Promise.resolve(SESSION_IN_COMPANY)));
    fail = true;
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(shownCompany()).toBe("signed-in");
  });

  it("takes nothing else on the channel for news", async () => {
    const { getSession } = await renderTab(() => Promise.resolve(SESSION_IN_COMPANY));
    const other = anotherTab();
    for (const data of [{ news: "made-up" }, "company", null, { kind: "company" }, { news: 1 }, { idleTimeout: 60 }]) {
      other.post(data);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(getSession).toHaveBeenCalledTimes(1);
    other.close();
  });

  it("takes the idle time that another tab read, with no call, and does not take the session anew: a logout that failed keeps its key", async () => {
    const { getSession } = await renderTab(() => Promise.resolve(SESSION_IN_COMPANY));
    const other = anotherTab();
    const before = api?.state;
    expect(api?.idleTimeout).toBe(SESSION_IN_COMPANY.idleTimeout);
    other.post({ idleTimeout: 60 });
    await expect.poll(() => api?.idleTimeout).toBe(60);
    // So what the page keeps with the session stays.
    expect(api?.state).toBe(before);
    // A change of the person's own data keeps it: updateMe answers none.
    api?.languageChanged(ENGLISH);
    await expect.poll(() => api?.state).toEqual({ status: "signed-in", session: { ...SESSION_IN_COMPANY, user: ENGLISH } });
    expect(api?.idleTimeout).toBe(60);
    api?.loggedOut();
    await expect.poll(shownStatus).toBe("signed-out");
    expect(api?.idleTimeout).toBeUndefined();
    other.post({ idleTimeout: 30 });
    await pause();
    expect(shownStatus()).toBe("signed-out");
    expect(api?.idleTimeout).toBeUndefined();
    expect(getSession).toHaveBeenCalledTimes(1);
    other.close();
  });

  it("tells the other tabs the idle time of the company that it chose, so one that the browser froze has it before it can read the session (U1)", async () => {
    const { getSession } = await renderTab(() => Promise.resolve(SESSION_IN_COMPANY), () => Promise.resolve({ ...SESSION_IN_B, idleTimeout: 480 }));
    const other = anotherTab();
    choose?.(SESSION_IN_B.company?.id ?? "");
    await expect.poll(() => other.heard).toEqual([{ news: "company" }]);
    await expect.poll(() => other.idleTimes).toEqual([480]);
    // The answer says it all: the tab reads no session after its first choice of a company.
    await pause();
    expect(getSession).toHaveBeenCalledTimes(1);
    other.close();
  });

  it("tells them the idle time of an earlier choice too, whose answer it drops, and then that of the read once both have ended (U1)", async () => {
    const [first, second] = [deferred<Session>(), deferred<Session>()];
    const answers = [first, second];
    let session = SESSION_IN_COMPANY;
    await renderTab(
      () => Promise.resolve(session),
      () => (answers.shift() ?? first).promise,
    );
    const other = anotherTab();
    const list = () => ({ chosen: () => undefined });
    choose?.(COMPANY_B.id, list());
    choose?.(COMPANY_C.id, list());
    first.resolve({ ...SESSION_IN_B, idleTimeout: 480 });
    await expect.poll(() => other.idleTimes).toEqual([480]);
    expect(other.heard).toEqual([{ news: "company" }]);
    session = { ...SESSION_IN_B, idleTimeout: 480 };
    second.reject(refusal(422, "company-not-available", "Made-up detail."));
    await expect.poll(() => other.idleTimes).toEqual([480, 480]);
    other.close();
  });

  it("reads the session once more after a choice that is tried again and succeeds, since the answer may be the first try's; a failure of that read keeps the page (D18)", async () => {
    let tries = 0;
    let read = () => Promise.resolve(SESSION_IN_COMPANY);
    const { getSession } = await renderTab(
      () => read(),
      () => {
        tries += 1;
        return tries < 3 ? Promise.reject(refusal(500, "internal-error", "Made-up detail of internal-error.")) : Promise.resolve(SESSION_IN_B);
      },
    );
    choose?.(COMPANY_B.id);
    await pause();
    choose?.(COMPANY_B.id);
    await pause();
    // Each try with no answer brought one read, which found the old company (issue #208).
    expect(getSession).toHaveBeenCalledTimes(3);
    read = () => Promise.reject(refusal(500, "internal-error", "Made-up detail of internal-error."));
    choose?.(COMPANY_B.id);
    await expect.poll(() => getSession.mock.calls.length).toBe(4);
    await pause();
    expect(api?.state).toEqual({ status: "signed-in", session: SESSION_IN_B });
    // The next choice of the company is a first try, with a key of its own.
    choose?.(COMPANY_B.id);
    await pause();
    expect(getSession).toHaveBeenCalledTimes(4);
  });

  it("makes a read again that began before a choice got no answer, since it may be older than what the server did, and tells the other tabs of the choice once (issue #208)", async () => {
    const { answer, held } = heldReads(SESSION_IN_COMPANY);
    const chosen = deferred<Session>();
    const { getSession } = await renderTab(answer, () => chosen.promise);
    const other = anotherTab();
    choose?.(COMPANY_B.id);
    // "Fortsätt" of the idle warning reads at once, also while a choice runs.
    const kept = api?.keep();
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    chosen.reject(refusal(500, "internal-error", "Made-up detail of internal-error."));
    await pause();
    held[0]?.resolve(SESSION_IN_COMPANY);
    expect(await kept).toBeUndefined();
    await expect.poll(() => getSession.mock.calls.length).toBe(3);
    expect(other.heard).toEqual([]);
    held[1]?.resolve(SESSION_IN_B);
    await expect.poll(() => api?.state).toEqual({ status: "signed-in", session: SESSION_IN_B });
    await expect.poll(() => other.heard).toEqual([{ news: "company" }]);
    await pause();
    expect(getSession).toHaveBeenCalledTimes(3);
    other.close();
  });

  it("makes a read again that began before the answer to an earlier choice, which the tab drops, so the other tabs do not take the idle time of the old company after that of the new one (issue #208)", async () => {
    const { answer, held } = heldReads(SESSION_IN_COMPANY);
    const [first, second] = [deferred<Session>(), deferred<Session>()];
    const answers = [first, second];
    const { getSession } = await renderTab(answer, () => (answers.shift() ?? first).promise);
    const other = anotherTab();
    const list = () => ({ chosen: () => undefined });
    choose?.(COMPANY_B.id, list());
    choose?.(COMPANY_C.id, list());
    // "Fortsätt" of the idle warning reads at once, also while a choice runs.
    const kept = api?.keep();
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    first.resolve({ ...SESSION_IN_B, idleTimeout: 480 });
    await expect.poll(() => other.idleTimes).toEqual([480]);
    held[0]?.resolve(SESSION_IN_COMPANY);
    expect(await kept).toBeUndefined();
    await pause();
    expect(other.idleTimes).toEqual([480]);
    second.reject(refusal(422, "company-not-available", "Made-up detail."));
    await expect.poll(() => getSession.mock.calls.length).toBe(3);
    held[1]?.resolve({ ...SESSION_IN_B, idleTimeout: 480 });
    await expect.poll(() => other.idleTimes).toEqual([480, 480]);
    // One choice, whose answer they heard of at once.
    expect(other.heard).toEqual([{ news: "company" }]);
    await pause();
    expect(getSession).toHaveBeenCalledTimes(3);
    other.close();
  });

  it("tells the other tabs of a sign-in, a choice and a logout, and never hears its own news", async () => {
    let signedIn = false;
    const { getSession } = await renderTab(() => (signedIn ? Promise.resolve(SESSION) : Promise.reject(SIGNED_OUT())), () => Promise.resolve(SESSION_IN_B));
    const other = anotherTab();
    signedIn = true;
    await api?.signedIn();
    await expect.poll(() => other.heard).toEqual([{ news: "signed-in" }]);
    choose?.(COMPANY_B.id);
    await expect.poll(() => other.heard).toEqual([{ news: "signed-in" }, { news: "company" }]);
    await expect.poll(() => api?.state).toEqual({ status: "signed-in", session: SESSION_IN_B });
    api?.loggedOut();
    await expect.poll(() => other.heard).toEqual([{ news: "signed-in" }, { news: "company" }, { news: "signed-out" }]);
    await expect.poll(shownStatus).toBe("signed-out");
    await new Promise((resolve) => setTimeout(resolve, 50));
    // The first read and the read of the sign-in: no read of its own news.
    expect(getSession).toHaveBeenCalledTimes(2);
    other.close();
  });
});
