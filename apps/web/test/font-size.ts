// SPDX-License-Identifier: AGPL-3.0-only

// The browser's default font size, as a person sets it in the browser's
// settings: Chromium's own is 16 px, and "Large" is 20 px. A rem follows
// it, in a media query too. The browser run's command defaultFontSize
// (vitest.browser.config.ts) sets it through Chromium's DevTools protocol.

import { commands } from "vitest/browser";

declare module "vitest/browser" {
  interface BrowserCommands {
    /** Sets the browser's default font size, in px. */
    defaultFontSize: (pixels: number) => Promise<void>;
  }
}

/** Sets the browser's default font size, in px. */
export async function setDefaultFontSize(pixels: number): Promise<void> {
  await commands.defaultFontSize(pixels);
}
