// SPDX-License-Identifier: AGPL-3.0-only

// The reset page, /password-reset/<token> (issue #13, W4; plan 2.17;
// docs/design/screens/login.md, section 8), which the reset mail links to.
// It reads the token from its address into memory, and takes a new
// password with its hint; "Verifiera" calls resetPassword with the token
// and the password, and "Tillbaka" goes to the login page. The link works
// once, so nothing checks it on load: reset-link-invalid, whose pointer
// /token names no field of the page, gives way to the page's one text,
// with "Be om en ny länk" to the reset request; focus moves to the text
// (login.md, section 1). A bad password gets 400 at /newPassword, on its
// field; 429 shows the server's text. The call takes
// no key, so after a lost answer "Försök igen" is a new call, which gets
// that one text. It is busy while it runs, and keeps its message and focus.
// It checks the field first, as "Verifiera" does: an empty one shows its
// text, and nothing is sent.
// While the browser is offline the page's bar shows, over that one text too.
//
// The new password ends every session of the person and forgets every
// known device. After it, the login page shows "Ditt lösenord är ändrat.
// Logga in med det nya lösenordet." (landing.ts). When the browser had a
// session, the page reads it: the reset ended it when it was the person's
// own, and the login page follows; another person's lives on, and the page
// shows the notice in place, with "Logga in", which logs that session out
// first, since the signed-in routes have no login page. Focus moves to the
// notice, which takes the form's place. Offline, the page's bar shows over
// the notice, and "Logga in" needs a connection (shared/sign-in-again.tsx).
// A change of the session leaves the page as it is (router.tsx), so the
// session that counts is the one that is live when the reset answers. When
// the read after it fails, the app's failed look takes the page away, and
// the router gives the page its notice back: the form of a used link never
// shows again.

import type { Session } from "@nortfox/client";
import { message, type Message } from "@nortfox/i18n";
import { Button, buttonVariants } from "@nortfox/ui";
import { CircleCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { call, failureOf } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import type { Land } from "../app/landing.ts";
import { useOnline } from "../app/online.ts";
import { OutsidePage } from "../app/outside.tsx";
import { useSession } from "../app/session.tsx";
import { useTexts } from "../app/texts.tsx";
import type { FormMessage } from "../login/login-form.tsx";
import { PasswordField } from "../shared/fields.tsx";
import { OfflineBar, PageMessage, PageRefusal, actionMessage } from "../shared/page-message.tsx";
import { fieldSaid, type Said } from "../shared/said.ts";
import { SignInAgain } from "../shared/sign-in-again.tsx";

export interface ResetPageProps {
  /** The browser's session, or none. */
  readonly session?: Session | undefined;
  /** Sends the person on to the login page, with its notice (landing.ts). */
  readonly onLand: Land;
  /** The notice that this page gave and that still waits for the login page, which the router keeps in memory: the page shows it in place. */
  readonly notice?: Message | undefined;
}

export default function ResetPage({ session, onLand, notice }: ResetPageProps) {
  const { t } = useTexts();
  const client = useClient();
  const { read } = useSession();
  const params = useParams();
  const { online, recheck } = useOnline();
  // The route always names it; String() writes the impossible absence as a token that the server does not know.
  const [token] = useState(() => String(params["token"]));
  const input = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<Said | undefined>(undefined);
  const [shown, setShown] = useState<FormMessage | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<"gone" | "changed" | undefined>(notice === undefined ? undefined : "changed");
  // The session as last rendered, which may have changed while the reset ran.
  const live = useRef(session);
  useEffect(() => {
    live.current = session;
  }, [session]);
  useEffect(() => {
    input.current?.focus();
  }, []);

  /** Sends the password: `again` from "Försök igen", whose message and focus stay while it runs, and after a try that fails offline. */
  const send = async (again: boolean) => {
    setBusy(true);
    setError(undefined);
    if (!again) {
      setShown(undefined);
    }
    try {
      await call((options) => client.resetPassword({ token, newPassword: password }, options));
    } catch (thrown) {
      const failure = failureOf(thrown);
      // A token of another form is a link that does not work too: the server refuses it at /token, which no field holds.
      if (failure.kind === "refused" && (failure.problem.code === "reset-link-invalid" || (failure.problem.errors ?? []).some((problem) => problem.pointer === "/token"))) {
        setOutcome("gone");
      } else {
        if (failure.kind === "offline") {
          recheck();
        }
        const onField = failure.kind === "refused" ? failure.problem.errors?.find((problem) => problem.pointer === "/newPassword") : undefined;
        if (onField !== undefined) {
          setError(fieldSaid(onField));
          setShown(undefined);
          input.current?.focus();
        } else {
          setShown((now) => actionMessage(failure, message("reset.not-changed")) ?? now);
        }
      }
      setBusy(false);
      return;
    }
    onLand({ path: "/login", notice: message("reset.done") });
    if (live.current !== undefined) {
      // The reset ended this browser's session when it was the person's own: the read finds it ended, and the login page follows.
      await read();
    }
    // Signed out, the login page has taken this page's place.
    setOutcome("changed");
  };

  /** Sends the form, from "Verifiera" or, with `again`, from "Försök igen", once its field holds a password; else says what is missing, on the field. */
  const submit = (again: boolean) => {
    if (password === "") {
      setError(message("reset.password-missing"));
      setShown(undefined);
      input.current?.focus();
      return;
    }
    void send(again);
  };

  if (outcome === "gone") {
    return (
      <OutsidePage>
        <OfflineBar online={online} />
        <h1 className="text-2xl font-semibold">{t("reset.title")}</h1>
        <PageRefusal text={message("reset.link-invalid")} />
        <Link to="/login/forgot" className={buttonVariants({ variant: "default", className: "h-10 w-full" })}>
          {t("reset.ask-again")}
        </Link>
      </OutsidePage>
    );
  }
  if (outcome === "changed") {
    return <ChangedInPlace text={t("reset.done")} />;
  }
  const reason = online ? undefined : t("outside.needs-connection");
  return (
    <OutsidePage>
      <OfflineBar online={online} />
      <h1 className="text-2xl font-semibold">{t("reset.title")}</h1>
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
        <PasswordField label={t("reset.new-password")} value={password} onChange={setPassword} autoComplete="new-password" hint={t("invitation.password-hint")} error={error} inputRef={input} />
        <div className="flex flex-col gap-3 min-[600px]:flex-row min-[600px]:justify-end">
          <Link to="/login" className={buttonVariants({ variant: "outline", className: "h-10" })}>
            {t("reset.back")}
          </Link>
          <Button type="submit" className="h-10" busy={busy} disabledReason={reason}>
            {t("reset.verify")}
          </Button>
        </div>
      </form>
    </OutsidePage>
  );
}

/**
 * The notice of a change made while another person's session lives on, in
 * place of the login page, which the signed-in routes do not have: "Logga
 * in" logs that session out with a key, and the login page follows with
 * the notice. Focus moves to the notice, which takes the form's place.
 * Offline, the page's bar shows over it, and "Logga in" needs a
 * connection. The recovery screen shows it too.
 */
export function ChangedInPlace({ text }: { readonly text: string }) {
  const { online, recheck } = useOnline();
  const own = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    own.current?.focus();
  }, []);
  return (
    <OutsidePage>
      <OfflineBar online={online} />
      <p ref={own} role="status" tabIndex={-1} className="flex items-start gap-2 rounded-lg bg-ok-tint p-3 text-ok-ink">
        <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>{text}</span>
      </p>
      <SignInAgain logsOut online={online} onOffline={recheck} />
    </OutsidePage>
  );
}
