// SPDX-License-Identifier: AGPL-3.0-only

// Kortkommandon (issue #13, I32; plan 2.8; docs/design/app-shell.md,
// Kortkommandon; rules.md, section 9; D29): a dialog, 440 px wide and 12 %
// from the top, that lists the keys the current page serves, which its menu
// entry names (menu.ts). In a low window it scrolls. It opens from the user
// menu, or with ? when focus is in no field, the page lists ?, and the
// person's switch "Kortkommandon med en tangent" is on. Focus starts on
// "Stäng"; Esc or "Stäng" closes it, and focus goes back to the control
// that opened it: the user menu's button, or what had focus when ? came. A
// control that has gone meanwhile, as when the window went under 768 px and
// took the sidebar away, gives it to the menu's toggle, "Öppna menyn". A ?
// while the dialog closes opens it again, with the opener it had.
// The switch at its bottom is one of the appearance values (appearance.ts):
// it turns every one-key shortcut off at once, and is saved like them, with
// the status line of theming.md under it.
// Until getMyAppearance has answered with the switch's value, no one-key
// shortcut works, and the switch's place is busy, with a skeleton once the
// read has run 300 ms; when the read fails, the dialog shows the failure's
// kind in place of the switch (rules.md, section 5): the server-failed look
// with "Försök igen", and "Kopiera fel-ID" when the answer gave an error id.
// While "Försök igen" reads again, the look stays and the button is busy,
// with its focus; when the switch comes, it takes that focus. While the read
// waits for the connection, "Kräver anslutning" stands there. Esc and the
// keys with Ctrl do not obey it. Another tab's save of the
// switch holds here at the tab's next read of the session (appearance.ts).
// Under 768 px the sidebar is a sheet, a modal dialog, and dialogs never
// stack (rules.md, section 8): from the sheet, and with ? while it is open,
// the sheet closes, the dialog opens, and when it closes focus goes to the
// sheet's toggle, "Öppna menyn". So does the side panel "Utseende", which
// covers the screen there and is modal too; from 768 px the dialog opens
// over it, and gives focus back to it.

import { Button, Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Switch, useSidebar } from "@nortfox/ui";
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Appearance } from "../app/appearance.ts";
import { Loading } from "../app/loading.tsx";
import { useTexts } from "../app/texts.tsx";
import { SaveStatusLine } from "../appearance/save-status.tsx";
import { RowFailure } from "../companies/row-failure.tsx";
import type { PageKey } from "./menu.ts";

/** Opens Kortkommandon; focus goes back to `from` when it closes, or to the sheet's toggle when it came from the sheet. */
type OpenShortcuts = (from: HTMLElement | null) => void;

const OpenContext = createContext<OpenShortcuts | undefined>(undefined);

/** The way to open Kortkommandon, as the user menu does. */
export function useOpenShortcuts(): OpenShortcuts {
  const open = useContext(OpenContext);
  if (open === undefined) {
    throw new Error("useOpenShortcuts needs the frame's Shortcuts.");
  }
  return open;
}

/** Whether a key press goes to a field: one-key shortcuts never fire there (rules.md, section 9). */
function inField(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false']), [role=textbox], [role=combobox], [role=searchbox]") !== null
  );
}

export interface ShortcutsProps {
  /** The name of the page, which the dialog's line names. */
  readonly page: string;
  /** The keys the page serves. */
  readonly keys: readonly PageKey[];
  readonly appearance: Appearance;
  /** The sheet's toggle, "Öppna menyn", where focus goes when the dialog opened from the sheet closes. */
  readonly toggle: RefObject<HTMLButtonElement | null>;
  /** The side panel "Utseende", which closes first where it covers the screen. */
  readonly panel: { readonly open: boolean; readonly onOpenChange: (open: boolean) => void };
  readonly children: ReactNode;
}

/** The dialog and the ? key, around the frame, whose user menu opens the dialog too. */
export function Shortcuts({ page, keys, appearance, toggle, panel, children }: ShortcutsProps) {
  const { t } = useTexts();
  const { openNarrow, setOpenNarrow, narrow } = useSidebar();
  const [open, setOpen] = useState(false);
  const back = useRef<HTMLElement | null>(null);
  const close = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const switchId = useId();
  const singleKey = appearance.values?.singleKeyShortcuts === true;
  const openShortcuts = useCallback<OpenShortcuts>(
    (from) => {
      if (openNarrow) {
        setOpenNarrow(false);
        back.current = toggle.current;
      } else if (narrow && panel.open) {
        panel.onOpenChange(false);
        back.current = toggle.current;
      } else if (content.current?.contains(from) !== true) {
        // Focus in the dialog itself: it is closing, and opens again with the opener it had.
        back.current = from;
      }
      setOpen(true);
    },
    [openNarrow, setOpenNarrow, narrow, panel, toggle],
  );
  useEffect(() => {
    const pressed = (event: KeyboardEvent) => {
      if (event.key !== "?" || event.ctrlKey || event.metaKey || event.altKey || !singleKey || !keys.includes("?") || open || inField(event.target)) {
        return;
      }
      event.preventDefault();
      const focused = document.activeElement;
      openShortcuts(focused instanceof HTMLElement && focused !== document.body ? focused : null);
    };
    document.addEventListener("keydown", pressed);
    return () => {
      document.removeEventListener("keydown", pressed);
    };
  }, [singleKey, keys, open, openShortcuts]);
  const { status, values } = appearance;
  // A "Försök igen" whose read gave the switch: the switch takes its place, and the focus that went with the button,
  // unless focus had moved on.
  const retried = useRef(false);
  const shown = values !== undefined;
  useLayoutEffect(() => {
    if (!shown || !retried.current) {
      return;
    }
    retried.current = false;
    if (document.activeElement === document.body) {
      document.getElementById(switchId)?.focus();
    }
  }, [shown, switchId]);
  return (
    <OpenContext value={openShortcuts}>
      {children}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          ref={content}
          showCloseButton={false}
          initialFocus={close}
          finalFocus={() => (back.current?.isConnected === false ? toggle.current : back.current) ?? true}
          className="top-[12%] max-h-[calc(88svh-1rem)] w-[440px] max-w-[calc(100%-2rem)] translate-y-0 sm:max-w-[calc(100%-2rem)]"
        >
          <DialogHeader>
            <DialogTitle>{t("shortcuts.title")}</DialogTitle>
            <DialogDescription>{t("shortcuts.intro", { page })}</DialogDescription>
          </DialogHeader>
          <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2">
            {keys.map((key) => (
              <div key={key} className="contents">
                <dt>
                  <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-num text-xs">{key === "?" ? t("shortcuts.key.help") : t("shortcuts.key.close")}</kbd>
                </dt>
                <dd>{key === "?" ? t("shortcuts.action.help") : t("shortcuts.action.close")}</dd>
              </div>
            ))}
          </dl>
          {appearance.failure !== undefined ? (
            <RowFailure
              failure={appearance.failure}
              failedText={t("appearance.read-failed")}
              onRetry={() => {
                retried.current = true;
                appearance.retry();
              }}
              busy={appearance.retrying}
              inForm
            />
          ) : values === undefined && appearance.waits ? (
            <p role="status" className="border-t border-border pt-4 text-sm text-muted-foreground">
              {t("outside.needs-connection")}
            </p>
          ) : values === undefined ? (
            <div aria-busy className="border-t border-border pt-4">
              <Loading rows={1} />
            </div>
          ) : (
            <div className="flex flex-col gap-1 border-t border-border pt-4">
              <div className="flex items-center justify-between gap-4">
                <label htmlFor={switchId}>{t("shortcuts.single-key")}</label>
                <Switch
                  id={switchId}
                  nativeButton
                  render={<button type="button" />}
                  checked={singleKey}
                  onCheckedChange={(checked) => {
                    appearance.change({ ...values, singleKeyShortcuts: checked });
                  }}
                />
              </div>
              <SaveStatusLine status={status} />
            </div>
          )}
          <DialogFooter>
            <DialogClose ref={close} render={<Button type="button" variant="outline" />}>
              {t("dialog.close")}
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </OpenContext>
  );
}
