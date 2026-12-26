// SPDX-License-Identifier: AGPL-3.0-only

// Språk, the row of Kontoinställningar (docs/design/screens/profile.md,
// section 1; plan G21; issue #148, U5): a Select, whose choice saves at once
// with no "Spara" and no verification. It is the user menu's own change of
// the language (app/person-actions.tsx): the row shows the language chosen
// last while the change runs, else the session's, which the change updates at
// once, when getMe may still hold the old one. The page's header confirms the
// change in the user menu's words, or shows why it failed, with "Försök
// igen" (app/language-looks.tsx), so the row says nothing of its own.

import type { Session } from "@nortfox/client";
import type { Language } from "@nortfox/i18n";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@nortfox/ui";
import { useId } from "react";
import { useOnline } from "../../app/online.ts";
import { usePersonActions } from "../../app/person-actions.tsx";
import { useMeTexts } from "../texts.ts";
import { Row } from "./editable-row.tsx";

export function LanguageRow({ session }: { readonly session: Session }) {
  const { t } = useMeTexts();
  const { language } = usePersonActions();
  const { online } = useOnline();
  const id = useId();
  const items: { readonly value: Language; readonly label: string }[] = [
    { value: "sv", label: t("language.sv") },
    { value: "en", label: t("language.en") },
  ];
  return (
    <Row label={t("user-menu.language")} control={id}>
      {/* Offline it keeps its place in the Tab order, as a button with a reason does, and its list shows but takes no choice. */}
      <Select items={items} value={language.chosen ?? session.user.language} onValueChange={language.choose} readOnly={!online}>
        <SelectTrigger id={id} className="w-full max-w-xs" aria-describedby={online ? undefined : `${id}-reason`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent aria-label={t("user-menu.language")}>
          {items.map(({ value, label }) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {!online && (
        <p id={`${id}-reason`} className="mt-1 text-sm text-muted-foreground">
          {t("outside.needs-connection")}
        </p>
      )}
    </Row>
  );
}
