// SPDX-License-Identifier: AGPL-3.0-only

// What went wrong with a row's action, under the row (login.md, section 5;
// rules.md, section 5): a refusal in its own words or the server's, a 429
// and a 503 in the warning look (plan 2.1), the you-may-not look for a 403
// and for the last system administrator's refusal (D31), with the label of
// a permission that is missing and who can grant it (D44), and the
// server-failed look with "Försök igen" for the rest. A 401 shows nothing
// here: the login page follows. Nor does a call that failed because the
// browser went offline: the offline bar says so (rules.md, section 5). The
// server's text follows the session's language while it shows
// (app/server-text.ts). The lists of the picker and the switcher show their
// failure the same way (list-failure.tsx).

import type { Problem } from "@nortfox/client";
import { sv, type TextKey, type Translator } from "@nortfox/i18n";
import { CircleAlert, Clock } from "lucide-react";
import { errorIdOf, type Failure } from "../api/call.ts";
import { ServerFailed } from "../app/failure.tsx";
import { NotAllowed } from "../app/not-allowed.tsx";
import { serverTextIn } from "../app/server-text.ts";
import { useTexts } from "../app/texts.tsx";

export interface RowFailureProps {
  readonly failure: Failure;
  /** What did not happen, for the server-failed look. */
  readonly failedText: string;
  /** The text of a refusal by its code, when the screen has its own words for it; undefined for the server's text, which shows when none is given. */
  readonly refusalText?: (code: string) => string | undefined;
  readonly onRetry: () => void;
  /** Whether the failure stands in a view with a primary of its own, such as a dialog, so "Försök igen" is an outline button (failure.tsx). */
  readonly inForm?: boolean | undefined;
  /** Whether the view tries again, so "Försök igen" is busy (failure.tsx). */
  readonly busy?: boolean | undefined;
}

/** No words of the screen's own for a refusal: the server's text shows. */
const serversText = (): undefined => undefined;

/** The server's text of a refusal, in the session's language. */
const detailIn = (texts: Translator, { code, detail }: Problem) => serverTextIn(texts, `problem.${code}`, detail);

/**
 * What a refusal says that the person may not do this: for a permission
 * that is missing, its label and who can grant it, since the server's text
 * names it as the API does. Else the server's text, also for a permission
 * that this page's catalogue has no label of, as after an upgrade.
 */
function notAllowedIn(texts: Translator, problem: Problem): string {
  const label = `permission.${problem.permission ?? ""}`;
  return problem.code === "permission-missing" && label in sv ? texts.t("not-allowed.needs", { permission: texts.text({ key: label as TextKey }) }) : detailIn(texts, problem);
}

export function RowFailure({ failure, failedText, refusalText = serversText, onRetry, inForm, busy }: RowFailureProps) {
  const texts = useTexts();
  if (failure.kind === "signed-out" || failure.kind === "offline") {
    return null;
  }
  if (failure.kind === "not-allowed" || (failure.kind === "refused" && failure.problem.code === "last-system-administrator")) {
    return <NotAllowed alert>{notAllowedIn(texts, failure.problem)}</NotAllowed>;
  }
  if (failure.kind === "refused") {
    const wait = failure.status === 429 || failure.status === 503;
    return (
      <p
        role="alert"
        data-look={wait ? "warning" : "refusal"}
        className={
          wait
            ? "flex items-start gap-2 rounded-lg bg-warning-tint p-3 text-warning-ink"
            : "flex items-start gap-2 rounded-lg bg-destructive-tint p-3 text-destructive-ink"
        }
      >
        {wait ? <Clock aria-hidden className="mt-0.5 size-4 shrink-0" /> : <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />}
        <span>{refusalText(failure.problem.code) ?? detailIn(texts, failure.problem)}</span>
      </p>
    );
  }
  return <ServerFailed text={failedText} errorId={errorIdOf(failure)} onRetry={onRetry} inForm={inForm} busy={busy} />;
}
