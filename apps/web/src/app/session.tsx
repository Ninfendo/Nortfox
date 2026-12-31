// SPDX-License-Identifier: AGPL-3.0-only

// The browser's session (plan 2.1): the app reads it with getSession at
// start, again after a sign-in, and when the person asks to try again. A
// company choice gives the session in selectCompany's answer, which the page
// takes as it is (plan 2.5). The answer to a choice that is tried again may
// be the first try's, from before a change such as another idle time, so
// the session is read after it. A 401 of a call ends it on the page (D32),
// and so does a logout. A sign-in on a page replaces the browser's session.
// What a call that began before it says is then of the session that it
// replaced, and changes nothing here (sessionOfNow, api/call.ts): a 401 ends
// no session, a choice's answer is dropped, and so is a read's, since the
// tab reads the session after the sign-in. The invitation page tells the
// session of its sign-in only later, since it accepts first, so that sign-in
// moves no page and tells no tab. A read from before it is made again then,
// as it was asked, so no news is lost (issue #233). The data cache is TanStack Query's, one cache for
// each person and company: a new person or company, or the end of the
// session, drops the old cache, and nothing of it is kept anywhere else
// (D19). The session is the browser's, so a sign-in, a choice and a logout
// reach the browser's other tabs (tabs.ts, D41). A tab that hears one, and
// a tab that gains focus or becomes visible, reads the session again, and
// shows the session's company, the picker or the login page; in the same
// company, it then reads the person's appearance again, which another tab
// may have saved (D33, READ_AGAIN_WITH_SESSION). When the tab's return
// cannot read the session, it only counts the appearance as old, so a save
// reads it first, and makes a read of it that runs again. The tab hears
// them from its start, while its first read runs and while the failed look
// shows too. No news is lost, and no answer older than the tab's own change
// of the session is taken: neither a read's nor a choice's that answers
// after the tab's own logout or the end of its session. Nor is a choice's
// that answers after another tab's logout. Of two choices that
// run at once, from the switcher opened again, the later wins: the earlier
// one's answer is dropped, and the session is read once both have ended.
// The other tabs hear of each choice that succeeds, a dropped answer's
// too, so each reads the session. A choice that got no answer, as after a
// timeout, may be taken all the same. So the session is read once after it,
// and the choice hears what that read says: when the session works in its
// company, the choice takes it as its answer (choose.tsx, issue #208). When
// that read fails, the page stays as it is, and the next read tells the
// choice: the tab makes none by itself until the browser, which was offline,
// is online again. Of two choices of the same company that wait so, the later
// one hears it, whichever failed first. The other tabs hear of the company
// each time that such a read finds it, with the idle time first, also when the
// answer to another choice of it has told them already: the session may have
// worked in another company in between, which this tab cannot know. Hearing it
// twice costs each of them one read, and silence would leave them in the wrong
// company. An earlier choice whose answer the tab dropped waits for the read
// behind both too, which says which of them moved the tab (choose.tsx). A read
// may answer before the page has drawn the picker's move (startTransition) to the company that it finds. What
// it says comes on the page with the move: before it, the picker's page would
// show in the new company. A choice of the company that the page
// shows keeps its key and its cache, but the server took the permissions
// anew: getMe's answer goes, and the frame reads it again (plan 2.6). The
// person's appearance is read again too, as after a read of the session: a
// read that ran as the choice was made brings its news no more.
// After a leave the tab reads the session, once its choices that run have
// ended: the server ended the session only if it worked in the company
// left when the leave came (D31), and a choice of this tab's or another
// tab's may have moved it first. A session that ended shows the login
// page, and the other tabs hear "signed-out"; one that lives on stays.
// A change of the person's own data, such as the language, is taken from
// updateMe's answer; the other tabs take it at their next read (D41). A
// read that ran meanwhile may answer with the person as they were, and is
// made again. So may a choice that ran meanwhile, or whose key gave a first
// answer from before the change: the tab takes its company and its
// permissions, keeps the person as the tab has them, and reads the session
// once the choice has ended. So neither the change nor another tab's news
// is lost, and the screen never goes back to the old language. Each change's
// answer holds the whole person, as the server had them then, and may come
// after the answer to a later one: a name saved while the new language's
// texts load, or the other way round. So the tab takes the language from a
// change of the language alone, and nothing else from it.
// A change of the person's own data that got no answer may be made all the
// same, so getMe and the session are read again (readPersonAgain). When the
// read of the session fails, as with the network that lost the answer, the
// tab may still show the person as they were. So it takes them from getMe's
// answer, whichever page reads it, or reads the session again when the
// browser is online again, until one of them has answered. An answer that
// comes late may be from before what the tab has heard of the person since:
// personNews counts that. What a page keeps of the person beside the cache
// hangs on personKey, and so goes with the session too.
// "Fortsätt" of the idle warning reads the session too (idle.tsx): that
// read asks nothing else, and one that fails leaves the page as it is and
// tells why. At the tab's return the warning goes first: past the page's
// end the page logs out, and a read then would keep the session. For the
// warning each read and each choice also tells the other tabs the session's
// idle time, and a tab that hears one takes it, with no call: a tab that no
// one sees would else end the session by the old one. It takes it before it
// does anything else, since a tab that the browser froze hears the channel,
// but renders nothing before its return. The tab keeps the idle time beside
// the session: hearing one is no read of the session, which may be another
// one by then, as after the invitation page's own sign-in. And the cache
// reads nothing again by itself when the browser is online again, but for
// what has failed or waited: the server would count such a read, and a
// network that comes and goes would keep the session with no one there.

import type { Me, Session, User } from "@nortfox/client";
import { QueryClient, QueryClientProvider, hashKey, type Query } from "@tanstack/react-query";
import { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { call, failureOf, onSignedOut, sessionOfNow, signedInOnPage, type Failure } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { openTabs, type Tabs } from "./tabs.ts";

export type SessionState =
  | { readonly status: "loading" }
  | { readonly status: "failed"; readonly failure: Failure }
  | { readonly status: "signed-out" }
  | { readonly status: "signed-in"; readonly session: Session };

export interface SessionApi {
  readonly state: SessionState;
  /** Reads the session from the server: after a sign-in, and when the person asks to try again. */
  readonly read: () => Promise<void>;
  /** What the tab has taken last of the session, also when React has not shown it yet. */
  readonly taken: { readonly current: SessionState };
  /** The session's idle time, as this tab or another read or chose it last; undefined while the page has no session. */
  readonly idleTimeout: Session["idleTimeout"] | undefined;
  /** The session has ended: the page drops the cache and shows the login page. */
  readonly ended: () => void;
  /** A sign-in succeeded: what a call from before it says of the session counts no more, the page reads the session, and the other tabs hear of it. */
  readonly signedIn: () => Promise<void>;
  /** A company was chosen: the page takes the session that selectCompany answered. The other tabs hear of it as the choice ends (Choosing.done). */
  readonly chose: (session: Session) => void;
  /**
   * A choice of this company has started: a read's answer that comes meanwhile
   * is dropped, and the session is read again once the choice has ended, as
   * it is after news that comes meanwhile. `again` says whether the choice's
   * key was sent before: then the server may give that try's answer, so the
   * session is read once the page has taken it.
   */
  readonly choosing: (companyId: string, again: boolean) => Choosing;
  /** How many times another tab has told of a logout: what the page kept of the session before is over then, also when the same person has signed in there since. */
  readonly logouts: number;
  /** The person logged out, or chose to and the session had ended: the login page shows, and the other tabs hear of it. */
  readonly loggedOut: () => void;
  /**
   * The server ended the person's membership of a company: the session is
   * read, once the tab's choices that run have ended. When the leave ended
   * it, the login page shows and the other tabs hear "signed-out".
   */
  readonly left: () => void;
  /**
   * The person's own data changed, such as the name: the session takes the
   * person as updateMe answered it, but for the language, which
   * languageChanged alone changes. A read that began before may hold the
   * person as they were: its answer is dropped, and the read is made again.
   * A choice's answer that comes after keeps this person, and when it holds
   * another, the session is read once the choices have ended. `over` gives
   * what the tab takes from the answer, over the person as the tab has them
   * now, when the answer may be from before some of that; else all of it.
   */
  readonly userChanged: (user: User, over?: (now: User) => User) => void;
  /** "Språk" saved a language: the session takes it from updateMe's answer, as userChanged takes the rest, and nothing else of that answer. */
  readonly languageChanged: (user: User) => void;
  /**
   * A change of the person's own data may be made though its answer never
   * came, or came from before another change: getMe's answer and the session
   * are read again. The session has the person right once one of the two has
   * answered, also when both fail now.
   */
  readonly readPersonAgain: () => void;
  /**
   * How many times the tab has heard of the person's own data: from a read of
   * getMe or of the session, or from a change that is made, or may be. A call
   * whose answer finds another count than there was as it was sent may be
   * older than what the page shows.
   */
  readonly personNews: () => number;
  /**
   * An object that stands for the person signed in, the key of a WeakMap for
   * what a page keeps of them beside the cache. It stays while the session
   * cannot be read. Another person has another one, and so has the same
   * person after a logout or the end of the session: nothing of the last
   * one's is kept then (D19).
   */
  readonly personKey: () => object;
  /** Reads the session, and nothing else: "Fortsätt" of the idle warning, so the server counts a call. Gives the failure, which leaves the page as it is. */
  readonly keep: () => Promise<Failure | undefined>;
  /** What the tab's return asks first: `check` gets the read that the return brings, and runs it, or not. Until the function that it gives back is called. */
  readonly beforeReturn: (check: (read: () => void) => void) => () => void;
  /**
   * Ends once no read of the session runs, or waits for one or for a choice
   * of company to end, and the page has what the last one gave: the person,
   * the company and its cache, whose reads have started. At once when there
   * is none.
   */
  readonly readsEnded: () => Promise<void>;
}

/** A choice of company that the tab has started. */
export interface Choosing {
  /**
   * Whether the session may take the choice's answer: no later choice of
   * the tab's, no logout, its own or another tab's that it has heard of, no
   * end of the session and no sign-in that a page made itself came after the
   * choice started. An answer after them is older than they are, and is
   * dropped.
   */
  readonly current: () => boolean;
  /**
   * Ends the choice, after chose() or a failure, or once its answer is
   * dropped; `took` is the answer of the server that took it, or nothing
   * when the call failed. The other tabs hear of a choice that the server
   * took, also when a later choice has started meanwhile and its answer is
   * dropped: then the session is read once all the tab's choices have ended.
   * An answer that a logout or an end dropped moves no tab.
   * `unanswered` says that the call got no answer, so that the server may
   * have taken the choice: the session is read once, and `told` gets it
   * before the page does. When it works in the choice's company, the other
   * tabs hear of it; and when the choice is `current`, `told` gives it to
   * chose(), and the read changes nothing more. A refusal says nothing of an
   * earlier try of the same company that got no answer: when that try still
   * waits for a read, `told` hears it instead. After an answer that a later
   * choice made the tab drop, `told` hears the read behind both. When a read
   * finds the company of a choice with no answer, it tells that one alone,
   * which speaks for them all.
   */
  readonly done: (took: Session | undefined, told: (session: Session) => void, unanswered: boolean) => void;
}

const SessionContext = createContext<SessionApi | undefined>(undefined);

/** The session of the page. */
export function useSession(): SessionApi {
  const api = useContext(SessionContext);
  if (api === undefined) {
    throw new Error("useSession needs a SessionProvider.");
  }
  return api;
}

/** The session's person and company, which key its cache, its routes and its frame. */
export function keyOf(session: Session): string {
  return `${session.user.id}/${session.company?.id ?? ""}`;
}

/** The person signed in, by their id: "" when nobody is, and undefined while the session is not known, as when it could not be read. */
export function personOf(state: SessionState): string | undefined {
  return state.status === "signed-in" ? state.session.user.id : state.status === "signed-out" ? "" : undefined;
}

/** Whether two answers hold the person's own data alike. A field that only one of them has, such as a first name filled in since, makes them differ. */
function alike(one: User, other: User): boolean {
  return (Object.keys({ ...one, ...other }) as (keyof User)[]).every((field) => one[field] === other[field]);
}

/** Which cache the page uses: one for each person and company, and one while no one is signed in. */
function cacheKeyOf(state: SessionState): string {
  return state.status === "signed-in" ? keyOf(state.session) : "";
}

/** The key of getMe's answer in the cache: the person, the company and the session's permissions there (plan 2.6). */
export const ME_QUERY_KEY = ["me"] as const;

/** The key of getMyAppearance's answer in the cache: the person's values, over which a save goes (appearance-changes.tsx). Its query gives this array itself. */
export const APPEARANCE_QUERY_KEY = ["appearance"] as const;

/** The cache that the page shows, and its key. */
interface Shown {
  readonly key: string;
  readonly cache: QueryClient;
}

/**
 * The meta of a query that the tab reads again after each read of the
 * session, and each choice of a company, that keeps the person and the
 * company, such as on the tab's return: the person's appearance, which
 * another tab may have saved meanwhile (D33). The session is read first (D41).
 * A query gives this object itself.
 */
export const READ_AGAIN_WITH_SESSION = { readAgainWithSession: true } as const;

/**
 * Reads again the queries of the cache that the page shows that a new
 * session brings, when it keeps the key. A read of them that runs began
 * before, so it is dropped first: a first one would else go on, and its
 * answer count as fresh. With no session, whose read has failed, it only
 * marks them old: who needs them next reads them first. A read that the page
 * itself waits for goes on then, since nothing would make another. But one
 * of the person's values over some that the page has is made again: a save
 * goes over what it brings, so that is to be from after the tab's return.
 *
 * The server takes the permissions anew at each choice of a company, the
 * company that the page shows too (select-company.ts). After such a choice,
 * `chosen`, which keeps the key and the cache, getMe's answer goes, and is
 * read again, once: the frame shows nothing that needs a permission until
 * the new answer comes.
 */
function readAgainWithSession(shown: Shown | undefined, session?: Session, chosen?: boolean): void {
  if (!shown || (session && shown.key !== keyOf(session))) {
    return;
  }
  const { cache } = shown;
  const again = ({ meta }: Query) => meta === READ_AGAIN_WITH_SESSION;
  void cache.cancelQueries({ predicate: again, type: session ? "all" : "inactive" });
  if (chosen) {
    void cache.resetQueries({ queryKey: ME_QUERY_KEY });
  }
  void cache.invalidateQueries({ predicate: again, refetchType: session ? "active" : "none" });
  if (!session) {
    // Only what the page waits for still runs. TanStack Query lets a first read, with no values behind it, go on.
    void cache.refetchQueries({ queryKey: APPEARANCE_QUERY_KEY, fetchStatus: "fetching" });
  }
}

/**
 * A cache of the server's data, kept in memory only. A tab re-reads the
 * session before it refetches (D41), and a reconnect reads again only what
 * has not succeeded, so it keeps no session with nobody there (U1).
 */
function newCache(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { refetchOnWindowFocus: false, refetchOnReconnect: ({ state }) => state.status !== "success", retry: false } },
  });
}

/** Why the tab reads the session: its own read or another tab's news, the tab's return, a leave of a company, or, with nothing else to read, "Fortsätt" of the idle warning, and a change or a choice of company with no answer. */
type Why = "news" | "back" | "left" | "kept";

/** Runs it at once: what the tab's return does with its read of the session when nothing asks first, and most reads with their answer. */
const atOnce = (run: () => void) => {
  run();
};

export function SessionProvider({ children }: { readonly children: ReactNode }) {
  const client = useClient();
  const [state, setState] = useState<SessionState>({ status: "loading" });
  // What the tab has taken last, which React shows a moment later.
  const taken = useRef(state);
  const [idleTimeout, setIdleTimeout] = useState<Session["idleTimeout"] | undefined>(undefined);
  // The person signed in, or nobody (personKey).
  const signedInAs = useRef({ person: "" });
  const take = useCallback((next: SessionState) => {
    taken.current = next;
    const person = personOf(next);
    if (person !== undefined && person !== signedInAs.current.person) {
      signedInAs.current = { person };
    }
    setState(next);
    setIdleTimeout(next.status === "signed-in" ? next.session.idleTimeout : undefined);
  }, []);
  // Each session that the tab sets itself: a read of its own, a choice's
  // answer, a logout, the end of the session. A read's answer that comes
  // after a later one is older than it, and is dropped.
  const sets = useRef(0);
  // Each choice of company that the tab starts. A read's answer that comes
  // after a choice started is dropped too, and the session is read once
  // more after the choice has ended, since the choice may have failed.
  const starts = useRef(0);
  // Each logout, of the tab's own or that another tab tells of, and each end
  // of the session. A choice's answer that comes after one is dropped: the
  // session it gives has ended.
  const ends = useRef(0);
  const [logouts, setLogouts] = useState(0);
  // The choices whose calls got no answer, by their companies: the start of the last one of each, and what hears where the
  // session works. Until a read that began after them has answered. The last choice whose answer the tab dropped waits
  // here too, under no company, since the other tabs have heard of it.
  const waits = useRef(new Map<string | undefined, readonly [number, (session: Session) => void]>());
  // Each change of the person's own data that the tab took from updateMe's
  // answer, and each change or choice of company that got no answer. A
  // read's answer that comes after one may be from before it: the read is
  // made again.
  const users = useRef(0);
  // Each answer of a read that tells of the person: getMe's and the session's.
  const told = useRef(0);
  // The person as the tab has them, from the last read, choice or change, also while the session could not be read. A
  // choice's answer may hold them as they were, so the tab keeps these.
  const mine = useRef<User | undefined>(undefined);
  // Whether a change of the person's own data may be made that the tab does not know of. Until the session or getMe has answered.
  const unsure = useRef(false);
  // The reads that run, the choices that run, and the read that news or a
  // return asked for meanwhile.
  const reading = useRef(0);
  const choices = useRef(0);
  const again = useRef<Why | undefined>(undefined);
  // Whether a read runs, or has ended and does not show yet; what waits for that (readsEnded); and a count of the reads
  // that ended, whose effect comes once React has put on the page what they gave.
  const unshown = useRef(false);
  const waiting = useRef<(() => void)[]>([]);
  const [readsDone, setReadsDone] = useState(0);
  // The leaves whose read has not yet found the session live or ended. A
  // read that finds it ended tells the other tabs, since the leave may have
  // ended it.
  const leaves = useRef(0);
  // The cache that the page shows, as last rendered: a choice that keeps its key reads the permissions again there.
  const shown = useRef<Shown | undefined>(undefined);
  // The tab's end of the channel to the other tabs.
  const tabs = useRef<Tabs | undefined>(undefined);
  // What the tab's return asks before it reads the session: the idle warning.
  const returning = useRef(atOnce);
  /** The person with this id has changed their own data: `change` gives them as they are now, from the person that the tab has. */
  const changePerson = useCallback((id: string, change: (had: User) => User) => {
    users.current += 1;
    if (mine.current?.id !== id) {
      return;
    }
    const user = change(mine.current);
    mine.current = user;
    const now = taken.current;
    if (now.status === "signed-in" && now.session.user.id === id) {
      // Not take(): the idle time that another tab told stays.
      taken.current = { status: "signed-in", session: { ...now.session, user } };
      setState(taken.current);
    }
  }, []);
  const userChanged = useCallback(
    (user: User, over: (now: User) => User = () => user) => {
      changePerson(user.id, (now) => ({ ...over(now), language: now.language }));
    },
    [changePerson],
  );
  const languageChanged = useCallback(
    ({ id, language }: User) => {
      changePerson(id, (had) => ({ ...had, language }));
    },
    [changePerson],
  );
  /** After a change with no answer: takes the person from getMe's answer, when it came after the change and no read of the session runs that may tell. */
  const takeFromMe = useCallback(() => {
    const me = shown.current?.cache.getQueryState<Me>(ME_QUERY_KEY);
    if (unsure.current && reading.current === 0 && me?.data !== undefined && !me.isInvalidated) {
      unsure.current = false;
      userChanged(me.data.user);
    }
  }, [userChanged]);
  const reads = useMemo(() => {
    /** Tells the other tabs of a choice of the company that the server took: the idle time there, which a frozen tab needs before it can read the session, and the news. */
    const tellChoice = ({ idleTimeout }: Session) => {
      tabs.current?.tellIdleTimeout(idleTimeout);
      tabs.current?.tell("company");
    };
    /**
     * Reads the session. A failure but a 401 shows the server-failed look,
     * whose new cache drops the old company's, since the session may have
     * moved; a read on the tab's return, after a leave or for "Fortsätt"
     * that fails keeps the page as it is, and the next call shows it. Gives
     * the failure.
     */
    const once = async (why: Why): Promise<Failure | undefined> => {
      reading.current += 1;
      unshown.current = true;
      const ofLiveSession = sessionOfNow();
      const at = { sets: sets.current, starts: starts.current, users: users.current, leaves: leaves.current };
      let next: SessionState | undefined;
      let failure: Failure | undefined;
      try {
        next = { status: "signed-in", session: await call((options) => client.getSession(options)) };
      } catch (error) {
        failure = failureOf(error);
        next = failure.kind === "signed-out" ? { status: "signed-out" } : why === "news" ? { status: "failed", failure } : undefined;
      }
      reading.current -= 1;
      // The picker moves with startTransition: a read that finds the company which the tab has taken, and the page does not
      // show yet, comes on the page with that move, and not before it.
      const key = next && cacheKeyOf(next);
      const show = key === cacheKeyOf(taken.current) && key !== shown.current?.key ? startTransition : atOnce;
      show(() => {
        setReadsDone((count) => count + 1);
      });
      // A choice started, the person's data changed, or a page signed a person in itself, while the read ran: the read is made again, as it was asked.
      if (sets.current === at.sets && (starts.current !== at.starts || users.current !== at.users || !ofLiveSession())) {
        queue(why);
        readAgain();
        return failure;
      }
      if (sets.current === at.sets && next?.status === "signed-in") {
        // The read tells the choice of the company that it finds, or else each choice that waits, once. The last choice takes
        // the session itself (chose), and so sets it.
        const { session } = next;
        const waiting = waits.current;
        const here = waiting.get(session.company?.id);
        waits.current = new Map();
        if (here) {
          tellChoice(session);
        }
        for (const [, tell] of here ? [here] : waiting.values()) {
          tell(session);
        }
      }
      if (sets.current === at.sets && next !== undefined) {
        const answer = next;
        show(() => {
          take(answer);
        });
        unsure.current = false;
        if (next.status === "signed-in") {
          mine.current = next.session.user;
          told.current += 1;
          tabs.current?.tellIdleTimeout(next.session.idleTimeout);
          if (why !== "kept") {
            // News is a choice, a sign-in or a logout, the tab's own choices among them: a choice may have kept the key.
            readAgainWithSession(shown.current, next.session, why === "news");
          }
        }
      }
      // The leaves that came before this read have their answer, unless it
      // failed: a session that ended is told to the other tabs, once.
      if (next !== undefined && next.status !== "failed") {
        if (next.status === "signed-out" && at.leaves > 0) {
          tabs.current?.tell("signed-out");
        }
        leaves.current -= at.leaves;
      }
      takeFromMe();
      // The tab's return, whose news this read did not bring. The session is a new object, as after each read: a save tells by it that a read of the values from before says nothing of them now.
      if (next === undefined && why !== "kept") {
        taken.current = { ...taken.current };
        readAgainWithSession(shown.current);
      }
      readAgain();
      return failure;
    };
    /** Keeps one more read for later. News wins over a return, so a failure of that read shows the failed look, and either over "kept", which reads the session alone. */
    const queue = (why: Why) => {
      if (again.current === undefined || (again.current !== "news" && why !== "kept")) {
        again.current = why;
      }
    };
    /** A read again, after another tab's news, when the tab comes back or after a leave: one at a time, and none while the tab's own choice runs. */
    const run = (why: Why) => {
      if (reading.current > 0 || choices.current > 0) {
        queue(why);
        return;
      }
      void once(why);
    };
    /** The read that news or a return asked for while a read or a choice ran. */
    const readAgain = () => {
      const why = again.current;
      again.current = undefined;
      if (why !== undefined) {
        run(why);
      }
    };
    return { once, queue, run, readAgain, tellChoice };
  }, [client, take, takeFromMe]);
  // The tab's own read: at start, after a sign-in, and when the person asks
  // to try again. Its answer is newer than that of any read that runs.
  const read = useCallback(async () => {
    sets.current += 1;
    await reads.once("news");
  }, [reads]);
  /** The session that the tab's choices were made in is over. */
  const endChoices = useCallback(() => {
    ends.current += 1;
    waits.current = new Map();
  }, []);
  const ended = useCallback(() => {
    sets.current += 1;
    endChoices();
    mine.current = undefined;
    unsure.current = false;
    take({ status: "signed-out" });
  }, [take, endChoices]);
  useEffect(() => {
    void read();
  }, [read]);
  useEffect(() => onSignedOut(ended), [ended]);
  // Another tab's news and the tab's return, heard from the start. News or a
  // return that comes while a read runs, the first read among them, or
  // while the tab's own choice runs, brings one more read once it has ended,
  // so no news is lost (D41). After another tab's logout the read may find
  // the session of a sign-in that came since, of the same person in the same
  // company, so the logout counts by its news. A logout whose news does not
  // reach the tab, as in a browser that gives the tab no channel to the other
  // one, ends nothing here but what the read finds.
  useEffect(() => {
    const opened = openTabs(
      (news) => {
        if (news === "signed-out") {
          endChoices();
          setLogouts((count) => count + 1);
        }
        reads.run("news");
      },
      (heard) => {
        // The idle warning has it at once: in a frozen tab the return comes before React's own render, and looks at the clock.
        flushSync(() => {
          setIdleTimeout((had) => (had === undefined ? had : heard));
        });
      },
    );
    tabs.current = opened;
    const back = () => {
      if (document.visibilityState === "visible") {
        returning.current(() => {
          reads.run("back");
        });
      }
    };
    const online = () => {
      if (unsure.current || waits.current.size > 0) {
        reads.run("kept");
      }
    };
    window.addEventListener("focus", back);
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", back);
    return () => {
      opened.close();
      tabs.current = undefined;
      window.removeEventListener("focus", back);
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", back);
    };
  }, [reads, endChoices]);
  const signedIn = useCallback(async () => {
    signedInOnPage();
    await read();
    tabs.current?.tell("signed-in");
  }, [read]);
  const chose = useCallback(
    (session: Session) => {
      sets.current += 1;
      const known = mine.current;
      const user = known?.id === session.user.id ? known : session.user;
      mine.current = user;
      take({ status: "signed-in", session: { ...session, user } });
      readAgainWithSession(shown.current, session, true);
      // The answer holds the person as they were before a change, or as another tab has changed them since: a read tells.
      if (!alike(user, session.user)) {
        reads.run("back");
      }
    },
    [reads, take],
  );
  const choosing = useCallback(
    (companyId: string, again: boolean): Choosing => {
      starts.current += 1;
      choices.current += 1;
      const ofLiveSession = sessionOfNow();
      const started = starts.current;
      const endsThen = ends.current;
      const current = () => starts.current === started && ends.current === endsThen && ofLiveSession();
      /** Whether a later choice of the tab's has started since, with no logout and no end of the session. */
      const later = () => starts.current !== started && ends.current === endsThen;
      return {
        current,
        done: (took, told, unanswered) => {
          choices.current -= 1;
          if (current() || later()) {
            const waiting = waits.current.get(companyId);
            if (took) {
              reads.tellChoice(took);
              if (later()) {
                waits.current.set("", [0, told]);
              } else {
                // The answer tells also of an earlier try of the company that got none.
                waits.current.delete(companyId);
              }
            } else if (waiting ? waiting[0] < started : unanswered) {
              // A later choice of the same company, from another list, would wait on.
              waits.current.set(companyId, [started, told]);
            }
            if (unanswered || later()) {
              // A read that runs may have begun before the server took it. When a later choice started while this one ran,
              // the session is read once both have ended, since the server may have taken either last.
              users.current += 1;
              reads.queue(later() ? "news" : "kept");
            } else if (again && took) {
              // The answer may be the first try's, whose idle time has changed since: a read tells.
              reads.queue("back");
            }
          }
          reads.readAgain();
        },
      };
    },
    [reads],
  );
  const loggedOut = useCallback(() => {
    ended();
    tabs.current?.tell("signed-out");
  }, [ended]);
  const left = useCallback(() => {
    leaves.current += 1;
    reads.run("left");
  }, [reads]);
  const readPersonAgain = useCallback(() => {
    // Nobody is signed in any more, or the session shows as failed, which its own read ends.
    if (taken.current.status !== "signed-in") {
      return;
    }
    // A read that runs may have begun before the change.
    users.current += 1;
    unsure.current = true;
    void shown.current?.cache.invalidateQueries({ queryKey: ME_QUERY_KEY });
    reads.run("kept");
  }, [reads]);
  const personNews = useCallback(() => users.current + told.current, []);
  const personKey = useCallback(() => signedInAs.current, []);
  const keep = useCallback(() => reads.once("kept"), [reads]);
  const beforeReturn = useCallback((check: (read: () => void) => void) => {
    returning.current = check;
    return () => {
      returning.current = atOnce;
    };
  }, []);
  const key = cacheKeyOf(state);
  // The key names the person and the company, so each gets a cache of its
  // own, which goes when the key changes or the page ends.
  const cache = useMemo(newCache, [key]);
  useEffect(() => {
    shown.current = { key, cache };
    const heard = cache.getQueryCache().subscribe((event) => {
      if (event.type === "updated" && event.action.type === "success") {
        told.current += event.query.queryHash === hashKey(ME_QUERY_KEY) ? 1 : 0;
        takeFromMe();
      }
    });
    return () => {
      heard();
      cache.clear();
    };
  }, [key, cache, takeFromMe]);
  const readsEnded = useCallback(async () => {
    if (unshown.current || again.current !== undefined) {
      await new Promise<void>((resolve) => {
        waiting.current.push(resolve);
      });
    }
  }, []);
  // The effects of what stands inside have run before this one, so a new company's frame has started its reads.
  useEffect(() => {
    if (reading.current > 0 || again.current !== undefined) {
      return;
    }
    unshown.current = false;
    for (const end of waiting.current.splice(0)) {
      end();
    }
  }, [readsDone]);
  const api = useMemo(
    () => ({ state, taken, idleTimeout, read, ended, signedIn, chose, choosing, logouts, loggedOut, left, userChanged, languageChanged, readPersonAgain, personNews, personKey, keep, beforeReturn, readsEnded }),
    [state, idleTimeout, read, ended, signedIn, chose, choosing, logouts, loggedOut, left, userChanged, languageChanged, readPersonAgain, personNews, personKey, keep, beforeReturn, readsEnded],
  );
  return (
    <SessionContext value={api}>
      <QueryClientProvider client={cache}>{children}</QueryClientProvider>
    </SessionContext>
  );
}
