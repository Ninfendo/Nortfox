// SPDX-License-Identifier: AGPL-3.0-only

import tailwindcss from "@tailwindcss/vite";
import { playwright } from "@vitest/browser-playwright";
import { defaultClientConditions } from "vite";
import { defineConfig } from "vitest/config";
import { coverageOf } from "./vitest.floors.ts";

// The tests that run in a browser: Chromium's headless shell, through
// Playwright (plan 2.18, D20). They are the *.browser.test.ts and
// *.browser.test.tsx files of the packages that this run measures, which
// vitest.floors.ts names with their floors. CI runs them in the job
// "browser"; `pnpm test:browser` runs them here, after
// `pnpm exec playwright install --only-shell chromium` has installed the
// shell once. Tailwind compiles the styles that a test loads, as the build
// does.

/** Ends once the clipboard is free; and what gives it back, for each page of the run that has had it. */
let clipboardFree = Promise.resolve();
const clipboardOf = new Map<string, () => void>();

export default defineConfig({
  plugins: [tailwindcss()],
  resolve: {
    conditions: ["@nortfox/source", ...defaultClientConditions],
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "ui",
          include: ["packages/ui/src/**/*.browser.test.{ts,tsx}"],
          setupFiles: ["packages/ui/test/setup.ts"],
        },
      },
      {
        // Every test of the web app, which runs in the browser (plan 2.18).
        extends: true,
        test: {
          name: "web",
          include: ["apps/web/src/**/*.browser.test.{ts,tsx}"],
          setupFiles: ["apps/web/test/setup.ts"],
        },
      },
    ],
    browser: {
      enabled: true,
      provider: playwright(),
      headless: true,
      instances: [{ browser: "chromium" }],
      screenshotFailures: false,
      commands: {
        // The browser's own colour scheme, as the system's setting turns it (apps/web/test/colour-scheme.ts).
        colourScheme: async ({ page }, scheme: "light" | "dark") => {
          await page.emulateMedia({ colorScheme: scheme });
        },
        // The system's forced colours, such as a contrast theme (apps/web/test/forced-colours.ts).
        forcedColours: async ({ page }, forced: "active" | "none") => {
          await page.emulateMedia({ forcedColors: forced });
        },
        // The browser's default font size, as a person sets it in the browser's settings (apps/web/test/font-size.ts).
        defaultFontSize: async ({ page }, pixels: number) => {
          const session = await page.context().newCDPSession(page);
          await session.send("Page.setFontSizes", { fontSizes: { standard: pixels } });
        },
        // The clipboard, which every page of the browser shares, for one test at a time, though the files run side by side (test/clipboard.ts of apps/web and of packages/ui).
        takeClipboard: async ({ sessionId }) => {
          const before = clipboardFree;
          const { promise, resolve } = Promise.withResolvers<undefined>();
          // A test that is cut off while it waits gives back what it has not got.
          clipboardFree = before.then(() => promise);
          clipboardOf.set(sessionId, () => {
            resolve(undefined);
          });
          await before;
        },
        giveClipboard: ({ sessionId }) => {
          clipboardOf.get(sessionId)?.();
        },
      },
    },
    coverage: {
      provider: "v8",
      ...coverageOf("browser"),
      reporter: ["text", "html", "json-summary"],
      reportsDirectory: "coverage/browser",
    },
  },
});
