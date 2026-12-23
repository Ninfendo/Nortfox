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
// second session. The consent and invitation pages of slice 2d's part 6 use
// this form too.

import { Button, Field, FieldError, FieldLabel, Input } from "@nortfox/ui";
import type { Translator } from "@nortfox/i18n";
import { CircleAlert, Clock, Eye, EyeOff } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode, type SubmitEvent } from "react";
import { call, failureOf, type Failure } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { ServerFailed } from "../app/failure.tsx";
import { useTexts } from "../app/texts.tsx";

/** A message at the top of the form: a refusal, a refusal that asks to wait, or the server's failure. */
export type FormMessage =
  | { readonly look: "refusal" | "warning"; readonly text: string }
  | { readonly look: "server"; readonly text: string; readonly errorId?: string | undefined };

/** The message of a failure, or none: a 401 has signed the page out, and offline shows the page's bar. */
export function messageOf(failure: Failure, { t }: Translator): FormMessage | undefined {
  switch (failure.kind) {
    case "signed-out":
    case "offline":
      return undefined;
    case "not-allowed":
      return { look: "refusal", text: failure.problem.detail };
    case "refused":
      return { look: failure.status === 429 || failure.status === 503 ? "warning" : "refusal", text: failure.problem.detail };
    case "server-failed":
      return { look: "server", text: t("outside.server-failed"), errorId: failure.errorId };
    case "timeout":
      return { look: "server", text: t("outside.timeout") };
  }
}

/** The fields of the form, by the pointer of the operation's input that each holds. */
type FieldName = "identifier" | "password" | "code";

type Step = { readonly name: "password" } | { readonly name: "code"; readonly challenge: string };

/** Where focus goes next. */
type Focus = FieldName | "message";

export interface LoginFormProps {
  /** The text of a refusal that came back to the page by its code, shown when the form shows. */
  readonly refusal?: string | undefined;
  readonly online: boolean;
  /** The browser has its session: the page reads it, and the form stays busy until it has, so a click meanwhile sends nothing. */
  readonly onSignedIn: () => Promise<void>;
  /** A call failed while the browser says it is offline. */
  readonly onOffline: () => void;
}

export function LoginForm({ refusal, online, onSignedIn, onOffline }: LoginFormProps) {
  const texts = useTexts();
  const { t } = texts;
  const client = useClient();
  const id = useId();
  const [step, setStep] = useState<Step>({ name: "password" });
  const [values, setValues] = useState<Record<FieldName, string>>({ identifier: "", password: "", code: "" });
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [message, setMessage] = useState<FormMessage | undefined>(refusal === undefined ? undefined : { look: "refusal", text: refusal });
  const [focus, setFocus] = useState<{ readonly on: Focus }>({ on: refusal === undefined ? "identifier" : "message" });
  const targets = useRef<Partial<Record<Focus, HTMLElement | null>>>({});

  useEffect(() => {
    targets.current[focus.on]?.focus();
  }, [focus]);

  const fields: readonly FieldName[] = step.name === "password" ? ["identifier", "password"] : ["code"];

  /** Shows a failure: each field problem of a field of the step on its field, and the rest as the form's message. */
  const fail = (failure: Failure) => {
    if (failure.kind === "offline") {
      onOffline();
    }
    const problems = failure.kind === "refused" ? (failure.problem.errors ?? []) : [];
    const onFields = problems.filter((problem) => (fields as readonly string[]).includes(problem.pointer.slice(1)));
    if (onFields.length > 0) {
      setErrors(Object.fromEntries(onFields.map((problem) => [problem.pointer.slice(1), problem.detail])));
      setFocus({ on: onFields[0]?.pointer.slice(1) as FieldName });
      return;
    }
    const shownMessage = messageOf(failure, texts);
    setMessage(shownMessage);
    if (shownMessage !== undefined) {
      setFocus({ on: "message" });
    }
  };

  const send = async () => {
    setErrors({});
    setMessage(undefined);
    setBusy(true);
    try {
      if (step.name === "password") {
        const answer = await call((options) => client.loginWithPassword({ identifier: values.identifier, password: values.password }, options));
        // totp-required comes with its challenge; signed-in, on a known device, with none.
        if (answer.challenge !== undefined) {
          setStep({ name: "code", challenge: answer.challenge });
          setFocus({ on: "code" });
          return;
        }
      } else {
        await call((options) => client.verifyTotp({ challenge: step.challenge, code: values.code }, options));
      }
      await onSignedIn();
    } catch (error) {
      fail(failureOf(error));
    } finally {
      setBusy(false);
    }
  };

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    // A busy button, and one that needs a connection, takes no click and
    // no Enter in a field: packages/ui's Button stops both (the tests send each).
    if (step.name === "password") {
      const missing: Partial<Record<FieldName, string>> = {
        ...(values.identifier === "" ? { identifier: t("login.identifier-missing") } : {}),
        ...(values.password === "" ? { password: t("login.password-missing") } : {}),
      };
      const [first] = Object.keys(missing) as FieldName[];
      if (first !== undefined) {
        setErrors(missing);
        setMessage(undefined);
        setFocus({ on: first });
        return;
      }
    }
    void send();
  };

  const back = () => {
    setStep({ name: "password" });
    setValues({ ...values, password: "", code: "" });
    setErrors({});
    setMessage(undefined);
    setFocus({ on: "identifier" });
  };

  /** One field: its label, its input and its error. */
  const field = (name: FieldName, label: string, input: { readonly type?: string; readonly autoComplete: string; readonly inputMode?: "numeric" }, after?: ReactNode) => {
    const error = errors[name];
    return (
      <Field data-invalid={error !== undefined}>
        <FieldLabel htmlFor={`${id}-${name}`}>{label}</FieldLabel>
        <div className="relative">
          <Input
            ref={(element: HTMLInputElement | null) => {
              targets.current[name] = element;
            }}
            id={`${id}-${name}`}
            name={name}
            className={name === "code" ? "h-10 font-num tabular-nums tracking-wider" : "h-10"}
            type={input.type}
            autoComplete={input.autoComplete}
            inputMode={input.inputMode}
            value={values[name]}
            aria-invalid={error !== undefined}
            aria-describedby={error === undefined ? undefined : `${id}-${name}-error`}
            onChange={(event) => {
              // The one-time code keeps its first six digits: a paste of "123 456" gives 123456 (rules.md section 3).
              setValues({ ...values, [name]: name === "code" ? event.target.value.replace(/\D/g, "").slice(0, 6) : event.target.value });
            }}
          />
          {after}
        </div>
        <FieldError id={`${id}-${name}-error`}>{error}</FieldError>
      </Field>
    );
  };

  const reason = online ? undefined : t("outside.needs-connection");
  const messageRef = (element: HTMLElement | null) => {
    targets.current.message = element;
  };

  return (
    <form noValidate className="flex flex-col gap-4" onSubmit={submit}>
      {message?.look === "server" && (
        <ServerFailed ref={messageRef} text={message.text} errorId={message.errorId} inForm disabledReason={reason} onRetry={() => void send()} />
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
              : "flex items-start gap-2 rounded-lg bg-[var(--destructive-tint)] p-3 text-[var(--destructive-ink)]"
          }
        >
          {message.look === "warning" ? <Clock aria-hidden className="mt-0.5 size-4 shrink-0" /> : <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />}
          <span>{message.text}</span>
        </div>
      )}
      {step.name === "password" ? (
        <>
          {field("identifier", t("login.identifier"), { autoComplete: "username" })}
          {field(
            "password",
            t("login.password"),
            { type: shown ? "text" : "password", autoComplete: "current-password" },
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="absolute top-1/2 right-1 -translate-y-1/2"
              aria-label={t("login.show-password")}
              aria-pressed={shown}
              onClick={() => {
                setShown(!shown);
              }}
            >
              {shown ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
            </Button>,
          )}
        </>
      ) : (
        <>
          <p>{t("login.code-intro")}</p>
          {field("code", t("login.code"), { autoComplete: "one-time-code", inputMode: "numeric" })}
        </>
      )}
      <Button type="submit" className="h-10 w-full" busy={busy} disabledReason={reason}>
        {t("login.submit")}
      </Button>
      {step.name === "code" && (
        <Button type="button" variant="link" onClick={back}>
          {t("login.back")}
        </Button>
      )}
    </form>
  );
}
