// SPDX-License-Identifier: AGPL-3.0-only

// The system's forced colours, such as a contrast theme of Windows, which
// take the place of a page's own colours. The browser run's command
// forcedColours (vitest.browser.config.ts) has Playwright emulate them; the
// browser's colour scheme (colour-scheme.ts) says whether the theme is a
// light or a dark one.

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
