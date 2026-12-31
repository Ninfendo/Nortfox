// SPDX-License-Identifier: AGPL-3.0-only

// Why a change of the pages of /me was not made, at the top of its dialog or
// card (docs/design/rules.md, section 5; plan 2.19, G24; issue #148): the
// looks of RowFailure (companies/row-failure.tsx), with these pages' own
// text of a refusal (refusal-texts.ts), and in the server-failed look what
// did not happen. The focus moves to it as it shows, from its start, but stays on its
// "Försök igen" while that tries again and fails, and where the person has
// gone from the change's form while it ran (shared/gone-from.ts). A failure
// that a field shows is not given here, and one whose look is another's, the
// login page's after a 401 or the offline bar's, shows nothing. When such a
// one may have been made all the same, its dialog or card says so itself
// (saysNotDone). A change may draw the look of a refusal itself, where its
// text holds a name that somebody wrote (`draw`); the focus moves to it alike.

import type { Problem } from "@nortfox/client";
import { useEffect, useRef, type ReactNode } from "react";
import type { Failure } from "../../api/call.ts";
import { RowFailure } from "../../companies/row-failure.tsx";
import { goneFrom } from "../shared/gone-from.ts";
import { focusText } from "../shared/in-view.ts";
import { useMeTexts } from "../texts.ts";
import { refusalText } from "./refusal-texts.ts";

/** Whether the look of the failure says `notDone`. A view whose change may be made (use-change.ts) says that itself while it shows no such look. */
export function saysNotDone(failure: Failure | undefined): boolean {
  return failure?.kind === "server-failed" || failure?.kind === "timeout";
}

/** Stands in the form of its change. */
export interface ChangeFailureProps {
  readonly failure: Failure | undefined;
  /** What did not happen, in the change's own words, such as "Ändringen är inte sparad." */
  readonly notDone: string;
  readonly onRetry: () => void;
  /** Whether the change runs, so "Försök igen" is busy. */
  readonly busy: boolean;
  /** Draws the look of a refusal whose text holds more than words, such as a company's name, or gives undefined for the others. */
  readonly draw?: ((problem: Problem) => ReactNode) | undefined;
}

export function ChangeFailure({ failure, notDone, onRetry, busy, draw }: ChangeFailureProps) {
  const texts = useMeTexts();
  const { t } = texts;
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const look = place.current;
    if (look !== null && !look.contains(document.activeElement) && !goneFrom(look.closest("form"))) {
      focusText(look);
    }
  }, [failure]);
  if (failure === undefined || failure.kind === "signed-out" || failure.kind === "offline") {
    return null;
  }
  const words = failure.kind === "refused" ? refusalText(failure.problem) : undefined;
  const drawn = failure.kind === "refused" ? draw?.(failure.problem) : undefined;
  return (
    <div ref={place} tabIndex={-1} className="rounded-lg">
      {drawn ?? (
        <RowFailure
          failure={failure}
          failedText={failure.kind === "timeout" ? t("outside.timeout-then", { what: notDone }) : t("outside.server-failed-then", { what: notDone })}
          refusalText={() => (words === undefined ? undefined : texts.text(words))}
          onRetry={onRetry}
          inForm
          busy={busy}
        />
      )}
    </div>
  );
}
