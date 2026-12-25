// SPDX-License-Identifier: AGPL-3.0-only

// The side panel "Utseende" (docs/design/theming.md, The switcher; rules.md,
// section 8), 420 px at the right edge, which the user menu opens. It is not
// modal: the page beside it stays in use and changes with each choice, Tab
// leaves the panel at both ends, and a click on the page does not close it.
// Its header, with the save's status line and "Stäng", and its footer stay in
// view while the settings scroll. "Stäng" goes under the title where the two
// do not fit beside each other, as with a larger font in the browser. What
// scrolls is no Tab stop of its own: a browser makes one of a box that
// scrolls and holds no control that Tab can reach, as while focus is outside
// the panel.
// Under 768 px it covers the screen as a modal sheet. When the window goes
// under 768 px while the panel is open, it becomes that sheet if the person
// is in it. With focus elsewhere, on the page or in a dialog over it, it
// closes: a sheet would cover what the person uses, with focus behind it.
// It opens with focus on "Stäng", which "Utseende" in the user menu gives
// focus to again while it is open. Esc closes the menu or the dialog that is
// open over it first. When it closes with focus in it, focus goes to the
// user menu's button, or to the sheet's toggle where that button is in the
// closed sheet; focus elsewhere on the page stays there.
// The router keeps whether it is open, so it stays open when the frame goes
// with its company: focus then belongs to the switcher (frame.tsx), and
// neither the panel that goes nor the one that comes moves it. The router
// closes it on the page "Mitt utseende", which has the same controls: from
// "Öppna som sida", focus goes to that page's content.

import { Button, Dialog, DialogClose, SheetContent, SheetTitle, useSidebar } from "@nortfox/ui";
import { X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { Link } from "react-router";
import { appPath } from "../app/go.tsx";
import { useFrameAppearance } from "../app/appearance.ts";
import { useLookLost } from "../app/person-look.tsx";
import { useTexts } from "../app/texts.tsx";
import { APPEARANCE_PATH } from "./path.ts";
import { SaveStatusLine } from "./save-status.tsx";
import { ResetButton, SourceText, Switcher } from "./switcher.tsx";

const SLOT = "appearance-panel";

/** Whether focus is in the panel. */
const focusInside = () => (document.activeElement?.closest(`[data-slot=${SLOT}]`) ?? null) !== null;

export interface AppearancePanelProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Whether the frame shows the page with the same controls. */
  readonly onItsPage: boolean;
  /** Its "Stäng". */
  readonly closeRef: RefObject<HTMLButtonElement | null>;
  /** The user menu's button, which gets focus when the panel closes. */
  readonly opener: RefObject<HTMLButtonElement | null>;
  /** The sheet's toggle, "Öppna menyn", which gets it when the button is in the closed sheet. */
  readonly toggle: RefObject<HTMLButtonElement | null>;
}

export function AppearancePanel({ open, onOpenChange, onItsPage, closeRef, opener, toggle }: AppearancePanelProps) {
  const { t } = useTexts();
  const { narrow } = useSidebar();
  const { status } = useFrameAppearance();
  const lookLost = useLookLost();
  // Whether it was open already as the frame came, in a company that the person switched to.
  const kept = useRef(open);
  useEffect(() => {
    if (!open) {
      kept.current = false;
    }
  }, [open]);
  useLayoutEffect(() => {
    if (onItsPage && focusInside()) {
      document.getElementById("content")?.focus();
    }
  }, [onItsPage]);
  const wasNarrow = useRef(narrow);
  useLayoutEffect(() => {
    const cameUnder = narrow && !wasNarrow.current;
    wasNarrow.current = narrow;
    if (cameUnder && open && !focusInside()) {
      onOpenChange(false);
    }
  }, [narrow, open, onOpenChange]);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      modal={narrow}
      disablePointerDismissal={!narrow}
    >
      <SheetContent
        side="right"
        showCloseButton={false}
        data-slot={SLOT}
        initialFocus={() => (kept.current && !narrow ? false : closeRef.current)}
        finalFocus={() => (document.activeElement === document.body || focusInside() ? (opener.current ?? toggle.current ?? false) : false)}
        className={narrow ? "w-full max-w-none gap-0 border-0" : "w-[420px] max-w-none gap-0"}
      >
        <div className="flex shrink-0 flex-col gap-1 border-b border-border px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <SheetTitle>{t("appearance.title")}</SheetTitle>
            <DialogClose ref={closeRef} render={<Button type="button" variant="ghost" size="sm" />}>
              <X aria-hidden />
              {t("dialog.close")}
            </DialogClose>
          </div>
          <SaveStatusLine status={status} lookLost={lookLost} className="min-h-5" />
        </div>
        <div tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto p-4 outline-none">
          <Switcher level={3} />
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-border px-4 py-3">
          <SourceText />
          <Link to={appPath(APPEARANCE_PATH)} className="mr-auto text-sm text-link underline-offset-4 hover:underline">
            {t("appearance.open-as-page")}
          </Link>
          <ResetButton />
        </div>
      </SheetContent>
    </Dialog>
  );
}
