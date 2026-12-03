// SPDX-License-Identifier: AGPL-3.0-only

// The rekey command: after a change of install secret, moves every sealed
// value to the current key, and retires each old key id that no row needs
// any more, then prints what it did and exits (rekey.ts; deploy/README.md).
// It connects as nortfox_owner, with the migrate step's NORTFOX_DATABASE_URL
// and NORTFOX_DATABASE_PASSWORD_FILE, since no other role runs the functions
// that list and move every person's sealed values (migration 0015), and
// takes the server's keys: NORTFOX_SECRET_KEY_FILE and
// NORTFOX_OLD_SECRET_KEY_FILES. deploy/README.md runs it in a container of
// its own of the migrate step, with the key files for that run alone, so the
// server never holds the owner's password. It only wires the tested parts
// together, like main.ts. It exits with 1 when it fails, also when it is
// connected as another role, and when a sealed value does not open with the
// keys given.

import { readFileSync } from "node:fs";
import { errorReport } from "./api/report.ts";
import { installKeyOf } from "./config.ts";
import { configFromEnvironment } from "./db/connect.ts";
import { createDatabase, type Database } from "./db/database.ts";
import { rekey, rekeyReport } from "./rekey.ts";
import { systemClock } from "./server-options.ts";

let database: Database | undefined;
try {
  const key = installKeyOf(process.env, (path) => readFileSync(path, "utf8"));
  database = createDatabase(configFromEnvironment(process.env), {
    max: 1,
    onConnectionError: (error) => {
      console.error(`rekey: the database connection failed: ${errorReport(error)}`);
    },
  });
  const outcome = await rekey(database, key, systemClock);
  for (const line of rekeyReport(outcome)) {
    console.log(line);
  }
  if (outcome.unmoved.length > 0) {
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`rekey: ${errorReport(error)}`);
  process.exitCode = 1;
} finally {
  await database?.end();
}
