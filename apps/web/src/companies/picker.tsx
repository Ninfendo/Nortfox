// SPDX-License-Identifier: AGPL-3.0-only

// The company picker without its page (plan 2.5;
// docs/design/screens/login.md, sections 5 and 6): the search, "Senaste" and
// "Alla företag". The picker's page (companies-page.tsx) shows it, where a
// pick calls selectCompany and each row has a menu, and so does the consent
// page of a client of the compatible API (oauth/compatible-consent.tsx),
// where a pick only carries the company to the next step. What a pick does,
// what a row carries beside its company, what the page says above the search,
// and what stands there when the person has no company are the page's. Focus
// starts in the search field; Down moves to the first row. Down during the
// search's pause moves to no row of the last query: it sends the search at
// once, and moves once its rows have come. A new query that takes away the
// row with focus gives focus back to the search field. The rows are one Tab
// stop: Up and Down move between them, Enter chooses, and each row's menu
// follows its row in the Tab order. The stop stays on the row the person
// moved to when rows come before it, as when Senaste comes after Alla företag
// or grows after a leave. "Senaste" hides while a search runs. "Alla företag"
// loads more as the page scrolls, and starts again from its first page,
// keeping its rows, when the server refuses a cursor (lists.ts). Its heading
// row carries the count line while the total is more than the rows shown
// (D30), in one status that stays while a search loads, so a screen reader
// reads the new count. A leave takes the row away, and the focus of its menu
// with it: focus goes to the row now in its place in the same list, or the
// one before it, or to the search field, or, after the last company, to the
// page's heading. A failure of the lists stands in their place, and the
// search stays; a failure of "Senaste" counts only while it shows. A person
// with no company sees the page's own empty state, and focus that the search
// field had goes to the page's heading, unless that state takes it. After a
// leave during a search with no match left, the whole list's total decides
// between the empty state and the search's "Inget företag matchar". While the
// lists load, a skeleton shows after 300 ms, and a thin line above them while
// they are read again. While the browser is offline, the rows say "Kräver
// anslutning" and pick nothing, and a read that the network dropped keeps the
// rows (list-failure.tsx).
// What went wrong with the row that a page says the person used shows under
// that row (UsedRow). The row may have gone: from Senaste, which a choice
// moves and a search hides, or from the pages of Alla företag that have
// come. Then it shows under the company's row in the other list, and above
// the lists when the page shows no row of the company, where its "Försök
// igen" gives its focus to the search field when it goes. It waits until both
// lists have answered, also when they are read again and its row has gone, and
// then keeps its place while the place is there, until the person picks a row
// or searches: a screen reader reads each new place anew, so a list that comes
// later moves it nowhere. A refusal that says that the person is not in the
// company any more ends with the company's rows: once it has stood at one and
// the lists, read again, have none, they say the same, and it shows no more.

import type { CompanyChoice, CompanySummary } from "@nortfox/client";
import { FieldError, Input, Spinner } from "@nortfox/ui";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { GivesFocus } from "../app/gives-focus.tsx";
import { Loading, Refreshing } from "../app/loading.tsx";
import { useOnline } from "../app/online.ts";
import { useTexts } from "../app/texts.tsx";
import { CompanyName } from "./company-name.tsx";
import { ListFailure, ListsOffline, queryProblemOf, useListReads } from "./list-failure.tsx";
import { PAGE_ROWS, SEARCH_MAX_LENGTH, useCompanyPages, useCompanyTotal, useRecentCompanies, useSearch } from "./lists.ts";

/** A row of one of the two lists, and its place there: a company can stand in both. */
export interface PickerRow {
  readonly key: string;
  readonly choice: CompanyChoice;
  readonly list: "recent" | "all";
  readonly place: number;
}

/** What a page adds to a row. */
export interface RowParts {
  /** Whether the row's pick runs: the row is busy, with a spinner. */
  readonly busy: boolean;
  /** The row's menu at its far right, with the row's own tabIndex. */
  readonly menu: (tabIndex: number) => ReactNode;
  /** What went wrong with the row's action, under the row. */
  readonly under: ReactNode;
}

/** The row that the person picked last, whose pick runs or failed. */
export interface UsedRow {
  readonly key: string;
  readonly companyId: string;
  /** How many rows the person has picked on the page. Each pick shows at its own row, and a try again where the last one's failure stands. */
  readonly picks: number;
  /** What went wrong, for above the lists. */
  readonly failure: ReactNode;
  /** Given when what went wrong is that the person is not in the company any more, which lists with no row of it say too: runs once they do, when the failure is over. */
  readonly onGone: (() => void) | undefined;
}

/** A company that the person left on the page, and the row that they left it from. */
export interface LeftCompany {
  readonly company: CompanySummary;
  readonly from: PickerRow | undefined;
}

export interface CompanyPickerProps {
  /** The page's heading, which takes the focus that the search field had when the person has no company. */
  readonly heading: RefObject<HTMLHeadingElement | null>;
  /** The person picked a row, while the browser is online. */
  readonly onPick: (row: PickerRow) => void;
  /** What stands in the lists' place for a person with no company. */
  readonly none: ReactNode;
  /** What the page says above the search, such as that the company picked is gone: it asks for another one, so a person with no company does not get it. */
  readonly above?: ReactNode;
  /** Whether focus starts in the search field: not when the page has a message that takes it. */
  readonly autoFocus?: boolean | undefined;
  /** What the page adds to each row; without it a row holds its company alone. `isUsed` says that the row is the one of `used`, or stands in for it. */
  readonly partsOf?: ((row: PickerRow, isUsed: boolean) => RowParts) | undefined;
  /** The row that the person picked last, for what went wrong there: the picker finds its place, also when the row has gone. */
  readonly used?: UsedRow | undefined;
  /** The companies that the person has left on the page, the last one last: their rows are gone, and a status names the last. None where a person cannot leave one. */
  readonly left?: readonly LeftCompany[] | undefined;
}

/** The place of a company with no row on the page: no row has this key. */
const ABOVE_LISTS = "above-lists";

/** The place of a refusal that has ended with the company's rows, until the page has let it go (UsedRow.onGone): it shows nowhere, and no row has this key either. */
const ENDED = "ended";

/** Where the used row's failure stands: at a row, by its key, or above the lists; and the pick and the search that the place is for. At a row that has gone it shows nowhere. */
interface Place {
  readonly at: string;
  readonly key: string;
  readonly picks: number;
  readonly query: string;
}

/** What the lists show, for the used row's place among them. */
interface ShownLists {
  readonly rows: readonly PickerRow[];
  readonly query: string;
  /** Whether a list has not answered yet. */
  readonly loading: boolean;
  /** Whether a list that has answered is read again. */
  readonly readAgain: boolean;
  /** Whether the lists' failure stands in their place, so they show no row. */
  readonly failed: boolean;
}

/**
 * The place for the used row's failure among the rows that the page shows:
 * `was` while it is there, for the same pick and search; else the used row
 * itself; else, once the lists have come, the company's row in the other
 * list, or above them. While a search loads, what stands above the lists
 * stays, and what stood at a row has gone with it. While the lists are read
 * again, what stood at a row that has gone waits for the other list. A
 * refusal that ends with the company's rows waits for lists that failed too.
 */
function placeOf({ key, companyId, picks, onGone }: UsedRow, { rows, query, loading, readAgain, failed }: ShownLists, was: Place | undefined): Place | undefined {
  const has = (at: string) => rows.some((row) => row.key === at);
  const kept = was?.key === key && was.picks === picks ? was : undefined;
  if (kept?.at === ENDED) {
    return kept;
  }
  if (kept?.query === query) {
    if (kept.at === ABOVE_LISTS || has(kept.at) || loading || readAgain || (onGone !== undefined && failed)) {
      return kept;
    }
  } else if (loading && !has(key)) {
    return kept?.at === ABOVE_LISTS ? kept : undefined;
  }
  const row = has(key) ? key : rows.find(({ choice }) => choice.company.id === companyId)?.key;
  return { at: row ?? (onGone !== undefined && kept?.query === query ? ENDED : ABOVE_LISTS), key, picks, query };
}

export function CompanyPicker({ heading, onPick, none, above, autoFocus = true, partsOf, used, left }: CompanyPickerProps) {
  const texts = useTexts();
  const { t } = texts;
  const { online } = useOnline();
  // A new query takes the rows away, and the focus of one of them with it:
  // whether a row had focus is noted while the page still shows them.
  const rowsBox = useRef<HTMLDivElement>(null);
  const fromRows = useRef(false);
  const onQuery = useCallback(() => {
    fromRows.current = rowsBox.current?.contains(document.activeElement) === true;
  }, []);
  const { typed, setTyped, query, flush } = useSearch(onQuery);
  const searching = query !== "";
  const recent = useRecentCompanies(!searching);
  const pages = useCompanyPages(query, PAGE_ROWS);
  // "Alla företag" shows from its first answer on, and stays while a new
  // query loads, so the status in its heading row keeps its node and only
  // its text changes: a screen reader reads the new count.
  const [listed, setListed] = useState(false);
  if (!listed && pages.data !== undefined) {
    setListed(true);
  }
  const searchId = useId();

  const lastLeft = left?.at(-1);
  const rowsOf = (list: PickerRow["list"], choices: readonly CompanyChoice[]): readonly PickerRow[] =>
    choices
      .filter(({ company }) => left?.some((one) => one.company.id === company.id) !== true)
      .map((choice, place) => ({ key: `${list}:${choice.company.id}`, choice, list, place }));
  const recentRows = searching ? [] : rowsOf("recent", recent.data ?? []);
  const all = pages.data?.pages.flatMap((one) => one.items) ?? [];
  const allRows = rowsOf("all", all);
  const rows = [...recentRows, ...allRows];
  const first = pages.data?.pages[0];
  // The total less the rows that the person has left meanwhile, until the lists are read again.
  const total = first === undefined ? undefined : first.total - (all.length - allRows.length);

  // The rows' one Tab stop: the row that the person moved to, by its key,
  // so it stays the stop when rows come before it, as when Senaste comes
  // after Alla företag or grows after a leave; and its index, for when
  // that row has gone.
  const [active, setActive] = useState<{ readonly key: string | undefined; readonly index: number }>({ key: undefined, index: 0 });
  const rowButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);
  /** Moves to a row: each caller gives the index of a row that is there. */
  const focusRow = (index: number) => {
    setActive({ key: rows[index]?.key, index });
    rowButtons.current[index]?.focus();
  };
  const found = rows.findIndex((row) => row.key === active.key);
  const current = found >= 0 ? found : Math.min(active.index, Math.max(rows.length - 1, 0));
  // The row that a leave started from has gone. A company can stand in both lists, and both its rows go: the row now in
  // its place is in the same list (#211).
  useEffect(() => {
    const from = lastLeft?.from;
    // Focus that the person put elsewhere meanwhile stays there.
    if (from !== undefined && document.activeElement === document.body) {
      const [offset, length] = from.list === "recent" ? [0, recentRows.length] : [recentRows.length, allRows.length];
      const row = length > 0 ? rowButtons.current[offset + Math.min(from.place, length - 1)] : undefined;
      (row ?? searchRef.current ?? heading.current)?.focus();
    }
  }, [lastLeft]);
  useEffect(() => {
    // Focus that the person put elsewhere stays there.
    if (fromRows.current && document.activeElement === document.body) {
      searchRef.current?.focus();
    }
    fromRows.current = false;
  }, [query]);

  const more = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage, dataUpdatedAt } = pages;
  // A watch reports the end at its start, and then only when it comes into
  // view or leaves it: each page that comes starts a new watch, since a page
  // that adds no row, as when the list starts again, leaves the end in view.
  useEffect(() => {
    const end = more.current;
    if (end === null || !hasNextPage) {
      return undefined;
    }
    const watch = new IntersectionObserver((seen) => {
      if (seen.some((entry) => entry.isIntersecting) && !isFetchingNextPage) {
        void fetchNextPage();
      }
    });
    watch.observe(end);
    return () => {
      watch.disconnect();
    };
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, dataUpdatedAt]);

  const { failure: listFailure, retrying, waits } = useListReads(recent, pages, query);
  const queryProblem = queryProblemOf(listFailure, texts);
  const [lastPlace, setPlace] = useState<Place | undefined>(undefined);
  const failed = listFailure !== undefined;
  const place =
    used &&
    placeOf(
      used,
      {
        rows: failed ? [] : rows,
        query,
        loading: pages.isPending || (!searching && recent.isPending),
        readAgain: pages.isRefetching || (!searching && recent.isRefetching),
        failed,
      },
      lastPlace,
    );
  if (place !== lastPlace) {
    setPlace(place);
  }
  const ended = place?.at === ENDED;
  useEffect(() => {
    if (ended) {
      used?.onGone?.();
    }
  }, [ended]);
  const reason = online ? undefined : t("outside.needs-connection");
  // A search with no match after a leave may hide that the person has no
  // company left: the whole list's total decides, and until it answers the
  // page says neither. When it cannot be read, the search's line shows.
  const checkWhole = searching && total === 0 && lastLeft !== undefined;
  const whole = useCompanyTotal(checkWhole);
  const wholeKnown = whole.isSuccess && !whole.isFetching;
  const noneLeft = checkWhole && wholeKnown && whole.data === 0;
  const noMatch = searching && total === 0 && (!checkWhole || whole.isError || (wholeKnown && whole.data > 0));
  const empty = listFailure === undefined && (searching ? noneLeft : total === 0);
  // The empty state takes the search field away, which had focus while the
  // lists loaded: focus goes to the page's heading. Focus that the person
  // put elsewhere stays there.
  useEffect(() => {
    if (empty && document.activeElement === document.body) {
      heading.current?.focus();
    }
  }, [empty]);

  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "ArrowDown") {
      return;
    }
    if (typed !== query) {
      // The rows on the page are the last query's: the new query goes at once, and Down moves once its rows have come.
      event.preventDefault();
      flush();
    } else if (rows.length > 0) {
      event.preventDefault();
      focusRow(0);
    }
  };
  const onRowKey = (index: number) => (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusRow(Math.min(index + 1, rows.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (index === 0) {
        searchRef.current?.focus();
      } else {
        focusRow(index - 1);
      }
    }
  };
  const list = (shown: readonly PickerRow[], offset: number) => (
    <ul className="flex flex-col gap-1">
      {shown.map((row) => {
        const index = offset + row.place;
        const parts = partsOf?.(row, row.key === place?.at);
        const tabIndex = index === current ? 0 : -1;
        return (
          <li key={row.key} className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                ref={(element) => {
                  rowButtons.current[index] = element;
                }}
                tabIndex={tabIndex}
                onFocus={() => {
                  setActive({ key: row.key, index });
                }}
                onKeyDown={onRowKey(index)}
                onClick={() => {
                  // While the browser is offline, the row says why it chooses nothing (rules.md, section 5).
                  if (online) {
                    onPick(row);
                  }
                }}
                aria-busy={parts?.busy === true || undefined}
                aria-disabled={reason !== undefined || undefined}
                aria-describedby={reason === undefined ? undefined : `${searchId}-offline`}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-md p-2 text-left not-aria-disabled:hover:bg-muted"
              >
                <CompanyName choice={row.choice} reason={reason} />
                {parts?.busy === true && <Spinner />}
              </button>
              {parts?.menu(tabIndex)}
            </div>
            {parts?.under}
          </li>
        );
      })}
    </ul>
  );

  const shownCount = allRows.length;
  // The lists load: a skeleton once they have taken 300 ms, and a line while they are read again (rules.md, section 5).
  const loading = listFailure === undefined && pages.isPending && !waits;
  const lists =
    listFailure === undefined ? (
      <>
        <Refreshing active={pages.isRefetching || recent.isRefetching} />
        {loading && <Loading />}
        {waits && <ListsOffline />}
        {recentRows.length > 0 && <Section title={t("companies.recent")}>{list(recentRows, 0)}</Section>}
        {listed && (
          <Section
            title={t("companies.all")}
            heading={
              <p role="status" className="text-sm text-muted-foreground">
                {total !== undefined && total > shownCount && <span>{t("companies.count", { shown: shownCount, total })}</span>}
                {isFetchingNextPage && <span> {t("companies.loading-more")}</span>}
              </p>
            }
          >
            {noMatch ? <p className="wrap-anywhere">{t("companies.no-match", { text: query })}</p> : list(allRows, recentRows.length)}
            <div ref={more} />
          </Section>
        )}
      </>
    ) : (
      <ListFailure
        failure={listFailure}
        retrying={retrying}
        search={searchRef}
        onRetry={() => {
          void recent.refetch();
          void pages.refetch();
        }}
      />
    );
  // The confirmation of a leave is one status in every state, the empty
  // state after the last company too: a screen reader reads a status whose
  // text changes, and may not read one that comes with its text in it.
  return (
    <div className="flex flex-col gap-4">
      {!empty && above}
      {!empty && (
        <div className="flex flex-col gap-1">
          <Input
            ref={searchRef}
            type="search"
            autoFocus={autoFocus}
            value={typed}
            maxLength={SEARCH_MAX_LENGTH}
            onChange={(event) => {
              setTyped(event.target.value);
            }}
            onKeyDown={onSearchKey}
            aria-label={t("companies.search")}
            aria-invalid={queryProblem !== undefined}
            aria-describedby={queryProblem === undefined ? undefined : `${searchId}-error`}
            placeholder={t("companies.search")}
            className="h-10"
          />
          <FieldError id={`${searchId}-error`}>{queryProblem}</FieldError>
        </div>
      )}
      {left !== undefined && (
        <p role="status" className="text-sm text-muted-foreground wrap-anywhere">
          {lastLeft !== undefined && t("companies.left", { company: lastLeft.company.name })}
        </p>
      )}
      {reason !== undefined && (
        <span id={`${searchId}-offline`} hidden>
          {reason}
        </span>
      )}
      {!empty && place?.at === ABOVE_LISTS && <GivesFocus to={searchRef}>{used?.failure}</GivesFocus>}
      <div ref={rowsBox} aria-busy={loading || undefined} className="relative flex flex-col gap-4">
        {empty ? none : lists}
      </div>
    </div>
  );
}

/** A list with its heading, a region named by it. The heading row may carry more, such as the count line. */
function Section({ title, heading, children }: { readonly title: string; readonly heading?: ReactNode; readonly children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={id} className="text-sm font-medium text-muted-foreground">
          {title}
        </h2>
        {heading}
      </div>
      {children}
    </section>
  );
}
