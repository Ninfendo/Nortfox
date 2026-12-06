// SPDX-License-Identifier: AGPL-3.0-only

// The company picker's page, /companies (issue #13, I15 to I18 and I21;
// plan 2.5; docs/design/screens/login.md, section 5): a page of its own,
// without the frame, after every login and from the switcher's "Alla
// företag". Its heading, who is signed in and "Logga ut från NortFox" show
// in every state. Focus starts in the search field; Down moves to the first
// row. The rows are one Tab stop: Up and Down move between them, Enter
// chooses, and each row's menu follows its row in the Tab order. "Senaste"
// hides while a search runs. "Alla företag" loads more as the page scrolls,
// and the count line shows while the total is more than the rows shown
// (D30). Choosing a row lands on Startsida. A person with no company sees
// the empty state.

import type { CompanyChoice, CompanySummary, Session } from "@nortfox/client";
import { Input } from "@nortfox/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { errorIdOf, failureOf } from "../api/call.ts";
import { ServerFailed } from "../app/failure.tsx";
import { useGo } from "../app/go.tsx";
import { LogoutButton } from "../app/logout.tsx";
import { OutsidePage } from "../app/outside.tsx";
import { useSession } from "../app/session.tsx";
import { texts } from "../texts.ts";
import { refusalTextOf, useChoose } from "./choose.ts";
import { CompanyName } from "./company-name.tsx";
import { RowMenu, useLeave } from "./leave.tsx";
import { PAGE_ROWS, useCompanyPages, useRecentCompanies, useSearch } from "./lists.ts";
import { RowFailure } from "./row-failure.tsx";

/** A row of one of the two lists. */
interface Row {
  readonly key: string;
  readonly choice: CompanyChoice;
}

export default function CompaniesPage({ session }: { readonly session: Session }) {
  const { user } = session;
  return (
    <OutsidePage wide>
      <h1 className="text-2xl font-semibold">{texts.t("companies.title")}</h1>
      <p className="text-muted-foreground">
        {user.name}, {user.email}
      </p>
      <LogoutButton />
      <Picker session={session} />
    </OutsidePage>
  );
}

function Picker({ session }: { readonly session: Session }) {
  const { t } = texts;
  const go = useGo();
  const cache = useQueryClient();
  const { chose, loggedOut } = useSession();
  const { typed, setTyped, query } = useSearch();
  const searching = query !== "";
  const recent = useRecentCompanies(!searching);
  const pages = useCompanyPages(query, PAGE_ROWS);
  const [left, setLeft] = useState<readonly string[]>([]);
  const [leftName, setLeftName] = useState<string | undefined>(undefined);
  const onChosen = useCallback(
    (chosen: Session) => {
      go("/");
      chose(chosen);
    },
    [go, chose],
  );
  const { choice, choose } = useChoose(onChosen);
  const onLeft = useCallback(
    (company: CompanySummary) => {
      if (company.id === session.company?.id) {
        loggedOut();
        return;
      }
      setLeft((ids) => [...ids, company.id]);
      setLeftName(company.name);
      void cache.invalidateQueries({ queryKey: ["companies"] });
    },
    [session.company?.id, loggedOut, cache],
  );
  const { departure, leave } = useLeave(onLeft);

  const kept = (choices: readonly CompanyChoice[]) => choices.filter(({ company }) => !left.includes(company.id));
  const recentRows: readonly Row[] = searching ? [] : kept(recent.data ?? []).map((one) => ({ key: `recent:${one.company.id}`, choice: one }));
  const allChoices = kept(pages.data?.pages.flatMap((one) => one.items) ?? []);
  const allRows: readonly Row[] = allChoices.map((one) => ({ key: `all:${one.company.id}`, choice: one }));
  const rows = [...recentRows, ...allRows];
  const loaded = pages.data?.pages.flatMap((one) => one.items).length ?? 0;
  const first = pages.data?.pages[0];
  // The total less the rows that the person has left meanwhile, until the lists are read again.
  const total = first === undefined ? undefined : first.total - (loaded - allChoices.length);

  const [active, setActive] = useState(0);
  const rowButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);
  /** Moves to a row: each caller gives the index of a row that is there. */
  const focusRow = (index: number) => {
    setActive(index);
    rowButtons.current[index]?.focus();
  };
  const current = Math.min(active, Math.max(rows.length - 1, 0));

  const more = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = pages;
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
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  // The confirmation of a leave stays in every state, the empty state after the last company too.
  const confirmation = (
    <p role="status" className="text-sm text-muted-foreground">
      {leftName !== undefined && t("companies.left", { company: leftName })}
    </p>
  );
  if (recent.isError || pages.isError) {
    const failure = failureOf(recent.error ?? pages.error);
    return (
      <ServerFailed
        text={t("companies.list-failed")}
        errorId={errorIdOf(failure)}
        onRetry={() => {
          void recent.refetch();
          void pages.refetch();
        }}
      />
    );
  }
  if (!searching && total === 0) {
    return (
      <>
        {confirmation}
        <p>{t("companies.none")}</p>
      </>
    );
  }

  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" && rows.length > 0) {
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
        const failure = choice?.companyId === company.id ? choice.failure : departure?.companyId === company.id ? departure.failure : undefined;
        const retry = () => {
          if (choice?.companyId === company.id) {
            choose(company.id);
          } else {
            leave(company);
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
                  setActive(index);
                }}
                onKeyDown={onRowKey(index)}
                onClick={() => {
                  choose(company.id);
                }}
                aria-busy={choice?.companyId === company.id && choice.failure === undefined ? true : undefined}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-md p-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
              >
                <CompanyName choice={row.choice} />
              </button>
              <RowMenu
                company={company}
                tabIndex={index === current ? 0 : -1}
                onLeave={() => {
                  leave(company);
                }}
              />
            </div>
            {failure !== undefined && (
              <RowFailure
                failure={failure}
                failedText={choice?.companyId === company.id ? t("companies.choose-failed") : t("companies.leave-failed")}
                refusalText={refusalTextOf}
                onRetry={retry}
              />
            )}
          </li>
        );
      })}
    </ul>
  );

  const shownCount = allRows.length;
  return (
    <div className="flex flex-col gap-4">
      <Input
        ref={searchRef}
        type="search"
        autoFocus
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
        onKeyDown={onSearchKey}
        aria-label={t("companies.search")}
        placeholder={t("companies.search")}
        className="h-10"
      />
      {confirmation}
      {recentRows.length > 0 && <Section title={t("companies.recent")}>{list(recentRows, 0)}</Section>}
      {pages.data !== undefined && (
        <Section title={t("companies.all")}>
          {searching && total === 0 ? <p>{t("companies.no-match", { text: query })}</p> : list(allRows, recentRows.length)}
          <p role="status" className="text-sm text-muted-foreground">
            {total !== undefined && total > shownCount && <span>{t("companies.count", { shown: shownCount, total })}</span>}
            {isFetchingNextPage && <span> {t("companies.loading-more")}</span>}
          </p>
          <div ref={more} />
        </Section>
      )}
    </div>
  );
}

/** A list with its heading, a region named by it. */
function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="text-sm font-medium text-muted-foreground">
        {title}
      </h2>
      {children}
    </section>
  );
}
