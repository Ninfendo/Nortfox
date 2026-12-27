// SPDX-License-Identifier: AGPL-3.0-only

// Mobilnummer, a row of Personuppgifter (docs/design/screens/profile.md,
// section 1; issue #148, U2). A new number holds at once, and no code is
// sent to it. "Ta bort mobilnummer" takes the number away, with a proof of
// its own, so an emptied field asks for a number and never takes it away.

import type { Session } from "@nortfox/client";
import { message } from "@nortfox/i18n";
import { useNotices } from "../shared/notices.tsx";
import { useMeTexts } from "../texts.ts";
import { EditableRow, Missing, RowTextField } from "./editable-row.tsx";
import type { PersonOnPage } from "./me-changes.ts";

const MISSING = { mobile: message("me.refusal.mobile") };

export interface MobileRowProps {
  readonly session: Session;
  readonly mobile: string | undefined;
  readonly person: PersonOnPage;
}

export function MobileRow({ session, mobile, person }: MobileRowProps) {
  const { t } = useMeTexts();
  const { say } = useNotices();
  return (
    <EditableRow
      session={session}
      label={t("me.personal.mobile")}
      values={{ mobile: mobile ?? "" }}
      missing={MISSING}
      changeOf={(values) => ({ mobile: values.mobile === "" ? null : values.mobile })}
      removal={mobile === undefined ? undefined : t("me.personal.remove-mobile")}
      bankId="updateMe"
      person={person}
      onSaved={(_, saved) => {
        say(saved.mobile === "" ? message("me.notice.mobile-removed") : message("me.notice.mobile-saved"));
      }}
      fields={(field) => <RowTextField label={t("me.personal.mobile")} type="tel" autoComplete="tel" maxLength={50} field={field("mobile")} />}
    >
      {mobile ?? <Missing />}
    </EditableRow>
  );
}
