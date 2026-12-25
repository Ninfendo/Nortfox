// SPDX-License-Identifier: AGPL-3.0-only

// Presses that the browser itself makes, with a pointer that stands still:
// a finger's tap, a pen's and a mouse's click. Playwright's own click moves
// the pointer first, so these go through Chromium's DevTools protocol, whose
// press at a place sends no move. The gate of the consent page tells them
// apart (oauth/gate.ts). A press by an assistive tool has no such way in:
// pressByATool sends what Chromium sends for one.

import { cdp } from "vitest/browser";

declare module "vitest/browser" {
  interface CDPSession {
    /** Sends a command of Chromium's DevTools protocol, as the run's provider, Playwright, does. */
    send: (method: "Input.dispatchTouchEvent" | "Input.dispatchMouseEvent", params: object) => Promise<unknown>;
  }
}

/** The middle of an element, in the outer page's pixels, where the test runner shows the test's page in a frame. */
function middleOf(element: Element): { readonly x: number; readonly y: number } {
  const own = element.getBoundingClientRect();
  const frame = window.frameElement?.getBoundingClientRect() ?? new DOMRect(0, 0, window.innerWidth, window.innerHeight);
  const scale = frame.width / window.innerWidth;
  return { x: frame.x + (own.x + own.width / 2) * scale, y: frame.y + (own.y + own.height / 2) * scale };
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
  await send("Input.dispatchTouchEvent", [
    { type: "touchStart", touchPoints: [middleOf(element)] },
    { type: "touchEnd", touchPoints: [] },
  ]);
}

/** A mouse or a pen that has not moved clicks the element: the focus moves there after its mousedown. */
export async function pressWithAStill(pointerType: "mouse" | "pen", element: Element): Promise<void> {
  const press = { button: "left", clickCount: 1, pointerType, ...middleOf(element) } as const;
  await send("Input.dispatchMouseEvent", [
    { type: "mousePressed", ...press },
    { type: "mouseReleased", ...press },
  ]);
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
