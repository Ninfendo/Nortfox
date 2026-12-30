// SPDX-License-Identifier: AGPL-3.0-only

// The migration of the devices (issue 247, The database), on an install that
// is already in use.
//
// - A known device keeps its token, its last code and its age. It gets the
//   time of its last use: the later of its last code and the last sight of
//   its sessions, ended ones too. Its browser and platform are unknown until
//   the next sign-in on it. A password sign-in on it needs no code, as before.
// - A sign-in with BankID or a linked account has no device before this. One
//   that is open is ended, and its person signs in again. An ended one stays.
// - A sign-in with a linked account that is on its way to its provider kept
//   nothing of the device that it started on. It gets a hash that no cookie
//   has, so it ends on a new device and sets no cookie over the one that the
//   browser may hold.
// - The server of the version before may still run. A purge, a request of a
//   session, a sign-in or a password reset that has begun and the migration
//   take turns, and both finish.
//
// And what the database itself refuses, for every role: a code outside the
// two lists, and a hash that is none.

import { DEVICE_BROWSERS, DEVICE_PLATFORMS } from "@nortfox/contract";
import { randomBytes, randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { appPool } from "../../test/api.ts";
import { CHECK_VIOLATION, backendPid, emptyDatabase, expectError, freshDatabase, inTransaction, untilWaitingForLock, type Settings, type TestDatabase } from "../../test/database.ts";
import { addIdentity, anonymously, later } from "../../test/identities.ts";
import { addSignInIdentity, getAs, passwordStep, setCookiesOf, signInApp, testClock } from "../../test/sign-in.ts";
import { newToken, tokenHash } from "../auth/tokens.ts";
import { migrate, readMigrations } from "./migrate.ts";
import { tableGuardProblems } from "./table-guard.ts";

/** The migration, found by its name's end, so a new number for it changes nothing here. */
const DEVICES_MIGRATION = "_devices.sql";

/** The server's clock when the install is upgraded. */
const T0 = new Date("2090-03-15T10:00:00.000Z");

const DAY = 24 * 60;

/** A made-up sealed value of `length` bytes in the sealed form: version 1, key id 1, then the rest. */
const sealedOf = (length: number): Buffer => Buffer.concat([Buffer.from([1, 1]), randomBytes(length - 2)]);

/** The rows of `table`, as JSON, by their ids. */
async function rowsOf(superuser: Client, table: string): Promise<Map<string, Record<string, unknown>>> {
  const found = await superuser.query<{ row: Record<string, unknown> & { readonly id: string } }>(`SELECT pg_catalog.to_jsonb(t) AS row FROM ${table} AS t`);
  return new Map(found.rows.map(({ row }) => [row.id, row]));
}

describe("the migration of the devices on an install in use", () => {
  const databases: TestDatabase[] = [];

  afterEach(async () => {
    await Promise.all(databases.splice(0).map((db) => db.close()));
  });

  /** An install migrated to just before the devices: its connections, and its upgrade to the last migration. */
  async function anInstall(): Promise<{ db: TestDatabase; owner: Client; app: Client; superuser: Client; upgrade: () => Promise<void> }> {
    const db = await emptyDatabase();
    databases.push(db);
    const owner = await db.connect("owner");
    const all = readMigrations();
    const place = all.findIndex((migration) => migration.name.endsWith(DEVICES_MIGRATION));
    expect(place).toBeGreaterThan(0);
    await migrate(owner, all.slice(0, place));
    return {
      db,
      owner,
      app: await db.connect("app"),
      superuser: await db.admin(),
      upgrade: async () => {
        expect(await migrate(owner, all)).toEqual(all.slice(place).map((migration) => migration.name));
        expect(await tableGuardProblems(owner)).toEqual([]);
      },
    };
  }

  /** A known device of `person` as the version before made one at a right code: its token and its id. */
  async function aKnownDevice(app: Client, person: string, at: Date): Promise<{ readonly token: string; readonly id: string }> {
    const token = newToken("device");
    const [row] = await anonymously<{ id: string }>(app, "SELECT access.remember_device($1, $2, $3) AS id", [person, tokenHash(token), at]);
    return { token, id: String(row?.id) };
  }

  /** A session as the version before opened one, seen last at `seen`, and ended at `ended` if at all: its token and its id. */
  async function aSession(
    app: Client,
    person: string,
    method: "password-email" | "bankid" | "oidc",
    device: string | null,
    at: { readonly started: Date; readonly seen: Date; readonly ended?: Date },
  ): Promise<{ readonly token: string; readonly id: string }> {
    const token = newToken("session");
    const [row] = await anonymously<{ id: string }>(app, "SELECT access.open_session($1, $2, $3, $4, $5, $6) AS id", [
      tokenHash(token),
      person,
      method,
      method === "password-email" ? "totp" : null,
      device,
      at.started,
    ]);
    const id = String(row?.id);
    await anonymously(app, "SELECT access.touch_session($1, $2, 120, NULL)", [id, at.seen]);
    if (at.ended !== undefined) {
      await anonymously(app, "SELECT access.end_session($1, 'logout', $2)", [id, at.ended]);
    }
    return { token, id };
  }

  it("keeps a known device with its last code, gives it its last use, and still takes a password on it with no code", async () => {
    const { db, owner, app, superuser, upgrade } = await anInstall();
    const person = await addSignInIdentity(owner);
    const minutes = (count: number): Date => later(T0, count);
    // Seen last in a session that has ended, later than in the one that lives and than the code.
    const used = await aKnownDevice(app, person.id, minutes(-60));
    const live = await aSession(app, person.id, "password-email", used.id, { started: minutes(-60), seen: minutes(-30) });
    await aSession(app, person.id, "password-email", used.id, { started: minutes(-50), seen: minutes(-20), ended: minutes(-10) });
    // A code later than each session's last sight: the purge deleted the session of that code.
    const coded = await aKnownDevice(app, person.id, minutes(-40 * DAY));
    await aSession(app, person.id, "password-email", coded.id, { started: minutes(-41 * DAY), seen: minutes(-41 * DAY), ended: minutes(-41 * DAY) });
    // No session left at all, more than 90 days after its code.
    const idle = await aKnownDevice(app, person.id, minutes(-120 * DAY));
    const before = await rowsOf(superuser, "access.known_devices");
    const sessions = await rowsOf(superuser, "access.sessions");

    await upgrade();

    const after = await rowsOf(superuser, "access.known_devices");
    const usedAt = (id: string): Date => new Date(String(after.get(id)?.["last_used_at"]));
    expect([usedAt(used.id), usedAt(coded.id), usedAt(idle.id)]).toEqual([minutes(-20), minutes(-40 * DAY), minutes(-120 * DAY)]);
    expect(after).toEqual(new Map([...before].map(([id, row]) => [id, { ...row, browser: "unknown", platform: "unknown", last_used_at: after.get(id)?.["last_used_at"] }])));
    // Its sessions stay as they were, the one that lives and the ended ones.
    expect(await rowsOf(superuser, "access.sessions")).toEqual(sessions);

    const pool = appPool(db, 2);
    try {
      const server = signInApp(pool.database, { clock: testClock(T0) });
      expect((await getAs(server, live.token, "/v1/session")).status).toBe(200);
      const answer = await passwordStep(server, person.email, person.password, { cookies: { device: used.token } });
      expect({ status: answer.status, body: await answer.json(), cookies: Object.keys(setCookiesOf(answer)) }).toEqual({
        status: 200,
        body: { outcome: "signed-in" },
        cookies: ["__Host-nortfox-session"],
      });
      // The device whose code is more than 90 days old still asks for one.
      const old = await passwordStep(server, person.email, person.password, { cookies: { device: idle.token } });
      expect(await old.json()).toMatchObject({ outcome: "totp-required" });
    } finally {
      await pool.pool.end();
    }
  });

  it("ends a sign-in with BankID or a linked account that is open, whose person signs in again, and keeps the ended ones", async () => {
    const { db, owner, app, superuser, upgrade } = await anInstall();
    const person = await addSignInIdentity(owner);
    const at = { started: later(T0, -60), seen: later(T0, -1) };
    const bankId = await aSession(app, person.id, "bankid", null, at);
    const linked = await aSession(app, person.id, "oidc", null, at);
    const ended = [await aSession(app, person.id, "bankid", null, { ...at, ended: T0 }), await aSession(app, person.id, "oidc", null, { ...at, ended: T0 })];
    const device = await aKnownDevice(app, person.id, at.started);
    const password = await aSession(app, person.id, "password-email", device.id, at);
    const before = await rowsOf(superuser, "access.sessions");
    expect(before.size).toBe(5);

    await upgrade();

    expect(await rowsOf(superuser, "access.sessions")).toEqual(new Map([...ended, password].map(({ id }) => [id, before.get(id)])));
    const pool = appPool(db, 2);
    try {
      const server = signInApp(pool.database, { clock: testClock(T0) });
      const answers = [bankId, linked, password].map(async ({ token }) => (await getAs(server, token, "/v1/session")).status);
      expect(await Promise.all(answers)).toEqual([401, 401, 200]);
    } finally {
      await pool.pool.end();
    }
  });

  it("gives a sign-in with a linked account that is on its way a hash that no cookie has, and a used one and a link none", async () => {
    const { owner, app, superuser, upgrade } = await anInstall();
    const person = await addIdentity(owner);
    const nonce = (): string => randomBytes(32).toString("base64url");
    const open = async (state: Buffer, binding: Buffer): Promise<string> => {
      const [row] = await anonymously<{ id: string }>(app, "SELECT access.open_oidc_login($1, $2, $3, 'test-idp', $4, NULL, NULL, $5, $6) AS id", [
        state,
        nonce(),
        sealedOf(73),
        binding,
        T0,
        later(T0, 10),
      ]);
      return String(row?.id);
    };
    const [state, other, used, binding] = [randomBytes(32), randomBytes(32), randomBytes(32), randomBytes(32)];
    const waiting = await open(state, binding);
    const alsoWaiting = await open(other, binding);
    const done = await open(used, binding);
    await anonymously(app, "SELECT access.use_oidc_login($1, $2, 'test-idp', $3)", [used, binding, later(T0, 1)]);
    const [link] = (
      await owner.query<{ id: string }>(
        `INSERT INTO access.oidc_requests (state_hash, nonce, code_verifier, provider, purpose, identity_id, session_id, created_at, expires_at)
         VALUES ($1, $2, $3, 'test-idp', 'link', $4, $5, $6, $7) RETURNING id`,
        [randomBytes(32), nonce(), sealedOf(73), person, randomUUID(), T0, later(T0, 10)],
      )
    ).rows;
    const before = await rowsOf(superuser, "access.oidc_requests");

    await upgrade();

    const after = await rowsOf(superuser, "access.oidc_requests");
    const hashOf = (id: string): unknown => after.get(id)?.["device_hash"];
    expect(hashOf(waiting)).toMatch(/^\\x[0-9a-f]{64}$/);
    expect(hashOf(alsoWaiting)).toMatch(/^\\x[0-9a-f]{64}$/);
    expect(hashOf(alsoWaiting)).not.toBe(hashOf(waiting));
    expect([hashOf(done), hashOf(String(link?.id))]).toEqual([null, null]);
    expect(after).toEqual(new Map([...before].map(([id, row]) => [id, { ...row, device_hash: hashOf(id) }])));
    // The return gets the hash with its request.
    const [returned] = await anonymously<{ request_id: string; device_hash: Buffer }>(app, "SELECT request_id, device_hash FROM access.use_oidc_login($1, $2, 'test-idp', $3)", [
      state,
      binding,
      later(T0, 2),
    ]);
    expect(returned?.request_id).toBe(waiting);
    expect(`\\x${String(returned?.device_hash.toString("hex"))}`).toBe(hashOf(waiting));
  });

  // The purge locks the sessions early and the devices last. So the migration has no lock on the devices while it waits for a
  // purge that has begun, or PostgreSQL ends one of the two (40P01).
  it("waits for a purge on a server that still runs, and both finish", async () => {
    const { db, owner, app, superuser, upgrade } = await anInstall();
    const person = await addSignInIdentity(owner);
    const device = await aKnownDevice(app, person.id, T0);
    const live = await aSession(app, person.id, "password-email", device.id, { started: T0, seen: T0 });
    const gone = await aSession(app, person.id, "password-email", device.id, { started: later(T0, -40 * DAY), seen: later(T0, -40 * DAY), ended: later(T0, -40 * DAY) });
    const watcher = await db.admin();
    const [purgePid, ownerPid] = [await backendPid(app), await backendPid(owner)];
    // The purge stops between the two tables: the counters that it deletes after the sessions are locked.
    await superuser.query("BEGIN");
    await superuser.query("LOCK TABLE access.attempt_counters IN ACCESS EXCLUSIVE MODE");
    const purge = anonymously(app, "SELECT access.purge_expired($1)", [T0]);
    await untilWaitingForLock(watcher, purgePid);
    const upgraded = upgrade();
    await untilWaitingForLock(watcher, ownerPid);
    await superuser.query("COMMIT");
    expect((await Promise.allSettled([purge, upgraded])).map((ended) => (ended.status === "rejected" ? String(ended.reason) : "finished"))).toEqual(["finished", "finished"]);
    const sessions = await rowsOf(superuser, "access.sessions");
    expect([sessions.has(live.id), sessions.has(gone.id)]).toEqual([true, false]);
  });

  /** What a transaction of the version before is about: a person, their device, and their open sessions that have none. */
  interface Begun {
    readonly person: string;
    readonly device: { readonly token: string; readonly id: string };
    readonly bankid: { readonly token: string; readonly id: string };
    readonly oidc: { readonly token: string; readonly id: string };
  }

  /** The two steps in which a request of a session is noted: the lock of its row, and the write. */
  const request = (method: "bankid" | "oidc"): Pick<Transaction, "first" | "second"> => ({
    first: (tx, begun) => tx.query("SELECT * FROM access.lock_session($1)", [tokenHash(begun[method].token)]),
    second: (tx, begun) => tx.query("SELECT access.touch_session($1, $2, 120, NULL)", [begun[method].id, T0]),
  });

  /** A transaction of the version before that needs the sessions and the devices, or the sessions twice, in two steps, and what is left after it and the upgrade. */
  interface Transaction {
    readonly name: string;
    /** Whether the superuser runs it in the app's place, to take a lock by hand. */
    readonly byHand?: true;
    readonly first: (tx: Client, begun: Begun) => Promise<unknown>;
    readonly second: (tx: Client, begun: Begun) => Promise<unknown>;
    readonly left: { readonly devices: number; readonly openSessions: number };
  }

  const TRANSACTIONS: readonly Transaction[] = [
    { name: "a request of a session from BankID", ...request("bankid"), left: { devices: 1, openSessions: 1 } },
    { name: "a request of a session from a linked account", ...request("oidc"), left: { devices: 1, openSessions: 1 } },
    {
      // It locks the sessions, and then the devices, in one statement. The first lock is taken by hand, so the upgrade comes between the two.
      name: "a sign-in with BankID",
      byHand: true,
      first: (tx) => tx.query("LOCK TABLE access.sessions IN ROW EXCLUSIVE MODE"),
      second: (tx, { person }) => tx.query("SELECT access.open_session($1, $2, 'bankid', NULL, NULL, $3)", [tokenHash(newToken("session")), person, T0]),
      left: { devices: 1, openSessions: 1 },
    },
    {
      name: "a sign-in with a password on a known device",
      first: (tx, { person, device }) => tx.query("SELECT * FROM access.known_device($1, $2)", [person, tokenHash(device.token)]),
      second: (tx, { person, device }) =>
        tx.query("SELECT access.open_session($1, $2, 'password-email', 'known-device', $3, $4)", [tokenHash(newToken("session")), person, device.id, T0]),
      left: { devices: 1, openSessions: 2 },
    },
    {
      name: "a sign-in with a code",
      first: (tx, { person, device }) => tx.query("SELECT access.remember_device($1, $2, $3)", [person, tokenHash(device.token), T0]),
      second: (tx, { person, device }) =>
        tx.query("SELECT access.open_session($1, $2, 'password-email', 'totp', $3, $4)", [tokenHash(newToken("session")), person, device.id, T0]),
      left: { devices: 1, openSessions: 2 },
    },
    {
      name: "a password reset",
      first: (tx, { person }) => tx.query("SELECT access.end_other_sessions($1, NULL, 'credentials-changed', $2)", [person, T0]),
      second: (tx) => tx.query("SELECT access.forget_known_devices()"),
      left: { devices: 0, openSessions: 0 },
    },
  ];

  /** Waits until the backend `pid` waits for a lock, or sleeps before it tries again to take one. */
  async function untilHeldUp(observer: Client, pid: number): Promise<void> {
    await expect
      .poll(
        async () =>
          (
            await observer.query<{ held: boolean | null }>(
              "SELECT wait_event_type = 'Lock' OR wait_event = 'PgSleep' AS held FROM pg_catalog.pg_stat_activity WHERE pid = $1",
              [pid],
            )
          ).rows[0]?.held,
        { interval: 10, timeout: 30_000 },
      )
      .toBe(true);
  }

  // Each comes to its second step while the upgrade waits. So the upgrade may hold nothing by then that the second step needs, or
  // PostgreSQL ends one of the two (40P01).
  it.each(TRANSACTIONS)("waits for $name on a server that still runs, and both finish", async ({ byHand, first, second, left }) => {
    const { db, owner, app, superuser, upgrade } = await anInstall();
    const { id: person } = await addSignInIdentity(owner);
    const at = { started: later(T0, -60), seen: later(T0, -2) };
    const device = await aKnownDevice(app, person, at.started);
    await aSession(app, person, "password-email", device.id, at);
    const begun: Begun = { person, device, bankid: await aSession(app, person, "bankid", null, at), oidc: await aSession(app, person, "oidc", null, at) };
    const watcher = await db.admin();
    const ownerPid = await backendPid(owner);
    const outcome = (ended: Promise<unknown>): Promise<string> =>
      ended.then(
        () => "finished",
        (error: unknown) => String(error),
      );
    const tx = byHand === true ? superuser : app;
    const settings: Settings = { actor: person, kind: "user", channel: "rest" };
    let upgraded = Promise.resolve("never began");
    const transaction = inTransaction(tx, settings, async () => {
      await first(tx, begun);
      upgraded = outcome(upgrade());
      await untilHeldUp(watcher, ownerPid);
      await second(tx, begun);
    });
    expect([await outcome(transaction), await upgraded]).toEqual(["finished", "finished"]);
    const open = [...(await rowsOf(superuser, "access.sessions")).values()].filter((session) => session["ended_at"] === null);
    expect({ devices: (await rowsOf(superuser, "access.known_devices")).size, openSessions: open.length }).toEqual(left);
    expect(open.every((session) => session["device_id"] === device.id)).toBe(true);
  });
});

describe("what the database keeps of a device", () => {
  let db: TestDatabase;
  let owner: Client;
  let app: Client;
  let superuser: Client;
  let person: string;

  beforeAll(async () => {
    db = await freshDatabase();
    owner = await db.connect("owner");
    app = await db.connect("app");
    superuser = await db.admin();
    person = await addIdentity(owner);
  });

  afterAll(async () => {
    await db.close();
  });

  /** Adds a device's row as `role`, which has the privilege. */
  function insert(role: Client, browser: string, platform: string): Promise<unknown> {
    return role.query(
      "INSERT INTO access.known_devices (identity_id, device_hash, browser, platform, last_used_at, created_at) VALUES ($1, $2, $3, $4, $5, $5)",
      [person, randomBytes(32), browser, platform, T0],
    );
  }

  /** Remembers a new device as the app does. */
  function remember(browser: string, platform: string): Promise<unknown> {
    return anonymously(app, "SELECT * FROM access.remember_device($1, $2, $3, $4, false, $5)", [person, randomBytes(32), browser, platform, T0]);
  }

  it("takes each browser and each platform of the contract's lists, and no code outside them, for every role", async () => {
    for (const browser of DEVICE_BROWSERS) {
      await insert(owner, browser, "unknown");
      await remember(browser, "unknown");
    }
    for (const platform of DEVICE_PLATFORMS) {
      await insert(owner, "unknown", platform);
      await remember("unknown", platform);
    }
    for (const strange of ["", "Chrome", "chrome ", "netscape", "<b>chrome</b>", "x".repeat(10_000)]) {
      for (const [browser, platform, constraint] of [
        [strange, "unknown", /known_devices_browser_known/],
        ["unknown", strange, /known_devices_platform_known/],
      ] as const) {
        await expectError(insert(owner, browser, platform), CHECK_VIOLATION, constraint);
        await expectError(insert(superuser, browser, platform), CHECK_VIOLATION, constraint);
        await expectError(remember(browser, platform), CHECK_VIOLATION, constraint);
      }
    }
  });

  it("has the contract's two lists, and no code beside them", async () => {
    const listOf = async (constraint: string): Promise<Set<string>> => {
      const found = await owner.query<{ definition: string }>("SELECT pg_catalog.pg_get_constraintdef(oid) AS definition FROM pg_catalog.pg_constraint WHERE conname = $1", [constraint]);
      return new Set([...String(found.rows[0]?.definition).matchAll(/'([^']*)'::text/g)].map((match) => String(match[1])));
    };
    expect(await listOf("known_devices_browser_known")).toEqual(new Set(DEVICE_BROWSERS));
    expect(await listOf("known_devices_platform_known")).toEqual(new Set(DEVICE_PLATFORMS));
  });

  it("keeps the device cookie of a linked account's sign-in only as a hash of 32 bytes, and none for a link", async () => {
    const add = (purpose: "login" | "link", deviceHash: Buffer | null): Promise<unknown> =>
      owner.query(
        `INSERT INTO access.oidc_requests (state_hash, nonce, code_verifier, provider, purpose, binding_hash, identity_id, session_id, device_hash, created_at, expires_at)
         VALUES ($1, $2, $3, 'test-idp', $4, $5, $6, $7, $8, $9, $10)`,
        [
          randomBytes(32),
          randomBytes(32).toString("base64url"),
          sealedOf(73),
          purpose,
          purpose === "login" ? randomBytes(32) : null,
          purpose === "link" ? person : null,
          purpose === "link" ? randomUUID() : null,
          deviceHash,
          T0,
          later(T0, 10),
        ],
      );
    await add("login", null);
    await add("login", randomBytes(32));
    await add("link", null);
    await expectError(add("login", randomBytes(31)), CHECK_VIOLATION, /oidc_requests_device_hash_form/);
    await expectError(add("link", randomBytes(32)), CHECK_VIOLATION, /oidc_requests_link_form/);
  });
});
