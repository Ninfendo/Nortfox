// SPDX-License-Identifier: AGPL-3.0-only

// The recovery screen, /login/recovery (issue #13, W5; plan 2.17;
// docs/design/screens/login.md, section 9), which "Använd
// återställningskod" on the login page opens. A signed-out person whose
// NortFox ID has no personnummer changes the mobile number or the personal
// e-mail address with the e-mail address and the recovery code, through
// useRecoveryCode, one change per call. A new mobile number holds at once,
// and the login page says so. A new e-mail address gets a code of six
// digits mailed there: a second step on the same page takes it, in a second
// call that repeats the address and the recovery code, and then the login
// page says so. The step keeps what the first call sent, in the page's
// memory only, so a field changed while that call ran changes neither the
// text nor the second call. The second step's "Tillbaka" returns to the first with its values kept, but
// the recovery code and the mailed code, which are secrets (rules.md,
// section 3); the first step's "Tillbaka" goes to the login page.
//
// recovery-failed gets one text, for an unknown address and a wrong or used
// code alike; a wrong mailed code, verification-failed at /emailCode, shows
// on its field; email-taken and mail-not-configured show the server's text,
// and 429 too-many-attempts too, in the warning look. A field problem shows
// on its field. When its field has gone meanwhile, since the person chose
// the other change or went back to the first step while the call ran, its
// text shows as the form's message, so no refusal goes unsaid. The recovery
// code is grouped XXXX-XXXX-...-XX when its field
// is left, in any letter case, with or without hyphens or spaces, and the
// calls send it grouped, also when Enter sends the form from the field. A
// text that is no such code, such as one with a character left out, gets
// the page's own text on the field, and no call.
// useRecoveryCode runs with no actor, so it works with a session live too:
// then the page shows its notice in place, with "Logga in", which logs
// that session out first. A change of the session leaves the page as it is
// (router.tsx), with its step and what the person filled in. When the
// app's failed look takes the page away after a change was made, the router
// gives the page its notice back.
// The calls take no key, so "Försök igen" is a new call. It is busy while
// it runs, and keeps its message and focus. It checks the step's fields
// first, as the step's own button does, so a field that the person changed
// or "Tillbaka" cleared since the failure is never sent empty, nor a text
// that is no recovery code or a mailed code with fewer than six digits. Any
// other bad value, such as an address of a bad form, goes to the server,
// whose text shows on the field.
//
// Slice 2g's parts 3 to 5 read this screen: its route, /login/recovery, its
// default export RecoveryPage({ onLand, notice }) and groupedRecoveryCode.
// Keep them stable.

import { message, type Message } from "@nortfox/i18n";
import { Button, RadioGroup, RadioGroupItem } from "@nortfox/ui";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { call, failureOf, type Failure } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import type { Land } from "../app/landing.ts";
import { useOnline } from "../app/online.ts";
import { OutsidePage } from "../app/outside.tsx";
import { useTexts } from "../app/texts.tsx";
import { ChangedInPlace } from "../password-reset/reset-page.tsx";
import { CodeField, EmailField, TextField } from "../shared/fields.tsx";
import { OfflineBar, PageMessage, actionMessage } from "../shared/page-message.tsx";
import { fieldSaid, type Said } from "../shared/said.ts";
import { BackToLogin } from "./forgot-page.tsx";
import type { FormMessage } from "./login-form.tsx";

export interface RecoveryPageProps {
  /** Sends the person on to the login page, with its notice (landing.ts). */
  readonly onLand: Land;
  /** The notice that this page gave and that still waits for the login page, which the router keeps in memory: the page shows it in place. */
  readonly notice?: Message | undefined;
}

/** The fields of the screen, by the pointer of useRecoveryCode's input that each holds. */
type RecoveryField = "identifier" | "recoveryCode" | "mobile" | "email" | "emailCode";

/** The screen's step: the first, or the mailed code's, with what the first call sent, which the second call repeats. */
type Step = { readonly name: "change" } | { readonly name: "emailCode"; readonly sent: { readonly identifier: string; readonly recoveryCode: string; readonly email: string } };

/** The 26 characters of a recovery code, without the spaces and hyphens and in capitals; none for any other text. */
function recoveryCodeOf(text: string): string | undefined {
  const plain = text.replace(/[\s-]/gu, "").toUpperCase();
  return /^[A-Z2-7]{26}$/u.test(plain) ? plain : undefined;
}

/** The recovery code's characters, in groups of four as the profile shows it, once it holds its 26; any other text as it is. */
export function groupedRecoveryCode(text: string): string {
  return recoveryCodeOf(text)?.replace(/(.{4})(?=.)/gu, "$1-") ?? text;
}

export default function RecoveryPage({ onLand, notice }: RecoveryPageProps) {
  const texts = useTexts();
  const { t } = texts;
  const client = useClient();
  const { online, recheck } = useOnline();
  const groupLabel = useId();
  const identifierInput = useRef<HTMLInputElement>(null);
  const recoveryCodeInput = useRef<HTMLInputElement>(null);
  const mobileInput = useRef<HTMLInputElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const emailCodeInput = useRef<HTMLInputElement>(null);
  const inputs: Record<RecoveryField, RefObject<HTMLInputElement | null>> = {
    identifier: identifierInput,
    recoveryCode: recoveryCodeInput,
    mobile: mobileInput,
    email: emailInput,
    emailCode: emailCodeInput,
  };
  const [values, setValues] = useState<Record<RecoveryField, string>>({ identifier: "", recoveryCode: "", mobile: "", email: "", emailCode: "" });
  const [change, setChange] = useState<"mobile" | "email">("mobile");
  const [step, setStep] = useState<Step>({ name: "change" });
  const [errors, setErrors] = useState<Partial<Record<RecoveryField, Said>>>({});
  const [shown, setShown] = useState<FormMessage | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(notice);
  // The step's first field takes focus when the step shows.
  useEffect(() => {
    (step.name === "change" ? identifierInput : emailCodeInput).current?.focus();
  }, [step.name]);

  const value = (field: RecoveryField) => ({
    value: values[field],
    error: errors[field],
    inputRef: inputs[field],
    onChange: (next: string) => {
      setValues((now) => ({ ...now, [field]: next }));
    },
  });

  /** Shows a failure: a field problem on its field, or as the form's message once that field has gone, recovery-failed's one text, and the rest as the form's message. */
  const fail = (failure: Failure) => {
    if (failure.kind === "offline") {
      recheck();
    }
    const code = failure.kind === "refused" ? failure.problem.code : undefined;
    const problems = failure.kind === "refused" ? (failure.problem.errors ?? []) : [];
    const onFields: Partial<Record<RecoveryField, Said>> = {};
    for (const problem of problems) {
      const field = FIELD_OF[problem.pointer];
      if (field !== undefined) {
        onFields[field] = fieldSaid(problem);
      }
    }
    if (code === "verification-failed") {
      onFields.emailCode = message("recovery.email-code-wrong");
    }
    const refused = Object.entries(onFields) as [RecoveryField, Said][];
    const here = refused.filter(([field]) => inputs[field].current !== null);
    if (here[0] !== undefined) {
      setErrors(Object.fromEntries(here));
      setShown(undefined);
      inputs[here[0][0]].current?.focus();
      return;
    }
    // The person chose the other change, or went back to the first step, while the call ran.
    const text = code === "recovery-failed" ? message("recovery.failed") : refused[0]?.[1];
    setShown((now) => (text === undefined ? (actionMessage(failure, message("recovery.not-changed")) ?? now) : { look: "refusal", text }));
  };

  /** Sends the step: `again` from "Försök igen", whose message and focus stay while it runs, and after a try that fails offline. */
  const send = async (again: boolean) => {
    setBusy(true);
    setErrors({});
    if (!again) {
      setShown(undefined);
    }
    // The addresses with no space around them, and the code as its field groups it, also when Enter sent the form before the field was left.
    const identifier = values.identifier.trim();
    const email = values.email.trim();
    const recoveryCode = groupedRecoveryCode(values.recoveryCode);
    const input =
      step.name === "emailCode"
        ? { identifier: step.sent.identifier, recoveryCode: step.sent.recoveryCode, emailCode: values.emailCode }
        : change === "mobile"
          ? { identifier, recoveryCode, mobile: values.mobile }
          : { identifier, recoveryCode, email };
    try {
      await call((options) => client.useRecoveryCode(input, options));
    } catch (thrown) {
      fail(failureOf(thrown));
      setBusy(false);
      return;
    }
    setBusy(false);
    if (step.name === "change" && change === "email") {
      setShown(undefined);
      setStep({ name: "emailCode", sent: { identifier, recoveryCode, email } });
      return;
    }
    const made = step.name === "emailCode" ? message("recovery.email-done") : message("recovery.mobile-done");
    onLand({ path: "/login", notice: made });
    // Signed out, the login page has taken this page's place.
    setDone(made);
  };

  /** The second step's "Tillbaka": the first step, with its values kept but the codes, which are secrets. */
  const back = () => {
    setValues((now) => ({ ...now, recoveryCode: "", emailCode: "" }));
    setErrors({});
    setShown(undefined);
    setStep({ name: "change" });
  };

  /** Sends the step, from its button or, with `again`, from "Försök igen", once its fields hold what they must; else says what is missing, on the fields. */
  const submit = (again: boolean) => {
    const missing: Partial<Record<RecoveryField, Said>> =
      step.name === "emailCode"
        ? values.emailCode.length === 6
          ? {}
          : { emailCode: message("recovery.email-code-missing") }
        : {
            ...(values.identifier.trim() === "" ? { identifier: message("recovery.email-missing") } : {}),
            ...(values.recoveryCode.trim() === "" ? { recoveryCode: message("recovery.code-missing") } : recoveryCodeOf(values.recoveryCode) === undefined ? { recoveryCode: message("recovery.code-form") } : {}),
            ...(change === "mobile" && values.mobile.trim() === "" ? { mobile: message("recovery.new-mobile-missing") } : {}),
            ...(change === "email" && values.email.trim() === "" ? { email: message("recovery.new-email-missing") } : {}),
          };
    const [first] = Object.keys(missing) as RecoveryField[];
    if (first !== undefined) {
      setErrors(missing);
      setShown(undefined);
      inputs[first].current?.focus();
      return;
    }
    void send(again);
  };

  if (done !== undefined) {
    return <ChangedInPlace text={texts.text(done)} />;
  }
  const reason = online ? undefined : t("outside.needs-connection");
  return (
    <OutsidePage>
      <OfflineBar online={online} />
      <h1 className="text-2xl font-semibold">{t("recovery.title")}</h1>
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
        {step.name === "change" ? (
          <>
            <p>{t("recovery.intro")}</p>
            <p className="text-muted-foreground">{t("recovery.lost-app")}</p>
            <EmailField label={t("recovery.email")} {...value("identifier")} />
            <TextField
              label={t("recovery.code")}
              autoComplete="off"
              spellCheck={false}
              {...value("recoveryCode")}
              onBlur={() => {
                setValues((now) => ({ ...now, recoveryCode: groupedRecoveryCode(now.recoveryCode) }));
              }}
            />
            <p id={groupLabel} className="font-medium">
              {t("recovery.what")}
            </p>
            <RadioGroup
              aria-labelledby={groupLabel}
              className="flex flex-col gap-2"
              value={change}
              onValueChange={(chosen) => {
                setChange(chosen === "email" ? "email" : "mobile");
              }}
            >
              {(["mobile", "email"] as const).map((one) => (
                <label key={one} className="flex min-h-10 items-center gap-3">
                  <RadioGroupItem value={one} />
                  <span>{one === "mobile" ? t("recovery.mobile") : t("recovery.personal-email")}</span>
                </label>
              ))}
            </RadioGroup>
            {change === "mobile" ? (
              <TextField label={t("recovery.new-mobile")} type="tel" autoComplete="tel" inputMode="tel" {...value("mobile")} />
            ) : (
              <EmailField label={t("recovery.new-email")} {...value("email")} />
            )}
            <Button type="submit" className="h-10 w-full" busy={busy} disabledReason={reason}>
              {t("recovery.continue")}
            </Button>
          </>
        ) : (
          <>
            <p>{t("recovery.code-sent", { address: step.sent.email })}</p>
            <CodeField label={t("recovery.email-code")} {...value("emailCode")} />
            <Button type="submit" className="h-10 w-full" busy={busy} disabledReason={reason}>
              {t("recovery.verify")}
            </Button>
            <Button type="button" variant="link" onClick={back}>
              {t("recovery.back")}
            </Button>
          </>
        )}
      </form>
      {step.name === "change" && <BackToLogin text={t("recovery.back")} />}
    </OutsidePage>
  );
}

/** The field of each pointer that a field problem of useRecoveryCode names. */
const FIELD_OF: Readonly<Partial<Record<string, RecoveryField>>> = {
  "/identifier": "identifier",
  "/recoveryCode": "recoveryCode",
  "/mobile": "mobile",
  "/email": "email",
  "/emailCode": "emailCode",
};
