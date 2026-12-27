// SPDX-License-Identifier: AGPL-3.0-only

// The time that the QR code of a BankID order has left (issue #153, section
// 9; docs/design/screens/login.md, section 4). The screen shows each second
// (qr-way.tsx), which a screen reader must not hear. TimeSpoken is what it
// hears: a polite region of its own, apart from the status line, whose text
// changes at 5, 4, 3, 2 and 1 minutes and at 50, 40, 30, 20 and 10 seconds
// left, and at no other moment. At 30 seconds it names "Förläng tiden",
// which shows then. As the status line, it stays in the page while the view
// does.

import { message, type BankIdTextKey, type Message } from "@nortfox/i18n";
import { useBankIdTexts } from "./texts.ts";

/** From how many seconds left "Förläng tiden" shows. */
export const EXTENDS_FROM_S = 30;

/** What is said of the time left: of the last moment that has come, the next minute or the next ten seconds up from `seconds`. */
function spokenOf(seconds: number): Message<BankIdTextKey> {
  if (seconds > 50) {
    return message("bankid-view.minutes-left", { count: Math.ceil(seconds / 60) });
  }
  const count = Math.ceil(seconds / 10) * 10;
  return count === EXTENDS_FROM_S ? message("bankid-view.last-seconds") : message("bankid-view.seconds-left", { count });
}

export function TimeSpoken({ secondsLeft }: { readonly secondsLeft: number | undefined }) {
  const texts = useBankIdTexts();
  return (
    <p aria-live="polite" className="sr-only">
      {secondsLeft !== undefined && texts.text(spokenOf(secondsLeft))}
    </p>
  );
}
