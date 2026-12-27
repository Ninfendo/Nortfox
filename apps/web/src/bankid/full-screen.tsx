// SPDX-License-Identifier: AGPL-3.0-only

// The QR code of a BankID order in full screen (issue #153, section 9;
// docs/design/screens/login.md, section 4), which a press on the code in the
// view opens (qr-way.tsx): the code as large as the window lets it be, the
// time that it has left, "Förläng tiden" when that shows, and "Stäng". A
// press on the code, "Stäng" and Esc close it. A scan and all that ends the
// order take it away with the code itself.
//
// It is a layer over the page, and no modal dialog: one would silence the
// view's status line and what it says of the time left (time-left.tsx), which
// a screen reader must go on hearing. So Tab goes round in it here, since the
// focus must not go where the layer hides it, and Esc works wherever the
// focus is, also on the page itself after a click on the white. It keeps
// nothing from scrolling, and in a low window it scrolls itself.
//
// It is white in dark mode too, as the QR code's tile (login.md, section 2),
// so all that stands on it has fixed colours: a token of the dark mode would
// be light on the white. Under the system's forced colours the layer takes
// those, and the code alone stays as it is.
//
// The code has its place and its size from the window alone, so it stands
// still while a phone reads it, also when "Förläng tiden" comes.

import { Button } from "@nortfox/ui";
import { useCallback, useLayoutEffect, useRef, type CSSProperties } from "react";
import { QrCode } from "../shared/qr-code.tsx";
import { ignoreHeldEnter } from "./held-enter.ts";
import { useBankIdTexts } from "./texts.ts";
import { TimeLeft } from "./time-left.tsx";

/** The code's side: as wide as the window or as high as it, whichever is less, less the room for the edges and for what stands under the code, and never less than in the view. */
const SIDE = "max(200px, min(100vw - 2rem, 100svh - 11rem))";

/** The focus ring on the white, in light and in dark mode. */
const ON_WHITE = { "--ring": "#1F1F1F" } as CSSProperties;

/** A button on the white: its colours are those of a brand's button (packages/ui, brands/sign-in-button.tsx). */
const BUTTON_ON_WHITE = "border-[#747775] bg-white text-[#1F1F1F] hover:bg-white hover:text-[#1F1F1F] dark:border-[#747775] dark:bg-white dark:hover:bg-white";

export interface FullScreenProps {
  /** What the code holds now. It stays in memory, as the component's props. */
  readonly qrData: string;
  readonly secondsLeft: number;
  readonly online: boolean;
  readonly onExtend: () => void;
  /** Esc. */
  readonly onClose: () => void;
  /** A press on the code or on "Stäng", which puts the view's own controls under the pointer. */
  readonly onPressClose: () => void;
}

export function FullScreen({ qrData, secondsLeft, online, onExtend, onClose, onPressClose }: FullScreenProps) {
  const { t } = useBankIdTexts();
  const code = useRef<HTMLButtonElement>(null);
  const extend = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    (extend.current ?? code.current)?.focus();
  }, []);
  const keys = useCallback(
    (layer: HTMLDivElement) => {
      const pressed = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          onClose();
        } else if (event.key === "Tab" && !event.ctrlKey && !event.altKey && !event.metaKey) {
          const stops = [...layer.querySelectorAll("button")];
          const at = stops.findIndex((stop) => stop === document.activeElement);
          // Past the last one, before the first, and from outside of them.
          if (at === -1 || at === (event.shiftKey ? 0 : stops.length - 1)) {
            event.preventDefault();
            stops.at(event.shiftKey ? -1 : 0)?.focus();
          }
        }
      };
      document.addEventListener("keydown", pressed);
      return () => {
        document.removeEventListener("keydown", pressed);
      };
    },
    [onClose],
  );
  return (
    <div ref={keys} role="dialog" aria-label={t("bankid-view.full-screen")} style={ON_WHITE} className="fixed inset-0 z-50 overflow-y-auto bg-white text-[#1F1F1F]">
      <div style={{ minHeight: "100%" }} className="flex flex-col items-center justify-center gap-3 p-4">
        <button ref={code} type="button" aria-label={t("bankid-view.full-screen-code")} onKeyDown={ignoreHeldEnter} onClick={onPressClose}>
          <QrCode text={qrData} size={SIDE} />
        </button>
        {/* As high as when "Förläng tiden" shows, so the code above does not move when it comes. */}
        <div style={{ minHeight: "8rem" }} className="flex w-full max-w-xs flex-col gap-3">
          <TimeLeft
            secondsLeft={secondsLeft}
            online={online}
            extendRef={extend}
            extendClass={BUTTON_ON_WHITE}
            onExtend={() => {
              onExtend();
              code.current?.focus();
            }}
          />
          <Button type="button" variant="outline" className={`h-10 w-full ${BUTTON_ON_WHITE}`} onKeyDown={ignoreHeldEnter} onClick={onPressClose}>
            {t("dialog.close")}
          </Button>
        </div>
      </div>
    </div>
  );
}
