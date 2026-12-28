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
// A code that goes from the screen before the person has said that it is
// saved may be lost to them, and the old one is dead. It goes so with the
// browser's Back, as the browser leaves the page, and when the session ends.
// The next section says it after Back, and the card says it from then on, in
// this load of the page: also when the browser brings the page back as it
// was, and to the same person once they have signed in again. It says so
// until another code shows. After a reload, or in another tab, nothing says
// it. Nor does anything once there is a personnummer, since no code counts
// then.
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
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { useClient } from "../../api/client.ts";
import { useOnline } from "../../app/online.ts";
import { useMeCache } from "../shared/me-cache.ts";
import { useRowFocus } from "../shared/row-focus.ts";
import type { SecretBox } from "../shared/secret-views.ts";
import { useMeTexts } from "../texts.ts";
import { VerifyDialog } from "../verification/verify-dialog.tsx";
import { AnswerLost, CARD_BUTTON, Card, CardStatus, useTold, type Told } from "./card.tsx";
import { CLOSED, RecoveryDialog } from "./recovery-dialog.tsx";

/** The people whose call for a code runs, by user id. The call outlives the card, and so does this. */
const making = new Set<string>();
/** The people whose last code went before they had said that it was saved, by user id, and nothing of the code. It outlives the card and the session. */
const unsaved = new Set<string>();
const listeners = new Set<() => void>();

function onNoted(changed: () => void): () => void {
  listeners.add(changed);
  return () => {
    listeners.delete(changed);
  };
}

/** Notes whether the person is one of `people`, and tells every card. */
function note(people: Set<string>, person: string, is: boolean): void {
  if (is) {
    people.add(person);
  } else {
    people.delete(person);
  }
  for (const changed of listeners) {
    changed();
  }
}

/** Notes that a call of the person's runs, until it ends. */
async function whileMaking<T>(person: string, sends: () => Promise<T>): Promise<T> {
  note(making, person, true);
  try {
    return await sends();
  } finally {
    note(making, person, false);
  }
}

/** The tests of a file share one load of the page: the person of the next one has lost no code. The app never calls it. */
export function forgetCodes(): void {
  unsaved.clear();
}

const UNSAVED: Told = { words: message("me.security.recovery-unsaved"), look: "unsure" };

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
  const { told, tell, forget, justTold } = useTold();
  const person = session.user.id;
  const runs = useSyncExternalStore(onNoted, () => making.has(person));
  const lacksCode = useSyncExternalStore(onNoted, () => unsaved.has(person));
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
  // Whether the person knows what became of the code that they asked for last.
  const knows = useRef(false);
  const close = useCallback(() => {
    setMade(CLOSED);
  }, []);
  /** The person has gone from a code that the server has made, or may have. */
  const gaveUp = () => {
    if (!knows.current) {
      knows.current = true;
      tell(message("me.security.recovery-unsure"), "unsure");
    }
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
                knows.current = false;
                setLost(false);
                forget();
                setAsks(true);
              }}
            >
              {t("me.security.recovery-new")}
            </Button>
            <CardStatus told={told ?? (lacksCode && !asks && !lost ? UNSAVED : undefined)} />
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
            gaveUp();
          } else {
            note(unsaved, person, false);
            setMade({ secret: answer });
          }
        }}
        onRefused={({ code }) => {
          if (code === "answer-shown-once") {
            setLost(true);
          } else if (code === "personal-identity-number-set") {
            setRefused(true);
            void readAgain();
          } else {
            return false;
          }
          knows.current = true;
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
      <RecoveryDialog
        made={made}
        heading={heading}
        onClose={close}
        onUnsaved={() => {
          if (!locked) {
            note(unsaved, person, true);
            tell(UNSAVED.words, UNSAVED.look);
          }
        }}
        finalFocus={first}
      />
    </Card>
  );
}
