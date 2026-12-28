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
// The two passwords live in this card's state. They go once the password is
// changed, with the card, and when the browser leaves the page, which it may
// keep as it stands (shared/secret-views.ts). While a field holds one, a
// file of the app that fails does not reload the page (app/chunk-reload.tsx).
// A password manager keeps the new password by the person's e-mail address,
// which stands before the two, hidden and read-only, as in the dialog of the
// personnummer (personal/pin-dialog.tsx).
//
// The change ends every other session of the person, and this one stays. The
// page then reads getMe again. The focus goes to the button, or stays where
// the person has gone while the change ran.

import { message } from "@nortfox/i18n";
import { Button } from "@nortfox/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useClient } from "../../api/client.ts";
import { useHoldsReload } from "../../app/chunk-reload.tsx";
import { PasswordField } from "../../shared/fields.tsx";
import { goneFrom } from "../shared/gone-from.ts";
import { focusWrong } from "../shared/in-view.ts";
import { useMeCache } from "../shared/me-cache.ts";
import { useNotices } from "../shared/notices.tsx";
import { useSecretView } from "../shared/secret-views.ts";
import { useMeTexts } from "../texts.ts";
import { ChangeFailure } from "../verification/change-failure.tsx";
import { fieldText } from "../verification/refusal-texts.ts";
import { useChange } from "../verification/use-change.ts";
import { CARD_BUTTON, Card } from "./card.tsx";

/** One thing for each password, by the name that changePassword gives it. */
type OfEach<T> = Readonly<Record<"oldPassword" | "newPassword", T>>;

const NONE: OfEach<string> = { oldPassword: "", newPassword: "" };
const ALL_THERE: OfEach<boolean> = { oldPassword: false, newPassword: false };

export interface PasswordCardProps {
  /** The person's e-mail address, as getMe gives it. */
  readonly email: string;
}

export function PasswordCard({ email }: PasswordCardProps) {
  const texts = useMeTexts();
  const { t } = texts;
  const client = useClient();
  const { say } = useNotices();
  const { readAgain } = useMeCache();
  const form = useRef<HTMLFormElement>(null);
  const oldField = useRef<HTMLInputElement>(null);
  const newField = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [passwords, setPasswords] = useState(NONE);
  // Which fields were empty as the person sent the form last.
  const [missing, setMissing] = useState(ALL_THERE);
  const { run, busy, waits, failure, online, clear, reset } = useChange((typed: OfEach<string>, options) => client.changePassword(typed, options));
  const empty = useCallback(() => {
    setPasswords(NONE);
    setMissing(ALL_THERE);
    reset();
  }, [reset]);
  useSecretView(empty);
  useHoldsReload(passwords.oldPassword !== "" || passwords.newPassword !== "");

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
    const first = lacks.oldPassword ? oldField : lacks.newPassword ? newField : undefined;
    // What is missing shows before its field gets the focus.
    flushSync(() => {
      setMissing(lacks);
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
      setPasswords(NONE);
      say(message("me.notice.password"));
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
        <ChangeFailure failure={wrong === undefined ? failure : undefined} notDone={t("reset.not-changed")} busy={busy} onRetry={() => void submit(true)} />
        <input type="text" autoComplete="username" readOnly hidden value={email} />
        <PasswordField
          label={t("me.security.old-password")}
          autoComplete="current-password"
          inputRef={oldField}
          value={passwords.oldPassword}
          readOnly={busy}
          onChange={(oldPassword) => {
            setPasswords((typed) => ({ ...typed, oldPassword }));
          }}
          error={missing.oldPassword ? t("me.security.old-password-missing") : ofOld && texts.text(ofOld)}
        />
        <PasswordField
          label={t("reset.new-password")}
          autoComplete="new-password"
          inputRef={newField}
          value={passwords.newPassword}
          readOnly={busy}
          onChange={(newPassword) => {
            setPasswords((typed) => ({ ...typed, newPassword }));
            reset();
          }}
          hint={t("invitation.password-hint")}
          error={missing.newPassword ? t("reset.password-missing") : ofNew && texts.text(ofNew)}
        />
        <p className="text-sm text-muted-foreground">{t("me.security.password-ends")}</p>
        {/* It says aria-live too, so the text is read behind another card's dialog (shared/notices.tsx). */}
        <p role="status" aria-live="polite" className="text-sm empty:sr-only">
          {waits && t("me.refusal.idempotency-key-in-use")}
        </p>
        <Button ref={button} type="submit" className={CARD_BUTTON} busy={busy} disabledReason={online ? undefined : t("outside.needs-connection")}>
          {t("me.security.password")}
        </Button>
      </form>
    </Card>
  );
}
