// SPDX-License-Identifier: AGPL-3.0-only

// Enter that is held down presses a button again each time that the key
// repeats, also once the half second is over in which the page takes no click
// (shared/second-click.ts), and what the first press shows may have the focus
// by then: the QR code's full screen would open and close for as long as the
// key is down, "Stäng" would go on to "Förläng tiden", and "Logga in här i
// stället" would send the empty login form that it gives
// (docs/design/screens/login.md, section 4). So the buttons of the BankID view
// that the focus comes to in that way, the help's, which keeps it, the login
// page's sign-in buttons and the login form take the first press alone.
// "Stäng" and "Logga in här i stället" need no such stop: they are gone by
// then. A Space that is held down presses once by itself, as it comes up. The
// pages of /me have a rule of their own (me/shared/second-press.ts).

import type { KeyboardEvent } from "react";

/** The onKeyDown of a button or a form: the first press of Enter goes through, and none that repeats. */
export function ignoreHeldEnter(event: KeyboardEvent): void {
  if (event.repeat && event.key === "Enter") {
    event.preventDefault();
  }
}
