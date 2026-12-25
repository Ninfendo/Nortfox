// SPDX-License-Identifier: AGPL-3.0-only

// After an upgrade, a tab that was open asks for code-split files that the
// new build no longer has, and gets 404 (D24). Vite tells it with the event
// vite:preloadError. The page then reloads once, to get the new build, and
// marks that in sessionStorage with the time, which holds nothing else and
// no company's data. A failure in the page load that the reload started,
// one that started less than a minute after the reload (MARK_HOLDS_FOR),
// shows the server-failed look (D46), also when it comes more than a minute
// after the page load's start: a slow page load whose file keeps failing
// reloads once (#171). A failure ten minutes or more after the reload
// (LATER_UPGRADE_AFTER) comes from a later upgrade, and reloads once again,
// also in the page load that the reload started: a tab left open over an
// upgrade reloads once. A mark from longer before a page load started
// counts for nothing in it either, so at a later upgrade in the same tab a
// failure reloads once again, though no good load cleared the mark. A page
// that the browser shows again from its back-forward cache starts a new
// page load then. A good load of a code-split file clears the mark (plan
// 2.1): loadChunk, and lazyPage for a page. It clears it only once the page
// has run a minute since the reload, so the files that a page load loads
// first clear nothing: when the frame's file loads well and then the page's
// file fails again, the second failure shows the look, and the page never
// reloads without end. Nor does a good load in the page load in which a
// chunk failed clear anything: when only a style sheet fails, Vite still
// gives the file's script once ChunkGuard has kept the error from throwing,
// and so does another file that loads well before the reload. The session
// settles before any such file loads, so it clears nothing. Where the
// browser blocks sessionStorage, the page cannot mark a reload, so a failed
// chunk shows the look at once, and a good load does nothing. A file that
// fails while the browser is offline tells nothing of an upgrade, and a
// reload then would take the page away for the browser's own error page: the
// page stays, marks nothing, and loads the file again once the browser is
// online. A file that the page can do without loads quietly (loadQuietly):
// when it fails, the page goes on without it. A style's or a font's file,
// which is no code-split one, is as gone after an upgrade: person-look.tsx
// tells of it here (reloadsForLook), and the page reloads once for it too,
// but no look takes the page's place. It is the one module that reloads the
// page (eslint.config.js).

import { lazy, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { ServerFailed } from "./failure.tsx";
import { useTexts } from "./texts.tsx";

/** The mark of a reload after a failed chunk. */
export const CHUNK_FLAG = "nortfox:chunk-reload";

/**
 * How long a mark holds after the reload, in milliseconds: a page load that
 * starts in this time is the one that the reload started, and a failed
 * chunk in it shows the look; a good load clears the mark only after it,
 * when the page has loaded the files of its start, the frame and the page
 * among them. A mark from longer before a page load started counts for
 * nothing in it.
 */
export const MARK_HOLDS_FOR = 60_000;

/**
 * How long after the reload a failed chunk comes from a later upgrade, in
 * milliseconds: ten minutes. Such a failure reloads once again, also in the
 * page load that the reload started. A page load settles well before it:
 * the session within getSession's 30 s signal, and then its first files,
 * also a slow one.
 */
export const LATER_UPGRADE_AFTER = 600_000;

/** What the module reads and writes of sessionStorage. */
export type MarkStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Reloads the page: the page's own location. A test replaces `reload`, so its page stays. */
export const reloading: { reload: () => void } = {
  reload: location.reload.bind(location),
};

/**
 * This page load: when the browser started it, and whether a chunk failed in
 * it. Then the page reloads, or shows the look, and no good load clears the
 * mark before the reload. Its start is the time that this module runs, less
 * the time since the page load's start on the page's own clock
 * (performance.now()), so a slow first file does not move it: the page load
 * that a reload starts starts a moment after the mark. Not
 * performance.timeOrigin, which a browser may count from a clock that drifts
 * from Date.now()'s, by minutes where the computer has slept; over the short
 * time since the start, the two clocks agree. A reload starts a new page
 * load, and so does a show from the back-forward cache (ChunkGuard); a test
 * that stands for one sets both.
 */
export const pageLoad = { startedAt: Date.now() - performance.now(), failed: false };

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
 * Whether the storage holds a mark that holds at `from`: the time of a
 * reload less than MARK_HOLDS_FOR before `from`, and less than
 * LATER_UPGRADE_AFTER before now. A mark from longer before holds not, nor
 * one that holds no time, nor one with a time after now, which a clock set
 * back gives. A mark from after `from` and before now holds: this page
 * load's own reload, which comes in a moment. Throws where the storage
 * throws.
 */
function markHolds(storage: MarkStorage, from: number): boolean {
  const mark = storage.getItem(CHUNK_FLAG);
  if (mark === null || !/^\d+$/u.test(mark)) {
    return false;
  }
  const at = Number(mark);
  const now = Date.now();
  return at <= now && from - at < MARK_HOLDS_FOR && now - at < LATER_UPGRADE_AFTER;
}

/**
 * A chunk failed to load: the page reloads, and marks the time, unless a
 * mark holds at the page load's start (markHolds), in the page load that
 * the reload started: then it shows the look, also more than a minute after
 * the page load's start, until a later upgrade (LATER_UPGRADE_AFTER). A
 * browser that keeps no mark, or blocks sessionStorage, gets the look at
 * once, so the page never reloads without end.
 */
export function chunkFailed(storage: MarkStorage | null = sessionMarks()): "reloaded" | "failed" {
  pageLoad.failed = true;
  try {
    if (storage === null || markHolds(storage, pageLoad.startedAt)) {
      return "failed";
    }
    storage.setItem(CHUNK_FLAG, String(Date.now()));
  } catch {
    return "failed";
  }
  reloading.reload();
  return "reloaded";
}

/**
 * A file of the look, a style's or a font's, did not load while the browser
 * is online: whether the page reloads for it, once, as for a failed chunk
 * (chunkFailed). When it does not, the page stays in use as it is, in the
 * style that it has. It takes no storage, so no caller can make the page
 * reload without end.
 */
export function reloadsForLook(): boolean {
  return chunkFailed() === "reloaded";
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
 * A file loaded well: the mark is cleared once it holds no more now
 * (markHolds), when the page has run MARK_HOLDS_FOR since the reload, and
 * unless a chunk failed in this page load. Such a mark counts for nothing in
 * a later page load, so sessionStorage keeps none for long, and a failure
 * after it in this page load reloads once again. Where the browser blocks
 * sessionStorage, there is no mark, and it does nothing.
 */
export function chunksLoaded(storage: MarkStorage | null = sessionMarks()): void {
  if (pageLoad.failed) {
    return;
  }
  let holds = false;
  try {
    holds = storage !== null && markHolds(storage, Date.now());
  } catch {
    // A browser that keeps no mark has none to clear.
  }
  if (!holds) {
    clearMark(storage);
  }
}

/** Resolves once the browser says that it is online again. */
function onlineAgain(): Promise<void> {
  return new Promise((resolve) => {
    window.addEventListener(
      "online",
      () => {
        resolve();
      },
      { once: true },
    );
  });
}

/**
 * A code-split file, loaded: a good load clears a mark that holds no more
 * (chunksLoaded). When the file fails, Vite tells the page with
 * vite:preloadError, which ChunkGuard hears and keeps from throwing, and the
 * import gives nothing, or the file's script when only a style sheet
 * failed. The page then reloads, or shows the server-failed look, and what
 * waits for the file waits on. While the browser is offline it does
 * neither: the file is loaded again once the browser is online.
 */
export async function loadChunk<T>(load: () => Promise<T>): Promise<T> {
  const loaded: T | undefined = await load();
  if (loaded === undefined) {
    if (navigator.onLine) {
      return new Promise<never>(() => undefined);
    }
    await onlineAgain();
    return loadChunk(load);
  }
  chunksLoaded();
  return loaded;
}

/** How many files load quietly now, and the failures that ChunkGuard has heard meanwhile, which may be theirs. */
const quiet = { loading: 0, heard: 0 };

/**
 * A code-split file that the page can do without, loaded; undefined when it
 * fails, and the page then neither reloads nor shows the look, and marks
 * nothing. Vite does not tell which file has failed, so ChunkGuard counts
 * the failures that it hears while such files load: when there are more
 * than the files that gave nothing, another file has failed too, and
 * ChunkGuard hears of it again once they have all ended.
 */
export async function loadQuietly<T>(load: () => Promise<T>): Promise<T | undefined> {
  quiet.loading += 1;
  const loaded: T | undefined = await load();
  quiet.loading -= 1;
  if (loaded === undefined) {
    quiet.heard -= 1;
  } else {
    chunksLoaded();
  }
  if (quiet.loading === 0) {
    const others = quiet.heard > 0;
    quiet.heard = 0;
    if (others) {
      window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
    }
  }
  return loaded;
}

/** A page in a code-split file (plan 2.1), as React.lazy makes it, loaded through loadChunk. */
export function lazyPage<P extends object>(load: () => Promise<{ readonly default: ComponentType<P> }>) {
  return lazy(() => loadChunk(load));
}

/**
 * Shows its children, or the server-failed look once a chunk has failed
 * twice. A page that the browser shows again from its back-forward cache
 * keeps this page load's state, but starts a new page load: the mark of a
 * reload a minute or more before counts for nothing in it.
 */
export function ChunkGuard({ children }: { readonly children: ReactNode }) {
  const { t } = useTexts();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const heard = (event: Event) => {
      event.preventDefault();
      // It may be of a file that loads quietly: loadQuietly tells once that one has ended.
      if (quiet.loading > 0) {
        quiet.heard += 1;
        return;
      }
      // Offline, the file is loaded again once the browser is online (loadChunk).
      if (navigator.onLine && chunkFailed() === "failed") {
        setFailed(true);
      }
    };
    const shown = (event: PageTransitionEvent) => {
      if (event.persisted) {
        pageLoad.startedAt = Date.now();
        pageLoad.failed = false;
      }
    };
    window.addEventListener("vite:preloadError", heard);
    window.addEventListener("pageshow", shown);
    return () => {
      window.removeEventListener("vite:preloadError", heard);
      window.removeEventListener("pageshow", shown);
    };
  }, []);
  if (!failed) {
    return children;
  }
  return (
    <main className="mx-auto w-full max-w-[400px] px-4 py-10">
      <ServerFailed
        text={t("app.page-failed")}
        onRetry={() => {
          clearMark(sessionMarks());
          reloading.reload();
        }}
      />
    </main>
  );
}
