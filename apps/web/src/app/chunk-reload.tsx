// SPDX-License-Identifier: AGPL-3.0-only

// After an upgrade, a tab that was open asks for code-split files that the
// new build no longer has, and gets 404 (D24). Vite tells it with the event
// vite:preloadError. The page then reloads once, to get the new build, and
// marks that in sessionStorage, which holds nothing else and no company's
// data. A second failure shows the server-failed look, and the next good
// load of a code-split file clears the mark (plan 2.1, D46): loadChunk,
// and lazyPage for a page. A good load in the page load in which a chunk
// failed clears nothing: when only a style sheet fails, Vite still gives
// the file's script once ChunkGuard has kept the error from throwing, and
// so does another file that loads well before the reload. The session
// settles before any such file loads, so it clears nothing. It is the one
// module that reloads the page (eslint.config.js).

import { lazy, useEffect, useState, type ComponentType, type ReactNode } from "react";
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
 * This page load: whether a chunk failed in it. Then the page reloads, or
 * shows the look, and no good load clears the mark before the reload. A
 * reload starts a new page load; a test that stands for one sets it back.
 */
export const pageLoad = { failed: false };

/**
 * A chunk failed to load: the page reloads, unless it did so for a failed
 * chunk already. A browser that keeps no mark gets the look at once, so the
 * page never reloads without end.
 */
export function chunkFailed(storage: MarkStorage = sessionStorage): "reloaded" | "failed" {
  pageLoad.failed = true;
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

/** Clears the mark, so the next failed chunk may reload again. */
function clearMark(storage: MarkStorage): void {
  try {
    storage.removeItem(CHUNK_FLAG);
  } catch {
    // A browser that keeps no mark has none to clear.
  }
}

/** The page loaded well: the next failed chunk may reload again, unless a chunk failed in this page load. */
export function chunksLoaded(storage: MarkStorage = sessionStorage): void {
  if (!pageLoad.failed) {
    clearMark(storage);
  }
}

/**
 * A code-split file, loaded: a good load clears the mark, so a later
 * failure may reload again (chunksLoaded). When the file fails, Vite tells
 * the page with vite:preloadError, which ChunkGuard hears and keeps from
 * throwing, and the import gives nothing, or the file's script when only a
 * style sheet failed. The page then reloads, or shows the server-failed
 * look, and what waits for the file waits on.
 */
export async function loadChunk<T>(load: () => Promise<T>): Promise<T> {
  const loaded: T | undefined = await load();
  if (loaded === undefined) {
    return new Promise<never>(() => undefined);
  }
  chunksLoaded();
  return loaded;
}

/** A page in a code-split file (plan 2.1), as React.lazy makes it, loaded through loadChunk. */
export function lazyPage<P extends object>(load: () => Promise<{ readonly default: ComponentType<P> }>) {
  return lazy(() => loadChunk(load));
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
          clearMark(sessionStorage);
          reloading.reload();
        }}
      />
    </main>
  );
}
