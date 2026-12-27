// SPDX-License-Identifier: AGPL-3.0-only

// The reason of a control that cannot be used now, as a tooltip over it on
// hover and on focus (docs/design/rules.md, section 7). It looks as the
// tooltip of popover.tsx does, but it is a part of its own: the login page's
// buttons have a reason while the browser is offline, and Base UI's tooltip,
// with its positioner, would take the web app's first file over its budget.
// It stands above its control, or under it where the window has no room
// above, inside the window's edges, and follows the control when the page
// scrolls. It does not know what stands there, so a control with a text right
// above it asks for it under itself. There it goes as near to its control
// and to the window's edge as it must, before it goes above. Esc hides it.
// It is drawing only: the control carries the same text as its accessible
// description, so the tooltip is hidden from a screen reader, and it takes
// no click.

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** The room between the tooltip and its control, and between it and the window's edges, in pixels. */
const GAP = 6;
const EDGE = 8;

export interface ReasonTipProps {
  /** The control that the tooltip stands over. */
  readonly control: HTMLElement;
  /** Whether it stands under the control, unless the window has no room for it there. */
  readonly under: boolean;
  /** Hides the tooltip, as Esc does. */
  readonly onHide: () => void;
  readonly children: ReactNode;
}

export function ReasonTip({ control, under, onHide, children }: ReasonTipProps) {
  const [{ left, top }, setPlace] = useState({ left: 0, top: 0 });
  // Places the tooltip before the browser paints it, and again as the page scrolls or the window changes.
  const placed = useCallback(
    (tip: HTMLDivElement) => {
      const place = () => {
        const over = control.getBoundingClientRect();
        const { width, height } = tip.getBoundingClientRect();
        const middle = over.left + (over.width - width) / 2;
        const above = over.top - height - GAP;
        const below = over.bottom + GAP;
        const lowest = document.documentElement.clientHeight - height;
        setPlace({
          left: Math.max(EDGE, Math.min(middle, document.documentElement.clientWidth - width - EDGE)),
          top: under && over.bottom <= lowest ? Math.min(below, lowest) : above < EDGE ? below : above,
        });
      };
      place();
      window.addEventListener("scroll", place, true);
      window.addEventListener("resize", place);
      return () => {
        window.removeEventListener("scroll", place, true);
        window.removeEventListener("resize", place);
      };
    },
    [control, under],
  );
  useEffect(() => {
    const pressed = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onHide();
      }
    };
    document.addEventListener("keydown", pressed, true);
    return () => {
      document.removeEventListener("keydown", pressed, true);
    };
  }, [onHide]);
  return createPortal(
    <div
      ref={placed}
      data-slot="reason-tip"
      aria-hidden
      className="cn-tooltip-content pointer-events-none fixed isolate z-50 w-fit max-w-xs bg-foreground text-background"
      style={{ left, top }}
    >
      {children}
    </div>,
    document.body,
  );
}
