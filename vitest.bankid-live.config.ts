// SPDX-License-Identifier: AGPL-3.0-only

import { defineConfig } from "vitest/config";
import root from "./vitest.config.ts";

// The test against BankID's test environment, alone (slice 2f, issue
// section 11; decision 10): `pnpm test:bankid-live`, which only
// .github/workflows/bankid-test.yml runs. It reaches an outside service, so
// no project of vitest.config.ts takes its file, and this config takes that
// pattern alone. It measures no coverage, and it never passes with no test.
// It takes the root config's conditions, so the workspace packages load from
// their source: the workflow builds no dist
// (scripts/guards/bankid-live.test.ts).

export default defineConfig({
  resolve: { conditions: root.resolve?.conditions ?? [] },
  ssr: { resolve: { conditions: root.ssr?.resolve?.conditions ?? [] } },
  test: {
    include: ["apps/server/live/**/*.live.test.ts"],
    testTimeout: 60_000,
  },
});
