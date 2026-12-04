// SPDX-License-Identifier: AGPL-3.0-only

// After an upgrade, a tab that was open asks for code-split files that the
// new build no longer has, and gets 404 (D24). Vite tells it with the event
// vite:preloadError. The page then reloads once, to get the new build, and
// marks that in sessionStorage, which holds nothing else and no company's
// data. A second failure shows the server-failed look, and the next good
// load clears the mark (plan 2.1, D46). It is the one module that reloads
// the page (eslint.config.js).

import { useEffect, useState, type ReactNode } from "react";
import { texts } from "../texts.ts";
import { ServerFailed } from "./failure.tsx";

/** The mark of a reload after a failed chunk. */
export const CHUNK_FLAG = "nortfox:chunk-reload";

/** What the module reads and writes of sessionStorage. */
export type MarkStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Reloads the page: the page's own location. A test replaces `reload`, so its page stays. */
export const reloading: { reload: () => void } = {
  reload: location.reload.bind(location),
};

/**
 * A chunk failed to load: the page reloads, unless it did so for a failed
 * chunk already. A browser that keeps no mark gets the look at once, so the
 * page never reloads without end.
 */
export function chunkFailed(storage: MarkStorage = sessionStorage): "reloaded" | "failed" {
  try {
    if (storage.getItem(CHUNK_FLAG) !== null) {
      return "failed";
    }
    storage.setItem(CHUNK_FLAG, "1");
  } catch {
    return "failed";
  }
  reloading.reload();
  return "reloaded";
}

/** The page loaded well: the next failed chunk may reload again. */
export function chunksLoaded(storage: MarkStorage = sessionStorage): void {
  try {
    storage.removeItem(CHUNK_FLAG);
  } catch {
    // A browser that keeps no mark has none to clear.
  }
}

/** Shows its children, or the server-failed look once a chunk has failed twice. */
export function ChunkGuard({ children }: { readonly children: ReactNode }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const heard = (event: Event) => {
      event.preventDefault();
      if (chunkFailed() === "failed") {
        setFailed(true);
      }
    };
    window.addEventListener("vite:preloadError", heard);
    return () => {
      window.removeEventListener("vite:preloadError", heard);
    };
  }, []);
  if (!failed) {
    return children;
  }
  return (
    <main className="mx-auto w-full max-w-[400px] px-4 py-10">
      <ServerFailed
        text={texts.t("app.page-failed")}
        onRetry={() => {
          chunksLoaded();
          reloading.reload();
        }}
      />
    </main>
  );
}
