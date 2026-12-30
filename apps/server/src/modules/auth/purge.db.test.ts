// SPDX-License-Identifier: AGPL-3.0-only

// The purge of the install-wide rows (db/README.md, the schema access). The
// server calls access.purge_expired with its own clock every ten minutes.
// It deletes what has passed: login challenges and unused setup links past
// their end (a used link stays: it names the identity it made), sessions
// that ended more than 30 days ago or began more than 30 days and 12 hours
// ago, attempt counters whose hour has passed and whose lock has ended, a
// person's idempotency keys 24 hours after they were stored, and the account
// events past the 100 latest of each identity, but for the 100 latest that
// the page Kontoaktivitet lists, and the failed sign-ins of the last hour,
// which the behandlingshistorik counts. Of the MCP login
// (migration 0011), it deletes the authorization requests, the codes, the
// access tokens and the refresh tokens at their end, used and revoked ones
// too (a used refresh token stays until its own end, so its reuse is found
// while it lasts, also in a family that keeps rotating), and a client that
// has no consent, 24 hours after its registration when it has opened no
// request, and 30 days after its last request otherwise. Of the profile
// (migration 0012), it deletes the password reset links and the e-mail
// changes at their end, used ones too, and a recovery code once it is used.
// Of BankID and OIDC (migration 0013), it deletes the BankID orders and the
// OIDC requests at their end, used ones too. Of the compatible API's login
// (slice 2e, parts 4a and 4b), it deletes the authorization requests, the
// codes, the access tokens and the refresh tokens at their end, used and
// revoked ones too, but a used code only once no token of its login is
// left, so its return stops them as long as there are any. And it erases
// what a deleted identity still holds, as the deletion erases it. It deletes no identity and no consent. The tests
// move the server's clock forwards only.

import { ACCOUNT_EVENT_KINDS } from "@nortfox/contract";
import { randomBytes, randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addCompatibleClient, addCompatibleConsent } from "../../../test/clients.ts";
import {
  activateServiceAccount,
  approveCompatible,
  issueCompatibleCode,
  issueServiceAccountToken,
  logInCompatible,
  openCompatibleRequest,
  redeemCompatibleCode,
  redeemCompatibleRefresh,
  reuseCompatibleCode,
  somePair,
  useCompatibleRequest,
} from "../../../test/compatible-login.ts";
import { INSUFFICIENT_PRIVILEGE, backendPid, begin, expectError, freshDatabase, inTransaction, untilWaitingForLock, type TestDatabase } from "../../../test/database.ts";
import { addIdentity, anonymously, asPerson, later, someEmail, tokenHash } from "../../../test/identities.ts";
import { aCompany, asMember } from "../../../test/memberships.ts";
import {
  INSERT_CONSENT,
  REDIRECT_URI,
  challengeOf,
  logIn,
  openRequest,
  redeemRefreshToken,
  registerClient,
  someVerifier,
  type Approver,
} from "../../../test/oauth.ts";
import { expectNoSecretsAtRest } from "../../../test/secrets.ts";

/** The server's clock when the rows are made. */
const T0 = new Date("2090-03-15T10:00:00.000Z");

const DAY = 24 * 60;

describe("the purge of expired login rows", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
  });

  afterAll(async () => {
    await db.close();
  });

  /** Runs the purge as the server does: as the app, in a transaction with only the channel, with its clock. */
  async function purge(at: Date): Promise<void> {
    await inTransaction(app, { channel: "rest" }, () => app.query("SELECT access.purge_expired($1)", [at]));
  }

  /** The ids left in `table`, sorted. */
  async function left(table: string, column = "id"): Promise<string[]> {
    return (await owner.query<{ id: string }>(`SELECT ${column}::text AS id FROM ${table} ORDER BY 1`)).rows.map((row) => row.id);
  }

  async function insert(sql: string, params: readonly unknown[]): Promise<string> {
    return (await owner.query<{ id: string }>(`${sql} RETURNING id::text`, [...params])).rows[0]?.id ?? "";
  }

  it("deletes a login challenge and a setup link at their end, and keeps them until then", async () => {
    const person = await addIdentity(owner);
    const challenge = (end: Date, used: Date | null = null): Promise<string> =>
      insert("INSERT INTO access.login_challenges (token_hash, identity_id, method, created_at, expires_at, used_at) VALUES ($1, $2, 'password-email', $3, $4, $5)", [
        tokenHash(),
        person,
        T0,
        end,
        used,
      ]);
    const link = (end: Date): Promise<string> => insert("INSERT INTO access.setup_tokens (token_hash, created_at, expires_at) VALUES ($1, $2, $3)", [tokenHash(), T0, end]);
    const soon = await challenge(later(T0, 20));
    const used = await challenge(later(T0, 20), later(T0, 1));
    const after = await challenge(later(T0, 40));
    const shortLink = await link(later(T0, 20));
    const longLink = await link(later(T0, 28 * DAY));
    await purge(later(T0, 19));
    expect(await left("access.login_challenges")).toEqual([soon, used, after].sort());
    await purge(later(T0, 20));
    expect(await left("access.login_challenges")).toEqual([after]);
    expect(await left("access.setup_tokens")).toEqual([longLink]);
    expect(shortLink).not.toBe(longLink);
    await purge(later(T0, 28 * DAY));
    expect(await left("access.login_challenges")).toEqual([]);
    expect(await left("access.setup_tokens")).toEqual([]);
  });

  it("keeps a used setup link past its end, since it names the identity it made, and the one it replaced", async () => {
    const [made, replaced] = [await addIdentity(owner), await addIdentity(owner)];
    const used = await insert("INSERT INTO access.setup_tokens (token_hash, created_at, expires_at, used_at, identity_id, replaces_identity_id) VALUES ($1, $2, $3, $2, $4, $5)", [
      tokenHash(),
      T0,
      later(T0, 20),
      made,
      replaced,
    ]);
    const stopped = await insert("INSERT INTO access.setup_tokens (token_hash, created_at, expires_at, superseded_at, replaces_identity_id) VALUES ($1, $2, $3, $2, $4)", [
      tokenHash(),
      T0,
      later(T0, 20),
      replaced,
    ]);
    await purge(later(T0, 19));
    expect(await left("access.setup_tokens")).toEqual([used, stopped].sort());
    await purge(later(T0, 365 * DAY));
    expect(await left("access.setup_tokens")).toEqual([used]);
    await expectNoSecretsAtRest(db);
  });

  it("deletes a session 30 days after it ended, and one that never ended 30 days after its 12 hours", async () => {
    const person = await addIdentity(owner);
    const session = (ended: Date | null): Promise<string> =>
      insert("INSERT INTO access.sessions (token_hash, identity_id, method, second_step, started_at, last_seen_at, ended_at, end_reason) VALUES ($1, $2, 'password-email', 'totp', $3, $3, $4, $5)", [
        tokenHash(),
        person,
        T0,
        ended,
        ended === null ? null : "logout",
      ]);
    const ended = await session(later(T0, 60));
    const open = await session(null);
    await purge(later(T0, 30 * DAY + 59));
    expect(await left("access.sessions")).toEqual([ended, open].sort());
    await purge(later(T0, 30 * DAY + 60));
    expect(await left("access.sessions")).toEqual([open]);
    await purge(later(T0, 30 * DAY + 12 * 60 - 1));
    expect(await left("access.sessions")).toEqual([open]);
    await purge(later(T0, 30 * DAY + 12 * 60));
    expect(await left("access.sessions")).toEqual([]);
  });

  it("deletes an attempt counter once its hour has passed and its lock has ended", async () => {
    const counter = (subject: string, locked: Date | null): Promise<unknown> =>
      owner.query(
        "INSERT INTO access.attempt_counters (subject, kind, window_started_at, failures, last_failure_at, locked_until) VALUES ($1, 'password', $2, 3, $2, $3)",
        [subject, T0, locked],
      );
    const plain = randomUUID();
    const locked = randomUUID();
    await counter(plain, null);
    await counter(locked, later(T0, 90));
    await purge(later(T0, 59));
    expect(await left("access.attempt_counters", "subject")).toEqual([plain, locked].sort());
    await purge(later(T0, 60));
    expect(await left("access.attempt_counters", "subject")).toEqual([locked]);
    await purge(later(T0, 89));
    expect(await left("access.attempt_counters", "subject")).toEqual([locked]);
    await purge(later(T0, 90));
    expect(await left("access.attempt_counters", "subject")).toEqual([]);
  });

  it("keeps each identity's 100 latest account events, and deletes no identity", async () => {
    const busy = await addIdentity(owner);
    const quiet = await addIdentity(owner);
    for (let count = 0; count < 103; count += 1) {
      await asPerson(app, busy, () => app.query("INSERT INTO access.account_events (identity_id, kind, details) VALUES ($1, 'sign-in', $2)", [busy, { count }]));
    }
    await asPerson(app, quiet, () => app.query("INSERT INTO access.account_events (identity_id, kind) VALUES ($1, 'logout')", [quiet]));
    await purge(T0);
    const kept = await owner.query<{ count: number }>("SELECT (details ->> 'count')::integer AS count FROM access.account_events WHERE identity_id = $1 ORDER BY at", [busy]);
    expect(kept.rows.map((row) => row.count)).toEqual(Array.from({ length: 100 }, (_unused, index) => index + 3));
    expect(await left("access.account_events", "identity_id")).toEqual([...Array.from({ length: 100 }, () => busy), quiet].sort());
    // A purge far in the future still deletes no identity.
    await purge(later(T0, 365 * DAY));
    const identities = await owner.query("SELECT id FROM access.identities WHERE id = ANY ($1::uuid[])", [[busy, quiet]]);
    expect(identities.rows).toHaveLength(2);
  });

  it("keeps an identity's failed sign-ins of the last hour past the 100, which the behandlingshistorik counts, by the database's clock", async () => {
    const busy = await addIdentity(owner);
    // Three failed sign-ins two hours ago, stamped as the database would have; the trigger that stamps the time is off for the insert.
    const superuser = await db.admin();
    await superuser.query("BEGIN");
    await superuser.query("SET LOCAL session_replication_role = replica");
    await superuser.query(
      "INSERT INTO access.account_events (identity_id, kind, details, at) SELECT $1, 'sign-in', '{\"outcome\": \"failed\", \"old\": true}', pg_catalog.clock_timestamp() - interval '2 hours' FROM generate_series(1, 3)",
      [busy],
    );
    await superuser.query("COMMIT");
    // Two logouts, then 101 failed sign-ins, now.
    for (let count = 0; count < 2; count += 1) {
      await asPerson(app, busy, () => app.query("INSERT INTO access.account_events (identity_id, kind) VALUES ($1, 'logout')", [busy]));
    }
    for (let count = 0; count < 101; count += 1) {
      await asPerson(app, busy, () => app.query("INSERT INTO access.account_events (identity_id, kind, details) VALUES ($1, 'sign-in', $2)", [busy, { outcome: "failed", count }]));
    }
    await purge(T0);
    const kept = await owner.query<{ kind: string; count: number | null }>(
      "SELECT kind, (details ->> 'count')::integer AS count FROM access.account_events WHERE identity_id = $1 ORDER BY at, id",
      [busy],
    );
    expect(kept.rows.map((row) => row.count)).toEqual(Array.from({ length: 101 }, (_unused, index) => index));
  });

  // The page Kontoaktivitet lists fewer kinds than the table holds, so its 100 lines are not the 100 latest events (issue 247, points 24
  // to 27). Both hundreds stay: the latest of every kind, and the latest that the page lists.
  describe("the events that the page Kontoaktivitet lists", () => {
    /** Adds `count` events of one kind to a person, one after the other. */
    async function add(person: string, count: number, kind: string, details: Readonly<Record<string, string>> = {}): Promise<void> {
      await asPerson(app, person, async () => {
        for (let each = 0; each < count; each += 1) {
          await app.query("INSERT INTO access.account_events (identity_id, kind, details) VALUES ($1, $2, $3)", [person, kind, details]);
        }
      });
    }

    /** How many events of each sort a person has: the kind, and what its details say of the outcome and the device. */
    async function kept(person: string): Promise<Record<string, number>> {
      const found = await owner.query<{ sort: string; count: number }>(
        `SELECT pg_catalog.concat_ws(' ', kind, details ->> 'outcome', details ->> 'device', details ->> 'mark') AS sort, count(*)::int AS count
         FROM access.account_events WHERE identity_id = $1 GROUP BY 1`,
        [person],
      );
      return Object.fromEntries(found.rows.map((row) => [row.sort, row.count]));
    }

    const SUCCEEDED = { outcome: "succeeded" };

    it("are kept past the 100 latest of any kind, and the rest go", async () => {
      const person = await addIdentity(owner);
      await add(person, 1, "sign-in", { ...SUCCEEDED, mark: "old" });
      await add(person, 1, "sign-in", { ...SUCCEEDED, device: "new" });
      await add(person, 1, "password-changed");
      await add(person, 1, "logout", { mark: "old" });
      await add(person, 60, "logout");
      await add(person, 60, "sign-in", SUCCEEDED);
      await purge(T0);
      // The 100 latest are 60 sign-ins and 40 logouts, and the two older ones that the page lists stay beside them.
      expect(await kept(person)).toEqual({ "sign-in succeeded": 60, logout: 40, "sign-in succeeded new": 1, "password-changed": 1 });
    });

    it("are kept to the 100 latest of them too, each person's by its own", async () => {
      const [person, other] = [await addIdentity(owner), await addIdentity(owner)];
      // Older than a hundred of the person's own, and older than the hundred listed ones that another person has: its place is counted among its own.
      await add(other, 1, "password-changed");
      await add(other, 100, "logout");
      await add(person, 3, "password-changed", { mark: "old" });
      await add(person, 100, "password-changed");
      await add(person, 100, "logout");
      await purge(T0);
      expect(await kept(person)).toEqual({ "password-changed": 100, logout: 100 });
      expect(await kept(other)).toEqual({ "password-changed": 1, logout: 100 });
    });

    // A sign-in from before the devices says nothing of its device, and an old event may say nothing at all: then nobody knows, and it is
    // not listed. The rule must still answer false and not NULL for it, or the purge would keep it for good.
    it("are no sign-ins that say nothing of their device, so those go as they did", async () => {
      const person = await addIdentity(owner);
      await add(person, 75, "sign-in", SUCCEEDED);
      await add(person, 75, "sign-in");
      await purge(T0);
      expect(await kept(person)).toEqual({ "sign-in succeeded": 25, "sign-in": 75 });
    });

    it("are told by access.is_listed_event, which the app may ask too: true or false for every kind of the contract, and for one it does not know", async () => {
      const listed = async (kind: string, details: Readonly<Record<string, unknown>> = {}): Promise<boolean | null | undefined> =>
        (await anonymously<{ listed: boolean | null }>(app, "SELECT access.is_listed_event($1, $2) AS listed", [kind, details]))[0]?.listed;
      for (const kind of ACCOUNT_EVENT_KINDS) {
        expect(await listed(kind), kind).toBe(!["sign-in", "logout"].includes(kind));
      }
      expect(await Promise.all(["device-removed", "other-devices-removed"].map((kind) => listed(kind, { browser: "chrome", platform: "windows" })))).toEqual([false, false]);
      expect(await listed("a-kind-of-later")).toBe(true);
      expect(await listed("sign-in", { outcome: "failed" })).toBe(true);
      expect(await listed("sign-in", { outcome: "succeeded", device: "new" })).toBe(true);
      expect(await listed("sign-in", { device: "new" })).toBe(true);
      expect(await listed("sign-in", { outcome: "succeeded" })).toBe(false);
      expect(await listed("sign-in", { outcome: "succeeded", device: "known" })).toBe(false);
      expect(await listed("sign-in", { outcome: null, device: null })).toBe(false);
    });
  });

  it("is the app's to run, and a reader's not", async () => {
    const reader = await db.connect("readerA");
    await expectError(reader.query("SELECT access.purge_expired($1)", [T0]), INSUFFICIENT_PRIVILEGE);
  });

  // The rows of the profile (migration 0012): a password reset link and a
  // pending e-mail change go at their end, used ones too; a recovery code
  // has no end, and goes once it is used, with the change that waited on it.
  describe("the rows of the profile", () => {
    const hmac = (): Buffer => randomBytes(32);

    it("deletes a password reset link and an e-mail change at their end, used ones too, and keeps them until then", async () => {
      const person = await addIdentity(owner);
      const other = await addIdentity(owner);
      const link = (end: Date, used: Date | null = null): Promise<string> =>
        insert("INSERT INTO access.reset_tokens (token_hash, identity_id, created_at, expires_at, used_at) VALUES ($1, $2, $3, $4, $5)", [tokenHash(), person, T0, end, used]);
      const change = (who: string, end: Date, used: Date | null = null): Promise<string> =>
        insert("INSERT INTO access.email_changes (identity_id, email, code_hmac, key_id, created_at, expires_at, used_at) VALUES ($1, $2, $3, 1, $4, $5, $6)", [
          who,
          someEmail(),
          hmac(),
          T0,
          end,
          used,
        ]);
      const soon = await link(later(T0, 20));
      const usedLink = await link(later(T0, 20), later(T0, 1));
      const longLink = await link(later(T0, 40));
      const soonChange = await change(person, later(T0, 20), later(T0, 1));
      const longChange = await change(other, later(T0, 40));
      await purge(later(T0, 19));
      expect(await left("access.reset_tokens")).toEqual([soon, usedLink, longLink].sort());
      expect(await left("access.email_changes")).toEqual([soonChange, longChange].sort());
      await purge(later(T0, 20));
      expect(await left("access.reset_tokens")).toEqual([longLink]);
      expect(await left("access.email_changes")).toEqual([longChange]);
      await purge(later(T0, 40));
      expect(await left("access.reset_tokens")).toEqual([]);
      expect(await left("access.email_changes")).toEqual([]);
    });

    it("deletes a recovery code once it is used, with the change that waited on it, and keeps an unused one for good", async () => {
      const [unused, used] = [await addIdentity(owner), await addIdentity(owner)];
      const code = (who: string, at: Date | null): Promise<string> =>
        insert("INSERT INTO access.recovery_codes (identity_id, code_hmac, key_id, created_at, used_at) VALUES ($1, $2, 1, $3, $4)", [who, hmac(), T0, at]);
      const kept = await code(unused, null);
      const gone = await code(used, null);
      const waiting = await insert(
        "INSERT INTO access.email_changes (identity_id, email, code_hmac, key_id, recovery_code_id, created_at, expires_at, used_at) VALUES ($1, $2, $3, 1, $4, $5, $6, $5)",
        [used, someEmail(), hmac(), gone, later(T0, 1), later(T0, 21)],
      );
      await owner.query("UPDATE access.recovery_codes SET used_at = $2 WHERE id = $1", [gone, later(T0, 1)]);
      await purge(later(T0, 2));
      expect(await left("access.recovery_codes")).toEqual([kept]);
      expect(await left("access.email_changes")).not.toContain(waiting);
      await purge(later(T0, 3650 * DAY));
      expect(await left("access.recovery_codes")).toEqual([kept]);
    });

    // The deletion of an identity erases its login and profile rows, but
    // for one that another transaction holds then, and a request in flight
    // can still write one just after it. The purge erases those. An event of
    // Kontoaktivitet reaches a deleted identity only from an insert that
    // began while the deletion ran, which then waits for the deletion's lock
    // on the identity and commits after it: the database adds none after.
    it("erases what a deleted identity still holds, as its deletion does, and leaves an active identity's rows", async () => {
      const [gone, active] = [await addIdentity(owner), await addIdentity(owner)];
      const deleter = await db.connect("owner");
      const inFlight = await db.connect("owner");
      const waiting = await backendPid(inFlight);
      await deleter.query("BEGIN");
      await deleter.query("UPDATE access.identities SET status = 'deleted', email = NULL, personal_identity_number = NULL, mobile = NULL WHERE id = $1", [gone]);
      const event = inFlight.query("INSERT INTO access.account_events (identity_id, kind) VALUES ($1, 'sign-in')", [gone]);
      await untilWaitingForLock(owner, waiting);
      await deleter.query("COMMIT");
      await event;
      await Promise.all([deleter.end(), inFlight.end()]);
      // What a request in flight wrote just after the deletion, for each identity.
      for (const person of [gone, active]) {
        await owner.query("INSERT INTO access.sessions (token_hash, identity_id, method, second_step, started_at, last_seen_at) VALUES ($1, $2, 'password-email', 'totp', $3, $3)", [
          tokenHash(),
          person,
          T0,
        ]);
        await owner.query("INSERT INTO access.known_devices (identity_id, device_hash, last_totp_at, last_used_at, created_at) VALUES ($1, $2, $3, $3, $3)", [person, tokenHash(), T0]);
        await owner.query("INSERT INTO access.attempt_counters (subject, kind, window_started_at, failures, last_failure_at) VALUES ($1, 'totp', $2, 1, $2)", [person, T0]);
      }
      await owner.query("INSERT INTO access.account_events (identity_id, kind) VALUES ($1, 'sign-in')", [active]);
      const of = async (person: string): Promise<number[]> =>
        (
          await owner.query<{ count: number }>(
            `SELECT count(*)::int AS count FROM access.sessions WHERE identity_id = $1::uuid
             UNION ALL SELECT count(*)::int FROM access.known_devices WHERE identity_id = $1::uuid
             UNION ALL SELECT count(*)::int FROM access.attempt_counters WHERE subject = $1::text
             UNION ALL SELECT count(*)::int FROM access.account_events WHERE identity_id = $1::uuid`,
            [person],
          )
        ).rows.map((row) => row.count);
      expect(await of(gone)).toEqual([1, 1, 1, 1]);
      await purge(T0);
      expect(await of(gone)).toEqual([0, 0, 0, 0]);
      expect(await of(active)).toEqual([1, 1, 1, 1]);
    });
  });

  // The rows of BankID and OIDC (migration 0013): a BankID order and an OIDC
  // request go at their end, used ones too. The links have no end: they go
  // with an unlink, or with their identity's deletion, which the purge
  // finishes for a row that a request in flight held or wrote.
  describe("the rows of BankID and OIDC", () => {
    const sealedOf = (length: number): Buffer => Buffer.concat([Buffer.from([1, 1]), randomBytes(length - 2)]);
    const nonce = (): string => randomBytes(32).toString("base64url");

    /** Adds a BankID login order as the owner, and gives its id. */
    function loginOrder(start: Date, end: Date, values: { readonly request?: string | null; readonly used?: Date | null } = {}): Promise<string> {
      return insert(
        `INSERT INTO access.bankid_orders (token_hash, purpose, binding_hash, oauth_request_id, kind, order_ref, qr_start_token, qr_start_secret, started_at, collected_at, expires_at)
         VALUES ($1, 'login', $2, $3, 'other-device', $4, $5, $6, $7, $7, $8)`,
        [tokenHash(), tokenHash(), values.request ?? null, randomUUID(), randomUUID(), sealedOf(66), start, end],
      );
    }

    /** Adds an OIDC request as the owner: a login, or a link of `link`'s identity and session; and gives its id. */
    function oidcRequest(start: Date, end: Date, link?: { readonly person: string; readonly session: string }, used: Date | null = null): Promise<string> {
      return insert(
        `INSERT INTO access.oidc_requests (state_hash, nonce, code_verifier, provider, purpose, identity_id, session_id, binding_hash, created_at, expires_at, used_at)
         VALUES ($1, $2, $3, 'google', $4, $5, $6, $7, $8, $9, $10)`,
        [tokenHash(), nonce(), sealedOf(73), link === undefined ? "login" : "link", link?.person ?? null, link?.session ?? null, link === undefined ? tokenHash() : null, start, end, used],
      );
    }

    it("deletes a BankID order and an OIDC request at their end, used ones too, and keeps them until then", async () => {
      const person = await addIdentity(owner);
      const soonOrder = await loginOrder(T0, later(T0, 10));
      const longOrder = await loginOrder(T0, later(T0, 30));
      const verification = await insert(
        `INSERT INTO access.bankid_orders (token_hash, purpose, identity_id, operation, change_hash, binding_hash, kind, order_ref, qr_start_token, qr_start_secret, started_at, collected_at, expires_at)
         VALUES ($1, 'verification', $2, 'deleteMe', $3, $3, 'other-device', $4, $5, $6, $7, $7, $8)`,
        [tokenHash(), person, randomBytes(32), randomUUID(), randomUUID(), sealedOf(66), T0, later(T0, 10)],
      );
      await owner.query("UPDATE access.bankid_orders SET status = 'complete', personal_identity_number = $2, used_at = $3 WHERE id = $1", [
        verification,
        "19900101-2385",
        later(T0, 1),
      ]);
      const soonRequest = await oidcRequest(T0, later(T0, 10), undefined, later(T0, 1));
      const longRequest = await oidcRequest(T0, later(T0, 30), { person, session: randomUUID() });
      await purge(later(T0, 9));
      expect(await left("access.bankid_orders")).toEqual([soonOrder, longOrder, verification].sort());
      expect(await left("access.oidc_requests")).toEqual([soonRequest, longRequest].sort());
      await purge(later(T0, 10));
      expect(await left("access.bankid_orders")).toEqual([longOrder]);
      expect(await left("access.oidc_requests")).toEqual([longRequest]);
      await purge(later(T0, 30));
      expect(await left("access.bankid_orders")).toEqual([]);
      expect(await left("access.oidc_requests")).toEqual([]);
    });

    // An order for this device keeps its start address sealed in its own row (slice 2f, part 2a), so the address goes with it.
    it("deletes a BankID order of either kind at its end, an order for this device with its sealed start address", async () => {
      const person = await addIdentity(owner);
      const thisDevice = (purpose: "login" | "verification", address: Buffer): Promise<string> =>
        insert(
          `INSERT INTO access.bankid_orders (token_hash, purpose, identity_id, operation, change_hash, binding_hash, kind, nonce_hash, start_address, order_ref, qr_start_token, qr_start_secret, started_at, collected_at, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'this-device', $7, $8, $9, $10, $11, $12, $12, $13)`,
          [
            tokenHash(),
            purpose,
            purpose === "verification" ? person : null,
            purpose === "verification" ? "deleteMe" : null,
            purpose === "verification" ? randomBytes(32) : null,
            tokenHash(),
            tokenHash(),
            address,
            randomUUID(),
            randomUUID(),
            sealedOf(66),
            T0,
            later(T0, 10),
          ],
        );
      const addresses = [sealedOf(41), sealedOf(69)];
      const orders = [await loginOrder(T0, later(T0, 10)), await thisDevice("login", addresses[0] ?? sealedOf(41)), await thisDevice("verification", addresses[1] ?? sealedOf(69))];
      const held = async (): Promise<number> =>
        (await owner.query<{ count: number }>("SELECT count(*)::int AS count FROM access.bankid_orders WHERE start_address = ANY ($1)", [addresses])).rows[0]?.count ?? -1;
      await purge(later(T0, 9));
      expect(await left("access.bankid_orders")).toEqual([...orders].sort());
      expect(await held()).toBe(2);
      await purge(later(T0, 10));
      expect(await left("access.bankid_orders")).toEqual([]);
      expect(await held()).toBe(0);
    });

    it("erases the OIDC links, the link requests and the BankID orders that a deleted identity still holds, and leaves an active identity's", async () => {
      const [gone, active] = [await addIdentity(owner), await addIdentity(owner)];
      await owner.query("UPDATE access.identities SET status = 'deleted', email = NULL, personal_identity_number = NULL, mobile = NULL WHERE id = $1", [gone]);
      // What a request in flight wrote just after the deletion, for each identity.
      for (const person of [gone, active]) {
        await owner.query("INSERT INTO access.oidc_links (identity_id, provider, subject, account_label, linked_at) VALUES ($1, 'google', $2, 'konto@example.com', $3)", [
          person,
          randomUUID(),
          T0,
        ]);
        await oidcRequest(T0, later(T0, 10), { person, session: randomUUID() });
        await insert(
          `INSERT INTO access.bankid_orders (token_hash, purpose, identity_id, operation, change_hash, binding_hash, kind, order_ref, qr_start_token, qr_start_secret, started_at, collected_at, expires_at)
           VALUES ($1, 'verification', $2, 'deleteMe', $3, $3, 'other-device', $4, $5, $6, $7, $7, $8)`,
          [tokenHash(), person, randomBytes(32), randomUUID(), randomUUID(), sealedOf(66), T0, later(T0, 10)],
        );
      }
      const of = async (person: string): Promise<number[]> =>
        (
          await owner.query<{ count: number }>(
            `SELECT count(*)::int AS count FROM access.oidc_links WHERE identity_id = $1
             UNION ALL SELECT count(*)::int FROM access.oidc_requests WHERE identity_id = $1
             UNION ALL SELECT count(*)::int FROM access.bankid_orders WHERE identity_id = $1`,
            [person],
          )
        ).rows.map((row) => row.count);
      expect(await of(gone)).toEqual([1, 1, 1]);
      await purge(T0);
      expect(await of(gone)).toEqual([0, 0, 0]);
      expect(await of(active)).toEqual([1, 1, 1]);
    });

    // A BankID order, an OIDC request and a login challenge name a session
    // or an authorization request by a plain id, with no foreign key (the
    // lock rule of 0012). So the purge deletes a session or a request past
    // its end with no wait while a row that names it is held.
    it("purges sessions and authorization requests past their end with no wait while an OIDC request, a BankID order or a login challenge that names them is held", async () => {
      const person = await addIdentity(owner);
      const [session] = await anonymously<{ id: string }>(app, "SELECT access.open_session($1, $2, 'password-email', 'totp', NULL, $3) AS id", [tokenHash(), person, T0]);
      await anonymously(app, "SELECT access.end_session($1, 'logout', $2)", [session?.id, T0]);
      const client = await registerClient(app, { at: T0 });
      const request = await openRequest(app, client.id, { at: T0 });
      const at = later(T0, 30 * DAY + 1);
      const link = await oidcRequest(later(at, -1), later(at, 10), { person, session: session?.id ?? "" });
      const order = await loginOrder(later(at, -1), later(at, 10), { request: request.id });
      const challenge = await insert(
        "INSERT INTO access.login_challenges (token_hash, identity_id, method, created_at, expires_at, oauth_request_id) VALUES ($1, $2, 'password-email', $3, $4, $5)",
        [tokenHash(), person, later(at, -1), later(at, 20), request.id],
      );
      const holder = await db.admin();
      try {
        await holder.query("BEGIN");
        await holder.query("SELECT 1 FROM access.oidc_requests WHERE id = $1 FOR UPDATE", [link]);
        await holder.query("SELECT 1 FROM access.bankid_orders WHERE id = $1 FOR UPDATE", [order]);
        await holder.query("SELECT 1 FROM access.login_challenges WHERE id = $1 FOR UPDATE", [challenge]);
        // The purge would fail on its lock timeout if it waited for a held row.
        await inTransaction(app, { channel: "rest" }, async () => {
          await app.query("SET LOCAL lock_timeout = '2s'");
          await app.query("SELECT access.purge_expired($1)", [at]);
        });
      } finally {
        await holder.query("COMMIT");
        await holder.end();
      }
      expect(await left("access.sessions")).not.toContain(session?.id);
      expect(await left("access.oauth_requests")).not.toContain(request.id);
      expect(await left("access.oidc_requests")).toContain(link);
      expect(await left("access.bankid_orders")).toContain(order);
      expect(await left("access.login_challenges")).toContain(challenge);
    });
  });

  // The compatible API's login (slice 2e, parts 4a and 4b). A client and a consent stay: a client is never purged, and the history names both.
  describe("the rows of the compatible API's login", () => {
    it("deletes an authorization request and a code at their end, used ones that gave no token too, and keeps them until then, and the consent for good", async () => {
      const company = await aCompany(app, "Testbolaget Gamma AB");
      const client = (await addCompatibleClient(app, company.id, company.asOwner, {}, T0)).row;
      const consent = (await addCompatibleConsent(app, company.id, company.membership, company.asOwner, { clientRowId: client.id })).id;
      const unused = await openCompatibleRequest(app, client.id, { at: T0 });
      const used = await openCompatibleRequest(app, client.id, { at: T0 });
      await useCompatibleRequest(app, used, later(T0, 1));
      const code = await issueCompatibleCode(app, company.id, company.asOwner, used.id, consent, tokenHash(), later(T0, 1));
      const usedAlso = await openCompatibleRequest(app, client.id, { at: T0 });
      await useCompatibleRequest(app, usedAlso, later(T0, 1));
      const usedCode = await issueCompatibleCode(app, company.id, company.asOwner, usedAlso.id, consent, tokenHash(), later(T0, 1));
      await owner.query("UPDATE access.compatible_codes SET used_at = $2 WHERE id = $1", [usedCode, later(T0, 2)]);
      await purge(later(T0, 9));
      expect(await left("access.compatible_requests")).toEqual([unused.id, used.id, usedAlso.id].sort());
      await purge(later(T0, 10));
      expect(await left("access.compatible_requests")).toEqual([]);
      expect(await left("access.compatible_codes")).toEqual([code, usedCode].sort());
      await purge(later(T0, 11));
      expect(await left("access.compatible_codes")).toEqual([]);
      expect(await left("access.compatible_consents")).toEqual([consent]);
      expect(await left("access.compatible_clients")).toEqual([client.id]);
    });

    it("deletes an access token an hour after its issue and a refresh token 45 days after its own, used and revoked ones too, and their used code with the last of them", async () => {
      const company = await aCompany(app, "Testbolaget Epsilon AB");
      const client = (await addCompatibleClient(app, company.id, company.asOwner, {}, T0)).row;
      const approver = { company: company.id, membership: company.membership, who: company.asOwner };
      const idsOf = async (table: string, hashes: readonly Buffer[]): Promise<string[]> =>
        (await owner.query<{ id: string }>(`SELECT id FROM ${table} WHERE token_hash = ANY ($1)`, [hashes])).rows.map((row) => row.id).sort();
      const login = await logInCompatible(app, client.id, approver, { at: T0 });
      // A refresh half an hour later: the used refresh token stays until its own end, beside the new one.
      const next = somePair();
      expect(await redeemCompatibleRefresh(app, client.id, login.pair.refresh, next, later(T0, 30))).toBe(true);
      const [firstAccess, nextAccess] = [await idsOf("access.compatible_access_tokens", [login.pair.access]), await idsOf("access.compatible_access_tokens", [next.access])];
      const [firstRefresh, nextRefresh] = [await idsOf("access.compatible_refresh_tokens", [login.pair.refresh]), await idsOf("access.compatible_refresh_tokens", [next.refresh])];
      // The used code stays while a token of its grant does, one of a refresh too, so its return is found and stops them.
      await purge(later(T0, 59));
      expect(await left("access.compatible_codes")).toEqual([login.codeId]);
      expect(await left("access.compatible_access_tokens")).toEqual([...firstAccess, ...nextAccess].sort());
      await purge(later(T0, 60));
      expect(await left("access.compatible_access_tokens")).toEqual(nextAccess);
      await purge(later(T0, 90));
      expect(await left("access.compatible_access_tokens")).toEqual([]);
      expect(await left("access.compatible_refresh_tokens")).toEqual([...firstRefresh, ...nextRefresh].sort());
      await purge(later(T0, 45 * DAY - 1));
      expect(await left("access.compatible_refresh_tokens")).toEqual([...firstRefresh, ...nextRefresh].sort());
      await purge(later(T0, 45 * DAY));
      expect(await left("access.compatible_refresh_tokens")).toEqual(nextRefresh);
      expect(await left("access.compatible_codes")).toEqual([login.codeId]);
      await purge(later(T0, 45 * DAY + 30));
      expect(await left("access.compatible_refresh_tokens")).toEqual([]);
      expect(await left("access.compatible_codes")).toEqual([]);
      // A revoked token goes at its end too, and not before.
      const stopped = await logInCompatible(app, client.id, approver, { at: later(T0, 46 * DAY) });
      await reuseCompatibleCode(app, client.id, stopped.code, later(T0, 46 * DAY + 1));
      await purge(later(T0, 46 * DAY + 59));
      expect(await left("access.compatible_access_tokens")).toHaveLength(1);
      expect(await left("access.compatible_codes")).toEqual([stopped.codeId]);
      await purge(later(T0, 91 * DAY));
      expect(await left("access.compatible_codes")).toEqual([]);
      expect(await left("access.compatible_access_tokens")).toEqual([]);
      expect(await left("access.compatible_refresh_tokens")).toEqual([]);
      expect(await left("access.compatible_consents")).toEqual(expect.arrayContaining([login.consent, stopped.consent]));
    });

    it("deletes a token of a client's own credentials at its own end, revoked or not, and keeps the service account and its consent", async () => {
      const company = await aCompany(app, "Testbolaget Zeta AB");
      const client = (await addCompatibleClient(app, company.id, company.asOwner, {}, T0)).row;
      const approver = { company: company.id, membership: company.membership, who: company.asOwner };
      const serviceAccount = (await activateServiceAccount(app, client.id, approver)) ?? "";
      const { consent } = await approveCompatible(app, client.id, { ...approver, serviceAccount }, { at: T0 });
      const [first, second] = [tokenHash(), tokenHash()];
      expect(await issueServiceAccountToken(app, client.id, consent, ["bookkeeping"], first, T0)).toBe(true);
      expect(await issueServiceAccountToken(app, client.id, consent, ["bookkeeping"], second, later(T0, 30))).toBe(true);
      const kept = async (): Promise<Buffer[]> =>
        (await owner.query<{ token_hash: Buffer }>("SELECT token_hash FROM access.compatible_access_tokens WHERE compatible_client_id = $1 ORDER BY created_at", [client.id])).rows.map((row) => row.token_hash);
      await purge(later(T0, 59));
      expect(await kept()).toEqual([first, second]);
      await asMember(app, company.id, company.asOwner, "UPDATE access.compatible_consents SET revoked_at = pg_catalog.clock_timestamp() WHERE id = $1", [consent]);
      await purge(later(T0, 60));
      expect(await kept()).toEqual([second]);
      await purge(later(T0, 90));
      expect(await kept()).toEqual([]);
      expect(await left("access.compatible_consents")).toContain(consent);
      expect((await owner.query("SELECT FROM access.service_accounts WHERE id = $1", [serviceAccount])).rowCount).toBe(1);
    });

    it("keeps the used code of a login, and of a refresh, that comes in the last moment and commits while the purge waits for it", async () => {
      const company = await aCompany(app, "Testbolaget Zeta AB");
      const client = (await addCompatibleClient(app, company.id, company.asOwner, {}, T0)).row;
      const approver = { company: company.id, membership: company.membership, who: company.asOwner };
      const [program, purger] = [await db.connect("app"), await db.connect("app")];
      const pid = await backendPid(purger);
      /** Runs `use` in a transaction that is still open when the purge of `at` comes, and commits it once the purge waits. */
      const whilePurging = async (at: Date, use: () => Promise<void>): Promise<void> => {
        await begin(program, { channel: "compatible" });
        try {
          await use();
          const purged = inTransaction(purger, { channel: "rest" }, () => purger.query("SELECT access.purge_expired($1)", [at]));
          await untilWaitingForLock(app, pid);
          await program.query("COMMIT");
          await purged;
        } catch (error) {
          await program.query("ROLLBACK");
          throw error;
        }
      };
      const { code, codeId } = await approveCompatible(app, client.id, approver, { at: T0 });
      const [first, last] = [somePair(), somePair()];
      await whilePurging(later(T0, 10), async () => {
        expect(await redeemCompatibleCode(program, client.id, code, first, { at: later(T0, 9) })).toBe("issued");
      });
      expect(await left("access.compatible_codes")).toEqual([codeId]);
      // The one refresh token left ends 45 days after the login, and is used a minute before that.
      const end = later(T0, 45 * DAY + 9);
      await whilePurging(end, async () => {
        expect(await redeemCompatibleRefresh(program, client.id, first.refresh, last, later(end, -1))).toBe(true);
      });
      expect(await left("access.compatible_codes")).toEqual([codeId]);
      expect(await left("access.compatible_refresh_tokens")).toHaveLength(1);
      // The code goes with the last of its tokens.
      await purge(later(end, 45 * DAY));
      expect(await left("access.compatible_codes")).toEqual([]);
    });

    it("deletes a request past its end with no wait while a sign-in's row that names it is held", async () => {
      const company = await aCompany(app, "Testbolaget Delta AB");
      const client = (await addCompatibleClient(app, company.id, company.asOwner, {}, T0)).row;
      const request = await openCompatibleRequest(app, client.id, { at: T0 });
      const person = await addIdentity(owner);
      const challenge = await insert(
        "INSERT INTO access.login_challenges (token_hash, identity_id, method, created_at, expires_at, compatible_request_id) VALUES ($1, $2, 'password-email', $3, $4, $5)",
        [tokenHash(), person, T0, later(T0, 20), request.id],
      );
      const holder = await db.admin();
      try {
        await holder.query("BEGIN");
        await holder.query("SELECT 1 FROM access.login_challenges WHERE id = $1 FOR UPDATE", [challenge]);
        // The purge would fail on its lock timeout if it waited for the held row.
        await inTransaction(app, { channel: "rest" }, async () => {
          await app.query("SET LOCAL lock_timeout = '2s'");
          await app.query("SELECT access.purge_expired($1)", [later(T0, 10)]);
        });
      } finally {
        await holder.query("COMMIT");
        await holder.end();
      }
      expect(await left("access.compatible_requests")).not.toContain(request.id);
      expect(await left("access.login_challenges")).toContain(challenge);
    });
  });

  describe("the rows of the MCP login", () => {
    /** The company's owner, approving in it. */
    let approver: Approver;

    beforeAll(async () => {
      const company = await aCompany(app, "Testbolaget Alfa AB");
      approver = { company: company.id, membership: company.membership, who: company.asOwner };
    });

    /** The ids of `table`'s rows among `ids`, sorted. */
    async function kept(table: string, ids: readonly (string | null)[]): Promise<string[]> {
      return (await owner.query<{ id: string }>(`SELECT id::text AS id FROM ${table} WHERE id = ANY ($1::uuid[]) ORDER BY 1`, [ids])).rows.map((row) => row.id);
    }

    it("deletes an authorization request, a code and an access token at their end, used and revoked ones too, and keeps them until then", async () => {
      const client = await registerClient(app, { at: T0 });
      // A request that is never used ends at 10 minutes. A login's request is used at 1 minute, its code
      // issued then and used at 2, ending at 11, and its access token issued at 2, ending at 62.
      const open = await openRequest(app, client.id, { at: T0 });
      const login = await logIn(app, approver, { client });
      const revoked = await logIn(app, approver, { client });
      await anonymously(app, "SELECT * FROM access.revoke_oauth_token($1, $2, $3)", [revoked.tokens.accessHash, client.clientId, later(T0, 3)]);
      const requests = [open.id, login.request.id, revoked.request.id];
      const codes = [login.approval.codeId, revoked.approval.codeId];
      const accessTokens = [login.tokens.accessTokenId, revoked.tokens.accessTokenId];
      await purge(later(T0, 9));
      expect(await kept("access.oauth_requests", requests)).toEqual([...requests].sort());
      await purge(later(T0, 10));
      expect(await kept("access.oauth_requests", requests)).toEqual([]);
      expect(await kept("access.oauth_codes", codes)).toEqual([...codes].sort());
      await purge(later(T0, 11));
      expect(await kept("access.oauth_codes", codes)).toEqual([]);
      await purge(later(T0, 61));
      expect(await kept("access.oauth_access_tokens", accessTokens)).toEqual([...accessTokens].sort());
      await purge(later(T0, 62));
      expect(await kept("access.oauth_access_tokens", accessTokens)).toEqual([]);
      await expectNoSecretsAtRest(db);
    });

    it("deletes a refresh token at its end, used and revoked ones too, also while its family lives on, and keeps it until then", async () => {
      // The first refresh token is issued at 2 minutes and used at 30; the one it gave ends 45 days after 30 minutes.
      const login = await logIn(app, approver);
      const refreshed = await redeemRefreshToken(app, login.tokens.refreshHash, { clientId: login.client.clientId, at: later(T0, 30) });
      // A family that the client revoked, which ends 45 days after 2 minutes.
      const other = await logIn(app, approver, { client: login.client });
      await anonymously(app, "SELECT * FROM access.revoke_oauth_token($1, $2, $3)", [other.tokens.refreshHash, login.client.clientId, later(T0, 3)]);
      const family = [login.tokens.refreshTokenId, refreshed.refreshTokenId];
      const revoked = [other.tokens.refreshTokenId];
      await purge(later(T0, 2 + 45 * DAY - 1));
      expect(await kept("access.oauth_refresh_tokens", [...family, ...revoked])).toEqual([...family, ...revoked].sort());
      await purge(later(T0, 2 + 45 * DAY));
      expect(await kept("access.oauth_refresh_tokens", [...family, ...revoked])).toEqual([refreshed.refreshTokenId]);
      // The used one is gone: it comes back as an unknown token, past its end, and changes nothing.
      expect((await redeemRefreshToken(app, login.tokens.refreshHash, { clientId: login.client.clientId, at: later(T0, 2 + 45 * DAY) })).outcome).toBeNull();
      await purge(later(T0, 30 + 45 * DAY - 1));
      expect(await kept("access.oauth_refresh_tokens", family)).toEqual([refreshed.refreshTokenId]);
      await purge(later(T0, 30 + 45 * DAY));
      expect(await kept("access.oauth_refresh_tokens", family)).toEqual([]);
    });

    it("keeps no used refresh token past its end in a family that keeps rotating, and still finds the reuse of one that lasts", async () => {
      // A client that refreshes every 40 days: its family never ends, since each new token lasts 45 days from its own issue.
      const login = await logIn(app, approver);
      const clientId = login.client.clientId;
      const day40 = await redeemRefreshToken(app, login.tokens.refreshHash, { clientId, at: later(T0, 40 * DAY) });
      const day80 = await redeemRefreshToken(app, day40.refreshHash, { clientId, at: later(T0, 80 * DAY) });
      const day120 = await redeemRefreshToken(app, day80.refreshHash, { clientId, at: later(T0, 120 * DAY) });
      expect([day40.outcome, day80.outcome, day120.outcome]).toEqual(["issued", "issued", "issued"]);
      const ids = [login.tokens.refreshTokenId, day40.refreshTokenId, day80.refreshTokenId, day120.refreshTokenId];
      // At 121 days, the tokens of 2 minutes and of 40 days have passed their end; those of 80 and 120 days have not.
      await purge(later(T0, 121 * DAY));
      expect(await kept("access.oauth_refresh_tokens", ids)).toEqual([day80.refreshTokenId, day120.refreshTokenId].sort());
      // The used token of 80 days still lasts, so its reuse is found, and revokes the family's live one.
      expect((await redeemRefreshToken(app, day80.refreshHash, { clientId, at: later(T0, 121 * DAY) })).outcome).toBe("reused");
      expect((await redeemRefreshToken(app, day120.refreshHash, { clientId, at: later(T0, 121 * DAY) })).outcome).toBe("reused");
    });

    it("leaves the same refresh tokens when it runs during a refresh at a token's end as when it runs after the refresh", async () => {
      // Two families whose live refresh tokens end at different times: each is refreshed 1 ms before its end, once
      // with the purge after the refresh's commit, and once with the purge started while the refresh had not committed.
      const holder = await db.connect("app");
      const purger = await db.connect("app");
      const pid = await backendPid(purger);
      const outcomes: Record<string, unknown> = {};
      for (const [order, minute] of [["serial", 10], ["raced", 20]] as const) {
        const login = await logIn(app, approver);
        const clientId = login.client.clientId;
        // The live token of the family ends at `minute` + 45 days.
        const live = await redeemRefreshToken(app, login.tokens.refreshHash, { clientId, at: later(T0, minute) });
        const end = later(T0, minute + 45 * DAY);
        const at = new Date(end.getTime() - 1);
        const accessHash = tokenHash();
        const refreshHash = tokenHash();
        const redeem = (client: Client): Promise<unknown> =>
          client.query("SELECT * FROM access.redeem_oauth_refresh_token($1, $2, NULL, $3, $4, $5, $6, $7)", [
            live.refreshHash,
            clientId,
            accessHash,
            refreshHash,
            at,
            later(at, 60),
            later(at, 45 * DAY),
          ]);
        if (order === "serial") {
          await inTransaction(holder, { channel: "rest" }, () => redeem(holder));
          await purge(end);
        } else {
          await begin(holder, { channel: "rest" });
          try {
            await redeem(holder);
            const purging = inTransaction(purger, { channel: "rest" }, () => purger.query("SELECT access.purge_expired($1)", [end]));
            await untilWaitingForLock(app, pid);
            await holder.query("COMMIT");
            await purging;
          } catch (error) {
            await holder.query("ROLLBACK");
            throw error;
          }
        }
        const newest = (await owner.query<{ id: string }>("SELECT id::text AS id FROM access.oauth_refresh_tokens WHERE token_hash = $1", [refreshHash])).rows[0]?.id ?? "";
        const left = await kept("access.oauth_refresh_tokens", [live.refreshTokenId, newest]);
        // The used token comes back 5 minutes later; then the new one is refreshed.
        const replay = await redeemRefreshToken(app, live.refreshHash, { clientId, at: later(end, 5) });
        const next = await redeemRefreshToken(app, refreshHash, { clientId, at: later(end, 6) });
        outcomes[order] = { usedKept: left.includes(live.refreshTokenId ?? ""), newestKept: left.includes(newest), replay: replay.outcome, next: next.outcome };
      }
      expect(outcomes["raced"]).toEqual(outcomes["serial"]);
      // A used token past its end is gone in both orders, and the new one lives on.
      expect(outcomes["serial"]).toEqual({ usedKept: false, newestKept: true, replay: null, next: "issued" });
    });

    it("deletes a client that has opened no request and has no consent 24 hours after its registration, keeps one with a consent, and deletes no consent", async () => {
      const unused = await registerClient(app, { at: T0 });
      const consented = await registerClient(app, { at: T0 });
      const login = await logIn(app, approver, { client: consented });
      // A request for a redirect URI that is not the client's opens nothing, and keeps nothing.
      expect((await openRequest(app, unused.id, { redirectUri: "https://annan.example/cb", at: later(T0, 5) })).id).toBeNull();
      await purge(later(T0, DAY - 1));
      expect(await kept("access.oauth_clients", [unused.id, consented.id])).toEqual([unused.id, consented.id].sort());
      await purge(later(T0, DAY));
      expect(await kept("access.oauth_clients", [unused.id, consented.id])).toEqual([consented.id]);
      await purge(later(T0, 365 * DAY));
      expect(await kept("access.oauth_clients", [consented.id])).toEqual([consented.id]);
      expect(await kept("access.consents", [login.approval.consent.id])).toEqual([login.approval.consent.id]);
    });

    // A client keeps its registration (RFC 7591) and registers again only
    // when the token endpoint refuses it. One whose person has not approved
    // it yet holds no code and no refresh token, so it never reaches the
    // token endpoint: it sends its next person to the authorization endpoint
    // with the same client id. So the purge keeps a client that has opened a
    // request until 30 days after its last one.
    it("keeps a client that has opened a request and has no consent until 30 days after its last request, and then deletes it", async () => {
      const waiting = await registerClient(app, { at: T0 });
      const first = await openRequest(app, waiting.id, { at: later(T0, 5) });
      // Its person comes back a day and more later: the client is still there, and opens another request.
      await purge(later(T0, 2 * DAY));
      expect(await kept("access.oauth_clients", [waiting.id])).toEqual([waiting.id]);
      expect(await kept("access.oauth_requests", [first.id])).toEqual([]);
      const last = later(T0, 20 * DAY);
      expect((await openRequest(app, waiting.id, { at: last })).id).toEqual(expect.any(String));
      await purge(later(last, 30 * DAY - 1));
      expect(await kept("access.oauth_clients", [waiting.id])).toEqual([waiting.id]);
      await purge(later(last, 30 * DAY));
      expect(await kept("access.oauth_clients", [waiting.id])).toEqual([]);
    });

    it("waits for a request that opens and stamps the client: keeps the client when the request commits, and deletes it when the request rolls back", async () => {
      const holder = await db.connect("app");
      const purger = await db.connect("app");
      const pid = await backendPid(purger);
      for (const ending of ["commit", "rollback"] as const) {
        // A client that has opened no request, which the purge at its 24 hours would delete.
        const client = await registerClient(app, { at: T0 });
        const at = later(T0, DAY - 1);
        await begin(holder, { channel: "rest" });
        try {
          const opened = await holder.query<{ id: string | null }>("SELECT access.open_oauth_request($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) AS id", [
            tokenHash(),
            client.id,
            REDIRECT_URI,
            ["profile"],
            challengeOf(someVerifier()),
            null,
            null,
            tokenHash(),
            at,
            later(at, 10),
          ]);
          expect(opened.rows[0]?.id).toEqual(expect.any(String));
          const purging = inTransaction(purger, { channel: "rest" }, () => purger.query("SELECT access.purge_expired($1)", [later(T0, DAY)]));
          await untilWaitingForLock(app, pid);
          await holder.query(ending === "commit" ? "COMMIT" : "ROLLBACK");
          await purging;
        } catch (error) {
          await holder.query("ROLLBACK");
          throw error;
        }
        expect(await kept("access.oauth_clients", [client.id]), ending).toEqual(ending === "commit" ? [client.id] : []);
      }
    });

    it("waits for an approval that holds the client: keeps the client when the approval gives its first consent, and deletes it when the approval ends without one", async () => {
      const holder = await db.connect("app");
      const purger = await db.connect("app");
      const pid = await backendPid(purger);
      for (const ending of ["consent", "rollback"] as const) {
        const client = await registerClient(app, { at: T0 });
        const at = later(T0, DAY - 1);
        // The server's request lasts 10 minutes, so its client outlives it by 30 days. This one outlives the
        // purge below, so the purge waits for the client's row alone, as it would if the server's clock jumped.
        const request = await openRequest(app, client.id, { at, expiresAt: later(at, 31 * DAY) });
        await begin(holder, { company: approver.company, ...approver.who, channel: "rest" });
        try {
          expect((await holder.query("SELECT * FROM access.use_oauth_request($1, $2, $3)", [request.hash, request.binding, at])).rows).toHaveLength(1);
          // The purge at the end of the 30 days after the client's request.
          const purging = inTransaction(purger, { channel: "rest" }, () => purger.query("SELECT access.purge_expired($1)", [later(at, 30 * DAY)]));
          await untilWaitingForLock(app, pid);
          if (ending === "consent") {
            await holder.query(INSERT_CONSENT, [approver.company, approver.membership, client.id, ["profile"]]);
            await holder.query("COMMIT");
          } else {
            await holder.query("ROLLBACK");
          }
          await purging;
        } catch (error) {
          await holder.query("ROLLBACK");
          throw error;
        }
        expect(await kept("access.oauth_clients", [client.id]), ending).toEqual(ending === "consent" ? [client.id] : []);
      }
    });
  });
});
