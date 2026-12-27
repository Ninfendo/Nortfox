// SPDX-License-Identifier: AGPL-3.0-only

// What a change of the language by "Språk" shows once it has ended
// (person-actions.tsx): its confirmation, in one polite status that stays on
// the page, so a screen reader reads the text that comes into it, also while
// a dialog is open, which hides all of the page but what says aria-live
// (me/shared/notices.tsx), and the server-failed look of a change that
// failed, whose "Försök igen" sends the same key and is busy while it runs.
// The frame shows both at the top of its content area, the company picker's
// page above its logout, and Hantera NortFox ID below its top bar, since the
// change may end there (issue #13, I26; issue #148). A confirmation shows in
// one of the three alone: a person who has read it in the frame does not meet
// it again on the picker's page, nor on the way back. The look of a failed
// change can take the focus, for a control far from it that brings it into
// view (me/personal/language-row.tsx).

import { useLayoutEffect, type RefObject } from "react";
import { RowFailure } from "../companies/row-failure.tsx";
import { GivesFocus } from "./gives-focus.tsx";
import type { LanguageChange, LooksPlace } from "./person-actions.tsx";
import { useTexts } from "./texts.tsx";

export interface LanguageLooksProps {
  readonly language: LanguageChange;
  readonly place: LooksPlace;
  /** What takes the focus of "Försök igen" when that succeeds and its look goes. */
  readonly focusAfter?: RefObject<HTMLElement | null> | undefined;
  /** The place of the look of a failed change, which takes the focus while the look shows. */
  readonly look?: RefObject<HTMLDivElement | null> | undefined;
}

export function LanguageLooks({ language, place, focusAfter, look }: LanguageLooksProps) {
  const { t } = useTexts();
  const { confirmed, failed, shownAt } = language;
  // Before the page paints: a confirmation that the other place has shown goes.
  useLayoutEffect(() => {
    shownAt(place);
  }, [shownAt, place, confirmed]);
  const said = confirmed === undefined || (confirmed.place ?? place) !== place ? undefined : confirmed.language;
  return (
    <>
      <p role="status" aria-live="polite" className="text-sm empty:sr-only">
        {said === "sv" && t("user-menu.language-is-sv")}
        {said === "en" && t("user-menu.language-is-en")}
      </p>
      {failed !== undefined && (
        <GivesFocus to={focusAfter}>
          {/* Empty when another look says why, such as the offline bar: then it takes no place and no focus. */}
          <div ref={look} tabIndex={-1} className="rounded-lg empty:hidden">
            <RowFailure failure={failed.failure} failedText={t("user-menu.language-failed")} busy={failed.retrying} onRetry={failed.retry} />
          </div>
        </GivesFocus>
      )}
    </>
  );
}
