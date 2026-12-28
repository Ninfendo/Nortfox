// SPDX-License-Identifier: AGPL-3.0-only

// The names on a button of the sidebar that shows initials alone while the
// sidebar is collapsed to its icons: the company switcher's and the user
// menu's (docs/design/app-shell.md: labels remain as tooltips). The button
// itself still holds them for a screen reader.

import { Tooltip, TooltipContent, useSidebar } from "@nortfox/ui";
import { useState, type ReactNode } from "react";

/**
 * The tooltip of such a button, around the button and its NamesTip: none
 * while the names show beside the initials, and none while what the button
 * opens is open. It is not disabled for that, but kept shut: a press keeps a
 * tooltip away until its button loses focus, and the button of a disabled
 * one does not notice that it does. So the names would stay away once Esc
 * has brought focus back to the button. Shift+Tab brings focus back before
 * what the button opened has closed, and nothing asks for the names again
 * once it has, so what focus asked for meanwhile holds. The pointer's wish
 * does not: a click on the button that closes it leaves no names, unless
 * Shift+Tab had brought focus there first.
 */
export function NamesTooltip({ open, children }: { readonly open: boolean; readonly children: ReactNode }) {
  const { state, narrow } = useSidebar();
  // What the button and the pointer asked for last: whether the names show while nothing is open.
  const [shown, setShown] = useState(false);
  // An open ends what was asked for before it: the tooltip that it shuts takes no close from the button as focus leaves.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setShown(false);
    }
  }
  return (
    <Tooltip
      disabled={state === "expanded" || narrow}
      disableHoverablePopup
      open={shown && !open}
      onOpenChange={(shows, details) => {
        if (shows && open && details.reason !== "trigger-focus") {
          details.cancel();
        } else {
          setShown(shows);
        }
      }}
    >
      {children}
    </Tooltip>
  );
}

/** The tooltip beside the button: the name, and the line under it. */
export function NamesTip({ name, more }: { readonly name: string; readonly more: string }) {
  return (
    <TooltipContent side="right" className="flex-col items-start gap-0">
      <span className="font-medium wrap-anywhere">{name}</span>
      <span className="wrap-anywhere">{more}</span>
    </TooltipContent>
  );
}
