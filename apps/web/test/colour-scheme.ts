// SPDX-License-Identifier: AGPL-3.0-only

// The browser's own colour scheme, as the system's setting turns it. The
// browser run's command colourScheme (vitest.browser.config.ts) has
// Playwright emulate it, so the page's media queries and their change
// events see it as they would on a person's machine.

import { commands } from "vitest/browser";

declare module "vitest/browser" {
  interface BrowserCommands {
    /** Sets the colour scheme that the page's media queries see. */
    colourScheme: (scheme: "light" | "dark") => Promise<void>;
  }
}

/** Sets the browser's colour scheme, as the system's setting does. Playwright's own is light. */
export async function setColourScheme(scheme: "light" | "dark"): Promise<void> {
  await commands.colourScheme(scheme);
}
