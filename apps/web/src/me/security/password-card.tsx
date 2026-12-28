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
// another section is told there.
//
// The two passwords live in this card's state. They go once the password is
// changed, with the card, and when the browser leaves the page, which it may
// keep as it stands (shared/secret-views.ts). The browser's own undo would
// bring them back in a field that is emptied, so each time two new fields
// take the place of the two. While a field holds one, a file of the app that
// fails does not reload the page (app/chunk-reload.tsx).
// A password manager keeps the new password by the person's e-mail address,
// which stands before the two, hidden and read-only, as in the dialog of the
// personnummer (personal/pin-dialog.tsx).
//
// The change ends every other session of the person, and this one stays. The
// page then reads getMe again. The focus goes to the button, or stays where
// the person has gone while the change ran. The second half of a double press
// then finds two empty fields, and does nothing: else it would put two errors
// in the place of the success.

import { message } from "@nortfox/i18n";
import { Button } from "@nortfox/ui";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useClient } from "../../api/client.ts";
import { useHoldsReload } from "../../app/chunk-reload.tsx";
import { PasswordField } from "../../shared/fields.tsx";
import { goneFrom } from "../shared/gone-from.ts";
import { focusWrong } from "../shared/in-view.ts";
import { useMeCache } from "../shared/me-cache.ts";
import { useSecretView } from "../shared/secret-views.ts";
import { useMeTexts } from "../texts.ts";
import { ChangeFailure, saysNotDone } from "../verification/change-failure.tsx";
import { fieldText } from "../verification/refusal-texts.ts";
import { useChange } from "../verification/use-change.ts";
import { CARD_BUTTON, Card, CardStatus, WAITS, useTold, type Told } from "./card.tsx";

/** One thing for each password, by the name that changePassword gives it. */
type OfEach<T> = Readonly<Record<"oldPassword" | "newPassword", T>>;

const NONE: OfEach<string> = { oldPassword: "", newPassword: "" };
const ALL_THERE: OfEach<boolean> = { oldPassword: false, newPassword: false };

const UNSURE: Told = { words: message("me.security.password-unsure"), look: "unsure" };

export interface PasswordCardProps {
  /** The person's e-mail address, as getMe gives it. */
  readonly email: string;
}

export function PasswordCard({ email }: PasswordCardProps) {
  const texts = useMeTexts();
  const { t } = texts;
  const client = useClient();
  const { told, tell, forget, justTold } = useTold();
  const { readAgain } = useMeCache();
  const form = useRef<HTMLFormElement>(null);
  const oldField = useRef<HTMLInputElement>(null);
  const newField = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [passwords, setPasswords] = useState(NONE);
  // How many times the fields have been emptied, and made anew.
  const [emptied, setEmptied] = useState(0);
  // What had the focus as the browser left the page: its place among the form's controls, counted from the last, since "Försök igen" goes from their start.
  const hadFocus = useRef(-1);
  // Which fields were empty as the person sent the form last.
  const [missing, setMissing] = useState(ALL_THERE);
  const { run, busy, waits, failure, unsure, online, clear, reset } = useChange((typed: OfEach<string>, options) => client.changePassword(typed, options), undefined, () => {
    tell(UNSURE.words, UNSURE.look);
  });
  const empty = useCallback(() => {
    // Another object, so React writes the card anew each time (closeAll).
    setPasswords({ ...NONE });
    setEmptied((times) => times + 1);
  }, []);
  /** The form's controls, from the last to the first. */
  const controls = () => form.current && ([...form.current.elements].reverse() as HTMLElement[]);
  const leaves = useCallback(() => {
    controls()?.forEach((one, place) => {
      if (one === document.activeElement) {
        hadFocus.current = place;
      }
    });
    empty();
    setMissing(ALL_THERE);
    reset();
  }, [empty, reset]);
  useSecretView(leaves);
  useLayoutEffect(() => {
    // The page may show again, and the new field then has the focus that the old one had.
    controls()?.[hadFocus.current]?.focus({ preventScroll: true });
    hadFocus.current = -1;
  }, [emptied]);
  useHoldsReload(passwords.oldPassword !== "" || passwords.newPassword !== "");

  const saysUnsure = unsure && !busy && !saysNotDone(failure);

  const problem = failure?.kind === "refused" ? failure.problem : undefined;
  const ofOld = problem && fieldText(problem, "/oldPassword");
  const ofNew = problem && fieldText(problem, "/newPassword");
  const wrong = ofOld !== undefined ? oldField : ofNew !== undefined ? newField : undefined;
  useEffect(() => {
    if (wrong !== undefined && !goneFrom(form.current)) {
      focusWrong(wrong.current);
    }
  }, [failure]);

  /** Takes what the person types in one of the fields: what the card said of the change before is over. */
  const types = (typed: Partial<OfEach<string>>) => {
    setPasswords((before) => ({ ...before, ...typed }));
    forget();
  };

  const submit = async (again: boolean) => {
    const lacks = { oldPassword: passwords.oldPassword === "", newPassword: passwords.newPassword === "" };
    if (lacks.oldPassword && lacks.newPassword && justTold()) {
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
    const { done } = await run(passwords, again);
    if (done) {
      empty();
      tell(message("me.notice.password"), "done");
      void readAgain();
      if (!goneFrom(form.current)) {
        button.current?.focus();
      }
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
        <PasswordField
          key={`old-${String(emptied)}`}
          label={t("me.security.old-password")}
          autoComplete="current-password"
          inputRef={oldField}
          value={passwords.oldPassword}
          readOnly={busy}
          onChange={(oldPassword) => {
            types({ oldPassword });
          }}
          error={missing.oldPassword ? t("me.security.old-password-missing") : ofOld && texts.text(ofOld)}
        />
        <PasswordField
          key={`new-${String(emptied)}`}
          label={t("reset.new-password")}
          autoComplete="new-password"
          inputRef={newField}
          value={passwords.newPassword}
          readOnly={busy}
          onChange={(newPassword) => {
            types({ newPassword });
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
