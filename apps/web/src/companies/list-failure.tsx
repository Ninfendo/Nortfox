// SPDX-License-Identifier: AGPL-3.0-only

// What went wrong with the lists of the company picker and the switcher
// (plan 2.1 and 2.9; rules.md, section 5). The failure stands in place of
// the lists, and the search field stays, so the person can change the
// search. A failure of "Senaste" counts only while it shows, so not while a
// search runs: the search's matches show then. A refusal whose pointer is
// the query shows on the search field; any other shows as a row's failure
// does: the server's text, a 429 and a 503 in the warning look, and the
// server-failed look with "Försök igen" for the rest. A read that failed
// because the browser went offline is none of these: the rows that it would
// have read again stay, and where the lists have none yet, "Kräver
// anslutning" stands in their place, as while the read waits for the
// connection. The read is made again once the browser is online.

import { failureOf, type Failure } from "../api/call.ts";
import { useTexts } from "../app/texts.tsx";
import { RowFailure } from "./row-failure.tsx";

/** A read of one of the lists, as TanStack Query gives it. */
interface ListRead {
  readonly isError: boolean;
  readonly error: unknown;
}

/** The read of "Alla företag" as TanStack Query gives it: whether it has rows, and whether it waits for the connection. */
interface PagesRead extends ListRead {
  readonly data: unknown;
  readonly isPaused: boolean;
}

/** Whether a read failed because the browser went offline. */
function wentOffline(read: ListRead): boolean {
  return read.isError && failureOf(read.error).kind === "offline";
}

/** The failure of the lists that shows: Senaste's first, but only while no search runs, and then the list of all companies'. */
export function listFailureOf(recent: ListRead, pages: ListRead, searching: boolean): Failure | undefined {
  const failed = [searching ? undefined : recent, pages].find((read) => read?.isError === true && !wentOffline(read));
  return failed === undefined ? undefined : failureOf(failed.error);
}

/** Whether the lists have no rows to show since the browser is offline: the read waits for the connection, or the network dropped it. */
export function needsConnection(pages: PagesRead): boolean {
  return pages.data === undefined && (pages.isPaused || wentOffline(pages));
}

/** "Kräver anslutning" where the lists go, while needsConnection says so. */
export function ListsOffline() {
  const { t } = useTexts();
  return <p className="px-2 py-1 text-sm text-muted-foreground">{t("outside.needs-connection")}</p>;
}

/** The text of a refusal of the lists whose pointer is the search's query, which the search field shows. */
export function queryProblemOf(failure: Failure | undefined): string | undefined {
  return failure?.kind === "refused" ? failure.problem.errors?.find((problem) => problem.pointer === "/query")?.detail : undefined;
}

/** The failure of the lists, in their place: nothing when the search field shows it. */
export function ListFailure({ failure, onRetry }: { readonly failure: Failure; readonly onRetry: () => void }) {
  const { t } = useTexts();
  return queryProblemOf(failure) === undefined ? <RowFailure failure={failure} failedText={t("companies.list-failed")} onRetry={onRetry} /> : null;
}
