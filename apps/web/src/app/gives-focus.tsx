// SPDX-License-Identifier: AGPL-3.0-only

// What stands on the page for a while and holds a control, such as the
// server-failed look with its "Försök igen". The control may go with the
// focus on it: with the look, as when the read that failed answers, or
// alone, as when the next try is refused and the refusal's look has no
// button. The focus then goes to a place that stays. Else it falls to the
// page's body, and a person with a keyboard or a screen reader loses their
// place (docs/design/rules.md, section 9). A person who has moved on
// meanwhile keeps the focus where it is. The box takes no place of its own
// in the page's layout.

import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";

export interface GivesFocusProps {
  /** What takes the focus; none leaves it to the browser. */
  readonly to: RefObject<HTMLElement | null> | undefined;
  readonly children: ReactNode;
}

export function GivesFocus({ to, children }: GivesFocusProps) {
  const box = useRef<HTMLDivElement>(null);
  // Whether the focus came last to the box. A control that goes tells no blur, and one keeps its focus while the window has none.
  const inside = useRef(false);
  // The control has gone, and the box stays.
  useLayoutEffect(() => {
    if (inside.current && document.activeElement === document.body) {
      to?.current?.focus();
    }
  });
  useLayoutEffect(() => {
    const held = box.current;
    // The box goes: it still stands on the page when this runs, and its control has its focus.
    return () => {
      if (held?.contains(document.activeElement) === true) {
        to?.current?.focus();
      }
    };
  }, [to]);
  return (
    <div
      ref={box}
      className="contents"
      onFocus={() => {
        inside.current = true;
      }}
      onBlur={(event) => {
        inside.current = event.target === document.activeElement;
      }}
    >
      {children}
    </div>
  );
}
