// SPDX-License-Identifier: AGPL-3.0-only

// After an upgrade, a tab that was open asks for code-split files that the
// new build no longer has, and gets 404 (D24). Vite tells it with the event
// vite:preloadError. The page then reloads once, to get the new build, and
// marks that in sessionStorage with the time, which holds nothing else and
// no company's data. A second failure within a minute of the reload
// (MARK_HOLDS_FOR) shows the server-failed look (D46). A mark from longer
// ago counts for nothing, so at a later upgrade in the same tab a failure
// reloads once again, though no good load cleared the mark. A good load of
// a code-split file clears the mark (plan 2.1): loadChunk, and lazyPage for
// a page. It clears it only once the page has run a minute since the
// reload, so the files that a page load loads first clear nothing: when the
// frame's file loads well and then the page's file fails again, the second
// failure shows the look, and the page never reloads without end. Nor does
// a good load in the page load in which a chunk failed clear anything: when
// only a style sheet fails, Vite still gives the file's script once
// ChunkGuard has kept the error from throwing, and so does another file
// that loads well before the reload. The session settles before any such
// file loads, so it clears nothing. Where the browser blocks sessionStorage,
// the page cannot mark a reload, so a failed chunk shows the look at once,
// and a good load does nothing. It is the one module that reloads the page
// (eslint.config.js).

import { lazy, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { texts } from "../texts.ts";
import { ServerFailed } from "./failure.tsx";

/** The mark of a reload after a failed chunk. */
export const CHUNK_FLAG = "nortfox:chunk-reload";

/**
 * How long a mark holds after the reload, in milliseconds: a failed chunk in
 * this time shows the look, and a good load clears the mark only after it,
 * when the page has loaded the files of its start, the frame and the page
 * among them. A mark from longer ago counts for nothing.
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
 * Where the module keeps the mark: the page's sessionStorage. Where the
 * browser blocks it, as it may where the site may keep no data, its getter
 * throws. A test replaces `storage` to stand for that.
 */
export const marking: { storage: () => MarkStorage } = {
  storage: () => sessionStorage,
};

/** The storage of the mark, or null where the browser blocks it. */
function sessionMarks(): MarkStorage | null {
  try {
    return marking.storage();
  } catch {
    return null;
  }
}

/**
 * Whether the storage holds a mark that holds: the time of a reload less
 * than MARK_HOLDS_FOR ago. A mark from longer ago holds not, nor one that
 * holds no time, nor one with a time after now, which a clock set back
 * gives. Throws where the storage throws.
 */
function markHolds(storage: MarkStorage): boolean {
  const mark = storage.getItem(CHUNK_FLAG);
  const age = mark !== null && /^\d+$/u.test(mark) ? Date.now() - Number(mark) : Infinity;
  return age >= 0 && age < MARK_HOLDS_FOR;
}

/**
 * A chunk failed to load: the page reloads, and marks the time, unless a
 * mark holds (markHolds): then it shows the look. A browser that keeps no
 * mark, or blocks sessionStorage, gets the look at once, so the page never
 * reloads without end.
 */
export function chunkFailed(storage: MarkStorage | null = sessionMarks()): "reloaded" | "failed" {
  pageLoad.failed = true;
  try {
    if (storage === null || markHolds(storage)) {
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
function clearMark(storage: MarkStorage | null): void {
  try {
    storage?.removeItem(CHUNK_FLAG);
  } catch {
    // A browser that keeps no mark has none to clear.
  }
}

/**
 * A file loaded well: the mark is cleared once it holds no more
 * (markHolds), when the page has run MARK_HOLDS_FOR since the reload, and
 * unless a chunk failed in this page load. Such a mark counts for nothing
 * already, so sessionStorage keeps none for long. Where the browser blocks
 * sessionStorage, there is no mark, and it does nothing.
 */
export function chunksLoaded(storage: MarkStorage | null = sessionMarks()): void {
  if (pageLoad.failed) {
    return;
  }
  let holds = false;
  try {
    holds = storage !== null && markHolds(storage);
  } catch {
    // A browser that keeps no mark has none to clear.
  }
  if (!holds) {
    clearMark(storage);
  }
}

/**
 * A code-split file, loaded: a good load clears a mark that holds no more
 * (chunksLoaded). When the file fails, Vite tells the page with
 * vite:preloadError, which ChunkGuard hears and keeps from throwing, and the
 * import gives nothing, or the file's script when only a style sheet
 * failed. The page then reloads, or shows the server-failed look, and what
 * waits for the file waits on.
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
          clearMark(sessionMarks());
          reloading.reload();
        }}
      />
    </main>
  );
}
