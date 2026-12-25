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
// connection, and "Fortsätt" is aria-disabled with the reason.

import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@nortfox/ui";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { failureAfter, type Failure } from "../api/call.ts";
import { RowFailure } from "../companies/row-failure.tsx";
import { OfflineBar } from "./offline-bar.tsx";
import { useOnline } from "./online.ts";
import { useTexts } from "./texts.tsx";

export interface IdleDialogProps {
  /** The seconds left until the page logs out; undefined while the dialog is not due. */
  readonly left: number | undefined;
  /** "Fortsätt": gives the failure, if any. */
  readonly onKeep: () => Promise<Failure | undefined>;
}

/** The time left, as minutes and seconds: 1:05. */
function clockOf(seconds: number): string {
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, "0")}`;
}

interface WarningProps extends IdleDialogProps {
  readonly left: number;
  readonly open: boolean;
  readonly popup: RefObject<HTMLDivElement | null>;
  readonly button: RefObject<HTMLButtonElement | null>;
}

/** What the dialog holds: new each time that it opens, so a failure of the last time is gone. */
function Warning({ left, open, onKeep, popup, button }: WarningProps) {
  const { t } = useTexts();
  const { online, recheck } = useOnline();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | undefined>(undefined);
  const press = useCallback(async () => {
    if (busy || !online) {
      return;
    }
    setBusy(true);
    const failed = await onKeep();
    setBusy(false);
    setFailure((shown) => failed && failureAfter(shown, failed));
    recheck();
  }, [busy, online, onKeep, recheck]);
  useLayoutEffect(() => {
    if (failure !== undefined && document.activeElement === document.body) {
      button.current?.focus();
    }
  }, [failure, button]);
  useEffect(() => {
    if (!open) {
      return undefined;
    }
    // Before any other listener of the page, the dialogs' own behind this one among them.
    const pressed = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        void press();
      } else if (!(event.target instanceof Node && popup.current?.contains(event.target) === true)) {
        event.stopPropagation();
        button.current?.focus();
      }
    };
    window.addEventListener("keydown", pressed, { capture: true });
    return () => {
      window.removeEventListener("keydown", pressed, { capture: true });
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
        <Button ref={button} type="button" busy={busy} disabledReason={online ? undefined : t("outside.needs-connection")} onClick={() => void press()}>
          {t("idle.continue")}
        </Button>
      </DialogFooter>
    </>
  );
}

export function IdleDialog({ left, onKeep }: IdleDialogProps) {
  const popup = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const open = left !== undefined;
  // The time that the dialog keeps while it closes.
  const [shown, setShown] = useState(left ?? 0);
  if (open && left !== shown) {
    setShown(left);
  }
  return (
    <Dialog open={open} disablePointerDismissal>
      <DialogContent
        ref={popup}
        role="alertdialog"
        showCloseButton={false}
        initialFocus={button}
        className="w-[420px] max-w-[calc(100%-2rem)] sm:max-w-[calc(100%-2rem)]"
        onKeyDown={(event) => {
          // Base UI stops Esc alone: any other key would go on to the page's own listeners, such as ?'s of Kortkommandon.
          event.stopPropagation();
        }}
      >
        <Warning left={shown} open={open} onKeep={onKeep} popup={popup} button={button} />
      </DialogContent>
    </Dialog>
  );
}
