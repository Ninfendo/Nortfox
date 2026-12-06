// SPDX-License-Identifier: AGPL-3.0-only

// The run's folder for the temporary files of its tests, such as the BankID
// stand-in's certificates and keys (bankid-certificates.ts). It is the
// global setup of the Node run (vitest.config.ts), so Vitest's main process
// makes it before the tests, and removes it with all it holds after them. A
// worker cannot remove its own files when it ends: Vitest ends each worker
// with a signal, so no handler of the worker's exit runs. The folder's path
// reaches the workers, and every process they start, as
// NORTFOX_TEST_RUN_FOLDER.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The setting that names the run's folder. */
export const RUN_FOLDER = "NORTFOX_TEST_RUN_FOLDER";

/** Makes the run's folder and names it in NORTFOX_TEST_RUN_FOLDER; gives what removes it. */
export default function setup(): () => void {
  const folder = mkdtempSync(join(tmpdir(), "nortfox-test-run-"));
  process.env[RUN_FOLDER] = folder;
  return () => {
    rmSync(folder, { recursive: true, force: true });
  };
}
