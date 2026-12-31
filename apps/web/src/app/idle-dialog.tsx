// SPDX-License-Identifier: AGPL-3.0-only

// The dialog of the warning before the idle sign-out (idle.tsx; issue #13,
// U1; plan 2.9 and D53; docs/design/app-shell.md): an alertdialog, 420 px
// wide, with the time left and one button, "Fortsätt", which has focus. Esc
// does what "Fortsätt" does. A click beside the dialog does nothing. It is
// the one dialog that stacks (rules.md, section 8): it comes over
// Kortkommandon, a sheet or a menu that is open, and leaves what is behind
// it as it is. So no key goes past it: one that is pressed with focus
// elsewhere, as after a click beside the dialog, brings focus back to
// "Fortsätt". When "Fortsätt" fails, the dialog stays with the server-failed
// look, and the time goes on. When that look's button goes with the focus on
// it, as when "Försök igen" gets a 503, whose look has none, focus goes to
// "Fortsätt". While the browser is offline the bar says what needs the
// connection, and "Fortsätt" is aria-disabled with the reason, which Esc
// hides, as it does on any button. The reason stands under "Fortsätt" where
// the window has the room, since the bar stands right above it.
// With a large font in a narrow window the dialog's column gets narrower
// than the button's words and padding, and the words go over the padding. In
// a window under 12 rem wide every style gives the dialog the padding of the
// smallest, so the words stay inside the button also beside a scrollbar.
// The dialog is as high as the window there, as in a low window, and
// scrolls, so while the reason shows it leaves the reason its room under the
// button (the variant cramped, variants.css). Neither that room nor the
// dialog's height moves by a transition, which each style gives every
// value: the part that shows is right at once, and what has focus stays in it.
//
// "Fortsätt" can lie over a control of the page, such as a company of the
// picker. So the dialog stays half a second after a press, busy, also when
// the answer comes sooner: it takes the second half of a double-click, or a
// second Esc. A press starts as the pointer goes down: in a window without
// focus that is the tab's return too, which reads the session, and the
// answer can come before the click. As the dialog closes, focus goes back to
// where it was. A click closes the menu, the select's list or the popover
// that focus was in behind the dialog, as a click beside one does, and what
// had focus goes with it, so focus goes to its control then: the menu's
// button, or the select. Base UI leaves it open, so the dialog closes it. A
// key leaves it open.

import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@nortfox/ui";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { failureAfter, type Failure } from "../api/call.ts";
import { RowFailure } from "../companies/row-failure.tsx";
import { clockOf } from "../shared/clock-of.ts";
import { SECOND_CLICK_MS } from "../shared/second-click.ts";
import { idleWait } from "./idle.tsx";
import { OfflineBar } from "./offline-bar.tsx";
import { useOnline } from "./online.ts";
import { useTexts } from "./texts.tsx";

export interface IdleDialogProps {
  /** The seconds left until the page logs out; undefined while the dialog is not due. */
  readonly left: number | undefined;
  /** "Fortsätt": gives the failure, if any. */
  readonly onKeep: () => Promise<Failure | undefined>;
}

/** How long the dialog stays after a press at the least, in milliseconds: the second half of a double-click comes within that time. */
export const STAYS_MS = SECOND_CLICK_MS;

/**
 * The control of the open menu, list or popover that `element` is in, such as
 * a menu's button; null outside one. A select's list lies in a box, which has
 * focus itself once the pointer has left the list, and the select names the
 * list, not the box.
 */
function controlOf(element: Element | null): HTMLElement | null {
  const box = element?.closest("[data-slot=select-content]");
  const popup = box ? box.querySelector("[role=listbox]") : element?.closest("[role=menu], [data-slot=popover-content]");
  return popup ? document.querySelector<HTMLElement>(`[aria-controls="${popup.id}"]`) : null;
}

/** Whether what `control` opens is open. */
const isOpen = (control: HTMLElement): boolean => control.getAttribute("aria-expanded") === "true";

interface WarningProps extends IdleDialogProps {
  readonly left: number;
  readonly open: boolean;
  /** Whether the session is kept, and the dialog only stays after the press. */
  readonly kept: boolean;
  /** Has the dialog stay from now on. */
  readonly onPress: () => void;
  readonly popup: RefObject<HTMLDivElement | null>;
  readonly button: RefObject<HTMLButtonElement | null>;
}

/** What the dialog holds: new each time that it opens, so a failure of the last time is gone. */
function Warning({ left, open, kept, onPress, onKeep, popup, button }: WarningProps) {
  const { t } = useTexts();
  const { online, recheck } = useOnline();
  const [running, setRunning] = useState(false);
  const busy = running || kept;
  const [failure, setFailure] = useState<Failure | undefined>(undefined);
  const press = useCallback(async () => {
    if (busy || !online || !open) {
      return;
    }
    onPress();
    setRunning(true);
    const failed = await onKeep();
    setRunning(false);
    setFailure((shown) => failed && failureAfter(shown, failed));
    recheck();
  }, [busy, online, open, onPress, onKeep, recheck]);
  // Brings what has focus back into the part of the dialog that shows: the bar or a failure comes above it, or the window gets lower, and the dialog has no more room to grow in.
  const showFocused = useCallback(() => {
    const focused = document.activeElement;
    if (popup.current?.contains(focused) === true) {
      focused?.scrollIntoView({ block: "nearest" });
    }
  }, [popup]);
  useLayoutEffect(() => {
    if (failure !== undefined && document.activeElement === document.body) {
      button.current?.focus();
    }
    showFocused();
  }, [online, failure, button, showFocused]);
  useEffect(() => {
    window.addEventListener("resize", showFocused);
    return () => {
      window.removeEventListener("resize", showFocused);
    };
  }, [showFocused]);
  useEffect(() => {
    if (!open) {
      return undefined;
    }
    // On the way down to the key's target, so before the page's own listeners and those of the dialogs behind this one. On the document, as the reason's tooltip (reason-tip.tsx), which so hears Esc too.
    const pressed = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        void press();
      } else if (!(event.target instanceof Node && popup.current?.contains(event.target) === true)) {
        event.stopPropagation();
        button.current?.focus();
      }
    };
    document.addEventListener("keydown", pressed, { capture: true });
    return () => {
      document.removeEventListener("keydown", pressed, { capture: true });
    };
  }, [open, press, popup, button]);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("idle.title")}</DialogTitle>
        <DialogDescription className="tabular-nums">{t("idle.left", { time: clockOf(left) })}</DialogDescription>
      </DialogHeader>
      {!online && <OfflineBar text={t("idle.offline")} />}
      {failure !== undefined && <RowFailure failure={failure} failedText={t("idle.failed")} onRetry={() => void press()} inForm busy={busy} />}
      <DialogFooter>
        <Button
          ref={button}
          type="button"
          busy={busy}
          disabledReason={online ? undefined : t("outside.needs-connection")}
          reasonUnder
          onClick={() => void press()}
          className={online ? undefined : "cramped:mb-4 cramped:scroll-mb-8 cramped:transition-none"}
        >
          {t("idle.continue")}
        </Button>
      </DialogFooter>
    </>
  );
}

export function IdleDialog({ left, onKeep }: IdleDialogProps) {
  const popup = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // Whether the dialog stays, since the last press was a moment ago, and the wait for that.
  const [stays, setStays] = useState(false);
  const wait = useRef(0);
  const pressed = useCallback(() => {
    idleWait.stop(wait.current);
    setStays(true);
    wait.current = idleWait.start(() => {
      setStays(false);
    }, STAYS_MS);
  }, []);
  const due = left !== undefined;
  const open = due || stays;
  // Half a press with the pointer, also on a button that is busy already. Not while the dialog closes: it would come back.
  const touched = () => {
    if (open) {
      pressed();
    }
  };
  // The control of the menu, list or popover that focus was in as the dialog opened.
  const [control, setControl] = useState<HTMLElement | null>(null);
  // The time that the dialog keeps while it closes.
  const [shown, setShown] = useState(left ?? 0);
  if (due && left !== shown) {
    setShown(left);
  }
  return (
    <Dialog open={open} disablePointerDismissal>
      <DialogContent
        ref={popup}
        role="alertdialog"
        showCloseButton={false}
        initialFocus={() => {
          setControl(controlOf(document.activeElement));
          return button.current;
        }}
        finalFocus={control === null ? undefined : () => isOpen(control) || control}
        className="w-[420px] max-w-[calc(100%-2rem)] grid-cols-1 transition-none tiny:p-4"
        onPointerDown={touched}
        onPointerUp={touched}
        onClick={(event) => {
          // A key's click has no count.
          if (event.detail > 0 && control !== null && isOpen(control)) {
            // Not control.click(), which Base UI takes for a key's: the control would get focus with the ring that a key brings.
            control.dispatchEvent(new PointerEvent("click", { bubbles: true, cancelable: true, detail: 1, pointerType: "mouse" }));
          }
        }}
        onKeyDown={(event) => {
          // Base UI stops Esc alone: any other key would go on to the page's own listeners, such as ?'s of Kortkommandon.
          event.stopPropagation();
        }}
      >
        <Warning left={shown} open={open} kept={open && !due} onPress={pressed} onKeep={onKeep} popup={popup} button={button} />
      </DialogContent>
    </Dialog>
  );
}
