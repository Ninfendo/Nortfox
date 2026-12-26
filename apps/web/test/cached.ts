// SPDX-License-Identifier: AGPL-3.0-only

// No token of a BankID order goes to the page's data cache either (issue
// #153, section 9), which expectNowhere (nowhere.ts) does not read: the cache
// is in the page's memory, and outlives the page that filled it. seeCaches
// sees each cache that the page mounts from then on, one for each
// person and company and one while no one is signed in (app/session.tsx), and
// reads every query's key, data, error and meta, and every mutation's key,
// variables, data, context, error and meta, with everything in them. It
// fails on a value whose kind it cannot read, and when the page has mounted
// no cache, so nothing passes unread.

import { QueryClient } from "@tanstack/react-query";
import { expect, vi } from "vitest";
import { textOf } from "./nowhere.ts";

export interface SeenCaches {
  /** The parts of the queries and the mutations that hold `value`, such as "mutation variables". */
  readonly placesHolding: (value: string) => Promise<string[]>;
  /** Fails the test when any query or mutation holds `value`. */
  readonly expectNotCached: (value: string) => Promise<void>;
}

/** Sees each data cache that the page mounts from now on, until vi.restoreAllMocks(): call it before the page renders. */
export function seeCaches(): SeenCaches {
  const mounts = vi.spyOn(QueryClient.prototype, "mount");
  const placesHolding = async (value: string): Promise<string[]> => {
    if (value === "") {
      throw new Error("seeCaches needs a value to look for: every text holds the empty one.");
    }
    const caches = new Set<QueryClient>(mounts.mock.contexts as readonly QueryClient[]);
    if (caches.size === 0) {
      throw new Error("The page has mounted no data cache: call seeCaches() before the page renders.");
    }
    const parts = [...caches].flatMap((cache) => [
      ...cache
        .getQueryCache()
        .getAll()
        .flatMap(({ queryKey, state, meta }): [string, unknown][] => [
          ["query key", queryKey],
          ["query data", state.data],
          ["query error", state.error],
          ["query meta", meta],
        ]),
      ...cache
        .getMutationCache()
        .getAll()
        .flatMap(({ options, state, meta }): [string, unknown][] => [
          ["mutation key", options.mutationKey],
          ["mutation variables", state.variables],
          ["mutation data", state.data],
          ["mutation context", state.context],
          ["mutation error", state.error],
          ["mutation meta", meta],
        ]),
    ]);
    const places: string[] = [];
    for (const [place, held] of parts) {
      if ((await textOf(held)).includes(value)) {
        places.push(place);
      }
    }
    return places;
  };
  return {
    placesHolding,
    expectNotCached: async (value) => {
      const places = await placesHolding(value);
      expect(places, `the value is in the data cache: ${places.join(", ")}`).toEqual([]);
    },
  };
}
