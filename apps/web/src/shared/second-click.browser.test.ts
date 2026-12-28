// SPDX-License-Identifier: AGPL-3.0-only

// The half second after a press in which the page takes no click (docs/
// design/screens/login.md, section 4; issue #274): its edge, to the
// millisecond, that it ends by the time alone, that two of them may overlap,
// and that a press of the page's own goes through it. What it keeps a
// double-click from doing is in login/bankid-press.browser.test.tsx. Each
// event has the time that the test gives it.

import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { SECOND_CLICK_MS, forgetSecondClick, ignoreSecondClick, ownPress } from "./second-click.ts";

/** When the first press was, on the page's clock. */
const PRESSED = 10_000;

/** What reached the page, by the events' types. */
let reached: string[];
let button: HTMLButtonElement;

beforeEach(() => {
  reached = [];
  button = document.createElement("button");
  button.type = "button";
  for (const type of ["mousedown", "click"]) {
    button.addEventListener(type, () => {
      reached.push(type);
    });
  }
  document.body.append(button);
  onTestFinished(() => {
    button.remove();
  });
});

/** The page takes no click from `at` on. */
function ignoreFrom(at: number): void {
  const clock = vi.spyOn(performance, "now").mockReturnValue(at);
  ignoreSecondClick();
  clock.mockRestore();
}

/** A person presses the button at `at`: gives what the page did not take. */
function pressAt(at: number): string[] {
  return ["mousedown", "click"].filter((type) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "timeStamp", { value: at });
    return !button.dispatchEvent(event);
  });
}

describe("the half second after a press", () => {
  it("takes no mousedown and no click until it is over, and then both", () => {
    expect(SECOND_CLICK_MS).toBe(500);
    ignoreFrom(PRESSED);
    expect(pressAt(PRESSED)).toEqual(["mousedown", "click"]);
    expect(pressAt(PRESSED + SECOND_CLICK_MS - 1)).toEqual(["mousedown", "click"]);
    expect(reached).toEqual([]);
    expect(pressAt(PRESSED + SECOND_CLICK_MS)).toEqual([]);
    expect(reached).toEqual(["mousedown", "click"]);
  });

  it("leaves nothing on the page once it is over: the first event after it takes its listeners off", () => {
    const added = vi.spyOn(document, "addEventListener");
    ignoreFrom(PRESSED);
    const signals = added.mock.calls.map(([, , options]) => (typeof options === "object" ? options.signal : undefined));
    added.mockRestore();
    expect(signals).toHaveLength(2);
    pressAt(PRESSED + 1);
    expect(signals.map((signal) => signal?.aborted)).toEqual([false, false]);
    pressAt(PRESSED + SECOND_CLICK_MS);
    expect(signals.map((signal) => signal?.aborted)).toEqual([true, true]);
  });

  it("counts from the last press when two follow each other", () => {
    ignoreFrom(PRESSED);
    ignoreFrom(PRESSED + 300);
    expect(pressAt(PRESSED + SECOND_CLICK_MS)).toEqual(["mousedown", "click"]);
    expect(pressAt(PRESSED + 300 + SECOND_CLICK_MS - 1)).toEqual(["mousedown", "click"]);
    expect(pressAt(PRESSED + 300 + SECOND_CLICK_MS)).toEqual([]);
  });

  it("lets a test end it at once, so that the next one starts with a page that takes each click", () => {
    ignoreFrom(PRESSED);
    ignoreFrom(PRESSED + 1);
    forgetSecondClick();
    expect(pressAt(PRESSED + 2)).toEqual([]);
  });
});

describe("a press of the page's own", () => {
  it("goes through, and the person's next click does not", () => {
    ignoreFrom(performance.now());
    ownPress(() => {
      button.click();
    });
    expect(reached).toEqual(["click"]);
    button.click();
    expect(reached).toEqual(["click"]);
  });

  it("that throws leaves the page as it was, and tells of its error", () => {
    ignoreFrom(performance.now());
    expect(() => {
      ownPress(() => {
        throw new Error("made up");
      });
    }).toThrow("made up");
    button.click();
    expect(reached).toEqual([]);
  });

  it("does not end the half second", () => {
    ignoreFrom(performance.now());
    ownPress(() => {
      pressAt(performance.now() + SECOND_CLICK_MS - 100);
    });
    expect(reached).toEqual(["mousedown", "click"]);
    button.click();
    expect(reached).toEqual(["mousedown", "click"]);
  });
});
