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
//   falls there, and what was typed must not go with a stray one.
// - An empty password sends nothing. A wrong one shows on the field, and a
//   refusal with no field at the top (change-failure.tsx). A field of the
//   opener's page, such as a name's, shows its own: the dialog closes.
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
// change says so (`bankId`). The choice is not built yet: the dialog asks
// for the password, and only the help text knows the difference.

import type { Operations, Problem, Session, Verification } from "@nortfox/client";
import { Button, Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@nortfox/ui";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useHoldsReload } from "../../app/chunk-reload.tsx";
import { PasswordField } from "../../shared/fields.tsx";
import { bringIntoView, bringsFocusIntoView, focusWrong } from "../shared/in-view.ts";
import { useDialogOver } from "../shared/over-page.ts";
import { useSecretView } from "../shared/secret-views.ts";
import { useMeTexts } from "../texts.ts";
import { ChangeFailure, saysNotDone } from "./change-failure.tsx";
import { fieldText } from "./refusal-texts.ts";
import { useChange, useClosed, type ChangeOptions } from "./use-change.ts";

/** The operation of a change that a BankID order can verify, as startBankIdVerification names it. */
export type BankIdOperation = Parameters<Operations["startBankIdVerification"]>[0]["operation"];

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
  /** Sends the change with its verification, in the field that its operation takes it in. */
  readonly send: (change: B, verification: Verification, options: ChangeOptions) => Promise<T>;
  /** The change's operation, when BankID may verify it too; without one only the password may. */
  readonly bankId?: BankIdOperation | undefined;
  /** What the page has of what the answer holds, asked as the change is sent: onDone gets it back, since an answer that comes late may be older than what the page has then (use-change.ts). */
  readonly had?: ((change: B) => H) | undefined;
  /** The change is made. The dialog has closed, or had closed before the answer came, which is `late` then: an opener drops a secret of a late answer, since the person has gone from it. */
  readonly onDone: (answer: T, had: H, late: boolean) => void;
  /** Whether the opener shows this refusal itself, on a field of its page. The dialog then closes. */
  readonly onRefused?: ((problem: Problem) => boolean) | undefined;
  /** The person gave up on the change after a try that got no answer, so it may be made: for an opener that says so, as no read tells what became of it, or none has yet (use-change.ts). */
  readonly onUnsure?: (() => void) | undefined;
  /** Closes the dialog. */
  readonly onClose: () => void;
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
  const { open, onClose, finalFocus, fields } = props;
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
    <Dialog open={shows} onOpenChange={onClose} onOpenChangeComplete={bringsFocusIntoView} disablePointerDismissal>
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

/** What the dialog holds while it is open, with the password in its state. */
function VerifyForm<B extends object, T, H>({ dialog, passwordField }: VerifyFormProps<B, T, H>) {
  const { session, change, send, had, bankId, onDone, onRefused, onUnsure, onClose, title, text, primary, notDone, mayBeMade, fields } = dialog;
  const texts = useMeTexts();
  const { t } = texts;
  const [password, setPassword] = useState("");
  const [missing, setMissing] = useState(false);
  const { run, busy, waits, failure, unsure, online, clear } = useChange((input: { readonly change: B; readonly password: string }, options) => send(input.change, { password: input.password }, options), had && (({ change: goes }) => had(goes)), onUnsure);
  const closed = useClosed();
  const saysUnsure = mayBeMade === true && unsure && !busy && !saysNotDone(failure);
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

  const submit = async (again: boolean) => {
    // What is wrong shows before its field gets the focus.
    const first = flushSync(() => {
      const wrongField = fields !== undefined && !fields.check() ? fields.first : undefined;
      setMissing(password === "");
      const field = wrongField ?? (password === "" ? passwordField : undefined);
      if (field !== undefined) {
        clear();
      }
      return field;
    });
    if (first !== undefined) {
      focusWrong(first.current);
      return;
    }
    const outcome = await run({ change, password }, again);
    if (outcome.done) {
      const late = closed();
      if (!late) {
        onClose();
      }
      onDone(outcome.answer, outcome.had, late);
    } else if (outcome.failure?.kind === "refused" && onRefused?.(outcome.failure.problem) === true) {
      onClose();
    }
  };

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
        <DialogDescription>{text ?? t("me.verify.intro")}</DialogDescription>
      </DialogHeader>
      <ChangeFailure
        failure={refused === undefined && wrong === undefined ? failure : undefined}
        notDone={notDone ?? t("me.verify.not-saved")}
        busy={busy}
        onRetry={() => {
          void submit(true);
        }}
      />
      {fields?.draw(refused, busy)}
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
      <p role="status" className="text-sm empty:sr-only">
        {waits ? t("me.refusal.idempotency-key-in-use") : saysUnsure && notDone}
      </p>
      {/* Under one another on a narrow window, in the order that Tab takes them. */}
      <DialogFooter className="flex-col">
        <DialogClose render={<Button type="button" variant="outline" />}>{t("me.verify.cancel")}</DialogClose>
        <Button type="submit" variant={primary?.destructive === true ? "destructive" : "default"} busy={busy} disabledReason={online ? undefined : t("outside.needs-connection")}>
          {primary?.label ?? t("recovery.verify")}
        </Button>
      </DialogFooter>
    </form>
  );
}
