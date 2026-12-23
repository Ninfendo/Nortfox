// SPDX-License-Identifier: AGPL-3.0-only

// The lists of the company picker and the switcher (plan 2.5, D30): the
// search, "Senaste" and "Alla företag", from the server. The search sends
// the text as typed, once the person has paused for 200 ms, so a word costs
// one call, not one per key. A key that moves to a row or chooses one ends
// the pause at once, so it never acts on the rows of the last query. The
// server matches the name, and the
// organisation number with or without the hyphen. "Senaste" is
// listRecentCompanies, the last three companies chosen. "Alla företag" is
// listCompanies, a page at a time through its cursor. When the server
// refuses a cursor, as it does each cursor it made before it restarted,
// the list starts again from its first page, as docs/api.md (Lists) says,
// and the rows shown stay until the new pages come; when it refuses the
// cursor of that new first page too, the refusal shows. Both lists are kept
// in the session's cache, which holds one person's data only (D19).

import type { CompanyChoice, Operations } from "@nortfox/client";
import { useInfiniteQuery, useQuery, type InfiniteData } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { call, failureOf } from "../api/call.ts";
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

/**
 * Whether the person has any company: the total of the whole list, read
 * with one row. After a leave, a search with no match cannot tell that.
 */
export function useCompanyTotal(enabled: boolean) {
  const client = useClient();
  return useQuery({
    queryKey: ["companies", "total"],
    queryFn: async ({ signal }): Promise<number> => (await call((options) => client.listCompanies({ limit: 1 }, options), { signal })).total,
    enabled,
  });
}

/** A page of "Alla företag" as listCompanies answers it; `again` marks the first page of a list that started again. */
type CompanyPage = Awaited<ReturnType<Operations["listCompanies"]>> & { readonly again?: true };

/** Where a next page starts: the cursor of the page before, and whether a refusal of that cursor may start the list again. */
interface NextPage {
  readonly cursor: string;
  readonly mayStartAgain: boolean;
}

/** Whether the server refused the cursor: one that it did not make for this list, or made before it restarted (docs/api.md). */
function cursorRefused(error: unknown): boolean {
  const failure = failureOf(error);
  return failure.kind === "refused" && failure.problem.errors?.some((problem) => problem.code === "cursor-invalid") === true;
}

/** The pages that the person sees: those from the last page that the list started again with. */
function fromLastStart(data: InfiniteData<CompanyPage, NextPage | undefined>): InfiniteData<CompanyPage, NextPage | undefined> {
  const start = data.pages.reduce((found, one, index) => (one.again === true ? index : found), 0);
  return start === 0 ? data : { pages: data.pages.slice(start), pageParams: data.pageParams.slice(start) };
}

/**
 * "Alla företag", or the matches of the query: `rows` at a time, the next
 * page through the cursor of the last. A cursor that the server refuses
 * starts the list again from its first page, once: the cursor of that new
 * first page may not start it again, so a server that refuses each cursor
 * gets its refusal shown, not an endless run of calls.
 */
export function useCompanyPages(query: string, rows: number) {
  const client = useClient();
  return useInfiniteQuery({
    queryKey: ["companies", "all", rows, query],
    queryFn: async ({ pageParam, signal }): Promise<CompanyPage> => {
      const read = (cursor?: string) =>
        call((options) => client.listCompanies({ ...(query === "" ? {} : { query }), limit: rows, ...(cursor === undefined ? {} : { cursor }) }, options), { signal });
      if (pageParam === undefined) {
        return read();
      }
      try {
        return await read(pageParam.cursor);
      } catch (error) {
        if (pageParam.mayStartAgain && cursorRefused(error)) {
          return { ...(await read()), again: true };
        }
        throw error;
      }
    },
    initialPageParam: undefined as NextPage | undefined,
    getNextPageParam: (last): NextPage | undefined => (last.nextCursor === undefined ? undefined : { cursor: last.nextCursor, mayStartAgain: last.again !== true }),
    select: fromLastStart,
  });
}
