// SPDX-License-Identifier: AGPL-3.0-only

// Reads again what the page shows, as the app does after a leave or when a
// list opens anew (apps/web/src/app/session.tsx). A browser that is online
// again reads nothing that has succeeded, so it is no way to such a read.
// The cache is the app's own, inside its tree: the test takes the one that
// the app mounted last.

import { QueryClient } from "@tanstack/react-query";
import { vi } from "vitest";

/** Call before the app renders. Gives a function that reads again all that the page shows, until vi.restoreAllMocks(). */
export function readsAgain(): () => void {
  const mount = vi.spyOn(QueryClient.prototype, "mount");
  return () => {
    void (mount.mock.contexts.at(-1) as QueryClient | undefined)?.invalidateQueries();
  };
}
