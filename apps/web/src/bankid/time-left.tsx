// SPDX-License-Identifier: AGPL-3.0-only

// The time that the QR code of a BankID order has left (issue #153, section
// 9; docs/design/screens/login.md, section 4). TimeLeft is what the screen
// shows under the code, in the view and in full screen (qr-way.tsx,
// full-screen.tsx): each second, which a screen reader must not hear, and
// "Förläng tiden" from 30 seconds left. TimeSpoken is what a screen reader
// hears: a polite region of its own, apart from the status line, whose text
// changes at 5, 4, 3, 2 and 1 minutes and at 50, 40, 30, 20 and 10 seconds
// left, and at no other moment. At 30 seconds it names "Förläng tiden",
// which shows then. As the status line, it stays in the page while the view
// does.

import { message, type BankIdTextKey, type Message } from "@nortfox/i18n";
import { Button } from "@nortfox/ui";
import type { Ref } from "react";
import { clockOf } from "../shared/clock-of.ts";
import { ignoreHeldEnter } from "../shared/held-enter.ts";
import { useBankIdTexts } from "./texts.ts";

/** From how many seconds left "Förläng tiden" shows. */
const EXTENDS_FROM_S = 30;

export interface TimeLeftProps {
  readonly secondsLeft: number;
  readonly online: boolean;
  readonly onExtend: () => void;
  /** "Förläng tiden", while it shows. */
  readonly extendRef: Ref<HTMLButtonElement>;
  /** Its colours, where they are not the page's. */
  readonly extendClass?: string | undefined;
}

export function TimeLeft({ secondsLeft, online, onExtend, extendRef, extendClass = "" }: TimeLeftProps) {
  const { t } = useBankIdTexts();
  return (
    <>
      <p aria-hidden className="text-center tabular-nums">
        {t("bankid-view.time-left", { time: clockOf(secondsLeft) })}
      </p>
      {secondsLeft <= EXTENDS_FROM_S && (
        <Button ref={extendRef} type="button" variant="outline" className={`h-10 w-full ${extendClass}`} disabledReason={online ? undefined : t("outside.needs-connection")} onKeyDown={ignoreHeldEnter} onClick={onExtend}>
          {t("bankid-view.extend")}
        </Button>
      )}
    </>
  );
}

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
