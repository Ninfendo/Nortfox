// SPDX-License-Identifier: AGPL-3.0-only

// The reset request, /login/forgot (issue #13, W4; plan 2.17;
// docs/design/screens/login.md, section 8), which "Glömt ditt lösenord?" on
// the login page opens. It asks for the e-mail address and calls
// requestPasswordReset, which answers 202 at once for every address, also
// on an install with no mail. So the form gives way to one text, "Kolla din
// e-post", the same whatever the address, and never tells whether one
// exists (rules.md, section 3). Focus moves to its heading, so it never
// falls to the body. An address of a bad form gets 400 at
// /email, on the field; 429 shows the server's text. The call runs before
// sign-in and takes no key, so "Försök igen" after a failure is a new call,
// and it checks the field first, as "Skicka" does: an empty one shows its
// text, and nothing is sent.
// While the browser is offline the page's bar shows, over the answer too.

import { message } from "@nortfox/i18n";
import { Button } from "@nortfox/ui";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { call, failureOf } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { useOnline } from "../app/online.ts";
import { OutsidePage } from "../app/outside.tsx";
import { useTexts } from "../app/texts.tsx";
import type { FormMessage } from "./login-form.tsx";
import { EmailField } from "../shared/fields.tsx";
import { FocusedHeading } from "../shared/focused-heading.tsx";
import { OfflineBar, PageMessage, actionMessage } from "../shared/page-message.tsx";
import { fieldSaid, type Said } from "../shared/said.ts";

/** The link back to the login page. */
export function BackToLogin({ text }: { readonly text: string }) {
  return (
    <Link to="/login" className="self-start text-link underline-offset-4 hover:underline">
      {text}
    </Link>
  );
}

export default function ForgotPage() {
  const { t } = useTexts();
  const client = useClient();
  const { online, recheck } = useOnline();
  const input = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<Said | undefined>(undefined);
  const [shown, setShown] = useState<FormMessage | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  useEffect(() => {
    input.current?.focus();
  }, []);

  /** Sends the address: `again` from "Försök igen", whose message and focus stay while it runs, and after a try that fails offline. */
  const send = async (again: boolean) => {
    setBusy(true);
    setError(undefined);
    if (!again) {
      setShown(undefined);
    }
    try {
      await call((options) => client.requestPasswordReset({ email: email.trim() }, options));
      setSent(true);
    } catch (thrown) {
      const failure = failureOf(thrown);
      if (failure.kind === "offline") {
        recheck();
      }
      const onField = failure.kind === "refused" ? failure.problem.errors?.find((problem) => problem.pointer === "/email") : undefined;
      if (onField !== undefined) {
        setError(fieldSaid(onField));
        setShown(undefined);
        input.current?.focus();
      } else {
        setShown((now) => actionMessage(failure, message("forgot.not-sent")) ?? now);
      }
    } finally {
      setBusy(false);
    }
  };

  /** Sends the form, from "Skicka" or, with `again`, from "Försök igen", once its field holds an address; else says what is missing, on the field. */
  const submit = (again: boolean) => {
    if (email.trim() === "") {
      setError(message("forgot.email-missing"));
      setShown(undefined);
      input.current?.focus();
      return;
    }
    void send(again);
  };

  if (sent) {
    return (
      <OutsidePage>
        <OfflineBar online={online} />
        <FocusedHeading level={1} text={t("forgot.check-title")} />
        <p role="status">{t("forgot.check-text")}</p>
        <BackToLogin text={t("forgot.back")} />
      </OutsidePage>
    );
  }
  const reason = online ? undefined : t("outside.needs-connection");
  return (
    <OutsidePage>
      <OfflineBar online={online} />
      <h1 className="text-2xl font-semibold">{t("forgot.title")}</h1>
      <p>{t("forgot.intro")}</p>
      <form
        noValidate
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
        <EmailField label={t("forgot.email")} value={email} onChange={setEmail} error={error} inputRef={input} />
        <Button type="submit" className="h-10 w-full" busy={busy} disabledReason={reason}>
          {t("forgot.send")}
        </Button>
      </form>
      <BackToLogin text={t("forgot.back")} />
    </OutsidePage>
  );
}
