// SPDX-License-Identifier: AGPL-3.0-only

// "Återställningskod", the dialog that shows a new recovery code once
// (docs/design/screens/profile.md, section 2; plan 2.12; issue #148, Shown
// once). The old code stopped working as this one was made, so the person
// must say that they have saved it before the dialog closes: until the box is
// ticked, Esc and a press outside do nothing, and "Tillbaka" and "Fortsätt"
// say at the box what is missing. That text stands over the box, not under its
// words as a field's error does: with a large font those are higher than the
// window, and the box and its error must both show. The dialog has no close
// button.
//
// The code lives in its card's state alone, in a box that the close empties
// (shared/secret-views.ts), never in a cache, an address or storage. It goes
// when the dialog closes, with the card, and when the browser leaves the
// page, whether or not the box is ticked: the browser may keep the page as
// it stands. The browser's Back takes the dialog with its section too. When
// it goes before the box is ticked, the card is told, since the person may
// have no code that works: also when it goes with the session. What the
// dialog holds gets the box, not the code as a text: React keeps what it got
// last for longer.
//
// The dialog leaves the screen, and comes back with its code, while the
// session cannot be read after another tab's news (shared/over-page.ts). The
// code goes from its elements then too: Base UI holds those of a dialog that
// has left the screen, for as long as the section shows. And a file of the
// app that fails reloads the page only once the dialog has closed
// (app/chunk-reload.tsx): a reload would not bring the code back.

import type { RecoveryCode } from "@nortfox/client";
import { Button, Checkbox, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, FieldError } from "@nortfox/ui";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useHoldsReload } from "../../app/chunk-reload.tsx";
import { SecretText } from "../../shared/secret-text.tsx";
import { bringsFocusIntoView, focusWrong } from "../shared/in-view.ts";
import { useDialogOver } from "../shared/over-page.ts";
import { useSecretBox, useSecretView, type SecretBox } from "../shared/secret-views.ts";
import { useMeTexts } from "../texts.ts";
import { CopyButton } from "./card.tsx";
import { CodeFileButton } from "./code-file.tsx";

/** What a box holds once its dialog has closed. */
const NONE: RecoveryCode = { code: "" };

/** The box while there is no code to show, and the dialog is closed. */
export const CLOSED: SecretBox<RecoveryCode> = { secret: NONE };

/** The checkbox: ticked or not, and whether a press has asked for the tick. */
type Tick = "clear" | "missing" | "ticked";

export interface RecoveryDialogProps {
  /** The code, which opens the dialog, or CLOSED. */
  readonly made: SecretBox<RecoveryCode>;
  /** The dialog's heading, which has the focus as it opens. */
  readonly heading: RefObject<HTMLHeadingElement | null>;
  /** Takes the code from the card, which closes the dialog. */
  readonly onClose: () => void;
  /** The code has gone from the page with the box clear, so the person may have no code. */
  readonly onUnsaved: () => void;
  /** What takes the focus once the dialog has closed. */
  readonly finalFocus: () => HTMLElement | null;
}

export function RecoveryDialog({ made, heading, onClose, onUnsaved, finalFocus }: RecoveryDialogProps) {
  const [tick, setTick] = useState<Tick>("clear");
  const open = made !== CLOSED;
  // What a code that goes now tells the card.
  const goes = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    goes.current = open && tick !== "ticked" ? onUnsaved : undefined;
  });
  const drop = useCallback(() => {
    goes.current?.();
    made.secret = NONE;
    setTick("clear");
    onClose();
  }, [made, onClose]);
  // The dialog goes with its section, once the card says that it has left the page (useTold).
  useEffect(
    () => () => {
      goes.current?.();
    },
    [],
  );
  useSecretView(open ? drop : undefined);
  useSecretBox(made, NONE);
  useHoldsReload(open);
  // The code and its box are in the state here and in the card, so the dialog need not stay in the document while the page is covered.
  const { shows } = useDialogOver(open);
  const ticked = tick === "ticked";
  return (
    <Dialog
      open={shows}
      disablePointerDismissal={!ticked}
      onOpenChange={() => {
        if (ticked) {
          drop();
        }
      }}
      onOpenChangeComplete={bringsFocusIntoView}
    >
      <DialogContent
        showCloseButton={false}
        initialFocus={heading}
        finalFocus={finalFocus}
        className="w-[440px] max-w-[calc(100%-2rem)]"
      >
        {/* The key takes the code, and the address of its file, from the document as the dialog closes or leaves the screen, not when it has faded. */}
        <CodeOnce key={shows ? "open" : "closed"} made={shows ? made : CLOSED} heading={heading} tick={tick} onTick={setTick} onClose={drop} />
      </DialogContent>
    </Dialog>
  );
}

interface CodeOnceProps {
  readonly made: SecretBox<RecoveryCode>;
  readonly heading: RefObject<HTMLHeadingElement | null>;
  readonly tick: Tick;
  readonly onTick: (tick: Tick) => void;
  readonly onClose: () => void;
}

/** What the dialog holds: the code, how to save it, and the box that says that it is saved. */
function CodeOnce({ made, heading, tick, onTick, onClose }: CodeOnceProps) {
  const { t } = useMeTexts();
  const box = useRef<HTMLElement>(null);
  const errorId = useId();
  const missing = tick === "missing";
  const { code } = made.secret;
  /** "Tillbaka" and "Fortsätt", which both need the box. */
  const leave = () => {
    if (tick === "ticked") {
      onClose();
      return;
    }
    // What is missing shows before the box gets the focus.
    flushSync(() => {
      onTick("missing");
    });
    focusWrong(box.current);
  };
  return (
    <div className="flex min-w-0 flex-col gap-4 wrap-anywhere **:scroll-my-2">
      <DialogHeader>
        <DialogTitle ref={heading} tabIndex={-1} className="outline-none">
          {t("recovery.code")}
        </DialogTitle>
        <DialogDescription>{t("me.security.recovery-once")}</DialogDescription>
      </DialogHeader>
      <p className="font-medium">{t("me.security.recovery-important")}</p>
      <p>{t("me.security.recovery-tip")}</p>
      <SecretText>{code}</SecretText>
      <div className="flex flex-wrap gap-2">
        <CopyButton name={t("me.security.recovery-copy")} text={code} />
        <CodeFileButton code={code} />
      </div>
      <Field data-invalid={missing}>
        <FieldError id={errorId}>{missing && t("me.security.recovery-not-saved")}</FieldError>
        <label className="flex items-start gap-3">
          <Checkbox
            ref={box}
            required
            className="mt-0.5"
            checked={tick === "ticked"}
            aria-invalid={missing}
            aria-describedby={missing ? errorId : undefined}
            onCheckedChange={(checked) => {
              onTick(checked ? "ticked" : "clear");
            }}
          />
          <span className="min-w-0">{t("me.security.recovery-saved")}</span>
        </label>
      </Field>
      {/* Under one another on a narrow window, in the order that Tab takes them. */}
      <DialogFooter className="flex-col">
        <Button type="button" variant="outline" onClick={leave}>
          {t("recovery.back")}
        </Button>
        <Button type="button" onClick={leave}>
          {t("recovery.continue")}
        </Button>
      </DialogFooter>
    </div>
  );
}
