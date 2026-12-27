// SPDX-License-Identifier: AGPL-3.0-only

// Personlig e-post, a row of Personuppgifter (docs/design/screens/
// profile.md, section 1; plan 2.9; issue #148, U3 and U4). The change has
// two steps, and each is a write with a key of its own:
//
// - The new address, with the password alone, also in a session from a
//   BankID login. It goes as it was typed, without spaces first and last
//   (EmailField). updateMe mails six digits to it, and answers the change
//   that then waits, in emailChange. The old address holds meanwhile.
// - The code, which confirmPersonalEmail takes. The code step stands in the
//   row for as long as the person's data have a change that waits, so a
//   reload and another tab show it too, with the time when the code stops
//   working. The right code gives the page the new address, in the session
//   too. A code of fewer than six digits is not sent.
//
// A change ends after 20 minutes, five wrong codes, the right code, or a new
// change in its place, and no answer tells the page which. So a wrong code
// reads the person's data again (getMe), and when the change is gone, and
// the address is the one from before it, the row says that it has ended.
// "Avbryt" and Esc only close the code step, and nothing is sent, since no
// operation ends a change that waits: the row shows the old address, and
// "Ändra" starts a new one. The step then shows again on the next visit to
// the section, or for another change.
//
// A wrong code may be the code of a change that was begun again elsewhere,
// as on a phone. The read after it then brings the new change, whose step
// takes the old one's place with an empty field. It says that the code was
// wrong all the same, until the next try: else the code would just vanish.
// So it does when the page read the new change while the code was checked,
// and the step that sent the code has gone when the refusal comes: the row
// hears of it still. But not once the person has typed in the new step's
// field, whose code is another one, nor when they closed the old step.
//
// The field takes no other code while one is checked. Else a person who sees
// a slip and corrects it would read that the right code is wrong.
//
// The code step takes the focus when it comes after a save, and its text,
// which says where the code went, describes the field: so a screen reader
// reads it then. The step is no dialog, so the person may go on to another
// row while a code is checked, and a wrong one then leaves the focus there
// (shared/gone-from.ts). Else what is wrong with the code comes into the
// window, with the field, which has the focus already (shared/in-view.ts).

import { ApiError, type Me, type Problem, type Profile, type Session } from "@nortfox/client";
import { formatInstant, message, type AnyTextKey, type Message } from "@nortfox/i18n";
import { Button } from "@nortfox/ui";
import { CircleAlert } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useClient } from "../../api/client.ts";
import { useHoldsReload } from "../../app/chunk-reload.tsx";
import { ME_QUERY_KEY } from "../../app/session.tsx";
import { CodeField, EmailField } from "../../shared/fields.tsx";
import { browserZone } from "../activity/when.ts";
import { goneFrom } from "../shared/gone-from.ts";
import { focusWrong } from "../shared/in-view.ts";
import { useMeCache } from "../shared/me-cache.ts";
import { useNotices } from "../shared/notices.tsx";
import { useMeTexts } from "../texts.ts";
import { ChangeFailure } from "../verification/change-failure.tsx";
import { fieldText } from "../verification/refusal-texts.ts";
import { useChange, useClosed, type ChangeOptions } from "../verification/use-change.ts";
import { EditableRow, RowForm } from "./editable-row.tsx";
import type { PersonHad, PersonOnPage } from "./me-changes.ts";

const MISSING = { email: message("recovery.new-email-missing") };

/** A change of the address that waits for its code. */
type EmailChange = NonNullable<Me["emailChange"]>;

/** What tells a change from every other: a new one to the same address stops working at another time. */
const idOf = ({ email, expiresAt }: EmailChange) => `${expiresAt} ${email}`;

/** The change that the row has shown last. */
interface Seen {
  readonly id: string;
  /** The person's address while it waited. */
  readonly old: string;
  /** Whether its code step has closed: the person closed it, or the change is made. */
  readonly closed: boolean;
}

/** Why the server refused a code, for the step of the change that took the place of the one that the code was for. */
interface Refused {
  /** That change. */
  readonly at: string;
  readonly text: Message<AnyTextKey>;
}

export interface EmailRowProps {
  readonly session: Session;
  readonly me: Me;
  readonly person: PersonOnPage;
}

export function EmailRow({ session, me: { user, emailChange }, person }: EmailRowProps) {
  const { t } = useMeTexts();
  const { say } = useNotices();
  const { now, readAgain } = useMeCache();
  const [seen, setSeen] = useState<Seen | undefined>(undefined);
  // The changes whose code this row had sent.
  const [sent, setSent] = useState<ReadonlySet<string>>(new Set());
  const [refused, setRefused] = useState<Refused | undefined>(undefined);
  // The change in whose code step the person has typed last.
  const typedIn = useRef<string | undefined>(undefined);
  const id = emailChange === undefined ? undefined : idOf(emailChange);
  // React renders again at once with the new state, before the children render.
  if (id !== undefined && id !== seen?.id) {
    setSeen({ id, old: user.email, closed: false });
  }
  const open = seen?.closed === false;
  /** The code was refused: the page reads whether its change waits still. */
  const readAfter = async (text: Refused["text"]) => {
    await readAgain();
    const waits = now().getQueryData<Me>(ME_QUERY_KEY)?.emailChange;
    const at = waits && idOf(waits);
    // Not of the step that the code was typed in, which says it itself, nor of a new one that the person has typed in since.
    if (at !== undefined && at !== typedIn.current) {
      setRefused({ at, text });
    }
  };
  return (
    <EditableRow
      session={session}
      label={t("me.personal.email")}
      values={{ email: user.email }}
      missing={MISSING}
      changeOf={(values) => values}
      person={person}
      onSaved={({ emailChange: waits }, { email }) => {
        // No code was sent when the address was the person's already.
        if (waits?.email === email) {
          setSent((before) => new Set(before).add(idOf(waits)));
        }
      }}
      fields={(field) => {
        const { value, onChange, error } = field("email");
        return <EmailField label={t("me.personal.email")} value={value} onChange={onChange} error={error} />;
      }}
      step={
        emailChange === undefined || !open
          ? undefined
          : (moveFocus) => (
              <CodeStep
                key={id}
                change={emailChange}
                sentNow={sent.has(idOf(emailChange))}
                refused={refused?.at === id ? refused?.text : undefined}
                person={person}
                onType={() => {
                  typedIn.current = id;
                }}
                onTry={() => {
                  setRefused(undefined);
                }}
                onRefused={(text) => void readAfter(text)}
                onDone={(profile, had) => {
                  person.takeProfile(profile, had);
                  say(message("me.notice.email"));
                }}
                onClose={() => {
                  moveFocus();
                  setSeen((shown) => shown && { ...shown, closed: true });
                }}
              />
            )
      }
    >
      {user.email}
      {emailChange === undefined && open && user.email === seen.old && <Ended />}
    </EditableRow>
  );
}

/** What the row says under the address once a change has ended without its code. */
function Ended() {
  const { t } = useMeTexts();
  return (
    <p role="alert" data-look="refusal" className="mt-1 flex items-start gap-2 rounded-lg bg-destructive-tint p-3 text-destructive-ink">
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>{t("me.personal.email-ended")}</span>
    </p>
  );
}

/** What a refusal says of the code. */
const wrongCode = (problem: Problem | undefined) => problem && fieldText(problem, "/code");

interface CodeStepProps {
  readonly change: EmailChange;
  /** Whether the row has just had the code sent; else it says when the code stops working. */
  readonly sentNow: boolean;
  /** Why the server refused the code that was sent for the change before this one. */
  readonly refused: Refused["text"] | undefined;
  readonly person: PersonOnPage;
  /** The person types in the field. */
  readonly onType: () => void;
  /** A code is on its way, or one is too short: `refused` is over. */
  readonly onTry: () => void;
  /** The server refused the code. The step may have gone before that, with its change, but the person did not close it. */
  readonly onRefused: (text: Refused["text"]) => void;
  /** The new address is the person's. The step has closed, or closed before the answer came. */
  readonly onDone: (profile: Profile, had: PersonHad) => void;
  readonly onClose: () => void;
}

/** "Verifieringskod", which makes the new address the person's. What it holds goes with it. */
function CodeStep({ change, sentNow, refused, person, onType, onTry, onRefused, onDone, onClose }: CodeStepProps) {
  const texts = useMeTexts();
  const { t } = texts;
  const client = useClient();
  const input = useRef<HTMLInputElement>(null);
  const textId = useId();
  const [code, setCode] = useState("");
  const [short, setShort] = useState(false);
  // Whether the person closed the step: they gave up on the code.
  const gaveUp = useRef(false);
  const close = () => {
    gaveUp.current = true;
    onClose();
  };
  /** Sends the code, and tells the row of a refusal: useChange tells nobody of one that comes once the step has gone. */
  const send = async (body: { readonly code: string }, options: ChangeOptions) => {
    try {
      return await client.confirmPersonalEmail(body, options);
    } catch (error) {
      const text = error instanceof ApiError ? wrongCode(error.problem) : undefined;
      if (text !== undefined && !gaveUp.current) {
        onRefused(text);
      }
      throw error;
    }
  };
  const { run, busy, waits, failure, online, clear } = useChange(send, () => person.sends({ email: null }));
  const closed = useClosed();
  // A file that fails must not reload the page under what the person types, or while the code runs.
  useHoldsReload(code !== "");
  const wrong = failure === undefined ? refused : failure.kind === "refused" ? wrongCode(failure.problem) : undefined;
  useEffect(() => {
    if (wrong !== undefined && !goneFrom(input.current?.form)) {
      focusWrong(input.current);
    }
  }, [failure, refused]);

  const submit = async (again: boolean) => {
    const tooShort = code.length < 6;
    flushSync(() => {
      onTry();
      setShort(tooShort);
      if (tooShort) {
        clear();
      }
    });
    if (tooShort) {
      focusWrong(input.current);
      return;
    }
    const outcome = await run({ code }, again);
    if (outcome.done) {
      if (!closed()) {
        onClose();
      }
      onDone(outcome.answer, outcome.had);
    }
  };

  return (
    <RowForm label={t("me.personal.email")} onSend={() => void submit(false)} onClose={close}>
      <ChangeFailure failure={wrong === undefined ? failure : undefined} notDone={t("me.verify.not-saved")} busy={busy} onRetry={() => void submit(true)} />
      <p id={textId}>{sentNow ? t("me.personal.email-sent", { address: change.email }) : t("me.personal.email-waits", { address: change.email, time: formatInstant(change.expiresAt, browserZone()) })}</p>
      <CodeField
        label={t("recovery.email-code")}
        inputRef={input}
        value={code}
        readOnly={busy}
        onChange={(typed) => {
          onType();
          setCode(typed);
        }}
        describedBy={textId}
        error={short ? t("recovery.email-code-missing") : wrong === undefined ? undefined : texts.text(wrong)}
      />
      {/* It says aria-live too, so the text is read behind another row's dialog (shared/notices.tsx). */}
      <p role="status" aria-live="polite" className="text-sm empty:sr-only">
        {waits && t("me.refusal.idempotency-key-in-use")}
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={close}>
          {t("me.verify.cancel")}
        </Button>
        <Button type="submit" busy={busy} disabledReason={online ? undefined : t("outside.needs-connection")}>
          {t("recovery.verify")}
        </Button>
      </div>
    </RowForm>
  );
}
