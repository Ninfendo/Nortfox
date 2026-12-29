// SPDX-License-Identifier: AGPL-3.0-only

// The command that loads a chart template: reads the file that its arguments
// name, shows what the template would be, and stores it with --store
// (load-account-chart.ts; deploy/README.md, The chart templates). It connects
// as nortfox_owner, with the migrate step's NORTFOX_DATABASE_URL and
// NORTFOX_DATABASE_PASSWORD_FILE, since no other role may write a template
// (migration 0027). deploy/README.md runs it in a container of its own of the
// migrate step, with the file for that run alone. It only wires the tested
// parts together, like main.ts. It exits with 1 when it refuses or fails,
// also when another template has the name.

import { readFileSync } from "node:fs";
import { readArguments } from "./account-chart-arguments.ts";
import { errorReport } from "./api/report.ts";
import { configFromEnvironment } from "./db/connect.ts";
import { createDatabase, type Database } from "./db/database.ts";
import { failureReport, loadAccountChart, loadReport } from "./load-account-chart.ts";

let database: Database | undefined;
try {
  const order = readArguments(process.argv.slice(2), (path) => readFileSync(path));
  database = createDatabase(configFromEnvironment(process.env), {
    max: 1,
    onConnectionError: (error) => {
      console.error(`load-account-chart: the database connection failed: ${errorReport(error)}`);
    },
  });
  const outcome = await loadAccountChart(database, order);
  for (const line of loadReport(outcome)) {
    console.log(line);
  }
  if (outcome.result === "different") {
    process.exitCode = 1;
  }
} catch (error) {
  for (const line of failureReport(error)) {
    console.error(line);
  }
  process.exitCode = 1;
} finally {
  await database?.end();
}
