// SPDX-License-Identifier: AGPL-3.0-only

// The search's wait of 200 ms, held by the test (apps/web/src/companies/
// lists.ts): each key starts one, and the test ends them, so a key that
// comes during the pause comes before the query, however fast the machine.

import { vi } from "vitest";
import { searchWait } from "../src/companies/lists.ts";

/** Holds the search's waits until the test ends them. */
export function holdSearchWait(): { readonly waiting: () => number; readonly end: () => void } {
  const waits = new Map<number, () => void>();
  let next = 0;
  vi.spyOn(searchWait, "start").mockImplementation((end) => {
    next += 1;
    waits.set(next, end);
    return next;
  });
  vi.spyOn(searchWait, "stop").mockImplementation((wait) => {
    waits.delete(wait);
  });
  return {
    waiting: () => waits.size,
    end: () => {
      const ends = [...waits.values()];
      waits.clear();
      for (const end of ends) {
        end();
      }
    },
  };
}
