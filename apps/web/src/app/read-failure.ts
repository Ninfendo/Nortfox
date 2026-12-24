// SPDX-License-Identifier: AGPL-3.0-only

// The failure of a read that a page shows, and keeps while "Försök igen"
// makes the read again (docs/design/rules.md, section 5): TanStack Query
// takes the error of a query with no data away as soon as it reads again, so
// the failure is kept here until the read answers. The look stays then, with
// its "Försök igen" busy and its focus. A read that failed because the
// browser went offline has no look but the offline bar, so that read, made
// again once the browser is online, is a first read again. The frame's getMe
// and the appearance (appearance.ts) use it.

import { useState } from "react";
import { failureOf, type Failure } from "../api/call.ts";

/** What the hook reads of a read, as TanStack Query gives it. */
export interface FailedRead {
  readonly error: unknown;
  readonly isError: boolean;
  readonly isSuccess: boolean;
  readonly isPending: boolean;
  readonly isFetching: boolean;
}

export interface ReadFailure {
  /** Why the read failed, also while it is made again. */
  readonly failure: Failure | undefined;
  /** Whether the failed read is made again: its "Försök igen" is busy until the read answers. */
  readonly retrying: boolean;
}

export function useReadFailure({ error, isError, isSuccess, isPending, isFetching }: FailedRead): ReadFailure {
  const [last, setLast] = useState<unknown>(undefined);
  // React renders again at once with the new state, before the children render.
  if (isError && error !== last) {
    setLast(error);
  } else if (isSuccess && last !== undefined) {
    setLast(undefined);
  }
  if (last === undefined) {
    return { failure: undefined, retrying: false };
  }
  const failure = failureOf(last);
  const again = isPending && isFetching && failure.kind !== "offline";
  return { failure: isError || again ? failure : undefined, retrying: isFetching && (isError || again) };
}
