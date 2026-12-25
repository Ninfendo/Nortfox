// SPDX-License-Identifier: AGPL-3.0-only

// The consent page's gate (plan D42; docs/design/screens/login.md, section
// 6): "Godkänn" and "Avböj" act only after the page has been visible for a
// second, has had focus for a second, and has seen a pointer move or a key
// press. So another site cannot put the page under a click meant for
// itself, as a double click whose second half lands on a window that has
// just opened. A click before that does nothing and sends nothing, and the
// buttons look as they always do. A page that is hidden or loses focus
// counts its second again from its return, and waits for a new pointer
// move or key press. The page's clock is a seam, gateClock, which a test
// replaces.

import { useCallback, useEffect, useRef } from "react";

/** The page's clock, in milliseconds. A test replaces `now`. */
export const gateClock: { now: () => number } = {
  now: () => performance.now(),
};

/** How long the page must have been visible and focused, in milliseconds. */
export const GATE_MS = 1_000;

/** Since when the page has been visible and focused, and whether it has seen a pointer move or a key press since. */
interface Seen {
  visible: number | undefined;
  focused: number | undefined;
  moved: boolean;
}

/** Whether the gate is open now: a click may act. */
export function useGate(): () => boolean {
  const seen = useRef<Seen>({ visible: undefined, focused: undefined, moved: false });
  useEffect(() => {
    const now = gateClock.now();
    const state = seen.current;
    state.visible = document.visibilityState === "visible" ? now : undefined;
    state.focused = document.hasFocus() ? now : undefined;
    state.moved = false;
    const onVisibility = () => {
      state.visible = document.visibilityState === "visible" ? gateClock.now() : undefined;
      state.moved = false;
    };
    const onFocus = () => {
      state.focused = gateClock.now();
      state.moved = false;
    };
    const onBlur = () => {
      state.focused = undefined;
      state.moved = false;
    };
    const onMove = () => {
      state.moved = true;
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    document.addEventListener("pointermove", onMove, true);
    document.addEventListener("keydown", onMove, true);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("pointermove", onMove, true);
      document.removeEventListener("keydown", onMove, true);
    };
  }, []);
  return useCallback(() => {
    const { visible, focused, moved } = seen.current;
    const now = gateClock.now();
    return visible !== undefined && focused !== undefined && moved && now - visible >= GATE_MS && now - focused >= GATE_MS;
  }, []);
}
