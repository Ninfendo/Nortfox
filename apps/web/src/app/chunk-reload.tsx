// SPDX-License-Identifier: AGPL-3.0-only

// After an upgrade, a tab that was open asks for code-split files that the
// new build no longer has, and gets 404 (D24). Vite tells it with the event
// vite:preloadError. The page then reloads once, to get the new build, and
// marks that in sessionStorage with the time, which holds nothing else and
// no company's data. A second failure shows the server-failed look (D46).
// A good load of a code-split file clears the mark (plan 2.1): loadChunk,
// and lazyPage for a page. It clears it only once the page has run a minute
// (MARK_HOLDS_FOR) since the reload, so the files that a page load loads
// first clear nothing: when the frame's file loads well and then the page's
// file fails again, the second failure shows the look, and the page never
// reloads without end. Nor does a good load in the page load in which a
// chunk failed clear anything: when only a style sheet fails, Vite still
// gives the file's script once ChunkGuard has kept the error from throwing,
// and so does another file that loads well before the reload. The session
// settles before any such file loads, so it clears nothing. It is the one
// module that reloads the page (eslint.config.js).

import { lazy, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { texts } from "../texts.ts";
import { ServerFailed } from "./failure.tsx";

/** The mark of a reload after a failed chunk. */
export const CHUNK_FLAG = "nortfox:chunk-reload";

/**
 * How long a mark holds after the reload, in milliseconds: a good load
 * clears it only after this time, when the page has loaded the files of its
 * start, the frame and the page among them.
 */
export const MARK_HOLDS_FOR = 60_000;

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
 * A chunk failed to load: the page reloads, and marks the time, unless it
 * did so for a failed chunk already. A browser that keeps no mark gets the
 * look at once, so the page never reloads without end.
 */
export function chunkFailed(storage: MarkStorage = sessionStorage): "reloaded" | "failed" {
  pageLoad.failed = true;
  try {
    if (storage.getItem(CHUNK_FLAG) !== null) {
      return "failed";
    }
    storage.setItem(CHUNK_FLAG, String(Date.now()));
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

/**
 * A file loaded well: the next failed chunk may reload again, once the page
 * has run MARK_HOLDS_FOR since the reload, and unless a chunk failed in this
 * page load. A mark that holds no time, or a time after now, which a clock
 * set back gives, is cleared.
 */
export function chunksLoaded(storage: MarkStorage = sessionStorage): void {
  if (pageLoad.failed) {
    return;
  }
  let age = Infinity;
  try {
    age = Date.now() - Number(storage.getItem(CHUNK_FLAG));
  } catch {
    // A browser that keeps no mark has none to clear.
  }
  if (!(age >= 0 && age < MARK_HOLDS_FOR)) {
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
