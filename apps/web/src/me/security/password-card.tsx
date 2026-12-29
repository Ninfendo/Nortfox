// SPDX-License-Identifier: AGPL-3.0-only

// "Byt lösenord" (docs/design/screens/profile.md, section 2; issue #148): a
// card that is a form, with no dialog, since the current password on it is
// the proof of the change. An empty field says so, and nothing goes. What
// the server refuses of a password shows on that password's field, and the
// rest at the top of the form (verification/change-failure.tsx). The fields
// take no other text while the change runs, so what is then wrong is what
// was sent.
//
// The key of the change does not know its passwords (verification/
// use-change.ts), and with the key of a change that it made the server gives
// the same answer again, whatever password comes with it. So another new
// password ends the change, and the next try takes a new key. Another
// current password does not: it is the proof alone, and after a try that got
// no answer the same key brings the true one.
//
// A try that got no answer may have changed the password all the same. So the
// card never says that it did not, but that either password may be the one
// that counts: in the failure's look, and in the card's status where there is
// none, as while the browser is offline or once the person types another new
// password. It says so until an answer tells, and a person who goes to
// another section is told there. So is one who has gone there before the
// change is made, or refused: this card has no dialog, whose closing would
// be giving up on it. When they have left /me, this card says it at the next
// visit (card.tsx).
//
// The next card, when the person comes back, knows nothing of that change's
// key, so no refusal that it gets settles it. It says still that either
// password may count, until a change is answered as made, and a refusal that
// comes once the person has gone from it says the same, not that the password
// is not changed. Each card that has gone with such a change is noted by the
// person's id (notes.ts), until the change has its answer. A person who has
// signed in with the password since has found out which one counts, and one
// who came in with BankID or another account has not. So each note is a weak
// reference to the sign-in that the change was sent in.
//
// The two passwords live in this card's state. They go once the password is
// changed, with the card, and when the browser leaves the page, which it may
// keep as it stands (shared/secret-views.ts). An answer that comes once the
// card has gone sets nothing in it: React would keep the state from before,
// with both, until it draws something. The browser's own undo would bring
// them back in a field that is emptied, so the field's history goes too
// (forgetTyped). While a field holds one, a file of the app that fails does
// not reload the page (app/chunk-reload.tsx).
//
// A password manager keeps the new password by the person's e-mail address,
// which stands before the two, hidden and read-only, as in the dialog of the
// personnummer (personal/pin-dialog.tsx). The two fields stay the same ones
// for as long as the card shows. When a form that Chromium knows is emptied,
// it asks to save the new password. Two new fields are another form to it: it
// fills the password that it has saved, which no longer counts, and asks
// nothing before the person goes to another section. A browser may fill
// "Nuvarande lösenord" at any time, so only a new password that is typed ends
// what the card says of the change before.
//
// The change ends every other session of the person, and this one stays. The
// page then reads getMe again. The focus goes to the button, or stays where
// the person has gone while the change ran. The second half of a double press
// then finds no new password, and does nothing: else it would put an error in
// the place of the success.

import type { Session } from "@nortfox/client";
import { message } from "@nortfox/i18n";
import { Button } from "@nortfox/ui";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useClient } from "../../api/client.ts";
import { useHoldsReload } from "../../app/chunk-reload.tsx";
import { useSession } from "../../app/session.tsx";
import { ToggledPasswordField } from "../../shared/fields.tsx";
import { goneFrom } from "../shared/gone-from.ts";
import { focusWrong } from "../shared/in-view.ts";
import { useMeCache } from "../shared/me-cache.ts";
import { useSecretView } from "../shared/secret-views.ts";
import { useMeTexts } from "../texts.ts";
import { ChangeFailure, saysNotDone } from "../verification/change-failure.tsx";
import { fieldText } from "../verification/refusal-texts.ts";
import { useChange, useClosed } from "../verification/use-change.ts";
import { CARD_BUTTON, Card, CardStatus, WAITS, useTold, type Told } from "./card.tsx";
import { notes, useNoted } from "./notes.ts";

/** One thing for each password, by the name that changePassword gives it. */
type OfEach<T> = Readonly<Record<"oldPassword" | "newPassword", T>>;

const NONE: OfEach<string> = { oldPassword: "", newPassword: "" };
const NEITHER: OfEach<boolean> = { oldPassword: false, newPassword: false };

const UNSURE: Told = { words: message("me.security.password-unsure"), look: "unsure" };
const NOT_CHANGED: Told = { words: message("reset.not-changed"), look: "refused" };

/** The cards that have gone with a change that may be made, each by its own reference to its sign-in (personKey, app/session.tsx). */
const doubting = notes<readonly WeakRef<object>[]>();

/** Takes from the browser what its undo would bring back in the field, which is empty and hides what is typed. The history is of the field's own editor, and the browser makes another one with each type. */
function forgetTyped(field: HTMLInputElement | null): void {
  for (const type of ["text", "password"]) {
    field?.setAttribute("type", type);
  }
}

export interface PasswordCardProps {
  readonly session: Session;
  /** The person's e-mail address, as getMe gives it. */
  readonly email: string;
}

export function PasswordCard({ session, email }: PasswordCardProps) {
  const texts = useMeTexts();
  const { t } = texts;
  const client = useClient();
  const { told, tell, forget, justTold } = useTold("password");
  const closed = useClosed();
  const { readAgain } = useMeCache();
  const form = useRef<HTMLFormElement>(null);
  const oldField = useRef<HTMLInputElement>(null);
  const newField = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [passwords, setPasswords] = useState(NONE);
  // How many times the fields have been emptied.
  const [emptied, setEmptied] = useState(0);
  // Which fields show their password.
  const [shown, setShown] = useState(NEITHER);
  const hides = !shown.oldPassword && !shown.newPassword;
  // Which fields were empty as the person sent the form last.
  const [missing, setMissing] = useState(NEITHER);
  const person = session.user.id;
  const { personKey } = useSession();
  const [own] = useState(() => new WeakRef(personKey()));
  /** Those of the cards noted that tell the person something still. */
  const still = (cards: readonly WeakRef<object>[] = []) => (session.method.startsWith("password") ? cards.filter((signIn) => signIn.deref() === own.deref()) : cards);
  // It stands before the change, so a card that goes is not here any more as its change is noted.
  const doubts = still(useNoted(doubting, person)).length > 0;
  /** Notes that this card's change may be made, or that it is not. Says whether another card may have one, and whether one is on the page. */
  const noted = (mayBeMade: boolean) => {
    const others = still(doubting.of(person)).filter((card) => card !== own);
    const all = mayBeMade ? [...others, own] : others;
    return { others: others.length > 0, shows: doubting.note(person, all.length === 0 ? undefined : all) };
  };
  const { run, busy, waits, failure, unsure, online, clear, reset } = useChange((typed: OfEach<string>, options) => client.changePassword(typed, options), undefined, () => {
    // A person who is back on Säkerhet already has another card, which says it.
    if (!noted(true).shows) {
      tell(UNSURE);
    }
  });
  const empty = useCallback(() => {
    // Another object, so React writes the card anew each time (closeAll).
    setPasswords({ ...NONE });
    setShown(NEITHER);
    setEmptied((times) => times + 1);
  }, []);
  const leaves = useCallback(() => {
    empty();
    setMissing(NEITHER);
    reset();
  }, [empty, reset]);
  useSecretView(leaves);
  useLayoutEffect(() => {
    forgetTyped(oldField.current);
    forgetTyped(newField.current);
  }, [emptied]);
  useHoldsReload(passwords.oldPassword !== "" || passwords.newPassword !== "");

  const saysUnsure = (unsure || doubts) && !busy && !saysNotDone(failure);

  const problem = failure?.kind === "refused" ? failure.problem : undefined;
  const ofOld = problem && fieldText(problem, "/oldPassword");
  const ofNew = problem && fieldText(problem, "/newPassword");
  const wrong = ofOld !== undefined ? oldField : ofNew !== undefined ? newField : undefined;
  useEffect(() => {
    if (wrong !== undefined && !goneFrom(form.current)) {
      focusWrong(wrong.current);
    }
  }, [failure]);

  const submit = async (again: boolean) => {
    const lacks = { oldPassword: passwords.oldPassword === "", newPassword: passwords.newPassword === "" };
    if (lacks.newPassword && justTold()) {
      return;
    }
    const first = lacks.oldPassword ? oldField : lacks.newPassword ? newField : undefined;
    // What is missing shows before its field gets the focus.
    flushSync(() => {
      setMissing(lacks);
      forget();
      if (first !== undefined) {
        clear();
      }
    });
    if (first !== undefined) {
      focusWrong(first.current);
      return;
    }
    const outcome = await run(passwords, again);
    if (outcome.done) {
      if (!closed()) {
        empty();
      }
      doubting.note(person, undefined);
      tell({ words: message("me.notice.password"), look: "done" });
      void readAgain();
      if (!goneFrom(form.current)) {
        button.current?.focus();
      }
    } else if (outcome.notMade === true) {
      tell(noted(false).others ? UNSURE : NOT_CHANGED);
    }
  };

  return (
    <Card title={t("me.security.password")}>
      <form
        ref={form}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(false);
        }}
      >
        <ChangeFailure failure={wrong === undefined ? failure : undefined} notDone={t("me.security.password-unsure")} busy={busy} onRetry={() => void submit(true)} />
        <input type="text" autoComplete="username" readOnly hidden value={email} />
        <ToggledPasswordField
          label={t("me.security.old-password")}
          autoComplete="current-password"
          inputRef={oldField}
          value={passwords.oldPassword}
          readOnly={busy}
          shown={shown.oldPassword}
          hides={hides}
          onShown={(oldPassword) => {
            setShown((before) => ({ ...before, oldPassword }));
          }}
          onChange={(oldPassword) => {
            setPasswords((before) => ({ ...before, oldPassword }));
          }}
          error={missing.oldPassword ? t("me.security.old-password-missing") : ofOld && texts.text(ofOld)}
        />
        <ToggledPasswordField
          label={t("reset.new-password")}
          autoComplete="new-password"
          inputRef={newField}
          value={passwords.newPassword}
          readOnly={busy}
          shown={shown.newPassword}
          hides={hides}
          onShown={(newPassword) => {
            setShown((before) => ({ ...before, newPassword }));
          }}
          onChange={(newPassword) => {
            setPasswords((before) => ({ ...before, newPassword }));
            forget();
            reset();
          }}
          hint={t("invitation.password-hint")}
          error={missing.newPassword ? t("reset.password-missing") : ofNew && texts.text(ofNew)}
        />
        <p className="text-sm text-muted-foreground">{t("me.security.password-ends")}</p>
        <Button ref={button} type="submit" className={CARD_BUTTON} busy={busy} disabledReason={online ? undefined : t("outside.needs-connection")}>
          {t("me.security.password")}
        </Button>
        <CardStatus told={waits ? WAITS : saysUnsure ? UNSURE : told} />
      </form>
    </Card>
  );
}
