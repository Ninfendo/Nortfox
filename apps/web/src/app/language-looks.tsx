// SPDX-License-Identifier: AGPL-3.0-only

// What a change of the language by "Språk" shows once it has ended
// (person-actions.tsx): its confirmation, in one polite status that stays on
// the page, so a screen reader reads the text that comes into it, and the
// server-failed look of a change that failed, whose "Försök igen" sends the
// same key and is busy while it runs. The frame shows both at the top of its
// content area, the company picker's page above its logout, and Hantera
// NortFox ID below its top bar, since the change may end there (issue #13,
// I26; issue #148). A confirmation shows in one of the three alone: a person
// who has read it in the frame does not meet it again on the picker's page,
// nor on the way back.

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
}

export function LanguageLooks({ language, place, focusAfter }: LanguageLooksProps) {
  const { t } = useTexts();
  const { confirmed, failed, shownAt } = language;
  // Before the page paints: a confirmation that the other place has shown goes.
  useLayoutEffect(() => {
    shownAt(place);
  }, [shownAt, place, confirmed]);
  const said = confirmed === undefined || (confirmed.place ?? place) !== place ? undefined : confirmed.language;
  return (
    <>
      <p role="status" className="text-sm empty:sr-only">
        {said === "sv" && t("user-menu.language-is-sv")}
        {said === "en" && t("user-menu.language-is-en")}
      </p>
      {failed !== undefined && (
        <GivesFocus to={focusAfter}>
          <RowFailure failure={failed.failure} failedText={t("user-menu.language-failed")} busy={failed.retrying} onRetry={failed.retry} />
        </GivesFocus>
      )}
    </>
  );
}
