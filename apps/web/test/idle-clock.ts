// SPDX-License-Identifier: AGPL-3.0-only

// The page's clock and the idle warning's waits, held by the test
// (apps/web/src/app/idle.tsx; held-clock.ts), since the dialog shows the
// seconds.

import { idleWait } from "../src/app/idle.tsx";
import { holdClock, type HeldClock } from "./held-clock.ts";

export type IdleClock = HeldClock;

/** Holds the clock at `start` and the waits, until vi.restoreAllMocks(). */
export function holdIdleClock(start: number): IdleClock {
  return holdClock(start, idleWait);
}
