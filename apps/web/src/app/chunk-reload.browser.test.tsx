// SPDX-License-Identifier: AGPL-3.0-only

// After an upgrade, a tab that was open asks for code-split files that are
// gone, and gets 404 (D24). The page then reloads once, to get the new
// build, and marks that in sessionStorage; a second failure shows the
// server-failed look; the next good load of a code-split file clears the
// mark (plan 2.1, D46), not the session's, which comes before any such file.
// The page never reloads in the test: `reloading.reload` is replaced, and
// each test stands for a page load of its own, so `pageLoad` starts again.

import { sv, translator } from "@nortfox/i18n";
import { Suspense, type ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { SESSION_IN_COMPANY, deferred, fakeClient } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";
import { CHUNK_FLAG, ChunkGuard, chunkFailed, chunksLoaded, lazyPage, loadChunk, pageLoad, reloading } from "./chunk-reload.tsx";

const { t } = translator("sv", sv);

/** A failed load of a code-split file, as Vite tells it. */
function failChunk(): Event {
  const event = new Event("vite:preloadError", { cancelable: true });
  window.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  sessionStorage.clear();
  pageLoad.failed = false;
});

afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe("ChunkGuard", () => {
  it("reloads the page once when a chunk fails to load, and marks it", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    await render(
      <ChunkGuard>
        <p>{t("start.title")}</p>
      </ChunkGuard>,
    );
    const event = failChunk();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe("1");
    await expect.element(page.getByText(t("start.title"))).toBeVisible();
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("shows the server-failed look at a second failure, and reloads only when asked", async () => {
    sessionStorage.setItem(CHUNK_FLAG, "1");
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

  it("clears the mark once its file has loaded", async () => {
    sessionStorage.setItem(CHUNK_FLAG, "1");
    const file = deferred<{ readonly default: ComponentType }>();
    const Page = lazyPage(() => file.promise);
    await render(
      <ChunkGuard>
        <Suspense>
          <Page />
        </Suspense>
      </ChunkGuard>,
    );
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe("1");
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
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe("1");
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("keeps the mark when its file fails after a reload, and shows the server-failed look", async () => {
    sessionStorage.setItem(CHUNK_FLAG, "1");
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
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe("1");
  });

  /**
   * What Vite's import gives when a style sheet of the file fails and its
   * script loads: it tells the page, and since ChunkGuard keeps the event
   * from throwing, it gives the module all the same.
   */
  const styleFailedImport = async (): Promise<{ readonly default: ComponentType }> => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    failChunk();
    return { default: Start };
  };

  it("keeps the mark when a style sheet of its file fails and its script loads, so the next failure shows the look, with no second reload", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const Page = lazyPage(styleFailedImport);
    const first = await render(
      <ChunkGuard>
        <Suspense>
          <Page />
        </Suspense>
      </ChunkGuard>,
    );
    await expect.element(page.getByText(t("start.title"))).toBeVisible();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe("1");
    await first.unmount();
    // The reload starts a new page load, in which the style sheet fails again.
    pageLoad.failed = false;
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
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe("1");
  });

  it("keeps the mark when another file loads well in the page load in which one failed", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    expect(chunkFailed()).toBe("reloaded");
    await expect(loadChunk(() => Promise.resolve({ words: 2 }))).resolves.toEqual({ words: 2 });
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe("1");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("gives what any other code-split file holds, and clears the mark", async () => {
    sessionStorage.setItem(CHUNK_FLAG, "1");
    await expect(loadChunk(() => Promise.resolve({ words: 2 }))).resolves.toEqual({ words: 2 });
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBeNull();
  });

  it("keeps the mark of a reload while the session settles, so a chunk that fails after it shows the look, with no second reload", async () => {
    sessionStorage.setItem(CHUNK_FLAG, "1");
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    await renderApp(fakeClient({ getSession: () => Promise.resolve(SESSION_IN_COMPANY) }), "/");
    await expect.element(page.getByRole("heading", { name: t("start.title") })).toBeVisible();
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe("1");
    failChunk();
    await expect.element(page.getByRole("alert").getByText(t("app.page-failed"))).toBeVisible();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("chunkFailed and chunksLoaded", () => {
  it("clear the mark at a good load of the next page load, not of the one in which a chunk failed", () => {
    vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    expect(chunkFailed()).toBe("reloaded");
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe("1");
    chunksLoaded();
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe("1");
    // The reload starts a new page load.
    pageLoad.failed = false;
    chunksLoaded();
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBeNull();
    expect(chunkFailed()).toBe("reloaded");
    pageLoad.failed = false;
    expect(chunkFailed()).toBe("failed");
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
