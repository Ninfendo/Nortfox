// SPDX-License-Identifier: AGPL-3.0-only

// "Autentiseringsapp" (docs/design/screens/profile.md, section 2; issue
// #148): the app whose code is the second step of a password sign-in, and
// the change to another app or phone. "Byt autentiseringsapp" opens the
// verification dialog. The server then makes a new secret, which shows in
// the card in place of its text: as a QR code that the page draws
// (shared/qr-code.tsx), and as its key in groups of four. A code of the new
// app confirms it, and the old app counts until then. So "Avbryt", another
// section and a closed tab change nothing, and starting again gives another
// secret in place of the one that waits.
//
// The secret shows once, and lives in this card's state alone, never in a
// cache, an address or storage. It goes when its view closes, which empties
// the box that it is in (shared/secret-views.ts): with "Avbryt", once the
// code has confirmed it, with the card, also while a code is checked, and when
// the browser leaves the page, which it may keep as it stands. An answer that comes once the person
// has closed the dialog, or has left the section, is dropped before it gets
// into any state. While the view shows, a file of the app that fails does not
// reload the page (app/chunk-reload.tsx): a reload would not bring the secret
// back.
//
// An answer that got lost cannot be shown again: "Försök igen" sends the same
// key, and the server says answer-shown-once. The card then says so, and
// "Byt autentiseringsapp" starts again with a new key and a new verification.
// A confirmation that got no answer may be made all the same. The view says
// so until an answer tells: in the failure's look, whose "Försök igen"
// settles it, and under its buttons while there is none, as when the
// connection went with the answer. A person who leaves the view instead is
// told to keep both apps: which of them counts shows at the next sign-in.
// From then on, until a confirmation has its answer, nothing here says that
// the old app works, in this load of the page: not the next secret's view,
// nor its dialog when it fails, also after a visit to another section, and
// for the same person once they have signed in again (notes.ts). The card
// says that it is uncertain, under "Byt autentiseringsapp", and that the new
// app counts, until the next press on it. The second half of an Enter that is
// pressed twice, in "Kod" or on "Avbryt", falls on that button, and is no such
// press. A person may go to another section while a code is checked, and take
// it for right: when it is refused, that section says that the old app counts,
// and so does this card at the next visit when they have left /me (card.tsx).
//
// The server knows one waiting secret, so the card has one call on its way at
// a time: after a view that closed while its call ran, "Byt
// autentiseringsapp" is busy until the call has ended.

import type { Session, TotpEnrolment } from "@nortfox/client";
import { message } from "@nortfox/i18n";
import { Button } from "@nortfox/ui";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useClient } from "../../api/client.ts";
import { useHoldsReload } from "../../app/chunk-reload.tsx";
import { useOnline } from "../../app/online.ts";
import { authenticatorKeyOf } from "../../shared/authenticator-key.ts";
import { CodeField } from "../../shared/fields.tsx";
import { QrCode } from "../../shared/qr-code.tsx";
import { SecretText } from "../../shared/secret-text.tsx";
import { goneFrom } from "../shared/gone-from.ts";
import { focusWrong } from "../shared/in-view.ts";
import { useMeCache } from "../shared/me-cache.ts";
import { useSecretBox, useSecretView, type SecretBox } from "../shared/secret-views.ts";
import { useMeTexts } from "../texts.ts";
import { ChangeFailure, saysNotDone } from "../verification/change-failure.tsx";
import { fieldText } from "../verification/refusal-texts.ts";
import { useChange, useClosed, type ChangeOptions } from "../verification/use-change.ts";
import { VerifyDialog } from "../verification/verify-dialog.tsx";
import { AnswerLost, CARD_BUTTON, Card, CardStatus, CopyButton, WAITS, useTold, type Told } from "./card.tsx";
import { notes, useNoted } from "./notes.ts";

/** What the box holds once the view of the secret has closed. */
const NONE: TotpEnrolment = { otpauthUri: "" };

const UNSURE: Told = { words: message("me.security.app-unsure"), look: "unsure" };
const NOT_MADE: Told = { words: message("me.security.app-not-made"), look: "refused" };

/** Whose new app may count though no answer has said so. */
const doubting = notes<true>();

export interface AuthenticatorCardProps {
  readonly session: Session;
}

export function AuthenticatorCard({ session }: AuthenticatorCardProps) {
  const { t } = useMeTexts();
  const client = useClient();
  const { online } = useOnline();
  const button = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const lostText = useRef<HTMLDivElement>(null);
  const [asks, setAsks] = useState(false);
  // The new app's secret, while its view shows.
  const [made, setMade] = useState<SecretBox<TotpEnrolment> | undefined>(undefined);
  // Whether the server has made a secret whose answer never came.
  const [lost, setLost] = useState(false);
  const [runs, setRuns] = useState(false);
  const { told, tell, forget, justTold } = useTold("app");
  const closed = useClosed();
  const person = session.user.id;
  const doubts = useNoted(doubting, person) === true;
  /** Says what became of a confirmation. */
  const ended = (how: Ended) => {
    if (how === "made") {
      doubting.note(person, undefined);
      tell({ words: message("me.notice.app"), look: "done" });
    } else if (how === "refused") {
      // Avbryt is giving up on the code, and another section is not.
      if (closed()) {
        tell(doubting.of(person) === true ? UNSURE : NOT_MADE);
      }
    } else if (!doubting.note(person, true) || !closed()) {
      // A person who is back on Säkerhet already has another card, which says it.
      tell(UNSURE);
    }
  };
  /** Says that a call of the card's runs, until it ends. */
  const tracked = async <T,>(sends: () => Promise<T>): Promise<T> => {
    setRuns(true);
    try {
      return await sends();
    } finally {
      setRuns(false);
    }
  };
  const close = useCallback(() => {
    setMade(undefined);
  }, []);
  return (
    <Card title={t("me.security.app")}>
      {made === undefined ? (
        <>
          <p>{t("me.security.app-intro")}</p>
          {lost && <AnswerLost place={lostText}>{doubts ? t("me.security.app-lost-unsure") : t("me.security.app-lost")}</AnswerLost>}
          <Button
            ref={button}
            type="button"
            variant="outline"
            className={CARD_BUTTON}
            busy={runs && !asks}
            disabledReason={online ? undefined : t("outside.needs-connection")}
            onClick={({ detail }) => {
              // A key's press has no count. The second half of one with a mouse or a finger is stopped already (shared/second-press.ts).
              if (detail === 0 && justTold()) {
                return;
              }
              setLost(false);
              forget();
              setAsks(true);
            }}
          >
            {t("me.security.app-change")}
          </Button>
        </>
      ) : (
        <NewApp made={made} heading={heading} send={(body, options) => tracked(() => client.confirmTotp(body, options))} onClose={close} toButton={() => button.current?.focus()} doubts={doubts} onEnded={ended} />
      )}
      {/* A doubt goes before all else: an earlier card's refused code tells nothing of a later one. The view and the dialog say it themselves. */}
      <CardStatus told={!doubts ? told : asks || made !== undefined ? undefined : UNSURE} />
      {/* It stands beside what the answer replaces, so it can give the focus to the secret's heading. */}
      <VerifyDialog
        session={session}
        open={asks}
        change={{}}
        send={(_, verification, options) => tracked(() => client.enrolTotp({ verification }, options))}
        notDone={doubts ? t("me.security.app-unsure") : t("me.security.app-not-made")}
        onDone={(answer, _, late) => {
          if (!late) {
            setMade({ secret: answer });
          }
        }}
        onRefused={({ code }) => {
          if (code !== "answer-shown-once") {
            return false;
          }
          setLost(true);
          return true;
        }}
        onClose={() => {
          setAsks(false);
        }}
        finalFocus={() => heading.current ?? lostText.current ?? button.current}
      />
    </Card>
  );
}

/** How a confirmation ended: made, refused once its view had closed, or given up on after a try that got no answer. */
type Ended = "made" | "refused" | "unsure";

interface NewAppProps {
  readonly made: SecretBox<TotpEnrolment>;
  /** The view's heading, which has the focus as the view opens. */
  readonly heading: RefObject<HTMLHeadingElement | null>;
  /** Sends the code. */
  readonly send: (body: { readonly code: string }, options: ChangeOptions) => Promise<void>;
  /** Takes the view from the page. */
  readonly onClose: () => void;
  /** Gives the focus to the button that stands there once the view has closed. */
  readonly toButton: () => void;
  /** Whether another app than the old one may count already. */
  readonly doubts: boolean;
  readonly onEnded: (how: Ended) => void;
}

/** The new app's secret, with the code that confirms it. */
function NewApp({ made, heading, send, onClose, toButton, doubts, onEnded }: NewAppProps) {
  const texts = useMeTexts();
  const { t } = texts;
  const { readAgain } = useMeCache();
  const view = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState("");
  const [short, setShort] = useState(false);
  const { run, busy, waits, failure, unsure, online, clear } = useChange(send, undefined, () => {
    onEnded("unsure");
  });
  const saysUnsure = unsure && !busy && !saysNotDone(failure);
  const closed = useClosed();
  const drop = useCallback(() => {
    made.secret = NONE;
    onClose();
  }, [made, onClose]);
  useSecretView(drop);
  useSecretBox(made, NONE);
  useHoldsReload(true);
  const uri = made.secret.otpauthUri;
  const { key, grouped } = authenticatorKeyOf(uri);

  const wrong = failure?.kind === "refused" ? fieldText(failure.problem, "/code") : undefined;
  useEffect(() => {
    if (wrong !== undefined && !goneFrom(form.current)) {
      focusWrong(field.current);
    }
  }, [failure]);

  const submit = async (again: boolean) => {
    const tooShort = code.length < 6;
    // What is wrong shows before its field gets the focus.
    flushSync(() => {
      setShort(tooShort);
      if (tooShort) {
        clear();
      }
    });
    if (tooShort) {
      focusWrong(field.current);
      return;
    }
    const outcome = await run({ code }, again);
    if (outcome.done) {
      if (!closed()) {
        const gone = goneFrom(view.current);
        flushSync(drop);
        if (!gone) {
          toButton();
        }
      }
      onEnded("made");
      void readAgain();
    } else if (outcome.notMade === true) {
      onEnded("refused");
    }
  };

  return (
    <div ref={view} className="flex flex-col gap-4">
      <h4 ref={heading} tabIndex={-1} className="font-medium outline-none">
        {t("me.security.app-add")}
      </h4>
      {/* The failure of a code that may have confirmed the app says what is uncertain. */}
      {!unsure && <p>{doubts ? t("me.security.app-unsure") : t("me.security.app-old-works")}</p>}
      <QrCode text={uri} label={t("invitation.qr-code")} />
      {key !== "" && (
        <>
          <div className="flex flex-col gap-1">
            <p className="font-medium">{t("invitation.key")}</p>
            <SecretText>{grouped}</SecretText>
          </div>
          <CopyButton name={t("me.security.app-copy")} text={key} />
        </>
      )}
      <p>{t("me.security.app-shown-once")}</p>
      <form
        ref={form}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(false);
        }}
      >
        <ChangeFailure failure={wrong === undefined ? failure : undefined} notDone={t("me.security.app-unsure")} busy={busy} onRetry={() => void submit(true)} />
        <CodeField label={t("login.code")} inputRef={field} value={code} readOnly={busy} onChange={setCode} error={short ? t("recovery.email-code-missing") : wrong && texts.text(wrong)} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            className={CARD_BUTTON}
            onClick={() => {
              flushSync(drop);
              toButton();
            }}
          >
            {t("me.verify.cancel")}
          </Button>
          {/* Not the primary button: a view has one, and the section's is "Byt lösenord". */}
          <Button type="submit" variant="outline" className={CARD_BUTTON} busy={busy} disabledReason={online ? undefined : t("outside.needs-connection")}>
            {t("me.security.app-confirm")}
          </Button>
        </div>
        <CardStatus told={waits ? WAITS : saysUnsure ? UNSURE : undefined} />
      </form>
    </div>
  );
}
