// SPDX-License-Identifier: AGPL-3.0-only

// The device that the page runs on, as the browser tells of it
// (src/bankid/device.ts). The tests' own browser runs on a computer. What a
// test sets here goes with vi.restoreAllMocks. Each text is a browser's form
// of its user agent, with made-up versions.

import { vi } from "vitest";

export const USER_AGENTS = {
  iPhone: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/600.1 (KHTML, like Gecko) Version/26.0 Mobile Safari/600.1",
  iPad: "Mozilla/5.0 (iPad; CPU OS 12_0 like Mac OS X) AppleWebKit/600.1 (KHTML, like Gecko) Version/12.0 Mobile Safari/600.1",
  android: "Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/600.1 (KHTML, like Gecko) Chrome/150.0 Mobile Safari/600.1",
  androidTablet: "Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/600.1 (KHTML, like Gecko) Chrome/150.0 Safari/600.1",
  /** A Mac's, which an iPad's browser sends too. */
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/600.1 (KHTML, like Gecko) Version/26.0 Safari/600.1",
  windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/600.1 (KHTML, like Gecko) Chrome/150.0 Safari/600.1",
  linux: "Mozilla/5.0 (X11; Linux x86_64; rv:150.0) Gecko/20100101 Firefox/150.0",
} as const;

/** The page runs on the device of this user agent, whose screen takes `touches` fingers at once. */
export function runOn(device: keyof typeof USER_AGENTS, touches = 0): void {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(USER_AGENTS[device]);
  vi.spyOn(navigator, "maxTouchPoints", "get").mockReturnValue(touches);
}

/** The page runs on a phone. */
export function onAPhone(): void {
  runOn("iPhone", 5);
}
