// SPDX-License-Identifier: AGPL-3.0-only

// The test against BankID's test environment (slice 2f, issue section 11;
// plan F32 and 2.18; PL6). It reaches an outside service, so it runs only in
// its own workflow, .github/workflows/bankid-test.yml, on a schedule and on
// demand, through `pnpm test:bankid-live` and vitest.bankid-live.config.ts.
// No project of vitest.config.ts takes this file, so `pnpm test` and every
// required check leave it out by their configuration, not by a skip
// (scripts/guards/bankid-live.test.ts).
//
// It builds the provider through the server's own settings, as an install
// does (modules/auth/bankid/settings.ts): the test environment, the
// test-install mark, and the files of BankID's public test certificate and
// its published passphrase, which the workflow fetches and writes. Without
// them it fails at its first line, before any connection, and it never
// skips. It refuses any environment but test before it starts an order.
// Then it runs the steps of test/bankid-live-steps.ts, which every run also
// runs against the stand-in: it starts an order, collects it as pending with
// a pending hint code, and cancels it. It prints nothing of the order's
// tokens.

import { readFileSync } from "node:fs";
import { describe, it } from "vitest";
import { guardedBankId } from "../src/modules/auth/bankid/provider.ts";
import { bankIdProviderOf } from "../src/modules/auth/bankid/settings.ts";
import { startCollectCancel } from "../test/bankid-live-steps.ts";

describe("BankID's test environment", () => {
  it("starts an order, collects it as pending with a pending hint code, and cancels it", { timeout: 60_000 }, async () => {
    const setup = bankIdProviderOf(
      process.env,
      (path) => readFileSync(path, "utf8"),
      (path) => readFileSync(path),
    );
    if (setup === undefined) {
      throw new Error(
        "The test against BankID's test environment needs its settings: NORTFOX_BANKID_ENVIRONMENT=test, NORTFOX_TEST_INSTALL=1, " +
          "NORTFOX_BANKID_CERTIFICATE_FILE and NORTFOX_BANKID_PASSPHRASE_FILE, as .github/workflows/bankid-test.yml sets them.",
      );
    }
    if (setup.environment !== "test") {
      throw new Error("The test against BankID's test environment runs against the test environment alone.");
    }
    await startCollectCancel(guardedBankId(setup.provider));
  });
});
