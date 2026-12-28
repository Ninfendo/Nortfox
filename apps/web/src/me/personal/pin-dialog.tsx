// SPDX-License-Identifier: AGPL-3.0-only

// The dialog "Lägg till personnummer" (docs/design/screens/profile.md,
// section 1; issue #148, Personnummer): the verification dialog with the
// number's own field before "Lösenord". Only the password verifies the
// number, also in a session from a BankID login. The number has twelve
// digits (pin-field.ts), and goes as ÅÅÅÅMMDD-NNNN.
//
// The browser must keep no copy of the number (plan 2.7, G20). So its field
// says autocomplete="off" and has no name. A password manager passes over
// the first, and saves the last text field before a password as that
// password's username: a field with the person's e-mail address stands
// there, hidden and read-only, as Chromium's guide to password forms asks
// for. The typed number lives in this dialog's state, and goes as it closes,
// also when the browser leaves the page (shared/secret-views.ts).
//
// A number that is added can never be changed, and the page hides its last
// four digits. So the field takes no other while the number is on its way:
// it shows the one that goes. A dialog that was closed meanwhile and opened
// again closes once the number is added, since there is none to add then.

import type { Problem, Session } from "@nortfox/client";
import { useRef, useState } from "react";
import { useClient } from "../../api/client.ts";
import { TextField } from "../../shared/fields.tsx";
import { useMeCache } from "../shared/me-cache.ts";
import { useMeTexts } from "../texts.ts";
import { fieldText } from "../verification/refusal-texts.ts";
import { VerifyDialog } from "../verification/verify-dialog.tsx";
import type { PersonOnPage } from "./me-changes.ts";
import { personalIdentityNumberOf } from "./pin-field.ts";

/** What a refusal says of the number. */
const ofNumber = (problem: Problem) => fieldText(problem, "/personalIdentityNumber");

export interface PinDialogProps {
  readonly session: Session;
  /** The person's e-mail address, as getMe gives it. */
  readonly email: string;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly person: PersonOnPage;
  /** The number is added, and the page has the server's answer. */
  readonly onAdded: () => void;
  readonly finalFocus: () => HTMLElement | null;
}

export function PinDialog({ session, email, open, onClose, person, onAdded, finalFocus }: PinDialogProps) {
  const texts = useMeTexts();
  const { t } = texts;
  const client = useClient();
  const { readAgain } = useMeCache();
  const [typed, setTyped] = useState("");
  const [malformed, setMalformed] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const number = personalIdentityNumberOf(typed);
  const close = () => {
    setTyped("");
    setMalformed(false);
    onClose();
  };
  const wordsOf = (refused: Problem | undefined) => {
    const text = refused && ofNumber(refused);
    return text && texts.text(text);
  };
  return (
    <VerifyDialog
      session={session}
      open={open}
      title={t("me.personal.pin-add")}
      text={t("me.personal.pin-intro")}
      primary={{ label: t("me.personal.pin-save") }}
      change={{ personalIdentityNumber: number ?? "" }}
      send={(change, { password }, options) => client.addPersonalIdentityNumber({ ...change, password }, options)}
      had={() => person.sends()}
      onDone={(profile, had) => {
        close();
        person.takeProfile(profile, had);
        onAdded();
      }}
      onRefused={({ code }) => {
        // Another tab has added a number: the row shows it, behind the dialog, which says why it adds none.
        if (code === "personal-identity-number-set") {
          void readAgain();
        }
        return false;
      }}
      onClose={close}
      finalFocus={finalFocus}
      fields={{
        first: field,
        check: () => {
          setMalformed(number === undefined);
          return number !== undefined;
        },
        takes: (problem) => ofNumber(problem) !== undefined,
        draw: (refused, busy) => (
          <>
            <TextField
              label={t("me.personal.pin")}
              autoComplete="off"
              inputMode="numeric"
              spellCheck={false}
              className="h-10 font-num tabular-nums"
              inputRef={field}
              value={typed}
              readOnly={busy}
              onChange={setTyped}
              onBlur={() => {
                setTyped(number ?? typed);
              }}
              hint={t("me.personal.pin-hint")}
              error={malformed ? t("me.personal.pin-malformed") : wordsOf(refused)}
            />
            <input type="text" autoComplete="username" readOnly hidden value={email} />
          </>
        ),
      }}
    />
  );
}
