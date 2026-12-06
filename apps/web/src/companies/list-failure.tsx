// SPDX-License-Identifier: AGPL-3.0-only

// What went wrong with the lists of the company picker and the switcher
// (plan 2.1 and 2.9; rules.md, section 5). The failure stands in place of
// the lists, and the search field stays, so the person can change the
// search. A refusal whose pointer is the query shows on the search field;
// any other shows as a row's failure does: the server's text, a 429 and a
// 503 in the warning look, and the server-failed look with "Försök igen"
// for the rest.

import type { Failure } from "../api/call.ts";
import { texts } from "../texts.ts";
import { RowFailure } from "./row-failure.tsx";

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
