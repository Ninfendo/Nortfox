// SPDX-License-Identifier: AGPL-3.0-only

// A field for an amount (issue #13, F2; plan 2.2, D48; docs/design/
// rules.md, sections 1 and 3). It reads what a person types in the screen's
// number form alone, once the field loses focus, or on Enter, which may send
// the form around it. A text that is no amount in that form, or that the two
// forms would read as two different amounts, stays as typed, with its error
// under it, and the caller hears that there is no amount.
//
// The input always holds the amount as its digits and its decimal sign,
// with no group sign, -1234,50 or -1234.50: that is what a person edits and
// copies there, and the value that a screen reader reads. Without focus the
// field shows the amount as Amount does, over the input, which is see-through
// then. The shown amount is for the eye alone and takes no pointer, so a
// click on it opens the input, as Tab does. The box around both is drawn by
// the style's input group, so its border and its ring are there either way.

import { AmountFormatError, editableAmount, parseAmount, type AmountOptions } from "@nortfox/i18n";
import { useId, useState, type ComponentProps } from "react";
import { Amount, useNumberForm } from "./amount.tsx";
import { cn } from "./cn.ts";
import { FieldError, Input } from "./components/field.tsx";

/** Why a text is no amount: it does not read as one, it has more decimals than the currency, or the two number forms read it as two. */
export type AmountFieldError = "bad-format" | "too-many-decimals" | "ambiguous";

const ERRORS: readonly string[] = ["bad-format", "too-many-decimals", "ambiguous"] satisfies readonly AmountFieldError[];

export type AmountFieldProps = AmountOptions &
  Pick<ComponentProps<"input">, "id" | "name" | "required" | "aria-label" | "aria-labelledby" | "aria-describedby"> & {
    /** The amount, in the minor unit of its currency; undefined for none. */
    readonly value: bigint | undefined;
    readonly currency: string;
    /** What was typed, once it is read: the amount, or none, with why when the text is no amount. The caller gives it back as `value`. */
    readonly onValueChange: (value: bigint | undefined, error: AmountFieldError | undefined) => void;
    /** The text of each error, from the caller's catalogue. */
    readonly errorText: (error: AmountFieldError) => string;
    readonly className?: string | undefined;
  };

/** A text that was typed and is not an amount yet, or that is none. */
interface Typed {
  readonly text: string;
  readonly error: AmountFieldError | undefined;
  /** The value that the caller has while this text stands: when it gives another, that one shows. */
  readonly value: bigint | undefined;
}

/** What a text reads as: an amount, no amount for an empty one, or why it is none. */
function read(text: string, currency: string, form: Parameters<typeof parseAmount>[2]): { readonly value: bigint | undefined; readonly error: AmountFieldError | undefined } {
  const written = text.trim();
  if (written === "") {
    return { value: undefined, error: undefined };
  }
  try {
    return { value: parseAmount(written, currency, form), error: undefined };
  } catch (error) {
    if (error instanceof AmountFormatError && ERRORS.includes(error.code)) {
      return { value: undefined, error: error.code as AmountFieldError };
    }
    throw error;
  }
}

export function AmountField({ id, value, currency, allSek = false, onValueChange, errorText, className, "aria-describedby": describedBy, ...props }: AmountFieldProps) {
  const form = useNumberForm();
  const errorId = useId();
  const [focused, setFocused] = useState(false);
  const [typed, setTyped] = useState<Typed | undefined>(undefined);
  const standing = typed !== undefined && typed.value === value ? typed : undefined;
  const digits = value === undefined ? "" : editableAmount(value, currency, form);
  const error = standing?.error;
  const shows = !focused && standing === undefined && value !== undefined;
  const settle = () => {
    // A text nobody changed is the amount that it was written from, also where the two forms would read it as two.
    if (standing === undefined || (standing.text === digits && value !== undefined)) {
      setTyped(undefined);
      return;
    }
    const next = read(standing.text, currency, form);
    setTyped(next.error === undefined ? undefined : { text: standing.text, ...next });
    onValueChange(next.value, next.error);
  };
  return (
    <span data-slot="amount-field" className={cn("flex w-36 flex-col gap-2", className)}>
      <span data-slot="input-group" className="cn-input-group group/input-group relative flex w-full min-w-0 items-center">
        <Input
          autoComplete="off"
          spellCheck={false}
          {...props}
          id={id}
          data-slot="input-group-control"
          className={cn("cn-input-group-input h-full flex-1 text-right font-num tabular-nums", shows && "opacity-0")}
          value={standing?.text ?? digits}
          aria-invalid={error !== undefined || undefined}
          aria-describedby={[describedBy, error !== undefined && errorId].filter(Boolean).join(" ") || undefined}
          onChange={(event) => {
            setTyped({ text: event.target.value, error, value });
          }}
          onFocus={() => {
            setFocused(true);
          }}
          onBlur={() => {
            setFocused(false);
            settle();
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              settle();
            }
          }}
        />
        {shows && (
          <span aria-hidden className="cn-input cn-input-group-input pointer-events-none absolute inset-0 flex h-full items-center justify-end">
            <Amount minor={value} currency={currency} allSek={allSek} />
          </span>
        )}
      </span>
      {error !== undefined && <FieldError id={errorId}>{errorText(error)}</FieldError>}
    </span>
  );
}
