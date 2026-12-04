// SPDX-License-Identifier: AGPL-3.0-only

// The browser's session (plan 2.1): the app reads it with getSession at
// start, again after a sign-in, and when the person asks to try again. A 401
// of any call ends it on the page (D32), and so does a logout. The data
// cache is TanStack Query's, one cache for each person and company: a new
// person or company, or the end of the session, drops the old cache, and
// nothing of it is kept anywhere else (D19).

import type { Session } from "@nortfox/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { call, failureOf, onSignedOut, type Failure } from "../api/call.ts";
import { useClient } from "../api/client.ts";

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

export function SessionProvider({ children }: { readonly children: ReactNode }) {
  const client = useClient();
  const [state, setState] = useState<SessionState>({ status: "loading" });
  const read = useCallback(async () => {
    try {
      const session = await call((options) => client.getSession(options));
      setState({ status: "signed-in", session });
    } catch (error) {
      const failure = failureOf(error);
      setState(failure.kind === "signed-out" ? { status: "signed-out" } : { status: "failed", failure });
    }
  }, [client]);
  const ended = useCallback(() => {
    setState({ status: "signed-out" });
  }, []);
  useEffect(() => {
    void read();
  }, [read]);
  useEffect(() => onSignedOut(ended), [ended]);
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
  const api = useMemo(() => ({ state, read, ended }), [state, read, ended]);
  return (
    <SessionContext value={api}>
      <QueryClientProvider client={cache}>{children}</QueryClientProvider>
    </SessionContext>
  );
}
