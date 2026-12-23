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
// and reads on through the new cursors until it holds as many rows as it
// showed: the rows shown, and the row with focus, stay until the new rows
// take their place. When the server refuses a cursor of those new pages
// too, the refusal shows. Both lists are kept in the session's cache, which
// holds one person's data only (D19).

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

/** A page of "Alla företag" as listCompanies answers it; `again` marks the pages that a list that started again read at once, given as one. */
type CompanyPage = Awaited<ReturnType<Operations["listCompanies"]>> & { readonly again?: true };

/**
 * Where a next page starts: the cursor of the page before, whether a
 * refusal of that cursor may start the list again, and how many rows the
 * list shows, which a list that starts again reads at once.
 */
interface NextPage {
  readonly cursor: string;
  readonly mayStartAgain: boolean;
  readonly shown: number;
}

/** Whether the server refused the cursor: one that it did not make for this list, or made before it restarted (docs/api.md). */
function cursorRefused(error: unknown): boolean {
  const failure = failureOf(error);
  return failure.kind === "refused" && failure.problem.errors?.some((problem) => problem.code === "cursor-invalid") === true;
}

/** Where the pages that the person sees start: at the last page that the list started again with. */
function lastStart(pages: readonly CompanyPage[]): number {
  return pages.reduce((found, one, index) => (one.again === true ? index : found), 0);
}

/** The pages that the person sees: those from the last page that the list started again with. */
function fromLastStart(data: InfiniteData<CompanyPage, NextPage | undefined>): InfiniteData<CompanyPage, NextPage | undefined> {
  const start = lastStart(data.pages);
  return start === 0 ? data : { pages: data.pages.slice(start), pageParams: data.pageParams.slice(start) };
}

/**
 * "Alla företag", or the matches of the query: `rows` at a time, the next
 * page through the cursor of the last. A cursor that the server refuses
 * starts the list again from its first page, once: the list reads on
 * through the new cursors until it holds as many rows as it showed, and
 * gives them as one page, which takes the place of the pages shown, so
 * their rows keep their nodes. No cursor of those new pages may start the
 * list again, so a server that refuses each cursor gets its refusal shown,
 * not an endless run of calls.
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
        if (!pageParam.mayStartAgain || !cursorRefused(error)) {
          throw error;
        }
      }
      // The list starts again, and reads as many rows as it showed before it shows them.
      let page = await read();
      const items = [...page.items];
      while (items.length < pageParam.shown && page.nextCursor !== undefined) {
        page = await read(page.nextCursor);
        items.push(...page.items);
      }
      return { ...page, items, again: true };
    },
    initialPageParam: undefined as NextPage | undefined,
    getNextPageParam: (last, pages): NextPage | undefined =>
      last.nextCursor === undefined
        ? undefined
        : { cursor: last.nextCursor, mayStartAgain: last.again !== true, shown: pages.slice(lastStart(pages)).reduce((sum, one) => sum + one.items.length, 0) },
    select: fromLastStart,
  });
}
