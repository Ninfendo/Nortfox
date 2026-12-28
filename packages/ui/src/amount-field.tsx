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
// click on it opens the input, as Tab does. While the input shows its own
// text, the code stands where the amount has it, and the text ends before it
// either way. So the digits keep their place, but for the gaps and the group
// signs, which are in the shown amount alone. A click that opens the text
// therefore puts the caret beside the digit that the person clicked, on the
// side of it that was clicked (caretAt). It does so once the mouse is up,
// and only where it came up on the same side of the same digit
// (caretAfterPress): a drag selects as in any field, from the place that the
// browser gave the press, and a caret that is put while the button is down
// would take that place away. The click that brings the window back to the
// field puts its caret so too: the browser gives the field its focus first
// then, which opens it, and tells of the press right after. It tells of a
// finger's tap as of a mouse's press too, but only as the finger lifts, so
// what counts is how soon after the focus the pointer landed. The input
// fills the box, the code's place too, so its focus ring goes around the
// whole. The box is drawn by the style's input group, so its border and its
// ring are there either way. It is 144 px wide (rules.md, section 3), in a
// Field too, and as wide as its amount when that needs more, so no digit and
// no minus is ever cut. The amount keeps its place, unseen, while the input
// is open, so the box stands still.
//
// One line stands under the box: the field's own error, or the caller's of an
// amount that reads well, such as the server's refusal of it, or else the
// help text, whose place an error takes (rules.md, section 3). The caller
// gives the field its texts and draws none of them itself, since only the
// field knows when the line may change: a press of the mouse outside the
// field takes focus from it, and the text is read then, before the click. A
// line that came, went or changed at once would move a button under the field
// from under the pointer, and the browser would give it no click. So what
// stands under and beside the field stays as it is until the mouse is up
// (useStill); the caller, and the input's aria-invalid, have the news at once.
// An error that stands elsewhere, such as over a form, is the caller's own,
// with aria-invalid and the error's id in aria-describedby.

import { editableAmount, readAmount, type AmountOptions, type AmountTextError, type NumberForm } from "@nortfox/i18n";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { Amount, useNumberForm } from "./amount.tsx";
import { cn } from "./cn.ts";
import { FieldDescription, FieldError, Input } from "./components/field.tsx";

/** Why a text is no amount: it does not read as one, it has more decimals than the currency, or the two number forms read it as two. */
export type AmountFieldError = AmountTextError;

export type AmountFieldProps = AmountOptions &
  Pick<ComponentProps<"input">, "id" | "name" | "required" | "disabled" | "aria-label" | "aria-labelledby" | "aria-describedby" | "aria-invalid"> & {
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
    /** The help text under the field. */
    readonly hint?: string | undefined;
    /** The caller's own error of an amount that reads well, such as the server's refusal of it. */
    readonly error?: string | undefined;
    readonly className?: string | undefined;
  };

/** A text that was typed and is not an amount yet, or that is none. */
interface Typed {
  readonly text: string;
  readonly error: AmountFieldError | undefined;
  /** The value that the caller has while this text stands: when it gives another, the text goes. */
  readonly value: bigint | undefined;
}

/** The line under the box: an error, or the help text. */
interface Line {
  readonly text: string;
  readonly wrong: boolean;
}

/** What of the field takes room on the page. */
interface Shape {
  /** The amount that the box makes room for. */
  readonly amount: bigint | undefined;
  /** Whether the input shows its own text, and not the amount. */
  readonly opened: boolean;
  readonly line: Line | undefined;
}

/** How soon after the window's return a pointer lands that brought the window back, in milliseconds: the browser tells of both at once. */
const SAME_PRESS_MS = 100;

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

/**
 * Where in `digits`, the input's text, a press at `x` px on the amount that
 * `shown` shows puts the caret: after each character of it whose middle is
 * left of the press. A group sign and the currency's code are not in the text.
 */
function caretAt(x: number, shown: Element, digits: string): number {
  const texts = document.createTreeWalker(shown, NodeFilter.SHOW_TEXT);
  const character = document.createRange();
  let read = 0;
  let caret = 0;
  while (texts.nextNode()) {
    const text = texts.currentNode as Text;
    for (let at = 0; at < text.length && read < digits.length; at += 1) {
      if (text.data[at] === digits[read]) {
        read += 1;
        character.setStart(text, at);
        character.setEnd(text, at + 1);
        const { left, right } = character.getBoundingClientRect();
        if ((left + right) / 2 < x) {
          caret = read;
        }
      }
    }
  }
  return caret;
}

/**
 * Puts the caret where a press at `x` px on the amount that `shown` shows
 * wants it, once the mouse comes up at the same place in the digits, also
 * when it moved a little on the way. A release at another place ends a drag,
 * and what the browser selected by it stays. The next press drops what the
 * last one still waits for: the second one of a double-click selects.
 */
function caretAfterPress(input: HTMLInputElement, shown: Element, x: number): void {
  const digits = input.value;
  const caret = caretAt(x, shown, digits);
  let wait: number | undefined;
  const up = (event: MouseEvent) => {
    if (caretAt(event.clientX, shown, digits) === caret) {
      // The browser may put its own caret as late as at the release, right after mouseup.
      wait = window.setTimeout(() => {
        input.setSelectionRange(caret, caret);
      });
    }
  };
  const next = () => {
    window.clearTimeout(wait);
    window.removeEventListener("mouseup", up, true);
  };
  window.addEventListener("mouseup", up, { capture: true, once: true });
  window.addEventListener("mousedown", next, { capture: true, once: true });
}

/** The line under the box: the error, if there is one, in the help text's place. */
function lineOf(error: string | undefined, hint: string | undefined): Line | undefined {
  if (error !== undefined) {
    return { text: error, wrong: true };
  }
  return hint === undefined ? undefined : { text: hint, wrong: false };
}

/** The width of the element that takes `measure` as its ref, in px, in the font that has loaded; 0 until it is there. */
function useWidth() {
  const [width, setWidth] = useState(0);
  const measure = useCallback((element: HTMLElement) => {
    // offsetWidth stays the same while a dialog zooms in.
    const observer = new ResizeObserver(() => {
      setWidth(element.offsetWidth);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return { width, measure };
}

export function AmountField({ id, value, currency, allSek = false, onValueChange, errorText, hint, error, className, "aria-describedby": describedBy, "aria-invalid": invalid, ...props }: AmountFieldProps) {
  const form = useNumberForm();
  const codeId = useId();
  const lineId = useId();
  const [focused, setFocused] = useState(false);
  const drawn = useRef<HTMLSpanElement>(null);
  // Whether the window took the focus away with it, which the field gets back at the window's return; and when that last opened the field over the shown amount, by the event's clock.
  const away = useRef(false);
  const openedAt = useRef(Number.NEGATIVE_INFINITY);
  // When the pointer of the press that runs landed, which is long before its mousedown for a finger. A press by an assistive tool may have none.
  const landedAt = useRef<number | undefined>(undefined);
  const [typed, setTyped] = useState<Typed | undefined>(undefined);
  // React renders again at once, so a text that the caller's own value took the place of never shows again.
  if (typed !== undefined && typed.value !== value) {
    setTyped(undefined);
  }
  const digits = value === undefined ? "" : editableAmount(value, currency, form);
  const own = typed?.error;
  const { amount, opened, line } = useStill({ amount: value, opened: focused || typed !== undefined, line: lineOf(own === undefined ? error : errorText(own), hint) }, focused);
  const shows = !opened && amount !== undefined;
  const code = allSek && currency === "SEK" ? undefined : currency;
  // The room that the code takes beside the input's text, with the space at the box's edge.
  const { width: room, measure } = useWidth();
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
      {/* A field that is disabled is dimmed as a whole, once: some of the styles do so themselves. */}
      <span data-slot="input-group" className="cn-input-group group/input-group relative flex w-full min-w-fit items-center has-disabled:opacity-50">
        {amount !== undefined && (
          <span ref={drawn} aria-hidden className={cn("cn-input cn-input-group-input pointer-events-none flex h-full flex-1 items-center justify-end", !shows && "invisible")}>
            <Amount minor={amount} currency={currency} allSek={allSek} />
          </span>
        )}
        <Input
          autoComplete="off"
          spellCheck={false}
          {...props}
          id={id}
          data-slot="input-group-control"
          className={cn("cn-input-group-input absolute inset-0 h-full text-right font-num tabular-nums disabled:opacity-100", shows && "opacity-0 disabled:opacity-0")}
          style={code === undefined ? undefined : { paddingRight: room }}
          value={typed?.text ?? digits}
          aria-invalid={own === undefined && error === undefined ? invalid : true}
          aria-describedby={[describedBy, code !== undefined && codeId, line !== undefined && lineId].filter(Boolean).join(" ") || undefined}
          onChange={(event) => {
            setTyped({ text: event.target.value, error: own, value });
          }}
          onPointerDown={({ timeStamp }) => {
            landedAt.current = timeStamp;
          }}
          onMouseDown={({ button, clientX, currentTarget, shiftKey, timeStamp }) => {
            // The amount keeps its place while it does not show, so a field that the window's return has just opened is measured as it was. The focus may come after the pointer too. A press with Shift selects.
            if (button === 0 && !shiftKey && (shows || (landedAt.current ?? timeStamp) - openedAt.current < SAME_PRESS_MS) && drawn.current !== null) {
              caretAfterPress(currentTarget, drawn.current, clientX);
            }
            openedAt.current = Number.NEGATIVE_INFINITY;
            landedAt.current = undefined;
          }}
          onFocus={({ timeStamp }) => {
            if (shows && away.current) {
              openedAt.current = timeStamp;
            }
            setFocused(true);
          }}
          onBlur={({ currentTarget }) => {
            // The page still names the field as its active element when the window has gone.
            away.current = document.activeElement === currentTarget;
            setFocused(false);
            settle();
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              settle();
            }
          }}
        />
        {code !== undefined && (
          <span ref={measure} aria-hidden id={codeId} data-slot="amount-code" className={cn("cn-input cn-input-group-input pointer-events-none absolute inset-y-0 right-0 flex h-full w-auto items-center pl-0 font-num whitespace-pre", !opened && "invisible")}>
            {` ${code}`}
          </span>
        )}
      </span>
      {/* The line takes the box's width, and never gives it its own. */}
      {line?.wrong === true && (
        <FieldError id={lineId} className="w-0 min-w-full">
          {line.text}
        </FieldError>
      )}
      {line?.wrong === false && (
        <FieldDescription id={lineId} className="w-0 min-w-full">
          {line.text}
        </FieldDescription>
      )}
    </span>
  );
}
