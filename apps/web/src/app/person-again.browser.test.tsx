// SPDX-License-Identifier: AGPL-3.0-only

// The person as the tab has them, after a change of their own data (plan
// 2.5; issue #148): each change's answer gives the tab what it changed, and
// a change with no answer leaves a doubt, which one read ends, the session's
// or getMe's, whenever it answers. The page's side of it stands in
// me/personal/rows.browser.test.tsx. The people are made up.

import type { Me, Session, User } from "@nortfox/client";
import { useQuery } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ANOTHER_IN_COMPANY, COMPANY_B, SESSION, SESSION_IN_B, SESSION_IN_COMPANY, SIGNED_OUT, deferred, fakeClient, meIn, refusal } from "../../test/fake-client.ts";
import { goOffline, goOnline } from "../../test/online.ts";
import { renderSession, seenCaches, shownStatus } from "../../test/session-probe.tsx";
import { useChoose, type Chooser } from "../companies/choose.tsx";
import { ME_QUERY_KEY, READ_AGAIN_WITH_SESSION, keyOf, useSession, type SessionApi } from "./session.tsx";

const ELIN = SESSION.user;
const ELINA: User = { ...ELIN, name: "Elina Sten Kilvant", firstName: "Elina" };
const failed = () => refusal(500, "internal-error", "Made-up detail of internal-error.");

let api: SessionApi | undefined;
let choose: Chooser["choose"] | undefined;

interface ReadsProps {
  readonly getMe: () => Promise<Me>;
  /** What the tab reads beside getMe on its return. */
  readonly onReturn: () => Promise<boolean>;
  /** Whether it reads getMe again on its return too, as Personuppgifter does. */
  readonly meOnReturn?: boolean;
}

function Reads({ getMe, onReturn, meOnReturn = false }: ReadsProps) {
  useQuery({ queryKey: ME_QUERY_KEY, queryFn: getMe, ...(meOnReturn && { meta: READ_AGAIN_WITH_SESSION }) });
  useQuery({ queryKey: ["made-up", "on-return"], queryFn: onReturn, meta: READ_AGAIN_WITH_SESSION });
  return null;
}

/** Gives the test the session's API and a choice of company, and reads in the session's cache, keyed as the router keys the frame. */
function Page(reads: ReadsProps) {
  api = useSession();
  choose = useChoose("picker", api.chose).choose;
  return api.state.status === "signed-in" ? <Reads key={keyOf(api.state.session)} {...reads} /> : null;
}

/** A tab of the person in a company, whose reads of the session and of getMe the test answers after the first of each. */
async function tab(selectCompany: () => Promise<Session> = () => Promise.reject(new Error("The test chose no company.")), meOnReturn = false) {
  const getSession = vi.fn(() => Promise.resolve(SESSION_IN_COMPANY));
  const getMe = vi.fn(() => Promise.resolve(meIn(SESSION_IN_COMPANY, [])));
  const onReturn = vi.fn(() => Promise.resolve(true));
  await renderSession(fakeClient({ getSession, selectCompany, logout: () => Promise.resolve() }), <Page getMe={getMe} onReturn={onReturn} meOnReturn={meOnReturn} />);
  await expect.poll(shownStatus).toBe("signed-in");
  await pause();
  for (const mock of [getSession, getMe, onReturn]) {
    mock.mockClear();
  }
  return { getSession, getMe, onReturn };
}

const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
/** The person as the tab has them. */
const person = () => (api?.state.status === "signed-in" ? api.state.session.user : undefined);

afterEach(() => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
});

describe("a change of the person's own data", () => {
  it("gives the tab what it changed alone: the name leaves the language, and the language leaves the name", async () => {
    await tab();
    api?.languageChanged({ ...ELIN, language: "en" });
    await expect.poll(person).toEqual({ ...ELIN, language: "en" });
    // Its answer held the language from before.
    api?.userChanged(ELINA);
    await expect.poll(person).toEqual({ ...ELINA, language: "en" });
    // And so the other way round.
    api?.languageChanged({ ...ELIN, language: "sv" });
    await expect.poll(person).toEqual(ELINA);
  });

  it("gives the tab only what the caller takes of it, over the person as the tab has them, when the answer may be older than some of that", async () => {
    await tab();
    api?.userChanged(ELINA);
    // An answer from before the name, with a new address.
    const late: User = { ...ELIN, email: "elin.ny@example.org" };
    api?.userChanged(late, (now) => ({ ...now, email: late.email, language: "en" }));
    await pause();
    // The language is "Språk"'s alone, whatever the caller takes.
    expect(person()).toEqual({ ...ELINA, email: late.email });
  });

  it("of another person changes nothing", async () => {
    await tab();
    api?.userChanged({ ...ELINA, id: "0b7a3c5e-1d2f-4a6b-8c9d-0e1f2a3b4c5d" });
    api?.languageChanged({ ...ELIN, id: "0b7a3c5e-1d2f-4a6b-8c9d-0e1f2a3b4c5d", language: "en" });
    await pause();
    expect(person()).toEqual(ELIN);
  });
});

describe("what the tab hears of the person", () => {
  it("counts, by which an answer that comes late knows that it may be old: each read of getMe or of the session that answers, each change that is made, and each that may be", async () => {
    const { getSession, getMe, onReturn } = await tab();
    const heard = () => api?.personNews() ?? 0;
    /** Whether `happens` moves the count. */
    const counts = async (happens: () => unknown) => {
      const before = heard();
      await happens();
      await pause();
      return heard() > before;
    };
    const cache = seenCaches.at(-1);
    expect(await counts(() => undefined)).toBe(false);
    // getMe alone, as after a refused code.
    expect(await counts(() => cache?.invalidateQueries({ queryKey: ME_QUERY_KEY }))).toBe(true);
    expect([getMe.mock.calls.length, getSession.mock.calls.length]).toEqual([1, 0]);
    // Another read tells nothing of the person, nor does one that fails.
    expect(await counts(() => cache?.invalidateQueries({ queryKey: ["made-up", "on-return"] }))).toBe(false);
    expect(onReturn).toHaveBeenCalledTimes(1);
    getMe.mockRejectedValueOnce(failed());
    expect(await counts(() => cache?.invalidateQueries({ queryKey: ME_QUERY_KEY }))).toBe(false);
    getSession.mockRejectedValueOnce(failed());
    expect(await counts(() => api?.keep())).toBe(false);
    // The session alone, as at "Fortsätt" of the idle warning.
    expect(await counts(() => api?.keep())).toBe(true);
    expect(await counts(() => api?.userChanged(ELINA))).toBe(true);
    expect(await counts(() => api?.languageChanged({ ...ELINA, language: "en" }))).toBe(true);
    // At once, before the reads that it brings have answered.
    const before = heard();
    api?.readPersonAgain();
    expect(heard()).toBeGreaterThan(before);
  });
});

describe("what a page keeps of the person beside the cache", () => {
  it("hangs on one object for as long as the person is signed in: over a change of their data, a choice of company and a session that could not be read", async () => {
    const { getSession } = await tab();
    const key = api?.personKey();
    expect(key).toBeTypeOf("object");
    api?.userChanged(ELINA);
    expect(api?.personKey()).toBe(key);
    api?.chose(SESSION_IN_B);
    await pause();
    expect(api?.personKey()).toBe(key);
    getSession.mockRejectedValueOnce(failed());
    await api?.read();
    await expect.poll(shownStatus).toBe("failed");
    expect(api?.personKey()).toBe(key);
    await api?.read();
    await expect.poll(shownStatus).toBe("signed-in");
    expect(api?.personKey()).toBe(key);
  });

  it("goes when the session ends, also when the same person then signs in again, and when another person's session comes in its place", async () => {
    const { getSession } = await tab();
    const keys = [api?.personKey()];
    api?.ended();
    keys.push(api?.personKey());
    await api?.read();
    await expect.poll(person).toEqual(ELIN);
    keys.push(api?.personKey());
    getSession.mockResolvedValue(ANOTHER_IN_COMPANY);
    await api?.read();
    await expect.poll(person).toEqual(ANOTHER_IN_COMPANY.user);
    keys.push(api?.personKey());
    expect(new Set(keys).size).toBe(4);
  });
});

describe("a change with no answer", () => {
  it("reads getMe and the session again, once each, and the tab takes the session's person", async () => {
    const { getSession, getMe } = await tab();
    getSession.mockResolvedValue({ ...SESSION_IN_COMPANY, user: ELINA });
    api?.readPersonAgain();
    await expect.poll(person).toEqual(ELINA);
    await pause();
    expect([getSession.mock.calls.length, getMe.mock.calls.length]).toEqual([1, 1]);
    // Nothing is in doubt any more, so a network that comes and goes reads nothing.
    goOffline();
    goOnline();
    await pause();
    expect(getSession).toHaveBeenCalledTimes(1);
  });

  it("makes a read of the session that began before it again, since that one may hold the person as they were", async () => {
    const { getSession } = await tab();
    const before = deferred<Session>();
    getSession.mockImplementationOnce(() => before.promise);
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getSession.mock.calls.length).toBe(1);
    api?.readPersonAgain();
    getSession.mockResolvedValue({ ...SESSION_IN_COMPANY, user: ELINA });
    before.resolve(SESSION_IN_COMPANY);
    await expect.poll(person).toEqual(ELINA);
    await pause();
    expect(getSession).toHaveBeenCalledTimes(2);
  });

  it("is settled by getMe's answer when the return's read of the session fails after it, also on a page that reads getMe again at the return", async () => {
    const { getSession, getMe } = await tab(undefined, true);
    const [before, after] = [deferred<Session>(), deferred<Session>()];
    getSession.mockImplementationOnce(() => before.promise).mockImplementationOnce(() => after.promise);
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getSession.mock.calls.length).toBe(1);
    getMe.mockResolvedValue({ ...meIn(SESSION_IN_COMPANY, []), user: ELINA });
    api?.readPersonAgain();
    await expect.poll(() => getMe.mock.calls.length).toBe(1);
    before.resolve(SESSION_IN_COMPANY);
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    await pause();
    expect(person()).toEqual(ELIN);
    after.reject(failed());
    await expect.poll(person).toEqual(ELINA);
  });

  it("is settled by getMe's answer that comes after the window's return, which could not read the session, on a page that reads getMe again at the return", async () => {
    const { getSession, getMe } = await tab(undefined, true);
    getSession.mockImplementation(() => Promise.reject(failed()));
    const me = deferred<Me>();
    getMe.mockImplementationOnce(() => me.promise);
    api?.readPersonAgain();
    await expect.poll(() => getMe.mock.calls.length).toBe(1);
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    await pause();
    me.resolve({ ...meIn(SESSION_IN_COMPANY, []), user: ELINA });
    await expect.poll(person).toEqual(ELINA);
    // Nothing else would have read it.
    expect(getMe).toHaveBeenCalledTimes(1);
  });

  it("is not settled by the answer of a read that began before it: when the next one fails, the session is read again once the browser is online again", async () => {
    const { getSession, getMe } = await tab();
    const before = deferred<Session>();
    getSession.mockImplementation(() => Promise.reject(failed())).mockImplementationOnce(() => before.promise);
    getMe.mockImplementation(() => Promise.reject(failed()));
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => getSession.mock.calls.length).toBe(1);
    api?.readPersonAgain();
    before.resolve(SESSION_IN_COMPANY);
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    await pause();
    getSession.mockResolvedValue({ ...SESSION_IN_COMPANY, user: ELINA });
    goOffline();
    goOnline();
    await expect.poll(person).toEqual(ELINA);
  });

  it("takes the person from getMe's answer that came while the read of the session ran, once that one fails", async () => {
    const { getSession, getMe } = await tab();
    const session = deferred<Session>();
    getSession.mockImplementation(() => session.promise);
    getMe.mockResolvedValue({ ...meIn(SESSION_IN_COMPANY, []), user: ELINA });
    api?.readPersonAgain();
    await expect.poll(() => getMe.mock.calls.length).toBe(1);
    await pause();
    // The session's own answer may come still.
    expect(person()).toEqual(ELIN);
    session.reject(failed());
    await expect.poll(person).toEqual(ELINA);
    expect(getSession).toHaveBeenCalledTimes(1);
  });

  it("takes the person from getMe when the session could not be read, but from no answer of before the change", async () => {
    const { getSession, getMe } = await tab();
    getSession.mockImplementation(() => Promise.reject(failed()));
    const me = deferred<Me>();
    getMe.mockImplementationOnce(() => me.promise);
    // The person has changed since getMe answered: that answer must not come back over it.
    api?.userChanged({ ...ELIN, name: "Ellen Sten Kilvant", firstName: "Ellen" });
    api?.readPersonAgain();
    await expect.poll(() => getSession.mock.calls.length).toBe(1);
    await pause();
    expect(person()?.firstName).toBe("Ellen");
    me.resolve({ ...meIn(SESSION_IN_COMPANY, []), user: { ...ELINA, language: "en" } });
    // The language is the tab's own still.
    await expect.poll(person).toEqual(ELINA);
    expect(getSession).toHaveBeenCalledTimes(1);
  });

  it("reads the session again when the browser is online again, until one read has answered", async () => {
    const { getSession, getMe } = await tab();
    getSession.mockImplementation(() => Promise.reject(failed()));
    getMe.mockImplementation(() => Promise.reject(failed()));
    api?.readPersonAgain();
    await expect.poll(() => getSession.mock.calls.length).toBe(1);
    goOffline();
    goOnline();
    await expect.poll(() => getSession.mock.calls.length).toBe(2);
    await pause();
    expect(person()).toEqual(ELIN);
    getSession.mockResolvedValue({ ...SESSION_IN_COMPANY, user: ELINA });
    goOffline();
    goOnline();
    await expect.poll(person).toEqual(ELINA);
    goOffline();
    goOnline();
    await pause();
    expect(getSession).toHaveBeenCalledTimes(3);
  });

  it("reads nothing with nobody signed in, and a logout ends the doubt", async () => {
    const { getSession, getMe } = await tab();
    getSession.mockImplementation(() => Promise.reject(failed()));
    getMe.mockImplementation(() => Promise.reject(failed()));
    api?.readPersonAgain();
    await expect.poll(() => getSession.mock.calls.length).toBe(1);
    await pause();
    api?.loggedOut();
    await expect.poll(shownStatus).toBe("signed-out");
    getSession.mockClear();
    getSession.mockImplementation(() => Promise.reject(SIGNED_OUT()));
    goOffline();
    goOnline();
    // As when the server had worked on the change, and the page reads it later.
    api?.readPersonAgain();
    await pause();
    expect(getSession).not.toHaveBeenCalled();
  });

  it("takes no place from the read that the tab's return asked for while a choice of a company ran", async () => {
    const chosen = deferred<Session>();
    const { getSession, onReturn } = await tab(() => chosen.promise);
    choose?.(COMPANY_B.id);
    await pause();
    window.dispatchEvent(new Event("focus"));
    api?.readPersonAgain();
    await pause();
    expect(getSession).not.toHaveBeenCalled();
    const answer = deferred<Session>();
    getSession.mockImplementation(() => answer.promise);
    chosen.resolve(SESSION_IN_B);
    await expect.poll(() => getSession.mock.calls.length).toBe(1);
    // The new company's cache has begun.
    await expect.poll(() => onReturn.mock.calls.length).toBe(1);
    answer.resolve({ ...SESSION_IN_B, user: ELINA });
    await expect.poll(person).toEqual(ELINA);
    await expect.poll(() => onReturn.mock.calls.length).toBe(2);
    expect(getSession).toHaveBeenCalledTimes(1);
  });
});
