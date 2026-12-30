// SPDX-License-Identifier: AGPL-3.0-only

// The lookup functions of the login (db/README.md, the schema access). The
// app never reads a secret table: no policy and no privilege lets it. It
// reaches those rows only through these functions, which run as the owner,
// each with its search path pinned and EXECUTE for the app alone. Each takes
// a hash or an identifier and gives the columns its caller needs, of one
// row, with the identity's status. Each one that uses up a row that works
// once does it with one conditional update, so two parallel calls use it
// once. access.complete_setup is the exception: it reads its link under the
// setup links' table lock, and marks it used in its last statement, together
// with the identity it made (setup_tokens_used_with_identity). So two uses
// take the lock in turn, and the second finds the link used. The times are
// the server's clock, which the server passes in, so a test moves it. The
// set-once columns never change once they are set. The setup functions take
// the setup links' table lock, and the key check the install keys', so two
// at once come one after the other. The setup functions run at READ
// COMMITTED only (read_committed_only): at REPEATABLE READ or SERIALIZABLE
// their checks would read the snapshot from before the lock, and leave two
// live links and two first identities. A setup link made while the first
// identity never confirmed its TOTP secret replaces that identity
// (setup-new-link.db.test.ts has the whole flow and its races).

import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import * as fc from "fast-check";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CHECK_VIOLATION,
  INSUFFICIENT_PRIVILEGE,
  UNIQUE_VIOLATION,
  backendPid,
  begin,
  expectError,
  expectRefusal,
  freshDatabase,
  inTransaction,
  untilWaitingForLock,
  type IsolationLevel,
  type TestDatabase,
} from "../../../test/database.ts";
import {
  PERSONAL_IDENTITY_NUMBERS,
  addIdentity,
  addPassword,
  addTotpSecret,
  anonymously,
  deleteIdentity,
  forceDeleted,
  later,
  phcString,
  sealedSecret,
  someEmail,
  tokenHash,
} from "../../../test/identities.ts";
import { expectNoSecretsAtRest } from "../../../test/secrets.ts";

const [FIRST_NUMBER, SECOND_NUMBER] = PERSONAL_IDENTITY_NUMBERS;

/** The server's clock in these tests. */
const T0 = new Date("2090-03-15T10:00:00.000Z");

/** PostgreSQL's SQLSTATE for a foreign key that refused a row. */
const FOREIGN_KEY_VIOLATION = "23503";

/** The tables that only the lookup functions read and write. */
const SECRET_TABLES = [
  "access.attempt_counters",
  "access.install_keys",
  "access.known_devices",
  "access.login_challenges",
  "access.password_credentials",
  "access.sessions",
  "access.setup_tokens",
  "access.totp_secrets",
];

/** The first row of one call, or undefined. */
async function first<T extends object>(rows: Promise<T[]>): Promise<T | undefined> {
  return (await rows)[0];
}

describe("the setup link", () => {
  let db: TestDatabase;
  let app: Client;
  let second: Client;
  let owner: Client;
  const END = later(T0, 28 * 24 * 60);

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    second = await db.connect("app");
    owner = await db.connect("owner");
  });

  afterAll(async () => {
    await db.close();
  });

  /** Makes a setup link as the setup command does, and gives whether using it replaces the install's unfinished identity. */
  function create(hash: Buffer, at = T0, end = END): Promise<boolean | undefined> {
    return first(anonymously<{ replaces: boolean }>(app, "SELECT replaces_identity AS replaces FROM access.create_setup_token($1, $2, $3)", [hash, at, end])).then(
      (row) => row?.replaces,
    );
  }

  async function complete(client: Client, hash: Buffer, at: Date, person: string = randomUUID()): Promise<boolean | undefined> {
    const row = await first(
      anonymously<{ done: boolean }>(client, "SELECT access.complete_setup($1, $2, $3, 'Alva', 'Berg', $4, $5, $6, $7) AS done", [
        hash,
        at,
        person,
        someEmail(),
        phcString(),
        randomUUID(),
        sealedSecret(),
      ]),
    );
    return row?.done;
  }

  async function identityCount(): Promise<number> {
    return Number((await owner.query<{ count: bigint }>("SELECT count(*) AS count FROM access.identities")).rows[0]?.count);
  }

  it("refuses a link that is wrong, stopped by a newer link, or past its end, and makes nothing", async () => {
    const older = tokenHash();
    const newer = tokenHash();
    // On an empty install a link replaces no identity.
    expect(await create(older)).toBe(false);
    expect(await create(newer, later(T0, 1))).toBe(false);
    expect(await complete(app, tokenHash(), later(T0, 2))).toBe(false);
    expect(await complete(app, older, later(T0, 2))).toBe(false);
    expect(await complete(app, newer, END)).toBe(false);
    expect(await identityCount()).toBe(0);
    const stopped = await owner.query<{ superseded: boolean; used: boolean }>(
      "SELECT superseded_at IS NOT NULL AS superseded, used_at IS NOT NULL AS used FROM access.setup_tokens WHERE token_hash = $1",
      [older],
    );
    expect(stopped.rows).toEqual([{ superseded: true, used: false }]);
    await expectNoSecretsAtRest(db);
  });

  it("creates the first identity once, with its password and a pending TOTP secret, and refuses a second use, also in parallel", async () => {
    const hash = tokenHash();
    await create(hash, later(T0, 3));
    const people = [randomUUID(), randomUUID()];
    const done = await Promise.all([complete(app, hash, later(T0, 4), people[0]), complete(second, hash, later(T0, 4), people[1])]);
    expect([...done].sort()).toEqual([false, true]);
    const made = await owner.query<{ id: string; name: string; status: string; hash: string; state: string }>(`
      SELECT i.id, i.name, i.status, p.password_hash AS hash, t.state
      FROM access.identities AS i
      JOIN access.password_credentials AS p ON p.identity_id = i.id
      JOIN access.totp_secrets AS t ON t.identity_id = i.id`);
    expect(made.rows).toHaveLength(1);
    expect(people).toContain(made.rows[0]?.id);
    expect(made.rows[0]).toMatchObject({ name: "Alva Berg", status: "active", state: "pending" });
    expect(made.rows[0]?.hash).toMatch(/^\$argon2id\$v=19\$/);
    expect(await complete(app, hash, later(T0, 5))).toBe(false);
    expect(await identityCount()).toBe(1);
  });

  it("makes a link that replaces the first identity while it never confirmed its TOTP secret, and none once it did", async () => {
    const [made] = (await owner.query<{ id: string; secret: string }>("SELECT i.id, t.id AS secret FROM access.identities AS i JOIN access.totp_secrets AS t ON t.identity_id = i.id")).rows;
    const link = tokenHash();
    expect(await create(link, later(T0, 6))).toBe(true);
    const stored = await owner.query("SELECT identity_id, replaces_identity_id FROM access.setup_tokens WHERE token_hash = $1", [link]);
    expect(stored.rows).toEqual([{ identity_id: null, replaces_identity_id: made?.id }]);
    // The first right code confirms the secret.
    expect(await first(anonymously(app, "SELECT access.use_totp_step($1, $2, 1, $3) AS used", [made?.secret, made?.id, later(T0, 6)]))).toEqual({ used: true });
    await expectRefusal(create(tokenHash(), later(T0, 7)), "install_not_empty", {});
    // The link made before refuses, and changes nothing.
    await expectRefusal(complete(app, link, later(T0, 7)), "install_not_empty", {});
    expect(await identityCount()).toBe(1);
    await expectNoSecretsAtRest(db);
  });
});

describe("a setup link that replaces the first identity", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  const END = later(T0, 28 * 24 * 60);

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
  });

  afterAll(async () => {
    await db.close();
  });

  function create(hash: Buffer, at: Date): Promise<{ link_id: string; replaces_identity: boolean } | undefined> {
    return first(anonymously<{ link_id: string; replaces_identity: boolean }>(app, "SELECT link_id, replaces_identity FROM access.create_setup_token($1, $2, $3)", [hash, at, END]));
  }

  function complete(hash: Buffer, at: Date, person: string, email: string): Promise<{ done: boolean } | undefined> {
    return first(
      anonymously<{ done: boolean }>(app, "SELECT access.complete_setup($1, $2, $3, 'Alva', 'Berg', $4, $5, $6, $7) AS done", [
        hash,
        at,
        person,
        email,
        phcString(),
        randomUUID(),
        sealedSecret(),
      ]),
    );
  }

  /** The login rows of an identity: its status and address, and how many passwords, TOTP secrets and challenges it has. */
  async function rowsOf(person: string): Promise<{ status: string; email: string | null; passwords: number; secrets: number; challenges: number } | undefined> {
    const found = await owner.query<{ status: string; email: string | null; passwords: number; secrets: number; challenges: number }>(
      `SELECT i.status, i.email,
         (SELECT count(*)::int FROM access.password_credentials AS p WHERE p.identity_id = i.id) AS passwords,
         (SELECT count(*)::int FROM access.totp_secrets AS t WHERE t.identity_id = i.id) AS secrets,
         (SELECT count(*)::int FROM access.login_challenges AS c WHERE c.identity_id = i.id) AS challenges
       FROM access.identities AS i WHERE i.id = $1`,
      [person],
    );
    return found.rows[0];
  }

  it("replaces it as the app: deletes it, frees its address, and removes its password, its pending TOTP secret and its open challenges", async () => {
    const [firstLink, secondLink] = [tokenHash(), tokenHash()];
    const [old, person] = [randomUUID(), randomUUID()];
    expect(await create(firstLink, T0)).toMatchObject({ replaces_identity: false });
    expect(await complete(firstLink, later(T0, 1), old, "alva.berg@example.com")).toEqual({ done: true });
    await anonymously(app, "SELECT access.open_challenge($1, $2, 'password-email', NULL, $3, $4)", [tokenHash(), old, later(T0, 2), later(T0, 22)]);
    expect(await rowsOf(old)).toEqual({ status: "active", email: "alva.berg@example.com", passwords: 1, secrets: 1, challenges: 1 });
    const made = await create(secondLink, later(T0, 3));
    expect(made).toEqual({ link_id: expect.any(String) as unknown, replaces_identity: true });
    expect(await complete(secondLink, later(T0, 4), person, "ALVA.BERG@example.com")).toEqual({ done: true });
    expect(await rowsOf(old)).toEqual({ status: "deleted", email: null, passwords: 0, secrets: 0, challenges: 0 });
    expect(await rowsOf(person)).toEqual({ status: "active", email: "ALVA.BERG@example.com", passwords: 1, secrets: 1, challenges: 0 });
    const links = await owner.query("SELECT identity_id, replaces_identity_id FROM access.setup_tokens ORDER BY created_at");
    expect(links.rows).toEqual([
      { identity_id: old, replaces_identity_id: null },
      { identity_id: person, replaces_identity_id: old },
    ]);
    // A second use is refused, and a link to replace the new identity is made while it is unfinished too.
    expect(await complete(secondLink, later(T0, 5), randomUUID(), someEmail())).toEqual({ done: false });
    expect(await create(tokenHash(), later(T0, 6))).toMatchObject({ replaces_identity: true });
    await expectNoSecretsAtRest(db);
  });

  it("refuses to make or use a link beside an identity that no setup link made or replaced, or once the identity's secret was confirmed", async () => {
    const other = await freshDatabase();
    try {
      const otherApp = await other.connect("app");
      const otherOwner = await other.connect("owner");
      const call = <T extends object>(sql: string, params: readonly unknown[]): Promise<T | undefined> => first(anonymously<T>(otherApp, sql, params));
      const link = tokenHash();
      await call("SELECT link_id FROM access.create_setup_token($1, $2, $3)", [link, T0, END]);
      const old = randomUUID();
      await call("SELECT access.complete_setup($1, $2, $3, 'Alva', 'Berg', $4, $5, $6, $7)", [link, later(T0, 1), old, someEmail(), phcString(), randomUUID(), sealedSecret()]);
      const before = tokenHash();
      await call("SELECT link_id FROM access.create_setup_token($1, $2, $3)", [before, later(T0, 2), END]);
      // Another identity, which only the owner or a later part could add; deleted, it is still none that a setup link replaced.
      const stranger = await addIdentity(otherOwner);
      await expectRefusal(call("SELECT link_id FROM access.create_setup_token($1, $2, $3)", [tokenHash(), later(T0, 3), END]), "install_not_empty", {});
      const use = [before, later(T0, 3), randomUUID(), someEmail(), phcString(), randomUUID(), sealedSecret()];
      await expectRefusal(call("SELECT access.complete_setup($1, $2, $3, 'Alva', 'Berg', $4, $5, $6, $7)", use), "install_not_empty", {});
      await deleteIdentity(otherApp, stranger);
      await expectRefusal(call("SELECT link_id FROM access.create_setup_token($1, $2, $3)", [tokenHash(), later(T0, 4), END]), "install_not_empty", {});
      await expectRefusal(call("SELECT access.complete_setup($1, $2, $3, 'Alva', 'Berg', $4, $5, $6, $7)", use), "install_not_empty", {});
      const kept = await otherOwner.query("SELECT status FROM access.identities WHERE id = $1", [old]);
      expect(kept.rows).toEqual([{ status: "active" }]);
      await expectNoSecretsAtRest(other);
    } finally {
      await other.close();
    }
  });

  it("keeps a confirmed secret's identity, by its state or its time of confirmation", async () => {
    for (const confirmed of ["state = 'active'", "confirmed_at = $2"]) {
      const other = await freshDatabase();
      try {
        const otherApp = await other.connect("app");
        const otherOwner = await other.connect("owner");
        const call = <T extends object>(sql: string, params: readonly unknown[]): Promise<T | undefined> => first(anonymously<T>(otherApp, sql, params));
        const link = tokenHash();
        await call("SELECT link_id FROM access.create_setup_token($1, $2, $3)", [link, T0, END]);
        const old = randomUUID();
        await call("SELECT access.complete_setup($1, $2, $3, 'Alva', 'Berg', $4, $5, $6, $7)", [link, later(T0, 1), old, someEmail(), phcString(), randomUUID(), sealedSecret()]);
        const before = tokenHash();
        await call("SELECT link_id FROM access.create_setup_token($1, $2, $3)", [before, later(T0, 2), END]);
        await otherOwner.query(`UPDATE access.totp_secrets SET ${confirmed} WHERE identity_id = $1`, confirmed.includes("$2") ? [old, T0] : [old]);
        await expectRefusal(call("SELECT link_id FROM access.create_setup_token($1, $2, $3)", [tokenHash(), later(T0, 3), END]), "install_not_empty", {});
        await expectRefusal(
          call("SELECT access.complete_setup($1, $2, $3, 'Alva', 'Berg', $4, $5, $6, $7)", [before, later(T0, 3), randomUUID(), someEmail(), phcString(), randomUUID(), sealedSecret()]),
          "install_not_empty",
          {},
        );
        await expectNoSecretsAtRest(other);
      } finally {
        await other.close();
      }
    }
  });
});

describe("the table locks of the setup links and the install keys", () => {
  let db: TestDatabase;
  let first: Client;
  let second: Client;
  let observer: Client;
  let owner: Client;
  let secondPid: number;
  const END = later(T0, 28 * 24 * 60);

  beforeAll(async () => {
    db = await freshDatabase();
    first = await db.connect("app");
    second = await db.connect("app");
    observer = await db.connect("app");
    owner = await db.connect("owner");
    secondPid = await backendPid(second);
  });

  afterAll(async () => {
    await db.close();
  });

  /** What a call gave: its rows, or the error it failed with. */
  type Outcome = { readonly rows: Record<string, unknown>[] } | { readonly error: unknown };

  /**
   * Runs `sql` on two connections as the app, each in a transaction that
   * waits before its commit: the first's call ends, then the second's starts,
   * and the first commits only once the second waits for a lock or has
   * ended. Without the setup links' table lock, the second never sees what
   * the first did.
   */
  async function overlapping(sql: string, values: readonly [readonly unknown[], readonly unknown[]]): Promise<[Outcome, Outcome]> {
    const run = (client: Client, params: readonly unknown[]): Promise<Outcome> =>
      client.query<Record<string, unknown>>(sql, [...params]).then(
        (result) => ({ rows: result.rows }),
        (error: unknown) => ({ error }),
      );
    await begin(first, { channel: "rest" });
    await begin(second, { channel: "rest" });
    const firstOutcome = await run(first, values[0]);
    const secondState = { ended: false };
    const secondCall = run(second, values[1]).finally(() => {
      secondState.ended = true;
    });
    for (let attempt = 0; attempt < 1000 && !secondState.ended; attempt += 1) {
      const found = await observer.query<{ waiting: boolean }>(
        "SELECT wait_event_type IS NOT DISTINCT FROM 'Lock' AS waiting FROM pg_catalog.pg_stat_activity WHERE pid = $1",
        [secondPid],
      );
      if (found.rows[0]?.waiting === true) {
        break;
      }
      await delay(10);
    }
    // COMMIT ends a failed transaction too, with a rollback.
    await first.query("COMMIT");
    const secondOutcome = await secondCall;
    await second.query("COMMIT");
    return [firstOutcome, secondOutcome];
  }

  /** The hashes of the live setup links. */
  async function liveLinks(): Promise<Buffer[]> {
    const found = await owner.query<{ token_hash: Buffer }>("SELECT token_hash FROM access.setup_tokens WHERE used_at IS NULL AND superseded_at IS NULL");
    return found.rows.map((row) => row.token_hash);
  }

  async function identityCount(): Promise<number> {
    return (await owner.query("SELECT 1 FROM access.identities")).rowCount ?? 0;
  }

  it("stores one key id's check value when two first starts with two key ids run at once, and the second gets the first's", async () => {
    const [one, two] = [randomBytes(44), randomBytes(44)];
    const kept = await overlapping("SELECT kept_key_id, kept FROM access.install_key($1, $2)", [
      [1, one],
      [2, two],
    ]);
    expect(kept).toEqual([{ rows: [{ kept_key_id: 1, kept: one }] }, { rows: [{ kept_key_id: 1, kept: one }] }]);
    expect((await owner.query("SELECT key_id FROM access.install_keys")).rows).toEqual([{ key_id: 1 }]);
  });

  it("leaves one live link when two setup commands make links at once", async () => {
    const [older, newer] = [tokenHash(), tokenHash()];
    const made = await overlapping("SELECT access.create_setup_token($1, $2, $3) IS NOT NULL AS made", [
      [older, T0, END],
      [newer, later(T0, 1), END],
    ]);
    expect(made).toEqual([{ rows: [{ made: true }] }, { rows: [{ made: true }] }]);
    expect(await liveLinks()).toEqual([newer]);
  });

  it("makes one identity when two live links are used at once, and the other gets install-not-empty", async () => {
    const links = [tokenHash(), tokenHash()];
    // Two live links, as only the owner or a race could leave them.
    for (const link of links) {
      await owner.query("INSERT INTO access.setup_tokens (token_hash, created_at, expires_at) VALUES ($1, $2, $3)", [link, T0, END]);
    }
    const use = (link: Buffer | undefined): unknown[] => [link, later(T0, 2), randomUUID(), someEmail(), phcString(), randomUUID(), sealedSecret()];
    const [done, refused] = await overlapping("SELECT access.complete_setup($1, $2, $3, 'Alva', 'Berg', $4, $5, $6, $7) AS done", [use(links[0]), use(links[1])]);
    expect(done).toEqual({ rows: [{ done: true }] });
    expect("error" in refused).toBe(true);
    await expectRefusal(Promise.reject("error" in refused ? (refused.error as Error) : new Error("The second use made an identity.")), "install_not_empty", {});
    expect(await identityCount()).toBe(1);
  });
});

describe("the isolation level of the setup functions", () => {
  const END = later(T0, 28 * 24 * 60);
  const SNAPSHOT_LEVELS = ["repeatable read", "serializable"] as const satisfies readonly IsolationLevel[];
  const CREATE = "SELECT link_id FROM access.create_setup_token($1, $2, $3)";
  const COMPLETE = "SELECT access.complete_setup($1, $2, $3, 'Alva', 'Berg', $4, $5, $6, $7) AS done";

  /** The input of a link's use at `at`. */
  function use(link: Buffer, at: Date): unknown[] {
    return [link, at, randomUUID(), someEmail(), phcString(), randomUUID(), sealedSecret()];
  }

  /** An empty install of its own, with two connections as the app and one as the owner. */
  async function install(): Promise<{ db: TestDatabase; app: Client; other: Client; owner: Client }> {
    const db = await freshDatabase();
    return { db, app: await db.connect("app"), other: await db.connect("app"), owner: await db.connect("owner") };
  }

  async function liveLinks(owner: Client): Promise<Buffer[]> {
    const found = await owner.query<{ token_hash: Buffer }>("SELECT token_hash FROM access.setup_tokens WHERE used_at IS NULL AND superseded_at IS NULL");
    return found.rows.map((row) => row.token_hash);
  }

  async function identityCount(owner: Client): Promise<number> {
    return (await owner.query("SELECT 1 FROM access.identities")).rowCount ?? 0;
  }

  it("refuses to make or use a setup link at REPEATABLE READ and SERIALIZABLE, with the level, and changes nothing", async () => {
    const { db, app, owner } = await install();
    try {
      const at = (isolation: IsolationLevel, sql: string, params: readonly unknown[]): Promise<unknown> =>
        inTransaction(app, { channel: "rest", isolation }, () => app.query(sql, [...params]));
      const link = tokenHash();
      await anonymously(app, CREATE, [link, T0, END]);
      for (const isolation of SNAPSHOT_LEVELS) {
        await expectRefusal(at(isolation, CREATE, [tokenHash(), later(T0, 1), END]), "read_committed_only", { isolation });
        await expectRefusal(at(isolation, COMPLETE, use(link, later(T0, 1))), "read_committed_only", { isolation });
      }
      expect(await liveLinks(owner)).toEqual([link]);
      expect(await identityCount(owner)).toBe(0);
      // READ UNCOMMITTED is READ COMMITTED in PostgreSQL, and both functions work at it.
      const newer = tokenHash();
      await at("read uncommitted", CREATE, [newer, later(T0, 2), END]);
      expect(await liveLinks(owner)).toEqual([newer]);
      await at("read uncommitted", COMPLETE, use(newer, later(T0, 3)));
      expect(await identityCount(owner)).toBe(1);
      await expectNoSecretsAtRest(db);
    } finally {
      await db.close();
    }
  });

  it.each(SNAPSHOT_LEVELS)(
    "leaves no second live link and no second first identity when a transaction at %s took its snapshot before the other's call",
    async (isolation) => {
      const { db, app, other, owner } = await install();
      try {
        /** Runs `sql` in a transaction at the level whose snapshot was taken before `meanwhile` committed, and commits it. */
        async function afterSnapshot(meanwhile: () => Promise<unknown>, sql: string, params: readonly unknown[]): Promise<void> {
          await begin(app, { channel: "rest", isolation });
          try {
            await app.query("SELECT 1");
            await meanwhile();
            await expectRefusal(app.query(sql, [...params]), "read_committed_only", { isolation });
          } finally {
            // COMMIT ends a failed transaction too, with a rollback.
            await app.query("COMMIT");
          }
        }
        const [made, late] = [tokenHash(), tokenHash()];
        await afterSnapshot(() => anonymously(other, CREATE, [made, T0, END]), CREATE, [late, later(T0, 1), END]);
        expect(await liveLinks(owner)).toEqual([made]);
        // A second live link, as only the owner could leave it now.
        await owner.query("INSERT INTO access.setup_tokens (token_hash, created_at, expires_at) VALUES ($1, $2, $3)", [late, T0, END]);
        await afterSnapshot(
          async () => {
            expect(await first(anonymously(other, COMPLETE, use(made, later(T0, 2))))).toEqual({ done: true });
          },
          COMPLETE,
          use(late, later(T0, 2)),
        );
        expect(await identityCount(owner)).toBe(1);
        await expectNoSecretsAtRest(db);
      } finally {
        await db.close();
      }
    },
  );
});

describe("the lookup functions", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Connections of their own as the app, for the parallel calls. */
  const parallel: Client[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    for (let count = 0; count < 7; count += 1) {
      parallel.push(await db.connect("app"));
    }
  });

  afterAll(async () => {
    await db.close();
  });

  /** Runs one call on each of the first `count` parallel connections at once, each in its own transaction. */
  function atOnce<T>(count: number, call: (client: Client) => Promise<T>): Promise<T[]> {
    return Promise.all(parallel.slice(0, count).map(call));
  }

  it("lets the app read and write no secret table directly, and a reader neither the tables nor the functions", async () => {
    for (const table of SECRET_TABLES) {
      await expectError(app.query(`SELECT * FROM ${table}`), INSUFFICIENT_PRIVILEGE, /permission denied for table/);
      await expectError(app.query(`INSERT INTO ${table} DEFAULT VALUES`), INSUFFICIENT_PRIVILEGE, /permission denied for table/);
      await expectError(app.query(`DELETE FROM ${table}`), INSUFFICIENT_PRIVILEGE, /permission denied for table/);
    }
    // A reader may use the schema access, for its company tables there, and still runs no lookup function and reads no identity.
    const reader = await db.connect("readerA");
    await expectError(reader.query("SELECT * FROM access.find_login('x')"), INSUFFICIENT_PRIVILEGE, /permission denied for function find_login/);
    await expectError(reader.query("SELECT * FROM access.active_membership()"), INSUFFICIENT_PRIVILEGE, /permission denied for function active_membership/);
    await expectError(reader.query("SELECT * FROM access.identities"), INSUFFICIENT_PRIVILEGE, /permission denied for table identities/);
  });

  describe("signing in", () => {
    function find(identifier: string) {
      return anonymously(app, "SELECT * FROM access.find_login($1)", [identifier]);
    }

    it("finds a login by the e-mail in any case or by the personnummer, with the identity's status, and nothing by another identifier", async () => {
      const person = await addIdentity(owner, { email: "Dag.Ström@example.com", personalIdentityNumber: FIRST_NUMBER, twoStep: "every_login" });
      const hash = await addPassword(owner, person);
      const login = { identity_id: person, status: "active", two_step: "every_login", password_hash: hash };
      expect(await find("dag.STRÖM@example.com")).toEqual([login]);
      expect(await find(FIRST_NUMBER)).toEqual([login]);
      expect(await find("dag.strom@example.com")).toEqual([]);
      expect(await find(someEmail())).toEqual([]);
      expect(await find(SECOND_NUMBER)).toEqual([]);
      expect(await find("")).toEqual([]);
      const bare = await addIdentity(owner, { email: "Eva.Ek@example.com" });
      expect(await find("eva.ek@example.com")).toEqual([{ identity_id: bare, status: "active", two_step: "new_device_90_days", password_hash: null }]);
      // A deleted identity holds neither its address nor its number, so nothing finds it.
      await deleteIdentity(app, person);
      expect(await find("dag.ström@example.com")).toEqual([]);
      expect(await find(FIRST_NUMBER)).toEqual([]);
    });

    function open(hash: Buffer, person: string, device: Buffer | null = null, at = T0, end = later(T0, 20)): Promise<string | null | undefined> {
      return first(
        anonymously<{ id: string | null }>(app, "SELECT access.open_challenge($1, $2, 'password-email', $3, $4, $5) AS id", [hash, person, device, at, end]),
      ).then((row) => row?.id);
    }

    function challengeOf(hash: Buffer, at = T0) {
      return anonymously(app, "SELECT * FROM access.challenge_by_token($1, $2)", [hash, at]);
    }

    function claim(client: Client, challenge: string, at = T0): Promise<number | null | undefined> {
      return client.query<{ attempt: number | null }>("SELECT access.claim_attempt($1, $2) AS attempt", [challenge, at]).then((found) => found.rows[0]?.attempt);
    }

    function use(client: Client, challenge: string, at = T0): Promise<boolean | undefined> {
      return client.query<{ used: boolean }>("SELECT access.use_challenge($1, $2) AS used", [challenge, at]).then((found) => found.rows[0]?.used);
    }

    async function secretOf(id: string): Promise<Buffer | undefined> {
      return (await owner.query<{ secret: Buffer }>("SELECT secret FROM access.totp_secrets WHERE id = $1", [id])).rows[0]?.secret;
    }

    it("opens a login challenge only for an active identity, and finds a live one by its hash, with the person's TOTP secret", async () => {
      const person = await addIdentity(owner);
      const pending = await addTotpSecret(owner, person, "pending");
      const hash = tokenHash();
      const device = tokenHash();
      const id = await open(hash, person, device);
      // A challenge that serves no authorization request names none (bankid-oidc-tables.db.test.ts and compatible-request-sign-in.db.test.ts have ones that do).
      const live = {
        challenge_id: id,
        identity_id: person,
        status: "active",
        method: "password-email",
        device_hash: device,
        wrong_attempts: 0,
        oauth_request_id: null,
        compatible_request_id: null,
      };
      expect(await challengeOf(hash)).toEqual([{ ...live, totp_secret_id: pending, totp_secret: await secretOf(pending), totp_state: "pending", totp_last_used_step: null }]);
      // The active secret comes before the pending one.
      const active = await addTotpSecret(owner, person, "active");
      expect(await challengeOf(hash)).toEqual([{ ...live, totp_secret_id: active, totp_secret: await secretOf(active), totp_state: "active", totp_last_used_step: null }]);
      // Nothing by a wrong hash, and nothing once its end has come.
      expect(await challengeOf(tokenHash())).toEqual([]);
      expect(await challengeOf(hash, later(T0, 20))).toEqual([]);
      // A person without a TOTP secret, and one who is deleted.
      const without = await addIdentity(owner);
      const bare = tokenHash();
      await open(bare, without);
      expect(await challengeOf(bare)).toEqual([
        { ...live, challenge_id: expect.any(String) as unknown, identity_id: without, device_hash: null, totp_secret_id: null, totp_secret: null, totp_state: null, totp_last_used_step: null },
      ]);
      await deleteIdentity(app, without);
      expect(await open(tokenHash(), without)).toBeNull();
      expect(await open(tokenHash(), randomUUID())).toBeNull();
    });

    it("claims five attempts in all, also from seven parallel calls, and then the challenge has ended", async () => {
      const person = await addIdentity(owner);
      const hash = tokenHash();
      const id = (await open(hash, person)) ?? "";
      const claims = await atOnce(7, (client) => claim(client, id));
      expect(claims.filter((attempt) => attempt !== null).sort()).toEqual([1, 2, 3, 4, 5]);
      expect(claims.filter((attempt) => attempt === null)).toHaveLength(2);
      expect(await challengeOf(hash)).toEqual([]);
      expect(await claim(app, id)).toBeNull();
    });

    it("uses a challenge once, from two parallel calls too, only after a claim and before its end, and gives the claimed attempt back", async () => {
      const person = await addIdentity(owner);
      const hash = tokenHash();
      const id = (await open(hash, person)) ?? "";
      expect(await use(app, id)).toBe(false);
      expect(await claim(app, id)).toBe(1);
      expect(await claim(app, id)).toBe(2);
      const used = await atOnce(2, (client) => use(client, id, later(T0, 1)));
      expect([...used].sort()).toEqual([false, true]);
      const row = await owner.query<{ wrong_attempts: number; used_at: Date }>("SELECT wrong_attempts, used_at FROM access.login_challenges WHERE id = $1", [id]);
      expect(row.rows).toEqual([{ wrong_attempts: 1, used_at: later(T0, 1) }]);
      expect(await challengeOf(hash, later(T0, 1))).toEqual([]);
      expect(await claim(app, id, later(T0, 1))).toBeNull();
      // Past its end, no attempt is claimed and nothing is used.
      const ended = (await open(tokenHash(), person)) ?? "";
      expect(await claim(app, ended, later(T0, 20))).toBeNull();
      expect(await claim(app, ended, later(T0, 19))).toBe(1);
      expect(await use(app, ended, later(T0, 20))).toBe(false);
    });

    function step(client: Client, secret: string, person: string, number: number, at = T0): Promise<boolean | undefined> {
      return client.query<{ used: boolean }>("SELECT access.use_totp_step($1, $2, $3, $4) AS used", [secret, person, number, at]).then((found) => found.rows[0]?.used);
    }

    it("uses a TOTP step once, also from two parallel calls, and a right step makes a pending secret active", async () => {
      const person = await addIdentity(owner);
      const pending = await addTotpSecret(owner, person, "pending");
      expect(await step(app, pending, person, 100)).toBe(true);
      const row = await owner.query<{ state: string; last_used_step: bigint; confirmed_at: Date }>(
        "SELECT state, last_used_step, confirmed_at FROM access.totp_secrets WHERE id = $1",
        [pending],
      );
      expect(row.rows).toEqual([{ state: "active", last_used_step: 100n, confirmed_at: T0 }]);
      expect(await step(app, pending, person, 100)).toBe(false);
      expect(await step(app, pending, person, 99)).toBe(false);
      const used = await atOnce(2, (client) => step(client, pending, person, 101));
      expect([...used].sort()).toEqual([false, true]);
      // Not for another person, and not a pending secret while the person has an active one.
      const other = await addIdentity(owner);
      expect(await step(app, pending, other, 102)).toBe(false);
      const waiting = await addTotpSecret(owner, person, "pending");
      expect(await step(app, waiting, person, 103)).toBe(false);
      expect(await step(app, randomUUID(), person, 104)).toBe(false);
      expect(await step(app, pending, person, 105)).toBe(true);
    });

    function count(client: Client, subject: string, at: Date, kind = "password") {
      return first(anonymously(client, "SELECT * FROM access.count_failure($1, $2, '1 hour', $3)", [subject, kind, at]));
    }

    /** A subject's counter of one kind, or none, as the owner reads it: the app has no read of a counter but a count. */
    async function counter(subject: string, kind = "password"): Promise<Record<string, unknown>[]> {
      const found = await owner.query<Record<string, unknown>>(
        "SELECT failures, window_started_at, last_failure_at, locked_until FROM access.attempt_counters WHERE subject = $1 AND kind = $2",
        [subject, kind],
      );
      return found.rows;
    }

    /** The counter before a subject's first failure of a kind: nothing. */
    const NOTHING_BEFORE = { before_failures: null, before_window_started_at: null, before_last_failure_at: null, before_locked_until: null };

    function giveBack(client: Client, subject: string, kind = "password") {
      return anonymously(client, "SELECT access.give_back_failure($1, $2)", [subject, kind]);
    }

    it("gives each count the counter as it was just before, also to parallel calls, so each sees the counts before its own", async () => {
      const subject = randomUUID();
      const [many, one] = await Promise.all([atOnce(7, (client) => count(client, subject, T0)), count(app, subject, T0)]);
      const counts = [...many, one];
      // The counts come one after another under the row's lock: each sees the one before it.
      const seen = counts.map((row) => [row?.["before_failures"] ?? 0, row?.["failures"]]).sort((a, b) => Number(a[0]) - Number(b[0]));
      expect(seen).toEqual(Array.from({ length: 8 }, (_, before) => [before, before + 1]));
      await anonymously(app, "SELECT access.lock_attempts($1, 'password', $2)", [subject, later(T0, 30)]);
      expect(await count(app, subject, later(T0, 1))).toEqual({
        failures: 9,
        window_started_at: T0,
        last_failure_at: later(T0, 1),
        locked_until: later(T0, 30),
        before_failures: 8,
        before_window_started_at: T0,
        before_last_failure_at: T0,
        before_locked_until: later(T0, 30),
      });
    });

    it("gives a failure back that was counted before its check, and forgets the counter when it was the only one", async () => {
      const subject = randomUUID();
      await count(app, subject, T0);
      await count(app, subject, later(T0, 1));
      await count(app, subject, later(T0, 2), "totp");
      await giveBack(app, subject);
      expect(await counter(subject)).toEqual([{ failures: 1, window_started_at: T0, last_failure_at: later(T0, 1), locked_until: null }]);
      // Of two parallel give-backs, each gives one back: the second finds the first's counter, and the last forgets it.
      await count(app, subject, later(T0, 3));
      await atOnce(2, (client) => giveBack(client, subject));
      expect(await counter(subject)).toEqual([]);
      // Each kind on its own, and nothing for a subject without a counter.
      expect(await counter(subject, "totp")).toMatchObject([{ failures: 1 }]);
      await giveBack(app, subject);
      await giveBack(app, randomUUID());
      expect(await counter(subject)).toEqual([]);
    });

    it("with the count it gives back, puts the last failure's time back as it was before it, unless a count came after it", async () => {
      const subject = randomUUID();
      await count(app, subject, T0);
      const right = await count(app, subject, later(T0, 5));
      // A right attempt's count: its time is no last failure, so the counter's last failure is the first's again.
      await anonymously(app, "SELECT access.give_back_failure($1, 'password', $2, $3, $4)", [subject, right?.["failures"], right?.["last_failure_at"], right?.["before_last_failure_at"]]);
      expect(await counter(subject)).toEqual([{ failures: 1, window_started_at: T0, last_failure_at: T0, locked_until: null }]);
      // A failure that came after the right one's count keeps its own time when the right one gives its count back.
      const second = await count(app, subject, later(T0, 6));
      await count(app, subject, later(T0, 7));
      await anonymously(app, "SELECT access.give_back_failure($1, 'password', $2, $3, $4)", [subject, second?.["failures"], second?.["last_failure_at"], second?.["before_last_failure_at"]]);
      expect(await counter(subject)).toEqual([{ failures: 2, window_started_at: T0, last_failure_at: later(T0, 7), locked_until: null }]);
      // The first count of a window has no time before it: the counter goes, as with two arguments.
      const lone = randomUUID();
      const only = await count(app, lone, T0);
      await anonymously(app, "SELECT access.give_back_failure($1, 'password', $2, $3, $4)", [lone, only?.["failures"], only?.["last_failure_at"], only?.["before_last_failure_at"]]);
      expect(await counter(lone)).toEqual([]);
    });

    function formOf(identifier: string): Promise<string | undefined> {
      return first(anonymously<{ form: string }>(app, "SELECT access.identifier_form($1) AS form", [identifier])).then((row) => row?.form);
    }

    it("gives the form of an identifier that find_login matches on: an e-mail address folded as the unique index folds it, a personnummer as it is", async () => {
      expect(await formOf("Dag.STRÖM@Example.com")).toBe("dag.ström@example.com");
      // casefold() folds more than lower case does: the long s, the sharp s and the ligatures.
      expect(await formOf("ſven.ek@example.com")).toBe("sven.ek@example.com");
      expect(await formOf("Straße@example.com")).toBe("strasse@example.com");
      expect(await formOf("ﬁa.ﬆrand@example.com")).toBe("fia.strand@example.com");
      expect(await formOf(FIRST_NUMBER)).toBe(FIRST_NUMBER);
      // Every spelling that the form gives one form for finds the same identity.
      const person = await addIdentity(owner, { email: "Sven.Strasse@example.com" });
      for (const spelling of ["ſven.ſtraße@example.com", "SVEN.STRASSE@EXAMPLE.COM"]) {
        expect(await formOf(spelling)).toBe(await formOf("Sven.Strasse@example.com"));
        expect(await anonymously(app, "SELECT identity_id FROM access.find_login($1)", [spelling])).toEqual([{ identity_id: person }]);
      }
    });

    it("gives a letter and its capitals in NFC one form, for every code point but the dotless i", async () => {
      // The server writes an address in NFC. The capital of ΐ in NFC is Ϊ and an acute, whose fold is not the fold
      // of ΐ as text, though both are the same letters: the form must be normalised after the fold too.
      expect(await formOf("\u03aa\u0301RENE@EXAMPLE.COM")).toBe(await formOf("\u0390rene@example.com"));
      expect(await formOf("A\u030asa@example.com")).toBe(await formOf("åsa@example.com"));
      // Standard case folding keeps the dotless i apart from I on purpose, and nothing else splits.
      const split = await anonymously<{ c: number }>(
        app,
        `SELECT c FROM generate_series(65, 131071) AS c
         WHERE c NOT BETWEEN 55296 AND 57343
           AND access.identifier_form(chr(c)) IS DISTINCT FROM access.identifier_form(normalize(upper(chr(c) COLLATE pg_catalog.pg_unicode_fast), NFC))`,
      );
      expect(split).toEqual([{ c: 0x131 }]);
    });

    it("gives two spellings one form exactly when find_login finds the one's identity by the other", async () => {
      // Letters that casefold() and lower case fold in different ways: the long s, the sharp s, the ligatures, the sigmas and the Kelvin sign.
      // And ΐ, in NFC, in its capitals in NFC, and decomposed: one letter in canonical terms.
      const letters = ["a", "A", "s", "S", "ss", "ſ", "ß", "fi", "ﬁ", "st", "ﬆ", "σ", "ς", "Σ", "k", "K", String.fromCodePoint(0x212a), "\u0390", "\u03aa\u0301", "\u03b9\u0308\u0301"];
      const spelling = fc.array(fc.constantFrom(...letters), { minLength: 1, maxLength: 4 }).map((parts) => parts.join(""));
      // An identity's own address holds none of the letters whose case fold is not their lower case (migration 0009,
      // the owner's rule of 2026-11-09): ſ, ß, ﬁ, ﬆ and ς are only tried.
      const storable = fc
        .array(fc.constantFrom(...letters.filter((letter) => !["ſ", "ß", "ﬁ", "ﬆ", "ς"].includes(letter))), { minLength: 1, maxLength: 4 })
        .map((parts) => parts.join(""));
      let run = 0;
      await fc.assert(
        fc.property(storable, spelling, async (stored, tried) => {
          run += 1;
          const email = `${stored}.${String(run)}@example.com`;
          const other = `${tried}.${String(run)}@example.com`;
          const person = await addIdentity(owner, { email });
          const found = await anonymously<{ identity_id: string }>(app, "SELECT identity_id FROM access.find_login($1)", [other]);
          expect(found.length > 0 && found[0]?.identity_id === person).toBe((await formOf(other)) === (await formOf(email)));
        }),
        { numRuns: 40 },
      );
    });

    it("counts failures in a window, also from ten parallel calls, starts a new window once it has passed, and locks and clears", async () => {
      const subject = randomUUID();
      expect(await counter(subject)).toEqual([]);
      expect(await count(app, subject, T0)).toEqual({ failures: 1, window_started_at: T0, last_failure_at: T0, locked_until: null, ...NOTHING_BEFORE });
      await Promise.all([atOnce(7, (client) => count(client, subject, later(T0, 1))), count(app, subject, later(T0, 1)), count(owner, subject, later(T0, 1))]);
      expect(await counter(subject)).toEqual([{ failures: 10, window_started_at: T0, last_failure_at: later(T0, 1), locked_until: null }]);
      // The window is the hour from its first failure.
      expect(await count(app, subject, later(T0, 59))).toMatchObject({ failures: 11, window_started_at: T0 });
      expect(await count(app, subject, later(T0, 60))).toEqual({
        failures: 1,
        window_started_at: later(T0, 60),
        last_failure_at: later(T0, 60),
        locked_until: null,
        before_failures: 11,
        before_window_started_at: T0,
        before_last_failure_at: later(T0, 59),
        before_locked_until: null,
      });
      // Each kind counts on its own, and an identifier that names no identity is counted by its HMAC.
      expect(await count(app, subject, later(T0, 61), "totp")).toMatchObject({ failures: 1 });
      const unknown = `hmac:1:${randomBytes(32).toString("hex")}`;
      expect(await count(app, unknown, later(T0, 61))).toMatchObject({ failures: 1 });
      // A lock lasts until its end, and a shorter lock never shortens it.
      await anonymously(app, "SELECT access.lock_attempts($1, 'password', $2)", [subject, later(T0, 75)]);
      await anonymously(app, "SELECT access.lock_attempts($1, 'password', $2)", [subject, later(T0, 70)]);
      expect(await counter(subject)).toEqual([{ failures: 1, window_started_at: later(T0, 60), last_failure_at: later(T0, 60), locked_until: later(T0, 75) }]);
      expect(await count(app, subject, later(T0, 61))).toMatchObject({ failures: 2, locked_until: later(T0, 75) });
      await anonymously(app, "SELECT access.clear_attempts($1, 'password')", [subject]);
      expect(await counter(subject)).toEqual([]);
      expect(await counter(subject, "totp")).toHaveLength(1);
      // Only a subject of the two forms, and a known kind.
      await expectError(count(app, "nobody@example.com", T0), CHECK_VIOLATION, /attempt_counters_subject_form/);
      await expectError(count(app, `hmac:1:${randomBytes(31).toString("hex")}`, T0), CHECK_VIOLATION, /attempt_counters_subject_form/);
      await expectError(count(app, subject, T0, "pin"), CHECK_VIOLATION, /attempt_counters_kind_known/);
    });

    // An identity has two identifier forms, its e-mail address and its
    // personnummer, and each is counted under its HMAC (plan 2.20). Such a
    // counter keeps the identity that its form named at the latest count, so
    // the identity's deletion erases it; one of an identity's own id names
    // none, since its subject is the identity.
    it("keeps the identity that a counter's identifier form names, from its latest count, and none for a counter of an identity's own id", async () => {
      const person = await addIdentity(owner);
      const form = `hmac:1:${randomBytes(32).toString("hex")}`;
      const identityOf = async (subject: string): Promise<unknown[]> =>
        (await owner.query<{ identity_id: string | null }>("SELECT identity_id FROM access.attempt_counters WHERE subject = $1 AND kind = 'password'", [subject])).rows;
      const countFor = (subject: string, who: string | null, at: Date): Promise<Record<string, unknown> | undefined> =>
        first(anonymously(app, "SELECT * FROM access.count_failure($1, 'password', '1 hour', $2, $3)", [subject, at, who]));
      expect(await countFor(form, person, T0)).toMatchObject({ failures: 1 });
      expect(await identityOf(form)).toEqual([{ identity_id: person }]);
      // A later count of the same form names the identity it names then: none, once no identity has the address.
      expect(await countFor(form, null, later(T0, 1))).toMatchObject({ failures: 2 });
      expect(await identityOf(form)).toEqual([{ identity_id: null }]);
      const other = await addIdentity(owner);
      expect(await countFor(form, other, later(T0, 2))).toMatchObject({ failures: 3 });
      expect(await identityOf(form)).toEqual([{ identity_id: other }]);
      // The four arguments of before count with none.
      expect(await count(app, form, later(T0, 3))).toMatchObject({ failures: 4 });
      expect(await identityOf(form)).toEqual([{ identity_id: null }]);
      // A counter of an identity's own id takes no identity, and one of an identity that does not exist is refused.
      await expectError(countFor(person, person, T0), CHECK_VIOLATION, /attempt_counters_identity_of_form/);
      await expectError(countFor(`hmac:1:${randomBytes(32).toString("hex")}`, randomUUID(), T0), FOREIGN_KEY_VIOLATION, /attempt_counters_identity_id_fkey/);
    });

    /** A sign-in on a device, as access.remember_device keeps it: by default with a right TOTP code, in Chrome on Windows. */
    interface OnDevice {
      readonly browser?: string;
      readonly platform?: string;
      readonly totp?: boolean;
    }

    const REMEMBER = "SELECT device_id, made FROM access.remember_device($1, $2, $3, $4, $5, $6)";

    /** The device's id and whether the call made it, or undefined when the identity is not active. */
    function remember(person: string, hash: Buffer, at: Date, on: OnDevice = {}, client = app): Promise<{ readonly device_id: string; readonly made: boolean } | undefined> {
      return first(anonymously(client, REMEMBER, [person, hash, on.browser ?? "chrome", on.platform ?? "windows", on.totp ?? true, at]));
    }

    function known(person: string, hash: Buffer) {
      return anonymously(app, "SELECT * FROM access.known_device($1, $2)", [person, hash]);
    }

    /** The device's row, as only the owner reads it. */
    async function deviceRow(id: string | undefined) {
      return (await owner.query("SELECT browser, platform, last_totp_at, last_used_at, created_at FROM access.known_devices WHERE id = $1", [id])).rows[0] as unknown;
    }

    it("knows a device by the person and its hash, with the identity's status, and remembers each TOTP step on it", async () => {
      const person = await addIdentity(owner);
      const hash = tokenHash();
      const made = await remember(person, hash, T0);
      const id = made?.device_id;
      expect(made).toEqual({ device_id: expect.stringMatching(/^[0-9a-f-]{36}$/) as unknown, made: true });
      expect(await known(person, hash)).toEqual([{ device_id: id, status: "active", last_totp_at: T0 }]);
      expect(await remember(person, hash, later(T0, 5))).toEqual({ device_id: id, made: false });
      expect(await remember(person, hash, later(T0, 4))).toEqual({ device_id: id, made: false });
      expect(await known(person, hash)).toEqual([{ device_id: id, status: "active", last_totp_at: later(T0, 5) }]);
      expect(await known(person, tokenHash())).toEqual([]);
      // One browser, two people: each knows the device on its own.
      const other = await addIdentity(owner);
      expect(await known(other, hash)).toEqual([]);
      const theirs = await remember(other, hash, T0);
      expect(theirs?.made).toBe(true);
      expect(theirs?.device_id).not.toBe(id);
      expect(await known(other, hash)).toEqual([{ device_id: theirs?.device_id, status: "active", last_totp_at: T0 }]);
      // The deletion of an identity erases its devices (identity-deletion.db.test.ts), and none is remembered after it.
      await deleteIdentity(app, other);
      expect(await known(other, hash)).toEqual([]);
      expect(await remember(other, tokenHash(), T0)).toBeUndefined();
      expect(await remember(randomUUID(), tokenHash(), T0)).toBeUndefined();
      // A device that outlived its identity's deletion, which the erasure never leaves, gives the status, and the server refuses it.
      const kept = await addIdentity(owner);
      const keptDevice = await remember(kept, hash, T0);
      await forceDeleted(db, kept);
      expect(await known(kept, hash)).toEqual([{ device_id: keptDevice?.device_id, status: "deleted", last_totp_at: T0 }]);
      expect(await remember(kept, hash, later(T0, 1))).toBeUndefined();
    });

    it("keeps the browser, the platform and the latest use of each sign-in on a device, and moves the time of the last code only with a code", async () => {
      const person = await addIdentity(owner);
      const hash = tokenHash();
      // A sign-in with no code, as with BankID or a linked account, makes a device that no code has passed on.
      const id = (await remember(person, hash, T0, { browser: "unknown", platform: "mac", totp: false }))?.device_id;
      expect(await known(person, hash)).toEqual([{ device_id: id, status: "active", last_totp_at: null }]);
      expect(await deviceRow(id)).toEqual({ browser: "unknown", platform: "mac", last_totp_at: null, last_used_at: T0, created_at: T0 });
      expect(await remember(person, hash, later(T0, 10), { browser: "safari", platform: "ipad", totp: true })).toEqual({ device_id: id, made: false });
      expect(await deviceRow(id)).toEqual({ browser: "safari", platform: "ipad", last_totp_at: later(T0, 10), last_used_at: later(T0, 10), created_at: T0 });
      await remember(person, hash, later(T0, 20), { browser: "edge", platform: "linux", totp: false });
      expect(await deviceRow(id)).toEqual({ browser: "edge", platform: "linux", last_totp_at: later(T0, 10), last_used_at: later(T0, 20), created_at: T0 });
      // A server whose clock is behind moves neither time back.
      await remember(person, hash, later(T0, 5), { totp: true });
      expect(await deviceRow(id)).toMatchObject({ last_totp_at: later(T0, 10), last_used_at: later(T0, 20) });
    });

    it("makes one device of two sign-ins at once on a token that the person has none for, and says so to one of them", async () => {
      const person = await addIdentity(owner);
      const hash = tokenHash();
      const both = await atOnce(2, (client) => remember(person, hash, T0, {}, client));
      expect(new Set(both.map((each) => each?.device_id)).size).toBe(1);
      expect(both.map((each) => each?.made).sort()).toEqual([false, true]);
    });

    it("waits for a removal of the device, and then knows none; and a removal waits for the sign-in that reads it", async () => {
      const person = await addIdentity(owner);
      const hash = tokenHash();
      const id = (await remember(person, hash, T0))?.device_id;
      const [reader] = parallel;
      if (reader === undefined) {
        throw new Error("The parallel connections are not open.");
      }
      const READ = "SELECT device_id FROM access.known_device($1, $2)";
      // The sign-in reads the device first: the removal waits until the sign-in has committed its session, and then takes the device off it.
      const remover = await db.connect("owner");
      try {
        const [readerPid, removerPid] = [await backendPid(reader), await backendPid(remover)];
        await begin(reader, { channel: "rest" });
        expect((await reader.query(READ, [person, hash])).rows).toEqual([{ device_id: id }]);
        await remover.query("BEGIN");
        const removal = remover.query("DELETE FROM access.known_devices WHERE id = $1", [id]);
        await untilWaitingForLock(owner, removerPid);
        const session = await reader.query<{ id: string }>("SELECT access.open_session($1, $2, 'password-email', 'totp', $3, $4) AS id", [tokenHash(), person, id, T0]);
        expect(session.rows[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
        await reader.query("COMMIT");
        expect((await removal).rowCount).toBe(1);
        // The removal came first now, and has not committed: the next sign-in waits for it, and finds no device.
        await begin(reader, { channel: "rest" });
        const reading = reader.query(READ, [person, hash]);
        await untilWaitingForLock(app, readerPid);
        await remover.query("COMMIT");
        expect((await reading).rows).toEqual([]);
        await reader.query("COMMIT");
      } finally {
        await remover.end();
      }
    });

    // The device cookie's hash and the session cookie's never leave their tables. A login challenge, and a login request of a linked
    // account, give the device's hash that they kept themselves, to the browser that holds their own secret.
    it("gives the app no hash of a device or a session: no function of the app's that reads the two tables answers bytes", async () => {
      const found = await owner.query<{ name: string; result: string; body: string }>(
        `SELECT p.proname AS name, pg_catalog.pg_get_function_result(p.oid) AS result, pg_catalog.pg_get_functiondef(p.oid) AS body
         FROM pg_catalog.pg_proc AS p JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
         WHERE n.nspname = 'access' AND pg_catalog.has_function_privilege('nortfox_app', p.oid, 'EXECUTE')`,
      );
      const named = (rows: readonly { readonly name: string }[]): string[] => rows.map((row) => row.name).sort();
      const readers = found.rows.filter((row) => /access\.(known_devices|sessions)\b/.test(row.body));
      expect(named(readers)).toEqual(expect.arrayContaining(["known_device", "remember_device", "session_by_token"]));
      // A whole row of a table, or a record with no columns named, could hold a hash too.
      expect(named(readers.filter((row) => /\b(bytea|record)\b|access\./.test(row.result)))).toEqual([]);
      expect(named(found.rows.filter((row) => /\bdevice_hash bytea\b/.test(row.result)))).toEqual(["challenge_by_token", "hold_oidc_device", "use_oidc_login"]);
    });

    function openSession(hash: Buffer, person: string, device: string | null, at = T0, method = "password-email"): Promise<string | null | undefined> {
      const secondStep = method.startsWith("password-") ? "totp" : null;
      return first(
        anonymously<{ id: string | null }>(app, "SELECT access.open_session($1, $2, $3, $4, $5, $6) AS id", [hash, person, method, secondStep, device, at]),
      ).then((row) => row?.id);
    }

    function sessionOf(hash: Buffer) {
      return anonymously(app, "SELECT * FROM access.session_by_token($1)", [hash]);
    }

    function end(client: Client, session: string, at: Date, reason = "logout"): Promise<boolean | undefined> {
      return client.query<{ ended: boolean }>("SELECT access.end_session($1, $2, $3) AS ended", [session, reason, at]).then((found) => found.rows[0]?.ended);
    }

    function touch(session: string, at: Date, idle = 120, membership: string | null = null): Promise<boolean | undefined> {
      return first(anonymously<{ touched: boolean }>(app, "SELECT access.touch_session($1, $2, $3, $4) AS touched", [session, at, idle, membership])).then(
        (row) => row?.touched,
      );
    }

    it("notes the idle time a session is seen under, only while the session works with the membership the caller names", async () => {
      const person = await addIdentity(owner);
      const hash = tokenHash();
      const id = (await openSession(hash, person, null)) ?? "";
      expect(await sessionOf(hash)).toEqual([expect.objectContaining({ last_seen_at: T0, idle_timeout_minutes: 120 })]);
      // A sight at the same time with another idle time notes it; an older one changes nothing.
      expect(await touch(id, T0, 15)).toBe(true);
      expect(await touch(id, T0, 15)).toBe(false);
      expect(await touch(id, later(T0, -1), 480)).toBe(false);
      expect(await sessionOf(hash)).toEqual([expect.objectContaining({ last_seen_at: T0, idle_timeout_minutes: 15 })]);
      await expectError(touch(id, T0, 45), CHECK_VIOLATION, /sessions_idle_timeout_known/);
      // The session works in no company: a sight under a membership changes nothing.
      expect(await touch(id, later(T0, 10), 480, randomUUID())).toBe(false);
      expect(await sessionOf(hash)).toEqual([expect.objectContaining({ last_seen_at: T0, idle_timeout_minutes: 15 })]);
      expect(await touch(id, later(T0, 10), 30)).toBe(true);
      expect(await sessionOf(hash)).toEqual([expect.objectContaining({ last_seen_at: later(T0, 10), idle_timeout_minutes: 30 })]);
    });

    it("locks a live session for the transaction that reads it so, and gives nothing to one that waited while it ended", async () => {
      const person = await addIdentity(owner);
      const hash = tokenHash();
      const id = (await openSession(hash, person, null)) ?? "";
      const lock = "SELECT * FROM access.lock_session($1)";
      expect(await anonymously(app, lock, [hash])).toEqual(await sessionOf(hash));
      expect(await anonymously(app, lock, [tokenHash()])).toEqual([]);
      // The first holds the lock and ends the session; the second waits, and then finds it ended.
      const [holder, waiter] = parallel as [Client, Client];
      await begin(holder, { channel: "rest" });
      expect(await holder.query(lock, [hash])).toMatchObject({ rowCount: 1 });
      await begin(waiter, { channel: "rest" });
      const waiterPid = await backendPid(waiter);
      const waited = waiter.query(lock, [hash]);
      await untilWaitingForLock(app, waiterPid);
      await end(holder, id, later(T0, 16), "idle");
      await holder.query("COMMIT");
      expect((await waited).rows).toEqual([]);
      await waiter.query("COMMIT");
    });

    it("opens a session for an active identity, finds it by its hash with the identity's status, touches it and ends it once", async () => {
      const person = await addIdentity(owner);
      const device = (await remember(person, tokenHash(), T0))?.device_id ?? null;
      const hash = tokenHash();
      const id = (await openSession(hash, person, device)) ?? "";
      const live = {
        session_id: id,
        identity_id: person,
        status: "active",
        method: "password-email",
        second_step: "totp",
        device_id: device,
        started_at: T0,
        last_seen_at: T0,
        idle_timeout_minutes: 120,
        current_company_id: null,
        current_membership_id: null,
        permissions: null,
        // Since migration 0015, the identity's language.
        language: "sv",
      };
      expect(await sessionOf(hash)).toEqual([live]);
      expect(await sessionOf(tokenHash())).toEqual([]);
      expect(await touch(id, later(T0, 2))).toBe(true);
      expect(await touch(id, later(T0, 1))).toBe(false);
      expect(await sessionOf(hash)).toEqual([{ ...live, last_seen_at: later(T0, 2) }]);
      const ended = await atOnce(2, (client) => end(client, id, later(T0, 3)));
      expect([...ended].sort()).toEqual([false, true]);
      expect(await sessionOf(hash)).toEqual([]);
      expect(await touch(id, later(T0, 4))).toBe(false);
      const row = await owner.query("SELECT ended_at, end_reason FROM access.sessions WHERE id = $1", [id]);
      expect(row.rows).toEqual([{ ended_at: later(T0, 3), end_reason: "logout" }]);
      // Never with another person's device, and never for an identity that is not active.
      const other = await addIdentity(owner);
      expect(await openSession(tokenHash(), other, device)).toBeNull();
      expect(await openSession(tokenHash(), other, null, T0, "bankid")).toEqual(expect.any(String));
      // The deletion of an identity erases its sessions (identity-deletion.db.test.ts), and opens none after it.
      const erased = tokenHash();
      await openSession(erased, other, null);
      await deleteIdentity(app, other);
      expect(await sessionOf(erased)).toEqual([]);
      expect(await openSession(tokenHash(), other, null)).toBeNull();
      // A live session that outlived its identity's deletion, which the erasure never leaves, gives the status, and the server refuses it.
      const third = await addIdentity(owner);
      const kept = tokenHash();
      await openSession(kept, third, null);
      await forceDeleted(db, third);
      expect(await sessionOf(kept)).toEqual([expect.objectContaining({ identity_id: third, status: "deleted" })]);
      // Only the known methods and reasons.
      await expectError(openSession(tokenHash(), person, null, T0, "password-sms"), CHECK_VIOLATION, /sessions_method_known/);
      const open = (await openSession(tokenHash(), person, null)) ?? "";
      await expectError(end(app, open, T0, "tired"), CHECK_VIOLATION, /sessions_end_reason_known/);
    });

    // A BankID or an OIDC login has no second step (part 7); a password
    // login always has one, and only a password login opens a challenge.
    it("opens a session of the methods bankid and oidc with no second step, and none with one, and a password session only with one", async () => {
      const person = await addIdentity(owner);
      const open = (method: string, secondStep: string | null): Promise<unknown> =>
        anonymously(app, "SELECT access.open_session($1, $2, $3, $4, NULL, $5) AS id", [tokenHash(), person, method, secondStep, T0]);
      for (const method of ["bankid", "oidc"]) {
        const hash = tokenHash();
        await anonymously(app, "SELECT access.open_session($1, $2, $3, NULL, NULL, $4)", [hash, person, method, T0]);
        expect(await sessionOf(hash)).toEqual([expect.objectContaining({ identity_id: person, method, second_step: null, device_id: null })]);
        for (const step of ["totp", "known-device"]) {
          await expectError(open(method, step), CHECK_VIOLATION, /sessions_second_step_by_method/);
        }
      }
      for (const method of ["password-email", "password-personnummer"]) {
        await expectError(open(method, null), CHECK_VIOLATION, /sessions_second_step_by_method/);
        expect(await open(method, "known-device")).toEqual([{ id: expect.any(String) as unknown }]);
      }
      // A login challenge is a password's: its method is never bankid or oidc.
      for (const method of ["bankid", "oidc"]) {
        await expectError(
          anonymously(app, "SELECT access.open_challenge($1, $2, $3, NULL, $4, $5)", [tokenHash(), person, method, T0, later(T0, 20)]),
          CHECK_VIOLATION,
          /login_challenges_method_known/,
        );
      }
      const [password] = await anonymously<{ id: string }>(app, "SELECT access.open_challenge($1, $2, 'password-personnummer', NULL, $3, $4) AS id", [
        tokenHash(),
        person,
        T0,
        later(T0, 20),
      ]);
      expect(password?.id).toEqual(expect.any(String));
    });

    it("ends every other session of a person, and keeps the one it names and other people's", async () => {
      const person = await addIdentity(owner);
      const other = await addIdentity(owner);
      const hashes = [tokenHash(), tokenHash(), tokenHash()];
      // One after another: each opens in a transaction of its own on the one client.
      const opened: string[] = [];
      for (const hash of hashes) {
        opened.push((await openSession(hash, person, null)) ?? "");
      }
      const [keep = "", ...rest] = opened;
      const theirs = tokenHash();
      await openSession(theirs, other, null);
      const ended = await first(
        anonymously<{ ended: number }>(app, "SELECT access.end_other_sessions($1, $2, 'credentials-changed', $3) AS ended", [person, keep, later(T0, 1)]),
      );
      expect(ended?.ended).toBe(2);
      expect(await sessionOf(hashes[0] ?? tokenHash())).toHaveLength(1);
      expect(await sessionOf(hashes[1] ?? tokenHash())).toEqual([]);
      expect(await sessionOf(theirs)).toHaveLength(1);
      const reasons = await owner.query("SELECT end_reason FROM access.sessions WHERE id = ANY ($1::uuid[])", [rest]);
      expect(reasons.rows).toEqual([{ end_reason: "credentials-changed" }, { end_reason: "credentials-changed" }]);
    });
  });

  describe("the install key", () => {
    /** Every stored key id with its check value, after the call. */
    function keep(client: Client, keyId: number, value: Buffer): Promise<{ kept_key_id: number; kept: Buffer }[]> {
      return client.query<{ kept_key_id: number; kept: Buffer }>("SELECT kept_key_id, kept FROM access.install_key($1, $2)", [keyId, value]).then((found) => found.rows);
    }

    it("stores a check value only on an install that has none, also when two start at once, and gives every stored one", async () => {
      const [a, b, c] = [randomBytes(44), randomBytes(44), randomBytes(44)];
      // Only a key id from 1 to 255.
      await expectError(keep(app, 0, a), CHECK_VIOLATION, /install_keys_key_id_range/);
      await expectError(keep(app, 256, a), CHECK_VIOLATION, /install_keys_key_id_range/);
      // Two first starts at once with one key id: one stores, and both get its value.
      const kept = await Promise.all([keep(parallel[0] ?? app, 1, a), keep(parallel[1] ?? app, 1, b)]);
      expect(kept[0]).toEqual(kept[1]);
      expect(kept[0]).toHaveLength(1);
      const first = kept[0][0]?.kept ?? Buffer.alloc(0);
      expect(await keep(app, 1, c)).toEqual([{ kept_key_id: 1, kept: first }]);
      // Another key id stores nothing, and gets the first key id's value, so the start can name it.
      expect(await keep(app, 2, c)).toEqual([{ kept_key_id: 1, kept: first }]);
      await expectRefusal(owner.query("UPDATE access.install_keys SET check_value = $1 WHERE key_id = 1", [b]), "append_only", {
        table: "access.install_keys",
        operation: "UPDATE",
      });
      await expectRefusal(owner.query("DELETE FROM access.install_keys WHERE key_id = 1"), "append_only", { table: "access.install_keys", operation: "DELETE" });
      expect(await keep(app, 1, c)).toEqual([{ kept_key_id: 1, kept: first }]);
    });
  });

  describe("the forms the database keeps", () => {
    it("keeps a token only as its hash of 32 bytes, once", async () => {
      const person = await addIdentity(owner);
      const short = randomBytes(31);
      const at = later(T0, 20);
      await expectError(anonymously(app, "SELECT access.open_session($1, $2, 'password-email', 'totp', NULL, $3)", [short, person, T0]), CHECK_VIOLATION, /sessions_token_hash_form/);
      await expectError(anonymously(app, "SELECT access.open_challenge($1, $2, 'password-email', NULL, $3, $4)", [short, person, T0, at]), CHECK_VIOLATION, /login_challenges_token_hash_form/);
      await expectError(
        anonymously(app, "SELECT access.open_challenge($1, $2, 'password-email', $3, $4, $5)", [tokenHash(), person, short, T0, at]),
        CHECK_VIOLATION,
        /login_challenges_device_hash_form/,
      );
      await expectError(anonymously(app, "SELECT access.remember_device($1, $2, 'chrome', 'windows', true, $3)", [person, short, T0]), CHECK_VIOLATION, /known_devices_device_hash_form/);
      await expectError(
        owner.query("INSERT INTO access.setup_tokens (token_hash, created_at, expires_at) VALUES ($1, $2, $3)", [short, T0, at]),
        CHECK_VIOLATION,
        /setup_tokens_token_hash_form/,
      );
      const hash = tokenHash();
      await anonymously(app, "SELECT access.open_session($1, $2, 'password-email', 'totp', NULL, $3)", [hash, person, T0]);
      await expectError(anonymously(app, "SELECT access.open_session($1, $2, 'password-email', 'totp', NULL, $3)", [hash, person, T0]), UNIQUE_VIOLATION, /sessions_token_hash_key/);
      const challenge = tokenHash();
      await anonymously(app, "SELECT access.open_challenge($1, $2, 'password-email', NULL, $3, $4)", [challenge, person, T0, at]);
      await expectError(
        anonymously(app, "SELECT access.open_challenge($1, $2, 'password-email', NULL, $3, $4)", [challenge, person, T0, at]),
        UNIQUE_VIOLATION,
        /login_challenges_token_hash_key/,
      );
      const link = tokenHash();
      await owner.query("INSERT INTO access.setup_tokens (token_hash, created_at, expires_at, superseded_at) VALUES ($1, $2, $3, $2)", [link, T0, at]);
      await expectError(
        owner.query("INSERT INTO access.setup_tokens (token_hash, created_at, expires_at) VALUES ($1, $2, $3)", [link, T0, at]),
        UNIQUE_VIOLATION,
        /setup_tokens_token_hash_key/,
      );
    });

    it("keeps the identity a used setup link made, only on a used link, and each identity made by one link", async () => {
      const person = await addIdentity(owner);
      const at = later(T0, 20);
      const insert = (used: Date | null, made: string | null): Promise<unknown> =>
        owner.query("INSERT INTO access.setup_tokens (token_hash, created_at, expires_at, used_at, identity_id) VALUES ($1, $2, $3, $4, $5)", [tokenHash(), T0, at, used, made]);
      await expectError(insert(T0, null), CHECK_VIOLATION, /setup_tokens_used_with_identity/);
      await expectError(insert(null, person), CHECK_VIOLATION, /setup_tokens_used_with_identity/);
      await insert(T0, person);
      await expectError(insert(T0, person), UNIQUE_VIOLATION, /setup_tokens_identity_id_key/);
      await expectError(insert(T0, randomUUID()), FOREIGN_KEY_VIOLATION, /setup_tokens_identity_id_fkey/);
      await expectError(
        owner.query("INSERT INTO access.setup_tokens (token_hash, created_at, expires_at, replaces_identity_id) VALUES ($1, $2, $3, $4)", [tokenHash(), T0, at, randomUUID()]),
        FOREIGN_KEY_VIOLATION,
        /setup_tokens_replaces_identity_id_fkey/,
      );
      await expectNoSecretsAtRest(db);
    });

    it("keeps a challenge's wrong attempts from 0 to 5 and its method a password's, a used TOTP step and a failure count above 0, and a session's end with its reason", async () => {
      const person = await addIdentity(owner);
      const at = later(T0, 20);
      const challenge = await first(anonymously<{ id: string }>(app, "SELECT access.open_challenge($1, $2, 'password-email', NULL, $3, $4) AS id", [tokenHash(), person, T0, at]));
      for (const attempts of [6, -1]) {
        await expectError(
          owner.query("UPDATE access.login_challenges SET wrong_attempts = $2 WHERE id = $1", [challenge?.id, attempts]),
          CHECK_VIOLATION,
          /login_challenges_attempts_range/,
        );
      }
      await owner.query("UPDATE access.login_challenges SET wrong_attempts = 5 WHERE id = $1", [challenge?.id]);
      await expectError(
        anonymously(app, "SELECT access.open_challenge($1, $2, 'bankid', NULL, $3, $4)", [tokenHash(), person, T0, at]),
        CHECK_VIOLATION,
        /login_challenges_method_known/,
      );
      const secret = await addTotpSecret(owner, person, "active");
      await expectError(anonymously(app, "SELECT access.use_totp_step($1, $2, -1, $3)", [secret, person, T0]), CHECK_VIOLATION, /totp_secrets_step_positive/);
      await anonymously(app, "SELECT access.use_totp_step($1, $2, 0, $3)", [secret, person, T0]);
      await expectError(
        owner.query("INSERT INTO access.attempt_counters (subject, kind, window_started_at, failures, last_failure_at) VALUES ($1, 'password', $2, 0, $2)", [person, T0]),
        CHECK_VIOLATION,
        /attempt_counters_failures_positive/,
      );
      const session = await first(anonymously<{ id: string }>(app, "SELECT access.open_session($1, $2, 'password-email', 'totp', NULL, $3) AS id", [tokenHash(), person, T0]));
      await expectError(anonymously(app, "SELECT access.end_session($1, NULL, $2)", [session?.id, T0]), CHECK_VIOLATION, /sessions_ended_with_reason/);
      for (const [ended, reason] of [
        [T0, null],
        [null, "logout"],
      ] as const) {
        await expectError(
          owner.query("INSERT INTO access.sessions (token_hash, identity_id, method, second_step, started_at, last_seen_at, ended_at, end_reason) VALUES ($1, $2, 'password-email', 'totp', $3, $3, $4, $5)", [
            tokenHash(),
            person,
            T0,
            ended,
            reason,
          ]),
          CHECK_VIOLATION,
          /sessions_ended_with_reason/,
        );
      }
    });

    it("keeps a password only as an Argon2id hash in the PHC string format", async () => {
      const person = await addIdentity(owner);
      for (const hash of [
        "$argon2i$v=19$m=19456,t=2,p=1$c2FsdHNhbHRzYWx0c2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g",
        "$argon2id$v=16$m=19456,t=2,p=1$c2FsdHNhbHRzYWx0c2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g",
        "$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHRzYWx0c2FsdA",
        "Glömt lösenordet en gång till",
        "",
      ]) {
        await expectError(addPassword(owner, person, hash), CHECK_VIOLATION, /password_credentials_argon2id/);
      }
      await addPassword(owner, person);
    });

    it("keeps a TOTP secret only sealed, and at most one active and one pending secret per identity", async () => {
      const person = await addIdentity(owner);
      const insert = (secret: Buffer, state = "replaced"): Promise<unknown> =>
        owner.query("INSERT INTO access.totp_secrets (id, identity_id, secret, state, created_at) VALUES ($1, $2, $3, $4, $5)", [randomUUID(), person, secret, state, T0]);
      await expectError(insert(sealedSecret().subarray(0, 49)), CHECK_VIOLATION, /totp_secrets_sealed/);
      await expectError(insert(Buffer.concat([sealedSecret(), Buffer.from([0])])), CHECK_VIOLATION, /totp_secrets_sealed/);
      await expectError(insert(Buffer.concat([Buffer.from([2, 1]), randomBytes(48)])), CHECK_VIOLATION, /totp_secrets_sealed/);
      await expectError(insert(Buffer.concat([Buffer.from([1, 0]), randomBytes(48)])), CHECK_VIOLATION, /totp_secrets_sealed/);
      await insert(sealedSecret());
      await insert(sealedSecret());
      await addTotpSecret(owner, person, "pending");
      await expectError(addTotpSecret(owner, person, "pending"), UNIQUE_VIOLATION, /totp_secrets_one_per_state/);
      await addTotpSecret(owner, person, "active");
      await expectError(addTotpSecret(owner, person, "active"), UNIQUE_VIOLATION, /totp_secrets_one_per_state/);
      await expectError(insert(sealedSecret(), "lost"), CHECK_VIOLATION, /totp_secrets_state_known/);
    });
  });

  describe("the set-once columns", () => {
    /** Makes a row whose column is set, as the owner, and gives its id. */
    const SET: Record<string, (person: string) => Promise<string>> = {
      "access.login_challenges": async (person) =>
        (
          await owner.query<{ id: string }>(
            "INSERT INTO access.login_challenges (token_hash, identity_id, method, created_at, expires_at, used_at) VALUES ($1, $2, 'password-email', $3, $4, $3) RETURNING id",
            [tokenHash(), person, T0, later(T0, 20)],
          )
        ).rows[0]?.id ?? "",
      // A used link: the identity it made, and the one it replaced.
      "access.setup_tokens": async (person) =>
        (
          await owner.query<{ id: string }>(
            "INSERT INTO access.setup_tokens (token_hash, created_at, expires_at, used_at, identity_id, replaces_identity_id) VALUES ($1, $2, $3, $2, $5, $6), ($4, $2, $3, NULL, NULL, NULL) RETURNING id",
            [tokenHash(), T0, later(T0, 60), tokenHash(), person, await addIdentity(owner)],
          )
        ).rows[0]?.id ?? "",
      "access.sessions": async (person) =>
        (
          await owner.query<{ id: string }>(
            "INSERT INTO access.sessions (token_hash, identity_id, method, second_step, started_at, last_seen_at, ended_at, end_reason) VALUES ($1, $2, 'password-email', 'totp', $3, $3, $3, 'logout') RETURNING id",
            [tokenHash(), person, T0],
          )
        ).rows[0]?.id ?? "",
    };

    it.each([
      ["access.login_challenges", "used_at", "used_at + interval '1 second'"],
      ["access.setup_tokens", "used_at", "used_at + interval '1 second'"],
      ["access.setup_tokens", "identity_id", "pg_catalog.gen_random_uuid()"],
      ["access.setup_tokens", "replaces_identity_id", "pg_catalog.gen_random_uuid()"],
      ["access.sessions", "ended_at", "ended_at + interval '1 second'"],
      ["access.sessions", "end_reason", "'idle'"],
    ])("never changes %s.%s once it is set, nor clears it", async (table, column, other) => {
      const person = await addIdentity(owner);
      const id = await (SET[table] ?? (() => Promise.resolve("")))(person);
      for (const value of [other, "NULL"]) {
        await expectRefusal(owner.query(`UPDATE ${table} SET ${column} = ${value} WHERE id = $1`, [id]), "immutable_field", { field: column, operation: "update" });
      }
      // The same value again is no change.
      await owner.query(`UPDATE ${table} SET ${column} = ${column} WHERE id = $1`, [id]);
      await expectNoSecretsAtRest(db);
    });

    it("sets a stopped setup link's mark once, and never one on a link that was used", async () => {
      const used = await (SET["access.setup_tokens"] ?? (() => Promise.resolve("")))(await addIdentity(owner));
      await expectError(owner.query("UPDATE access.setup_tokens SET superseded_at = $2 WHERE id = $1", [used, T0]), CHECK_VIOLATION, /setup_tokens_used_or_superseded/);
      const stopped = await owner.query<{ id: string }>(
        "INSERT INTO access.setup_tokens (token_hash, created_at, expires_at, superseded_at) VALUES ($1, $2, $3, $2) RETURNING id",
        [tokenHash(), T0, later(T0, 60)],
      );
      for (const value of ["superseded_at + interval '1 second'", "NULL"]) {
        await expectRefusal(owner.query(`UPDATE access.setup_tokens SET superseded_at = ${value} WHERE id = $1`, [stopped.rows[0]?.id]), "immutable_field", {
          field: "superseded_at",
          operation: "update",
        });
      }
      await expectError(owner.query("UPDATE access.setup_tokens SET used_at = $2 WHERE id = $1", [stopped.rows[0]?.id, T0]), CHECK_VIOLATION, /setup_tokens_used_or_superseded/);
      await expectNoSecretsAtRest(db);
    });
  });
});
