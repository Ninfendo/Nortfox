// SPDX-License-Identifier: AGPL-3.0-only

// A person's appearance values on the page (plan 2.10; D33; docs/design/
// theming.md): getMyAppearance under one query key, whose values the frame's
// look, the switcher, Talformat and the Kortkommandon dialog's switch show,
// and the person's change of them, which the tab keeps above the routes and saves
// (appearance-changes.tsx). A change holds until it is saved, over what a
// read gives, in the frame of another company too: that frame's read may be
// answered before the save. The settings that the person did not change show
// what the read gives. Another tab's save holds at this tab's next read
// of the session, when it gains focus or becomes visible (D33): the
// session's read brings a read of the appearance (session.tsx). Such a read
// that fails keeps the values, as the session's read on a return keeps the
// page. A first read that failed and is made again keeps its failure until
// it answers, so its "Försök igen" stays, busy; one that the browser's going
// offline kept from an answer waits for the connection (read-failure.ts).
// After a save, getMyAppearance gives the source own (plan 2.10), and after
// "Återställ" the source company. The frame reads them once and hands them
// down, so no part of it reads them again. The values
// are the person's own, in every company; the read sits in the cache of the
// company that the frame shows, as getMyAppearance works there.

import type { AppearanceValues, FieldProblem, MyAppearance } from "@nortfox/client";
import { useQuery } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useMemo } from "react";
import { call, type Failure } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { APPEARANCE_QUERY_KEY, useAppearanceChanges, withChange, type AppearanceChanges, type SaveStatus } from "./appearance-changes.tsx";
import { useReadFailure } from "./read-failure.ts";
import { READ_AGAIN_WITH_SESSION } from "./session.tsx";

export interface Appearance {
  /** The values that the page uses: the saved ones, with the changes that are not saved yet over them; undefined until getMyAppearance answers, and when it fails, with no change that waits for its save. The same object until one of the two changes. */
  readonly values: AppearanceValues | undefined;
  /** Puts a setting's new value on the page at once, or several's, and saves it 400 ms after the last change. It takes what changed, and the values that the page shows. */
  readonly change: AppearanceChanges["change"];
  /** Whose the values are: own, or company for a person who has saved none; undefined while the values are. */
  readonly source: MyAppearance["source"] | undefined;
  /** "Återställ": the default look at once, and the person's own values taken away. */
  readonly reset: () => void;
  readonly status: SaveStatus;
  /** Whether no change waits for its save, or could not be saved. */
  readonly saved: boolean;
  /** What the server refused of the last save, each with the pointer of its setting, such as /style. */
  readonly problems: readonly FieldProblem[];
  /** Why getMyAppearance failed before it gave any values, and a way to read it again. */
  readonly failure: Failure | undefined;
  readonly retry: () => void;
  /** Whether the failed read is made again: the failure stays, and its "Försök igen" is busy, until the read answers. */
  readonly retrying: boolean;
  /** Whether there are no values yet, since the browser is offline: getMyAppearance waits for the connection. */
  readonly waits: boolean;
}

/** The appearance that the frame reads, for the parts of it that show or change it. */
export const AppearanceContext = createContext<Appearance | undefined>(undefined);

/** The appearance that the frame reads. */
export function useFrameAppearance(): Appearance {
  const appearance = useContext(AppearanceContext);
  if (appearance === undefined) {
    throw new Error("useFrameAppearance needs the frame's AppearanceContext.");
  }
  return appearance;
}

/** The person's appearance values, read with the session, and a way to change them: the frame's one read. */
export function useAppearance(): Appearance {
  const client = useClient();
  const read = useQuery({
    queryKey: APPEARANCE_QUERY_KEY,
    queryFn: ({ signal }) => call((options) => client.getMyAppearance(options), { signal }),
    meta: READ_AGAIN_WITH_SESSION,
  });
  const { changed, source, status, problems, change, reset } = useAppearanceChanges();
  const { failure, retrying, waits } = useReadFailure(read);
  const { refetch } = read;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const newest = read.data?.values;
  const values = useMemo(() => (changed === undefined ? newest : withChange(changed, newest)), [changed, newest]);
  // A read again that fails keeps the values that came before.
  const none = values === undefined;
  return { values, change, source: source ?? read.data?.source, reset, status, saved: changed === undefined, problems, failure: none ? failure : undefined, retry, retrying, waits: none && waits };
}
