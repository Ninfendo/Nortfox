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
// when it fails, the page goes on without it.
// A failed file has one judge (judge). Vite's event names no file, but every
// script of the app comes through loadChunk or loadQuietly, which gets
// nothing right after its own event. So each claims its own failure, and
// loadChunk's is judged at that moment, whatever else loads. A failure that
// neither claims is a style sheet's. While a file loads quietly, the page
// cannot tell the two apart: it keeps what it hears, with whether the
// browser was online then, and judges what is left once no such file loads.
// A page never shows without its style sheet, as the frame's, whose classes
// are in a file of their own (signed-in.css): Vite gives the page's script
// all the same, so loadChunk takes a style sheet's failure that came while
// a file loaded for that file's own, and waits as for a script that failed.
// When the file is loaded again, Vite asks for the style sheet again too.
// The script can come long after the style sheet's failure: the browser may
// be online again by then, or the reload given up. The file is then loaded
// again at once, since nothing else would bring the page.
// A page may hold what a reload would lose and nothing brings back, such as
// a key that shows once (useHoldsReload, issue #236). Until it holds it no
// more, nothing is judged: a script loads again then, and is judged if it
// fails again, and a style sheet's failure is judged then.
// A file can be wanted no more, as the English texts after that person's
// logout: whoever asked for it says so with an AbortSignal (loadChunk). It
// is then a file that the page can do without, and is not loaded again.
// The page stays on the screen from the moment it asks for its reload until
// the new page's HTML has come. What fails meanwhile changes nothing: after
// an upgrade a page's style sheet fails, and its script a moment later. The
// page takes no input meanwhile, since the answer to what a person would
// send is lost with the page. When the browser goes back or forward
// meanwhile, it stops the reload, and the page asks for it again: at once
// when that was in the page, and once the browser shows the page again from
// its back-forward cache when it left the page. When the person stops the
// reload, nothing tells the page: it takes input again after a while
// (askForReload), and loads what failed once more, since what waits for that
// file, such as a page, would else show nothing for good.
// A style's or a font's file, which is no code-split one, is as gone after
// an upgrade: person-look.tsx tells of it here (reloadsForLook), and the
// page reloads once for it too, but no look takes the page's place. While
// the page holds what a reload would lose, it goes on in the style that it
// has, and asks for the file once more after that, as for a script.
// It is the one module that reloads the page (eslint.config.js).

import { lazy, useEffect, useLayoutEffect, useState, type ComponentType, type ReactNode } from "react";
import { CALL_TIMEOUT_MS } from "../api/call.ts";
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

/** Lets the page take input again, once the reload that it asked for last should have come. */
let inputAgain: ReturnType<typeof setTimeout> | undefined;

/** Whether a reload that the page has asked for is on its way: the page takes no input only then (askForReload). */
function reloadComes(): boolean {
  return document.body.inert;
}

/**
 * Asks for the reload. The page stays until the new one comes: it takes no
 * input meanwhile, whose answer, such as a new NortFox ID's key, would be
 * lost. A person may stop the reload, and nothing tells the page: it takes
 * input again after the time that a call may take (D18), and loads once more
 * what waits (waiting). A file that fails then too shows the look, since the
 * mark of this reload holds.
 */
function askForReload(): void {
  document.body.inert = true;
  clearTimeout(inputAgain);
  inputAgain = setTimeout(() => {
    document.body.inert = false;
    freed();
  }, CALL_TIMEOUT_MS);
  reloading.reload();
}

/**
 * A test replaces the reload, so its page stays: the page of the next test
 * waits for no reload, and loads no file of this one's. The app never calls
 * it.
 */
export function forgetReload(): void {
  clearTimeout(inputAgain);
  document.body.inert = false;
  waiting.length = 0;
}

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
  askForReload();
  return "reloaded";
}

/**
 * A file of the look, a style's or a font's, did not load while the browser
 * is online: whether the page reloads for it, once, as for a failed chunk
 * (chunkFailed), or waits with that while it holds what a reload would lose
 * (useHoldsReload). Then nothing is marked, and `again` is called once the
 * page holds it no more, to ask for the file once more. So it is when the
 * reload, for this file or for another, has not come after a while
 * (askForReload). When it is false, the page stays in use as it is, in the
 * style that it has. It takes no storage, so no caller can make the page
 * reload without end.
 */
export function reloadsForLook(again: () => void): boolean {
  return waitsForHold(again) || reloadComes() || chunkFailed() === "reloaded";
}

/** Clears the mark, so the next failed chunk may reload again. */
function clearMark(storage: MarkStorage | null): void {
  try {
    storage?.removeItem(CHUNK_FLAG);
  } catch {
    // A browser that keeps no mark has none to clear.
  }
}

/** What the page has heard and not judged: each failure, by whether the browser was online then. */
let unjudged: boolean[] = [];

/** How many failures no script has claimed: each is a style sheet's. A script's own stands here only until it has claimed it. */
let unclaimed = 0;

/** How many files load quietly now, whose failures the unjudged ones may be. */
let quiet = 0;

/** How many parts of the page hold what a reload would lose. */
let held = 0;

/**
 * A file loaded well: the mark is cleared once it holds no more now
 * (markHolds), when the page has run MARK_HOLDS_FOR since the reload, and
 * unless a chunk failed in this page load, judged or not. Such a mark counts for nothing in
 * a later page load, so sessionStorage keeps none for long, and a failure
 * after it in this page load reloads once again. Where the browser blocks
 * sessionStorage, there is no mark, and it does nothing.
 */
export function chunksLoaded(storage: MarkStorage | null = sessionMarks()): void {
  if (pageLoad.failed || unjudged.includes(true)) {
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

/** Resolves once the browser is online: at once, or when it says so. */
function onlineAgain(): Promise<void> {
  return new Promise((resolve) => {
    if (navigator.onLine) {
      resolve();
      return;
    }
    window.addEventListener(
      "online",
      () => {
        resolve();
      },
      { once: true },
    );
  });
}

/** Shows the server-failed look: ChunkGuard's, while it is on the page. */
let showLook: () => void = () => undefined;

/** Whether the look stands in the page's place: nothing waits for a file then. */
let lookStands = false;

/** Judges a failed file: the page reloads, or shows the look. What else was heard goes with the page, and so does what fails while the reload is on its way. */
function judge(): void {
  unjudged = [];
  if (!reloadComes() && chunkFailed() === "failed") {
    showLook();
  }
}

/**
 * Judges what no load has claimed, and says whether it did: not while a file
 * loads quietly, nor while the page holds what a reload would lose. What
 * failed offline goes, and what failed online waits until the browser is
 * online, since a reload before would take the page away.
 */
function settle(): boolean {
  if (quiet > 0 || held > 0) {
    return false;
  }
  if (!unjudged.includes(true)) {
    unjudged = [];
    return false;
  }
  if (!navigator.onLine) {
    void onlineAgain().then(settle);
    return false;
  }
  judge();
  return true;
}

/** The files that failed and wait: until no part of the page holds what a reload would lose, or until the reload that the page asked for has not come (askForReload). */
const waiting: (() => void)[] = [];

/** A file failed, and `again` loads it once more when its wait ends (waiting). Whether it waits since the page holds what a reload would lose: no good load clears the mark meanwhile. */
function waitsForHold(again: () => void): boolean {
  waiting.push(again);
  if (held === 0) {
    return false;
  }
  pageLoad.failed = true;
  return true;
}

/** No part of the page may hold what a reload would lose any more, or the reload has not come: what waited goes on. */
function freed(): void {
  // When the page reloads, or shows the look, nothing needs its file again.
  if (held === 0 && !settle()) {
    for (const load of waiting.splice(0)) {
      load();
    }
  }
}

/**
 * While `holds`, the page holds what a reload would lose and nothing brings
 * back: an acceptance that runs, what it answered, or a key that shows once.
 * A file that fails meanwhile neither reloads the page nor shows the look,
 * until `holds` is false or the part of the page has gone. When another part
 * holds it from the same moment, the page holds on.
 */
export function useHoldsReload(holds: boolean): void {
  useLayoutEffect(() => {
    if (!holds) {
      return undefined;
    }
    held += 1;
    return () => {
      held -= 1;
      queueMicrotask(freed);
    };
  }, [holds]);
}

/** A file that loaded quietly has ended, well or not: its own failure is the last one heard, and goes, and what it kept waiting is judged. */
function endedQuietly(loaded: unknown): void {
  quiet -= 1;
  if (loaded === undefined) {
    unclaimed -= 1;
    unjudged.pop();
  } else {
    chunksLoaded();
  }
  settle();
}

/** Whether nobody waits for a file any more. */
function dropped(wanted: AbortSignal | undefined): boolean {
  return wanted?.aborted === true;
}

/** What waits on, for a page that goes or a file that nobody waits for. */
function never(): Promise<never> {
  return new Promise(() => undefined);
}

/**
 * A code-split file, loaded: a good load clears a mark that holds no more
 * (chunksLoaded). When the file fails, Vite tells the page with
 * vite:preloadError, which ChunkGuard hears and keeps from throwing, and the
 * import gives nothing, or the file's script when only a style sheet
 * failed. The page then reloads, or shows the server-failed look, at once,
 * and what waits for the file waits on, in both cases: a page never shows
 * without its style sheet. While the browser is offline it does
 * neither: the file is loaded again once the browser is online. So it is
 * once the page holds nothing that a reload would lose (useHoldsReload).
 * `wanted` aborts when nobody waits for the file any more: a request that
 * runs then goes on quietly, and the file is not loaded again.
 */
export async function loadChunk<T>(load: () => Promise<T>, wanted?: AbortSignal): Promise<T> {
  if (dropped(wanted)) {
    return never();
  }
  const before = unclaimed;
  let loads = true;
  wanted?.addEventListener("abort", () => {
    if (loads) {
      quiet += 1;
    }
  });
  const loaded: T | undefined = await load();
  loads = false;
  if (dropped(wanted)) {
    endedQuietly(loaded);
    return loaded ?? never();
  }
  if (loaded === undefined) {
    unclaimed -= 1;
  } else if (unclaimed <= before) {
    chunksLoaded();
    return loaded;
  }
  // The file's own failure is the last one heard, unless it was judged as it came, or let go since the browser was offline (settle).
  const own = unjudged.pop();
  if (!(own ?? (reloadComes() || lookStands))) {
    await onlineAgain();
    return loadChunk(load, wanted);
  }
  return new Promise((resolve) => {
    const again = () => {
      resolve(loadChunk(load, wanted));
    };
    if (!waitsForHold(again) && own === true) {
      judge();
    }
  });
}

/**
 * A code-split file that the page can do without, loaded; undefined when it
 * fails, and the page then neither reloads nor shows the look, and marks
 * nothing.
 */
export async function loadQuietly<T>(load: () => Promise<T>): Promise<T | undefined> {
  quiet += 1;
  const loaded: T | undefined = await load();
  endedQuietly(loaded);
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
    lookStands = false;
    showLook = () => {
      lookStands = true;
      setFailed(true);
    };
    const heard = (event: Event) => {
      event.preventDefault();
      unclaimed += 1;
      unjudged.push(navigator.onLine);
      settle();
    };
    // The browser went back or forward while the reload was on its way, which stops the reload.
    const moved = () => {
      if (reloadComes()) {
        askForReload();
      }
    };
    const shown = (event: PageTransitionEvent) => {
      if (event.persisted) {
        pageLoad.startedAt = Date.now();
        pageLoad.failed = false;
        moved();
      }
    };
    const gone = new AbortController();
    const whileShown = { signal: gone.signal };
    window.addEventListener("vite:preloadError", heard, whileShown);
    window.addEventListener("pageshow", shown, whileShown);
    window.addEventListener("popstate", moved, whileShown);
    return () => {
      gone.abort();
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
