// SPDX-License-Identifier: AGPL-3.0-only

// The company picker's page, /companies (issue #13, I15 to I18 and I21;
// plan 2.5; docs/design/screens/login.md, section 5): a page of its own,
// without the frame, after every login and from the switcher's "Alla
// företag". Its heading, who is signed in and "Logga ut från NortFox" show
// in every state. Focus starts in the search field; Down moves to the first
// row. Down during the search's pause moves to no row of the last query: it
// sends the search at once, and moves once its rows have come. A new query
// that takes away the row with focus gives focus back to the search field.
// The rows are one Tab stop: Up and Down move between them, Enter
// chooses, and each row's menu follows its row in the Tab order. The stop
// stays on the row the person moved to when rows come before it, as when
// Senaste comes after Alla företag or grows after a leave. "Senaste"
// hides while a search runs. "Alla företag" loads more as the page scrolls,
// and starts again from its first page, keeping its rows, when the server
// refuses a cursor (lists.ts). Its heading row carries the count line while
// the total is more than the rows shown (D30), in one status that stays
// while a search loads, so a screen reader reads the new count. Choosing a
// row lands on Startsida,
// in one move with the new session, so the picker does not render again in
// the new company.
// What went wrong with a row's action shows under the row the person used
// alone, though the company may stand in both lists, and it is the failure
// of the last action the person took there; the page that a move to an
// earlier choice's company brings shows the later choice's failure under
// its row (choose.tsx). A second choice while one
// runs starts nothing and hides no failure, and so does a second leave; a
// choice and a leave may run at once, each failure under its own row. A
// leave takes the row away, and the focus of its menu with it: focus goes
// to the row now in its place, or the one before it, or to the search
// field, or, after the last company, to the page's heading. After a leave
// the session is read (leave.tsx), so the login page follows only when the
// leave ended the session. A failure of the lists stands in their place,
// and the search stays; a failure of "Senaste" counts only while it shows.
// A person with no company sees the empty state, and focus that the search
// field had goes to the page's heading. After a leave during a search with
// no match left, the whole list's total decides between the empty state and
// the search's "Inget företag matchar". After "Koppla ihop med befintligt
// NortFox ID" on the invitation page, a notice under the heading says that
// the person is now in the company (login.md, section 7); the router gives
// it (router.tsx).

import type { CompanyChoice, CompanySummary, Session } from "@nortfox/client";
import type { Message } from "@nortfox/i18n";
import { FieldError, Input } from "@nortfox/ui";
import { useQueryClient } from "@tanstack/react-query";
import { CircleCheck } from "lucide-react";
import { startTransition, useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { useGo } from "../app/go.tsx";
import { LogoutButton } from "../app/logout.tsx";
import { OutsidePage } from "../app/outside.tsx";
import { useSession } from "../app/session.tsx";
import { texts } from "../texts.ts";
import { refusalTextOf, useChoose } from "./choose.tsx";
import { CompanyName } from "./company-name.tsx";
import { RowMenu, useLeave } from "./leave.tsx";
import { ListFailure, listFailureOf, queryProblemOf } from "./list-failure.tsx";
import { PAGE_ROWS, SEARCH_MAX_LENGTH, useCompanyPages, useCompanyTotal, useRecentCompanies, useSearch } from "./lists.ts";
import { RowFailure } from "./row-failure.tsx";

/** A row of one of the two lists. */
interface Row {
  readonly key: string;
  readonly choice: CompanyChoice;
}

/**
 * The row whose leave started last, and which started last, a choice or a
 * leave. The row whose choice started last is the choice's own (choose.tsx).
 * A click that starts nothing, while another choice or leave runs, moves
 * neither.
 */
interface Acted {
  readonly leave?: string;
  readonly last: "choose" | "leave";
}

export default function CompaniesPage({ session, notice }: { readonly session: Session; readonly notice?: Message | undefined }) {
  const { user } = session;
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <OutsidePage wide>
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold outline-none">
        {texts.t("companies.title")}
      </h1>
      {notice !== undefined && (
        <p role="status" className="flex items-start gap-2 rounded-lg bg-ok-tint p-3 text-ok-ink">
          <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0">{texts.text(notice)}</span>
        </p>
      )}
      <p className="text-muted-foreground">
        {user.name}, {user.email}
      </p>
      <LogoutButton />
      <Picker heading={heading} />
    </OutsidePage>
  );
}

function Picker({ heading }: { readonly heading: RefObject<HTMLHeadingElement | null> }) {
  const { t } = texts;
  const go = useGo();
  const cache = useQueryClient();
  const { chose } = useSession();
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
  const [left, setLeft] = useState<readonly string[]>([]);
  const [leftName, setLeftName] = useState<string | undefined>(undefined);
  // The move to Startsida and the new session are one update: the router
  // moves in a transition, so the session alone would first render this
  // page again in the new company.
  const onChosen = useCallback(
    (chosen: Session) => {
      startTransition(() => {
        go("/");
        chose(chosen);
      });
    },
    [go, chose],
  );
  const { choice, choose } = useChoose("picker", onChosen);
  // The session is read after each leave (leave.tsx): when the leave ended it, the login page follows.
  const onLeft = useCallback(
    (company: CompanySummary) => {
      setLeft((ids) => [...ids, company.id]);
      setLeftName(company.name);
      void cache.invalidateQueries({ queryKey: ["companies"] });
    },
    [cache],
  );
  const { departure, leave } = useLeave(onLeft);
  // The row the person left from: a company can stand in both lists, and the failure of an action shows under its row alone.
  const [acted, setActed] = useState<Acted | undefined>(undefined);
  const searchId = useId();

  const kept = (choices: readonly CompanyChoice[]) => choices.filter(({ company }) => !left.includes(company.id));
  const recentRows: readonly Row[] = searching ? [] : kept(recent.data ?? []).map((one) => ({ key: `recent:${one.company.id}`, choice: one }));
  const allChoices = kept(pages.data?.pages.flatMap((one) => one.items) ?? []);
  const allRows: readonly Row[] = allChoices.map((one) => ({ key: `all:${one.company.id}`, choice: one }));
  const rows = [...recentRows, ...allRows];
  const loaded = pages.data?.pages.flatMap((one) => one.items).length ?? 0;
  const first = pages.data?.pages[0];
  // The total less the rows that the person has left meanwhile, until the lists are read again.
  const total = first === undefined ? undefined : first.total - (loaded - allChoices.length);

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
  // The index of the row whose leave the person chose last, until that leave has taken the row away.
  const leftFrom = useRef<number | undefined>(undefined);
  const lastRow = rows.length - 1;
  useEffect(() => {
    const index = leftFrom.current;
    leftFrom.current = undefined;
    // Focus that the person put elsewhere meanwhile stays there.
    if (index !== undefined && document.activeElement === document.body) {
      (rowButtons.current[Math.min(index, lastRow)] ?? searchRef.current ?? heading.current)?.focus();
    }
  }, [left]);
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

  const listFailure = listFailureOf(recent, pages, searching);
  const queryProblem = queryProblemOf(listFailure);
  // A search with no match after a leave may hide that the person has no
  // company left: the whole list's total decides, and until it answers the
  // page says neither. When it cannot be read, the search's line shows.
  const checkWhole = searching && total === 0 && left.length > 0;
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
  const list = (shown: readonly Row[], offset: number) => (
    <ul className="flex flex-col gap-1">
      {shown.map((row, place) => {
        const index = offset + place;
        const { company } = row.choice;
        const choseHere = choice?.at === row.key;
        const leftHere = acted?.leave === row.key;
        // The row's last action: a choice and a leave of the same row show the failure of the one that started last.
        const used = choseHere && leftHere ? acted.last : choseHere ? "choose" : leftHere ? "leave" : undefined;
        const chosen = choseHere ? choice : undefined;
        const departed = leftHere && departure?.companyId === company.id ? departure : undefined;
        const failure = used === "choose" ? chosen?.failure : used === "leave" ? departed?.failure : undefined;
        const startChoice = () => {
          if (choose(company.id, undefined, row.key)) {
            setActed((was) => ({ ...was, last: "choose" }));
          }
        };
        const startLeave = () => {
          if (leave(company)) {
            leftFrom.current = index;
            setActed((was) => ({ ...was, leave: row.key, last: "leave" }));
          }
        };
        return (
          <li key={row.key} className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                ref={(element) => {
                  rowButtons.current[index] = element;
                }}
                tabIndex={index === current ? 0 : -1}
                onFocus={() => {
                  setActive({ key: row.key, index });
                }}
                onKeyDown={onRowKey(index)}
                onClick={startChoice}
                aria-busy={chosen !== undefined && chosen.failure === undefined ? true : undefined}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-md p-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
              >
                <CompanyName choice={row.choice} />
              </button>
              <RowMenu
                company={company}
                tabIndex={index === current ? 0 : -1}
                onLeave={startLeave}
              />
            </div>
            {failure !== undefined && (
              <RowFailure
                failure={failure}
                failedText={used === "choose" ? t("companies.choose-failed") : t("companies.leave-failed")}
                refusalText={refusalTextOf}
                onRetry={used === "choose" ? startChoice : startLeave}
              />
            )}
          </li>
        );
      })}
    </ul>
  );

  const shownCount = allRows.length;
  const lists =
    listFailure === undefined ? (
      <>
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
            {noMatch ? <p>{t("companies.no-match", { text: query })}</p> : list(allRows, recentRows.length)}
            <div ref={more} />
          </Section>
        )}
      </>
    ) : (
      <ListFailure
        failure={listFailure}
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
      {!empty && (
        <div className="flex flex-col gap-1">
          <Input
            ref={searchRef}
            type="search"
            autoFocus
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
      <p role="status" className="text-sm text-muted-foreground">
        {leftName !== undefined && t("companies.left", { company: leftName })}
      </p>
      <div ref={rowsBox} className="contents">
        {empty ? <p>{t("companies.none")}</p> : lists}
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
