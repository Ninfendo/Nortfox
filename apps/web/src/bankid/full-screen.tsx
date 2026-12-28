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
// a screen reader must go on hearing. So the focus is kept in it here, since
// it must not go where the layer hides it. The page moves it itself at each
// Tab, round the layer's buttons, and leaves none to the browser: Safari on a
// Mac takes Tab past the buttons, and goes to every control by Option with
// Tab. A focus that comes to the page behind the layer in another way, as from
// the browser's own bar, goes back to the nearest end of the layer. A press on
// the white, or on the layer's scroll bar, gives the focus to the layer
// itself: the page behind it would take it else, and the way back would scroll
// a low window up to the code. Esc works wherever the focus is. The layer keeps
// nothing from scrolling, and in a low window it scrolls itself.
//
// It is white in dark mode too, as the QR code's tile (login.md, section 2),
// so all that stands on it has fixed colours: a token of the dark mode would
// be light on the white. Under the system's forced colours the layer takes
// those, and the code alone stays as it is.
//
// The code has its place and its size from the window alone, so it stands
// still while a phone reads it, also when "Förläng tiden" comes. The person
// opens the layer to scan the code, so it starts at its top, where the code
// is, in a low window too: the first focus, which goes to "Förläng tiden" in
// the last 30 seconds, scrolls nothing.

import { Button } from "@nortfox/ui";
import { useCallback, useLayoutEffect, useRef, type CSSProperties } from "react";
import { ignoreHeldEnter } from "../shared/held-enter.ts";
import { QrCode } from "../shared/qr-code.tsx";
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
    (extend.current ?? code.current)?.focus({ preventScroll: true });
  }, []);
  const keys = useCallback(
    (layer: HTMLDivElement) => {
      const buttons = () => [...layer.querySelectorAll("button")];
      const pressed = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          onClose();
        } else if (event.key === "Tab" && !event.ctrlKey && !event.metaKey) {
          event.preventDefault();
          const stops = buttons();
          // -1 when none of them has it, as when the layer itself does: Tab then goes to the first, and Shift with Tab to the last.
          const at = stops.findIndex((stop) => stop === document.activeElement);
          stops.at(event.shiftKey ? Math.max(at, 0) - 1 : (at + 1) % stops.length)?.focus();
        }
      };
      const cameTo = ({ target }: FocusEvent) => {
        const there = target as Node;
        if (!layer.contains(there)) {
          const isBefore = (layer.compareDocumentPosition(there) & Node.DOCUMENT_POSITION_PRECEDING) !== 0;
          buttons().at(isBefore ? 0 : -1)?.focus();
        }
      };
      document.addEventListener("keydown", pressed);
      document.addEventListener("focusin", cameTo);
      return () => {
        document.removeEventListener("keydown", pressed);
        document.removeEventListener("focusin", cameTo);
      };
    },
    [onClose],
  );
  return (
    <div ref={keys} role="dialog" tabIndex={-1} aria-label={t("bankid-view.full-screen")} style={ON_WHITE} className="fixed inset-0 z-50 overflow-y-auto bg-white text-[#1F1F1F] outline-none">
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
          <Button type="button" variant="outline" className={`h-10 w-full ${BUTTON_ON_WHITE}`} onClick={onPressClose}>
            {t("dialog.close")}
          </Button>
        </div>
      </div>
    </div>
  );
}
