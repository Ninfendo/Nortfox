// SPDX-License-Identifier: AGPL-3.0-only

// What a change of the language by "Språk" shows once it has ended
// (person-actions.tsx): its confirmation, in one polite status that stays on
// the page, so a screen reader reads the text that comes into it, and the
// server-failed look of a change that failed, whose "Försök igen" sends the
// same key and is busy while it runs. The frame shows both at the top of its
// content area, and the company picker's page above its logout, since the
// change may end there (issue #13, I26).

import { RowFailure } from "../companies/row-failure.tsx";
import type { LanguageChange } from "./person-actions.tsx";
import { useTexts } from "./texts.tsx";

export function LanguageLooks({ language }: { readonly language: LanguageChange }) {
  const { t } = useTexts();
  const { confirmed, failed } = language;
  return (
    <>
      <p role="status" className="text-sm empty:sr-only">
        {confirmed === "sv" && t("user-menu.language-is-sv")}
        {confirmed === "en" && t("user-menu.language-is-en")}
      </p>
      {failed !== undefined && <RowFailure failure={failed.failure} failedText={t("user-menu.language-failed")} busy={failed.retrying} onRetry={failed.retry} />}
    </>
  );
}
