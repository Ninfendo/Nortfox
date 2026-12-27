// SPDX-License-Identifier: AGPL-3.0-only

// The rows of Personuppgifter (docs/design/screens/profile.md, section 1;
// plan 2.9; issue #148): Row, which shows a value beside its label, or under
// it, and EditableRow, whose "Ändra" turns the value into its fields with
// "Avbryt" and "Spara".
//
// - Enter and "Spara" save, and Esc and "Avbryt" close the row and drop what
//   was typed. A value that is as the page has it, but for spaces first and
//   last, just closes the row. An empty field shows its text and takes the
//   focus, the first of them on the page.
// - A value may change under an open row: another tab changed it, or a
//   change is saved whose dialog had closed. What the person has typed then
//   stays, and is compared with the new value, and a field that they have
//   not typed in shows the new one.
// - Then the verification dialog (verification/verify-dialog.tsx) asks for
//   the proof and sends the change with updateMe. It sends what the fields
//   behind it hold then, also when a value has changed since "Spara": the
//   names go together, and another tab's last name must not be undone by
//   one that the row no longer shows. A 400 at one of the row's
//   fields closes the dialog and shows there. The dialog stands beside the
//   row, not in it: React brings its key presses to the elements that it
//   stands in, and its Esc must not close the row.
// - A saved change closes the row, and the page takes the profile that the
//   server answered (me-changes.ts). It is saved also when the person closed
//   the dialog while it ran. The row then stays open when they have typed
//   since. A dialog that they have opened again closes when it asks for what
//   has just been saved, or the change would be made twice, and one that
//   asks for another change stays. An answer that comes after the one to a
//   later change of the same row does and says nothing here: the row shows
//   the later value, and its notice has been said.
// - A saved change that is not made yet has a step of its own (`step`), such
//   as the code of a new e-mail address: it stands in the place of the value
//   and "Ändra" for as long as the opener gives it.
// - The focus goes to the first field when the row opens, and to "Ändra" when
//   it closes. A control of the row that goes with the focus on it, as when
//   an answer comes late, gives it to the first control in its place: else
//   the focus falls to the page's body (docs/design/rules.md, section 9).
// - Under a double press on a button of the row another control comes, such
//   as "Ta bort mobilnummer", or nothing that takes a focus. The page keeps
//   the second half from both (shared/second-press.ts).

import type { Profile, Session } from "@nortfox/client";
import type { AnyTextKey, Message } from "@nortfox/i18n";
import { Button, cn } from "@nortfox/ui";
import { useLayoutEffect, useRef, useState, type ComponentProps, type FocusEvent, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useClient } from "../../api/client.ts";
import { useHoldsReload } from "../../app/chunk-reload.tsx";
import { useOnline } from "../../app/online.ts";
import { TextField, type TextFieldProps } from "../../shared/fields.tsx";
import { goneFrom } from "../shared/gone-from.ts";
import { focusWrong } from "../shared/in-view.ts";
import { useMeTexts } from "../texts.ts";
import { fieldText } from "../verification/refusal-texts.ts";
import { VerifyDialog, type BankIdOperation } from "../verification/verify-dialog.tsx";
import type { PersonChange, PersonOnPage } from "./me-changes.ts";

/** A row's place in its card, which measures itself in the browser's own font size (personal-page.tsx). */
const PLACE = "p-4 wrap-anywhere";
/** The label over its value, or beside it where the card has room, with a third column for the row's button. */
const COLUMNS = "grid grid-cols-1 items-baseline gap-x-4 gap-y-1";
const WITH_VALUE = "min-[768px]:@md:grid-cols-[12rem_minmax(0,1fr)]";
const WITH_BUTTON = "min-[768px]:@md:grid-cols-[12rem_minmax(0,1fr)_auto]";

export interface RowProps {
  readonly label: string;
  /** The id of the control that the label names, when the row's value is one. */
  readonly control?: string | undefined;
  /** What holds the row's focus, for a row whose controls go (useRowFocus). */
  readonly place?: Pick<ComponentProps<"div">, "ref" | "onFocus" | "onBlur"> | undefined;
  readonly children: ReactNode;
}

/**
 * A row of a card: its label, and its value beside it, or under it below 768
 * px and in a card narrower than 28rem. The label's column grows with the
 * browser's font size, and the window does not, so with a large font the
 * window's width alone would leave the value no room.
 */
export function Row({ label, control, place, children }: RowProps) {
  return (
    <div ref={place?.ref} className={cn(PLACE, COLUMNS, WITH_VALUE)} onFocus={place?.onFocus} onBlur={place?.onBlur}>
      <dt className="text-muted-foreground">{control === undefined ? label : <label htmlFor={control}>{label}</label>}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** A value that the person has not given. */
export function Missing() {
  const { t } = useMeTexts();
  return <span className="text-muted-foreground">{t("me.personal.missing")}</span>;
}

/** One thing for each field of a row, by the name that updateMe gives the field. */
type ByField<F extends string, T> = Readonly<Record<F, T>>;

/** What the fields of a row hold. */
export type Values<F extends string> = ByField<F, string>;

/** A text of the pages of /me, in no language yet. */
type Text = Message<AnyTextKey>;

/** The part of a text field that the row holds. */
export type RowField = Pick<TextFieldProps, "value" | "onChange" | "error">;

export type RowTextFieldProps = Pick<TextFieldProps, "label" | "type" | "autoComplete" | "maxLength"> & { readonly field: RowField };

/** A text field of an open row. */
export function RowTextField({ field, label, type, autoComplete, maxLength }: RowTextFieldProps) {
  return <TextField label={label} type={type} autoComplete={autoComplete} maxLength={maxLength} value={field.value} onChange={field.onChange} error={field.error} />;
}

/** What an open row holds. */
interface Draft<F extends string> {
  /** What the person has typed in the fields. One that they have not typed in shows the row's value. It is another object with each letter, so it tells whether they have typed since. */
  readonly typed: Partial<Values<F>>;
  /** What is wrong with each field. */
  readonly wrong: ByField<F, Text | undefined>;
  /** What the verification dialog asks the proof of, while it is open: the values that the fields hold, or that the row's value goes. */
  readonly asks: "values" | "removal" | undefined;
}

export interface EditableRowProps<F extends string> {
  readonly session: Session;
  readonly label: string;
  /** What the row shows while it is closed. */
  readonly children: ReactNode;
  /** The values that the page has now, which the fields open with, in the fields' order on the page. */
  readonly values: Values<F>;
  /** Draws the fields. */
  readonly fields: (field: (name: F) => RowField) => ReactNode;
  /** What an empty field says. */
  readonly missing: ByField<F, Text>;
  /** What updateMe takes for the fields' values, which have no space first or last. */
  readonly changeOf: (values: Values<F>) => PersonChange;
  /** The words of the button that takes the value away, which saves the fields as empty; none while there is nothing to take away. */
  readonly removal?: string | undefined;
  /** The change's operation, when BankID may verify it too (verify-dialog.tsx). */
  readonly bankId?: BankIdOperation | undefined;
  /** What stands in the place of the value and "Ändra" while a saved change waits for more, such as the code of a new address. It calls `moveFocus` before it goes. */
  readonly step?: ((moveFocus: () => void) => ReactNode) | undefined;
  readonly person: PersonOnPage;
  /** The change is saved, and the page has the server's answer. Not told of one that a later change of the row has overtaken. */
  readonly onSaved: (profile: Profile, values: Values<F>) => void;
}

/** A row whose value the person can change. */
export function EditableRow<F extends string>({ session, label, children, values, fields, missing, changeOf, removal, bankId, step, person, onSaved }: EditableRowProps<F>) {
  const texts = useMeTexts();
  const { t } = texts;
  const client = useClient();
  const { online } = useOnline();
  const { row, first, moveFocus, onFocus, onBlur } = useRowFocus("input, button");
  const [draft, setDraft] = useState<Draft<F> | undefined>(undefined);
  // What opened the dialog.
  const opener = useRef<HTMLElement>(null);
  const changeName = useChangeName(label);
  // A file that fails must not reload the page under what the person types.
  useHoldsReload(draft !== undefined);
  const reason = online ? undefined : t("outside.needs-connection");
  const names = Object.keys(values) as F[];
  /** One thing for each field, as `of` gives it. */
  const each = <T,>(of: (name: F) => T) => Object.fromEntries(names.map((name) => [name, of(name)])) as ByField<F, T>;
  const nothing = () => undefined;
  const same = (some: Values<F>, others: Values<F>) => names.every((name) => some[name] === others[name]);
  /** What each field holds now. */
  const held = each((name) => draft?.typed[name] ?? values[name]);
  /** Shows what is wrong with each field, and says whether anything is. */
  const show = (wrong: Draft<F>["wrong"]): boolean => {
    setDraft((before) => before && { ...before, wrong });
    return names.some((name) => wrong[name] !== undefined);
  };
  const edit = () => {
    moveFocus();
    setDraft({ typed: {}, wrong: each(nothing), asks: undefined });
  };
  const close = () => {
    moveFocus();
    setDraft(undefined);
  };
  const ask = (what: "values" | "removal", button: HTMLElement | null) => {
    opener.current = button;
    setDraft((before) => before && { ...before, asks: what });
  };
  /** What the row's change saves. */
  const next = each((name) => (draft?.asks === "removal" ? "" : held[name].trim()));
  const save = (button: HTMLElement | null) => {
    // A value may have a space of its own first or last, as a mobile number that the recovery screen saved.
    if (same(next, each((name) => values[name].trim()))) {
      close();
    } else if (flushSync(() => show(each((name) => (next[name] === "" ? missing[name] : undefined))))) {
      focusWrong(wrongField(row));
    } else {
      ask("values", button);
    }
  };
  const typed = draft?.typed;
  /** Whether what the row now holds is over once `next` is saved: its dialog asks for just that, or nothing was typed since it was sent. A field that nobody typed in shows what was saved. */
  const ends = (now: Draft<F>) =>
    now.asks === undefined ? now.typed === typed : same(each((name) => (now.asks === "removal" ? "" : (now.typed[name] ?? next[name]).trim())), next);
  return (
    <>
      <div ref={row} className={cn(PLACE, draft === undefined && [COLUMNS, step === undefined ? WITH_BUTTON : WITH_VALUE])} onFocus={onFocus} onBlur={onBlur}>
        <dt className={draft === undefined ? "text-muted-foreground" : "sr-only"}>
          {label}
        </dt>
        {draft === undefined && step !== undefined ? (
          <dd>{step(moveFocus)}</dd>
        ) : draft === undefined ? (
          <>
            <dd>{children}</dd>
            <dd>
              <Button type="button" variant="outline" size="sm" aria-label={changeName} disabledReason={reason} onClick={edit}>
                {t("me.personal.change")}
              </Button>
            </dd>
          </>
        ) : (
          <dd>
            <RowForm
              label={label}
              onSend={(form) => {
                save(form.querySelector<HTMLElement>("[type=submit]"));
              }}
              onClose={close}
            >
              {fields((name) => {
                const error = draft.wrong[name];
                return {
                  value: held[name],
                  onChange: (value) => {
                    setDraft({ ...draft, typed: { ...draft.typed, [name]: value } });
                  },
                  error: error === undefined ? undefined : texts.text(error),
                };
              })}
              <div className="flex flex-wrap gap-2">
                {removal !== undefined && (
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-fit max-w-full py-1 whitespace-normal"
                    disabledReason={reason}
                    onClick={(event) => {
                      show(each(nothing));
                      ask("removal", event.currentTarget);
                    }}
                  >
                    {removal}
                  </Button>
                )}
                <div className="ms-auto flex flex-wrap justify-end gap-2">
                  <Button type="button" variant="outline" onClick={close}>
                    {t("me.verify.cancel")}
                  </Button>
                  <Button type="submit" disabledReason={reason}>
                    {t("me.personal.save")}
                  </Button>
                </div>
              </div>
            </RowForm>
          </dd>
        )}
      </div>
      <VerifyDialog
        session={session}
        open={draft?.asks !== undefined}
        change={changeOf(next)}
        send={(change, verification, options) => client.updateMe({ ...change, verification }, options)}
        bankId={bankId}
        had={person.sends}
        onDone={(profile, had) => {
          if (person.takeProfile(profile, had)) {
            setDraft((now) => (now === undefined || ends(now) ? undefined : now));
            onSaved(profile, next);
          }
        }}
        onRefused={(problem) => show(each((name) => fieldText(problem, `/${name}`)))}
        onClose={() => {
          setDraft((before) => before && { ...before, asks: undefined });
        }}
        finalFocus={() => wrongField(row) ?? (opener.current?.isConnected === true ? opener.current : first())}
      />
    </>
  );
}

/** The whole name of a row's "Ändra", such as "Ändra namn", which the form that it opens has too. */
function useChangeName(label: string): string {
  const { t } = useMeTexts();
  return t("me.personal.change-row", { row: label.toLowerCase() });
}

export interface RowFormProps {
  /** The row's label. */
  readonly label: string;
  /** Enter in a field, or the form's button. */
  readonly onSend: (form: HTMLFormElement) => void;
  /** Esc. */
  readonly onClose: () => void;
  readonly children: ReactNode;
}

/** The form of an open row, which Enter sends and Esc closes. */
export function RowForm({ label, onSend, onClose, children }: RowFormProps) {
  const name = useChangeName(label);
  return (
    <form
      noValidate
      aria-label={name}
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSend(event.currentTarget);
      }}
      onKeyDown={(event) => {
        // The Esc that ends the writing of a letter, as with a Japanese keyboard, is not the row's.
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          onClose();
        }
      }}
    >
      {children}
    </form>
  );
}

/** The first field of the row that says that something is wrong with it. */
function wrongField(row: RefObject<HTMLElement | null>): HTMLElement | null | undefined {
  return row.current?.querySelector<HTMLElement>("[aria-invalid=true]");
}

/** The focus of a row whose value and controls take each other's place; `takers` is the selector of what in it can take the focus. */
export function useRowFocus(takers: string) {
  const row = useRef<HTMLDivElement>(null);
  // Whether the person has opened or closed the row, and whether the focus came last to the row. A control that goes tells no blur, and one keeps its focus while the window has none (app/gives-focus.tsx).
  const moves = useRef(false);
  const inside = useRef(false);
  /** What stands first in the row: for one that opens, its first field while it is open, else "Ändra". */
  const first = () => row.current?.querySelector<HTMLElement>(takers) ?? null;
  useLayoutEffect(() => {
    if (moves.current || (inside.current && document.activeElement === document.body)) {
      moves.current = false;
      first()?.focus();
    }
  });
  return {
    row,
    first,
    /** The row opens or closes, and the focus goes to what comes, but not from another place of the page, where the person has gone meanwhile (shared/gone-from.ts). */
    moveFocus: () => {
      moves.current = !goneFrom(row.current);
    },
    onFocus: () => {
      inside.current = true;
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      inside.current = event.target === document.activeElement;
    },
  };
}
