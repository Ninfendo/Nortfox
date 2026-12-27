// SPDX-License-Identifier: AGPL-3.0-only

// getMe's answer in the page's data cache, for what changes it (plan 2.5).
// The cache is the session's, so a company that another tab chooses gives
// the page a new one (app/session.tsx) while a change runs. What a change
// does with its answer goes to the cache that the page has then, never to
// the one that it had when the change was sent.
//
// The person stands in two places of the page: the rows show getMe's, and
// the greeting, the user menu and the company picker's page the session's. A
// change that may be made with no answer from the server, or whose answer
// may be old, leaves both in doubt, so both are read again.

import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useMemo, useRef } from "react";
import { ME_QUERY_KEY, useSession } from "../../app/session.tsx";

export interface MeCache {
  /** The data cache that the page has now. */
  readonly now: () => QueryClient;
  /** Reads getMe again: what the page shows of the person may have changed on the server. */
  readonly readAgain: () => void;
  /** Reads getMe and the session again, so every place of the page shows the person as the server has them. A read of the session that fails changes nothing: the tab reads it at its next return too. */
  readonly readPersonAgain: () => void;
}

export function useMeCache(): MeCache {
  const cache = useQueryClient();
  const { keep } = useSession();
  const now = useRef(cache);
  useLayoutEffect(() => {
    now.current = cache;
  }, [cache]);
  return useMemo(() => {
    const readAgain = () => {
      void now.current.invalidateQueries({ queryKey: ME_QUERY_KEY });
    };
    return {
      now: () => now.current,
      readAgain,
      readPersonAgain: () => {
        readAgain();
        void keep();
      },
    };
  }, [keep]);
}
