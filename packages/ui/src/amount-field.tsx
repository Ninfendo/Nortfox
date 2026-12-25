// SPDX-License-Identifier: AGPL-3.0-only

// A field for an amount (issue #13, F2; plan 2.2, D48; docs/design/
// rules.md, sections 1 and 3). It reads what a person types in the screen's
// number form alone, once the field loses focus, or on Enter, which may send
// the form around it. A text that is no amount in that form, or that the two
// forms would read as two different amounts, stays as typed, with its error
// under it, and the caller hears that there is no amount. It goes for good
// once the caller gives another amount.
//
// The input always holds the amount as its digits and its decimal sign,
// with no group sign, -1234,50 or -1234.50: that is what a person edits and
// copies there, and the value that a screen reader reads, with the currency's
// code as its description where Amount shows it. Without focus the
// field shows the amount as Amount does, under the input, which is see-through
// then. The shown amount is for the eye alone and takes no pointer, so a
// click on it opens the input, as Tab does. The box around both is drawn by
// the style's input group, so its border and its ring are there either way.
// The box is 144 px wide (rules.md, section 3), in a Field too, and as wide
// as its amount when that needs more, so no digit and no minus is ever cut.
// The amount keeps its place, unseen, while the input is open, so the box
// stands still.
//
// A caller's own error of an amount that reads well, such as the server's
// refusal of it, is a FieldError beside the field: the caller gives
// aria-invalid, which marks the box as the field's own error does, and the
// error's id in aria-describedby (rules.md, section 3).
//
// A press of the mouse outside the field takes focus from it, and the text
// is read then, before the click. An error that came or went at once would
// move a button under the field from under the pointer, and the browser
// would give it no click. So what stands under and beside the field stays
// as it is until the mouse is up (useStill); the caller, and the input's
// aria-invalid, have the news at once.

import { editableAmount, readAmount, type AmountOptions, type AmountTextError, type NumberForm } from "@nortfox/i18n";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { Amount, useNumberForm } from "./amount.tsx";
import { cn } from "./cn.ts";
import { FieldError, Input } from "./components/field.tsx";

/** Why a text is no amount: it does not read as one, it has more decimals than the currency, or the two number forms read it as two. */
export type AmountFieldError = AmountTextError;

export type AmountFieldProps = AmountOptions &
  Pick<ComponentProps<"input">, "id" | "name" | "required" | "aria-label" | "aria-labelledby" | "aria-describedby" | "aria-invalid"> & {
    /**
     * The amount, in the minor unit of its currency; undefined for none.
     * Another value than the last takes the place of a text that is no
     * amount. Such a text stands beside undefined already, so a caller that
     * empties its form gives the field a new `key` too.
     */
    readonly value: bigint | undefined;
    readonly currency: string;
    /** What was typed, once it is read: the amount, or none, with why when the text is no amount. The caller gives it back as `value`, at once. */
    readonly onValueChange: (value: bigint | undefined, error: AmountFieldError | undefined) => void;
    /** The text of each error, from the caller's catalogue. */
    readonly errorText: (error: AmountFieldError) => string;
    readonly className?: string | undefined;
  };

/** A text that was typed and is not an amount yet, or that is none. */
interface Typed {
  readonly text: string;
  readonly error: AmountFieldError | undefined;
  /** The value that the caller has while this text stands: when it gives another, the text goes. */
  readonly value: bigint | undefined;
}

/** What of the field takes room on the page. */
interface Shape {
  /** The amount that the box makes room for. */
  readonly amount: bigint | undefined;
  /** Whether the input shows its own text, and not the amount. */
  readonly opened: boolean;
  /** The error whose line stands under the box. */
  readonly error: AmountFieldError | undefined;
}

/** What ends a press of the mouse: one that drags something, such as a link, ends with dragend alone, and one that opens a menu may have no mouseup. */
const PRESS_ENDS = ["mouseup", "dragend", "contextmenu"] as const;

/** `shape`, but from a press of the mouse that comes while the field has focus until that press has made its click, the shape from before it. */
function useStill(shape: Shape, focused: boolean): Shape {
  const [still, setStill] = useState<Shape | undefined>(undefined);
  const last = useRef(shape);
  useLayoutEffect(() => {
    last.current = shape;
  });
  useEffect(() => {
    if (!focused) {
      return undefined;
    }
    const down = () => {
      setStill(last.current);
    };
    window.addEventListener("mousedown", down, true);
    return () => {
      window.removeEventListener("mousedown", down, true);
    };
  }, [focused]);
  useEffect(() => {
    if (still === undefined) {
      return undefined;
    }
    let wait: number | undefined;
    const up = () => {
      // The click comes right after mouseup, before any timer.
      wait = window.setTimeout(() => {
        setStill(undefined);
      });
    };
    for (const end of PRESS_ENDS) {
      window.addEventListener(end, up, true);
    }
    return () => {
      window.clearTimeout(wait);
      for (const end of PRESS_ENDS) {
        window.removeEventListener(end, up, true);
      }
    };
  }, [still]);
  return still ?? shape;
}

/** What a text reads as: an amount, no amount for an empty one, or why it is none. */
function read(text: string, currency: string, form: NumberForm): { readonly value: bigint | undefined; readonly error: AmountFieldError | undefined } {
  const written = text.trim();
  if (written === "") {
    return { value: undefined, error: undefined };
  }
  const reading = readAmount(written, currency, form);
  return reading.ok ? { value: reading.minor, error: undefined } : { value: undefined, error: reading.code };
}

export function AmountField({ id, value, currency, allSek = false, onValueChange, errorText, className, "aria-describedby": describedBy, "aria-invalid": invalid, ...props }: AmountFieldProps) {
  const form = useNumberForm();
  const codeId = useId();
  const errorId = useId();
  const [focused, setFocused] = useState(false);
  const [typed, setTyped] = useState<Typed | undefined>(undefined);
  // React renders again at once, so a text that the caller's own value took the place of never shows again.
  if (typed !== undefined && typed.value !== value) {
    setTyped(undefined);
  }
  const digits = value === undefined ? "" : editableAmount(value, currency, form);
  const error = typed?.error;
  const { amount, opened, error: line } = useStill({ amount: value, opened: focused || typed !== undefined, error }, focused);
  const code = allSek && currency === "SEK" ? undefined : currency;
  const settle = () => {
    // A text nobody changed is the amount that it was written from, also where the two forms would read it as two.
    if (typed === undefined || (typed.text === digits && value !== undefined)) {
      setTyped(undefined);
      return;
    }
    const next = read(typed.text, currency, form);
    setTyped(next.error === undefined ? undefined : { text: typed.text, ...next });
    onValueChange(next.value, next.error);
  };
  return (
    <span data-slot="amount-field" className={cn("flex w-fit min-w-36 flex-col gap-2", className)}>
      <span data-slot="input-group" className="cn-input-group group/input-group relative flex w-full min-w-fit items-center">
        {amount !== undefined && (
          <span aria-hidden className={cn("cn-input cn-input-group-input pointer-events-none flex h-full flex-1 items-center justify-end", opened && "invisible")}>
            <Amount minor={amount} currency={currency} allSek={allSek} />
          </span>
        )}
        <Input
          autoComplete="off"
          spellCheck={false}
          {...props}
          id={id}
          data-slot="input-group-control"
          className={cn("cn-input-group-input absolute inset-0 h-full text-right font-num tabular-nums", !opened && amount !== undefined && "opacity-0")}
          value={typed?.text ?? digits}
          aria-invalid={error === undefined ? invalid : true}
          aria-describedby={[describedBy, code !== undefined && codeId, error !== undefined && errorId].filter(Boolean).join(" ") || undefined}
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
      </span>
      {code !== undefined && (
        <span id={codeId} hidden>
          {code}
        </span>
      )}
      {/* The line takes the box's width, and never gives it its own. */}
      {line !== undefined && (
        <FieldError id={errorId} className="w-0 min-w-full">
          {errorText(line)}
        </FieldError>
      )}
    </span>
  );
}
