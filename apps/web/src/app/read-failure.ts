// SPDX-License-Identifier: AGPL-3.0-only

// The failure of a read that a page shows, and keeps while "Försök igen"
// makes the read again (docs/design/rules.md, section 5): TanStack Query
// takes the error of a query with no data away as soon as it reads again, so
// the failure is kept here until the read answers. The look stays then, with
// its "Försök igen" busy and its focus, also when that try fails because the
// browser went offline. A read that failed so with no failure before it has
// no look: it waits for the connection, as a read that starts while the
// browser is offline does, and is made again once the browser is online.
// Where it has given nothing yet, its place says "Kräver anslutning". The
// frame's getMe, the appearance (appearance.ts) and the lists of the company
// picker and the switcher (companies/list-failure.tsx) use it.

import { useState } from "react";
import { failureOf, type Failure } from "../api/call.ts";

/** What the hook reads of a read, as TanStack Query gives it. */
export interface FailedRead {
  readonly data: unknown;
  readonly error: unknown;
  readonly isError: boolean;
  readonly isSuccess: boolean;
  readonly isFetching: boolean;
  readonly isPaused: boolean;
}

export interface ReadFailure {
  /** Why the read failed, also while it is made again. */
  readonly failure: Failure | undefined;
  /** Whether the failed read is made again: its "Försök igen" is busy until the read answers. */
  readonly retrying: boolean;
  /** Whether the read has given nothing yet, since the browser is offline: its place says "Kräver anslutning". */
  readonly waits: boolean;
}

/** The failure that a page keeps, and what was read: a search's failure is not the next one's. */
interface Kept {
  readonly of: string;
  readonly error: unknown;
}

/** The failure of a read; `of` names what is read, when one place reads one thing after another, such as the matches of a search. */
export function useReadFailure({ data, error, isError, isSuccess, isFetching, isPaused }: FailedRead, of = ""): ReadFailure {
  const [last, setLast] = useState<Kept | undefined>(undefined);
  const kept = last?.of === of ? last : undefined;
  const dropped = isError && failureOf(error).kind === "offline";
  // React renders again at once with the new state, before the children render.
  if (isError && !dropped && error !== kept?.error) {
    setLast({ of, error });
  } else if (last !== undefined && (isSuccess || kept === undefined)) {
    setLast(undefined);
  }
  if (kept === undefined) {
    return { failure: undefined, retrying: false, waits: data === undefined && (isPaused || dropped) };
  }
  return { failure: failureOf(kept.error), retrying: isFetching, waits: false };
}
