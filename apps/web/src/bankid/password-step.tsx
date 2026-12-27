// SPDX-License-Identifier: AGPL-3.0-only

// The password step of a person's first sign-in with BankID (issue #153,
// section 9; docs/design/screens/login.md, section 4): until a NortFox ID
// has signed in with BankID once, a finished order gives no session, and the
// person's password turns BankID on and signs the person in. The step takes
// the QR code's place, names the card (onTitle) and puts the focus in
// "Lösenord". It shows no countdown, and there is no way past it: "Avbryt",
// which cancels the order, is the card's (bankid-login.tsx).
//
// A refusal shows over the field with the server's text, as the login form's
// does, and takes the focus. A wrong password leaves the order at the step
// for another try. After the order's 10 minutes the answer is the same, whose
// text names that too, and the person starts again with "Avbryt". "Verifiera"
// is busy until the page has read the session that a right password gave.
// "Försök igen", when the server gave no answer, is busy with its message and
// the focus until the answer comes, and checks the field first, as
// "Verifiera" does (login.md, section 1). The password stays in the page's
// memory, and goes with the step.

import { message } from "@nortfox/i18n";
import { Button } from "@nortfox/ui";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { failureOf } from "../api/call.ts";
import { messageOf, type FormMessage } from "../login/login-form.tsx";
import { PasswordField } from "../shared/fields.tsx";
import { PageMessage } from "../shared/page-message.tsx";
import { useBankIdTexts } from "./texts.ts";

export interface PasswordStepProps {
  /** Sends the password, ends once the page has gone on, and fails as call() does (use-order.ts). */
  readonly confirm: (password: string) => Promise<void>;
  readonly online: boolean;
  /** The call failed while the browser says it is offline. */
  readonly onOffline: () => void;
  /** The person sends the password: the message or the field's text that comes or goes moves the buttons, so the page takes no second half of a double-click. */
  readonly onPress: () => void;
  /** The card's heading while the step shows, and its own again after it. */
  readonly onTitle: (title: string | undefined) => void;
}

export function PasswordStep({ confirm, online, onOffline, onPress, onTitle }: PasswordStepProps) {
  const { t } = useBankIdTexts();
  const intro = useId();
  const field = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState("");
  const [missing, setMissing] = useState(false);
  const [shown, setShown] = useState<FormMessage | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const title = t("bankid-view.password-step");
  // With the step on the screen, not after it: the card never shows one's heading over the other.
  useLayoutEffect(() => {
    onTitle(title);
    return () => {
      onTitle(undefined);
    };
  }, [onTitle, title]);
  useEffect(() => {
    field.current?.focus();
  }, []);

  /** Sends the password: `again` from "Försök igen", whose message and focus stay while it runs, and after a try that fails offline. */
  const send = async (again: boolean) => {
    setBusy(true);
    if (!again) {
      setShown(undefined);
    }
    try {
      await confirm(password);
    } catch (error) {
      const failure = failureOf(error);
      if (failure.kind === "offline") {
        onOffline();
      }
      setShown((now) => messageOf(failure) ?? now);
    }
    setBusy(false);
  };

  /** Sends the password once the field holds one; else says on the field that it is missing. */
  const submit = (again: boolean) => {
    onPress();
    setMissing(password === "");
    if (password === "") {
      setShown(undefined);
      field.current?.focus();
      return;
    }
    void send(again);
  };

  const reason = online ? undefined : t("outside.needs-connection");
  return (
    <form
      noValidate
      aria-label={title}
      aria-describedby={intro}
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit(false);
      }}
    >
      {shown !== undefined && (
        <PageMessage
          message={shown}
          busy={busy}
          disabledReason={reason}
          onRetry={() => {
            submit(true);
          }}
        />
      )}
      <p id={intro}>{t("bankid-view.password-intro")}</p>
      <PasswordField
        label={t("login.password")}
        autoComplete="current-password"
        value={password}
        onChange={setPassword}
        error={missing ? message("login.password-missing") : undefined}
        inputRef={field}
      />
      <Button type="submit" className="h-10 w-full" busy={busy} disabledReason={reason}>
        {t("bankid-view.verify")}
      </Button>
    </form>
  );
}
