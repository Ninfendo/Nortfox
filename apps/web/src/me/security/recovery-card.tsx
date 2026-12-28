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
// says that it did. So a person who never saw the new one is told. "Försök
// igen" after an answer that got lost brings answer-shown-once: the old code
// is replaced for certain, and the card says so. A person who closes the
// dialog while the code is made, or after a try that got no answer, may have
// no code that works: the card says that, or the notice of the section that
// they have gone to. An answer that comes that late is dropped before it gets
// into any state.
//
// One call for a code is on its way at a time. The server may end two in
// another order than they were sent, and the code on the screen would then
// be the dead one. So after a dialog that closed while its call ran the
// button is busy until the call has ended, also when the person leaves the
// section and comes back.

import type { RecoveryCode, Session } from "@nortfox/client";
import { message } from "@nortfox/i18n";
import { Button } from "@nortfox/ui";
import { Clock, Lock } from "lucide-react";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { useClient } from "../../api/client.ts";
import { useOnline } from "../../app/online.ts";
import { useMeCache } from "../shared/me-cache.ts";
import { useNotices } from "../shared/notices.tsx";
import { useRowFocus } from "../shared/row-focus.ts";
import type { SecretBox } from "../shared/secret-views.ts";
import { useMeTexts } from "../texts.ts";
import { useClosed } from "../verification/use-change.ts";
import { VerifyDialog } from "../verification/verify-dialog.tsx";
import { AnswerLost, CARD_BUTTON, Card } from "./card.tsx";
import { CLOSED, RecoveryDialog } from "./recovery-dialog.tsx";

/** The people whose call for a code runs, by user id. The call outlives the card, and so does this. */
const making = new Set<string>();
const listeners = new Set<() => void>();

function onMaking(changed: () => void): () => void {
  listeners.add(changed);
  return () => {
    listeners.delete(changed);
  };
}

/** Notes whether a call of the person's runs, and tells every card. */
function note(person: string, runs: boolean): void {
  if (runs) {
    making.add(person);
  } else {
    making.delete(person);
  }
  for (const changed of listeners) {
    changed();
  }
}

/** Notes that a call of the person's runs, until it ends. */
async function whileMaking<T>(person: string, sends: () => Promise<T>): Promise<T> {
  note(person, true);
  try {
    return await sends();
  } finally {
    note(person, false);
  }
}

export interface RecoveryCardProps {
  readonly session: Session;
  /** The person's personnummer, as getMe gives it. The card shows that there is one, and not the number. */
  readonly personalIdentityNumber: string | undefined;
}

export function RecoveryCard({ session, personalIdentityNumber }: RecoveryCardProps) {
  const { t } = useMeTexts();
  const client = useClient();
  const { online } = useOnline();
  const { say } = useNotices();
  const { readAgain } = useMeCache();
  const closed = useClosed();
  const runs = useSyncExternalStore(onMaking, () => making.has(session.user.id));
  const { row, first, onFocus, onBlur } = useRowFocus("button, [tabindex]");
  const heading = useRef<HTMLHeadingElement>(null);
  const [asks, setAsks] = useState(false);
  // The new code, while its dialog is open.
  const [made, setMade] = useState<SecretBox<RecoveryCode>>(CLOSED);
  // What became of a code that the person never saw: it was made, or it may have been.
  const [unseen, setUnseen] = useState<"made" | "unsure" | undefined>(undefined);
  // Whether the server has said that there is a personnummer, before getMe did.
  const [refused, setRefused] = useState(false);
  // Whether the person has been told what became of the code that they asked for last.
  const told = useRef(false);
  const close = useCallback(() => {
    setMade(CLOSED);
  }, []);
  /** The person has gone from a code that the server has made, or may have. */
  const gaveUp = () => {
    if (told.current) {
      return;
    }
    told.current = true;
    if (closed()) {
      say(message("me.security.recovery-unsure"));
    } else {
      setUnseen("unsure");
    }
  };
  return (
    <Card title={t("me.security.recovery")}>
      {/* The button and the reason take each other's place, and the one that stands there gets the focus of a dialog that closes. */}
      <div ref={row} onFocus={onFocus} onBlur={onBlur} className="flex flex-col gap-4">
        {refused || personalIdentityNumber !== undefined ? (
          <p tabIndex={-1} className="flex items-start gap-2 rounded-md bg-muted px-2 py-1">
            <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0">{t("me.security.recovery-locked")}</span>
          </p>
        ) : (
          <>
            <p>{t("me.security.recovery-intro")}</p>
            {unseen === "made" && <AnswerLost>{t("me.security.recovery-lost")}</AnswerLost>}
            {/* It says aria-live too, so the text is read as the dialog closes (shared/notices.tsx). */}
            <div role="status" aria-live="polite" className="empty:sr-only">
              {unseen === "unsure" && (
                <p className="flex items-start gap-2 rounded-lg bg-warning-tint p-3 text-warning-ink">
                  <Clock aria-hidden className="mt-0.5 size-4 shrink-0" />
                  <span className="min-w-0">{t("me.security.recovery-unsure")}</span>
                </p>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              className={CARD_BUTTON}
              busy={runs && !asks}
              disabledReason={online ? undefined : t("outside.needs-connection")}
              onClick={() => {
                told.current = false;
                setUnseen(undefined);
                setAsks(true);
              }}
            >
              {t("me.security.recovery-new")}
            </Button>
          </>
        )}
      </div>
      <VerifyDialog
        session={session}
        open={asks}
        change={{}}
        send={(_, verification, options) => whileMaking(session.user.id, () => client.createRecoveryCode({ verification }, options))}
        notDone={t("me.security.recovery-unsure")}
        onDone={(answer, _, late) => {
          if (late) {
            gaveUp();
          } else {
            setMade({ secret: answer });
          }
        }}
        onRefused={({ code }) => {
          if (code === "answer-shown-once") {
            setUnseen("made");
          } else if (code === "personal-identity-number-set") {
            setRefused(true);
            void readAgain();
          } else {
            return false;
          }
          told.current = true;
          return true;
        }}
        onUnsure={gaveUp}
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
      <RecoveryDialog made={made} heading={heading} onClose={close} finalFocus={first} />
    </Card>
  );
}
