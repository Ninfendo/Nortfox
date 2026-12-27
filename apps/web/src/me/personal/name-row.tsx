// SPDX-License-Identifier: AGPL-3.0-only

// Namn, a row of Personuppgifter (docs/design/screens/profile.md, section 1;
// issue #148, U9). The row shows the whole name, and "Ändra" opens the first
// and the last name, side by side where the card has room. They hold what
// NortFox knows: a person whose name was saved whole gets two empty fields,
// since nobody guesses how to split it. Both always go together, as
// updateMe takes them, so an empty one shows its text before anyone asks for
// the password. The fields and their texts are the invitation page's
// (invitations/invitation-page.tsx).

import type { Session, User } from "@nortfox/client";
import { message } from "@nortfox/i18n";
import { useNotices } from "../shared/notices.tsx";
import { useMeTexts } from "../texts.ts";
import { EditableRow, RowTextField } from "./editable-row.tsx";
import type { TakeProfile } from "./me-changes.ts";

const MISSING = { firstName: message("invitation.first-name-missing"), lastName: message("invitation.last-name-missing") };

export interface NameRowProps {
  readonly session: Session;
  readonly user: User;
  readonly takeProfile: TakeProfile;
}

export function NameRow({ session, user, takeProfile }: NameRowProps) {
  const { t } = useMeTexts();
  const { say } = useNotices();
  const { name, firstName = "", lastName = "" } = user;
  return (
    <EditableRow
      session={session}
      label={t("me.personal.name")}
      values={{ firstName, lastName }}
      missing={MISSING}
      changeOf={(names) => names}
      bankId="updateMe"
      takeProfile={takeProfile}
      onSaved={() => {
        say(message("me.notice.name"));
      }}
      fields={(field) => (
        <div className="grid grid-cols-1 gap-4 min-[768px]:@md:grid-cols-2">
          <RowTextField label={t("invitation.first-name")} autoComplete="given-name" maxLength={100} field={field("firstName")} />
          <RowTextField label={t("invitation.last-name")} autoComplete="family-name" maxLength={100} field={field("lastName")} />
        </div>
      )}
    >
      {name}
    </EditableRow>
  );
}
