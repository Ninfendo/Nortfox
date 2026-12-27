// SPDX-License-Identifier: AGPL-3.0-only

// Enter that is held down presses a button again each time that the key
// repeats, also once the half second is over in which the page takes no click
// (shared/second-click.ts), and what the first press shows may have the focus
// by then: the QR code's full screen would open and close for as long as the
// key is down, and "Stäng" would go on to "Förläng tiden"
// (docs/design/screens/login.md, section 4). So the buttons of the BankID view
// that the focus comes to in that way, and the help's, which keeps it, take
// the first press alone. "Stäng" needs no such stop: it is gone by then. A
// Space that is held down presses once by itself, as it comes up.

import type { KeyboardEvent } from "react";

/** A button's onKeyDown: the first press of Enter goes through, and none that repeats. */
export function ignoreHeldEnter(event: KeyboardEvent): void {
  if (event.repeat && event.key === "Enter") {
    event.preventDefault();
  }
}
