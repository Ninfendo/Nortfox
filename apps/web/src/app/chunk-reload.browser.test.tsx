// SPDX-License-Identifier: AGPL-3.0-only

// After an upgrade, a tab that was open asks for code-split files that are
// gone, and gets 404 (D24). The page then reloads once, to get the new
// build, and marks that in sessionStorage with the time; a failure in the
// page load that the reload started, one that started less than a minute
// after the reload, shows the server-failed look, also more than a minute
// after its start (#171), until ten minutes after the reload, when a failure
// comes from a later upgrade and reloads once again; a good load of a
// code-split file clears the mark once the page has run a minute since the
// reload (plan 2.1, D46), so a frame's file that loads well before a page's
// file that keeps failing clears nothing, and the session, which comes
// before any such file, clears nothing either. A mark from a minute or more
// before a page load started does not count for it, so a later upgrade in
// the same tab reloads once again. Where the browser blocks sessionStorage,
// the page cannot mark a reload, so it shows the look at once. While the
// browser is offline, the page neither reloads nor shows the look: it loads
// the file again once the browser is online (issue #13, I30). A file that
// the page can do without neither reloads the page nor shows the look when
// it fails. The page never reloads in the test: `reloading.reload` is
// replaced, and each test stands for a page load of its own, so `pageLoad`
// starts again (newPageLoad); the first test reads the start that the
// module gave.

import { sv, translator } from "@nortfox/i18n";
import { Suspense, type ComponentType, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { MY_APPEARANCE, SESSION_IN_COMPANY, deferred, fakeClient, meIn } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";
import { pressWithAStill } from "../../test/still-press.ts";
import { CHUNK_FLAG, ChunkGuard, LATER_UPGRADE_AFTER, MARK_HOLDS_FOR, chunkFailed, chunksLoaded, forgetReload, lazyPage, loadChunk, loadQuietly, marking, pageLoad, reloading, reloadsForLook, useHoldsReload } from "./chunk-reload.tsx";
import { PageLoading } from "./loading.tsx";

// The start of this page load as the module gave it, and as the page's
// clocks give it now, before any test sets it (newPageLoad).
const moduleStart = pageLoad.startedAt;
const clocksStart = Date.now() - performance.now();

const { t } = translator("sv", sv);

/** Stands for a new page load, as a reload starts one: it starts now, no chunk has failed in it, and it waits for no reload. */
function newPageLoad(): void {
  forgetReload();
  pageLoad.failed = false;
  pageLoad.startedAt = Date.now();
}

/** Marks a reload that came `ago` milliseconds before this page load started. */
function markedAgo(ago: number): void {
  sessionStorage.setItem(CHUNK_FLAG, String(pageLoad.startedAt - ago));
}

/** Three hours, longer than any mark holds. */
const HOURS = 3 * 60 * 60 * 1000;

/** Five minutes: longer than a mark holds at a page load's start, and shorter than a later upgrade comes after the reload. */
const MINUTES = 5 * 60 * 1000;

/** The error of a browser that blocks sessionStorage. */
function blocked(): never {
  throw new DOMException("The operation is insecure.", "SecurityError");
}

/**
 * Blocks sessionStorage, as a browser does where the site may keep no data:
 * its getter throws. Lint refuses the window as a value in a test, so
 * `marking.storage`, through which the module reaches the storage, stands
 * for the getter. The page's own storage throws too, and the test counts
 * each call of it: a call that goes around `marking`, such as a default
 * argument or the retry's clear that reads sessionStorage itself, is one
 * that a real block refuses at the getter, with a SecurityError that nothing
 * catches. It gives the count.
 */
function blockStorage(): () => number {
  vi.spyOn(marking, "storage").mockImplementation(blocked);
  const calls = [
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked),
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked),
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(blocked),
  ];
  return () => calls.reduce((count, method) => count + method.mock.calls.length, 0);
}

/** A failed load of a code-split file, as Vite tells it. */
function failChunk(): Event {
  const event = new Event("vite:preloadError", { cancelable: true });
  window.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  sessionStorage.clear();
  newPageLoad();
});

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
  forgetReload();
});

describe("the page load", () => {
  it("starts when the browser started it, by the page's own clock, and not when the module ran", () => {
    // A few milliseconds for Date.now(), which counts whole milliseconds.
    expect(Math.abs(moduleStart - clocksStart)).toBeLessThan(5);
  });
});

describe("ChunkGuard", () => {
  it("reloads the page once when a chunk fails to load, and marks it", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    await render(
      <ChunkGuard>
        <p>{t("start.title")}</p>
      </ChunkGuard>,
    );
    const before = Date.now();
    const event = failChunk();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
    expect(Number(sessionStorage.getItem(CHUNK_FLAG))).toBeGreaterThanOrEqual(before);
    expect(Number(sessionStorage.getItem(CHUNK_FLAG))).toBeLessThanOrEqual(Date.now());
    await expect.element(page.getByText(t("start.title"))).toBeVisible();
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("shows the server-failed look at a second failure, and reloads only when asked", async () => {
    markedAgo(0);
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    await render(
      <ChunkGuard>
        <p>{t("start.title")}</p>
      </ChunkGuard>,
    );
    failChunk();
    expect(reload).not.toHaveBeenCalled();
    await expect.element(page.getByRole("alert").getByText(t("app.page-failed"))).toBeVisible();
    expect(page.getByText(t("start.title")).elements()).toEqual([]);
    await page.getByRole("button", { name: t("outside.retry") }).click();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBeNull();
  });

  it("reloads once again when a chunk fails hours after a reload that no good load has cleared, at a later upgrade in the same tab, and marks the new reload", async () => {
    markedAgo(HOURS);
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    await render(
      <ChunkGuard>
        <p>{t("start.title")}</p>
      </ChunkGuard>,
    );
    const before = Date.now();
    failChunk();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(Number(sessionStorage.getItem(CHUNK_FLAG))).toBeGreaterThanOrEqual(before);
    await expect.element(page.getByText(t("start.title"))).toBeVisible();
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("shows the look when a chunk fails in a page load that started less than a minute after the reload", async () => {
    markedAgo(MARK_HOLDS_FOR - 1_000);
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    await render(
      <ChunkGuard>
        <p>{t("start.title")}</p>
      </ChunkGuard>,
    );
    failChunk();
    await expect.element(page.getByRole("alert").getByText(t("app.page-failed"))).toBeVisible();
    expect(reload).not.toHaveBeenCalled();
  });

  it("shows the look when a chunk fails minutes into the page load that the reload started, and the page is shown again with no new page load (#171)", async () => {
    markedAgo(0);
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    await render(
      <ChunkGuard>
        <p>{t("start.title")}</p>
      </ChunkGuard>,
    );
    const startedAt = pageLoad.startedAt;
    const now = vi.spyOn(Date, "now").mockReturnValue(startedAt + MINUTES);
    // The browser shows the page, as at its first show: not from its back-forward cache.
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }));
    expect(pageLoad.startedAt).toBe(startedAt);
    failChunk();
    now.mockRestore();
    await expect.element(page.getByRole("alert").getByText(t("app.page-failed"))).toBeVisible();
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads once again when a chunk fails hours into the page load that the reload started, at a later upgrade, and shows the look at the next failure", async () => {
    markedAgo(0);
    const now = vi.spyOn(Date, "now");
    // The reload starts a new page load at once.
    const reload = vi.spyOn(reloading, "reload").mockImplementation(newPageLoad);
    await render(
      <ChunkGuard>
        <p>{t("start.title")}</p>
      </ChunkGuard>,
    );
    const upgradedAt = pageLoad.startedAt + HOURS;
    now.mockReturnValue(upgradedAt);
    failChunk();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe(String(upgradedAt));
    expect(page.getByRole("alert").elements()).toEqual([]);
    // The page load that this reload started fails again, minutes into it.
    now.mockReturnValue(upgradedAt + MINUTES);
    failChunk();
    now.mockRestore();
    await expect.element(page.getByRole("alert").getByText(t("app.page-failed"))).toBeVisible();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("starts a new page load when the browser shows the page again from its back-forward cache, so a failure minutes after the reload reloads once again", async () => {
    markedAgo(0);
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    await render(
      <ChunkGuard>
        <p>{t("start.title")}</p>
      </ChunkGuard>,
    );
    const restoredAt = pageLoad.startedAt + MINUTES;
    const now = vi.spyOn(Date, "now").mockReturnValue(restoredAt);
    pageLoad.failed = true;
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    expect(pageLoad).toEqual({ startedAt: restoredAt, failed: false });
    failChunk();
    now.mockRestore();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe(String(restoredAt));
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("stops listening when it is taken off the page", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const shown = await render(
      <ChunkGuard>
        <p>{t("start.title")}</p>
      </ChunkGuard>,
    );
    await shown.unmount();
    failChunk();
    expect(reload).not.toHaveBeenCalled();
    const { startedAt } = pageLoad;
    pageLoad.failed = true;
    vi.spyOn(Date, "now").mockReturnValue(startedAt + HOURS);
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    expect(pageLoad).toEqual({ startedAt, failed: true });
  });
});

describe("a file that the page can do without", () => {
  /** What the import of a file gives, held: it comes, or it fails, as Vite tells it. */
  function heldFile() {
    const file = deferred<string>();
    return {
      load: () => file.promise,
      comes: () => {
        file.resolve("made-up file");
      },
      fails: () => {
        failChunk();
        const nothing: unknown = undefined;
        file.resolve(nothing as string);
      },
    };
  }

  /** The page's guard, with a page in it. */
  async function guarded() {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    await render(
      <ChunkGuard>
        <p>{t("start.title")}</p>
      </ChunkGuard>,
    );
    return reload;
  }

  it("gives what it holds, and clears the mark a minute after the reload", async () => {
    markedAgo(MARK_HOLDS_FOR);
    await expect(loadQuietly(() => Promise.resolve("made-up file"))).resolves.toBe("made-up file");
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBeNull();
  });

  it("gives nothing when it fails, and the page stays with no reload, no look and no mark; a file that fails after it reloads the page", async () => {
    const reload = await guarded();
    const file = heldFile();
    const loaded = loadQuietly(file.load);
    file.fails();
    await expect(loaded).resolves.toBeUndefined();
    await expect.element(page.getByText(t("start.title"))).toBeVisible();
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBeNull();
    expect(pageLoad.failed).toBe(false);
    failChunk();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["comes", "comes"],
    ["comes", "fails"],
    ["fails", "fails"],
  ] as const)("reloads the page for a style sheet that fails while two such files load, once both have ended: the first %s, and the second %s", async (first, second) => {
    const reload = await guarded();
    const files = [heldFile(), heldFile()] as const;
    const loaded = files.map((file) => loadQuietly(file.load));
    failChunk();
    files[0][first]();
    await loaded[0];
    expect(reload).not.toHaveBeenCalled();
    files[1][second]();
    await loaded[1];
    expect(reload).toHaveBeenCalledTimes(1);
    // Nothing is left over: the next such file that fails is alone, and the page stays.
    const next = heldFile();
    const last = loadQuietly(next.load);
    next.fails();
    await last;
    await new Promise((resolve) => setTimeout(resolve, 50));
    await expect.element(page.getByText(t("start.title"))).toBeVisible();
    expect(page.getByRole("alert").elements()).toEqual([]);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reloads the page for a style sheet that fails at the same moment as two such files", async () => {
    const reload = await guarded();
    const files = [heldFile(), heldFile()];
    const loaded = files.map((file) => loadQuietly(file.load));
    failChunk();
    for (const file of files) {
      file.fails();
    }
    await Promise.all(loaded);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  /** What Vite's import gives when its file fails: it tells the page, and then gives nothing. */
  const failing = (): Promise<string> => {
    failChunk();
    const nothing: unknown = undefined;
    return Promise.resolve(nothing as string);
  };

  /** Long enough for what a failure or a loaded file brings to have come. */
  const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

  it("reloads the page at once for another file that fails while such a file loads, also when that one never ends (#237)", async () => {
    const reload = await guarded();
    const file = heldFile();
    const quiet = loadQuietly(file.load);
    void loadChunk(failing);
    await settled();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(pageLoad.failed).toBe(true);
    // The file that hung ends at last, for the tests after this one: the failure is judged already.
    file.comes();
    await quiet;
    await settled();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("judges another file by the connection of its own failure, not by the one of the moment when such a file ends: it failed online, so the page reloads once, though the browser is offline by then (#237)", async () => {
    const reload = await guarded();
    const file = heldFile();
    const quiet = loadQuietly(file.load);
    void loadChunk(failing);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    file.comes();
    await quiet;
    await settled();
    expect(reload).toHaveBeenCalledTimes(1);
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await settled();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does not reload for another file that failed while the browser was offline and has loaded since, though such a file ends online (#237)", async () => {
    const reload = await guarded();
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const file = heldFile();
    const quiet = loadQuietly(file.load);
    const other = vi.fn(failing);
    const loaded = loadChunk(other);
    await settled();
    expect(other).toHaveBeenCalledTimes(1);
    other.mockImplementation(() => Promise.resolve("another made-up file"));
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect(loaded).resolves.toBe("another made-up file");
    file.comes();
    await quiet;
    await settled();
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBeNull();
    await expect.element(page.getByText(t("start.title"))).toBeVisible();
  });

  it("judges a style sheet, which no loader tells of, by the connection of its own failure too: one from offline reloads nothing, and one from online reloads the page once the browser is online (#237)", async () => {
    const reload = await guarded();
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const first = heldFile();
    const quiet = loadQuietly(first.load);
    failChunk();
    online.mockReturnValue(true);
    first.comes();
    await quiet;
    await settled();
    expect(reload).not.toHaveBeenCalled();
    const second = heldFile();
    const again = loadQuietly(second.load);
    failChunk();
    online.mockReturnValue(false);
    second.comes();
    await again;
    await settled();
    // A reload would take the page away for the browser's own error page.
    expect(reload).not.toHaveBeenCalled();
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await settled();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["quietly", "another file", loadQuietly],
    ["quietly", "a style sheet", loadQuietly],
    ["as any file does", "a style sheet", loadChunk],
  ] as const)("clears no mark when a file loads well, %s, after %s has failed, so the page shows the look and does not reload once more (#237)", async (_how, which, loads) => {
    // The page load that a reload started, two minutes ago: a good load clears the mark, unless a file has failed.
    markedAgo(0);
    vi.spyOn(Date, "now").mockReturnValue(pageLoad.startedAt + 2 * MARK_HOLDS_FOR);
    const reload = await guarded();
    const file = heldFile();
    const quiet = loadQuietly(file.load);
    if (which === "another file") {
      void loadChunk(failing);
    } else {
      failChunk();
    }
    await expect(loads(() => Promise.resolve("a file that loads well"))).resolves.toBe("a file that loads well");
    expect(sessionStorage.getItem(CHUNK_FLAG)).not.toBeNull();
    file.comes();
    await quiet;
    await expect.element(page.getByRole("alert").getByText(t("app.page-failed"))).toBeVisible();
    expect(sessionStorage.getItem(CHUNK_FLAG)).not.toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  /** A part of the page that holds what a reload would lose. */
  function Holds({ holds = true, text }: { readonly holds?: boolean; readonly text: string }) {
    useHoldsReload(holds);
    return <p>{text}</p>;
  }

  it("does not reload for a style's or a font's file that is gone while a part of the page holds what a reload would lose: it is loaded once more when that part is gone, and the page reloads for it then (#236)", async () => {
    markedAgo(HOURS);
    const mark = sessionStorage.getItem(CHUNK_FLAG);
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const shown = await render(<Holds text="a made-up key" />);
    const again = vi.fn();
    expect(reloadsForLook(again)).toBe(true);
    // A file that loads well meanwhile clears no mark: one has failed.
    await loadChunk(() => Promise.resolve("another file"));
    await settled();
    expect(again).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe(mark);
    expect(document.body.inert).toBe(false);
    await shown.unmount();
    await settled();
    expect(again).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    expect(reloadsForLook(again)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(again).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["it fails again", "fails"],
    ["it comes", "comes"],
  ] as const)("waits with a file that fails while a part of the page holds what a reload would lose, and loads it once more when that part is gone: %s (#236)", async (_case, then) => {
    markedAgo(HOURS);
    const mark = sessionStorage.getItem(CHUNK_FLAG);
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const guard = (part: ReactNode) => <ChunkGuard>{part}</ChunkGuard>;
    const shown = await render(guard(<Holds text="a made-up key" />));
    const file = vi.fn(failing);
    const loaded = vi.fn();
    void loadChunk(file).then(loaded);
    await settled();
    expect(reload).not.toHaveBeenCalled();
    expect(page.getByRole("alert").elements()).toEqual([]);
    await expect.element(page.getByText("a made-up key")).toBeVisible();
    expect(file).toHaveBeenCalledTimes(1);
    // A file that loads well meanwhile clears no mark: one has failed.
    await loadChunk(() => Promise.resolve("another file"));
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe(mark);
    // Another part takes over in the same moment, as the key does from the acceptance: the page holds on.
    await shown.rerender(guard(<Holds key="next" text="another made-up key" />));
    await settled();
    expect(file).toHaveBeenCalledTimes(1);
    if (then === "comes") {
      file.mockImplementation(() => Promise.resolve("a file that loads well"));
    }
    await shown.rerender(guard(<Holds key="next" holds={false} text="nothing to lose" />));
    await settled();
    expect(file).toHaveBeenCalledTimes(2);
    expect(reload).toHaveBeenCalledTimes(then === "fails" ? 1 : 0);
    expect(loaded.mock.calls).toEqual(then === "fails" ? [] : [["a file that loads well"]]);
    await expect.element(page.getByText("nothing to lose")).toBeVisible();
  });

  it("reloads once for a style sheet that failed while the page held what a reload would lose, once that part has gone, and clears no mark meanwhile (#236)", async () => {
    markedAgo(HOURS);
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const shown = await render(
      <ChunkGuard>
        <Holds text="a made-up key" />
      </ChunkGuard>,
    );
    const mark = sessionStorage.getItem(CHUNK_FLAG);
    failChunk();
    await expect(loadChunk(() => Promise.resolve("a file that loads well"))).resolves.toBe("a file that loads well");
    await settled();
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe(mark);
    await shown.rerender(
      <ChunkGuard>
        <p>{t("start.title")}</p>
      </ChunkGuard>,
    );
    await settled();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(CHUNK_FLAG)).not.toBe(mark);
  });

  it("loads no file again that waited with a style sheet's failure once that part has gone: the page reloads for the style sheet (#236)", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const shown = await render(
      <ChunkGuard>
        <Holds text="a made-up key" />
      </ChunkGuard>,
    );
    const file = vi.fn(failing);
    void loadChunk(file);
    await settled();
    failChunk();
    await shown.rerender(
      <ChunkGuard>
        <p>{t("start.title")}</p>
      </ChunkGuard>,
    );
    await settled();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(file).toHaveBeenCalledTimes(1);
  });

  it("loads a file that failed offline again once the browser is online, also while the page holds what a reload would lose (#236)", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await render(
      <ChunkGuard>
        <Holds text="a made-up key" />
      </ChunkGuard>,
    );
    const file = vi.fn(failing);
    const loaded = loadChunk(file);
    await settled();
    file.mockImplementation(() => Promise.resolve("a file that loads well"));
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect(loaded).resolves.toBe("a file that loads well");
    expect(pageLoad.failed).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("a file that nobody waits for any more", () => {
  /** What Vite's import gives when its file fails: it tells the page, and then gives nothing. */
  const failing = (): Promise<string> => {
    failChunk();
    const nothing: unknown = undefined;
    return Promise.resolve(nothing as string);
  };

  /** Long enough for what a failure brings to have come. */
  const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

  /** A part of the page that holds what a reload would lose. */
  function Holds() {
    useHoldsReload(true);
    return <p>{t("invitation.key")}</p>;
  }

  /** The page's guard, with `part` in it. */
  const guarded = (part: ReactNode) => <ChunkGuard>{part}</ChunkGuard>;

  it.each([
    ["while its request runs", "fails", 1],
    ["while its request runs", "comes", 1],
    ["while the page holds what a reload would lose, and it has failed once", "held", 1],
    ["while the browser is offline, and it has failed once", "offline", 1],
  ] as const)("neither reloads the page nor shows the look, nor is loaded again, when it is dropped %s, and it %s (#236)", async (_when, how, asked) => {
    markedAgo(HOURS);
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(how !== "offline");
    const shown = await render(guarded(how === "held" ? <Holds /> : <p>{t("start.title")}</p>));
    const request = deferred<undefined>();
    const file = vi.fn(async () => {
      await request.promise;
      return how === "comes" ? "a file that loads well" : failing();
    });
    const wanted = new AbortController();
    const loaded = vi.fn();
    void loadChunk(file, wanted.signal).then(loaded);
    if (how === "held" || how === "offline") {
      request.resolve(undefined);
      await settled();
    }
    wanted.abort();
    request.resolve(undefined);
    await shown.rerender(guarded(<p>{t("start.title")}</p>));
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await settled();
    expect(file).toHaveBeenCalledTimes(asked);
    expect(reload).not.toHaveBeenCalled();
    expect(loaded.mock.calls).toEqual(how === "comes" ? [["a file that loads well"]] : []);
    await expect.element(page.getByText(t("start.title"))).toBeVisible();
    expect(page.getByRole("alert").elements()).toEqual([]);
    // The next file, which the page needs, is judged as ever, and so is a style sheet.
    failChunk();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a file that the page waits for, at once", "file"],
    ["a style sheet, once it has ended", "style sheet"],
  ] as const)("still judges what else fails while it runs on: %s", async (_which, which) => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    await render(guarded(<p>{t("start.title")}</p>));
    const request = deferred<undefined>();
    const wanted = new AbortController();
    void loadChunk(async () => {
      await request.promise;
      return failing();
    }, wanted.signal);
    wanted.abort();
    if (which === "file") {
      void loadChunk(failing);
    } else {
      failChunk();
    }
    await settled();
    expect(reload).toHaveBeenCalledTimes(which === "file" ? 1 : 0);
    request.resolve(undefined);
    await settled();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("the way to the reload", () => {
  it("takes no more input once the page has asked for the reload", async () => {
    vi.spyOn(reloading, "reload").mockImplementation(() => {
      // Closed before the reload is asked for.
      expect(document.body.inert).toBe(true);
    });
    const pressed = vi.fn();
    await render(
      <ChunkGuard>
        <button type="button" onClick={pressed}>
          {t("outside.retry")}
        </button>
      </ChunkGuard>,
    );
    const button = page.getByRole("button", { name: t("outside.retry") }).element() as HTMLElement;
    button.focus();
    expect(document.body.inert).toBe(false);
    await pressWithAStill("mouse", button);
    await userEvent.keyboard("{Enter}");
    expect(pressed).toHaveBeenCalledTimes(2);
    failChunk();
    expect(reloading.reload).toHaveBeenCalledTimes(1);
    await pressWithAStill("mouse", button);
    await userEvent.keyboard("{Enter}");
    expect(pressed).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["goes back or forward in the page", () => new PopStateEvent("popstate")],
    ["leaves the page and then shows it again from its back-forward cache", () => new PageTransitionEvent("pageshow", { persisted: true })],
  ] as const)("asks for the reload again when the browser %s meanwhile, which stops the reload on its way, and at no other time", async (_how, event) => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    await render(
      <ChunkGuard>
        <p>{t("start.title")}</p>
      </ChunkGuard>,
    );
    const goesBack = () => window.dispatchEvent(event());
    goesBack();
    expect(reload).not.toHaveBeenCalled();
    failChunk();
    const mark = sessionStorage.getItem(CHUNK_FLAG);
    expect(reload).toHaveBeenCalledTimes(1);
    goesBack();
    expect(reload).toHaveBeenCalledTimes(2);
    goesBack();
    expect(reload).toHaveBeenCalledTimes(3);
    // It is the same reload, so its mark stays: the page still takes no input.
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe(mark);
    expect(document.body.inert).toBe(true);
  });

  it("asks for a style's or a font's file again only when the reload has not come after 30 seconds, when that file fails while the reload for another is on its way", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    await render(
      <ChunkGuard>
        <p>{t("start.title")}</p>
      </ChunkGuard>,
    );
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    failChunk();
    const again = vi.fn();
    // The page does not say yet that the look could not be shown.
    expect(reloadsForLook(again)).toBe(true);
    vi.advanceTimersByTime(29_999);
    expect(again).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(again).toHaveBeenCalledTimes(1);
    // It fails again, and the page has had its reload.
    expect(reloadsForLook(again)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("takes input again 30 seconds after the page asked for the reload last, when the page still stands there, as when the person has stopped the reload", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    await render(
      <ChunkGuard>
        <p>{t("start.title")}</p>
      </ChunkGuard>,
    );
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    failChunk();
    vi.advanceTimersByTime(20_000);
    window.dispatchEvent(new PopStateEvent("popstate"));
    vi.advanceTimersByTime(29_999);
    expect(document.body.inert).toBe(true);
    vi.advanceTimersByTime(1);
    expect(document.body.inert).toBe(false);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["shows it when it comes", "comes"],
    ["shows the failed look, with no second reload, when it is still gone", "fails"],
  ] as const)("asks for the page's file once more when the reload has not come after those 30 seconds, and %s", async (_what, then) => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const first = deferred<undefined>();
    const file = vi.fn(async (): Promise<{ readonly default: ComponentType }> => {
      if (file.mock.calls.length === 1) {
        await first.promise;
      } else if (then === "comes") {
        return { default: () => <p>{t("start.title")}</p> };
      }
      failChunk();
      const nothing: unknown = undefined;
      return nothing as { readonly default: ComponentType };
    });
    const Page = lazyPage(file);
    await render(
      <ChunkGuard>
        <Suspense>
          <Page />
        </Suspense>
      </ChunkGuard>,
    );
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    first.resolve(undefined);
    await expect.poll(() => reload.mock.calls.length).toBe(1);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(file).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect.element(then === "comes" ? page.getByText(t("start.title")) : page.getByRole("button", { name: t("outside.retry") })).toBeVisible();
    expect(document.body.inert).toBe(false);
    expect(file).toHaveBeenCalledTimes(2);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(page.getByRole("alert").elements()).toHaveLength(then === "comes" ? 0 : 1);
  });

  it("leaves the failed look its button", async () => {
    markedAgo(0);
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    await render(
      <ChunkGuard>
        <p>{t("start.title")}</p>
      </ChunkGuard>,
    );
    failChunk();
    await expect.element(page.getByRole("alert").getByText(t("app.page-failed"))).toBeVisible();
    expect(document.body.inert).toBe(false);
    await page.getByRole("button", { name: t("outside.retry") }).click();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("a page in a code-split file", () => {
  /** A page that shows the start's title. */
  const Start = () => <p>{t("start.title")}</p>;

  /**
   * What Vite's import gives when its file fails: once the request has
   * failed, it tells the page, ChunkGuard keeps it from throwing, and the
   * import gives nothing.
   */
  const failedImport = async (): Promise<{ readonly default: ComponentType }> => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    failChunk();
    const nothing: unknown = undefined;
    return nothing as { readonly default: ComponentType };
  };

  it("clears the mark once its file has loaded, a minute after the reload", async () => {
    markedAgo(MARK_HOLDS_FOR);
    const file = deferred<{ readonly default: ComponentType }>();
    const Page = lazyPage(() => file.promise);
    await render(
      <ChunkGuard>
        <Suspense>
          <Page />
        </Suspense>
      </ChunkGuard>,
    );
    expect(sessionStorage.getItem(CHUNK_FLAG)).not.toBeNull();
    file.resolve({ default: Start });
    await expect.element(page.getByText(t("start.title"))).toBeVisible();
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBeNull();
  });

  it("reloads once when its file fails, and the page waits for the reload", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const Page = lazyPage(failedImport);
    await render(
      <ChunkGuard>
        <Suspense>
          <Page />
        </Suspense>
      </ChunkGuard>,
    );
    await expect.poll(() => reload.mock.calls.length).toBe(1);
    expect(sessionStorage.getItem(CHUNK_FLAG)).not.toBeNull();
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  /** Shows the page whose file `file` loads. */
  const showPageOf = async (file: () => Promise<{ readonly default: ComponentType }>) => {
    const Page = lazyPage(file);
    await render(
      <ChunkGuard>
        <Suspense>
          <Page />
        </Suspense>
      </ChunkGuard>,
    );
  };

  it("neither reloads nor shows the look when its file fails while the browser is offline, marks nothing, and loads the file again once it is online (I30)", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const file = vi.fn(failedImport);
    await showPageOf(file);
    await expect.poll(() => file.mock.calls.length).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(file).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBeNull();
    expect(pageLoad.failed).toBe(false);
    expect(page.getByRole("alert").elements()).toEqual([]);
    file.mockResolvedValue({ default: Start });
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.element(page.getByText(t("start.title"))).toBeVisible();
    expect(file).toHaveBeenCalledTimes(2);
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads once when its file, which failed while the browser was offline, fails again once it is online", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const file = vi.fn(failedImport);
    await showPageOf(file);
    await expect.poll(() => file.mock.calls.length).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(reload).not.toHaveBeenCalled();
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.poll(() => reload.mock.calls.length).toBe(1);
    expect(sessionStorage.getItem(CHUNK_FLAG)).not.toBeNull();
    expect(file).toHaveBeenCalledTimes(2);
  });

  it("keeps the mark when its file fails after a reload, and shows the server-failed look", async () => {
    markedAgo(0);
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const Page = lazyPage(failedImport);
    await render(
      <ChunkGuard>
        <Suspense>
          <Page />
        </Suspense>
      </ChunkGuard>,
    );
    await expect.element(page.getByRole("alert").getByText(t("app.page-failed"))).toBeVisible();
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(CHUNK_FLAG)).not.toBeNull();
  });

  /**
   * What Vite's import gives when a style sheet of the file fails and its
   * script loads: it tells the page, and since ChunkGuard keeps the event
   * from throwing, it gives the module all the same. The page's style file
   * is such a sheet: the frame's, the picker's page's and Hantera NortFox
   * ID's (signed-in.css).
   */
  const styleFailedImport = async (): Promise<{ readonly default: ComponentType }> => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    failChunk();
    return { default: Start };
  };

  /** Long enough for what a failure or the connection brings to have come. */
  const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

  /** Long enough for a page to show whose file has come: React keeps what shows while a file loads for 300 ms. */
  const wouldShow = () => new Promise((resolve) => setTimeout(resolve, 600));

  it("keeps the mark when a style sheet of its file fails and its script loads, so the next failure shows the look, with no second reload", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const file = vi.fn(styleFailedImport);
    const Page = lazyPage(file);
    const first = await render(
      <ChunkGuard>
        <Suspense>
          <Page />
        </Suspense>
      </ChunkGuard>,
    );
    await expect.poll(() => reload.mock.calls.length).toBe(1);
    // The page waits for the reload, asks for nothing meanwhile, and never shows without its style sheet.
    await wouldShow();
    expect(page.getByText(t("start.title")).elements()).toEqual([]);
    expect(file).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(CHUNK_FLAG)).not.toBeNull();
    await first.unmount();
    // The reload starts a new page load, in which the style sheet fails again.
    newPageLoad();
    const Again = lazyPage(styleFailedImport);
    await render(
      <ChunkGuard>
        <Suspense>
          <Again />
        </Suspense>
      </ChunkGuard>,
    );
    await expect.element(page.getByRole("alert").getByText(t("app.page-failed"))).toBeVisible();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(CHUNK_FLAG)).not.toBeNull();
  });

  /** What Vite's import gives when the page's style file and its script are both gone, as after an upgrade: it tells of the first, asks for the script all the same, tells of that too, and gives nothing. */
  const bothFailedImport = async (): Promise<{ readonly default: ComponentType }> => {
    await styleFailedImport();
    return failedImport();
  };

  it("reloads once when its style sheet and then its script fail, as after an upgrade: what shows while a page loads stays until the reload, and the look comes only when both fail again after it", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const shown = (Page: ComponentType) => (
      <ChunkGuard>
        <Suspense fallback={<PageLoading />}>
          <Page />
        </Suspense>
      </ChunkGuard>
    );
    const first = await render(shown(lazyPage(bothFailedImport)));
    await expect.poll(() => reload.mock.calls.length).toBe(1);
    const mark = sessionStorage.getItem(CHUNK_FLAG);
    await wouldShow();
    expect(page.getByRole("alert").elements()).toEqual([]);
    expect(document.querySelector("[data-slot=page-loading]")).toBeVisible();
    expect(document.body.inert).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe(mark);
    await first.unmount();
    newPageLoad();
    await render(shown(lazyPage(bothFailedImport)));
    await expect.element(page.getByRole("alert").getByText(t("app.page-failed"))).toBeVisible();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  /** The import of a page whose script comes when `comes` is called; the test fails its style sheet before that. From the second time on it comes whole, or its style sheet fails again. */
  const slowScript = (then: "comes" | "fails" = "comes") => {
    const script = deferred<{ readonly default: ComponentType }>();
    const file = vi.fn(async (): Promise<{ readonly default: ComponentType }> => {
      if (file.mock.calls.length > 1) {
        return then === "comes" ? { default: Start } : styleFailedImport();
      }
      return script.promise;
    });
    return {
      file,
      comes: () => {
        script.resolve({ default: Start });
      },
    };
  };

  it.each([
    ["nothing else happens", "nothing"],
    ["a file that the page can do without loads", "quiet"],
    ["another part of the page holds what a reload would lose", "held"],
  ] as const)("loads its file again at once when its style sheet failed offline and the browser is online again before its script comes, while %s: the page shows, with no reload and no mark", async (_while, also) => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const Holding = () => {
      useHoldsReload(also === "held");
      return null;
    };
    const quietFile = deferred<string>();
    // Also when the test fails: no other test begins while it loads.
    onTestFinished(() => {
      quietFile.resolve("made-up file");
    });
    const quiet = also === "quiet" ? loadQuietly(() => quietFile.promise) : undefined;
    const { file, comes } = slowScript();
    const Page = lazyPage(file);
    await render(
      <ChunkGuard>
        <Holding />
        <Suspense>
          <Page />
        </Suspense>
      </ChunkGuard>,
    );
    await expect.poll(() => file.mock.calls.length).toBe(1);
    failChunk();
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await settled();
    expect(file).toHaveBeenCalledTimes(1);
    comes();
    await expect.element(page.getByText(t("start.title"))).toBeVisible();
    expect(file).toHaveBeenCalledTimes(2);
    quietFile.resolve("made-up file");
    await quiet;
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBeNull();
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it.each([
    ["shows it when it comes whole", "comes"],
    ["shows the look, with no second reload, when its style sheet is still gone", "fails"],
  ] as const)("loads its file again when its script comes only after the page has given up its reload for the style sheet, and %s", async (_what, then) => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const { file, comes } = slowScript(then);
    await showPageOf(file);
    await expect.poll(() => file.mock.calls.length).toBe(1);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    failChunk();
    expect(reload).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(document.body.inert).toBe(false);
    vi.useRealTimers();
    expect(file).toHaveBeenCalledTimes(1);
    comes();
    await expect.element(then === "comes" ? page.getByText(t("start.title")) : page.getByRole("button", { name: t("outside.retry") })).toBeVisible();
    await wouldShow();
    expect(file).toHaveBeenCalledTimes(2);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("is not loaded again when its script comes while the look stands: the look's button reloads the page", async () => {
    markedAgo(0);
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const { file, comes } = slowScript("fails");
    await showPageOf(file);
    await expect.poll(() => file.mock.calls.length).toBe(1);
    failChunk();
    await expect.element(page.getByRole("alert").getByText(t("app.page-failed"))).toBeVisible();
    comes();
    await wouldShow();
    expect(file).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });

  it("does not show a page whose style sheet failed while the browser was offline, though its script came from the cache: it loads the file again once the browser is online, and then shows it, with no reload and no mark", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const file = vi.fn(styleFailedImport);
    await showPageOf(file);
    await expect.poll(() => file.mock.calls.length).toBe(1);
    await wouldShow();
    expect(page.getByText(t("start.title")).elements()).toEqual([]);
    expect(page.getByRole("alert").elements()).toEqual([]);
    expect(file).toHaveBeenCalledTimes(1);
    // Vite asks for a style sheet that failed once more at the next import.
    file.mockResolvedValue({ default: Start });
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await expect.element(page.getByText(t("start.title"))).toBeVisible();
    expect(file).toHaveBeenCalledTimes(2);
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBeNull();
    expect(pageLoad.failed).toBe(false);
  });

  it("does not show a page whose style sheet failed while another part of the page holds what a reload would lose: it loads the file again once that part is gone, and then shows it, with no reload", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const Holding = ({ holds }: { readonly holds: boolean }) => {
      useHoldsReload(holds);
      return null;
    };
    const file = vi.fn(styleFailedImport);
    const Page = lazyPage(file);
    const both = (holds: boolean) => (
      <ChunkGuard>
        <Holding holds={holds} />
        <Suspense>
          <Page />
        </Suspense>
      </ChunkGuard>
    );
    const shown = await render(both(true));
    await expect.poll(() => file.mock.calls.length).toBe(1);
    await wouldShow();
    expect(page.getByText(t("start.title")).elements()).toEqual([]);
    expect(reload).not.toHaveBeenCalled();
    file.mockResolvedValue({ default: Start });
    await shown.rerender(both(false));
    await expect.element(page.getByText(t("start.title"))).toBeVisible();
    expect(file).toHaveBeenCalledTimes(2);
    expect(reload).not.toHaveBeenCalled();
  });

  it("shows a page whose file came whole while the script of another file failed offline: only a style sheet's failure may be the page's own", async () => {
    vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const file = deferred<{ readonly default: ComponentType }>();
    await showPageOf(() => file.promise);
    void loadChunk(failedImport);
    await loadQuietly(failedImport);
    file.resolve({ default: Start });
    await expect.element(page.getByText(t("start.title"))).toBeVisible();
  });

  it("keeps the mark when another file loads well in the page load in which one failed, though a minute has gone", async () => {
    const now = vi.spyOn(Date, "now");
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    expect(chunkFailed()).toBe("reloaded");
    now.mockReturnValue(Date.now() + MARK_HOLDS_FOR);
    await expect(loadChunk(() => Promise.resolve({ words: 2 }))).resolves.toEqual({ words: 2 });
    expect(sessionStorage.getItem(CHUNK_FLAG)).not.toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  /** The frame of a page, in a file of its own. */
  const Framed = ({ children }: { readonly children: ReactNode }) => <section>{children}</section>;

  /** A page load with the layout of plan 2.1: the frame in a file that loads well, around a page in a file that keeps failing. */
  const frameAndPage = () => {
    const Frame = lazyPage(() => Promise.resolve({ default: Framed }));
    const Page = lazyPage(failedImport);
    return (
      <ChunkGuard>
        <Suspense>
          <Frame>
            <Suspense>
              <Page />
            </Suspense>
          </Frame>
        </Suspense>
      </ChunkGuard>
    );
  };

  it("shows the look when the page's file fails again after the reload, though the frame's file loads well first (D46)", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const first = await render(frameAndPage());
    await expect.poll(() => reload.mock.calls.length).toBe(1);
    expect(page.getByRole("alert").elements()).toEqual([]);
    await first.unmount();
    // The reload starts a new page load: the frame's file loads well, then the page's fails again.
    newPageLoad();
    await render(frameAndPage());
    await expect.element(page.getByRole("alert").getByText(t("app.page-failed"))).toBeVisible();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(CHUNK_FLAG)).not.toBeNull();
  });

  it("reloads once when the page's file fails hours after a reload that no good load has cleared, and shows the look when it fails again, though the frame's file loads well first", async () => {
    markedAgo(HOURS);
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const first = await render(frameAndPage());
    await expect.poll(() => reload.mock.calls.length).toBe(1);
    expect(page.getByRole("alert").elements()).toEqual([]);
    await first.unmount();
    newPageLoad();
    await render(frameAndPage());
    await expect.element(page.getByRole("alert").getByText(t("app.page-failed"))).toBeVisible();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("gives what any other code-split file holds, and clears the mark a minute after the reload", async () => {
    markedAgo(MARK_HOLDS_FOR);
    await expect(loadChunk(() => Promise.resolve({ words: 2 }))).resolves.toEqual({ words: 2 });
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBeNull();
  });

  it("keeps the mark of a reload while the session settles, so a chunk that fails after it shows the look, with no second reload", async () => {
    markedAgo(0);
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const getMe = vi.fn(() => Promise.resolve(meIn(SESSION_IN_COMPANY, [])));
    await renderApp(fakeClient({ getSession: () => Promise.resolve(SESSION_IN_COMPANY), getMe, getMyAppearance: () => Promise.resolve(MY_APPEARANCE) }), "/");
    await expect.element(page.getByRole("heading", { name: t("start.title") })).toBeVisible();
    await expect.poll(() => getMe.mock.calls.length).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(page.getByRole("alert").elements()).toEqual([]);
    expect(sessionStorage.getItem(CHUNK_FLAG)).not.toBeNull();
    failChunk();
    await expect.element(page.getByRole("alert").getByText(t("app.page-failed"))).toBeVisible();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("chunkFailed and chunksLoaded", () => {
  it("keep the mark through a good load of another file in the next page load, so the second failure shows the look (D46)", () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    for (let load = 0; load < 3; load += 1) {
      // Each page load: another file loads well, then the same one fails.
      newPageLoad();
      chunksLoaded();
      chunkFailed();
    }
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(CHUNK_FLAG)).not.toBeNull();
  });

  it("clear the mark at a good load a minute after the reload, not before and not in the page load in which a chunk failed", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    newPageLoad();
    expect(chunkFailed()).toBe("reloaded");
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe("1000000");
    now.mockReturnValue(1_000_000 + MARK_HOLDS_FOR);
    chunksLoaded();
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe("1000000");
    // The reload starts a new page load, a moment after the mark.
    now.mockReturnValue(1_000_001);
    newPageLoad();
    now.mockReturnValue(1_000_000 + MARK_HOLDS_FOR - 1);
    chunksLoaded();
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe("1000000");
    now.mockReturnValue(1_000_000 + MARK_HOLDS_FOR);
    chunksLoaded();
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBeNull();
    // A later upgrade reloads once again.
    expect(chunkFailed()).toBe("reloaded");
    newPageLoad();
    expect(chunkFailed()).toBe("failed");
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("clear at a good load a mark from long ago, one that holds no time, and one with a time after now, which a clock set back gives", () => {
    for (const mark of ["1", "not a time", String(Date.now() + MARK_HOLDS_FOR)]) {
      sessionStorage.setItem(CHUNK_FLAG, mark);
      chunksLoaded();
      expect(sessionStorage.getItem(CHUNK_FLAG), mark).toBeNull();
    }
  });

  it("count no mark from a minute or more before the page load started, nor one that holds no time or a time after now: the failure reloads once and marks anew, and the next one shows the look", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(10_000_000);
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const marks = [String(10_000_000 - MARK_HOLDS_FOR), String(10_000_000 - HOURS), "1", "", "not a time", String(10_000_000 + 1)];
    for (const mark of marks) {
      newPageLoad();
      sessionStorage.setItem(CHUNK_FLAG, mark);
      expect(chunkFailed(), mark).toBe("reloaded");
      expect(sessionStorage.getItem(CHUNK_FLAG), mark).toBe("10000000");
      // The reload starts a new page load, in which the same file fails again.
      newPageLoad();
      now.mockReturnValue(10_000_000 + MARK_HOLDS_FOR - 1);
      expect(chunkFailed(), mark).toBe("failed");
      now.mockReturnValue(10_000_000);
    }
    expect(reload).toHaveBeenCalledTimes(marks.length);
  });

  it("count a mark from less than a minute before the page load started: the failure shows the look", () => {
    vi.spyOn(Date, "now").mockReturnValue(10_000_000);
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    for (const ago of [0, 1, MARK_HOLDS_FOR - 1]) {
      newPageLoad();
      sessionStorage.setItem(CHUNK_FLAG, String(10_000_000 - ago));
      expect(chunkFailed(), String(ago)).toBe("failed");
      expect(sessionStorage.getItem(CHUNK_FLAG)).toBe(String(10_000_000 - ago));
    }
    expect(reload).not.toHaveBeenCalled();
  });

  it("show the look at a failure in the page load that the reload started, less than ten minutes after the reload, though more than a minute after the page load's start (#171)", () => {
    expect(MARK_HOLDS_FOR).toBeLessThan(MINUTES);
    expect(MINUTES).toBeLessThan(LATER_UPGRADE_AFTER);
    const now = vi.spyOn(Date, "now");
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    // How long after the reload the page load started, and how long after its start the file failed.
    for (const started of [0, 1, 5_000, MARK_HOLDS_FOR - 1]) {
      for (const failed of [0, MARK_HOLDS_FOR - started, MARK_HOLDS_FOR, 61_000, MINUTES, LATER_UPGRADE_AFTER - started - 1]) {
        sessionStorage.setItem(CHUNK_FLAG, "10000000");
        now.mockReturnValue(10_000_000 + started);
        newPageLoad();
        now.mockReturnValue(10_000_000 + started + failed);
        expect(chunkFailed(), `${String(started)} ${String(failed)}`).toBe("failed");
        expect(sessionStorage.getItem(CHUNK_FLAG)).toBe("10000000");
      }
    }
    expect(reload).not.toHaveBeenCalled();
  });

  it("reload once again at a failure ten minutes or more after the reload, also in the page load that the reload started: a later upgrade; and show the look at the next failure, in the page load that this reload started", () => {
    const now = vi.spyOn(Date, "now");
    // The reload starts a new page load at once.
    const reload = vi.spyOn(reloading, "reload").mockImplementation(newPageLoad);
    // How long after the reload the page load started, and how long after the reload the file failed.
    for (const started of [0, 1, 5_000, MARK_HOLDS_FOR - 1]) {
      for (const failed of [LATER_UPGRADE_AFTER, LATER_UPGRADE_AFTER + 1, HOURS]) {
        const where = `${String(started)} ${String(failed)}`;
        sessionStorage.setItem(CHUNK_FLAG, "10000000");
        now.mockReturnValue(10_000_000 + started);
        newPageLoad();
        reload.mockClear();
        now.mockReturnValue(10_000_000 + failed);
        expect(chunkFailed(), where).toBe("reloaded");
        expect(sessionStorage.getItem(CHUNK_FLAG), where).toBe(String(10_000_000 + failed));
        now.mockReturnValue(10_000_000 + failed + LATER_UPGRADE_AFTER - 1);
        expect(chunkFailed(), where).toBe("failed");
        expect(reload, where).toHaveBeenCalledTimes(1);
      }
    }
  });

  it("reload once when the same file fails five times, each 61 s after the one before, the first in a page load with no mark, and then show the look (#171)", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(10_000_000);
    // The reload starts a new page load at once.
    const reload = vi.spyOn(reloading, "reload").mockImplementation(newPageLoad);
    newPageLoad();
    const outcomes: string[] = [];
    for (let failure = 1; failure <= 5; failure += 1) {
      now.mockReturnValue(10_000_000 + failure * 61_000);
      outcomes.push(chunkFailed());
    }
    expect(outcomes).toEqual(["reloaded", "failed", "failed", "failed", "failed"]);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe(String(10_000_000 + 61_000));
  });

  it("reload once when, five times, another file loads well and the same file fails 61 s later, the first in a page load with no mark, and then show the look (#171)", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(10_000_000);
    const reload = vi.spyOn(reloading, "reload").mockImplementation(newPageLoad);
    newPageLoad();
    const outcomes: string[] = [];
    for (let load = 0; load < 5; load += 1) {
      const at = Date.now();
      chunksLoaded();
      now.mockReturnValue(at + 61_000);
      outcomes.push(chunkFailed());
    }
    expect(outcomes).toEqual(["reloaded", "failed", "failed", "failed", "failed"]);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe(String(10_000_000 + 61_000));
  });

  it("reload once again at a failure in a later page load, one that started a minute or more after the reload, though the page load that the reload started showed the look: a later upgrade", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(10_000_000);
    const reload = vi.spyOn(reloading, "reload").mockImplementation(newPageLoad);
    newPageLoad();
    expect(chunkFailed()).toBe("reloaded");
    now.mockReturnValue(10_000_000 + 61_000);
    expect(chunkFailed()).toBe("failed");
    for (const later of [MARK_HOLDS_FOR, 61_000, HOURS]) {
      // The person loads the page again: a page load of its own, `later` after the reload.
      sessionStorage.setItem(CHUNK_FLAG, "10000000");
      now.mockReturnValue(10_000_000 + later);
      newPageLoad();
      expect(chunkFailed(), String(later)).toBe("reloaded");
      expect(sessionStorage.getItem(CHUNK_FLAG)).toBe(String(10_000_000 + later));
      // The page load that this reload started shows the look.
      now.mockReturnValue(10_000_000 + later + 61_000);
      expect(chunkFailed(), String(later)).toBe("failed");
    }
    expect(reload).toHaveBeenCalledTimes(4);
  });

  it("show the look at a second failure in the page load that reloaded, before the reload comes", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(10_000_000 - 5_000);
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    newPageLoad();
    now.mockReturnValue(10_000_000);
    sessionStorage.setItem(CHUNK_FLAG, String(10_000_000 - HOURS));
    expect(chunkFailed()).toBe("reloaded");
    for (const after of [0, 1, MARK_HOLDS_FOR - 1]) {
      now.mockReturnValue(10_000_000 + after);
      expect(chunkFailed(), String(after)).toBe("failed");
    }
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe("10000000");
  });

  it("show the look rather than reload, when the browser keeps no mark, so it never reloads without end", () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const noStorage = {
      getItem: () => {
        throw new DOMException("blocked", "SecurityError");
      },
      setItem: () => {
        throw new DOMException("blocked", "SecurityError");
      },
      removeItem: () => {
        throw new DOMException("blocked", "SecurityError");
      },
    };
    expect(() => {
      chunksLoaded(noStorage);
    }).not.toThrow();
    expect(chunkFailed(noStorage)).toBe("failed");
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("where the browser blocks sessionStorage", () => {
  /** A page that shows the start's title. */
  const Start = () => <p>{t("start.title")}</p>;

  it("shows the server-failed look at a failed chunk and never reloads, since it cannot mark a reload, and reloads when asked, with no call of sessionStorage", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    await render(
      <ChunkGuard>
        <p>{t("start.title")}</p>
      </ChunkGuard>,
    );
    const calls = blockStorage();
    const event = failChunk();
    expect(event.defaultPrevented).toBe(true);
    await expect.element(page.getByRole("alert").getByText(t("app.page-failed"))).toBeVisible();
    expect(reload).not.toHaveBeenCalled();
    failChunk();
    expect(reload).not.toHaveBeenCalled();
    await page.getByRole("button", { name: t("outside.retry") }).click();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(calls()).toBe(0);
  });

  it("does nothing at a good load: a code-split page that loads well shows, and any other file gives what it holds, with no call of sessionStorage", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const calls = blockStorage();
    await expect(loadChunk(() => Promise.resolve({ words: 2 }))).resolves.toEqual({ words: 2 });
    const Page = lazyPage(() => Promise.resolve({ default: Start }));
    await render(
      <ChunkGuard>
        <Suspense>
          <Page />
        </Suspense>
      </ChunkGuard>,
    );
    await expect.element(page.getByText(t("start.title"))).toBeVisible();
    expect(page.getByRole("alert").elements()).toEqual([]);
    expect(reload).not.toHaveBeenCalled();
    expect(calls()).toBe(0);
  });

  it("lets chunkFailed show the look with no reload, and chunksLoaded do nothing, with no throw and no call of sessionStorage", () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const calls = blockStorage();
    expect(() => {
      chunksLoaded();
    }).not.toThrow();
    expect(chunkFailed()).toBe("failed");
    newPageLoad();
    expect(chunkFailed()).toBe("failed");
    expect(reload).not.toHaveBeenCalled();
    expect(calls()).toBe(0);
  });

  it("counts a call of the page's sessionStorage that goes around marking", () => {
    const calls = blockStorage();
    expect(() => sessionStorage.getItem(CHUNK_FLAG)).toThrow("The operation is insecure.");
    expect(() => {
      sessionStorage.removeItem(CHUNK_FLAG);
    }).toThrow("The operation is insecure.");
    expect(calls()).toBe(2);
  });
});
