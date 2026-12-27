// SPDX-License-Identifier: AGPL-3.0-only

// The browser's clipboard, for a test that copies and pastes with the
// browser's own keys. Every page of the browser shares it, and the run's
// files go side by side, so a test could paste what another file's test has
// just copied. The browser run's commands takeClipboard and giveClipboard
// (vitest.browser.config.ts) give one test at a time its turn.

import { onTestFinished } from "vitest";
import { commands } from "vitest/browser";

declare module "vitest/browser" {
  interface BrowserCommands {
    /** Waits for the clipboard, and takes it. */
    takeClipboard: () => Promise<void>;
    /** Gives it back. */
    giveClipboard: () => Promise<void>;
  }
}

/** Takes the clipboard until the test ends, so what the test pastes is what it copied. Once in a test, before the first copy. */
export async function takeClipboard(): Promise<void> {
  onTestFinished(() => commands.giveClipboard());
  await commands.takeClipboard();
}
