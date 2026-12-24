// SPDX-License-Identifier: AGPL-3.0-only

// A person's appearance values on the page (plan 2.10; D33; docs/design/
// theming.md, Saving): getMyAppearance under one query key, which the
// Kortkommandon dialog's switch reads now and part 5's switcher reads too,
// and a change of them. A change applies at once: the page shows the new
// values. They are saved through updateMyAppearance, which takes every
// value, 400 ms after the last change, with a new key each time. While they
// save, the status says so; a save that fails, also while offline, keeps the
// change in this browser, and the next change tries again. A save that
// answers after a later change leaves that change's status and values be.
// Once the last change is saved, the page shows the saved values, so the
// tab takes another tab's later save at its next read of the session, when
// it gains focus or becomes visible (D33): the session's read brings a read
// of the appearance (session.tsx). Such a read that fails keeps the values,
// as the session's read on a return keeps the page. A first read that
// failed and is made again keeps its failure until it answers, so its
// "Försök igen" stays, busy; but not one that failed because the browser went
// offline, which has none: that read, made again once the browser is online,
// is a first read again. After a save,
// getMyAppearance gives the source own (plan 2.10). The values are the
// person's own, in every company; the read sits in the cache of the company
// that the frame shows, as getMyAppearance works there. A frame that goes
// with a change still waiting sends it at once, so none is lost.

import type { AppearanceValues, MyAppearance } from "@nortfox/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { call, failureOf, keyedWrite, type Failure } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { READ_AGAIN_WITH_SESSION } from "./session.tsx";

/** The key of getMyAppearance's answer in the cache. */
export const APPEARANCE_QUERY_KEY = ["appearance"] as const;

/** How long after the last change the values are saved (D33). */
export const SAVE_AFTER_MS = 400;

/** The wait before a save: the page's own timers. A test replaces them, so the test decides when the wait ends. */
export const saveWait: { start: (end: () => void, ms: number) => number; stop: (wait: number | undefined) => void } = {
  start: (end, ms) => window.setTimeout(end, ms),
  stop: (wait) => {
    window.clearTimeout(wait);
  },
};

/** What the status line of a save says: nothing yet, Sparar., Sparat., or that it could not save. */
export type SaveStatus = "saving" | "saved" | "failed" | undefined;

export interface Appearance {
  /** The values that the page uses: the last change, or the saved ones; undefined until getMyAppearance answers, and when it fails. */
  readonly values: AppearanceValues | undefined;
  /** Puts new values on the page at once, every one of them, and saves them 400 ms after the last change. */
  readonly change: (values: AppearanceValues) => void;
  readonly status: SaveStatus;
  /** Why getMyAppearance failed before it gave any values, and a way to read it again. */
  readonly failure: Failure | undefined;
  readonly retry: () => void;
  /** Whether the failed read is made again: the failure stays, and its "Försök igen" is busy, until the read answers. */
  readonly retrying: boolean;
}

/** The person's appearance values, read with the session, and a way to change them. */
export function useAppearance(): Appearance {
  const client = useClient();
  const cache = useQueryClient();
  const read = useQuery({
    queryKey: APPEARANCE_QUERY_KEY,
    queryFn: ({ signal }) => call((options) => client.getMyAppearance(options), { signal }),
    meta: READ_AGAIN_WITH_SESSION,
  });
  // The values of the last change, until it is saved.
  const [changed, setChanged] = useState<AppearanceValues | undefined>(undefined);
  const [status, setStatus] = useState<SaveStatus>(undefined);
  // Each change counts, so only the answer to the last change moves the status.
  const version = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  // The save that waits for its 400 ms.
  const waiting = useRef<{ readonly values: AppearanceValues; readonly at: number } | undefined>(undefined);
  const save = useCallback(
    async (values: AppearanceValues, at: number) => {
      let saved: MyAppearance | undefined;
      try {
        saved = await keyedWrite((options) => client.updateMyAppearance(values, options)).run();
      } catch {
        // The change stays in this browser, and the next change tries again (theming.md).
      }
      // A later change has a save of its own, which moves the status and the values.
      if (version.current !== at) {
        return;
      }
      if (saved === undefined) {
        setStatus("failed");
        return;
      }
      // A read that runs may have begun before the save, whose answer is newer: the read is cancelled, which TanStack
      // Query does at once, and its answer is dropped.
      void cache.cancelQueries({ queryKey: APPEARANCE_QUERY_KEY });
      cache.setQueryData<MyAppearance>(APPEARANCE_QUERY_KEY, saved);
      setChanged(undefined);
      setStatus("saved");
    },
    [client, cache],
  );
  const change = useCallback(
    (values: AppearanceValues) => {
      version.current += 1;
      const at = version.current;
      setChanged(values);
      setStatus("saving");
      saveWait.stop(timer.current);
      waiting.current = { values, at };
      timer.current = saveWait.start(() => {
        waiting.current = undefined;
        void save(values, at);
      }, SAVE_AFTER_MS);
    },
    [save],
  );
  useEffect(
    () => () => {
      saveWait.stop(timer.current);
      const left = waiting.current;
      waiting.current = undefined;
      if (left !== undefined) {
        void save(left.values, left.at);
      }
    },
    [save],
  );
  const retry = useCallback(() => {
    void read.refetch();
  }, [read]);
  const saved = read.data?.values;
  // TanStack Query takes the error of a query with no data away while it reads again, so the failure is kept until
  // the read answers: the look stays, with its "Försök igen" busy and its focus. Offline has no look here but the bar.
  const [lastError, setLastError] = useState<unknown>(undefined);
  if (read.isError && read.error !== lastError) {
    setLastError(read.error);
  } else if (read.isSuccess && lastError !== undefined) {
    setLastError(undefined);
  }
  const lastFailure = lastError === undefined ? undefined : failureOf(lastError);
  const retrying = read.isPending && read.isFetching && lastFailure !== undefined && lastFailure.kind !== "offline";
  // A read again that fails keeps the values that came before.
  const failure = saved !== undefined ? undefined : read.isError || retrying ? lastFailure : undefined;
  return { values: saved === undefined ? undefined : (changed ?? saved), change, status, failure, retry, retrying };
}
