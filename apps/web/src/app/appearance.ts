// SPDX-License-Identifier: AGPL-3.0-only

// A person's appearance values on the page (plan 2.10; D33; docs/design/
// theming.md): getMyAppearance under one query key, which the Kortkommandon
// dialog's switch reads now and part 5's switcher reads too, and the
// person's change of them, which the tab keeps above the routes and saves
// (appearance-changes.tsx). A change holds until it is saved, over what a
// read gives, in the frame of another company too: that frame's read may be
// answered before the save. Another tab's save holds at this tab's next read
// of the session, when it gains focus or becomes visible (D33): the
// session's read brings a read of the appearance (session.tsx). Such a read
// that fails keeps the values, as the session's read on a return keeps the
// page. A first read that failed and is made again keeps its failure until
// it answers, so its "Försök igen" stays, busy; one that the browser's going
// offline kept from an answer waits for the connection (read-failure.ts).
// After a save, getMyAppearance gives the source own (plan 2.10). The values
// are the person's own, in every company; the read sits in the cache of the
// company that the frame shows, as getMyAppearance works there.

import type { AppearanceValues } from "@nortfox/client";
import { useQuery } from "@tanstack/react-query";
import { useCallback } from "react";
import { call, type Failure } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { APPEARANCE_QUERY_KEY, useAppearanceChanges, type SaveStatus } from "./appearance-changes.tsx";
import { useReadFailure } from "./read-failure.ts";
import { READ_AGAIN_WITH_SESSION } from "./session.tsx";

export interface Appearance {
  /** The values that the page uses: the last change, or the saved ones; undefined until getMyAppearance answers, and when it fails, with no change that waits for its save. */
  readonly values: AppearanceValues | undefined;
  /** Puts new values on the page at once, every one of them, and saves them 400 ms after the last change. */
  readonly change: (values: AppearanceValues) => void;
  readonly status: SaveStatus;
  /** Why getMyAppearance failed before it gave any values, and a way to read it again. */
  readonly failure: Failure | undefined;
  readonly retry: () => void;
  /** Whether the failed read is made again: the failure stays, and its "Försök igen" is busy, until the read answers. */
  readonly retrying: boolean;
  /** Whether there are no values yet, since the browser is offline: getMyAppearance waits for the connection. */
  readonly waits: boolean;
}

/** The person's appearance values, read with the session, and a way to change them. */
export function useAppearance(): Appearance {
  const client = useClient();
  const read = useQuery({
    queryKey: APPEARANCE_QUERY_KEY,
    queryFn: ({ signal }) => call((options) => client.getMyAppearance(options), { signal }),
    meta: READ_AGAIN_WITH_SESSION,
  });
  const { changed, status, change } = useAppearanceChanges();
  const { failure, retrying, waits } = useReadFailure(read);
  const { refetch } = read;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const values = changed ?? read.data?.values;
  // A read again that fails keeps the values that came before.
  const none = values === undefined;
  return { values, change, status, failure: none ? failure : undefined, retry, retrying, waits: none && waits };
}
