// SPDX-License-Identifier: AGPL-3.0-only

// What went wrong with the lists of the company picker and the switcher
// (plan 2.1 and 2.9; rules.md, section 5). The failure stands in place of
// the lists, and the search field stays, so the person can change the
// search. A failure of "Senaste" counts only while it shows, so not while a
// search runs: the search's matches show then. A refusal whose pointer is
// the query shows on the search field; any other shows as a row's failure
// does: the server's text, a 429 and a 503 in the warning look, and the
// server-failed look with "Försök igen" for the rest. While "Försök igen"
// reads the lists again, the look stays, busy, with its focus, which goes to
// the search field when the rows come in the look's place. A read that
// failed because the browser went offline is none of these: the rows that it
// would have read again stay, and where the lists have none yet, "Kräver
// anslutning" stands in their place, as while the read waits for the
// connection. The read is made again once the browser is online
// (app/read-failure.ts).

import type { Translator } from "@nortfox/i18n";
import { useLayoutEffect, useRef, type RefObject } from "react";
import type { Failure } from "../api/call.ts";
import { useReadFailure, type FailedRead, type ReadFailure } from "../app/read-failure.ts";
import { serverTextIn } from "../app/server-text.ts";
import { useTexts } from "../app/texts.tsx";
import { RowFailure } from "./row-failure.tsx";

/**
 * What to show of the reads of "Senaste" and "Alla företag", or of the
 * matches of `query`, in place of the rows: Senaste's failure first, but
 * only while no search runs, and then that of all companies; and whether
 * "Alla företag" has no rows yet since the browser is offline. The failure
 * of a search is that search's alone.
 */
export function useListReads(recent: FailedRead, pages: FailedRead, query: string): ReadFailure {
  const recentRead = useReadFailure(recent, query);
  const allRead = useReadFailure(pages, query);
  return query === "" && recentRead.failure !== undefined ? { ...recentRead, waits: allRead.waits } : allRead;
}

/** "Kräver anslutning" where the rows go, while the lists wait for the connection: a status beside the rows, since a listbox holds rows alone. */
export function ListsOffline({ id }: { readonly id?: string | undefined }) {
  const { t } = useTexts();
  return (
    <p id={id} role="status" className="px-2 py-1 text-sm text-muted-foreground">
      {t("outside.needs-connection")}
    </p>
  );
}

/** The text of a refusal of the lists whose pointer is the search's query, which the search field shows. */
export function queryProblemOf(failure: Failure | undefined, texts: Translator): string | undefined {
  const problem = failure?.kind === "refused" ? failure.problem.errors?.find((one) => one.pointer === "/query") : undefined;
  return problem === undefined ? undefined : serverTextIn(texts, "field.", problem.detail);
}

export interface ListFailureProps {
  readonly failure: Failure;
  readonly retrying: boolean;
  readonly onRetry: () => void;
  /** The search field, which takes the focus that the look had when it goes. */
  readonly search: RefObject<HTMLInputElement | null>;
}

/** The failure of the lists, in their place: nothing when the search field shows it. */
export function ListFailure(props: ListFailureProps) {
  return queryProblemOf(props.failure, useTexts()) === undefined ? <Look {...props} /> : null;
}

function Look({ failure, retrying, onRetry, search }: ListFailureProps) {
  const { t } = useTexts();
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const look = box.current;
    // The look still stands on the page when this runs, and its button has its focus.
    return () => {
      if (look?.contains(document.activeElement) === true) {
        search.current?.focus();
      }
    };
  }, [search]);
  return (
    <div ref={box}>
      <RowFailure failure={failure} failedText={t("companies.list-failed")} busy={retrying} onRetry={onRetry} />
    </div>
  );
}
