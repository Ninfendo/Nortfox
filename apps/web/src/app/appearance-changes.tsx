// SPDX-License-Identifier: AGPL-3.0-only

// A person's change of the appearance values and its save (plan 2.10; D33;
// docs/design/theming.md, Saving), which the tab keeps above the routes that
// the router keys by the person and the company, as it keeps the logout and
// Språk's change (person-actions.tsx). The values are the person's, in every
// company, so a change that waits or saves when the tab goes to another
// company, or to the company picker's page, holds there at once and is
// saved from there. A change applies at once: the page shows the new
// values. They are saved through updateMyAppearance, which takes every
// value, 400 ms after the last change, with a new key each time. The tab
// sends one save at a time: while one runs, the newest values wait, and go
// once it has ended, whether it succeeded or failed, so the last change is
// the one that the server holds. While they save, the status says so; a save
// that fails, also while offline, keeps the change in this browser, and the
// next change tries again. What the server says of a value that it refuses
// is kept with the setting that it names, whose control shows it. Once the
// last change is saved, the saved values are the answer of getMyAppearance
// in the cache of the company that the tab shows then, so nothing read
// before the save comes back, and the tab takes another tab's later save at
// its next read of the session (appearance.ts). "Återställ" shows the
// default look at once and takes the person's own values away with
// resetMyAppearance, with no wait, in the same queue: a change that waits is
// dropped, and a save that runs ends first. resetMyAppearance answers with
// nothing, and a person with no values of their own has NortFox's default
// until a company can set a style (slice 4g), so the default is the answer
// of getMyAppearance then.
// A change of the person, a logout among them, drops what waits: no change
// of the last person's is sent for the next, or shows to them. A session
// that could not be read is no change of the person.

import type { AppearanceValues, FieldProblem, MyAppearance } from "@nortfox/client";
import { DEFAULT_APPEARANCE } from "@nortfox/engine";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { failureOf, keyedWrite, type Failure } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { personOf, useSession } from "./session.tsx";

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

/** What shows of the changes: the values of the last one, until they are saved, whose values they are, the status of their save, and what the server refused of them. */
interface ShownChanges {
  readonly changed: AppearanceValues | undefined;
  /** own while a change waits for its save, company while "Återställ" does; undefined once the server holds it. */
  readonly source: MyAppearance["source"] | undefined;
  readonly status: SaveStatus;
  /** The refusal's problems, each with the pointer of its setting, such as /style, until the next change. */
  readonly problems: readonly FieldProblem[];
}

export interface AppearanceChanges extends ShownChanges {
  /** Puts new values on the page at once, every one of them, and saves them 400 ms after the last change. */
  readonly change: (values: AppearanceValues) => void;
  /** Puts the default look on the page at once, and takes the person's own values away. */
  readonly reset: () => void;
}

/** A write of the queue: the values that the page shows meanwhile and whose they are, and the call, which gives what getMyAppearance answers after it. */
interface Write extends MyAppearance {
  readonly send: () => Promise<MyAppearance>;
}

/** One person's saves: the wait of the last change, the write that runs, and the newest one, which came or whose wait ended while it ran. */
interface Saves {
  wait: number | undefined;
  waiting: boolean;
  running: boolean;
  due: Write | undefined;
}

/** What shows of the changes, and the person whose changes they are. */
interface Kept {
  readonly person: string | undefined;
  readonly shown: ShownChanges;
}

const NO_CHANGES: ShownChanges = { changed: undefined, source: undefined, status: undefined, problems: [] };
/** The change of a write, shown while it waits and runs. */
const showing = ({ values, source }: Write): ShownChanges => ({ changed: values, source, status: "saving", problems: [] });
const newSaves = (): Saves => ({ wait: undefined, waiting: false, running: false, due: undefined });

const AppearanceChangesContext = createContext<AppearanceChanges | undefined>(undefined);

/** The person's changes of the appearance and their saves, kept above the routes. */
export function AppearanceChangesProvider({ children }: { readonly children: ReactNode }) {
  const client = useClient();
  const cache = useQueryClient();
  const { state } = useSession();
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
    },
    [],
  );
  const ways = useMemo(() => {
    const setShown = (next: ShownChanges) => {
      setKept((last) => ({ ...last, shown: next }));
    };
    const save = async (mine: Saves, write: Write): Promise<void> => {
      mine.running = true;
      let saved: MyAppearance | undefined;
      let failure: Failure | undefined;
      try {
        saved = await write.send();
      } catch (error) {
        failure = failureOf(error);
      }
      mine.running = false;
      // A later change waits, whose own save moves the status and the values; or a new person came, and the save was another's.
      if (mine.waiting || saves.current !== mine) {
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
      // A read that runs may have begun before the save, whose answer is newer: the read is cancelled, which TanStack
      // Query does at once, and its answer is dropped.
      void cacheNow.current.cancelQueries({ queryKey: APPEARANCE_QUERY_KEY });
      cacheNow.current.setQueryData<MyAppearance>(APPEARANCE_QUERY_KEY, saved);
      setShown({ ...NO_CHANGES, status: "saved" });
    };
    /** Sends the write now, or once the one that runs has ended. */
    const next = (mine: Saves, write: Write) => {
      if (mine.running) {
        mine.due = write;
      } else {
        void save(mine, write);
      }
    };
    /** Shows the write's values, and drops the change that waited before it. */
    const show = (write: Write): Saves => {
      const mine = saves.current;
      setShown(showing(write));
      saveWait.stop(mine.wait);
      mine.waiting = false;
      mine.due = undefined;
      return mine;
    };
    const change = (values: AppearanceValues) => {
      const write: Write = { source: "own", values, send: () => keyedWrite((options) => client.updateMyAppearance(values, options)).run() };
      const mine = show(write);
      mine.waiting = true;
      mine.wait = saveWait.start(() => {
        mine.waiting = false;
        next(mine, write);
      }, SAVE_AFTER_MS);
    };
    const reset = () => {
      const none: MyAppearance = { source: "company", values: DEFAULT_APPEARANCE };
      const send = async () => {
        await keyedWrite((options) => client.resetMyAppearance(options)).run();
        return none;
      };
      const write: Write = { ...none, send };
      next(show(write), write);
    };
    return { change, reset };
  }, [client]);
  const value = useMemo<AppearanceChanges>(() => ({ ...shown, ...ways }), [shown, ways]);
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
