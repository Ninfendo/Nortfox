// SPDX-License-Identifier: AGPL-3.0-only

// A read of the server under /me whose place outlives a change of the
// session's company (plan 2.2). The pages of /me are the person's, so a
// company that another tab chooses leaves them as they stand
// (app/router.tsx), with a row half filled in, an open dialog or a secret.
// The data cache is another one then (app/session.tsx), and TanStack Query's
// useQuery keeps the cache that it was made with, so it would go on reading
// into the old one. This hook gives what useQuery gives, from an observer of
// its own for each cache: the new one's read starts at once. A component
// that holds nothing to lose may use useQuery, with the session's key as its
// own (keyOf).
//
// When the session cannot be read after such a choice, the pages stay too,
// hidden (app/kept-page.tsx), over an empty cache that is nobody's. Nothing
// is read into that one: whose session it is comes first.

import { QueryObserver, notifyManager, useQueryClient, type QueryObserverOptions, type UseQueryResult } from "@tanstack/react-query";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { useCovered } from "../../app/kept-page.tsx";

/** The read of `options` in the cache that the session has now. The options say what is read, and are taken once for each cache. */
export function useSessionQuery<T>(options: QueryObserverOptions<T>): UseQueryResult<T> {
  const cache = useQueryClient();
  const covered = useCovered();
  // The page is covered, and shows again, with another cache each time.
  const observer = useMemo(() => new QueryObserver<T>(cache, covered ? { ...options, enabled: false } : options), [cache]);
  const subscribe = useCallback((changed: () => void) => observer.subscribe(notifyManager.batchCalls(changed)), [observer]);
  return useSyncExternalStore(subscribe, () => observer.getCurrentResult());
}

/** The read of what the install answers alike in every company, until its server starts again: the cache of another company begins with what is known, so nothing on the page waits for it a second time. */
export function useInstallQuery<T>(options: Pick<QueryObserverOptions<T>, "queryKey" | "queryFn">): UseQueryResult<T> {
  const [known, setKnown] = useState<{ readonly answer: T } | undefined>(undefined);
  const read = useSessionQuery<T>({ ...options, staleTime: Infinity, initialData: () => known?.answer });
  // React renders again at once with the new state, before the children render.
  if (read.data !== undefined && read.data !== known?.answer) {
    setKnown({ answer: read.data });
  }
  return read;
}
