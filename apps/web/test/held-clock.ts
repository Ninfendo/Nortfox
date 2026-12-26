// SPDX-License-Identifier: AGPL-3.0-only

// The page's clock and the waits of one part of it, held by the test: the
// test says what time it is, and the waits that are over by then end, the
// earliest first, however slow the machine. The idle warning (idle-clock.ts)
// and BankID's order (order-clock.ts) show seconds, and Vitest's own fake
// timers do not serve there: they move the clock on while a test waits for
// the screen.

import { vi } from "vitest";

/** How a part of the page waits: a seam of its module, which the page itself fills with setTimeout. */
export interface Waits {
  start: (end: () => void, ms: number) => number;
  stop: (wait: number) => void;
}

export interface HeldClock {
  /** Moves the clock on to `time`, and ends the waits on the way, each at its time. */
  readonly to: (time: number) => void;
  /** Lets `ms` pass as `to` does, but gives the page time after each wait: a call that it made then has its answer, and the wait that follows the answer counts too. */
  readonly pass: (ms: number) => Promise<void>;
  /** The computer sleeps until `time`, or its clock is set to it, back too: no wait goes on, so each has as long left as before. */
  readonly sleepTo: (time: number) => void;
}

/** Lets the promises of answered calls run. */
const answers = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve);
  });

/** Lets the promises of answered calls run, and then React, which renders in a task of its own after them. */
export async function settle(): Promise<void> {
  await answers();
  await answers();
}

/** Holds the clock at `start` and the waits of `seam`, until vi.restoreAllMocks(). */
export function holdClock(start: number, seam: Waits): HeldClock {
  const waits = new Map<number, { at: number; readonly end: () => void }>();
  let now = start;
  let next = 0;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  vi.spyOn(seam, "start").mockImplementation((end, ms) => {
    next += 1;
    waits.set(next, { at: now + ms, end });
    return next;
  });
  vi.spyOn(seam, "stop").mockImplementation((wait) => {
    waits.delete(wait);
  });
  /** Ends the first wait that is over by `time`, at its own time; false when none is. */
  const endFirst = (time: number): boolean => {
    const [first] = [...waits].filter(([, { at }]) => at <= time).sort(([, one], [, other]) => one.at - other.at);
    if (first === undefined) {
      return false;
    }
    const [wait, { at, end }] = first;
    waits.delete(wait);
    now = at;
    end();
    return true;
  };
  return {
    to: (time) => {
      while (endFirst(time)) {
        // Each wait that is over ends, and may start another.
      }
      now = time;
    },
    pass: async (ms) => {
      const until = now + ms;
      await answers();
      while (endFirst(until)) {
        await answers();
      }
      now = until;
      await settle();
    },
    sleepTo: (time) => {
      for (const wait of waits.values()) {
        wait.at += time - now;
      }
      now = time;
    },
  };
}
