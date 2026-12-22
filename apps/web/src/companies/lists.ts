// SPDX-License-Identifier: AGPL-3.0-only

// The lists of the company picker and the switcher (plan 2.5, D30): the
// search, "Senaste" and "Alla företag", from the server. The search sends
// the text as typed, once the person has paused for 200 ms, so a word costs
// one call, not one per key. A key that moves to a row or chooses one ends
// the pause at once, so it never acts on the rows of the last query. The
// server matches the name, and the
// organisation number with or without the hyphen. "Senaste" is
// listRecentCompanies, the last three companies chosen. "Alla företag" is
// listCompanies, a page at a time through its cursor. Both are kept in the
// session's cache, which holds one person's data only (D19).

import type { CompanyChoice } from "@nortfox/client";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { call } from "../api/call.ts";
import { useClient } from "../api/client.ts";

/** How long the search waits after the last key before it asks the server. */
export const SEARCH_PAUSE_MS = 200;

/** The longest search that listCompanies takes: its query is at most 200 characters (the contract's companies.ts). */
export const SEARCH_MAX_LENGTH = 200;

/** The rows of one page of "Alla företag" on the picker's page, as login.md's count line shows them. */
export const PAGE_ROWS = 40;

/** The rows of "Alla företag" in the switcher's popover (app-shell.md). */
export const POPOVER_ROWS = 12;

/** The search's wait: the page's own timers. A test replaces them, so the test decides when the wait ends. */
export const searchWait: { start: (end: () => void, ms: number) => number; stop: (wait: number) => void } = {
  start: (end, ms) => window.setTimeout(end, ms),
  stop: (wait) => {
    window.clearTimeout(wait);
  },
};

/** The search of a list: what the person typed, and the query that the lists show. */
export interface Search {
  readonly typed: string;
  readonly setTyped: (text: string) => void;
  /** The text that the lists show: what the person typed, once the person has paused for 200 ms. */
  readonly query: string;
  /** Ends the pause at once, so the query is what the person typed. */
  readonly flush: () => void;
}

/**
 * What the person typed, and the query: the same text, once the person has
 * paused for 200 ms, or at once when `flush` ends the pause, as a key that
 * moves to a row or chooses one does. Each key starts the wait again, from
 * the key's own event, and the wait ends with the page. `onQuery` runs
 * just before a new query takes the lists' rows away, while the page still
 * shows them.
 */
export function useSearch(onQuery?: () => void): Search {
  const [typed, setText] = useState("");
  const [query, setQuery] = useState("");
  const wait = useRef<number | undefined>(undefined);
  const stop = useCallback(() => {
    if (wait.current !== undefined) {
      searchWait.stop(wait.current);
    }
  }, []);
  const settle = useCallback(
    (text: string) => {
      onQuery?.();
      setQuery(text);
    },
    [onQuery],
  );
  const setTyped = useCallback(
    (text: string) => {
      setText(text);
      stop();
      wait.current = searchWait.start(() => {
        settle(text);
      }, SEARCH_PAUSE_MS);
    },
    [stop, settle],
  );
  const flush = useCallback(() => {
    stop();
    settle(typed);
  }, [stop, settle, typed]);
  useEffect(() => stop, [stop]);
  return { typed, setTyped, query, flush };
}

/** "Senaste": the companies the person chose last, the latest first. */
export function useRecentCompanies(enabled: boolean) {
  const client = useClient();
  return useQuery({
    queryKey: ["companies", "recent"],
    queryFn: async ({ signal }): Promise<readonly CompanyChoice[]> => (await call((options) => client.listRecentCompanies(options), { signal })).companies,
    enabled,
  });
}

/** "Alla företag", or the matches of the query: `rows` at a time, the next page through the cursor of the last. */
export function useCompanyPages(query: string, rows: number) {
  const client = useClient();
  return useInfiniteQuery({
    queryKey: ["companies", "all", rows, query],
    queryFn: ({ pageParam, signal }) =>
      call(
        (options) => client.listCompanies({ ...(query === "" ? {} : { query }), limit: rows, ...(pageParam === undefined ? {} : { cursor: pageParam }) }, options),
        { signal },
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor,
  });
}
