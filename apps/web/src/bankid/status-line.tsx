// SPDX-License-Identifier: AGPL-3.0-only

// The status line of the BankID view (issue #153, section 9;
// docs/design/screens/login.md, section 4): BankID's message for the order
// that waits (status-texts.ts), which a screen reader hears politely each
// time that its words change. So it stays in the page as long as the view
// does, also empty: a region that comes with its words says nothing. A new
// order behind the QR code, and a new hint code with the same message, change
// nothing in it. It can take the focus, for the text that a scan brings.

import type { Ref } from "react";
import { pendingText, type Way } from "./status-texts.ts";
import { useBankIdTexts } from "./texts.ts";

export interface StatusLineProps {
  readonly way: Way;
  /** Whether an order waits: the line is empty when none does. */
  readonly waits: boolean;
  /** BankID's last hint code, or none before the first. */
  readonly hintCode?: string | undefined;
  readonly ref?: Ref<HTMLParagraphElement> | undefined;
}

export function StatusLine({ way, waits, hintCode, ref }: StatusLineProps) {
  const texts = useBankIdTexts();
  return (
    <p ref={ref} role="status" tabIndex={-1} className="text-center empty:sr-only">
      {waits && texts.text(pendingText(hintCode, way))}
    </p>
  );
}
