// SPDX-License-Identifier: AGPL-3.0-only

// Starts the server: its settings, the database pool as nortfox_app, the
// key check, the app, the purge timer, and the listener. A setting that is
// missing or wrong stops the start (config.ts). The key check needs the
// database, so the server connects at start: the first start of an install
// stores the check value of its install secret, and each later start refuses
// a key that does not open it (auth/install-key.ts). The install's public
// origin is the one browser origin that /v1 and /mcp allow. The app's
// options come from server-options.ts, whose test pins them: the resolver,
// the cursor key, the passwords at the production cost and the install's
// mail. Every 10 minutes the server purges the login rows that have passed.
// With a BankID provider, the server logs a warning at start and once a day
// while its certificate is within 30 days of its end, or past it
// (modules/auth/bankid/settings.ts). Every error is logged through the safe
// report (api/report.ts), a failed start too, which exits with 1. A stop
// (SIGINT or SIGTERM) stops the purge timer and the certificate's daily
// timer, closes the server, which waits for the requests that still run,
// also those whose client has left, and for the work queued for after the
// answers (start.ts), and only then ends the pool.

import { errorReport, reportSafely } from "./api/report.ts";
import { createApp } from "./app.ts";
import { checkInstallKey } from "./auth/install-key.ts";
import { serverConfig } from "./config.ts";
import { configFromEnvironment } from "./db/connect.ts";
import { createDatabase, type Database } from "./db/database.ts";
import { startCertificateWatch, type CertificateWatch } from "./modules/auth/bankid/settings.ts";
import { startPurgeTimer, type PurgeTimer } from "./modules/auth/purge.ts";
import { serverAppOptions, systemClock } from "./server-options.ts";
import { parsePort, startServer, type RunningServer } from "./start.ts";

async function start(
  database: Database,
  config: ReturnType<typeof serverConfig>,
): Promise<{ server: RunningServer; purge: PurgeTimer; certificate: CertificateWatch | undefined }> {
  await checkInstallKey(database, config.installKey);
  const app = createApp(serverAppOptions(config, database));
  const server = await startServer({ app, port: parsePort(process.env["PORT"]) });
  const endsAt = config.bankIdCertificateEnd;
  return {
    server,
    purge: startPurgeTimer({ database, now: systemClock, report: reportSafely }),
    certificate: endsAt === undefined ? undefined : startCertificateWatch({ endsAt, now: systemClock, log: (line) => { console.error(line); } }),
  };
}

let database: Database | undefined;
try {
  const config = serverConfig(process.env);
  database = createDatabase(configFromEnvironment(process.env), {
    max: 10,
    onConnectionError: (error) => {
      console.error(`A database connection failed: ${errorReport(error)}`);
    },
  });
  const { server, purge, certificate } = await start(database, config);
  console.log(`NortFox server listening on http://localhost:${String(server.port)}`);
  const running = database;
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      certificate?.stop();
      void purge
        .stop()
        .then(() => server.close())
        .finally(() => running.end());
    });
  }
} catch (error) {
  console.error(`The server did not start: ${errorReport(error)}`);
  await database?.end();
  process.exitCode = 1;
}
