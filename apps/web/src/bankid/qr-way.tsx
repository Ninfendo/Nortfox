// SPDX-License-Identifier: AGPL-3.0-only

// The QR code of a BankID order for another device (issue #153, section 9;
// docs/design/screens/login.md, section 4): the code, which is a button, the
// time that it has left, and "Förläng tiden" from 30 seconds left, next in
// the Tab order. The code changes each second and the button stays, so the
// focus stays on it, and a screen reader hears its name and no picture.
// "Förläng tiden" goes when it is pressed, and gives the focus to the code.
//
// The button is a plain one: each style of packages/ui sizes a picture in
// its own Button as an icon, 16 px. What a press opens, the code in full
// screen, comes with slice 2f's part 6.

import { Button } from "@nortfox/ui";
import { useRef } from "react";
import { clockOf } from "../shared/clock-of.ts";
import { QrCode } from "../shared/qr-code.tsx";
import { useBankIdTexts } from "./texts.ts";
import { EXTENDS_FROM_S } from "./time-left.tsx";

export interface QrWayProps {
  /** What the code holds now. It stays in memory, as the component's props. */
  readonly qrData: string;
  readonly secondsLeft: number;
  readonly online: boolean;
  readonly onExtend: () => void;
}

export function QrWay({ qrData, secondsLeft, online, onExtend }: QrWayProps) {
  const { t } = useBankIdTexts();
  const code = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={code} type="button" aria-label={t("bankid-view.qr-code")} className="self-center">
        <QrCode text={qrData} />
      </button>
      <p aria-hidden className="text-center tabular-nums">
        {t("bankid-view.time-left", { time: clockOf(secondsLeft) })}
      </p>
      {secondsLeft <= EXTENDS_FROM_S && (
        <Button
          type="button"
          variant="outline"
          className="h-10 w-full"
          disabledReason={online ? undefined : t("outside.needs-connection")}
          onClick={() => {
            onExtend();
            code.current?.focus();
          }}
        >
          {t("bankid-view.extend")}
        </Button>
      )}
    </>
  );
}
