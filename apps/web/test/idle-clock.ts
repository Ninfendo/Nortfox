// SPDX-License-Identifier: AGPL-3.0-only

// The page's clock and the idle warning's waits, held by the test
// (apps/web/src/app/idle.tsx): the test says what time it is, and the waits
// that are over by then end, the earliest first, however slow the machine.
// Vitest's own fake timers do not serve here: they move the clock on while a
// test waits for the screen, and the dialog shows the seconds.

import { vi } from "vitest";
import { idleWait } from "../src/app/idle.tsx";

export interface IdleClock {
  /** Moves the clock on to `time`, and ends the waits on the way, each at its time. */
  readonly to: (time: number) => void;
  /** The computer sleeps until `time`, or its clock is set to it, back too: no wait goes on, so each has as long left as before. */
  readonly sleepTo: (time: number) => void;
}

/** Holds the clock at `start` and the waits, until vi.restoreAllMocks(). */
export function holdIdleClock(start: number): IdleClock {
  const waits = new Map<number, { at: number; readonly end: () => void }>();
  let now = start;
  let next = 0;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  vi.spyOn(idleWait, "start").mockImplementation((end, ms) => {
    next += 1;
    waits.set(next, { at: now + ms, end });
    return next;
  });
  vi.spyOn(idleWait, "stop").mockImplementation((wait) => {
    waits.delete(wait);
  });
  return {
    to: (time) => {
      for (;;) {
        const [first] = [...waits].filter(([, { at }]) => at <= time).sort(([, one], [, other]) => one.at - other.at);
        if (first === undefined) {
          break;
        }
        const [wait, { at, end }] = first;
        waits.delete(wait);
        now = at;
        end();
      }
      now = time;
    },
    sleepTo: (time) => {
      for (const wait of waits.values()) {
        wait.at += time - now;
      }
      now = time;
    },
  };
}
