// SPDX-License-Identifier: AGPL-3.0-only

// The test cluster serves one run of the database tests at a time. Its roles
// and its limit of connections belong to the whole cluster. A second run's
// setup would run db/roles.sql again and drop the temporary roles that the
// first run's tests use, and the two runs together would need more
// connections than the cluster has. So a run holds the cluster from its setup
// to its teardown (apps/server/test/cluster.ts). A second run on the same
// cluster says so, and waits until the first ends.

import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Client } from "pg";
import { describe, expect, inject, it } from "vitest";
import { PREFIX, RUN_LOCK, TEMPORARY_ROLE_PREFIX, adminClient, dropTemporaryRoles, holdCluster } from "../../test/cluster.ts";
import { MOST_CONNECTIONS, backendPid, emptyDatabase, expectError, failureOf } from "../../test/database.ts";

/** A key of this file's own, so that its holds never meet the run's. */
const KEY = RUN_LOCK + 1;

/** Whether a new connection as the superuser, in the database postgres, gets the advisory lock `key`. Its end gives the lock back. */
async function isFree(key: number): Promise<boolean> {
  const probe = await adminClient("postgres");
  try {
    const found = await probe.query<{ got: boolean }>("SELECT pg_catalog.pg_try_advisory_lock($1) AS got", [key]);
    return found.rows[0]?.got === true;
  } finally {
    await probe.end();
  }
}

/** The backends that hold the advisory lock `key` in the database postgres, and those that wait for it. */
async function holders(admin: Client, key: number): Promise<{ pid: number; granted: boolean }[]> {
  const found = await admin.query<{ pid: number; granted: boolean }>(
    `SELECT pid, granted FROM pg_catalog.pg_locks
     WHERE locktype = 'advisory' AND classid = 0 AND objid = $1 AND objsubid = 1
       AND database = (SELECT oid FROM pg_catalog.pg_database WHERE datname = 'postgres')
     ORDER BY granted DESC, pid`,
    [key],
  );
  return found.rows;
}

describe("the test cluster", () => {
  it("is held by this run, so that a second run on it waits", async () => {
    expect(await isFree(RUN_LOCK)).toBe(false);
  });

  it("makes a second hold say that it waits, with the first's backend, and wait until the first ends", async () => {
    const admin = await adminClient("postgres");
    const firstSaid: string[] = [];
    const secondSaid: string[] = [];
    const first = await holdCluster((line) => firstSaid.push(line), KEY);
    let waiting: Promise<Client> | undefined;
    let done = false;
    try {
      const firstPid = await backendPid(first);
      waiting = holdCluster((line) => secondSaid.push(line), KEY);
      void waiting.then(
        () => (done = true),
        () => undefined,
      );
      let found = await holders(admin, KEY);
      for (let attempt = 0; attempt < 1000 && found.length < 2; attempt += 1) {
        await delay(10);
        found = await holders(admin, KEY);
      }
      expect(found.map((row) => row.granted)).toEqual([true, false]);
      expect(found[0]?.pid).toBe(firstPid);
      expect(done).toBe(false);
      expect(firstSaid).toEqual([]);
      expect(secondSaid).toHaveLength(1);
      expect(secondSaid[0]).toMatch(new RegExp(`^Another run of the database tests holds the test cluster at .+ \\(backend ${String(firstPid)}, connected at .+\\)\\. This run waits for it to end\\.$`));
      await first.end();
      const client = await waiting;
      expect((await holders(admin, KEY)).map((row) => [row.pid, row.granted])).toEqual([[await backendPid(client), true]]);
    } finally {
      await first.end();
      await (await waiting)?.end();
      await admin.end();
    }
    expect(await isFree(KEY)).toBe(true);
  });
});

// Three test files run at once (vitest.config.ts), so a test database refuses
// a connection past MOST_CONNECTIONS, and the three busiest files fit the test
// cluster's limit (scripts/guards/database-workers.test.ts). The test of that
// limit holds all MOST_CONNECTIONS at once, the most of any file. Its counts
// take only the client backends, and wait for those of ended connections to
// go, so that a backend that is not one of its connections never counts.
describe("a test database", () => {
  /**
   * The client backends in the database `name`: one for each open
   * connection. PostgreSQL's own backends in it, such as an autovacuum worker
   * or a parallel worker, are no connection's, so they are left out.
   */
  async function clientBackends(admin: Client, name: string): Promise<number> {
    const found = await admin.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM pg_catalog.pg_stat_activity WHERE datname = $1 AND backend_type = 'client backend'",
      [name],
    );
    return found.rows[0]?.count ?? 0;
  }

  /** The client backends in the database `name`, read once. */
  async function clientBackendsIn(name: string): Promise<number> {
    const admin = await adminClient("postgres");
    try {
      return await clientBackends(admin, name);
    } finally {
      await admin.end();
    }
  }

  /**
   * The client backends in the database `name`, once those of ended
   * connections have gone. A backend can run on after its connection ended,
   * so a count read right after an end can still show it. This reads again
   * while the count is above `wanted`, for at most ten seconds, and gives the
   * last count. A connection that is still open keeps the count above.
   */
  async function settledBackendsIn(name: string, wanted: number): Promise<number> {
    const admin = await adminClient("postgres");
    try {
      const deadline = Date.now() + 10_000;
      let count = await clientBackends(admin, name);
      while (count > wanted && Date.now() < deadline) {
        await delay(10);
        count = await clientBackends(admin, name);
      }
      return count;
    } finally {
      await admin.end();
    }
  }

  /** Waits until a backend of `type` runs in the database `name`. */
  async function untilBackendIn(name: string, type: string): Promise<void> {
    const admin = await adminClient("postgres");
    try {
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        const found = await admin.query("SELECT 1 FROM pg_catalog.pg_stat_activity WHERE datname = $1 AND backend_type = $2", [name, type]);
        if ((found.rowCount ?? 0) > 0) {
          return;
        }
        await delay(10);
      }
    } finally {
      await admin.end();
    }
    throw new Error(`No ${type} ever ran in ${name}.`);
  }

  it("counts only the client backends of its connections, once an ended connection's backend has gone", async () => {
    const db = await emptyDatabase();
    try {
      const [ending, staying] = await Promise.all([db.connect("owner"), db.connect("owner")]);
      // A parallel worker runs in the database but is no client's backend, as an autovacuum worker is.
      await ending.query("SET debug_parallel_query = on");
      const sleeping = failureOf(ending.query("SELECT pg_catalog.pg_sleep(2)"));
      await untilBackendIn(db.name, "parallel worker");
      expect(await clientBackendsIn(db.name)).toBe(2);
      // A connection that ends while its query runs is gone at once. Its backend runs on until the query is done.
      await ending.end();
      expect(await sleeping).toEqual(new Error("Connection terminated"));
      expect(await settledBackendsIn(db.name, 1)).toBe(1);
      expect((await staying.query<{ one: number }>("SELECT 1 AS one")).rows).toEqual([{ one: 1 }]);
    } finally {
      await db.close();
    }
  });

  it(`refuses a connection past ${String(MOST_CONNECTIONS)} open at once, before it connects, and opens one again once another ended`, async () => {
    const db = await emptyDatabase();
    try {
      const tries = await Promise.allSettled(Array.from({ length: MOST_CONNECTIONS + 1 }, (_, index) => (index === 0 ? db.admin() : db.connect("owner"))));
      expect(tries.map((tried) => tried.status)).toEqual([...Array.from({ length: MOST_CONNECTIONS }, () => "fulfilled"), "rejected"]);
      const refusal = `The test database ${db.name} holds ${String(MOST_CONNECTIONS)} connections open already, the most that one test file may hold at once (MOST_CONNECTIONS in apps/server/test/database.ts). End those that a test no longer needs, for example with endAllBut in an afterEach.`;
      expect(tries.at(-1)).toEqual({ status: "rejected", reason: new Error(refusal) });
      expect(await clientBackendsIn(db.name)).toBe(MOST_CONNECTIONS);
      await expect(db.connect("app")).rejects.toThrow(refusal);
      const opened = tries.flatMap((tried) => (tried.status === "fulfilled" ? [tried.value] : []));
      await opened[1]?.end();
      const again = await db.connect("owner");
      await expect(db.admin()).rejects.toThrow(refusal);
      await db.endAllBut(again, opened[2]);
      expect(await settledBackendsIn(db.name, 2)).toBe(2);
      expect((await again.query<{ one: number }>("SELECT 1 AS one")).rows).toEqual([{ one: 1 }]);
      await Promise.all(Array.from({ length: MOST_CONNECTIONS - 2 }, () => db.connect("owner")));
      await expect(db.connect("owner")).rejects.toThrow(refusal);
    } finally {
      await db.close();
    }
    expect(await clientBackendsIn(db.name)).toBe(0);
  });
});

// A test that makes a role names it by TEMPORARY_ROLE_PREFIX, and drops it
// again. A run that is killed in the middle of such a test leaves the role,
// and the next run's setup drops it (dropTemporaryRoles). Such a role can
// hold entries in a database of the run that was killed, such as default
// privileges, which keep DROP ROLE from dropping it. So the setup first
// takes the role out of every database that holds such an entry. Each test
// here passes a prefix of its own, so it never drops a role that another
// test file uses.
describe("the setup's drop of the temporary roles", () => {
  /** Whether the role exists. */
  async function exists(admin: Client, role: string): Promise<boolean> {
    const found = await admin.query("SELECT FROM pg_catalog.pg_roles WHERE rolname = $1", [role]);
    return found.rows.length > 0;
  }

  it("drops a role that a killed run left with default privileges in a database that the run left too", async () => {
    const admin = await adminClient("postgres");
    const prefix = `${TEMPORARY_ROLE_PREFIX}${randomBytes(4).toString("hex")}`;
    const role = `${prefix}_left`;
    // A database of this run, so that its teardown drops it if this test fails.
    const left = `${PREFIX}${inject("nortfoxRun")}_left_${randomBytes(4).toString("hex")}`;
    try {
      await admin.query(`CREATE ROLE ${role}`);
      await admin.query(`CREATE DATABASE ${left}`);
      const inLeft = await adminClient(left);
      try {
        // What a run killed during the default-privileges test of roles.db.test.ts leaves.
        await inLeft.query(`ALTER DEFAULT PRIVILEGES FOR ROLE ${role} GRANT SELECT ON TABLES TO nortfox_app`);
        await inLeft.query(`ALTER DEFAULT PRIVILEGES FOR ROLE nortfox_reader GRANT SELECT ON TABLES TO ${role}`);
      } finally {
        await inLeft.end();
      }
      await expectError(admin.query(`DROP ROLE ${role}`), "2BP01");
      await dropTemporaryRoles(admin, prefix);
      expect(await exists(admin, role)).toBe(false);
    } finally {
      await admin.query(`DROP DATABASE IF EXISTS ${left} WITH (FORCE)`);
      await admin.query(`DROP ROLE IF EXISTS ${role}`);
      await admin.end();
    }
  });

  it("says which role it could not drop, with PostgreSQL's detail", async () => {
    const admin = await adminClient("postgres");
    const prefix = `${TEMPORARY_ROLE_PREFIX}${randomBytes(4).toString("hex")}`;
    const role = `${prefix}_kept`;
    const db = await emptyDatabase();
    try {
      // The app may not drop a role, and PostgreSQL's detail says who may.
      const app = await db.connect("app");
      await admin.query(`CREATE ROLE ${role}`);
      const failure = await failureOf(dropTemporaryRoles(app, prefix));
      expect(failure).toBeInstanceOf(Error);
      expect((failure as Error).message).toBe(
        `The setup could not drop the role ${role}, which a stopped run of the database tests left behind: permission denied to drop role (42501). ` +
          "Only roles with the CREATEROLE attribute and the ADMIN option on the target roles may drop roles.",
      );
      expect(await exists(admin, role)).toBe(true);
    } finally {
      await db.close();
      await admin.query(`DROP ROLE IF EXISTS ${role}`);
      await admin.end();
    }
  });
});
