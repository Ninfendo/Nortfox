// SPDX-License-Identifier: AGPL-3.0-only

// The login form (docs/design/screens/login.md, section 3; plan 2.4): the
// password, then, after totp-required, the six digits of the authenticator
// app on the same form, with the challenge in memory only. "Logga in" is the
// one primary of each step. A refusal shows on its field when its pointer
// names one of the step's fields, and otherwise as one message at the top
// of the form, with the server's text, and focus moves to it: 429 and 503 in
// the warning look, the server failed with what did not happen, "Försök
// igen" and "Kopiera fel-ID". A refusal that came back to the page by its
// code, such as an OIDC sign-in's, shows the same way when the page loads.
// "Logga in" is busy from the call until the page has read the session that
// the sign-in gave, so a second click sends no used challenge and makes no
// second session. Both buttons check the step's fields first: an empty one,
// or a code of fewer than six digits, shows its text and takes focus, and
// nothing is sent. "Försök igen" is busy while it runs, and keeps its
// message and the focus until the answer comes, also when that try fails
// offline. Once it has signed the person in, the message would be untrue:
// it goes, and its focus goes to "Logga in", which is busy still.
//
// The consent and invitation pages of slice 2d's part 6 use this form too.
// On the consent page each password attempt carries the
// authorization request's id in loginWithPassword's body, so the sign-in
// names the client, a failed one too (plan D3); the TOTP step sends only
// the challenge and the code, since the challenge keeps the id. The login
// page and the consent page show the links "Glömt ditt lösenord?" and
// "Använd återställningskod" under the password step (login.md, section 3).
// The form takes focus to its first field as it mounts, but on the
// invitation page, where it shows when a radio is chosen and focus stays on
// the radio (login.md, section 7). An Enter that is held down since the press
// that brought the form sends nothing (shared/held-enter.ts). A page whose
// own call follows the sign-in, as the invitation page's acceptance does, or
// runs beside the form, as its new NortFox ID does, can keep "Logga in" and "Försök igen"
// busy while that call runs, also when the form shows anew meanwhile, so no
// second sign-in starts. Such a page can also hear when an attempt starts
// and ends (onBusy), so what it does beside the form waits for it. The form
// keeps its message and its errors with no language (shared/said.ts), since
// the invitation page shows it also while the page's language changes.

import { Button } from "@nortfox/ui";
import { message as textOf, type Message } from "@nortfox/i18n";
import { CircleAlert, Clock } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { call, failureOf, type Failure } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { ServerFailed } from "../app/failure.tsx";
import { useTexts } from "../app/texts.tsx";
import { CodeField, PasswordField, TextField } from "../shared/fields.tsx";
import { ignoreHeldEnter } from "../shared/held-enter.ts";
import { fieldSaid, refusalSaid, wordsOf, type Said } from "../shared/said.ts";

/** A message at the top of the form: a refusal, a refusal that asks to wait, or the server's failure. */
export type FormMessage =
  | { readonly look: "refusal" | "warning"; readonly text: Said }
  | { readonly look: "server"; readonly text: Said; readonly errorId?: string | undefined };

/** The message of a failure, or none: a 401 has signed the page out, and offline shows the page's bar. */
export function messageOf(failure: Failure): FormMessage | undefined {
  switch (failure.kind) {
    case "signed-out":
    case "offline":
      return undefined;
    case "not-allowed":
      return { look: "refusal", text: refusalSaid(failure.problem) };
    case "refused":
      return { look: failure.status === 429 || failure.status === 503 ? "warning" : "refusal", text: refusalSaid(failure.problem) };
    case "server-failed":
      return { look: "server", text: textOf("outside.server-failed"), errorId: failure.errorId };
    case "timeout":
      return { look: "server", text: textOf("outside.timeout") };
  }
}

/** The fields of the form, by the pointer of the operation's input that each holds. */
type FieldName = "identifier" | "password" | "code";
/** What else of it takes focus: its message, and "Logga in". */
type Target = FieldName | "message" | "submit";

type Step = { readonly name: "password" } | { readonly name: "code"; readonly challenge: string };

/** Where focus goes next; none until something moves it, when the form takes no focus as it mounts. */
type Focus = Target | undefined;

export interface LoginFormProps {
  /** The text of a refusal that came back to the page by its code, shown when the form shows. */
  readonly refusal?: Message | undefined;
  readonly online: boolean;
  /** The browser has its session: the page reads it, and the form stays busy until it has, so a click meanwhile sends nothing. */
  readonly onSignedIn: () => Promise<void>;
  /** A call failed while the browser says it is offline. */
  readonly onOffline: () => void;
  /**
   * The id of the client's authorization request, on the consent page:
   * each password attempt sends it as authorizationRequestId (plan D3).
   */
  readonly requestId?: string | undefined;
  /** Whether the password step shows the links to the reset request and the recovery screen under "Logga in". */
  readonly links?: boolean | undefined;
  /** Whether the form takes focus as it mounts, to its first field or to the refusal it shows; true by default. */
  readonly takesFocus?: boolean | undefined;
  /** The page's own call runs, after the sign-in or beside the form: "Logga in" and "Försök igen" are busy, and take no click and no Enter, also when the form shows anew meanwhile. */
  readonly busy?: boolean | undefined;
  /** An attempt starts (true) and has ended (false), for a page that holds other calls meanwhile. */
  readonly onBusy?: ((busy: boolean) => void) | undefined;
}

export function LoginForm({ refusal, online, onSignedIn, onOffline, requestId, links = false, takesFocus = true, busy: pageBusy = false, onBusy }: LoginFormProps) {
  const texts = useTexts();
  const { t } = texts;
  const client = useClient();
  const [step, setStep] = useState<Step>({ name: "password" });
  const [values, setValues] = useState<Record<FieldName, string>>({ identifier: "", password: "", code: "" });
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<FieldName, Said>>>({});
  const [message, setMessage] = useState<FormMessage | undefined>(refusal === undefined ? undefined : { look: "refusal", text: refusal });
  const [focus, setFocus] = useState<{ readonly on: Focus }>({ on: takesFocus ? (refusal === undefined ? "identifier" : "message") : undefined });
  const targets = useRef<Partial<Record<Target, HTMLElement | null>>>({});

  useEffect(() => {
    if (focus.on !== undefined) {
      targets.current[focus.on]?.focus();
    }
  }, [focus]);

  const fields: readonly FieldName[] = step.name === "password" ? ["identifier", "password"] : ["code"];

  /** Shows a failure: each field problem of a field of the step on its field, and the rest as the form's message. One that has none leaves the message that "Försök igen" kept. */
  const fail = (failure: Failure) => {
    if (failure.kind === "offline") {
      onOffline();
    }
    const problems = failure.kind === "refused" ? (failure.problem.errors ?? []) : [];
    const onFields = problems.filter((problem) => (fields as readonly string[]).includes(problem.pointer.slice(1)));
    if (onFields.length > 0) {
      setErrors(Object.fromEntries(onFields.map((problem) => [problem.pointer.slice(1), fieldSaid(problem)])));
      setMessage(undefined);
      setFocus({ on: onFields[0]?.pointer.slice(1) as FieldName });
      return;
    }
    const shownMessage = messageOf(failure);
    if (shownMessage !== undefined) {
      setMessage(shownMessage);
      setFocus({ on: "message" });
    }
  };

  /** Sends the step: `again` from "Försök igen", whose message and focus stay while it runs. */
  const send = async (again: boolean) => {
    setErrors({});
    if (!again) {
      setMessage(undefined);
    }
    setBusy(true);
    onBusy?.(true);
    try {
      if (step.name === "password") {
        const answer = await call((options) => client.loginWithPassword({ identifier: values.identifier, password: values.password, ...(requestId === undefined ? {} : { authorizationRequestId: requestId }) }, options), { signsIn: ({ challenge }) => challenge === undefined });
        // totp-required comes with its challenge; signed-in, on a known device, with none.
        if (answer.challenge !== undefined) {
          setMessage(undefined);
          setStep({ name: "code", challenge: answer.challenge });
          setFocus({ on: "code" });
          return;
        }
      } else {
        await call((options) => client.verifyTotp({ challenge: step.challenge, code: values.code }, options), { signsIn: () => true });
      }
      // The person is signed in, while the page reads the session or makes its own call: no message says otherwise. The focus of one that goes stays in the form.
      if (targets.current.message?.contains(document.activeElement) === true) {
        setFocus({ on: "submit" });
      }
      setMessage(undefined);
      await onSignedIn();
    } catch (error) {
      fail(failureOf(error));
    } finally {
      setBusy(false);
      onBusy?.(false);
    }
  };

  /**
   * Sends the step, from "Logga in" or, with `again`, from "Försök igen",
   * once its fields hold what they must; else says what is missing, on the
   * fields. A busy button, and one that needs a connection, takes no click
   * and no Enter in a field: packages/ui's Button stops both (the tests
   * send each).
   */
  const submit = (again: boolean) => {
    const missing: Partial<Record<FieldName, Said>> =
      step.name === "password"
        ? {
            ...(values.identifier.trim() === "" ? { identifier: textOf("login.identifier-missing") } : {}),
            ...(values.password === "" ? { password: textOf("login.password-missing") } : {}),
          }
        : values.code.length === 6
          ? {}
          : { code: textOf("recovery.email-code-missing") };
    const [first] = Object.keys(missing) as FieldName[];
    if (first !== undefined) {
      setErrors(missing);
      setMessage(undefined);
      setFocus({ on: first });
      return;
    }
    void send(again);
  };

  const back = () => {
    setStep({ name: "password" });
    setValues({ ...values, password: "", code: "" });
    setErrors({});
    setMessage(undefined);
    setFocus({ on: "identifier" });
  };

  /** What each field of shared/fields.tsx takes: its name, its value, its error, and the element that takes focus. */
  const field = (name: FieldName) => ({
    name,
    value: values[name],
    error: errors[name],
    inputRef: (element: HTMLInputElement | null) => {
      targets.current[name] = element;
    },
    onChange: (value: string) => {
      setValues((now) => ({ ...now, [name]: value }));
    },
  });

  const reason = online ? undefined : t("outside.needs-connection");
  const messageRef = (element: HTMLElement | null) => {
    targets.current.message = element;
  };

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onKeyDown={ignoreHeldEnter}
      onSubmit={(event) => {
        event.preventDefault();
        submit(false);
      }}
    >
      {message?.look === "server" && (
        <ServerFailed
          ref={messageRef}
          text={wordsOf(message.text, texts)}
          errorId={message.errorId}
          inForm
          busy={busy || pageBusy}
          disabledReason={reason}
          onRetry={() => {
            submit(true);
          }}
        />
      )}
      {message !== undefined && message.look !== "server" && (
        <div
          ref={messageRef}
          role="alert"
          tabIndex={-1}
          data-look={message.look}
          className={
            message.look === "warning"
              ? "flex items-start gap-2 rounded-lg bg-warning-tint p-3 text-warning-ink"
              : "flex items-start gap-2 rounded-lg bg-destructive-tint p-3 text-destructive-ink"
          }
        >
          {message.look === "warning" ? <Clock aria-hidden className="mt-0.5 size-4 shrink-0" /> : <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />}
          <span>{wordsOf(message.text, texts)}</span>
        </div>
      )}
      {step.name === "password" ? (
        <>
          <TextField label={t("login.identifier")} autoComplete="username" {...field("identifier")} />
          <PasswordField label={t("login.password")} autoComplete="current-password" {...field("password")} />
        </>
      ) : (
        <>
          <p>{t("login.code-intro")}</p>
          <CodeField label={t("login.code")} {...field("code")} />
        </>
      )}
      <Button
        ref={(element: HTMLElement | null) => {
          targets.current.submit = element;
        }}
        type="submit"
        className="h-10 w-full"
        busy={busy || pageBusy}
        disabledReason={reason}
      >
        {t("login.submit")}
      </Button>
      {step.name === "code" && (
        <Button type="button" variant="link" onClick={back}>
          {t("login.back")}
        </Button>
      )}
      {step.name === "password" && links && (
        <p className="flex flex-col items-start gap-2">
          <Link to="/login/forgot" className="text-link underline-offset-4 hover:underline">
            {t("login.forgot")}
          </Link>
          <Link to="/login/recovery" className="text-link underline-offset-4 hover:underline">
            {t("login.use-recovery-code")}
          </Link>
        </p>
      )}
    </form>
  );
}
