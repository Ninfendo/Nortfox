// SPDX-License-Identifier: AGPL-3.0-only

// What a page of /me draws over itself: a dialog, and the open list of a
// Select. Each stands outside the page in the document, over everything.
// When the page is covered, as while the session cannot be read after
// another tab's news (app/kept-page.tsx), it would stand over what shows in
// the page's place, and keep the focus and every press from it. So it leaves
// the screen then. A dialog comes back with the page and holds what it held,
// such as a typed password, a secret shown once or a change that runs. A list
// holds nothing that the person has done, and stays closed.
//
// A press outside a dialog takes no focus from it, whether or not it closes
// the dialog. The browser would give the focus to the page's body, and what
// is typed next would go nowhere.

import { useEffect, useState } from "react";
import { useCovered } from "../../app/kept-page.tsx";

export interface DialogOver {
  /** Whether the dialog is on the screen: its Dialog's `open`. */
  readonly shows: boolean;
  /** Its DialogContent's prop. Set once the page has been covered while the dialog is open. */
  readonly keepMounted: boolean;
}

/** Lets a press outside the dialog take no focus. */
function keepsFocus(event: MouseEvent): void {
  if ((event.target as Element).closest("[role=dialog]") === null) {
    event.preventDefault();
  }
}

/** A dialog that its opener has open, or not. */
export function useDialogOver(open: boolean): DialogOver {
  const covered = useCovered();
  const [keepMounted, setKeepMounted] = useState(false);
  const keeps = open && (covered || keepMounted);
  // React renders again at once with the new state, before the children render.
  if (keepMounted !== keeps) {
    setKeepMounted(keeps);
  }
  const shows = open && !covered;
  useEffect(() => {
    if (shows) {
      document.addEventListener("mousedown", keepsFocus);
    }
    return () => {
      document.removeEventListener("mousedown", keepsFocus);
    };
  }, [shows]);
  return { shows, keepMounted: keeps };
}

export interface ListOver {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

/** The list of a Select: the two props that open and close it. */
export function useListOver(): ListOver {
  const covered = useCovered();
  const [open, setOpen] = useState(false);
  // React renders again at once with the new state, before the children render.
  if (open && covered) {
    setOpen(false);
  }
  return { open, onOpenChange: setOpen };
}
