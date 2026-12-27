// SPDX-License-Identifier: AGPL-3.0-only

// The page's clock and the waits of a BankID order, held by the test
// (apps/web/src/bankid/use-order.ts; held-clock.ts), since the view shows
// the seconds that its QR code has left.

import { orderWait } from "../src/bankid/use-order.ts";
import { holdClock, type HeldClock } from "./held-clock.ts";

/** Holds the clock at `start` and the waits, until vi.restoreAllMocks(). */
export function holdOrderClock(start: number): HeldClock {
  return holdClock(start, orderWait);
}
