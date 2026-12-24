// SPDX-License-Identifier: AGPL-3.0-only

// The browser goes offline and online again, as navigator.onLine and its
// events tell the page and the data cache. A test that goes offline puts
// the browser back with vi.restoreAllMocks and an online event.

import { vi } from "vitest";

/** The browser goes offline. */
export function goOffline(): void {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  window.dispatchEvent(new Event("offline"));
}

/** The browser is online again. */
export function goOnline(): void {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  window.dispatchEvent(new Event("online"));
}

/** The browser's own failure of a request that the network dropped. */
export const dropped = () => new TypeError("Failed to fetch");
