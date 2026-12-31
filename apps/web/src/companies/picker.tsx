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
// once, and moves once its rows have come. The focus may go with what holds
// it: a row, with its open menu, that a new query or a new read of the lists
// takes away, or the "Försök igen" of a failure. It then goes to the row's
// button while the row stays, and else to the search field, but not once the
// person has put it elsewhere. The rows are one Tab stop: Up and Down move
// between them, Enter chooses, and each row's menu follows its row in the Tab
// order. The stop stays on the row the person moved to when rows come
// before it, as when Senaste comes after Alla företag or grows after a
// leave. "Senaste" hides while a search runs. "Alla företag" loads more as
// the page scrolls, and starts again from its first page, keeping its rows,
// when the server refuses a cursor (lists.ts). Its heading row carries the
// count line while the total is more than the rows shown (D30), in one
// status that stays while a search loads, so a screen reader reads the new
// count. A leave takes the row away, and the focus of its menu with it:
// focus goes to the row now in its place in the same list, or the one
// before it, or to the search field, or, after the last company, to the
// page's heading. A failure of the lists stands in their place, and the
// search stays; a failure of "Senaste" counts only while it shows. A person
// with no company sees the page's own empty state, and focus that the
// search field had goes to the page's heading, unless that state takes it.
// After a leave during a search with no match left, the whole list's total
// decides between the empty state and the search's "Inget företag matchar".
// While the lists load, a skeleton shows after 300 ms, and a thin line
// above them while they are read again. While the browser is offline, the
// rows say "Kräver anslutning" and pick nothing, and a read that the
// network dropped keeps the rows (list-failure.tsx).
// What went wrong with the row that a page says the person used shows under
// that row (UsedRow). The row may have gone: from Senaste, which a choice
// moves and a search hides, or from the pages of Alla företag that have
// come. Then it shows under the company's row in the other list, and above
// the lists when the page shows no row of the company. It waits until both
// lists have answered, also when they are read again and its row has gone, and
// then keeps its place while the place is there, until the person picks a row
// or searches: a screen reader reads each new place anew, so a list that comes
// later moves it nowhere. A refusal that says that the person is not in the
// company any more shows also when its row went before it came. Once it has
// shown, it ends with the next leave that starts, once that one succeeds: above
// the lists at once, where it names no company and the leave's confirmation
// stands right there; and under a row when the lists, read again, have no row
// of the company and say the same. Any other leave ends nothing, so nobody
// misses the refusal, which goes above the lists when its row goes. It stays
// there when a search ends, though the rows from before the search may hold one
// of the company until the lists have been read again: also while the browser
// is offline, and those reads wait, for as long as they do. The confirmation of
// a leave goes when the person's next choice starts, so no
// search brings a refusal of that choice under it. A leave that ends after the
// choice started, before its refusal has come or while it shows, confirms all
// the same: then the refusal can stand right under the words about another
// company, also with no search.

import type { CompanyChoice, CompanySummary } from "@nortfox/client";
import { FieldError, Input, Spinner } from "@nortfox/ui";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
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
  /** Given when what went wrong is that the person is not in the company any more, which lists with no row of it say too: runs once that refusal has shown and is over. None while the pick runs again. */
  readonly onGone: (() => void) | undefined;
  /** How many leaves the person has started on the page. */
  readonly leaves: number;
}

/** A company that the person left on the page, and the row that they left it from. */
export interface LeftCompany {
  readonly company: CompanySummary;
  readonly from: PickerRow | undefined;
  /** Its place among the leaves that the person has started on the page: 1 for the first. */
  readonly leave: number;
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
  /** The companies that the person has left on the page, the last one last: their rows are gone. None where a person cannot leave one. */
  readonly left?: readonly LeftCompany[] | undefined;
  /** Whether a status names the last of them: until the person's next choice. */
  readonly confirms?: boolean | undefined;
}

/** The place of a company with no row on the page: no row has this key. */
const ABOVE_LISTS = "above-lists";

/** The place of a refusal that is over, until the page has let it go (UsedRow.onGone): it shows nowhere, and no row has this key either. */
const ENDED = "ended";

/** Where the used row's failure stands, and the pick that the place is for. */
interface Place {
  /** A row, by its key, or above the lists. At a row that has gone the failure shows nowhere, and so it does with no place, while the lists load. */
  readonly at: string | undefined;
  /** The search that the place was found in; none while one loads. */
  readonly query: string | undefined;
  readonly key: string;
  readonly picks: number;
  /** How many leaves the person had started on the page when a refusal with an `onGone` first showed; none while none has. */
  readonly shownAfter: number | undefined;
}

/** What the lists show, for the used row's place among them. */
interface ShownLists {
  readonly rows: readonly PickerRow[];
  readonly query: string;
  /** Whether a list has not answered yet. */
  readonly loading: boolean;
  /** Whether a list that has answered is read again. */
  readonly readAgain: boolean;
  /** Whether such a read waits for the connection. */
  readonly paused: boolean;
  /** Whether the lists' failure stands in their place, so they show no row. */
  readonly failed: boolean;
  /** The place of the last leave that succeeded among those that the person has started on the page; 0 while none has. */
  readonly lastLeave: number;
}

/**
 * The place for the used row's failure among the rows that the page shows:
 * `was` while it is there, for the same pick and search; else the used row
 * itself; else, once the lists have come, the company's row in the other
 * list, or above them. While a search loads, what stands above the lists
 * stays, and what stood at a row has gone with it. While the lists are read
 * again, what stood at a row that has gone waits for the other list, and a
 * refusal that says that the person is not in the company any more, once it
 * has shown, for lists that failed too. Above the lists that refusal stays
 * while they are read again after a search, or wait for the connection to be,
 * whatever rows they show meanwhile, and it has no place there any more once a
 * leave that started after it had shown has succeeded.
 */
function placeOf({ key, companyId, picks }: UsedRow, { rows, query, loading, readAgain, paused, failed, lastLeave }: ShownLists, was: Place | undefined): Place {
  const has = (at: string | undefined) => rows.some((row) => row.key === at);
  const kept = was?.key === key && was.picks === picks ? was : undefined;
  const shown = kept?.shownAfter;
  const here = kept?.query === query;
  const loads = !here && loading && !has(key);
  const next = (): string | undefined => {
    if (kept?.at === ENDED) {
      return ENDED;
    }
    if (loads) {
      return kept?.at === ABOVE_LISTS ? ABOVE_LISTS : undefined;
    }
    if (here && (kept.at === ABOVE_LISTS || has(kept.at) || loading || readAgain || (shown !== undefined && failed))) {
      return kept.at;
    }
    // The search has changed, and its rows may be from before the refusal.
    if (kept?.at === ABOVE_LISTS && shown !== undefined && (readAgain || paused)) {
      return ABOVE_LISTS;
    }
    const row = has(key) ? key : rows.find(({ choice }) => choice.company.id === companyId)?.key;
    return row ?? ABOVE_LISTS;
  };
  const found = next();
  const at = found === ABOVE_LISTS && shown !== undefined && lastLeave > shown ? ENDED : found;
  const of = loads ? undefined : query;
  // The same object while nothing changes, since the picker keeps it as it renders.
  return kept !== undefined && kept.at === at && kept.query === of ? kept : { at, query: of, key, picks, shownAfter: shown };
}

export function CompanyPicker({ heading, onPick, none, above, autoFocus = true, partsOf, used, left, confirms }: CompanyPickerProps) {
  const texts = useTexts();
  const { t } = texts;
  const { online } = useOnline();
  const { typed, setTyped, query, flush } = useSearch();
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
  // What holds the focus in the lists, or in the failure above them, and the button of the row that it stands in. It may
  // go with the focus on it. What goes tells no blur.
  const held = useRef<{ readonly control: Element; readonly row: HTMLButtonElement | null } | undefined>(undefined);
  useEffect(() => {
    if (held.current === undefined || held.current.control.isConnected) {
      return;
    }
    const { row } = held.current;
    held.current = undefined;
    // After a leave, the focus has its new place already (above).
    if (document.activeElement === document.body) {
      (row?.isConnected === true ? row : searchRef.current)?.focus();
    }
  });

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
  const onPage = failed ? [] : rows;
  const place =
    used &&
    placeOf(
      used,
      {
        rows: onPage,
        query,
        loading: pages.isPending || (!searching && recent.isPending),
        readAgain: pages.isRefetching || (!searching && recent.isRefetching),
        paused: pages.isPaused || (!searching && recent.isPaused),
        failed,
        lastLeave: lastLeft?.leave ?? 0,
      },
      lastPlace,
    );
  if (place !== lastPlace) {
    setPlace(place);
  }
  // A refusal has shown once the page holds it: a render that React makes again at once, as when a read's failure comes, shows nothing.
  const showsFirst = used?.onGone !== undefined && place?.shownAfter === undefined && (place?.at === ABOVE_LISTS || onPage.some((row) => row.key === place?.at));
  useEffect(() => {
    if (showsFirst) {
      setPlace((was) => was && { ...was, shownAfter: used.leaves });
    }
  }, [showsFirst]);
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
          {confirms === true && lastLeft !== undefined && t("companies.left", { company: lastLeft.company.name })}
        </p>
      )}
      {reason !== undefined && (
        <span id={`${searchId}-offline`} hidden>
          {reason}
        </span>
      )}
      <div
        className="contents"
        onFocus={({ target }) => {
          // Also an open menu of a row: it shows outside the lists, and goes with its row.
          held.current = { control: target, row: target.closest("li")?.querySelector("button") ?? null };
        }}
        onBlur={({ target }) => {
          // The person has moved on. A control keeps its focus while the window has none.
          if (target !== document.activeElement) {
            held.current = undefined;
          }
        }}
      >
        {!empty && place?.at === ABOVE_LISTS && used?.failure}
        <div aria-busy={loading || undefined} className="relative flex flex-col gap-4">
          {empty ? none : lists}
        </div>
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
