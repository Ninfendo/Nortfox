// SPDX-License-Identifier: AGPL-3.0-only

// The verification dialog (docs/design/screens/profile.md, The verification
// dialog; plan 2.7; issue #148, The verification): one change of the
// person's NortFox ID, and the proof given for that change alone. The opener
// gives it the change and its call, and the dialog asks for "Lösenord",
// sends the two together and gives the answer back. The rows of
// Personuppgifter open it from their "Spara", and the changes of the other
// sections do from their own buttons. A change with a field or a title of
// its own, such as "Lägg till personnummer", has them in the same dialog,
// since dialogs never stack.
//
// - The focus starts in "Lösenord", or in the change's own field, and Tab
//   stays inside. Esc and "Avbryt" close the dialog, and the focus goes to
//   what the opener says: the control that opened it, or the one that stands
//   there once the change is saved. Once the dialog has gone, and the page
//   shows its notice and the saved value, the page brings that control into
//   the window (shared/in-view.ts). A press outside does nothing, and leaves
//   the focus in the field: the second half of a double-click on "Spara"
//   falls there, and what was typed must not go with a stray one. Only the
//   dialog that deletes the NortFox ID closes on one, as on "Avbryt"
//   (`closesOutside`; issue #148).
// - An empty password sends nothing. A wrong one shows on the field, and a
//   refusal with no field at the top (change-failure.tsx). A field of the
//   opener's page, such as a name's, shows its own: the dialog closes.
// - An opener may read what its words of a refusal need before the refusal
//   shows, such as a company's name (`beforeRefusal`), and draw it
//   (`draw`). The dialog is busy until then.
// - "Försök igen" and a new password send the same change with the same key
//   (use-change.ts).
// - A dialog that closes while its change runs sends no more, but the change
//   may be made: the opener is then told of it still, and also of one that
//   the person gave up on after a try that got no answer. An opener whose
//   words for such a try say that the change may be made has them in the
//   dialog also when the try has no look of its own, as when the connection
//   went with the answer.
// - A file of the app that fails while the dialog is open reloads the page
//   only once it has closed (app/chunk-reload.tsx).
// - When the session cannot be read after another tab's news, the dialog
//   leaves the screen with its page, and comes back with it and with what was
//   typed (shared/over-page.ts).
// - The typed password lives in the form's state. The form goes as the
//   dialog closes, also when the browser leaves the page
//   (shared/secret-views.ts), and an empty one stands in its place while the
//   dialog fades. The field that goes is emptied (shared/fields.tsx).
//
// BankID verifies a change too in a session from a BankID login, when the
// change says so (`bankId`; bankid-choice.tsx). "Verifiera med BankID" under
// the field puts BankID in the password's place, and what was typed goes;
// "Använd lösenord i stället" puts it back, empty. Neither sends anything,
// and what the last try said goes with the proof that it was of.
//
// - The primary button starts an order, and is busy until the order has ended
//   and the change that follows it too. The change goes with the order's id
//   once the order is complete, as it was when the order started, and with
//   the key that it had with the password.
// - An order that failed, and a change that is refused for its order, say so
//   at the top, never on a field, and the primary starts a new one. When the
//   server fails at the start nothing of the change was sent, so the look
//   says nothing of the change. A refused start names the change's fields as
//   the change's own refusal does, so the opener's page shows it.
// - A change that got no answer may be made, so "Försök igen" sends the same
//   order again with the same key, and the server gives its first answer. It
//   starts a new order when the change has altered since.
// - An order that runs may be left for the password. One whose change runs may
//   not: the change goes on. Nor may a change with the password be left for
//   BankID.

import type { Problem, Session, Verification } from "@nortfox/client";
import { Button, Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@nortfox/ui";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useHoldsReload } from "../../app/chunk-reload.tsx";
import { GivesFocus } from "../../app/gives-focus.tsx";
import type { OrderState } from "../../bankid/use-order.ts";
import { PasswordField } from "../../shared/fields.tsx";
import { bringIntoView, bringsFocusIntoView, focusWrong } from "../shared/in-view.ts";
import { useDialogOver } from "../shared/over-page.ts";
import { useSecretView } from "../shared/secret-views.ts";
import { useMeTexts } from "../texts.ts";
import { BankIdPlace, ORDER_FAILED, useBankIdChoice, type AskedOrder, type BankIdChange } from "./bankid-choice.tsx";
import { ChangeFailure, saysNotDone } from "./change-failure.tsx";
import { fieldText } from "./refusal-texts.ts";
import { isUnanswered, useChange, useClosed, type ChangeOptions, type Heard } from "./use-change.ts";

/** A button whose words break onto more lines in a narrow window, and with a large text. */
const BREAKS = "min-h-fit max-w-full py-1 whitespace-normal";

/** The fields of a change that has them in its dialog. What they hold is the opener's, which drops it when the dialog closes. */
export interface OwnFields {
  /** Draws them, before "Lösenord"; `refused` is the refusal that one of them shows, and `busy` says that the change runs. */
  readonly draw: (refused: Problem | undefined, busy: boolean) => ReactNode;
  /** The first of them, which has the focus when the dialog opens, and when one of them is wrong. */
  readonly first: RefObject<HTMLInputElement | null>;
  /** Whether they hold what they must, as the person sends the change; one that does not says so itself. */
  readonly check: () => boolean;
  /** Whether one of them shows this refusal. */
  readonly takes: (problem: Problem) => boolean;
}

export interface VerifyDialogProps<B extends object, T, H = undefined> {
  readonly session: Session;
  readonly open: boolean;
  /** What the change sends, without its verification. */
  readonly change: B;
  /** Sends the change with the password, in the field that its operation takes the verification in. */
  readonly send: (change: B, verification: Verification, options: ChangeOptions) => Promise<T>;
  /** How BankID may verify the change too; without it only the password may. */
  readonly bankId?: BankIdChange<B, T> | undefined;
  /** What the page has of what the answer holds, asked as the change is sent: onDone gets it back, since an answer that comes late may be older than what the page has then (use-change.ts). */
  readonly had?: ((change: B) => H) | undefined;
  /** The change is made. The dialog has closed, or had closed before the answer came, which is `late` then: an opener drops a secret of a late answer, since the person has gone from it. */
  readonly onDone: (answer: T, had: H, late: boolean) => void;
  /** Whether the opener shows this refusal itself, on a field of its page. The dialog then closes. */
  readonly onRefused?: ((problem: Problem) => boolean) | undefined;
  /** Hears each refusal of the change before it shows, and what it gives back is waited for (use-change.ts). */
  readonly beforeRefusal?: Heard | undefined;
  /** The look of a refusal that the opener draws itself, at the top of the dialog; undefined for the others (change-failure.tsx). */
  readonly draw?: ((problem: Problem) => ReactNode) | undefined;
  /** The person gave up on the change after a try that got no answer, so it may be made: for an opener that says so, as no read tells what became of it, or none has yet (use-change.ts). */
  readonly onUnsure?: (() => void) | undefined;
  /** Closes the dialog. */
  readonly onClose: () => void;
  /** Whether a press outside closes the dialog too. */
  readonly closesOutside?: true | undefined;
  /** What takes the focus when the dialog has closed, asked then; null for what had it before. */
  readonly finalFocus: () => HTMLElement | null;
  /** The dialog's title, text and primary button, when the change has its own. */
  readonly title?: string | undefined;
  readonly text?: string | undefined;
  readonly primary?: { readonly label: string; readonly destructive?: boolean } | undefined;
  /** What did not happen when the server failed; "Ändringen är inte sparad." by default. */
  readonly notDone?: string | undefined;
  /** Whether `notDone` says that the change may be made all the same. The dialog then says it for as long as that is so, not in the look of a failure alone. */
  readonly mayBeMade?: true | undefined;
  readonly fields?: OwnFields | undefined;
}

export function VerifyDialog<B extends object, T, H = undefined>(props: VerifyDialogProps<B, T, H>) {
  const { open, onClose, closesOutside, finalFocus, fields } = props;
  const password = useRef<HTMLInputElement>(null);
  // Set while the dialog is open.
  const closes = open ? onClose : undefined;
  useSecretView(closes);
  const isOpen = closes !== undefined;
  useHoldsReload(isOpen);
  const { shows, keepMounted } = useDialogOver(isOpen);
  // The key takes the form, with the password, from the document as the dialog closes, not when it has faded.
  return (
    // The dialog opens from the opener alone, so it asks for one change only: to close.
    <Dialog open={shows} onOpenChange={onClose} onOpenChangeComplete={bringsFocusIntoView} disablePointerDismissal={closesOutside !== true}>
      <DialogContent
        showCloseButton={false}
        keepMounted={keepMounted}
        initialFocus={fields?.first ?? password}
        finalFocus={finalFocus}
        className="w-[440px] max-w-[calc(100%-2rem)] sm:max-w-[calc(100%-2rem)]"
      >
        <VerifyForm key={open ? "open" : "closed"} dialog={props} passwordField={password} />
      </DialogContent>
    </Dialog>
  );
}

interface VerifyFormProps<B extends object, T, H> {
  readonly dialog: VerifyDialogProps<B, T, H>;
  readonly passwordField: RefObject<HTMLInputElement | null>;
}

/** A try of the change: what it changes, by which its key is known (use-change.ts), and what sends it with its proof. */
interface Try<B, T> {
  readonly change: B;
  readonly send: (options: ChangeOptions) => Promise<T>;
}

/** An order that is complete, whose id is the proof of a try. */
interface Proof<B, T> {
  readonly orderId: string;
  readonly order: AskedOrder<B, T>;
}

/** What the dialog holds while it is open, with the password and the order in its state. */
function VerifyForm<B extends object, T, H>({ dialog, passwordField }: VerifyFormProps<B, T, H>) {
  const { session, change, send, had, bankId, onDone, onRefused, beforeRefusal, draw, onUnsure, onClose, title, text, primary, notDone, mayBeMade, fields } = dialog;
  const texts = useMeTexts();
  const { t } = texts;
  const [password, setPassword] = useState("");
  const [missing, setMissing] = useState(false);
  const own = useChange(({ send: sends }: Try<B, T>, options) => sends(options), had && (({ change: goes }) => had(goes)), onUnsure, beforeRefusal);
  const { run, waits, unsure, online, clear } = own;
  const choice = useBankIdChoice(session.method === "bankid" ? bankId : undefined, change);
  // Whether an order was the proof of the last try, and that order, when the try got no answer.
  const [byOrder, setByOrder] = useState(false);
  const lost = useRef<Proof<B, T> | undefined>(undefined);
  const primaryButton = useRef<HTMLButtonElement>(null);
  const link = useRef<HTMLButtonElement>(null);
  const closed = useClosed();
  const busy = own.busy || choice.runs;
  // The same refusal says that the password is wrong, or that the order is.
  const refusedOrder = byOrder && own.failure?.kind === "refused" && own.failure.problem.code === "verification-failed";
  const failure = choice.failure ?? (refusedOrder ? ORDER_FAILED : own.failure);
  const saysUnsure = mayBeMade === true && unsure && !busy && !saysNotDone(own.failure);
  useEffect(() => {
    if (saysUnsure) {
      // The text pushes the buttons down.
      bringIntoView(document.activeElement);
    }
  }, [saysUnsure]);

  /** What a refusal says of "Lösenord", in the change's verification or beside its fields. Other refusals point at the verification too, and say nothing of the password. */
  const ofPassword = (problem: Problem) => (problem.code === "verification-failed" ? (fieldText(problem, "/verification") ?? fieldText(problem, "/password")) : undefined);

  const problem = failure?.kind === "refused" ? failure.problem : undefined;
  const refused = problem !== undefined && fields?.takes(problem) === true ? problem : undefined;
  const wrong = problem === undefined ? undefined : ofPassword(problem);
  useEffect(() => {
    if (refused !== undefined) {
      focusWrong(fields?.first.current);
    } else if (wrong !== undefined) {
      focusWrong(passwordField.current);
    }
  }, [failure]);

  /** Sends the change. `proof` is the order that verifies it, when it is not the password. */
  const make = async (goes: Try<B, T>, again: boolean, proof?: Proof<B, T>) => {
    lost.current = undefined;
    setByOrder(proof !== undefined);
    const outcome = await run(goes, again);
    if (outcome.done) {
      const late = closed();
      if (!late) {
        onClose();
      }
      onDone(outcome.answer, outcome.had, late);
    } else if (isUnanswered(outcome.failure)) {
      lost.current = proof;
    } else if (outcome.failure?.kind === "refused" && onRefused?.(outcome.failure.problem) === true) {
      onClose();
    }
  };

  /** Sends the change with the order that verifies it. */
  const makeWith = (proof: Proof<B, T>, again: boolean) => {
    const { orderId, order } = proof;
    return make({ change: order.change, send: (options) => order.send(order.change, { bankIdOrderId: orderId }, options) }, again, proof);
  };

  const submit = async (again: boolean) => {
    if (busy) {
      return;
    }
    const { start } = choice;
    // What is wrong shows before its field gets the focus.
    const first = flushSync(() => {
      const wrongField = fields !== undefined && !fields.check() ? fields.first : undefined;
      const lacks = start === undefined && password === "";
      setMissing(lacks);
      const field = wrongField ?? (lacks ? passwordField : undefined);
      if (field !== undefined || start !== undefined) {
        clear();
      }
      return field;
    });
    if (first !== undefined) {
      focusWrong(first.current);
    } else if (start === undefined) {
      await make({ change, send: (options) => send(change, { password }, options) }, again);
    } else {
      lost.current = undefined;
      start();
    }
  };

  /** "Försök igen": the same change with the same order, when it may be made. */
  const retry = () => {
    const last = lost.current;
    if (last !== undefined && last.order.what === choice.what) {
      void makeWith(last, true);
    } else {
      void submit(true);
    }
  };

  /** Puts BankID in the password's place, or the password in BankID's. */
  const choose = (withBankId: boolean) => {
    if (own.busy) {
      return;
    }
    lost.current = undefined;
    // Twice: what was typed, or the last code, is in React's other copy of the form too (shared/secret-views.ts).
    for (let copy = 0; copy < 2; copy += 1) {
      flushSync(() => {
        setPassword("");
        setMissing(false);
        clear();
        choice.choose(withBankId);
      });
    }
    const control = withBankId ? link.current : passwordField.current;
    control?.focus();
    bringIntoView(control);
  };

  const hears = (said: OrderState) => {
    if (said.phase === "ended" && said.end.why === "call" && said.end.failure.kind === "refused" && onRefused?.(said.end.failure.problem) === true) {
      onClose();
    } else {
      choice.hears(said);
    }
  };
  const label = primary?.label ?? t("recovery.verify");

  return (
    <form
      noValidate
      className="flex min-w-0 flex-col gap-4 wrap-anywhere **:scroll-my-2"
      onSubmit={(event) => {
        event.preventDefault();
        // React brings the event of a form in a portal to the form that the dialog stands in, too.
        event.stopPropagation();
        void submit(false);
      }}
    >
      <DialogHeader>
        <DialogTitle>{title ?? t("me.verify.title")}</DialogTitle>
        <DialogDescription>{text ?? (choice.offered ? t("me.verify.intro-bankid") : t("me.verify.intro"))}</DialogDescription>
      </DialogHeader>
      {/* An order's failure may go by itself, with its button: a new order runs, or a late word of the old one says that it does. */}
      <GivesFocus to={primaryButton}>
        <ChangeFailure
          failure={refused === undefined && wrong === undefined ? failure : undefined}
          notDone={choice.failure === undefined ? (notDone ?? t("me.verify.not-saved")) : t("me.verify.bankid-failed")}
          busy={busy}
          onRetry={retry}
          draw={draw}
        />
      </GivesFocus>
      {fields?.draw(refused, busy)}
      {/* The way back goes with the focus on it when BankID may no longer verify the change. */}
      <GivesFocus to={passwordField}>
        {choice.start === undefined ? (
          <>
            <PasswordField
              label={t("login.password")}
              autoComplete="current-password"
              inputRef={passwordField}
              value={password}
              readOnly={busy}
              onChange={setPassword}
              hint={session.method === "bankid" && bankId === undefined ? t("me.verify.password-only") : undefined}
              error={missing ? t("me.verify.password-missing") : wrong === undefined ? undefined : texts.text(wrong)}
            />
            {choice.offered && (
              <Button
                type="button"
                variant="outline"
                className={BREAKS}
                onClick={() => {
                  choose(true);
                }}
              >
                {t("me.verify.with-bankid")}
              </Button>
            )}
          </>
        ) : (
          <BankIdPlace
            button={label}
            order={choice.order}
            runs={choice.runs}
            code={choice.code}
            link={link}
            onPassword={() => {
              choose(false);
            }}
            onSaid={hears}
            onComplete={async (orderId, order) => {
              choice.takes();
              await makeWith({ orderId, order }, false);
            }}
          />
        )}
      </GivesFocus>
      <p role="status" className="text-sm empty:sr-only">
        {waits ? t("me.refusal.idempotency-key-in-use") : choice.code === undefined ? saysUnsure && notDone : t("me.verify.bankid-waits")}
      </p>
      {/* Under one another on a narrow window, and where a large text leaves no room beside, in the order that Tab takes them. */}
      <DialogFooter className="flex-col flex-wrap">
        <DialogClose render={<Button type="button" variant="outline" />}>{t("me.verify.cancel")}</DialogClose>
        <Button ref={primaryButton} type="submit" variant={primary?.destructive === true ? "destructive" : "default"} className={BREAKS} busy={busy} disabledReason={online ? undefined : t("outside.needs-connection")}>
          {label}
        </Button>
      </DialogFooter>
    </form>
  );
}
