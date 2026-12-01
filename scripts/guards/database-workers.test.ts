// SPDX-License-Identifier: AGPL-3.0-only

// The database tests run one test file to a worker. A file holds at most 25
// connections of its own at once: its test database refuses one more
// (MOST_CONNECTIONS in apps/server/test/database.ts), and a file of races ends
// each race's connections when its test ends. Its pools come on top, of 4 in
// most files and of 10 at most. The test cluster keeps PostgreSQL's limit of
// 100 connections, 3 of them for a superuser only
// (deploy/test-database/compose.yaml, and the service in CI). With one worker
// to a core, a 16-core machine runs 15 files at once, and a file now and then
// finds no connection left. So the database project runs at most three files
// at once, as CI's 4-core runner does. Measured with pg_stat_activity, the
// busiest files hold 25, 22 and 17 at once, pools included: 64. The 25 are
// the test of that limit in apps/server/src/db/test-cluster.db.test.ts, which
// opens them on purpose. The 22 and the 17 are roles.db.test.ts and
// turns.db.test.ts. The 64 are under the 97 that the tests' roles may use,
// with room for the setup's own, the one that holds the cluster for the run,
// and a psql session or a probe. A second run on the same cluster waits for
// the first (apps/server/test/cluster.ts), so the two never need the
// connections at once.

import { describe, expect, it } from "vitest";
import config from "../../vitest.config.ts";

describe("the database tests", () => {
  it("run at most three test files at once, so their connections fit the test cluster", () => {
    const projects = config.test?.projects ?? [];
    const database = projects.find((project) => typeof project === "object" && "test" in project && project.test.name === "database");
    expect(database).toBeDefined();
    const test = (database as { test: { maxWorkers?: unknown; sequence?: { groupOrder?: unknown } } }).test;
    expect(test.maxWorkers).toBe(3);
    // Vitest runs a project with a limit of its own in a group of its own.
    expect(test.sequence?.groupOrder).toBe(1);
  });
});
