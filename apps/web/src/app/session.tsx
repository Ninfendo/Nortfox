// SPDX-License-Identifier: AGPL-3.0-only

// The browser's session (plan 2.1): the app reads it with getSession at
// start, again after a sign-in, and when the person asks to try again. A
// company choice gives the session in selectCompany's answer, which the page
// takes as it is (plan 2.5). A 401 of any call ends it on the page (D32),
// and so does a logout. The data cache is TanStack Query's, one cache for
// each person and company: a new person or company, or the end of the
// session, drops the old cache, and nothing of it is kept anywhere else
// (D19). The session is the browser's, so a sign-in, a choice and a logout
// reach the browser's other tabs (tabs.ts, D41). A tab that hears one, and
// a tab that gains focus or becomes visible, reads the session again, and
// shows the session's company, the picker or the login page. No news is
// lost, and no answer older than the tab's own change of the session is
// taken.

import type { Session } from "@nortfox/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { call, failureOf, onSignedOut, type Failure } from "../api/call.ts";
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
  /** The session has ended: the page drops the cache and shows the login page. */
  readonly ended: () => void;
  /** A sign-in succeeded: the page reads the session, and the other tabs hear of it. */
  readonly signedIn: () => Promise<void>;
  /** A company was chosen: the page takes the session that selectCompany answered, and the other tabs hear of it. */
  readonly chose: (session: Session) => void;
  /**
   * A choice of company has started, and the function this gives ends it,
   * after chose() or a failure: a read of the session that runs meanwhile is
   * dropped, and news that comes meanwhile is read once the choice has ended.
   */
  readonly choosing: () => () => void;
  /** The person logged out, or left the company the session worked in: the session has ended, and the other tabs hear of it. */
  readonly loggedOut: () => void;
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

/** Which cache the page uses: one for each person and company, and one while no one is signed in. */
function cacheKeyOf(state: SessionState): string {
  return state.status === "signed-in" ? `${state.session.user.id}/${state.session.company?.id ?? ""}` : "";
}

/** A cache of the server's data, kept in memory only. A tab re-reads the session before it refetches (D41). */
function newCache(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: false } } });
}

/** Why the tab reads the session again: another tab's news, or the tab's return. */
type Why = "news" | "back";

export function SessionProvider({ children }: { readonly children: ReactNode }) {
  const client = useClient();
  const [state, setState] = useState<SessionState>({ status: "loading" });
  // Each change of the session that the tab makes itself: a read, a choice,
  // a logout, the end of the session. A read's answer that comes after a
  // later change is older than it, and is dropped.
  const changes = useRef(0);
  const read = useCallback(async () => {
    changes.current += 1;
    try {
      const session = await call((options) => client.getSession(options));
      setState({ status: "signed-in", session });
    } catch (error) {
      const failure = failureOf(error);
      setState(failure.kind === "signed-out" ? { status: "signed-out" } : { status: "failed", failure });
    }
  }, [client]);
  const ended = useCallback(() => {
    changes.current += 1;
    setState({ status: "signed-out" });
  }, []);
  useEffect(() => {
    void read();
  }, [read]);
  useEffect(() => onSignedOut(ended), [ended]);
  // A read again, after another tab's news or when the tab comes back, once
  // the page has its first answer. One runs at a time. News or a return that
  // comes while one runs, or while the tab's own choice runs, brings one
  // more read once it has ended, so no news is lost (D41). A read after news
  // that fails, but for a 401, shows the server-failed look, whose new cache
  // drops the old company's: the session may have moved. A read on the
  // tab's return that fails keeps the page as it is; the next call shows it.
  const settled = state.status === "signed-in" || state.status === "signed-out";
  const reading = useRef(false);
  const choices = useRef(0);
  const again = useRef<Why | undefined>(undefined);
  const reread = useMemo(() => {
    const run = async (why: Why): Promise<void> => {
      if (reading.current || choices.current > 0) {
        again.current = again.current === "news" ? "news" : why;
        return;
      }
      reading.current = true;
      const at = changes.current;
      let next: SessionState | undefined;
      try {
        next = { status: "signed-in", session: await call((options) => client.getSession(options)) };
      } catch (error) {
        const failure = failureOf(error);
        next = failure.kind === "signed-out" ? { status: "signed-out" } : why === "news" ? { status: "failed", failure } : undefined;
      }
      reading.current = false;
      if (next !== undefined && changes.current === at) {
        setState(next);
      }
      readAgain();
    };
    /** The read that news or a return asked for while a read or a choice ran. */
    const readAgain = () => {
      const why = again.current;
      again.current = undefined;
      if (why !== undefined) {
        void run(why);
      }
    };
    return { run, readAgain };
  }, [client]);
  const tabs = useRef<Tabs | undefined>(undefined);
  useEffect(() => {
    if (!settled) {
      return undefined;
    }
    const opened = openTabs(() => void reread.run("news"));
    tabs.current = opened;
    const back = () => {
      if (document.visibilityState === "visible") {
        void reread.run("back");
      }
    };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      opened.close();
      tabs.current = undefined;
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [settled, reread]);
  const signedIn = useCallback(async () => {
    await read();
    tabs.current?.tell("signed-in");
  }, [read]);
  const chose = useCallback((session: Session) => {
    changes.current += 1;
    setState({ status: "signed-in", session });
    tabs.current?.tell("company");
  }, []);
  const choosing = useCallback(() => {
    changes.current += 1;
    choices.current += 1;
    return () => {
      choices.current -= 1;
      reread.readAgain();
    };
  }, [reread]);
  const loggedOut = useCallback(() => {
    changes.current += 1;
    setState({ status: "signed-out" });
    tabs.current?.tell("signed-out");
  }, []);
  const key = cacheKeyOf(state);
  // The key names the person and the company, so each gets a cache of its
  // own, which goes when the key changes or the page ends.
  const cache = useMemo(newCache, [key]);
  useEffect(
    () => () => {
      cache.clear();
    },
    [cache],
  );
  const api = useMemo(() => ({ state, read, ended, signedIn, chose, choosing, loggedOut }), [state, read, ended, signedIn, chose, choosing, loggedOut]);
  return (
    <SessionContext value={api}>
      <QueryClientProvider client={cache}>{children}</QueryClientProvider>
    </SessionContext>
  );
}
