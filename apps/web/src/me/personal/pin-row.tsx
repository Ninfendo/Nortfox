// SPDX-License-Identifier: AGPL-3.0-only

// Personnummer, a row of Personuppgifter (docs/design/screens/profile.md,
// section 1; issue #148, U6 to U8). It is added once and never changed. With
// none, the row has "Lägg till personnummer" and why, but only when the
// install offers BankID: without it the number would only be a name to sign
// in with, and would end the recovery code. One that is set shows, with or
// without BankID, with the field-level lock of docs/design/rules.md, section
// 4, and its reason. It shows without its last four digits, as in the
// established system: getMe gives the whole number, and the row cuts it
// before it draws it, so no element holds the rest.
//
// Once the number is added the button is gone, so the focus goes to the
// number's value, also when another tab added it while the button had the
// focus. What a BankID login then asks shows until the section closes.

import type { Me, Session } from "@nortfox/client";
import { message } from "@nortfox/i18n";
import { Button } from "@nortfox/ui";
import { Lock } from "lucide-react";
import { useState } from "react";
import { useOnline } from "../../app/online.ts";
import { useNotices } from "../shared/notices.tsx";
import { useRowFocus } from "../shared/row-focus.ts";
import { useMeTexts } from "../texts.ts";
import { Missing, Row } from "./editable-row.tsx";
import type { PersonOnPage } from "./me-changes.ts";
import { PinDialog } from "./pin-dialog.tsx";

export interface PinRowProps {
  readonly session: Session;
  readonly me: Me;
  /** Whether the install offers BankID; false until it is known. */
  readonly bankId: boolean;
  readonly person: PersonOnPage;
}

export function PinRow({ session, me: { user, personalIdentityNumber }, bankId, person }: PinRowProps) {
  const { t } = useMeTexts();
  const { online } = useOnline();
  const { say } = useNotices();
  const { row, first, onFocus, onBlur } = useRowFocus("button, [tabindex]");
  const [open, setOpen] = useState(false);
  // Whether the person has added the number on this visit to the section.
  const [added, setAdded] = useState(false);
  return (
    <>
      <Row label={t("me.personal.pin")} place={{ ref: row, onFocus, onBlur }}>
        <div className="flex flex-col items-start gap-1">
          {personalIdentityNumber === undefined ? (
            <>
              <Missing />
              {bankId && (
                <>
                  <p className="text-sm text-muted-foreground">{t("me.personal.pin-recommended")}</p>
                  <Button
                    type="button"
                    variant="outline"
                    className="mt-1 min-h-fit max-w-full py-1 whitespace-normal"
                    disabledReason={online ? undefined : t("outside.needs-connection")}
                    onClick={() => {
                      setOpen(true);
                    }}
                  >
                    {t("me.personal.pin-add")}
                  </Button>
                </>
              )}
            </>
          ) : (
            <>
              <Locked number={personalIdentityNumber} />
              <p className="text-sm text-muted-foreground">{t("me.personal.pin-locked")}</p>
              {added && <p className="text-sm text-muted-foreground">{t("me.personal.pin-added")}</p>}
            </>
          )}
        </div>
      </Row>
      <PinDialog
        session={session}
        email={user.email}
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        person={person}
        onAdded={() => {
          setAdded(true);
          say(message("me.notice.pin"));
        }}
        finalFocus={first}
      />
    </>
  );
}

/** How much of a personnummer shows: its date, ÅÅÅÅMMDD, of ÅÅÅÅMMDD-NNNN. */
const DATE_LENGTH = 8;

/** A personnummer without its last four digits: its date and four dots, and for a screen reader a text that says so in the dots' place. Only the page gives it the focus. */
function Locked({ number }: { readonly number: string }) {
  const { t } = useMeTexts();
  return (
    <span tabIndex={-1} className="inline-flex items-center gap-2 rounded-md bg-muted px-2 py-1 font-num tabular-nums">
      <Lock aria-hidden className="size-4 shrink-0" />
      <span>
        {number.slice(0, DATE_LENGTH)}
        <span aria-hidden>••••</span> <span className="sr-only">{t("me.personal.pin-hidden")}</span>
      </span>
    </span>
  );
}
