// SPDX-License-Identifier: AGPL-3.0-only

// The appearance's wait of 400 ms before a save, held by the test
// (apps/web/src/app/appearance-changes.tsx): each change starts one, and the test
// ends them, so the changes that come before the save come before it,
// however slow the machine.

import { vi } from "vitest";
import { saveWait } from "../src/app/appearance-changes.tsx";

/** Holds the waits before a save until the test ends them, and notes each one's length. */
export function holdSaveWait(): { readonly waiting: () => number; readonly lengths: () => readonly number[]; readonly end: () => void } {
  const waits = new Map<number, () => void>();
  const lengths: number[] = [];
  let next = 0;
  vi.spyOn(saveWait, "start").mockImplementation((end, ms) => {
    next += 1;
    waits.set(next, end);
    lengths.push(ms);
    return next;
  });
  vi.spyOn(saveWait, "stop").mockImplementation((wait) => {
    if (wait !== undefined) {
      waits.delete(wait);
    }
  });
  return {
    waiting: () => waits.size,
    lengths: () => lengths,
    end: () => {
      const ends = [...waits.values()];
      waits.clear();
      for (const end of ends) {
        end();
      }
    },
  };
}
