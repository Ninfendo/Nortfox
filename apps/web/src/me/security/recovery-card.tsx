// SPDX-License-Identifier: AGPL-3.0-only

// "Återställning" (docs/design/screens/profile.md, section 2; issue #148):
// the recovery code, with which a person who cannot sign in changes the
// e-mail address or the mobile number (login/recovery-page.tsx). "Skapa en
// ny återställningskod" opens the verification dialog, and the server then
// makes a code, which a dialog of its own shows once (recovery-dialog.tsx).
// A NortFox ID with a personnummer has no code. The card then stays, with
// the lock and the reason, and nothing to press.
//
// The server drops the old code as it makes the new one, and no later read
// says that it did. So a person who may have no code that works is told
// (Lack, below):
// - "Försök igen" after an answer that got lost brings answer-shown-once: the
//   old code is replaced for certain, and the card says so, with the focus.
// - An answer that comes once the person has closed the dialog, or has gone,
//   tells the same. It is dropped before it gets into any state.
// - A try that got no answer, and that the person gave up on, may have made a
//   code.
// - A code may go from the screen before the person has said that it is
//   saved: with the browser's Back, as the browser leaves the page, and when
//   the session ends.
// The card says it from then on, in this load of the page, until another code
// shows: also after the next press, when that dialog closes with no code,
// after a visit to another section or out of /me, when the browser brings the
// page back as it was, and to the same person once they have signed in again
// (notes.ts). The section that the person has gone to says it once. After a
// reload, or in another tab, nothing says it. Nor does anything once there is
// a personnummer, since no code counts then.
//
// One call for a code is on its way at a time. The server may end two in
// another order than they were sent, and the code on the screen would then
// be the dead one. So after a dialog that closed while its call ran the
// button is busy until the call has ended, also when the person leaves the
// section and comes back.

import type { RecoveryCode, Session } from "@nortfox/client";
import { message } from "@nortfox/i18n";
import { Button } from "@nortfox/ui";
import { Lock } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { useClient } from "../../api/client.ts";
import { useOnline } from "../../app/online.ts";
import { useMeCache } from "../shared/me-cache.ts";
import { useRowFocus } from "../shared/row-focus.ts";
import type { SecretBox } from "../shared/secret-views.ts";
import { useMeTexts } from "../texts.ts";
import { useClosed } from "../verification/use-change.ts";
import { VerifyDialog } from "../verification/verify-dialog.tsx";
import { AnswerLost, CARD_BUTTON, Card, CardStatus, useTold, type Told } from "./card.tsx";
import { notes, useNoted } from "./notes.ts";
import { CLOSED, RecoveryDialog } from "./recovery-dialog.tsx";

/**
 * Why the person may have no code that works: the server has made one that
 * nobody saw, one that they saw went before they had said that it was saved,
 * or one may have been made.
 */
type Lack = "unseen" | "unsaved" | "unsure";

/** Whose call for a code runs. The call outlives the card, and so does this. */
const making = notes<true>();
const lacking = notes<Lack>();

/** Notes that a call of the person's runs, until it ends. */
async function whileMaking<T>(person: string, sends: () => Promise<T>): Promise<T> {
  making.note(person, true);
  try {
    return await sends();
  } finally {
    making.note(person, undefined);
  }
}

const DEAD: Told = { words: message("me.security.recovery-unsaved"), look: "unsure" };
const SAYS: Readonly<Record<Lack, Told>> = { unseen: DEAD, unsaved: DEAD, unsure: { words: message("me.security.recovery-unsure"), look: "unsure" } };

export interface RecoveryCardProps {
  readonly session: Session;
  /** The person's personnummer, as getMe gives it. The card shows that there is one, and not the number. */
  readonly personalIdentityNumber: string | undefined;
}

export function RecoveryCard({ session, personalIdentityNumber }: RecoveryCardProps) {
  const { t } = useMeTexts();
  const client = useClient();
  const { online } = useOnline();
  const { readAgain } = useMeCache();
  const { tell, justTold } = useTold();
  const closed = useClosed();
  const person = session.user.id;
  const runs = useNoted(making, person) === true;
  const lack = useNoted(lacking, person);
  const { row, first, onFocus, onBlur } = useRowFocus("button, [tabindex]");
  const heading = useRef<HTMLHeadingElement>(null);
  const [asks, setAsks] = useState(false);
  // The new code, while its dialog is open.
  const [made, setMade] = useState<SecretBox<RecoveryCode>>(CLOSED);
  // Whether the server has made a code whose answer never came.
  const [lost, setLost] = useState(false);
  // Whether the server has said that there is a personnummer, before getMe did.
  const [refused, setRefused] = useState(false);
  const locked = refused || personalIdentityNumber !== undefined;
  const close = useCallback(() => {
    setMade(CLOSED);
  }, []);
  /** The person may have no code that works: the card says why from now on, and the section that they have gone to does. */
  const lacks = (why: Lack) => {
    if (locked) {
      return;
    }
    // That the old one is dead stays certain when another may have been made, and nobody has seen a code since.
    const now = why === "unsure" && lacking.of(person) === "unseen" ? "unseen" : why;
    // A person who is back on Säkerhet already has another card, which says it.
    if (lacking.note(person, now) && closed()) {
      return;
    }
    tell(SAYS[now].words, SAYS[now].look);
  };
  return (
    <Card title={t("me.security.recovery")}>
      {/* The button and the reason take each other's place, and the one that stands there gets the focus of a dialog that closes. */}
      <div ref={row} onFocus={onFocus} onBlur={onBlur} className="flex flex-col gap-4">
        {locked ? (
          <p tabIndex={-1} className="flex items-start gap-2 rounded-md bg-muted px-2 py-1">
            <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0">{t("me.security.recovery-locked")}</span>
          </p>
        ) : (
          <>
            <p>{t("me.security.recovery-intro")}</p>
            {lost && <AnswerLost>{t("me.security.recovery-lost")}</AnswerLost>}
            <Button
              type="button"
              variant="outline"
              className={CARD_BUTTON}
              busy={runs && !asks}
              disabledReason={online ? undefined : t("outside.needs-connection")}
              onClick={({ detail }) => {
                // The second half of an Enter that is pressed twice, on the dialog's "Avbryt" (authenticator-card.tsx).
                if (detail === 0 && justTold()) {
                  return;
                }
                setLost(false);
                setAsks(true);
              }}
            >
              {t("me.security.recovery-new")}
            </Button>
            <CardStatus told={lack === undefined || asks || lost ? undefined : SAYS[lack]} />
          </>
        )}
      </div>
      <VerifyDialog
        session={session}
        open={asks}
        change={{}}
        send={(_, verification, options) => whileMaking(person, () => client.createRecoveryCode({ verification }, options))}
        notDone={t("me.security.recovery-unsure")}
        mayBeMade
        onDone={(answer, _, late) => {
          if (late) {
            lacks("unseen");
          } else {
            lacking.note(person, undefined);
            setMade({ secret: answer });
          }
        }}
        onRefused={({ code }) => {
          if (code === "answer-shown-once") {
            lacking.note(person, "unseen");
            setLost(true);
          } else if (code === "personal-identity-number-set") {
            setRefused(true);
            void readAgain();
          } else {
            return false;
          }
          return true;
        }}
        onUnsure={() => {
          lacks("unsure");
        }}
        onClose={() => {
          setAsks(false);
        }}
        finalFocus={() => {
          // This dialog fades while the code's is open: the focus stays where it is there, or goes to its heading.
          const inside = heading.current?.closest("[role=dialog]")?.contains(document.activeElement) === true;
          return inside ? (document.activeElement as HTMLElement) : (heading.current ?? first());
        }}
      />
      {/* It stands outside what a personnummer takes away: one that another tab adds must not close it. */}
      <RecoveryDialog
        made={made}
        heading={heading}
        onClose={close}
        onUnsaved={() => {
          lacks("unsaved");
        }}
        finalFocus={first}
      />
    </Card>
  );
}
