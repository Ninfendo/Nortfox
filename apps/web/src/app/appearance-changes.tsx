// SPDX-License-Identifier: AGPL-3.0-only

// A person's change of the appearance values and its save (plan 2.10; D33;
// docs/design/theming.md, Saving), which the tab keeps above the routes that
// the router keys by the person and the company, as it keeps the logout and
// Språk's change (person-actions.tsx). The values are the person's, in every
// company, so a change that waits or saves when the tab goes to another
// company, or to the company picker's page, holds there at once and is
// saved from there. A change applies at once: the page shows the new
// values. They are saved through updateMyAppearance, which takes every
// value, 400 ms after the last change, with a new key each time. A change
// holds only the settings that the person changed: it shows over the newest
// values that the tab has read, and the save takes the others from those as
// it is sent. Another tab may have saved some of those, which the reads that
// the tab starts on its return bring: the session's, and then the values'.
// So the save goes once no read of the session runs and the values in the
// cache of the company that the tab shows then are fresh: they are there, no
// read of the session has marked them old, and no read of them runs. When
// they are not, the save reads them itself, with the frame's own query, and
// asks again. The frame may have gone meanwhile, and its read with it, or
// another company's cache may have come. When that read fails, or the
// browser is offline, the save goes over the values that the tab has.
// Nothing is sent when the session turns out to be another person's.
// A tab that closes, reloads or leaves has no time to wait: what waits then
// is sent at once, over the values that the tab has, and the browser sends
// it on after the page has gone (keepalive).
// Else the tab sends one save at a time: while one runs, the newest change
// waits, and goes once it has ended, whether it succeeded or failed, so the
// last change is the one that the server holds. While they save, the status says
// so; a save that fails, also while offline, keeps the change in this
// browser, and the next change tries again, with both. What the server says
// of a value that it refuses is kept with the setting that it names, whose
// control shows it. Once the last change is saved, the saved values are the
// answer of getMyAppearance in the cache of the company that the tab shows
// then, so nothing read before the save comes back, and the tab takes another
// tab's later save at its next read of the session (appearance.ts).
// "Återställ" shows the default look at once and takes the person's own values away with
// resetMyAppearance, with no wait, in the same queue: a change that waits is
// dropped, and a save that runs ends first. resetMyAppearance answers with
// nothing, and a person with no values of their own has NortFox's default
// until a company can set a style (slice 4g), so the default is the answer
// of getMyAppearance then.
// A change of the person, a logout among them, drops what waits: no change
// of the last person's is sent for the next, or shows to them. A session
// that could not be read is no change of the person.

import type { AppearanceValues, FieldProblem, MyAppearance, Operations } from "@nortfox/client";
import { DEFAULT_APPEARANCE } from "@nortfox/engine";
import { CancelledError, onlineManager, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { call, failureOf, keyedWrite, type Failure } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { personOf, READ_AGAIN_WITH_SESSION, useSession } from "./session.tsx";

/** The key of getMyAppearance's answer in the cache. */
export const APPEARANCE_QUERY_KEY = ["appearance"] as const;

/** The read of the person's values, which the frame makes, and a save when the values are not fresh. */
export const appearanceQuery = (client: Operations) => ({
  queryKey: APPEARANCE_QUERY_KEY,
  queryFn: ({ signal }: { readonly signal: AbortSignal }) => call((options) => client.getMyAppearance(options), { signal }),
  meta: READ_AGAIN_WITH_SESSION,
});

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

/** The settings that the person changed, with their new values, and what the page showed as the last of them came: the others' values where the tab has read none. */
export interface Changed {
  readonly values: Partial<AppearanceValues>;
  readonly over: AppearanceValues;
}

/** Every value with the change in it: over the newest that the tab has read. */
export const withChange = ({ values, over }: Changed, read: AppearanceValues | undefined): AppearanceValues => ({ ...(read ?? over), ...values });

/** What shows of the changes: the settings that they changed, until they are saved, whose values they are, the status of their save, and what the server refused of them. */
interface ShownChanges {
  readonly changed: Changed | undefined;
  /** own while a change waits for its save, company while "Återställ" does; undefined once the server holds it. */
  readonly source: MyAppearance["source"] | undefined;
  readonly status: SaveStatus;
  /** The refusal's problems, each with the pointer of its setting, such as /style, until the next change. */
  readonly problems: readonly FieldProblem[];
}

export interface AppearanceChanges extends ShownChanges {
  /** Puts a setting's new value on the page at once, or several's, and saves it 400 ms after the last change. `shown` is what the page shows as the person makes the change. */
  readonly change: (changed: Partial<AppearanceValues>, shown: AppearanceValues) => void;
  /** Puts the default look on the page at once, and takes the person's own values away. */
  readonly reset: () => void;
}

/** A write of the queue: the change that the page shows meanwhile and whose values they are, and the call, which gives what getMyAppearance answers after it. */
interface Write extends Pick<MyAppearance, "source"> {
  readonly changed: Changed;
  readonly send: () => Promise<MyAppearance>;
}

/** One person's saves: what they changed since the last one that the server holds, the last change's wait of 400 ms and its write, which also waits for fresh values then; the write that runs; and the newest one, which came or whose wait ended while it ran. */
interface Saves {
  changed: Partial<AppearanceValues>;
  wait: number | undefined;
  waiting: Write | undefined;
  running: Write | undefined;
  due: Write | undefined;
}

/** What shows of the changes, and the person whose changes they are. */
interface Kept {
  readonly person: string | undefined;
  readonly shown: ShownChanges;
}

const NO_CHANGES: ShownChanges = { changed: undefined, source: undefined, status: undefined, problems: [] };
/** The change of a write, shown while it waits and runs. */
const showing = ({ changed, source }: Write): ShownChanges => ({ changed, source, status: "saving", problems: [] });
const newSaves = (): Saves => ({ changed: {}, wait: undefined, waiting: undefined, running: undefined, due: undefined });

const AppearanceChangesContext = createContext<AppearanceChanges | undefined>(undefined);

/** The person's changes of the appearance and their saves, kept above the routes. */
export function AppearanceChangesProvider({ children }: { readonly children: ReactNode }) {
  const client = useClient();
  const cache = useQueryClient();
  const { state, taken, readsEnded } = useSession();
  const person = personOf(state);
  const [kept, setKept] = useState<Kept>({ person, shown: NO_CHANGES });
  // Another person, or none: React renders again before anything below does, so no part of the page ever sees the last
  // one's change.
  if (person !== undefined && person !== kept.person) {
    setKept({ person, shown: NO_CHANGES });
  }
  const { shown } = kept;
  const saves = useRef<Saves>(newSaves());
  // The cache of the company that the tab shows, for a save that ends after a move.
  const cacheNow = useRef(cache);
  useLayoutEffect(() => {
    cacheNow.current = cache;
  }, [cache]);
  // A new person, or none: what waits goes, and a save that runs ends in nothing.
  const personNow = useRef(person);
  useLayoutEffect(() => {
    if (person === undefined || person === personNow.current) {
      return;
    }
    personNow.current = person;
    saveWait.stop(saves.current.wait);
    saves.current = newSaves();
  }, [person]);
  useEffect(
    () => () => {
      saveWait.stop(saves.current.wait);
      saves.current = newSaves();
    },
    [],
  );
  const { change, reset, sendNow } = useMemo(() => {
    const setShown = (next: ShownChanges) => {
      setKept((last) => ({ ...last, shown: next }));
    };
    const save = async (mine: Saves, write: Write): Promise<void> => {
      mine.running = write;
      let saved: MyAppearance | undefined;
      let failure: Failure | undefined;
      try {
        saved = await write.send();
      } catch (error) {
        failure = failureOf(error);
      }
      // The newest one left before this one had ended, as the tab went (sendNow): its answer is the one that counts.
      if (mine.running !== write) {
        return;
      }
      mine.running = undefined;
      // A later change waits, whose own save moves the status and the values; or a new person came, and the save was another's.
      if (mine.waiting !== undefined || saves.current !== mine) {
        return;
      }
      const { due } = mine;
      mine.due = undefined;
      if (due !== undefined) {
        void save(mine, due);
        return;
      }
      if (saved === undefined) {
        // The change stays in this browser, and the next change tries again (theming.md).
        setShown({ ...showing(write), status: "failed", problems: failure?.kind === "refused" ? (failure.problem.errors ?? []) : [] });
        return;
      }
      mine.changed = {};
      // A read that runs may have begun before the save, whose answer is newer: the read is cancelled, which TanStack
      // Query does at once, and its answer is dropped.
      void cacheNow.current.cancelQueries({ queryKey: APPEARANCE_QUERY_KEY });
      cacheNow.current.setQueryData<MyAppearance>(APPEARANCE_QUERY_KEY, saved);
      setShown({ ...NO_CHANGES, status: "saved" });
    };
    /** Sends the write now, or once the one that runs has ended. */
    const next = (mine: Saves, write: Write) => {
      if (mine.running !== undefined) {
        mine.due = write;
      } else {
        void save(mine, write);
      }
    };
    /** Ends once a save may go, or `waits` says that it waits no more: with fresh values, or with those that the tab has when they cannot be read. */
    const valuesReady = async (waits: () => boolean): Promise<void> => {
      let failed: QueryClient | undefined;
      while (waits()) {
        await readsEnded();
        const now = cacheNow.current;
        const { data, isInvalidated, fetchStatus } = now.getQueryState(APPEARANCE_QUERY_KEY) ?? {};
        if (!onlineManager.isOnline() || (fetchStatus !== "fetching" && (now === failed || (data !== undefined && isInvalidated === false)))) {
          return;
        }
        try {
          // It joins a read that runs.
          await now.fetchQuery(appearanceQuery(client));
        } catch (error) {
          // A read that went with the frame or the company's cache has not failed: the values are read again.
          if (!(error instanceof CancelledError)) {
            failed = now;
          }
        }
      }
    };
    /** Shows the write's change, and drops the write that waited before it. */
    const show = (mine: Saves, write: Write) => {
      mine.changed = write.changed.values;
      setShown(showing(write));
      saveWait.stop(mine.wait);
      mine.waiting = undefined;
      mine.due = undefined;
    };
    const change = (values: Partial<AppearanceValues>, over: AppearanceValues) => {
      const mine = saves.current;
      const changed: Changed = { values: { ...mine.changed, ...values }, over };
      const send = () => {
        // As the save is sent, and not as the change came: a read may have brought another tab's save meanwhile.
        const every = withChange(changed, cacheNow.current.getQueryData<MyAppearance>(APPEARANCE_QUERY_KEY)?.values);
        return keyedWrite((options) => client.updateMyAppearance(every, { ...options, keepalive: true })).run();
      };
      const write: Write = { source: "own", changed, send };
      show(mine, write);
      mine.waiting = write;
      mine.wait = saveWait.start(() => {
        // It waits no more once a later change or "Återställ" has come, the reads have brought another person, or the tab has gone.
        const waits = () => mine.waiting === write && saves.current === mine;
        void valuesReady(waits).then(() => {
          if (waits()) {
            mine.waiting = undefined;
            next(mine, write);
          }
        });
      }, SAVE_AFTER_MS);
    };
    const reset = () => {
      const mine = saves.current;
      const none: MyAppearance = { source: "company", values: DEFAULT_APPEARANCE };
      const send = async () => {
        await keyedWrite((options) => client.resetMyAppearance({ ...options, keepalive: true })).run();
        return none;
      };
      const write: Write = { source: none.source, changed: { values: none.values, over: none.values }, send };
      show(mine, write);
      next(mine, write);
    };
    /** Sends what waits at once, beside a save that runs. */
    const sendNow = () => {
      const mine = saves.current;
      const write = mine.waiting ?? mine.due;
      const now = personOf(taken.current);
      if (write === undefined || (now !== undefined && now !== personNow.current)) {
        return;
      }
      saveWait.stop(mine.wait);
      mine.waiting = undefined;
      mine.due = undefined;
      void save(mine, write);
    };
    return { change, reset, sendNow };
  }, [client, taken, readsEnded]);
  useEffect(() => {
    window.addEventListener("pagehide", sendNow);
    return () => {
      window.removeEventListener("pagehide", sendNow);
    };
  }, [sendNow]);
  const value = useMemo<AppearanceChanges>(() => ({ ...shown, change, reset }), [shown, change, reset]);
  return <AppearanceChangesContext value={value}>{children}</AppearanceChangesContext>;
}

/** The person's changes of the appearance, and a way to make one. */
export function useAppearanceChanges(): AppearanceChanges {
  const changes = useContext(AppearanceChangesContext);
  if (changes === undefined) {
    throw new Error("useAppearanceChanges needs an AppearanceChangesProvider.");
  }
  return changes;
}
