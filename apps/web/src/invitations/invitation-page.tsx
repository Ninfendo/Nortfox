// SPDX-License-Identifier: AGPL-3.0-only

// The invitation page, /invitations/<token> (issue #13, W3; plan 2.17;
// docs/design/screens/login.md, section 7), which every invitation's mail
// links to. It reads the token from its address into memory, and reads the
// invitation with getInvitation: the company, who sent it, the name and the
// address it went to. With a session live, who is signed in comes before
// the choice. "Hur vill du gå med?" is a radio group of two cards.
//
// "Skapa ett nytt NortFox ID" takes the first name, the last name and a
// password (issue #243), and acceptInvitation makes the identity with the
// invitation's address. The two names come from the invitation, and are
// empty for one that was sent to a whole name alone: the page does not guess
// where the last name starts. The new identity's TOTP secret shows once, as
// a QR code that the page draws (shared/qr-code.tsx) and as text in groups
// of four, with "Kopiera"; then "Logga in" leads to the login page. With a
// session live, "Logga in" logs it out first (shared/sign-in-again.tsx),
// whether the app has read it or the page's own sign-in made it: that is so
// when "Koppla ihop" signed the person in, its acceptance failed, and the
// person then chose a new NortFox ID. The signed-in routes have no login
// page, and a session left behind would take the place of the login page at
// the tab's next read. Offline, that logout needs a connection.
// The router keeps the secret in memory while its address shows (secret,
// onSecret). Once the person has left the page for another address, it is
// gone, also when the browser shows the page again as it was, from its
// back-forward cache (router.tsx): the used link's text stands there then.
// acceptInvitation takes no key, so a lost answer cannot be read again:
// "Försök igen" is a new call, which then gets the dead link's text.
//
// "Koppla ihop med befintligt NortFox ID" signs the person in on the page,
// with the password and the code only: another sign-in would leave the page
// and lose the token. It does so also with a session live, so the
// invitation goes to the NortFox ID that signed in here
// (existing-identity.tsx). Then the company picker shows "Du är nu med i
// {företag}." (landing.ts), or, when the session has ended by then, the
// login page does.
//
// After an upgrade, a file that is gone reloads the page once. The page
// waits with that while the secret shows, and from the first sign-in or new
// NortFox ID that the person sends until they leave the page or the link is
// gone: a reload would lose the secret, the answer of an acceptance that
// runs, or the message of one that failed, with what was filled in
// (useHoldsReload, app/chunk-reload.tsx; issue #236).
//
// The invitation is accepted once, so while one way sends, the other's
// buttons are busy. A way that the person has opened stays on the page,
// hidden while the other shows: what was typed, the step, a call that runs
// and what it answered are there when the person comes back, and none of it
// takes focus from the choice.
//
// A change of the session leaves the page as it is (router.tsx), with its
// token, its choice and its step, also while the session cannot be read
// (app/kept-page.tsx): a tab that comes back reads the session, and finds
// the one that the page's own sign-in made. The page then names that
// person. Until such a read it names no one, once its sign-in has replaced
// the session it had read, whoever's that was, and it keeps its language.
// When "Logga ut från NortFox" goes with the session, which it ended or the
// page's sign-in replaced, focus moves to the heading.
//
// "Skapa NortFox ID" and "Försök igen" after it check the fields before they
// send: an empty one shows its text, the first one takes focus, and nothing
// is sent. A name is sent without its spaces first and last, which the
// server refuses. The address stands as text, so the form also holds it as
// its user name, in a field that is not shown: without that, a password
// manager could keep the last name as the user name.
//
// invitation-link-invalid gets one text whatever its cause, and so does a
// token of another form, under the page's heading: "Inbjudan" when the
// page could not read the invitation, its own heading once it has. Focus
// starts on the heading as the page loads, and moves to the text when an
// action brought it (login.md, sections 1 and 7). A read that failed
// offline shows the page's bar, and runs again once the browser is back.
// already-member and email-taken come with no pointer, so they show as the
// form's own message, with the server's text; a field problem of the new
// identity shows on its field. The token, the challenge and the URI stay in
// memory, in no storage, history state or log.
//
// The last line of an invitation that shows, under both ways to join, is the
// link to the operator's privacy notice, when one is set (issue #245;
// shared/privacy-notice.tsx).

import type { Invitation, Session } from "@nortfox/client";
import { message } from "@nortfox/i18n";
import { Button, RadioGroup, RadioGroupItem } from "@nortfox/ui";
import { useEffect, useId, useMemo, useRef, useState, type ReactElement } from "react";
import { useParams } from "react-router";
import { call, failureOf, type Failure } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { useHoldsReload } from "../app/chunk-reload.tsx";
import type { Land } from "../app/landing.ts";
import { PageLoading } from "../app/loading.tsx";
import { useOnline } from "../app/online.ts";
import { OutsidePage } from "../app/outside.tsx";
import { useTexts } from "../app/texts.tsx";
import type { FormMessage } from "../login/login-form.tsx";
import { PasswordField, TextField } from "../shared/fields.tsx";
import { FocusedHeading } from "../shared/focused-heading.tsx";
import { OfflineBar, PageMessage, PageRefusal, actionMessage } from "../shared/page-message.tsx";
import { PrivacyNotice } from "../shared/privacy-notice.tsx";
import { QrCode } from "../shared/qr-code.tsx";
import { fieldSaid, type Said } from "../shared/said.ts";
import { SignInAgain } from "../shared/sign-in-again.tsx";
import { SignedInAs } from "../shared/signed-in-as.tsx";
import { ExistingIdentity, useJoining } from "./existing-identity.tsx";
import { isGone } from "./link.ts";

/** A new NortFox ID's secret, for the page that shows it once. */
export interface NewSecret {
  /** The otpauth URI of acceptInvitation's answer. */
  readonly uri: string;
  /** Whether the page's own sign-in has made a session since the page read the invitation, which the app may not have read yet: "Logga in" logs it out. */
  readonly signedInHere: boolean;
}

export interface InvitationPageProps {
  /** The browser's session, or none. */
  readonly session?: Session | undefined;
  /** Sends the person on to the next page, with its notice (landing.ts). */
  readonly onLand: Land;
  /** The new NortFox ID's secret while its address shows, which the router keeps in memory: the page shows it in place of the invitation. */
  readonly secret?: NewSecret | undefined;
  /** The page shows a new NortFox ID's secret: the router keeps it in memory until the person leaves the address. */
  readonly onSecret: (secret: NewSecret) => void;
}

/** The invitation as the page reads it. */
type Read = { readonly status: "loading" } | { readonly status: "shown"; readonly invitation: Invitation } | { readonly status: "failed"; readonly failure: Failure } | { readonly status: "gone" };

export default function InvitationPage({ session, onLand, secret, onSecret }: InvitationPageProps): ReactElement {
  return secret === undefined ? (
    <InvitationRead session={session} onLand={onLand} onSecret={onSecret} />
  ) : (
    <SecretShownOnce uri={secret.uri} logsOut={session !== undefined || secret.signedInHere} onLand={onLand} />
  );
}

/** The invitation, read with the token of the address. */
function InvitationRead({ session, onLand, onSecret }: Omit<InvitationPageProps, "secret">) {
  const { t } = useTexts();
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
  // One message for each failure, which takes focus once.
  const notRead = useMemo(() => (read.status === "failed" ? actionMessage(read.failure, message("invitation.not-read")) : undefined), [read]);
  // A read that failed offline runs again once the browser is back: the bar goes by itself (rules.md, section 5).
  if (online && read.status === "failed" && read.failure.kind === "offline") {
    setRead({ status: "loading" });
    setTries(tries + 1);
  }
  switch (read.status) {
    case "loading":
      return <PageLoading />;
    case "gone":
      return <LinkGone />;
    case "failed":
      return (
        <OutsidePage>
          <OfflineBar online={online} />
          <FocusedHeading level={1} text={t("invitation.heading")} />
          {notRead !== undefined && (
            <PageMessage
              message={notRead}
              alone
              disabledReason={online ? undefined : t("outside.needs-connection")}
              onRetry={() => {
                setRead({ status: "loading" });
                setTries(tries + 1);
              }}
            />
          )}
        </OutsidePage>
      );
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
  const { t } = useTexts();
  const { online } = useOnline();
  return (
    <OutsidePage>
      <OfflineBar online={online} />
      {company === undefined ? <FocusedHeading level={1} text={t("invitation.heading")} /> : <h1 className="text-2xl font-semibold">{t("invitation.title", { company })}</h1>}
      <PageRefusal text={message("invitation.link-invalid")} takesFocus={company !== undefined} />
    </OutsidePage>
  );
}

/** The two ways to join: with a new NortFox ID, or with one that the person has. */
type Way = "new" | "existing";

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
  readonly onSecret: (secret: NewSecret) => void;
}) {
  const { t } = useTexts();
  const { online, recheck } = useOnline();
  const groupLabel = useId();
  const [way, setWay] = useState<Way | undefined>(undefined);
  // The ways that the person has opened: each stays, hidden while the other shows, with what was typed and the call that runs.
  const [opened, setOpened] = useState<readonly Way[]>([]);
  const [creating, setCreating] = useState(false);
  const [gone, setGone] = useState(false);
  const joining = useJoining({ token, invitation, onOffline: recheck, onLand, onGone: setGone });
  // Whether the person has sent a sign-in or a new NortFox ID here. From then on a reload would cut off the call that runs, whose
  // answer may be the secret, or take away what it answered.
  const [sent, setSent] = useState(false);
  // React renders again at once with the new state, before the page shows.
  if (!sent && (creating || joining.running)) {
    setSent(true);
  }
  useHoldsReload(sent && !gone);
  // The page's own sign-in replaced the session, and the page has not read the browser's since: it names no one.
  const named = session === joining.replaced ? undefined : session;
  if (gone) {
    return <LinkGone company={invitation.companyName} />;
  }
  return (
    <OutsidePage>
      <OfflineBar online={online} />
      <FocusedHeading level={1} text={t("invitation.title", { company: invitation.companyName })} person={named?.user.id} />
      <p>{t("invitation.invited-by", { inviter: invitation.inviterName, company: invitation.companyName })}</p>
      <p className="text-muted-foreground">{t("invitation.sent-to", { name: invitation.name, email: invitation.email })}</p>
      {named !== undefined && <SignedInAs user={named.user} online={online} onOffline={recheck} />}
      <p id={groupLabel} className="font-medium">
        {t("invitation.how")}
      </p>
      <RadioGroup
        aria-labelledby={groupLabel}
        className="flex flex-col gap-2"
        value={way ?? null}
        onValueChange={(value) => {
          const chosen = value === "new" ? "new" : "existing";
          setWay(chosen);
          setOpened((now) => [...now.filter((one) => one !== chosen), chosen]);
        }}
      >
        {(["new", "existing"] as const).map((one) => (
          <label key={one} className="flex min-h-10 items-center gap-3 rounded-lg border border-border p-3 has-[[aria-checked=true]]:border-primary">
            <RadioGroupItem value={one} />
            <span>{one === "new" ? t("invitation.new-identity") : t("invitation.existing-identity")}</span>
          </label>
        ))}
      </RadioGroup>
      {opened.includes("new") && (
        <div hidden={way !== "new"}>
          <NewIdentity
            token={token}
            invitation={invitation}
            online={online}
            busy={creating || joining.running}
            onBusy={setCreating}
            onOffline={recheck}
            onCreated={(uri) => {
              onSecret({ uri, signedInHere: joining.signedInHere });
            }}
            onGone={setGone}
            onRefused={joining.refused}
          />
        </div>
      )}
      {opened.includes("existing") && (
        <div hidden={way !== "existing"} className="flex flex-col gap-4">
          <ExistingIdentity joining={joining} creating={creating} online={online} onOffline={recheck} />
        </div>
      )}
      <PrivacyNotice />
    </OutsidePage>
  );
}

/** The fields of a new identity, in the page's order, which is also their order for focus. */
const NEW_FIELDS = ["firstName", "lastName", "password"] as const;

type NewField = (typeof NEW_FIELDS)[number];

/** The field of each pointer that a field problem of a new identity names. */
const FIELD_OF: Readonly<Partial<Record<string, NewField>>> = {
  "/newIdentity/firstName": "firstName",
  "/newIdentity/lastName": "lastName",
  "/newIdentity/password": "password",
};

/** "Skapa ett nytt NortFox ID": the first and the last name, the address as text, a new password, and "Skapa NortFox ID". */
function NewIdentity({
  token,
  invitation,
  online,
  busy,
  onBusy,
  onOffline,
  onCreated,
  onGone,
  onRefused,
}: {
  readonly token: string;
  readonly invitation: Invitation;
  readonly online: boolean;
  /** The form's own call runs, or a sign-in or an acceptance of the other way: the invitation is accepted once. */
  readonly busy: boolean;
  /** The form's own call starts (true) and has ended (false). */
  readonly onBusy: (busy: boolean) => void;
  /** A call failed while the browser says it is offline: the page reads it again, and shows its bar. */
  readonly onOffline: () => void;
  readonly onCreated: (uri: string) => void;
  readonly onGone: (gone: true) => void;
  /** The server refused, in a text of its own, which may be in another language than the page's (existing-identity.tsx). */
  readonly onRefused: () => void;
}) {
  const { t } = useTexts();
  const client = useClient();
  const [firstName, setFirstName] = useState(invitation.firstName ?? "");
  const [lastName, setLastName] = useState(invitation.lastName ?? "");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Partial<Record<NewField, Said>>>({});
  const [shown, setShown] = useState<FormMessage | undefined>(undefined);
  const firstNameInput = useRef<HTMLInputElement>(null);
  const lastNameInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  /** Shows what is wrong on the fields, and moves focus to the first of them on the page; false when no field has anything wrong. */
  const showOnFields = (said: Partial<Record<NewField, Said>>): boolean => {
    const first = NEW_FIELDS.find((field) => said[field] !== undefined);
    if (first === undefined) {
      return false;
    }
    setErrors(said);
    setShown(undefined);
    ({ firstName: firstNameInput, lastName: lastNameInput, password: passwordInput })[first].current?.focus();
    return true;
  };

  /** Sends the form: `again` from "Försök igen", whose message and focus stay while it runs, and after a try that fails offline. */
  const send = async (again: boolean) => {
    onBusy(true);
    setErrors({});
    if (!again) {
      setShown(undefined);
    }
    try {
      const newIdentity = { firstName: firstName.trim(), lastName: lastName.trim(), password };
      const accepted = await call((options) => client.acceptInvitation({ token, newIdentity }, options));
      const uri = accepted.totpEnrolment?.otpauthUri;
      if (uri === undefined) {
        // A new NortFox ID always gets its secret; an answer without one is the server's failure.
        setShown(actionMessage({ kind: "server-failed" }, message("invitation.not-accepted")));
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
      if (failure.kind === "refused") {
        onRefused();
      }
      const problems = failure.kind === "refused" ? (failure.problem.errors ?? []) : [];
      const onFields: Partial<Record<NewField, Said>> = {};
      for (const problem of problems) {
        const field = FIELD_OF[problem.pointer];
        if (field !== undefined) {
          onFields[field] = fieldSaid(problem);
        }
      }
      if (!showOnFields(onFields)) {
        setShown((now) => actionMessage(failure, message("invitation.not-accepted")) ?? now);
      }
    } finally {
      onBusy(false);
    }
  };

  /** Sends the form once its fields hold what they must, from its button or, with `again`, from "Försök igen"; else says what is missing, on the fields. */
  const submit = (again: boolean) => {
    const missing: Partial<Record<NewField, Said>> = {
      ...(firstName.trim() === "" ? { firstName: message("invitation.first-name-missing") } : {}),
      ...(lastName.trim() === "" ? { lastName: message("invitation.last-name-missing") } : {}),
      ...(password === "" ? { password: message("invitation.password-missing") } : {}),
    };
    if (!showOnFields(missing)) {
      void send(again);
    }
  };

  return (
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
          disabledReason={online ? undefined : t("outside.needs-connection")}
          onRetry={() => {
            submit(true);
          }}
        />
      )}
      <TextField
        label={t("invitation.first-name")}
        value={firstName}
        onChange={setFirstName}
        autoComplete="given-name"
        maxLength={100}
        error={errors.firstName}
        inputRef={firstNameInput}
      />
      <TextField
        label={t("invitation.last-name")}
        value={lastName}
        onChange={setLastName}
        autoComplete="family-name"
        maxLength={100}
        error={errors.lastName}
        inputRef={lastNameInput}
      />
      <div className="flex flex-col gap-1">
        <p className="font-medium">{t("invitation.email")}</p>
        <p className="break-all">{invitation.email}</p>
      </div>
      {/* The user name of the new login, for a password manager alone. */}
      <input type="text" autoComplete="username" readOnly hidden value={invitation.email} />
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

/** The key of an otpauth URI, in groups of four for a person who cannot scan, whose lines break at the spaces between them; none when the URI holds none. */
function keyOf(uri: string): { readonly key: string; readonly grouped: string } {
  const key = new URLSearchParams(uri.slice(uri.indexOf("?") + 1)).get("secret") ?? "";
  return { key, grouped: key.replace(/(.{4})(?=.)/gu, "$1 ") };
}

/** The new NortFox ID's TOTP secret, shown once: the QR code, the key, "Kopiera", and then "Logga in", which logs a live session out first (logsOut). */
function SecretShownOnce({ uri, logsOut, onLand }: { readonly uri: string; readonly logsOut: boolean; readonly onLand: Land }) {
  const { t } = useTexts();
  const { online, recheck } = useOnline();
  const { key, grouped } = keyOf(uri);
  // The key shows once: no reload while it does.
  useHoldsReload(true);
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
            <p className="font-num tabular-nums tracking-wider">{grouped}</p>
          </div>
          <Button type="button" variant="outline" className="h-10 self-start" onClick={() => void navigator.clipboard.writeText(key)}>
            {t("invitation.copy")}
          </Button>
        </>
      )}
      <p>{t("invitation.shown-once")}</p>
      <SignInAgain
        logsOut={logsOut}
        online={online}
        onOffline={recheck}
        onClick={() => {
          // The login page is the signed-out routes': a live session goes first (plan 2.17), and the router waits for that, also when the app has not read it.
          onLand({ path: "/login", afterRead: logsOut });
        }}
      />
    </OutsidePage>
  );
}
