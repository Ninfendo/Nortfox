// SPDX-License-Identifier: AGPL-3.0-only

// The QR code of a BankID order for another device (issue #153, section 9;
// docs/design/screens/login.md, section 4): the code, which is a button, and
// under it the time that it has left with "Förläng tiden" (time-left.tsx),
// next in the Tab order. The code changes each second and the button stays,
// so the focus stays on it, and a screen reader hears its name and no
// picture. "Förläng tiden" goes when it is pressed, and gives the focus to
// the code.
//
// A press on the code shows it in full screen (full-screen.tsx). As that
// opens and as the person closes it, the focus goes to "Förläng tiden" when
// it shows, and else to the code. When the code itself goes, as at the scan,
// so does the full screen, and the view gives the focus to what follows
// (bankid-view.tsx).
//
// The button is a plain one: each style of packages/ui sizes a picture in
// its own Button as an icon, 16 px.

import { useCallback, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ignoreHeldEnter } from "../shared/held-enter.ts";
import { QrCode } from "../shared/qr-code.tsx";
import { FullScreen } from "./full-screen.tsx";
import { useBankIdTexts } from "./texts.ts";
import { TimeLeft } from "./time-left.tsx";

export interface QrWayProps {
  /** What the code holds now. It stays in memory, as the component's props. */
  readonly qrData: string;
  readonly secondsLeft: number;
  readonly online: boolean;
  /** A press that opens or closes the full screen puts other controls under the pointer: the page takes no second half of a double-click. */
  readonly onPress: () => void;
  readonly onExtend: () => void;
}

export function QrWay({ qrData, secondsLeft, online, onPress, onExtend }: QrWayProps) {
  const { t } = useBankIdTexts();
  const code = useRef<HTMLButtonElement>(null);
  const extend = useRef<HTMLButtonElement>(null);
  const [isFull, setIsFull] = useState(false);
  const close = useCallback(() => {
    // Off the page first: while it stands there, the full screen lets nothing behind it have the focus.
    flushSync(() => {
      setIsFull(false);
    });
    (extend.current ?? code.current)?.focus();
  }, []);
  return (
    <>
      <button
        ref={code}
        type="button"
        aria-label={t("bankid-view.qr-code")}
        className="self-center"
        onKeyDown={ignoreHeldEnter}
        onClick={() => {
          onPress();
          setIsFull(true);
        }}
      >
        <QrCode text={qrData} />
      </button>
      <TimeLeft
        secondsLeft={secondsLeft}
        online={online}
        extendRef={extend}
        onExtend={() => {
          onExtend();
          code.current?.focus();
        }}
      />
      {isFull && (
        <FullScreen
          qrData={qrData}
          secondsLeft={secondsLeft}
          online={online}
          onExtend={onExtend}
          onClose={close}
          onPressClose={() => {
            onPress();
            close();
          }}
        />
      )}
    </>
  );
}
