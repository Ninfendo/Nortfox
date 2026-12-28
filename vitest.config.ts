// SPDX-License-Identifier: AGPL-3.0-only

import { defaultClientConditions, defaultServerConditions } from "vite";
import { configDefaults, defineConfig } from "vitest/config";
import { coverageOf } from "./vitest.floors.ts";

// Every suite that runs in Node runs from this one file, as one project per
// package; the browser tests, the web app's among them, run from
// vitest.browser.config.ts. Which run measures each part, and its floor, is
// in vitest.floors.ts. Coverage floors only go up
// (docs/decisions/0010-quality-gates.md).
//
// The database tests (*.db.test.ts) run against real PostgreSQL, as their own
// project. Its global setup needs a test cluster: `pnpm db:test` starts one,
// and NORTFOX_TEST_DATABASE_URL points elsewhere (apps/server/test/cluster.ts).
// Without one it fails; it never skips. They run at most three files at once,
// after the other projects, so their connections fit the test cluster's
// (scripts/guards/database-workers.test.ts).
//
// The run's global setup makes one temporary folder for the files that its
// tests make, such as the BankID stand-in's certificates, and removes it
// when the run ends (apps/server/test/run-folder.ts).
//
// Vitest finds a package's files, and Node.js loads them. So the conditions
// are Vite's for a server without "module", which bundlers know and Node.js
// does not. @opentelemetry/api, which the MCP packages bring, answers
// "module" with files that Node.js cannot load: their imports have no file
// ending. The built server never meets them, since Node.js picks the
// package's default files (scripts/guards/vitest-conditions.test.ts).

export default defineConfig({
  resolve: {
    conditions: ["@nortfox/source", ...defaultClientConditions],
  },
  ssr: {
    resolve: {
      conditions: ["@nortfox/source", ...defaultServerConditions.filter((condition) => condition !== "module")],
    },
  },
  test: {
    globalSetup: ["apps/server/test/run-folder.ts"],
    projects: [
      {
        extends: true,
        test: { name: "engine", include: ["packages/engine/src/**/*.test.ts"] },
      },
      {
        extends: true,
        test: { name: "contract", include: ["packages/contract/src/**/*.test.ts"] },
      },
      {
        extends: true,
        test: { name: "i18n", include: ["packages/i18n/src/**/*.test.ts"] },
      },
      {
        // The tests of packages/ui that read its files, and of its build
        // plugin. Its components' tests run in the browser run.
        extends: true,
        test: {
          name: "ui",
          include: ["packages/ui/{src,scripts}/**/*.test.ts"],
          exclude: [...configDefaults.exclude, "**/*.browser.test.*"],
        },
      },
      {
        extends: true,
        test: { name: "client", include: ["packages/client/{src,scripts}/**/*.test.ts"] },
      },
      {
        extends: true,
        test: {
          name: "server",
          include: ["apps/server/src/**/*.test.ts"],
          exclude: [...configDefaults.exclude, "apps/server/src/**/*.db.test.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "database",
          include: ["apps/server/src/**/*.db.test.ts"],
          globalSetup: ["apps/server/test/global-setup.ts"],
          testTimeout: 60_000,
          hookTimeout: 120_000,
          maxWorkers: 3,
          sequence: { groupOrder: 1 },
        },
      },
      {
        extends: true,
        test: { name: "scripts", include: ["scripts/**/*.test.ts"], testTimeout: 60_000 },
      },
      {
        // The browser suite's helpers, such as its TOTP codes, which run in
        // Node beside Playwright (apps/web/e2e/support). The suite's specs
        // run only against the compose stack.
        extends: true,
        test: { name: "e2e-support", include: ["apps/web/e2e/support/**/*.test.ts"] },
      },
    ],
    coverage: {
      provider: "v8",
      ...coverageOf("node"),
      reporter: ["text", "html", "json-summary"],
    },
  },
});
