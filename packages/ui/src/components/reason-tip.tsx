// SPDX-License-Identifier: AGPL-3.0-only

// The reason of a control that cannot be used now, as a tooltip over it on
// hover and on focus (docs/design/rules.md, section 7). It looks as the
// tooltip of popover.tsx does, but it is a part of its own: the login page's
// buttons have a reason while the browser is offline, and Base UI's tooltip,
// with its positioner, would take the web app's first file over its budget.
// It stands above its control, or under it where the window has no room
// above, inside the window's edges, and follows the control when the page
// scrolls, and to where it stands once an animation around it has ended: a
// dialog that opens zooms in, and its control may have its reason from the
// start, and the dialog gets lower a moment after a window that does.
// It does not know what stands there, so a control with a text right
// above it asks for it under itself. There it goes as near to its control's
// focus ring and to the window's edge as it must, before it goes above. Esc
// hides it.
// It is drawing only: the control carries the same text as its accessible
// description, so the tooltip is hidden from a screen reader, and it takes
// no click.

import { useCallback, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** The room between the tooltip and its control, and between it and the window's edges, in pixels. */
const GAP = 6;
const EDGE = 8;
/** How far a control's focus ring goes past its edge: 2 px, 2 px from it (docs/design/rules.md, section 9). */
const RING = 4;

/** What may have moved the control under a tooltip that shows. */
const MOVES = ["scroll", "resize", "animationend", "transitionend"];

export interface ReasonTipProps {
  /** The control that the tooltip stands over. */
  readonly control: HTMLElement;
  /** Whether it stands under the control, unless the window has no room for it there, clear of the control's focus ring. */
  readonly under: boolean | undefined;
  /** Hides the tooltip, as Esc does. */
  readonly onHide: () => void;
  readonly children: ReactNode;
}

export function ReasonTip({ control, under, onHide, children }: ReasonTipProps) {
  const [{ translate, top }, setPlace] = useState<CSSProperties>({});
  // Places the tooltip before the browser paints it, and again after each of MOVES, and hears Esc while it stands.
  const placed = useCallback(
    (tip: HTMLDivElement) => {
      const place = () => {
        const over = control.getBoundingClientRect();
        const { width, height } = tip.getBoundingClientRect();
        const { clientWidth, clientHeight } = document.documentElement;
        const middle = over.left + (over.width - width) / 2;
        const above = over.top - height - GAP;
        const below = over.bottom + GAP;
        const lowest = clientHeight - height;
        setPlace({
          // Sideways it moves by `translate`, which leaves it all the room between the window's edges: with its old place as its `left`, a window that got narrower would press it together as it is measured.
          translate: Math.max(0, Math.min(middle, clientWidth - width - EDGE) - EDGE),
          top: under && over.bottom + RING <= lowest ? Math.min(below, lowest) : above < EDGE ? below : above,
        });
      };
      const pressed = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          onHide();
        }
      };
      place();
      const heard = new AbortController();
      const first = { capture: true, signal: heard.signal };
      document.addEventListener("keydown", pressed, first);
      for (const move of MOVES) {
        window.addEventListener(move, place, first);
      }
      return () => {
        heard.abort();
      };
    },
    [control, under, onHide],
  );
  return createPortal(
    <div
      ref={placed}
      data-slot="reason-tip"
      aria-hidden
      className="cn-tooltip-content pointer-events-none fixed isolate z-50 w-fit max-w-xs bg-foreground text-background"
      style={{ left: EDGE, right: EDGE, top, translate }}
    >
      {children}
    </div>,
    document.body,
  );
}
