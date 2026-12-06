// SPDX-License-Identifier: AGPL-3.0-only

// What went wrong with the lists of the company picker and the switcher
// (plan 2.1 and 2.9; rules.md, section 5). The failure stands in place of
// the lists, and the search field stays, so the person can change the
// search. A failure of "Senaste" counts only while it shows, so not while a
// search runs: the search's matches show then. A refusal whose pointer is the query shows on the search field;
// any other shows as a row's failure does: the server's text, a 429 and a
// 503 in the warning look, and the server-failed look with "Försök igen"
// for the rest.

import { failureOf, type Failure } from "../api/call.ts";
import { texts } from "../texts.ts";
import { RowFailure } from "./row-failure.tsx";

/** A read of one of the lists, as TanStack Query gives it. */
interface ListRead {
  readonly isError: boolean;
  readonly error: unknown;
}

/** The failure of the lists that shows: Senaste's first, but only while no search runs, and then the list of all companies'. */
export function listFailureOf(recent: ListRead, pages: ListRead, searching: boolean): Failure | undefined {
  const failed = [searching ? undefined : recent, pages].find((read) => read?.isError === true);
  return failed === undefined ? undefined : failureOf(failed.error);
}

/** The text of a refusal of the lists whose pointer is the search's query, which the search field shows. */
export function queryProblemOf(failure: Failure | undefined): string | undefined {
  return failure?.kind === "refused" ? failure.problem.errors?.find((problem) => problem.pointer === "/query")?.detail : undefined;
}

/** The lists have no words of their own for a refusal: the server's text shows. */
const serversText = (): undefined => undefined;

/** The failure of the lists, in their place: nothing when the search field shows it. */
export function ListFailure({ failure, onRetry }: { readonly failure: Failure; readonly onRetry: () => void }) {
  return queryProblemOf(failure) === undefined ? <RowFailure failure={failure} failedText={texts.t("companies.list-failed")} refusalText={serversText} onRetry={onRetry} /> : null;
}
