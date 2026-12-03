// SPDX-License-Identifier: AGPL-3.0-only

// The test cluster: a PostgreSQL cluster of its own, with trust authentication
// for local connections, reached as a superuser through
// NORTFOX_TEST_DATABASE_URL. `pnpm db:test` starts one
// (deploy/test-database/compose.yaml), and CI runs one as a service.
//
// Roles belong to the whole cluster, so the tests run only on a cluster that
// holds nothing but the databases they make. They drop only those, by the
// prefix nortfox_test_. The roles and the limit of connections serve one run
// at a time, so each run holds the cluster from its setup to its teardown,
// and a second run on the same cluster waits for it (holdCluster).

import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { connectionConfig, typeParsers } from "../src/db/connect.ts";

export const DEFAULT_TEST_DATABASE_URL = "postgres://postgres@127.0.0.1:55433/postgres";

/** db/roles.sql, which the setup runs as a superuser, as an install's init step does. */
export const ROLES_FILE = fileURLToPath(new URL("../../../db/roles.sql", import.meta.url));

/** db/database.sql, which the setup runs as a superuser in the template, as an install's init step does in its database. */
export const DATABASE_FILE = fileURLToPath(new URL("../../../db/database.sql", import.meta.url));

/** db/other-databases.sql, which an install's init step runs in the cluster's other databases. A test runs it in a database of its own. */
export const OTHER_DATABASES_FILE = fileURLToPath(new URL("../../../db/other-databases.sql", import.meta.url));

/**
 * The reader roles of the tests. Each is a member of nortfox_reader. The
 * tests bind the first two to companies. No test binds the third: a write
 * that must be refused names it.
 */
export const TEST_READERS = ["nortfox_test_reader_a", "nortfox_test_reader_b", "nortfox_test_reader_c"] as const;

/** The prefix of every database the tests make. */
export const PREFIX = "nortfox_test_";

/** The prefix of a role that one test makes and drops again. The setup drops any that a stopped run left behind. */
export const TEMPORARY_ROLE_PREFIX = "nortfox_test_role_";

/** The databases a cluster holds of its own. */
const CLUSTER_DATABASES = ["postgres", "template0", "template1"];

export function adminUrl(): string {
  const url = process.env["NORTFOX_TEST_DATABASE_URL"];
  return url === undefined || url === "" ? DEFAULT_TEST_DATABASE_URL : url;
}

/** A client that ignores the error event: a test that ends a connection on purpose must not crash the run. */
function quiet(client: Client): Client {
  client.on("error", () => undefined);
  return client;
}

/** The superuser, in `database` (by default the one the address names). For setup only, never for a rule test. */
export async function adminClient(database?: string): Promise<Client> {
  const url = new URL(adminUrl());
  if (database !== undefined) {
    url.pathname = `/${database}`;
  }
  const client = quiet(new Client({ connectionString: url.toString(), types: typeParsers }));
  try {
    await client.connect();
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    throw new Error(
      `No test database at ${adminUrl()} (${cause}). Start one with "pnpm db:test", or set NORTFOX_TEST_DATABASE_URL to a superuser on a cluster of its own.`,
      { cause: error },
    );
  }
  return client;
}

/** The address of `database` on the test cluster as `role`, without a password: the cluster trusts local connections. */
export function urlOf(role: string, database: string): string {
  const url = new URL(adminUrl());
  url.username = role;
  url.password = "";
  url.pathname = `/${database}`;
  return url.toString();
}

/** `role` in `database`, with trust authentication. */
export async function connectAs(role: string, database: string): Promise<Client> {
  const client = quiet(new Client(connectionConfig(urlOf(role, database))));
  await client.connect();
  return client;
}

/** The advisory lock that a run of the database tests holds on the test cluster, in the database postgres (holdCluster). */
export const RUN_LOCK = 4_646_213;

/**
 * Holds the test cluster for one run: the advisory lock `key` for the
 * session, as the superuser, in the database postgres, until the connection
 * it gives ends. The roles and the limit of connections belong to the whole
 * cluster, so a second run on it waits here until the first ends. It says so
 * first, through `say`, with the backend of the run it waits for.
 */
export async function holdCluster(say: (line: string) => void, key = RUN_LOCK): Promise<Client> {
  const client = await adminClient("postgres");
  try {
    const got = await client.query<{ got: boolean }>("SELECT pg_catalog.pg_try_advisory_lock($1) AS got", [key]);
    if (got.rows[0]?.got !== true) {
      const holder = await client.query<{ pid: number; since: string | null }>(
        `SELECT l.pid, a.backend_start::text AS since
         FROM pg_catalog.pg_locks AS l LEFT JOIN pg_catalog.pg_stat_activity AS a ON a.pid = l.pid
         WHERE l.locktype = 'advisory' AND l.granted AND l.classid = 0 AND l.objid = $1 AND l.objsubid = 1
           AND l.database = (SELECT oid FROM pg_catalog.pg_database WHERE datname = pg_catalog.current_database())`,
        [key],
      );
      const [found] = holder.rows;
      const which = found === undefined ? "" : ` (backend ${String(found.pid)}, connected at ${found.since ?? "an unknown time"})`;
      say(`Another run of the database tests holds the test cluster at ${adminUrl()}${which}. This run waits for it to end.`);
      await client.query("SELECT pg_catalog.pg_advisory_lock($1)", [key]);
    }
  } catch (error) {
    await client.end();
    throw error;
  }
  return client;
}

/**
 * Refuses a cluster that is not the tests' own: a role that is not a
 * superuser, or a cluster that holds a database the tests did not make.
 * Another run's databases have the tests' prefix too, so a run holds the
 * cluster first (holdCluster).
 *
 * The cluster keeps PostgreSQL's limit of 100 connections, 3 of them for a
 * superuser only. A test file holds at most 25 connections of its own at
 * once (MOST_CONNECTIONS in test/database.ts refuses one more). The busiest
 * holds all 25: test-cluster.db.test.ts, which tests that limit. The next two
 * hold 22 and 17, their pools included. So vitest.config.ts runs at most
 * three database test files at once (scripts/guards/database-workers.test.ts).
 * A higher limit of workers can run out of connections.
 */
export async function refuseSharedCluster(admin: Client): Promise<void> {
  const superuser = await admin.query<{ super: boolean }>("SELECT rolsuper AS super FROM pg_catalog.pg_roles WHERE rolname = current_user");
  if (superuser.rows[0]?.super !== true) {
    throw new Error(`NORTFOX_TEST_DATABASE_URL must name a superuser. ${adminUrl()} does not.`);
  }
  const others = await admin.query<{ name: string }>(
    "SELECT datname AS name FROM pg_catalog.pg_database WHERE NOT (datname = ANY ($1)) AND left(datname, length($2)) <> $2 ORDER BY 1",
    [CLUSTER_DATABASES, PREFIX],
  );
  if (others.rows.length > 0) {
    throw new Error(
      `The test cluster at ${adminUrl()} holds the database ${others.rows.map((row) => row.name).join(", ")}. ` +
        'The database tests make roles for the whole cluster, so they run only on a cluster of their own, such as the one "pnpm db:test" starts.',
    );
  }
}

/** Makes a reader role that is missing, and sets its attributes and its membership of nortfox_reader. */
export async function makeReaderRole(admin: Client, role: string): Promise<void> {
  await admin.query(
    `DO $reader$ BEGIN IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = '${role}') THEN CREATE ROLE ${role}; END IF; END $reader$`,
  );
  await admin.query(`ALTER ROLE ${role} WITH LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);
  await admin.query(`GRANT nortfox_reader TO ${role} WITH INHERIT TRUE, SET FALSE`);
}

/**
 * Drops every role that one test made and a stopped run left behind, by the
 * prefix TEMPORARY_ROLE_PREFIX, or a longer `prefix` that starts with it. A
 * run that was killed during a test can leave such a role with entries in a
 * database that the run left too, such as default privileges, and DROP ROLE
 * refuses a role that an entry holds. So first, in each database that
 * pg_shdepend names for the role and that takes connections, the superuser
 * runs DROP OWNED BY, which drops what the role owns there and takes it out
 * of every entry. A role that still cannot be dropped fails the setup, with
 * PostgreSQL's detail, which names what holds it.
 */
export async function dropTemporaryRoles(admin: Client, prefix = TEMPORARY_ROLE_PREFIX): Promise<void> {
  if (!prefix.startsWith(TEMPORARY_ROLE_PREFIX)) {
    throw new Error(`The setup drops only the tests' temporary roles, not those that start with ${prefix}.`);
  }
  const found = await admin.query<{ name: string; databases: string[] }>(
    `SELECT r.rolname::text AS name,
       ARRAY(
         SELECT DISTINCT d.datname::text
         FROM pg_catalog.pg_shdepend AS s JOIN pg_catalog.pg_database AS d ON d.oid = s.dbid
         WHERE s.refclassid = 'pg_catalog.pg_authid'::pg_catalog.regclass AND s.refobjid = r.oid AND d.datallowconn
         ORDER BY 1
       ) AS databases
     FROM pg_catalog.pg_roles AS r WHERE left(r.rolname, length($1)) = $1 ORDER BY 1`,
    [prefix],
  );
  for (const { name, databases } of found.rows) {
    const role = admin.escapeIdentifier(name);
    for (const database of databases) {
      const inDatabase = await adminClient(database);
      try {
        await inDatabase.query(`DROP OWNED BY ${role}`);
      } finally {
        await inDatabase.end();
      }
    }
    try {
      await admin.query(`DROP ROLE ${role}`);
    } catch (error) {
      const { message, code, detail } = error as { message?: unknown; code?: unknown; detail?: unknown };
      const said = [`${String(message)} (${String(code)}).`, typeof detail === "string" ? detail : undefined].filter((part) => part !== undefined).join(" ");
      throw new Error(`The setup could not drop the role ${name}, which a stopped run of the database tests left behind: ${said}`, { cause: error });
    }
  }
}

/** Drops a database the tests made, and its template mark first. */
export async function dropDatabase(admin: Client, name: string): Promise<void> {
  if (!name.startsWith(PREFIX)) {
    throw new Error(`The tests drop only their own databases, not ${name}.`);
  }
  await admin.query(`ALTER DATABASE ${name} WITH IS_TEMPLATE false`);
  await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
}

/** Drops every database of a run. */
export async function dropRunDatabases(run: string): Promise<void> {
  const admin = await adminClient();
  try {
    const found = await admin.query<{ name: string }>(
      "SELECT datname AS name FROM pg_catalog.pg_database WHERE left(datname, length($1)) = $1 ORDER BY 1",
      [`${PREFIX}${run}_`],
    );
    for (const { name } of found.rows) {
      await dropDatabase(admin, name);
    }
  } finally {
    await admin.end();
  }
}
