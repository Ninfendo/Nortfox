// SPDX-License-Identifier: AGPL-3.0-only

// A person's appearance values on the page (plan 2.10; D33; docs/design/
// theming.md, Saving): getMyAppearance under one query key, which the
// Kortkommandon dialog's switch reads now and part 5's switcher reads too,
// and a change of them. A change applies at once: the page shows the new
// values. They are saved through updateMyAppearance, which takes every
// value, 400 ms after the last change, with a new key each time. While they
// save, the status says so; a save that fails, also while offline, keeps the
// change in this browser, and the next change tries again. A save that
// answers after a later change leaves that change's status be. After a
// save, getMyAppearance gives the source own (plan 2.10). The values are the
// person's own, in every company; the read sits in the cache of the company
// that the frame shows, as getMyAppearance works there. A frame that goes
// with a change still waiting sends it at once, so none is lost.

import type { AppearanceValues, MyAppearance } from "@nortfox/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { call, keyedWrite } from "../api/call.ts";
import { useClient } from "../api/client.ts";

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
  /** Whether getMyAppearance failed, and a way to read it again. */
  readonly failed: boolean;
  readonly retry: () => void;
}

/** The person's appearance values, read once, and a way to change them. */
export function useAppearance(): Appearance {
  const client = useClient();
  const cache = useQueryClient();
  const read = useQuery({ queryKey: APPEARANCE_QUERY_KEY, queryFn: ({ signal }) => call((options) => client.getMyAppearance(options), { signal }) });
  // The values of the last change.
  const [changed, setChanged] = useState<AppearanceValues | undefined>(undefined);
  const [status, setStatus] = useState<SaveStatus>(undefined);
  // Each change counts, so only the answer to the last change moves the status.
  const version = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  // The save that waits for its 400 ms.
  const waiting = useRef<{ readonly values: AppearanceValues; readonly at: number } | undefined>(undefined);
  const save = useCallback(
    async (values: AppearanceValues, at: number) => {
      let saved = false;
      try {
        cache.setQueryData<MyAppearance>(APPEARANCE_QUERY_KEY, await keyedWrite((options) => client.updateMyAppearance(values, options)).run());
        saved = true;
      } catch {
        // The change stays in this browser, and the next change tries again (theming.md).
      }
      if (version.current === at) {
        setStatus(saved ? "saved" : "failed");
      }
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
  return { values: saved === undefined ? undefined : (changed ?? saved), change, status, failed: read.isError, retry };
}
