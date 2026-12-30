// SPDX-License-Identifier: AGPL-3.0-only

// Presses that the browser itself makes, with a pointer that stands still:
// a finger's tap, a pen's and a mouse's click. Playwright's own click moves
// the pointer first, so these go through Chromium's DevTools protocol, whose
// press at a place sends no move. The gate of the consent page tells them
// apart (oauth/gate.ts). A press by an assistive tool has no such way in:
// pressByATool sends what Chromium sends for one, and
// pressByAToolWithNoPointer what a browser sends that tells of no pointer
// then. A key that is held down goes through the protocol too:
// userEvent.keyboard gives no key that repeats. A press at a place, whatever
// stands there by then, is the second half of a double press on a control
// that has gone.

import { cdp } from "vitest/browser";

declare module "vitest/browser" {
  interface CDPSession {
    /** Sends a command of Chromium's DevTools protocol, as the run's provider, Playwright, does. */
    send: (
      method:
        | "Input.dispatchTouchEvent"
        | "Input.dispatchMouseEvent"
        | "Input.dispatchKeyEvent"
        | "HeapProfiler.collectGarbage"
        | "Runtime.evaluate"
        | `DOM.${"enable" | "disable" | "getDocument" | "requestNode"}`
        | `CSS.${"enable" | "disable" | "forcePseudoState"}`,
      params: object,
    ) => Promise<unknown>;
  }
}

/** A place in the window, in the outer page's pixels, where the test runner shows the test's page in a frame. */
export interface Place {
  readonly x: number;
  readonly y: number;
}

/** A place in an element: `down` it, from 0 at its top to 1 at its bottom, and `across` it, from 0 at its left to 1 at its right. */
export function placeIn(element: Element, down = 0.5, across = 0.5): Place {
  const own = element.getBoundingClientRect();
  const frame = window.frameElement?.getBoundingClientRect() ?? new DOMRect(0, 0, window.innerWidth, window.innerHeight);
  const scale = frame.width / window.innerWidth;
  return { x: frame.x + (own.x + own.width * across) * scale, y: frame.y + (own.y + own.height * down) * scale };
}

/**
 * Sends the parts of a press one after the other, with no wait for the
 * answer to each: the browser answers once the page has handled the part,
 * so while the page's thread is busy the next one would come too late.
 */
async function send(method: Parameters<ReturnType<typeof cdp>["send"]>[0], parts: readonly object[]): Promise<void> {
  await Promise.all(parts.map((part) => cdp().send(method, part)));
}

/** A finger taps the element, and does not move: a pointerdown and a click, with no pointermove. */
export async function tapWithAStillFinger(element: Element): Promise<void> {
  await tapAt(placeIn(element));
}

/**
 * The time that the events of a press tell of, when the test gives one: `at`
 * is in milliseconds since 1970, as Date.now() has it. Without it they tell
 * when the browser takes them, which is late on a computer with much to do.
 */
const timeOf = (at: number | undefined) => (at === undefined ? {} : { timestamp: at / 1000 });

/** A finger taps a place of the window, whatever stands there, at the time `at` or now. */
export async function tapAt(place: Place, at?: number): Promise<void> {
  await send("Input.dispatchTouchEvent", [
    { type: "touchStart", touchPoints: [place], ...timeOf(at) },
    { type: "touchEnd", touchPoints: [], ...timeOf(at) },
  ]);
}

/** The parts of a mouse's click at a place of the window, which the browser counts as the first or the second of a double-click. */
const clickOf = (place: Place, clickCount: 1 | 2) => ["mousePressed", "mouseReleased"].map((type) => ({ type, button: "left", clickCount, pointerType: "mouse", ...place }));

/** A mouse that has not moved clicks a place of the window, whatever stands there, at the time `at` or now. `count` is 2 for the second half of what the system takes for a double-click. */
export async function clickAt(place: Place, count: 1 | 2 = 1, at?: number): Promise<void> {
  await send(
    "Input.dispatchMouseEvent",
    clickOf(place, count).map((part) => ({ ...part, ...timeOf(at) })),
  );
}

/** A mouse that has not moved clicks a place of the window twice, as fast as a double-click: the browser counts the second click as one. */
export async function doubleClickAt(place: Place): Promise<void> {
  await send("Input.dispatchMouseEvent", [...clickOf(place, 1), ...clickOf(place, 2)]);
}

/** A mouse or a pen that has not moved clicks the element: the focus moves there after its mousedown. */
export async function pressWithAStill(pointerType: "mouse" | "pen", element: Element): Promise<void> {
  await stillButton(["mousePressed", "mouseReleased"], pointerType, element);
}

/** One half of a still mouse's click on the element: its button goes down, or comes up. */
export async function halfAClick(half: "down" | "up", element: Element): Promise<void> {
  await stillButton([half === "down" ? "mousePressed" : "mouseReleased"], "mouse", element);
}

/** The parts of a click with the left button, at the middle of the element. */
async function stillButton(parts: readonly string[], pointerType: "mouse" | "pen", element: Element): Promise<void> {
  const press = { button: "left", clickCount: 1, pointerType, ...placeIn(element) } as const;
  await send(
    "Input.dispatchMouseEvent",
    parts.map((type) => ({ type, ...press })),
  );
}

/** The keys that a test holds down, as the protocol tells the browser of them. */
const KEYS = {
  Space: { key: " ", text: " ", windowsVirtualKeyCode: 32 },
  Enter: { key: "Enter", text: "\r", windowsVirtualKeyCode: 13 },
  KeyW: { key: "w", text: "w", windowsVirtualKeyCode: 87 },
  Tab: { key: "Tab", windowsVirtualKeyCode: 9 },
} as const;

/** A key goes down, repeats as the keyboard does while the key is held, or comes up, where the focus is. */
export async function holdKey(code: keyof typeof KEYS, part: "down" | "repeat" | "up"): Promise<void> {
  await send("Input.dispatchKeyEvent", [{ type: part === "up" ? "keyUp" : "keyDown", code, autoRepeat: part === "repeat", ...KEYS[code] }]);
}

/**
 * What Chromium sends for a press through the system's accessibility
 * interface, as the review of #246 recorded one by Windows UI Automation:
 * the focus moves to the element, when it is not there already, and then
 * come pointerdown, mousedown, pointerup, mouseup and click, those of a
 * pointer of the type mouse. No pointer moves, and no key goes down.
 */
export function pressByATool(element: Element): void {
  (element as HTMLElement).focus();
  const mouse = { bubbles: true, cancelable: true, composed: true, button: 0, detail: 1 };
  const pointer = { ...mouse, pointerId: 1, pointerType: "mouse", isPrimary: true };
  element.dispatchEvent(new PointerEvent("pointerdown", pointer));
  element.dispatchEvent(new MouseEvent("mousedown", mouse));
  element.dispatchEvent(new PointerEvent("pointerup", pointer));
  element.dispatchEvent(new MouseEvent("mouseup", mouse));
  element.dispatchEvent(new PointerEvent("click", pointer));
}

/**
 * A press by an assistive tool in a browser that tells of no pointer then,
 * as the review of #246 read the sources of Safari's and Firefox's engines:
 * the focus moves to the element, and then come mousedown, mouseup and
 * click. `detail` is how many presses of a button the events count, one or
 * none: a tool's may tell of either.
 */
export function pressByAToolWithNoPointer(element: Element, detail: 0 | 1): void {
  (element as HTMLElement).focus();
  for (const type of ["mousedown", "mouseup", "click"]) {
    element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0, detail }));
  }
}
