// SPDX-License-Identifier: AGPL-3.0-only

// The focus of a place whose parts take each other's place: a row of
// Personuppgifter, whose value turns into its fields, and the card
// "Återställning", whose button goes when the person gets a personnummer
// (docs/design/rules.md, section 9). A control that goes takes the focus with
// it, also when another tab made the change, and what the person types next
// would go nowhere. So what comes in its place gets it.

import { useLayoutEffect, useRef, type FocusEvent } from "react";
import { goneFrom } from "./gone-from.ts";

/** The focus of a row whose value and controls take each other's place; `takers` is the selector of what in it can take the focus. */
export function useRowFocus(takers: string) {
  const row = useRef<HTMLDivElement>(null);
  // Whether the person has opened or closed the row, and whether the focus came last to the row. A control that goes tells no blur, and one keeps its focus while the window has none (app/gives-focus.tsx).
  const moves = useRef(false);
  const inside = useRef(false);
  /** What stands first in the row: for one that opens, its first field while it is open, else "Ändra". */
  const first = () => row.current?.querySelector<HTMLElement>(takers) ?? null;
  useLayoutEffect(() => {
    if (moves.current || (inside.current && document.activeElement === document.body)) {
      moves.current = false;
      first()?.focus();
    }
  });
  return {
    row,
    first,
    /** The row opens or closes, and the focus goes to what comes, but not from another place of the page, where the person has gone meanwhile (shared/gone-from.ts). */
    moveFocus: () => {
      moves.current = !goneFrom(row.current);
    },
    onFocus: () => {
      inside.current = true;
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      inside.current = event.target === document.activeElement;
    },
  };
}
