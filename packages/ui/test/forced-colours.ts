// SPDX-License-Identifier: AGPL-3.0-only

// The system's forced colours, such as a contrast theme of Windows, which
// take the place of a page's own colours and drop its shadows. The browser
// run's command forcedColours (vitest.browser.config.ts) has Playwright
// emulate them.

import { commands } from "vitest/browser";

declare module "vitest/browser" {
  interface BrowserCommands {
    /** Turns the system's forced colours on or off. */
    forcedColours: (forced: "active" | "none") => Promise<void>;
  }
}

/** Turns the system's forced colours on or off. Playwright's own are off. */
export async function setForcedColours(forced: "active" | "none"): Promise<void> {
  await commands.forcedColours(forced);
}
