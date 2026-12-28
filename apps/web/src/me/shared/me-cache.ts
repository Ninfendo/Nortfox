// SPDX-License-Identifier: AGPL-3.0-only

// getMe's answer in the page's data cache, for what changes it (plan 2.5).
// The cache is the session's, so a company that another tab chooses gives
// the page a new one (app/session.tsx) while a change runs. What a change
// does with its answer goes to the cache that the page has then, never to
// the one that it had when the change was sent. A change whose answer never
// came leaves the session in doubt too: it reads both again (readPersonAgain,
// app/session.tsx).

import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useMemo, useRef } from "react";
import { ME_QUERY_KEY } from "../../app/session.tsx";

export interface MeCache {
  /** The data cache that the page has now. */
  readonly now: () => QueryClient;
  /** Reads getMe again: what the page shows of the person may have changed on the server. Ends once the cache has the answer, or the read has failed. */
  readonly readAgain: () => Promise<void>;
}

export function useMeCache(): MeCache {
  const cache = useQueryClient();
  const now = useRef(cache);
  useLayoutEffect(() => {
    now.current = cache;
  }, [cache]);
  return useMemo(
    () => ({
      now: () => now.current,
      readAgain: () => now.current.invalidateQueries({ queryKey: ME_QUERY_KEY }),
    }),
    [],
  );
}
