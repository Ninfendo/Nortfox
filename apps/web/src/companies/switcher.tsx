// SPDX-License-Identifier: AGPL-3.0-only

// The company switcher at the top of the sidebar, "Byt företag" (issue #13;
// plan 2.5; docs/design/app-shell.md, Company switcher). Its button shows
// the current company's initials on the menu's primary colour, its name and
// its organisation number. It opens a popover, 300 px wide and never wider
// than the screen less 32 px (D54), nor taller than the room that the
// screen leaves it, with focus in its search, which works
// as the picker's does. Without a search: "Senaste" and up to 12 rows of
// "Alla företag", with the count line when there are more; with one, the
// matches, up to 12; where the room is short, the list scrolls between the
// search and the foot. The current company has a check. Up and Down move,
// and the list scrolls to keep the active row in view; Enter switches. The
// active row is kept by its list and its company, so it stays the same row
// when Senaste comes after Alla företag and the rows below move.
// During the search's pause Up, Down and Enter reach no row of the last
// query: they send the search at once, and reach its rows once they have
// come. Esc closes and gives focus back to the button, and "Alla företag"
// at its foot opens the picker's page. A failure of the lists stands in their
// place, and the search stays; a failure of "Senaste" counts only while it
// shows, so not during a search. While the failure shows, no row and no
// count line show, and the keys reach no row. The active row has a fill,
// and in a contrast theme an outline. A switch calls selectCompany
// with a key, and its row is busy with a spinner while it runs; the frame
// takes the session it answers. The frame keeps the
// choice: a switch that fails after the popover closed, or after the sheet
// closed, shows its failure once the popover opens again, and "Försök
// igen" sends the same key. So does the frame that a move to an earlier
// choice's company brings (choose.tsx). Each opening is a list of its own, which
// chooses one company at a time. When the sidebar is
// collapsed to its icons, the button shows the initials alone, and keeps
// the name and the number for a screen reader and as a tooltip while the
// popover is closed. The tooltip lies over "Meny", so it takes no pointer:
// a click there reaches the toggle. While the lists load, a
// skeleton shows after 300 ms; each opening reads them again, and the rows
// it showed stay where they are, with the thin line above them (rules.md,
// section 5). While the browser is offline, each row and "Alla företag" say
// "Kräver anslutning" and do nothing; a read that the network dropped keeps
// the rows, and where "Alla företag" has none yet the same words stand, as a
// status beside the listbox, which holds rows alone, or in its place when
// it has no row at all (list-failure.tsx).

import type { Company, CompanyChoice } from "@nortfox/client";
import { FieldError, initialsOf, Popover, PopoverContent, PopoverTrigger, Spinner, Tooltip, TooltipTrigger, useSidebar } from "@nortfox/ui";
import { CheckIcon, ChevronsUpDown } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type Ref, type RefObject } from "react";
import { Link } from "react-router";
import { Loading, Refreshing } from "../app/loading.tsx";
import { useOnline } from "../app/online.ts";
import { useTexts } from "../app/texts.tsx";
import { refusalTextOf, type Chooser, type ChoiceList } from "./choose.tsx";
import { CompanyName } from "./company-name.tsx";
import { ListFailure, ListsOffline, queryProblemOf, useListReads } from "./list-failure.tsx";
import { POPOVER_ROWS, SEARCH_MAX_LENGTH, useCompanyPages, useRecentCompanies, useSearch } from "./lists.ts";
import { NamesTip } from "./names-tip.tsx";
import { RowFailure } from "./row-failure.tsx";

export interface CompanySwitcherProps extends Chooser {
  /** The company the session works in. */
  readonly company: Company;
  /** The switcher's button, which the frame puts focus on after the tab's own switch. */
  readonly buttonRef?: Ref<HTMLButtonElement>;
}

export function CompanySwitcher({ company, choice, choose, buttonRef }: CompanySwitcherProps) {
  const { t } = useTexts();
  const { state, narrow } = useSidebar();
  const [open, setOpen] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const close = useCallback(() => {
    setOpen(false);
  }, []);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip disabled={open || state === "expanded" || narrow} disableHoverablePopup>
        <PopoverTrigger
          ref={buttonRef}
          render={
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className="flex w-full min-w-0 items-center gap-2 overflow-hidden rounded-md p-2 text-left outline-none group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0.5 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                />
              }
            />
          }
        >
          <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-md bg-sidebar-primary text-xs font-medium text-sidebar-primary-foreground">
            {initialsOf(company.name)}
          </span>
          <span className="flex min-w-0 flex-1 flex-col group-data-[collapsible=icon]:sr-only">
            <span className="truncate text-sm font-medium">{company.name}</span>
            <span className="truncate text-xs text-sidebar-secondary">{company.organizationNumber}</span>
          </span>
          <ChevronsUpDown aria-hidden className="size-4 shrink-0 group-data-[collapsible=icon]:hidden" />
        </PopoverTrigger>
        <NamesTip name={company.name} more={company.organizationNumber} />
      </Tooltip>
      <PopoverContent
        align="start"
        initialFocus={search}
        aria-label={t("companies.switch")}
        className="flex max-h-(--available-height) w-[300px] max-w-[calc(100vw-2rem)] flex-col gap-2 overflow-y-auto p-2"
      >
        <Lists company={company} choice={choice} choose={choose} close={close} search={search} />
      </PopoverContent>
    </Popover>
  );
}

/** A row of the popover: its key, "recent:" or "all:" and the company's id, and its company. */
interface Option {
  readonly key: string;
  readonly choice: CompanyChoice;
}

/** The rows of a list, keyed by the list and the company. */
function optionsOf(list: "recent" | "all", choices: readonly CompanyChoice[]): readonly Option[] {
  return choices.map((choice) => ({ key: `${list}:${choice.company.id}`, choice }));
}

interface ListsProps extends Chooser {
  readonly company: Company;
  /** Closes the popover, once its choice succeeded. */
  readonly close: () => void;
  readonly search: RefObject<HTMLInputElement | null>;
}

function Lists({ company, choice, choose, close, search }: ListsProps) {
  const texts = useTexts();
  const { t } = texts;
  const { online } = useOnline();
  const id = useId();
  // While the browser is offline, a row and the foot say why they do nothing (rules.md, section 5).
  const reason = online ? undefined : t("outside.needs-connection");
  const why = reason === undefined ? undefined : `${id}-offline`;
  const pick = ({ key, choice: { company: picked } }: Option) => {
    if (online) {
      choose(picked.id, list, key);
    }
  };
  const { typed, setTyped, query, flush } = useSearch();
  const searching = query !== "";
  const recent = useRecentCompanies(!searching);
  const pages = useCompanyPages(query, POPOVER_ROWS);
  // This opening of the popover: one choice at a time from it.
  const list = useMemo<ChoiceList>(() => ({ chosen: close }), [close]);
  // The active row, by its key: when Senaste comes after Alla företag, the
  // rows of Alla företag move down, and the active row moves with them.
  const [active, setActive] = useState<string | undefined>(undefined);
  const { failure: listFailure, retrying, waits } = useListReads(recent, pages, query);
  const queryProblem = queryProblemOf(listFailure, texts);
  // While a failure stands in place of the lists, no row shows: the keys reach none, and no count line shows.
  const shown = listFailure === undefined;
  const recentRows = optionsOf("recent", searching || !shown ? [] : (recent.data ?? []));
  const first = shown ? pages.data?.pages[0] : undefined;
  const allRows = optionsOf("all", first?.items ?? []);
  const options = [...recentRows, ...allRows];
  // A listbox holds rows alone: while the lists wait for the connection with no row to show, there is none.
  const listbox = shown && !(waits && options.length === 0);
  const at = options.findIndex((option) => option.key === active);
  const activeOption = options[at];
  const optionId = (key: string) => `${id}-option-${key}`;
  const activeId = activeOption === undefined ? undefined : optionId(activeOption.key);
  // The browser scrolls to no row that aria-activedescendant names, so the
  // switcher does: the row that Enter would choose stays in view, also when
  // the rows before it move.
  useEffect(() => {
    if (activeId !== undefined) {
      document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
    }
  }, [activeId, at]);
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (["ArrowDown", "ArrowUp", "Enter"].includes(event.key) && typed !== query) {
      // The rows shown are the last query's: the new query goes at once, and the keys reach its rows once they have come.
      event.preventDefault();
      flush();
    } else if (event.key === "ArrowDown" && options.length > 0) {
      event.preventDefault();
      setActive(options[Math.min(at + 1, options.length - 1)]?.key);
    } else if (event.key === "ArrowUp" && options.length > 0) {
      event.preventDefault();
      setActive(options[Math.max(at - 1, 0)]?.key);
    } else if (event.key === "Enter" && activeOption !== undefined) {
      event.preventDefault();
      pick(activeOption);
    }
  };
  const rows = (shownRows: readonly Option[]) =>
    shownRows.map((option) => {
      const { key, choice: one } = option;
      const current = one.company.id === company.id;
      const running = choice?.running === true && choice.at === key;
      return (
        <div
          key={key}
          id={optionId(key)}
          role="option"
          aria-selected={key === active}
          aria-checked={current}
          aria-busy={running || undefined}
          aria-disabled={reason !== undefined || undefined}
          aria-describedby={why}
          onClick={() => {
            pick(option);
          }}
          onPointerMove={() => {
            setActive(key);
          }}
          // A contrast theme takes the fill away. Focus stays in the search, so the active row has no ring of its own there.
          className="flex cursor-default items-center gap-2 rounded-md p-2 aria-selected:bg-accent aria-selected:text-accent-foreground forced-colors:aria-selected:outline-2 forced-colors:aria-selected:-outline-offset-2 forced-colors:aria-selected:outline-[Highlight]"
        >
          <CompanyName choice={one} reason={reason} />
          {running && <Spinner />}
          {current && <CheckIcon aria-hidden className="size-4 shrink-0" />}
        </div>
      );
    });
  const group = (name: string, title: string, shownRows: readonly Option[]) => (
    <div role="group" aria-labelledby={`${id}-${name}`} className="flex flex-col">
      <div id={`${id}-${name}`} role="presentation" className="px-2 py-1 text-xs font-medium text-muted-foreground">
        {title}
      </div>
      {rows(shownRows)}
    </div>
  );
  const total = first?.total;
  return (
    <>
      <input
        ref={search}
        type="text"
        role="combobox"
        aria-expanded={listbox}
        aria-controls={listbox ? `${id}-list` : undefined}
        aria-autocomplete="list"
        aria-activedescendant={activeId}
        aria-label={t("companies.search")}
        aria-invalid={queryProblem !== undefined}
        aria-describedby={queryProblem !== undefined ? `${id}-error` : waits ? `${id}-waits` : undefined}
        placeholder={t("companies.search")}
        value={typed}
        maxLength={SEARCH_MAX_LENGTH}
        onChange={(event) => {
          setTyped(event.target.value);
          setActive(undefined);
        }}
        onKeyDown={onKey}
        className="h-9 w-full min-w-0 shrink-0 rounded-md border border-input bg-transparent px-3 text-sm placeholder:text-muted-foreground aria-invalid:border-destructive"
      />
      <FieldError id={`${id}-error`} className="px-2">
        {queryProblem}
      </FieldError>
      {listFailure !== undefined && (
        <ListFailure
          failure={listFailure}
          retrying={retrying}
          search={search}
          onRetry={() => {
            void recent.refetch();
            void pages.refetch();
          }}
        />
      )}
      {listbox && (
        <div className="relative flex min-h-0 flex-col">
          <Refreshing active={pages.isRefetching || recent.isRefetching} />
          <div
            id={`${id}-list`}
            role="listbox"
            aria-label={t("companies.switch")}
            aria-busy={(pages.isPending && !waits) || undefined}
            // A list that scrolls would else be a Tab stop of the browser's own, where no key chooses a row: the search has the keys.
            tabIndex={-1}
            className="flex max-h-[60svh] min-h-0 flex-col gap-1 overflow-y-auto"
          >
            {pages.isPending && !waits && <Loading />}
            {recentRows.length > 0 && group("recent", t("companies.recent"), recentRows)}
            {searching ? rows(allRows) : allRows.length > 0 && group("all", t("companies.all"), allRows)}
          </div>
        </div>
      )}
      {waits && <ListsOffline id={`${id}-waits`} />}
      {searching && total === 0 && <p className="px-2 text-sm wrap-anywhere">{t("companies.no-match", { text: query })}</p>}
      {total !== undefined && total > allRows.length && (
        <p className="px-2 text-xs text-muted-foreground">
          {searching ? t("companies.count", { shown: allRows.length, total }) : t("companies.count-search-more", { shown: allRows.length, total })}
        </p>
      )}
      {choice?.failure !== undefined && (
        <RowFailure
          failure={choice.failure}
          failedText={t("companies.choose-failed")}
          refusalText={(code) => refusalTextOf(code, texts)}
          busy={choice.running}
          onRetry={() => {
            choose(choice.companyId, list, choice.at);
          }}
        />
      )}
      {reason !== undefined && (
        <span id={why} hidden>
          {reason}
        </span>
      )}
      <Link
        to="/companies"
        aria-disabled={reason !== undefined || undefined}
        aria-describedby={why}
        onClick={(event) => {
          if (reason !== undefined) {
            event.preventDefault();
          }
        }}
        className="flex items-center gap-2 rounded-md p-2 text-sm font-medium not-aria-disabled:hover:bg-accent"
      >
        <span className="flex-1">{t("companies.all")}</span>
        {reason !== undefined && (
          <span aria-hidden className="text-xs font-normal text-muted-foreground">
            {reason}
          </span>
        )}
      </Link>
    </>
  );
}
