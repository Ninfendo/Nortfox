// SPDX-License-Identifier: AGPL-3.0-only

// Enter that is held down presses a button again each time that the key
// repeats, and what the first press shows may have the focus by then: the QR
// code's full screen would open and close for as long as the key is down, and
// "Stäng" would go on to "Förläng tiden" (docs/design/screens/login.md,
// section 4). So a button of the BankID view that gives the focus to another
// one, or that the focus comes to so, takes the first press alone. A Space
// that is held down presses once by itself, as it comes up.

import type { KeyboardEvent } from "react";

/** A button's onKeyDown: the first press of Enter goes through, and none that repeats. */
export function ignoreHeldEnter(event: KeyboardEvent): void {
  if (event.repeat && event.key === "Enter") {
    event.preventDefault();
  }
}
