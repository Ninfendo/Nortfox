// SPDX-License-Identifier: AGPL-3.0-only

// After an upgrade, a tab that was open asks for code-split files that are
// gone, and gets 404 (D24). The page then reloads once, to get the new
// build, and marks that in sessionStorage; a second failure shows the
// server-failed look; the next good load clears the mark (plan 2.1, D46).
// The page never reloads in the test: `reloading.reload` is replaced.

import { sv, translator } from "@nortfox/i18n";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { CHUNK_FLAG, ChunkGuard, chunkFailed, chunksLoaded, reloading } from "./chunk-reload.tsx";

const { t } = translator("sv", sv);

/** A failed load of a code-split file, as Vite tells it. */
function failChunk(): Event {
  const event = new Event("vite:preloadError", { cancelable: true });
  window.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  sessionStorage.clear();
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

describe("chunkFailed and chunksLoaded", () => {
  it("clear the mark at a good load", () => {
    vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    expect(chunkFailed()).toBe("reloaded");
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBe("1");
    expect(chunkFailed()).toBe("failed");
    chunksLoaded();
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBeNull();
    expect(chunkFailed()).toBe("reloaded");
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
    expect(chunkFailed(noStorage)).toBe("failed");
    expect(reload).not.toHaveBeenCalled();
    expect(() => {
      chunksLoaded(noStorage);
    }).not.toThrow();
  });
});
