// SPDX-License-Identifier: AGPL-3.0-only

// The parts of a press that the browser itself makes, one by one: the button
// goes down, the mouse moves while it is down, and the button comes up. The
// test runner's own click makes them all at one place, and its drag begins
// and ends at the middle of its own steps. So these go through Chromium's
// DevTools protocol. So does a finger's tap, of which the browser tells as a
// mouse's press too, but only as the finger lifts.

import { cdp } from "vitest/browser";

declare module "vitest/browser" {
  interface CDPSession {
    /** Sends a command of Chromium's DevTools protocol, as the run's provider, Playwright, does. */
    send: (method: "Input.dispatchMouseEvent" | "Input.dispatchTouchEvent", params: object) => Promise<unknown>;
  }
}

/** A part of a press with the left button. */
const PARTS = {
  down: { type: "mousePressed", button: "left", buttons: 1, clickCount: 1 },
  move: { type: "mouseMoved", button: "left", buttons: 1 },
  up: { type: "mouseReleased", button: "left", buttons: 0, clickCount: 1 },
} as const;

/** The bit of DevTools' protocol for Shift, held down meanwhile. */
const SHIFT = 8;

/** A place of the test's page, in its own pixels, as the protocol counts it: the test runner shows the test's page in a frame. */
function placeOf(x: number, y: number): { readonly x: number; readonly y: number } {
  const frame = window.frameElement?.getBoundingClientRect() ?? new DOMRect(0, 0, window.innerWidth, window.innerHeight);
  const scale = frame.width / window.innerWidth;
  return { x: frame.x + x * scale, y: frame.y + y * scale };
}

/** Sends one part of a press at a place of the test's page. The browser answers once the page has handled it. */
export async function mouse(part: keyof typeof PARTS, x: number, y: number, held?: "Shift"): Promise<void> {
  await cdp().send("Input.dispatchMouseEvent", { ...PARTS[part], modifiers: held === undefined ? 0 : SHIFT, ...placeOf(x, y) });
}

/** A finger taps a place of the test's page, and is down for `ms`. Ends once the page has heard of the mouse's release that the browser makes of it. */
export async function tap(x: number, y: number, ms: number): Promise<void> {
  const released = new Promise((resolve) => {
    window.addEventListener("mouseup", resolve, { capture: true, once: true });
  });
  await cdp().send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [placeOf(x, y)] });
  await new Promise((resolve) => setTimeout(resolve, ms));
  await cdp().send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await released;
}
