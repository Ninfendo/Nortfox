// SPDX-License-Identifier: AGPL-3.0-only

// The consent page's gate (plan D42; docs/design/screens/login.md, section
// 6): "Godkänn" and "Avböj" act only after the page has been visible for a
// second, has had focus for a second, and has seen a sign of the person's.
// So another site cannot put the page under a click meant for itself, as a
// double click whose second half lands on a window that has just opened. A
// click before that does nothing and sends nothing, and the buttons look as
// they always do. A page that is hidden or loses focus counts its second
// again from its return, and waits for a new sign.
//
// The second counts from when the browser first draws the page to when the
// press was made, by the browser's own times. A page may be busy, and comes
// to a press late. Another site can see to that: one that opened the page
// may share its thread, and can keep that busy, so a press meant for its own
// page would be handled after the second. So the second starts in the
// page's first frame, and ends as a pointer, the space bar or Enter went
// down for the press, or at its click when nothing went down. A press that
// is held while the page loses its focus and gets it back is still the one
// from before. A key and a pointer may be down at once, and each has its own
// click: a key's counts no presses of a button (detail), a pointer's does.
//
// The keyboard repeats a key that is held, and each repeat of Enter would
// click, as would the space bar's end after one. A repeat is no new press
// and no sign: the key went down before, maybe for another site's page. So
// on the gated buttons it does nothing. Nor is the focus a sign that a
// repeat moves there, as Tab's does.
//
// What pressed nothing says nothing of a later press: a space or an Enter
// that went down elsewhere on the page, or on a button that is disabled, a
// mouse's other buttons, and a pointer that the browser took to scroll. A
// tool's press may come with nothing down in some browsers, and would else
// be taken for that old one.
//
// Four acts are a sign (issue #230). A pointer that moves, and a key. A
// finger or a pen that comes down on the page: a tap that stands still sends
// no move. And a focus that moves to one of the gated buttons, as a press by
// an assistive tool makes it do: that press comes as a mouse's, with no move
// and no key, but it moves the focus first. A mouse's own click moves the
// focus too, only after its button is down, so that focus is no sign, and a
// click with a still mouse, meant for another site, opens nothing, however
// often it comes. Nor is it a sign when the browser gives the focus back to
// the button that had it before the page lost it. A tool's press on that
// button then moves no focus, so it waits for another sign: the known limit
// of login.md, section 6. The gated buttons stand in
// an element with data-gated, and have no id, so another site that opened
// the page cannot move the focus to them by the address's fragment. The page
// moves no focus to them itself, but for the warning before the idle
// sign-out (app/idle-dialog.tsx): as it closes, it gives the focus back to
// the one that had it.
//
// The page's clock is a seam, gateClock, which a test replaces.

import { useCallback, useEffect, useRef } from "react";

/** The page's clock, in milliseconds: the time now, or the time when an event was made. A test replaces `now`. */
export const gateClock: { now: (event?: Event) => number } = {
  now: (event) => event?.timeStamp ?? performance.now(),
};

/** How long the page must have been visible and focused before a press, in milliseconds. */
export const GATE_MS = 1_000;

/** Since when the page has been visible and focused, whether it has seen a sign of the person's since, and when each press was made. */
interface Seen {
  /** Whether the browser has drawn the page: until then nobody has seen its buttons. */
  drawn: boolean;
  visible: number | undefined;
  focused: number | undefined;
  signed: boolean;
  /** When a pointer went down, until its click, or until it is known to give none. */
  pointer: number | undefined;
  /** When the space bar or Enter went down on one of the buttons, until its click. */
  key: number | undefined;
  /** When the press that was clicked last was made. */
  made: number;
  /** A mouse's button is down, or a held key repeats: either may move the focus, which is no sign then. */
  pressed: boolean;
  /** What had the focus as the page got it back: the browser gives the focus there again, which is no sign. */
  before: Element | null;
}

/** Whether an event is at one of the buttons that the gate guards. */
function isGated(target: EventTarget | null): target is HTMLButtonElement {
  return target instanceof HTMLButtonElement && target.closest("[data-gated]") !== null;
}

/** Whether the gate was open for the press whose click the page handles now: a click on a button in an element with data-gated may act. */
export function useGate(): () => boolean {
  const seen = useRef<Seen>({ drawn: false, visible: undefined, focused: undefined, signed: false, pointer: undefined, key: undefined, made: 0, pressed: false, before: null });
  useEffect(() => {
    const state = seen.current;
    state.focused = document.hasFocus() ? gateClock.now() : undefined;
    state.signed = false;
    const sees = () => {
      state.visible = state.drawn && document.visibilityState === "visible" ? gateClock.now() : undefined;
    };
    // The browser runs this as it draws the page, and draws no page that is hidden.
    requestAnimationFrame(() => {
      state.drawn = true;
      sees();
    });
    const onVisibility = () => {
      sees();
      state.signed = false;
    };
    const onFocus = () => {
      state.focused = gateClock.now();
      state.signed = false;
      state.before = document.activeElement;
    };
    const onBlur = () => {
      state.focused = undefined;
      state.signed = false;
      state.pressed = false;
    };
    const onSign = () => {
      state.signed = true;
    };
    const onKey = (event: KeyboardEvent) => {
      const presses = (event.key === " " || event.key === "Enter") && isGated(event.target) && event.target.ariaDisabled !== "true";
      if (!event.repeat) {
        onSign();
        if (presses) {
          state.key = gateClock.now(event);
        }
      } else {
        state.pressed = true;
        if (presses) {
          event.preventDefault();
        }
      }
    };
    const onKeyUp = () => {
      state.pressed = false;
    };
    const onClick = (event: MouseEvent) => {
      const by = event.detail === 0 ? "key" : "pointer";
      state.made = state[by] ?? gateClock.now(event);
      state[by] = undefined;
    };
    const onDown = (event: PointerEvent) => {
      state.pointer = gateClock.now(event);
      if (event.pointerType === "touch" || event.pointerType === "pen") {
        state.signed = true;
      } else {
        state.pressed = true;
      }
    };
    const onUp = (event: PointerEvent) => {
      state.pressed = false;
      // The left button's click, a finger's and a pen's come after this.
      if (event.type === "pointercancel" || event.button !== 0) {
        state.pointer = undefined;
      }
    };
    const onFocusIn = ({ target }: FocusEvent) => {
      const again = target === state.before;
      state.before = null;
      if (!again && !state.pressed && isGated(target)) {
        state.signed = true;
      }
    };
    const gone = new AbortController();
    const heard = { capture: true, signal: gone.signal };
    document.addEventListener("visibilitychange", onVisibility, heard);
    window.addEventListener("focus", onFocus, { signal: gone.signal });
    window.addEventListener("blur", onBlur, { signal: gone.signal });
    document.addEventListener("pointermove", onSign, heard);
    document.addEventListener("keydown", onKey, heard);
    document.addEventListener("keyup", onKeyUp, heard);
    document.addEventListener("pointerdown", onDown, heard);
    document.addEventListener("pointerup", onUp, heard);
    document.addEventListener("pointercancel", onUp, heard);
    document.addEventListener("focusin", onFocusIn, heard);
    document.addEventListener("click", onClick, heard);
    return () => {
      gone.abort();
    };
  }, []);
  return useCallback(() => {
    const { visible, focused, signed, made } = seen.current;
    return visible !== undefined && focused !== undefined && signed && made - visible >= GATE_MS && made - focused >= GATE_MS;
  }, []);
}
