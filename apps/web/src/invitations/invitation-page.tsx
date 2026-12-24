// SPDX-License-Identifier: AGPL-3.0-only

// The invitation page, /invitations/<token> (issue #13, W3; plan 2.17;
// docs/design/screens/login.md, section 7), which every invitation's mail
// links to. It reads the token from its address into memory, and reads the
// invitation with getInvitation: the company, who sent it, the name and the
// address it went to. With a session live, who is signed in comes before
// the choice. "Hur vill du gå med?" is a radio group of two cards.
//
// "Skapa ett nytt NortFox ID" takes the name and a password, and
// acceptInvitation makes the identity with the invitation's address. Its
// TOTP secret shows once, as a QR code that the page draws (shared/
// qr-code.tsx) and as text in groups of four, with "Kopiera"; then "Logga
// in" leads to the login page. With another person's session live, "Logga
// in" logs that session out first, since the signed-in routes have no login
// page (shared/sign-in-again.tsx); offline, that logout needs a connection.
// The router keeps the secret in memory while its address shows (secret,
// onSecret): a change of the session, such as another tab's logout or
// sign-in, mounts the page anew, and the page shows the secret again from
// there, not the used link. acceptInvitation takes no key, so a lost answer
// cannot be read again: "Försök igen" is a new call, which then gets the
// dead link's text.
//
// "Koppla ihop med befintligt NortFox ID" signs the person in on the page,
// with the password and the code only: another sign-in would leave the page
// and lose the token. It does so also with a session live, so the
// invitation goes to the NortFox ID that signed in here, never to a session
// that the page did not make. The page accepts first, and only then tells
// the session of the sign-in, which mounts the routes anew: so it keeps its
// token and its step. Then the company picker shows "Du är nu med i
// {företag}." (landing.ts). A failure of the acceptance after the sign-in
// shows on the page, and its "Försök igen" accepts again with the session
// that the page made; "Logga in" is busy meanwhile, so no second sign-in
// starts. The form takes no focus as it shows: focus stays on the radio,
// whose arrows move between the two ways (login.md, section 7).
//
// invitation-link-invalid gets one text whatever its cause, and so does a
// token of another form, under the page's heading: "Inbjudan" when the
// page could not read the invitation, its own heading once it has. Focus
// starts on the heading as the page loads, and moves to the text when an
// action brought it (login.md, sections 1 and 7). A read that failed
// offline shows the page's bar, and runs again once the browser is back.
// Once the page's own sign-in has replaced another person's session, the
// page no longer names that person.
// already-member and email-taken come with no pointer, so they show as the
// form's own message, with the server's text; a field problem of the new
// identity shows on its field. The token, the challenge and the URI stay in
// memory, in no storage, history state or log.

import type { Invitation, Session } from "@nortfox/client";
import { message } from "@nortfox/i18n";
import { Button, RadioGroup, RadioGroupItem } from "@nortfox/ui";
import { useEffect, useId, useRef, useState, type ReactElement, type SubmitEvent } from "react";
import { useParams } from "react-router";
import { call, failureOf, type Failure } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import type { Land } from "../app/landing.ts";
import { useOnline } from "../app/online.ts";
import { OutsidePage } from "../app/outside.tsx";
import { useSession } from "../app/session.tsx";
import { LoginForm, type FormMessage } from "../login/login-form.tsx";
import { PasswordField, TextField } from "../shared/fields.tsx";
import { FocusedHeading } from "../shared/focused-heading.tsx";
import { OfflineBar, PageMessage, PageRefusal, actionMessage } from "../shared/page-message.tsx";
import { QrCode } from "../shared/qr-code.tsx";
import { SignInAgain } from "../shared/sign-in-again.tsx";
import { SignedInAs } from "../shared/signed-in-as.tsx";
import { texts } from "../texts.ts";

export interface InvitationPageProps {
  /** The browser's session, or none. */
  readonly session?: Session | undefined;
  /** Sends the person on to the next page, with its notice (landing.ts). */
  readonly onLand: Land;
  /** The new NortFox ID's otpauth URI while its address shows, which the router keeps in memory: the page shows it in place of the invitation. */
  readonly secret?: string | undefined;
  /** The page shows a new NortFox ID's secret: the router keeps it in memory until the person leaves the address. */
  readonly onSecret: (uri: string) => void;
}

/** The invitation as the page reads it. */
type Read = { readonly status: "loading" } | { readonly status: "shown"; readonly invitation: Invitation } | { readonly status: "failed"; readonly failure: Failure } | { readonly status: "gone" };

/**
 * Whether a failure says that the link does not work, whatever the cause:
 * invitation-link-invalid, or a token of another form, which the server
 * refuses as a field problem at /token, which no field of the page holds.
 */
function isGone(failure: Failure): boolean {
  return failure.kind === "refused" && (failure.problem.code === "invitation-link-invalid" || (failure.problem.errors ?? []).some((problem) => problem.pointer === "/token"));
}

export default function InvitationPage({ session, onLand, secret, onSecret }: InvitationPageProps): ReactElement {
  // A change of the session mounts the page anew: the secret that it showed stays, and the used link is not read again.
  return secret === undefined ? <InvitationRead session={session} onLand={onLand} onSecret={onSecret} /> : <SecretShownOnce uri={secret} signedIn={session !== undefined} onLand={onLand} />;
}

/** The invitation, read with the token of the address. */
function InvitationRead({ session, onLand, onSecret }: Omit<InvitationPageProps, "secret">) {
  const { t } = texts;
  const client = useClient();
  const params = useParams();
  const { online, recheck } = useOnline();
  // Read once as the page shows, into memory: the address keeps it, so the page reads it again when it shows again.
  // The route always names it; String() writes the impossible absence as a token that the server does not know.
  const [token] = useState(() => String(params["token"]));
  const [read, setRead] = useState<Read>({ status: "loading" });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    call((options) => client.getInvitation({ token }, options), { signal: controller.signal }).then(
      (invitation) => {
        setRead({ status: "shown", invitation });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          const failure = failureOf(error);
          if (failure.kind === "offline") {
            recheck();
          }
          setRead(isGone(failure) ? { status: "gone" } : { status: "failed", failure });
        }
      },
    );
    return () => {
      controller.abort();
    };
  }, [client, token, tries, recheck]);
  // A read that failed offline runs again once the browser is back: the bar goes by itself (rules.md, section 5).
  if (online && read.status === "failed" && read.failure.kind === "offline") {
    setRead({ status: "loading" });
    setTries(tries + 1);
  }
  switch (read.status) {
    case "loading":
      return null;
    case "gone":
      return <LinkGone />;
    case "failed": {
      const shown = actionMessage(read.failure, t("invitation.not-read"));
      return (
        <OutsidePage>
          <OfflineBar online={online} />
          <FocusedHeading level={1} text={t("invitation.heading")} />
          {shown !== undefined && (
            <PageMessage
              message={shown}
              disabledReason={online ? undefined : t("outside.needs-connection")}
              onRetry={() => {
                setRead({ status: "loading" });
                setTries(tries + 1);
              }}
            />
          )}
        </OutsidePage>
      );
    }
    case "shown":
      return <Invited session={session} token={token} invitation={read.invitation} onLand={onLand} onSecret={onSecret} />;
  }
}

/**
 * The one text of a link that does not work, whatever the cause, under the
 * page's heading. As the page loads, focus starts on the heading; once the
 * invitation was read, an action brought the text, and focus moves to it.
 */
function LinkGone({ company }: { readonly company?: string | undefined }) {
  const { t } = texts;
  return (
    <OutsidePage>
      {company === undefined ? <FocusedHeading level={1} text={t("invitation.heading")} /> : <h1 className="text-2xl font-semibold">{t("invitation.title", { company })}</h1>}
      <PageRefusal text={t("invitation.link-invalid")} takesFocus={company !== undefined} />
    </OutsidePage>
  );
}

/** The invitation read: its facts, who is signed in, and the two ways to join. */
function Invited({
  session,
  token,
  invitation,
  onLand,
  onSecret,
}: {
  readonly session: Session | undefined;
  readonly token: string;
  readonly invitation: Invitation;
  readonly onLand: Land;
  readonly onSecret: (uri: string) => void;
}) {
  const { t } = texts;
  const { online, recheck } = useOnline();
  const groupLabel = useId();
  const [way, setWay] = useState<"new" | "existing" | undefined>(undefined);
  const [gone, setGone] = useState(false);
  // Once the page's own sign-in succeeded, the browser's session is that one, which the page has not read: it names no one.
  const [signedInHere, setSignedInHere] = useState(false);
  if (gone) {
    return <LinkGone company={invitation.companyName} />;
  }
  return (
    <OutsidePage>
      <OfflineBar online={online} />
      <FocusedHeading level={1} text={t("invitation.title", { company: invitation.companyName })} />
      <p>{t("invitation.invited-by", { inviter: invitation.inviterName, company: invitation.companyName })}</p>
      <p className="text-muted-foreground">{t("invitation.sent-to", { name: invitation.name, email: invitation.email })}</p>
      {session !== undefined && !signedInHere && <SignedInAs user={session.user} online={online} onOffline={recheck} />}
      <p id={groupLabel} className="font-medium">
        {t("invitation.how")}
      </p>
      <RadioGroup
        aria-labelledby={groupLabel}
        className="flex flex-col gap-2"
        value={way ?? null}
        onValueChange={(value) => {
          setWay(value === "new" ? "new" : "existing");
        }}
      >
        {(["new", "existing"] as const).map((one) => (
          <label key={one} className="flex min-h-10 items-center gap-3 rounded-lg border border-border p-3 has-[[aria-checked=true]]:border-primary">
            <RadioGroupItem value={one} />
            <span>{one === "new" ? t("invitation.new-identity") : t("invitation.existing-identity")}</span>
          </label>
        ))}
      </RadioGroup>
      {way === "new" && <NewIdentity token={token} invitation={invitation} online={online} onOffline={recheck} onCreated={onSecret} onGone={setGone} />}
      {way === "existing" && (
        <ExistingIdentity
          token={token}
          invitation={invitation}
          online={online}
          onOffline={recheck}
          onLand={onLand}
          onGone={setGone}
          onSignedInHere={() => {
            setSignedInHere(true);
          }}
        />
      )}
    </OutsidePage>
  );
}

/** The fields of a new identity, by the pointer of acceptInvitation's input. */
type NewField = "name" | "password";

/** The field of each pointer that a field problem of a new identity names. */
const FIELD_OF: Readonly<Partial<Record<string, NewField>>> = { "/newIdentity/name": "name", "/newIdentity/password": "password" };

/** "Skapa ett nytt NortFox ID": the name, the address as text, a new password, and "Skapa NortFox ID". */
function NewIdentity({
  token,
  invitation,
  online,
  onOffline,
  onCreated,
  onGone,
}: {
  readonly token: string;
  readonly invitation: Invitation;
  readonly online: boolean;
  /** A call failed while the browser says it is offline: the page reads it again, and shows its bar. */
  readonly onOffline: () => void;
  readonly onCreated: (uri: string) => void;
  readonly onGone: (gone: true) => void;
}) {
  const { t } = texts;
  const client = useClient();
  const [name, setName] = useState(invitation.name);
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Partial<Record<NewField, string>>>({});
  const [shown, setShown] = useState<FormMessage | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const focusOn = (field: NewField) => {
    (field === "name" ? nameInput : passwordInput).current?.focus();
  };

  const send = async () => {
    setBusy(true);
    setErrors({});
    setShown(undefined);
    try {
      const accepted = await call((options) => client.acceptInvitation({ token, newIdentity: { name, password } }, options));
      const uri = accepted.totpEnrolment?.otpauthUri;
      if (uri === undefined) {
        // A new NortFox ID always gets its secret; an answer without one is the server's failure.
        setShown(actionMessage({ kind: "server-failed" }, t("invitation.not-accepted")));
        return;
      }
      onCreated(uri);
    } catch (error) {
      const failure = failureOf(error);
      if (isGone(failure)) {
        onGone(true);
        return;
      }
      if (failure.kind === "offline") {
        onOffline();
      }
      const problems = failure.kind === "refused" ? (failure.problem.errors ?? []) : [];
      const onFields: Partial<Record<NewField, string>> = {};
      for (const problem of problems) {
        const field = FIELD_OF[problem.pointer];
        if (field !== undefined) {
          onFields[field] = problem.detail;
        }
      }
      const [first] = Object.keys(onFields) as NewField[];
      if (first !== undefined) {
        setErrors(onFields);
        focusOn(first);
        return;
      }
      setShown(actionMessage(failure, t("invitation.not-accepted")));
    } finally {
      setBusy(false);
    }
  };

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const missing: Partial<Record<NewField, string>> = {
      ...(name.trim() === "" ? { name: t("invitation.name-missing") } : {}),
      ...(password === "" ? { password: t("invitation.password-missing") } : {}),
    };
    const [first] = Object.keys(missing) as NewField[];
    if (first !== undefined) {
      setErrors(missing);
      setShown(undefined);
      focusOn(first);
      return;
    }
    void send();
  };

  return (
    <form noValidate className="flex flex-col gap-4" onSubmit={submit}>
      {shown !== undefined && <PageMessage message={shown} disabledReason={online ? undefined : t("outside.needs-connection")} onRetry={() => void send()} />}
      <TextField
        label={t("invitation.name")}
        value={name}
        onChange={setName}
        autoComplete="name"
        maxLength={200}
        error={errors.name}
        inputRef={nameInput}
      />
      <div className="flex flex-col gap-1">
        <p className="font-medium">{t("invitation.email")}</p>
        <p className="break-all">{invitation.email}</p>
      </div>
      <PasswordField
        label={t("invitation.password")}
        value={password}
        onChange={setPassword}
        autoComplete="new-password"
        hint={t("invitation.password-hint")}
        error={errors.password}
        inputRef={passwordInput}
      />
      <Button type="submit" className="h-10 w-full" busy={busy} disabledReason={online ? undefined : t("outside.needs-connection")}>
        {t("invitation.create")}
      </Button>
    </form>
  );
}

/** The key of an otpauth URI, in groups of four for a person who cannot scan; none when the URI holds none. */
function keyOf(uri: string): { readonly key: string; readonly grouped: string } {
  const key = new URLSearchParams(uri.slice(uri.indexOf("?") + 1)).get("secret") ?? "";
  return { key, grouped: key.replace(/(.{4})(?=.)/gu, "$1 ") };
}

/** The new NortFox ID's TOTP secret, shown once: the QR code, the key, "Kopiera", and then "Logga in". */
function SecretShownOnce({ uri, signedIn, onLand }: { readonly uri: string; readonly signedIn: boolean; readonly onLand: Land }) {
  const { t } = texts;
  const { online, recheck } = useOnline();
  const { key, grouped } = keyOf(uri);
  return (
    <OutsidePage>
      <OfflineBar online={online} />
      <h1 className="text-2xl font-semibold">{t("invitation.created")}</h1>
      <FocusedHeading level={2} text={t("invitation.add-to-app")} />
      <QrCode text={uri} label={t("invitation.qr-code")} />
      {key !== "" && (
        <>
          <div className="flex flex-col gap-1">
            <p className="font-medium">{t("invitation.key")}</p>
            <p className="font-num break-all tabular-nums tracking-wider">{grouped}</p>
          </div>
          <Button type="button" variant="outline" className="h-10 self-start" onClick={() => void navigator.clipboard.writeText(key)}>
            {t("invitation.copy")}
          </Button>
        </>
      )}
      <p>{t("invitation.shown-once")}</p>
      <SignInAgain
        logsOut={signedIn}
        online={online}
        onOffline={recheck}
        onClick={() => {
          // The login page is the signed-out routes': with another person's session live, it goes first (plan 2.17).
          onLand({ path: "/login" });
        }}
      />
    </OutsidePage>
  );
}

/** "Koppla ihop med befintligt NortFox ID": the login form on the page, then the acceptance with the session it made. */
function ExistingIdentity({
  token,
  invitation,
  online,
  onOffline,
  onLand,
  onGone,
  onSignedInHere,
}: {
  readonly token: string;
  readonly invitation: Invitation;
  readonly online: boolean;
  readonly onOffline: () => void;
  readonly onLand: Land;
  readonly onGone: (gone: true) => void;
  /** The page's own sign-in succeeded: the browser's session is now the one it made. */
  readonly onSignedInHere: () => void;
}) {
  const { t } = texts;
  const client = useClient();
  const { signedIn } = useSession();
  const [shown, setShown] = useState<FormMessage | undefined>(undefined);
  // One acceptance at a time: "Logga in" is busy, and takes no click and no Enter, while "Försök igen" accepts again, and stays so once it has accepted, until the page goes; "Försök igen" goes as the acceptance starts.
  const [accepting, setAccepting] = useState(false);

  /**
   * Accepts with the session that the page's sign-in made, and only then
   * tells the session, which mounts the routes anew. The landing waits for
   * that read, so the picker of a session that the sign-in replaced never
   * shows.
   */
  const accept = async () => {
    setAccepting(true);
    onSignedInHere();
    setShown(undefined);
    try {
      await call((options) => client.acceptInvitation({ token }, options));
    } catch (error) {
      setAccepting(false);
      const failure = failureOf(error);
      if (isGone(failure)) {
        onGone(true);
      } else {
        if (failure.kind === "offline") {
          onOffline();
        }
        setShown(actionMessage(failure, t("invitation.not-accepted")));
      }
      return;
    }
    onLand({ path: "/companies", notice: message("invitation.joined", { company: invitation.companyName }), afterRead: true });
    await signedIn();
  };

  return (
    <div className="flex flex-col gap-4">
      {shown !== undefined && <PageMessage message={shown} disabledReason={online ? undefined : t("outside.needs-connection")} onRetry={() => void accept()} />}
      <LoginForm online={online} onSignedIn={accept} onOffline={onOffline} takesFocus={false} busy={accepting} />
    </div>
  );
}
