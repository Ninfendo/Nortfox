// SPDX-License-Identifier: AGPL-3.0-only

// The browser suite (plan 2.18, D20): Playwright's Chromium against the
// compose stack, through Caddy, at the origin that the compose test gives
// (deploy/compose-test/run.sh). One worker, so the specs' sign-ins keep
// within the server's limits. Caddy's own certificate is accepted here
// alone, and no service worker runs. Every spec takes its test from
// support/fixture.ts, which fails it on a request that the app must not
// make and on a violation of the CSP. Before the specs, support/global-setup.ts
// makes the companies and the people they share, through the client and
// the mail sink.

import { defineConfig, devices } from "@playwright/test";

const origin = process.env["NORTFOX_COMPOSE_ORIGIN"];
if (origin === undefined || origin === "") {
  throw new Error("NORTFOX_COMPOSE_ORIGIN is not set. The browser suite runs against the compose stack: pnpm compose:test runs it.");
}

export default defineConfig({
  testDir: ".",
  globalSetup: "./support/global-setup.ts",
  testMatch: "*.spec.ts",
  workers: 1,
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: origin,
    ignoreHTTPSErrors: true,
    serviceWorkers: "block",
    trace: "off",
    screenshot: "off",
    video: "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
