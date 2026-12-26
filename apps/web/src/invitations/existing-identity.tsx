// SPDX-License-Identifier: AGPL-3.0-only

// "Koppla ihop med befintligt NortFox ID" on the invitation page (issue
// #13, W3; plan 2.17; docs/design/screens/login.md, section 7): the login
// form, then the acceptance with the session that the sign-in made.
//
// The page accepts first, and only then tells the session of the sign-in,
// so a landing on the company picker never shows the picker of the session
// that the sign-in replaced (landing.ts). An acceptance that failed shows
// on the page. When a new call can mend it, that is when the server failed
// or gave no answer, the browser was offline, or the answer was a 429 or a
// 503, what did not happen and "Försök igen" take the form's place: a used
// code signs no one in again, so the form would only refuse. "Försök igen"
// accepts again with the session that the page made, and is busy while it
// does. Any other refusal, such as already-member's, shows the server's
// text above the form at its password step, where another NortFox ID can
// sign in; it goes as the next sign-in is sent. A try that fails offline
// leaves the message that shows, and its error id, with focus on "Försök
// igen", which then needs a connection. An acceptance that found no
// session, a 401 or 422 sign-in-required, asks for a sign-in in the page's
// own words, since the person has just signed in.
//
// The invitation goes to the NortFox ID that signed in on the page, never
// to a session that the page did not make. So the page reads for itself
// whose session its sign-in made, beside the acceptance, and "Försök igen"
// reads the session once more: when another tab has signed in another
// person since, or the session has ended, or the page could not read whose
// it was, the form asks for a sign-in on the page again. A connection that
// is lost right after the sign-in takes both calls, so that last case is
// the common one offline: a later read alone does not say whose sign-in
// made the session.
//
// The session that the page's sign-in made lives on when the acceptance
// fails, though the app has not read it: signedInHere says so, for the page
// of a new NortFox ID's secret, whose "Logga in" logs it out. The tab hears
// of that sign-in too, and whose it was (app/person-actions.tsx): an older
// logout was of the session that it replaced, and so is what an older read
// of the session answers, which never names the person before again (issue
// #233; app/session.tsx).
//
// The page keeps its own language, Swedish when it was signed out, until
// the app reads that session, but the server writes its refusals in the
// language of the person who has signed in, in both ways to join. A refusal
// shows at once, as the server wrote it, and that person's texts load beside
// it: once they have come, it shows in the page's language too (texts.tsx,
// said.ts). It could wait for them instead, for a second at most, but then
// each person would wait on a slow read, also those whose refusal is in the
// page's language already. Now nobody waits, and the one who sees another
// language for a moment is a person who has chosen it. When the file of
// those texts fails, the page stays, with the refusal as the server wrote
// it (loadForRefusal): a reload could cut off the next acceptance, or take
// away a new NortFox ID's secret, which shows once. When the page could not
// read whose session it is, a refusal brings the English texts, the only
// others; a call that got no answer brings none, since that file would fail
// with it.
//
// The invitation page holds all this (useJoining), and keeps the form
// hidden while the other way shows, so no second sign-in or acceptance
// starts while one runs, in either way. The form takes no focus as it
// shows: focus stays on the radio, whose arrows move between the two ways.

import type { Invitation, Session } from "@nortfox/client";
import { message, type Language } from "@nortfox/i18n";
import { Button } from "@nortfox/ui";
import { useEffect, useRef, useState } from "react";
import { call, failureOf, type Failure } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import type { Land } from "../app/landing.ts";
import { usePersonActions } from "../app/person-actions.tsx";
import { useSession } from "../app/session.tsx";
import { loadForRefusal, useTexts } from "../app/texts.tsx";
import { LoginForm, type FormMessage } from "../login/login-form.tsx";
import { PageMessage, actionMessage } from "../shared/page-message.tsx";
import { isGone } from "./link.ts";

/** An acceptance that failed after the page's sign-in. */
interface NotAccepted {
  /** What to show; none when it failed offline with nothing shown before, which the page's bar says. */
  readonly shown: FormMessage | undefined;
  /** Whether a new call can mend it: "Försök igen" then takes the form's place. */
  readonly mendable: boolean;
}

/** Where "Koppla ihop med befintligt NortFox ID" stands. */
export interface Joining {
  /** An acceptance runs, or has succeeded and the page is about to go: no other sign-in or acceptance starts. */
  readonly accepting: boolean;
  /** A sign-in of this way runs, or an acceptance: the other way sends nothing meanwhile. */
  readonly running: boolean;
  readonly failed: NotAccepted | undefined;
  /** Counts the failures: each gives the form anew, at its password step. */
  readonly failures: number;
  /** The session, as the tab had read it, that the page's sign-in replaced: the page names its person no more, until the tab reads the session again. */
  readonly replaced: Session | undefined;
  /** Whether a sign-in on the page has made a session, which the app reads only after an acceptance that succeeds, or on the tab's return. */
  readonly signedInHere: boolean;
  /** The server refused a new NortFox ID, in the language of the person whom a sign-in on the page has signed in: loads those texts. */
  readonly refused: () => void;
  /** A sign-in on the page starts, which takes the last failure away, or has ended. */
  readonly signs: (busy: boolean) => void;
  /** The page's sign-in succeeded: accepts with the session it made. */
  readonly accept: () => Promise<void>;
  /** "Försök igen": accepts again, when the browser's session is still the one that the page made. */
  readonly acceptAgain: () => Promise<void>;
}

/** Whether a new call can mend a failure: no answer, the server's failure, too many attempts, or a busy server. */
function isMendable(failure: Failure): boolean {
  return failure.kind === "server-failed" || failure.kind === "timeout" || failure.kind === "offline" || (failure.kind === "refused" && (failure.status === 429 || failure.status === 503));
}

/** The acceptance with the page's own sign-in, held by the invitation page. */
export function useJoining({
  token,
  invitation,
  onOffline,
  onLand,
  onGone,
}: {
  readonly token: string;
  readonly invitation: Invitation;
  /** A call failed while the browser says it is offline: the page reads it again, and shows its bar. */
  readonly onOffline: () => void;
  readonly onLand: Land;
  readonly onGone: (gone: true) => void;
}): Joining {
  const client = useClient();
  const { signedIn, taken } = useSession();
  const actions = usePersonActions();
  const [signing, setSigning] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [failed, setFailed] = useState<NotAccepted | undefined>(undefined);
  const [failures, setFailures] = useState(0);
  const [replaced, setReplaced] = useState<Session | undefined>(undefined);
  const [signedInHere, setSignedInHere] = useState(false);
  // The session that the page's sign-in made, once read; none when that read failed. Undefined before such a sign-in.
  const own = useRef<Promise<Session | undefined> | undefined>(undefined);

  const show = (shown: FormMessage | undefined, mendable: boolean) => {
    setAccepting(false);
    // A failure with no message is one that came offline: a message that shows from the try before stays (a new sign-in took it away).
    setFailed((now) => ({ shown: shown ?? now?.shown, mendable }));
    setFailures((now) => now + 1);
  };
  /** The page made no session, or the browser's is not the one it made: what did not happen, above the form. */
  const signInFirst = () => {
    show({ look: "refusal", text: message("invitation.not-accepted") }, false);
  };
  /** Loads the texts of the person whom the page's sign-in signed in, beside what shows; `unknown` is the language when the page could not read whose session it is. */
  const loadTexts = (unknown: Language) => {
    void own.current?.then((made) => loadForRefusal(made?.user.language ?? unknown));
  };
  const fail = (failure: Failure) => {
    if (failure.kind === "signed-out" || (failure.kind === "refused" && failure.problem.code === "sign-in-required")) {
      signInFirst();
      return;
    }
    if (failure.kind === "offline") {
      onOffline();
    }
    loadTexts(failure.kind === "refused" || failure.kind === "not-allowed" ? "en" : "sv");
    show(actionMessage(failure, message("invitation.not-accepted")), isMendable(failure));
  };

  /** The session that the browser has now. */
  const whose = () => call((options) => client.getSession(options));

  const run = async () => {
    let person: string;
    try {
      person = (await call((options) => client.acceptInvitation({ token }, options))).user.id;
    } catch (error) {
      const failure = failureOf(error);
      if (isGone(failure)) {
        onGone(true);
      } else {
        fail(failure);
      }
      return;
    }
    // The landing waits for the session's read, so the picker of a session that the sign-in replaced never shows. The notice is for the person who joined alone.
    onLand({ path: "/companies", notice: message("invitation.joined", { company: invitation.companyName }), person, afterRead: true });
    await signedIn();
  };

  return {
    accepting,
    running: signing || accepting,
    failed,
    failures,
    replaced,
    signedInHere,
    refused: () => {
      loadTexts("en");
    },
    signs: (busy) => {
      setSigning(busy);
      if (busy) {
        setFailed(undefined);
      }
    },
    accept: async () => {
      setAccepting(true);
      // The session that the tab has taken last, though the page may not show it yet: a read may have answered a moment ago.
      setReplaced(taken.current.status === "signed-in" ? taken.current.session : undefined);
      setSignedInHere(true);
      // What the tab had asked or kept so far was of the session that this one replaced.
      own.current = actions.signedInHere(whose);
      await run();
    },
    acceptAgain: async () => {
      setAccepting(true);
      let person: string;
      try {
        person = (await whose()).user.id;
      } catch (error) {
        fail(failureOf(error));
        return;
      }
      if (person === (await own.current)?.user.id) {
        await run();
      } else {
        signInFirst();
      }
    },
  };
}

/** The login form on the page, or, in its place, the acceptance that a new call can mend. */
export function ExistingIdentity({
  joining,
  creating,
  online,
  onOffline,
}: {
  readonly joining: Joining;
  /** The other way makes a new NortFox ID: no sign-in and no acceptance starts here meanwhile. */
  readonly creating: boolean;
  readonly online: boolean;
  readonly onOffline: () => void;
}) {
  const { t } = useTexts();
  const { failed, failures, signs, accept, acceptAgain } = joining;
  const busy = joining.accepting || creating;
  const disabledReason = online ? undefined : t("outside.needs-connection");
  const again = () => void acceptAgain();
  if (failed?.mendable === true) {
    return failed.shown === undefined ? (
      <NotAcceptedOffline busy={busy} disabledReason={disabledReason} onRetry={again} />
    ) : (
      <PageMessage message={failed.shown} alone busy={busy} disabledReason={disabledReason} onRetry={again} />
    );
  }
  return (
    <>
      {failed?.shown !== undefined && <PageMessage message={failed.shown} onRetry={again} />}
      <LoginForm key={failures} online={online} onSignedIn={accept} onOffline={onOffline} takesFocus={false} busy={busy} onBusy={signs} />
    </>
  );
}

/** An acceptance that failed offline: the page's bar says why, and this what did not happen, with "Försök igen" for when the browser is back. It is no alert, so data-answer says that it is an answer (app/kept-page.tsx). */
function NotAcceptedOffline({ busy, disabledReason, onRetry }: { readonly busy: boolean; readonly disabledReason: string | undefined; readonly onRetry: () => void }) {
  const { t } = useTexts();
  const own = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    own.current?.focus();
  }, []);
  return (
    <>
      <p ref={own} tabIndex={-1} data-answer className="outline-none">
        {t("invitation.not-accepted")}
      </p>
      <Button type="button" className="h-10 w-full" busy={busy} disabledReason={disabledReason} onClick={onRetry}>
        {t("outside.retry")}
      </Button>
    </>
  );
}
