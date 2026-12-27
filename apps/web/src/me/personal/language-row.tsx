// SPDX-License-Identifier: AGPL-3.0-only

// Språk, the row of Kontoinställningar (docs/design/screens/profile.md,
// section 1; plan G21; issue #148, U5): a Select, whose choice saves at once
// with no "Spara" and no verification. It is the user menu's own change of
// the language (app/person-actions.tsx): the row shows the language chosen
// last while the change runs, else the session's, which the change updates at
// once, when getMe may still hold the old one. The page's header confirms the
// change in the user menu's words, or shows why it failed, with "Försök
// igen" (app/language-looks.tsx), so the row says nothing of its own. The
// row is the last of the page, and on a phone the header is above the window
// then: why a choice made here failed gets the focus, which brings it into
// view (docs/design/rules.md, section 9), but not from another place of the
// page, where the person has gone meanwhile, nor from the row's own list when
// they have opened it again: its keys need the focus, and a screen reader
// reads why all the same. A change that is saved leaves the focus on the row,
// and the notice over the page and the texts of the new language may move the
// row down, out of the window. So the control comes back into it, and does
// so too as the list closes, which has the focus until then
// (shared/in-view.ts).

import type { Session } from "@nortfox/client";
import type { Language } from "@nortfox/i18n";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@nortfox/ui";
import { useId, useLayoutEffect, useRef } from "react";
import { useOnline } from "../../app/online.ts";
import { usePersonActions } from "../../app/person-actions.tsx";
import { goneFrom } from "../shared/gone-from.ts";
import { bringIntoView } from "../shared/in-view.ts";
import { useLanguageLook } from "../shared/language-look.ts";
import { useListOver } from "../shared/over-page.ts";
import { useMeTexts } from "../texts.ts";
import { Row } from "./editable-row.tsx";

export function LanguageRow({ session }: { readonly session: Session }) {
  const { t } = useMeTexts();
  const { language } = usePersonActions();
  const { online } = useOnline();
  const id = useId();
  const row = useRef<HTMLDivElement>(null);
  const options = useRef<HTMLDivElement>(null);
  const look = useLanguageLook();
  // Whether a change runs that was chosen here, and not in the look's "Försök igen", which keeps the focus.
  const chosenHere = useRef(false);
  // The list. One that closes has the focus in it still for a moment.
  const list = useListOver();
  const { chosen, failed } = language;
  /** Brings the control into the window, when it has the focus: a list that has closed gives it back right after it says so. */
  const comeBack = () => {
    requestAnimationFrame(() => {
      if (row.current?.contains(document.activeElement) === true) {
        bringIntoView(document.activeElement);
      }
    });
  };
  // Before the list has gone, so it does not take the focus back to the control.
  useLayoutEffect(() => {
    if (chosenHere.current && chosen === undefined) {
      chosenHere.current = false;
      // A quick answer comes while the list closes, with the focus in it.
      const inList = options.current?.contains(document.activeElement) === true;
      if (failed === undefined) {
        comeBack();
      } else if (!list.open && (inList || !goneFrom(row.current))) {
        look.current?.focus();
      }
    }
  }, [chosen, failed, look]);
  const items: { readonly value: Language; readonly label: string }[] = [
    { value: "sv", label: t("language.sv") },
    { value: "en", label: t("language.en") },
  ];
  return (
    <Row label={t("user-menu.language")} control={id} place={{ ref: row }}>
      {/* Offline it keeps its place in the Tab order, as a button with a reason does, and its list shows but takes no choice. */}
      <Select
        items={items}
        value={chosen ?? session.user.language}
        onValueChange={(value: Language) => {
          chosenHere.current = true;
          language.choose(value);
        }}
        open={list.open}
        onOpenChange={list.onOpenChange}
        onOpenChangeComplete={(opened) => {
          if (!opened) {
            comeBack();
          }
        }}
        readOnly={!online}
      >
        <SelectTrigger id={id} className="w-full max-w-xs" aria-describedby={online ? undefined : `${id}-reason`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent ref={options} aria-label={t("user-menu.language")}>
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
