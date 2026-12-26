// SPDX-License-Identifier: AGPL-3.0-only

// Why a change of the pages of /me was not made, at the top of its dialog or
// card (docs/design/rules.md, section 5; plan 2.19, G24; issue #148): the
// looks of RowFailure (companies/row-failure.tsx), with these pages' own
// text of a refusal (refusal-texts.ts), and in the server-failed look what
// did not happen. The focus moves to it as it shows, but stays on its
// "Försök igen" while that tries again and fails. A failure that a field
// shows is not given here, and one whose look is another's, the login page's
// after a 401 or the offline bar's, shows nothing.

import { useEffect, useRef } from "react";
import type { Failure } from "../../api/call.ts";
import { RowFailure } from "../../companies/row-failure.tsx";
import { useMeTexts } from "../texts.ts";
import { refusalText } from "./refusal-texts.ts";

export interface ChangeFailureProps {
  readonly failure: Failure | undefined;
  /** What did not happen, in the change's own words, such as "Ändringen är inte sparad." */
  readonly notDone: string;
  readonly onRetry: () => void;
  /** Whether the change runs, so "Försök igen" is busy. */
  readonly busy: boolean;
}

export function ChangeFailure({ failure, notDone, onRetry, busy }: ChangeFailureProps) {
  const texts = useMeTexts();
  const { t } = texts;
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (place.current?.contains(document.activeElement) === false) {
      place.current.focus();
    }
  }, [failure]);
  if (failure === undefined || failure.kind === "signed-out" || failure.kind === "offline") {
    return null;
  }
  const words = failure.kind === "refused" ? refusalText(failure.problem) : undefined;
  return (
    <div ref={place} tabIndex={-1} className="rounded-lg">
      <RowFailure
        failure={failure}
        failedText={failure.kind === "timeout" ? t("outside.timeout-then", { what: notDone }) : t("outside.server-failed-then", { what: notDone })}
        refusalText={() => (words === undefined ? undefined : texts.text(words))}
        onRetry={onRetry}
        inForm
        busy={busy}
      />
    </div>
  );
}
