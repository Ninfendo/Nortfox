// SPDX-License-Identifier: AGPL-3.0-only

// The tables of BankID and OIDC (issue 12, the login identity 2, 5 and 9;
// plan 2.6, 2.16 and 2.17; migration 0013). Two secret install-wide tables,
// which the app reaches only through the database's functions, and one
// person table:
//
// - access.bankid_orders: a BankID order. NortFox's own order id (nfb_) is
//   kept only as its hash. A login order is bound to the login cookie, by
//   its hash, and may serve an authorization request, by its row's id. It
//   names its identity once it completes, together with the personnummer it
//   completed with. A verification order names its identity, the operation
//   and the SHA-256 of the change it is for. Each keeps the provider's order
//   reference, its qrStartToken, the time the provider answered the start and
//   the QR start secret, sealed. It moves from pending once: to failed, to
//   complete, or, for a login whose identity has not turned BankID on, to the
//   first BankID login's password step. It works once. Since slice 2f's
//   part 2a every order has its kind, and a verification order is bound to
//   the session that started it, by the hash of the session's token: the
//   orders here are for another device, and the cases of the two kinds are
//   in bankid-orders-table.db.test.ts.
// - access.oidc_requests: a request to an OIDC provider, to sign in or to
//   link an account. Its state is a NortFox token (nff_), kept only as its
//   hash; the code verifier is sealed. A login request is bound to the login
//   cookie, and may serve an authorization request, whose nfq_ id it keeps
//   sealed. A link request names its identity and its session. It works once.
//   Since 0028 a login request keeps the hash of the device cookie that its
//   browser held at the start, or that another sign-in there set meanwhile.
// - access.oidc_links: the provider accounts linked to an identity, each with
//   the label it showed at link time, which finds no account.
//
// No new table has a foreign key to a session or an authorization request: a
// row names one by a plain id, which a lookup reads only joined to a live row
// (the lock rule of 0012). A function that writes a person's login rows locks
// the identity's row first, and acts only for an active identity. The tests
// move the server's clock forwards only.

import { createHash, randomBytes, randomUUID } from "node:crypto";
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
  failureOf,
  freshDatabase,
  inTransaction,
  untilWaitingForLock,
  type Settings,
  type TestDatabase,
} from "../../../test/database.ts";
import { DELETE_IDENTITY, PERSONAL_IDENTITY_NUMBERS, addIdentity, addPassword, anonymously, asPerson, later, phcString, tokenHash } from "../../../test/identities.ts";
import { openRequest, registerClient } from "../../../test/oauth.ts";
import { expectNoSecretsAtRest } from "../../../test/secrets.ts";
import { InstallKey } from "../../auth/install-key.ts";
import { open, seal } from "../../auth/secret-box.ts";
import { newToken, tokenHash as hashOfToken } from "../../auth/tokens.ts";

/** PostgreSQL's SQLSTATE for a foreign key that refused a row. */
const FOREIGN_KEY_VIOLATION = "23503";

/** The server's clock when the rows are made. */
const T0 = new Date("2090-03-15T10:00:00.000Z");

/** The two secret tables. */
const SECRET_TABLES = ["access.bankid_orders", "access.oidc_requests"] as const;

/** A made-up sealed value of `length` bytes in the sealed form: version 1, key id 1, then the nonce, the ciphertext and the tag. */
function sealedOf(length: number): Buffer {
  return Buffer.concat([Buffer.from([1, 1]), randomBytes(length - 2)]);
}

/** A sealed QR start secret: a UUID's 36 characters, sealed (66 bytes). */
const someQrSecret = (): Buffer => sealedOf(66);

/** A sealed code verifier of 43 characters (73 bytes). */
const someVerifier = (): Buffer => sealedOf(73);

/** A sealed nfq_ id: 47 characters (77 bytes). */
const someSealedRequest = (): Buffer => sealedOf(77);

/** The hash of the token of the session that starts each verification order here, which alone finds and uses it. */
const SESSION = tokenHash();

/** A nonce as the server makes one: 32 random bytes in base64url, 43 characters. */
const someNonce = (): string => randomBytes(32).toString("base64url");

/** The SHA-256 of a change's canonical JSON. */
const changeHashOf = (change: unknown): Buffer => createHash("sha256").update(JSON.stringify(change), "utf8").digest();

/** The first row of a query, or undefined. */
async function first<T>(rows: Promise<T[]>): Promise<T | undefined> {
  return (await rows)[0];
}

interface Column {
  readonly name: string;
  readonly type: string;
  readonly nullable: boolean;
}

const column = (name: string, type: string, nullable = false): Column => ({ name, type, nullable });
const UUID = "uuid";
const TIME = "timestamp with time zone";

describe("the tables of BankID and OIDC", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Connections of their own as the app, for the parallel calls and the waits. */
  const parallel: Client[] = [];
  const pair = (): [Client, Client] => {
    const [one, two] = parallel;
    if (one === undefined || two === undefined) {
      throw new Error("The parallel connections are not open.");
    }
    return [one, two];
  };

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    for (let count = 0; count < 4; count += 1) {
      parallel.push(await db.connect("app"));
    }
  });

  afterAll(async () => {
    await expectNoSecretsAtRest(db);
    await db.close();
  });

  async function columnsOf(table: string): Promise<Column[]> {
    const found = await owner.query<Column>(
      `SELECT a.attname::text AS name, pg_catalog.format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable
       FROM pg_catalog.pg_attribute AS a
       WHERE a.attrelid = $1::pg_catalog.regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`,
      [table],
    );
    return found.rows;
  }

  /**
   * Gives an identity a personnummer of the fixture guard's list, as the
   * owner. The list has three, and each is held once: the owner first deletes
   * the identity that holds it, if any, which frees it.
   */
  async function giveNumber(person: string, number: string): Promise<void> {
    await owner.query(DELETE_IDENTITY.replace("WHERE id = $1", "WHERE personal_identity_number = $1"), [number]);
    await owner.query("UPDATE access.identities SET personal_identity_number = $2 WHERE id = $1", [person, number]);
  }

  /** A new identity with a password and the personnummer `number`, and BankID on when `bankid` is set. */
  async function numbered(number: string, bankid = false): Promise<{ person: string; password: string }> {
    const person = await addIdentity(owner);
    const password = await addPassword(owner, person);
    await giveNumber(person, number);
    if (bankid) {
      await owner.query("UPDATE access.identities SET bankid_enabled_at = $2 WHERE id = $1", [person, T0]);
    }
    return { person, password };
  }

  /** Runs `sql` as the app in a transaction of `person`, a user, and gives its rows. */
  function asThePerson<T extends object>(client: Client, person: string, sql: string, params: readonly unknown[]): Promise<T[]> {
    return asPerson(client, person, async () => (await client.query<T>(sql, [...params])).rows);
  }

  /** Opens a session of `person`, as a sign-in does, and gives its id. */
  async function sessionOf(person: string, at = T0): Promise<string> {
    const [row] = await anonymously<{ id: string }>(app, "SELECT access.open_session($1, $2, 'password-email', 'totp', NULL, $3) AS id", [tokenHash(), person, at]);
    return row?.id ?? "";
  }

  /**
   * Runs `call` on a connection of its own while another transaction deletes
   * `person`'s identity: the call waits for the deletion's lock on the
   * identity's row, and gives what it gives once the deletion has committed.
   */
  async function afterDeletion<T>(person: string, call: (client: Client) => Promise<T>): Promise<T> {
    const [deleting, calling] = pair();
    const pid = await backendPid(calling);
    await begin(deleting, { actor: person, kind: "user", channel: "rest" });
    try {
      await deleting.query(DELETE_IDENTITY, [person]);
      const waited = call(calling);
      await untilWaitingForLock(app, pid);
      await deleting.query("COMMIT");
      return await waited;
    } catch (error) {
      await deleting.query("ROLLBACK");
      throw error;
    }
  }

  describe("the columns", () => {
    it("keeps the order id and the state only as their hashes, and the QR start secret, the code verifier and an nfq_ id only sealed", async () => {
      expect(await columnsOf("access.bankid_orders")).toEqual([
        column("id", UUID),
        column("token_hash", "bytea"),
        column("purpose", "text"),
        column("identity_id", UUID, true),
        column("operation", "text", true),
        column("change_hash", "bytea", true),
        column("binding_hash", "bytea", true),
        column("oauth_request_id", UUID, true),
        column("order_ref", "text"),
        column("qr_start_token", "text"),
        column("qr_start_secret", "bytea"),
        column("started_at", TIME),
        column("expires_at", TIME),
        column("status", "text"),
        column("personal_identity_number", "text", true),
        column("used_at", TIME, true),
        column("kind", "text"),
        column("nonce_hash", "bytea", true),
        column("start_address", "bytea", true),
        column("unknown_person", "boolean"),
        column("collected_at", TIME),
        column("hint_code", "text", true),
        column("maintenance_count", "smallint"),
        column("failed_on_own_error", "boolean"),
        column("open_asks", "smallint"),
        column("compatible_request_id", UUID, true),
      ]);
      expect(await columnsOf("access.oidc_requests")).toEqual([
        column("id", UUID),
        column("state_hash", "bytea"),
        column("nonce", "text"),
        column("code_verifier", "bytea"),
        column("provider", "text"),
        column("purpose", "text"),
        column("identity_id", UUID, true),
        column("session_id", UUID, true),
        column("binding_hash", "bytea", true),
        column("oauth_request_id", UUID, true),
        column("oauth_request_token", "bytea", true),
        column("created_at", TIME),
        column("expires_at", TIME),
        column("used_at", TIME, true),
        column("compatible_request_id", UUID, true),
        column("device_hash", "bytea", true),
      ]);
      expect(await columnsOf("access.oidc_links")).toEqual([
        column("id", UUID),
        column("identity_id", UUID),
        column("provider", "text"),
        column("tid", UUID, true),
        column("subject", "text"),
        column("account_label", "text"),
        column("linked_at", TIME),
      ]);
      expect((await columnsOf("access.login_challenges")).slice(-2)).toEqual([column("oauth_request_id", UUID, true), column("compatible_request_id", UUID, true)]);
    });

    // The lock rule of 0012: the erasure and the purge skip a held row, so
    // no row that they delete may be one that a skipped row points to, or the
    // delete waits for the held row. So a row names a session or an
    // authorization request by a plain id, and nothing points to the new rows.
    it("gives no new table a foreign key to a session or an authorization request, and no table one to a new table", async () => {
      const keys = await owner.query<{ name: string; from: string; to: string }>(
        `SELECT k.conname AS name, k.conrelid::pg_catalog.regclass::text AS from, k.confrelid::pg_catalog.regclass::text AS to
         FROM pg_catalog.pg_constraint AS k
         WHERE k.contype = 'f' AND (
           k.conrelid = ANY ('{access.bankid_orders,access.oidc_requests,access.oidc_links,access.login_challenges}'::pg_catalog.regclass[])
           OR k.confrelid = ANY ('{access.bankid_orders,access.oidc_requests,access.oidc_links}'::pg_catalog.regclass[])
         )
         ORDER BY 1`,
      );
      expect(keys.rows).toEqual([
        { name: "bankid_orders_identity_id_fkey", from: "access.bankid_orders", to: "access.identities" },
        { name: "login_challenges_identity_id_fkey", from: "access.login_challenges", to: "access.identities" },
        { name: "oidc_links_identity_id_fkey", from: "access.oidc_links", to: "access.identities" },
        { name: "oidc_requests_identity_id_fkey", from: "access.oidc_requests", to: "access.identities" },
      ]);
    });

    it("lets the app read and write neither secret table directly, only read its person's own links, and a reader nothing", async () => {
      for (const table of SECRET_TABLES) {
        await expectError(app.query(`SELECT * FROM ${table}`), INSUFFICIENT_PRIVILEGE, /permission denied for table/);
        await expectError(app.query(`INSERT INTO ${table} DEFAULT VALUES`), INSUFFICIENT_PRIVILEGE, /permission denied for table/);
        await expectError(app.query(`UPDATE ${table} SET id = id`), INSUFFICIENT_PRIVILEGE, /permission denied for table/);
        await expectError(app.query(`DELETE FROM ${table}`), INSUFFICIENT_PRIVILEGE, /permission denied for table/);
      }
      const alva = await addIdentity(owner);
      const bodil = await addIdentity(owner);
      for (const [person, subject] of [
        [alva, "alva-subject"],
        [bodil, "bodil-subject"],
      ] as const) {
        await owner.query("INSERT INTO access.oidc_links (identity_id, provider, subject, account_label, linked_at) VALUES ($1, 'google', $2, $3, $4)", [
          person,
          `${subject}-${randomUUID()}`,
          `${subject}@example.com`,
          T0,
        ]);
      }
      const seen = (settings: Settings): Promise<string[]> =>
        inTransaction(app, settings, async () => (await app.query<{ id: string }>("SELECT identity_id AS id FROM access.oidc_links ORDER BY 1")).rows.map((row) => row.id));
      expect(await seen({ actor: alva, kind: "user", channel: "rest" })).toEqual([alva]);
      expect(await seen({ actor: bodil, kind: "integration", viaKind: "api-token", viaId: randomUUID(), channel: "rest" })).toEqual([bodil]);
      expect(await seen({ channel: "rest" })).toEqual([]);
      expect(await seen({ actor: alva, kind: "system", channel: "rest" })).toEqual([]);
      // The app writes no link itself: the functions below do.
      for (const sql of [
        "INSERT INTO access.oidc_links (identity_id, provider, subject, account_label, linked_at) VALUES ($1, 'apple', 'x', 'x', pg_catalog.now())",
        "UPDATE access.oidc_links SET account_label = 'x' WHERE identity_id = $1",
        "DELETE FROM access.oidc_links WHERE identity_id = $1",
      ]) {
        await expectError(asPerson(app, alva, () => app.query(sql, [alva])), INSUFFICIENT_PRIVILEGE, /permission denied for table oidc_links/);
      }
      const reader = await db.connect("readerA");
      try {
        for (const table of [...SECRET_TABLES, "access.oidc_links"]) {
          await expectError(reader.query(`SELECT * FROM ${table}`), INSUFFICIENT_PRIVILEGE, /permission denied for table/);
        }
        await expectError(reader.query("SELECT * FROM access.bankid_login_order($1, $2, $3)", [tokenHash(), tokenHash(), T0]), INSUFFICIENT_PRIVILEGE, /permission denied for function/);
        await expectError(reader.query("SELECT * FROM access.oidc_login_identity('google', NULL, 'x')"), INSUFFICIENT_PRIVILEGE, /permission denied for function/);
      } finally {
        await reader.end();
      }
    });
  });

  describe("the authorization request that a sign-in serves", () => {
    /** Opens a login challenge for `person`, as a right password does, for the authorization request `request`, and gives its id. */
    function openChallenge(hash: Buffer, person: string, request: string | null): Promise<string | null | undefined> {
      return first(
        anonymously<{ id: string | null }>(app, "SELECT access.open_challenge($1, $2, 'password-email', NULL, $3, $4, $5) AS id", [hash, person, T0, later(T0, 20), request]),
      ).then((row) => row?.id);
    }

    function requestOfChallenge(hash: Buffer, at: Date): Promise<string | null | undefined> {
      return first(anonymously<{ oauth_request_id: string | null }>(app, "SELECT oauth_request_id FROM access.challenge_by_token($1, $2)", [hash, at])).then(
        (row) => row?.oauth_request_id,
      );
    }

    function clientOf(request: string | null, binding: Buffer, at: Date): Promise<{ client_id: string; client_name: string }[]> {
      return anonymously(app, "SELECT client_id, client_name FROM access.oauth_client_of_request($1, $2, $3)", [request, binding, at]);
    }

    it("keeps the request's row id on a login challenge, and gives it only while the request lives", async () => {
      const client = await registerClient(app, { name: "Kodassistenten", at: T0 });
      const request = await openRequest(app, client.id, { at: T0 });
      const person = await addIdentity(owner);
      const hash = tokenHash();
      const id = await openChallenge(hash, person, request.id);
      const kept = await owner.query("SELECT oauth_request_id FROM access.login_challenges WHERE id = $1", [id]);
      expect(kept.rows).toEqual([{ oauth_request_id: request.id }]);
      expect(await requestOfChallenge(hash, later(T0, 1))).toBe(request.id);
      // A challenge without one gives none, and the old six arguments open one.
      const bare = tokenHash();
      await anonymously(app, "SELECT access.open_challenge($1, $2, 'password-email', NULL, $3, $4)", [bare, person, T0, later(T0, 20)]);
      expect(await requestOfChallenge(bare, later(T0, 1))).toBeNull();
      // From the request's end on the challenge names none, and once the purge has deleted the request too, while the challenge stays.
      expect(await requestOfChallenge(hash, later(T0, 10))).toBeNull();
      await inTransaction(app, { channel: "rest" }, () => app.query("SELECT access.purge_expired($1)", [later(T0, 10)]));
      expect(await owner.query("SELECT count(*)::int AS count FROM access.oauth_requests WHERE id = $1", [request.id])).toMatchObject({ rows: [{ count: 0 }] });
      expect(await requestOfChallenge(hash, later(T0, 11))).toBeNull();
      // Nor once the request is used.
      const used = await openRequest(app, client.id, { at: T0 });
      const usedHash = tokenHash();
      await openChallenge(usedHash, person, used.id);
      await anonymously(app, "SELECT * FROM access.use_oauth_request($1, $2, $3)", [used.hash, used.binding, later(T0, 1)]);
      expect(await requestOfChallenge(usedHash, later(T0, 2))).toBeNull();
      // A plain id: one that names no request is kept as given, and never gives one.
      const nowhere = tokenHash();
      await openChallenge(nowhere, person, randomUUID());
      expect(await requestOfChallenge(nowhere, later(T0, 1))).toBeNull();
    });

    it("gives the client of a live request bound to the login cookie by the request's id, and none for another cookie, a used, an ended or an unknown request", async () => {
      const client = await registerClient(app, { name: "Kodassistenten", at: T0 });
      const request = await openRequest(app, client.id, { at: T0 });
      expect(await clientOf(request.id, request.binding, later(T0, 1))).toEqual([{ client_id: client.clientId, client_name: "Kodassistenten" }]);
      expect(await clientOf(request.id, tokenHash(), later(T0, 1))).toEqual([]);
      expect(await clientOf(request.id, request.binding, later(T0, 10))).toEqual([]);
      expect(await clientOf(randomUUID(), request.binding, later(T0, 1))).toEqual([]);
      expect(await clientOf(null, request.binding, later(T0, 1))).toEqual([]);
      await anonymously(app, "SELECT * FROM access.use_oauth_request($1, $2, $3)", [request.hash, request.binding, later(T0, 1)]);
      expect(await clientOf(request.id, request.binding, later(T0, 2))).toEqual([]);
    });
  });

  describe("the BankID orders", () => {
    interface NewLogin {
      readonly hash?: Buffer;
      readonly binding?: Buffer;
      readonly request?: string | null;
      readonly orderRef?: string;
      readonly qrStartToken?: string;
      readonly qrStartSecret?: Buffer;
      readonly at?: Date;
      readonly end?: Date;
    }

    /** Opens a login order, as startBankIdLogin does once the provider has answered, and gives its id. */
    function openLogin(client: Client, order: NewLogin = {}): Promise<string | null | undefined> {
      const at = order.at ?? T0;
      return first(
        anonymously<{ id: string | null }>(client, "SELECT access.open_bankid_login($1, $2, $3, 'other-device', NULL, NULL, $4, $5, $6, $7, $8) AS id", [
          order.hash ?? tokenHash(),
          order.binding ?? tokenHash(),
          order.request ?? null,
          order.orderRef ?? randomUUID(),
          order.qrStartToken ?? randomUUID(),
          order.qrStartSecret ?? someQrSecret(),
          at,
          order.end ?? later(at, 10),
        ]),
      ).then((row) => row?.id);
    }

    interface NewVerification {
      readonly hash?: Buffer;
      readonly operation?: string;
      readonly change?: Buffer;
      readonly at?: Date;
      readonly end?: Date;
    }

    /** Opens a verification order of `person`, as startBankIdVerification does, and gives its id. */
    function openVerification(client: Client, person: string, order: NewVerification = {}): Promise<string | null | undefined> {
      const at = order.at ?? T0;
      return first(
        asThePerson<{ id: string | null }>(client, person, "SELECT access.open_bankid_verification($1, $2, 'other-device', NULL, NULL, $3, $4, $5, $6, $7, $8, $9) AS id", [
          order.hash ?? tokenHash(),
          SESSION,
          order.operation ?? "deleteMe",
          order.change ?? changeHashOf({ confirmation: true }),
          randomUUID(),
          randomUUID(),
          someQrSecret(),
          at,
          order.end ?? later(at, 10),
        ]),
      ).then((row) => row?.id);
    }

    interface LoginOrderRow {
      readonly order_id: string;
      readonly status: string;
      readonly order_ref: string;
      readonly qr_start_token: string;
      readonly qr_start_secret: Buffer;
      readonly started_at: Date;
      readonly expires_at: Date;
      readonly identity_id: string | null;
      readonly identity_status: string | null;
      readonly personal_identity_number: string | null;
      readonly oauth_request_id: string | null;
      readonly kind: string;
      readonly nonce_hash: Buffer | null;
      readonly start_address: Buffer | null;
      readonly unknown_person: boolean;
      readonly hint_code: string | null;
      readonly failed_on_own_error: boolean;
      /** The compatible client's request it serves (compatible-request-sign-in.db.test.ts has one that does). */
      readonly compatible_request_id: string | null;
    }

    function loginOrder(hash: Buffer, binding: Buffer, at = T0): Promise<LoginOrderRow[]> {
      return anonymously<LoginOrderRow>(app, "SELECT * FROM access.bankid_login_order($1, $2, $3)", [hash, binding, at]);
    }

    function complete(client: Client, order: string, number: string, at = later(T0, 1)): Promise<{ identity_id: string | null; bankid_enabled: boolean }[]> {
      return anonymously(client, "SELECT identity_id, bankid_enabled FROM access.complete_bankid_login($1, $2, $3)", [order, number, at]);
    }

    /** The step's outcome: confirmed, login-changed or no-step. */
    function confirm(client: Client, person: string, order: string, binding: Buffer, password: string, at = later(T0, 2)): Promise<string | undefined> {
      return first(asThePerson<{ done: string }>(client, person, "SELECT access.confirm_bankid_login($1, $2, $3, $4) AS done", [order, binding, password, at])).then(
        (row) => row?.done,
      );
    }

    async function orderRow(id: string | null | undefined): Promise<Record<string, unknown> | undefined> {
      return (
        await owner.query<Record<string, unknown>>("SELECT status, identity_id, personal_identity_number, used_at FROM access.bankid_orders WHERE id = $1", [id])
      ).rows[0];
    }

    async function bankidOf(person: string): Promise<Date | null | undefined> {
      return (await owner.query<{ at: Date | null }>("SELECT bankid_enabled_at AS at FROM access.identities WHERE id = $1", [person])).rows[0]?.at;
    }

    it("opens a login order bound to the login cookie, with the provider's answer, and gives it by its hash and that cookie while it lives", async () => {
      const client = await registerClient(app, { at: T0 });
      const request = await openRequest(app, client.id, { at: T0 });
      const token = newToken("bankidOrder");
      const hash = hashOfToken(token);
      const binding = request.binding;
      const secret = someQrSecret();
      const id = await openLogin(app, { hash, binding, request: request.id, orderRef: "131daac9-16c6-4618-beb0-365768f37288", qrStartToken: "67df3917-fa0d-44e5-b327-edcc928297f8", qrStartSecret: secret });
      const row: LoginOrderRow = {
        order_id: String(id),
        status: "pending",
        order_ref: "131daac9-16c6-4618-beb0-365768f37288",
        qr_start_token: "67df3917-fa0d-44e5-b327-edcc928297f8",
        qr_start_secret: secret,
        started_at: T0,
        expires_at: later(T0, 10),
        identity_id: null,
        identity_status: null,
        personal_identity_number: null,
        oauth_request_id: request.id,
        kind: "other-device",
        nonce_hash: null,
        start_address: null,
        unknown_person: false,
        hint_code: null,
        failed_on_own_error: false,
        compatible_request_id: null,
      };
      expect(await loginOrder(hash, binding, later(T0, 1))).toEqual([row]);
      // None by a wrong hash, by another browser's cookie, or from its end on.
      expect(await loginOrder(tokenHash(), binding, later(T0, 1))).toEqual([]);
      expect(await loginOrder(hash, tokenHash(), later(T0, 1))).toEqual([]);
      expect(await loginOrder(hash, binding, later(T0, 10))).toEqual([]);
      // The request it serves only while that request lives.
      expect(await loginOrder(hash, binding, later(T0, 9))).toEqual([{ ...row, oauth_request_id: request.id }]);
      await anonymously(app, "SELECT * FROM access.use_oauth_request($1, $2, $3)", [request.hash, request.binding, later(T0, 2)]);
      expect(await loginOrder(hash, binding, later(T0, 3))).toEqual([{ ...row, oauth_request_id: null }]);
      // It is a login order: it names no identity, operation or change, and keeps the token only as its hash.
      const kept = await owner.query("SELECT purpose, identity_id, operation, change_hash FROM access.bankid_orders WHERE id = $1", [id]);
      expect(kept.rows).toEqual([{ purpose: "login", identity_id: null, operation: null, change_hash: null }]);
      await expectNoSecretsAtRest(db);
    });

    it("keeps the QR start secret only sealed, under the install key's id, and the hashes, the provider's data and the operation in their forms", async () => {
      const key = new InstallKey(7, randomBytes(32));
      const clear = randomUUID();
      const order = randomUUID();
      const sealed = seal(key, "provider-secret v1", Buffer.from(clear, "utf8"), [order]);
      expect(sealed[1]).toBe(7);
      expect(await openLogin(app, { qrStartSecret: sealed })).toEqual(expect.any(String));
      expect(open(key, "provider-secret v1", sealed, [order])?.toString("utf8")).toBe(clear);
      // The secret in clear, and a sealed form of another version, of no key or of a wrong length, are refused.
      for (const bad of [
        Buffer.from(clear, "utf8"),
        Buffer.from(`${clear}${clear}`, "utf8"),
        Buffer.concat([Buffer.from([2, 7]), randomBytes(64)]),
        Buffer.concat([Buffer.from([1, 0]), randomBytes(64)]),
        sealedOf(45),
        sealedOf(287),
      ]) {
        await expectError(openLogin(app, { qrStartSecret: bad }), CHECK_VIOLATION, /bankid_orders_qr_start_secret_sealed/);
      }
      expect(await openLogin(app, { qrStartSecret: sealedOf(46) })).toEqual(expect.any(String));
      expect(await openLogin(app, { qrStartSecret: sealedOf(286) })).toEqual(expect.any(String));
      await expectError(openLogin(app, { hash: randomBytes(31) }), CHECK_VIOLATION, /bankid_orders_token_hash_form/);
      await expectError(openLogin(app, { binding: randomBytes(33) }), CHECK_VIOLATION, /bankid_orders_binding_hash_form/);
      const hash = tokenHash();
      await openLogin(app, { hash });
      await expectError(openLogin(app, { hash }), UNIQUE_VIOLATION, /bankid_orders_token_hash_key/);
      for (const bad of ["", "two words", "x".repeat(256), "rad\n"]) {
        await expectError(openLogin(app, { orderRef: bad }), CHECK_VIOLATION, /bankid_orders_order_ref_form/);
        await expectError(openLogin(app, { qrStartToken: bad }), CHECK_VIOLATION, /bankid_orders_qr_start_token_form/);
      }
      const person = (await numbered(PERSONAL_IDENTITY_NUMBERS[0])).person;
      for (const bad of ["", "DeleteMe", "delete-me", `d${"e".repeat(100)}`]) {
        await expectError(openVerification(app, person, { operation: bad }), CHECK_VIOLATION, /bankid_orders_operation_form/);
      }
      await expectError(openVerification(app, person, { change: randomBytes(31) }), CHECK_VIOLATION, /bankid_orders_change_hash_form/);
    });

    it("holds each purpose's form, the personnummer only on a complete order, the password step only for a login, and a use only of a complete order", async () => {
      const person = await addIdentity(owner);
      const insert = (values: Record<string, unknown>): Promise<unknown> => {
        const row: Record<string, unknown> = {
          token_hash: tokenHash(),
          purpose: "login",
          binding_hash: tokenHash(),
          kind: "other-device",
          order_ref: randomUUID(),
          qr_start_token: randomUUID(),
          qr_start_secret: someQrSecret(),
          started_at: T0,
          collected_at: T0,
          expires_at: later(T0, 10),
          ...values,
        };
        const names = Object.keys(row);
        return owner.query(`INSERT INTO access.bankid_orders (${names.join(", ")}) VALUES (${names.map((_, place) => `$${String(place + 1)}`).join(", ")})`, Object.values(row));
      };
      const verification = { purpose: "verification", binding_hash: SESSION, identity_id: person, operation: "deleteMe", change_hash: changeHashOf({}) };
      await expectError(insert({ binding_hash: null }), CHECK_VIOLATION, /bankid_orders_login_form/);
      await expectError(insert({ operation: "deleteMe" }), CHECK_VIOLATION, /bankid_orders_login_form/);
      await expectError(insert({ change_hash: changeHashOf({}) }), CHECK_VIOLATION, /bankid_orders_login_form/);
      await expectError(insert({ identity_id: person }), CHECK_VIOLATION, /bankid_orders_login_form/);
      await expectError(insert({ ...verification, identity_id: null }), CHECK_VIOLATION, /bankid_orders_verification_form/);
      await expectError(insert({ ...verification, operation: null }), CHECK_VIOLATION, /bankid_orders_verification_form/);
      await expectError(insert({ ...verification, change_hash: null }), CHECK_VIOLATION, /bankid_orders_verification_form/);
      await expectError(insert({ ...verification, binding_hash: null }), CHECK_VIOLATION, /bankid_orders_verification_form/);
      await expectError(insert({ ...verification, oauth_request_id: randomUUID() }), CHECK_VIOLATION, /bankid_orders_verification_form/);
      await expectError(insert({ purpose: "signing" }), CHECK_VIOLATION, /bankid_orders_purpose_known/);
      await insert(verification);
      await insert({ oauth_request_id: randomUUID() });
      // Made only pending: the status, the personnummer and the use come with a collect.
      await expectRefusal(insert({ status: "complete", identity_id: person, personal_identity_number: PERSONAL_IDENTITY_NUMBERS[1] }), "immutable_field", {
        field: "status",
        operation: "create",
      });
      const id = (await owner.query<{ id: string }>("SELECT id FROM access.bankid_orders WHERE identity_id = $1", [person])).rows[0]?.id;
      const change = (set: string, params: readonly unknown[] = []): Promise<unknown> => owner.query(`UPDATE access.bankid_orders SET ${set} WHERE id = $1`, [id, ...params]);
      await expectError(change("personal_identity_number = $2", [PERSONAL_IDENTITY_NUMBERS[1]]), CHECK_VIOLATION, /bankid_orders_number_when_complete/);
      await expectError(change("status = 'complete'"), CHECK_VIOLATION, /bankid_orders_number_when_complete/);
      await expectError(change("status = 'password-step', personal_identity_number = $2", [PERSONAL_IDENTITY_NUMBERS[1]]), CHECK_VIOLATION, /bankid_orders_verification_form/);
      await expectError(change("used_at = $2", [T0]), CHECK_VIOLATION, /bankid_orders_used_when_complete/);
      // Since slice 2f's part 2a the rules refuse a move to an unknown status first; with the triggers off, the check still does.
      await expectRefusal(change("status = 'lost'"), "immutable_field", { field: "status", operation: "update" });
      const superuser = await db.admin();
      try {
        await superuser.query("BEGIN");
        await superuser.query("SET LOCAL session_replication_role = replica");
        await expectError(superuser.query("UPDATE access.bankid_orders SET status = 'lost' WHERE id = $1", [id]), CHECK_VIOLATION, /bankid_orders_status_known/);
      } finally {
        await superuser.query("ROLLBACK");
      }
      await expectError(change("status = 'complete', personal_identity_number = '19900101-238'"), CHECK_VIOLATION, /bankid_orders_personal_identity_number_form/);
      await change("status = 'failed'");
      expect(await orderRow(id)).toMatchObject({ status: "failed", personal_identity_number: null, used_at: null });
    });

    it("moves an order from pending once, to failed, complete or the password step, for every role", async () => {
      const failed = await openLogin(app);
      await owner.query("UPDATE access.bankid_orders SET status = 'failed' WHERE id = $1", [failed]);
      for (const status of ["pending", "complete", "password-step"]) {
        await expectRefusal(owner.query("UPDATE access.bankid_orders SET status = $2 WHERE id = $1", [failed, status]), "immutable_field", { field: "status", operation: "update" });
      }
      // The same status again is no change.
      await owner.query("UPDATE access.bankid_orders SET status = 'failed' WHERE id = $1", [failed]);
    });

    it.each([
      ["order_ref", "'another-reference'"],
      ["qr_start_token", "'another-token'"],
      ["qr_start_secret", "pg_catalog.decode(pg_catalog.repeat('0101', 33), 'hex')"],
      ["started_at", "started_at + interval '1 second'"],
      ["identity_id", "pg_catalog.gen_random_uuid()"],
      ["personal_identity_number", `'${PERSONAL_IDENTITY_NUMBERS[2]}'`],
      ["used_at", "used_at + interval '1 second'"],
    ])("never changes an order's %s once it is set, nor clears it, for every role", async (name, other) => {
      const { person } = await numbered(PERSONAL_IDENTITY_NUMBERS[1], true);
      const id = await openLogin(app);
      expect(await complete(app, String(id), PERSONAL_IDENTITY_NUMBERS[1])).toEqual([{ identity_id: person, bankid_enabled: true }]);
      for (const value of [other, "NULL"]) {
        await expectRefusal(owner.query(`UPDATE access.bankid_orders SET ${name} = ${value} WHERE id = $1`, [id]), "immutable_field", { field: name, operation: "update" });
      }
      await owner.query(`UPDATE access.bankid_orders SET ${name} = ${name} WHERE id = $1`, [id]);
    });

    it("completes a login order for the active identity with the personnummer: at once when BankID is on, and with the password step when it is not", async () => {
      const on = await numbered(PERSONAL_IDENTITY_NUMBERS[0], true);
      const id = await openLogin(app);
      expect(await complete(app, String(id), PERSONAL_IDENTITY_NUMBERS[0], later(T0, 1))).toEqual([{ identity_id: on.person, bankid_enabled: true }]);
      expect(await orderRow(id)).toEqual({ status: "complete", identity_id: on.person, personal_identity_number: PERSONAL_IDENTITY_NUMBERS[0], used_at: later(T0, 1) });
      const off = await numbered(PERSONAL_IDENTITY_NUMBERS[1]);
      const hash = tokenHash();
      const binding = tokenHash();
      const waiting = await openLogin(app, { hash, binding });
      expect(await complete(app, String(waiting), PERSONAL_IDENTITY_NUMBERS[1], later(T0, 1))).toEqual([{ identity_id: off.person, bankid_enabled: false }]);
      expect(await orderRow(waiting)).toEqual({ status: "password-step", identity_id: off.person, personal_identity_number: PERSONAL_IDENTITY_NUMBERS[1], used_at: null });
      // The order waits, unused, for its password step, and gives its identity.
      expect(await loginOrder(hash, binding, later(T0, 2))).toEqual([
        expect.objectContaining({ status: "password-step", identity_id: off.person, identity_status: "active", personal_identity_number: PERSONAL_IDENTITY_NUMBERS[1] }),
      ]);
      // A used order, and one that is no longer pending, is completed no more.
      expect(await complete(app, String(id), PERSONAL_IDENTITY_NUMBERS[0], later(T0, 2))).toEqual([]);
      expect(await complete(app, String(waiting), PERSONAL_IDENTITY_NUMBERS[1], later(T0, 2))).toEqual([]);
      // Nor one from its end on.
      const ended = await openLogin(app, { end: later(T0, 10) });
      expect(await complete(app, String(ended), PERSONAL_IDENTITY_NUMBERS[0], later(T0, 10))).toEqual([]);
      expect(await orderRow(ended)).toMatchObject({ status: "pending", identity_id: null });
    });

    // Since slice 2f's part 2a the order fails, and since part 2b the server commits that failure.
    it("writes nowhere a personnummer that no active identity has: the order fails and names no one", async () => {
      const id = await openLogin(app);
      const free = await owner.query<{ held: boolean }>("SELECT EXISTS (SELECT FROM access.identities WHERE personal_identity_number = $1) AS held", [PERSONAL_IDENTITY_NUMBERS[2]]);
      if (free.rows[0]?.held === true) {
        await owner.query(DELETE_IDENTITY.replace("WHERE id = $1", "WHERE personal_identity_number = $1"), [PERSONAL_IDENTITY_NUMBERS[2]]);
      }
      expect(await complete(app, String(id), PERSONAL_IDENTITY_NUMBERS[2])).toEqual([{ identity_id: null, bankid_enabled: false }]);
      expect(await orderRow(id)).toEqual({ status: "failed", identity_id: null, personal_identity_number: null, used_at: null });
    });

    it("completes a login order once from two parallel collects", async () => {
      const { person } = await numbered(PERSONAL_IDENTITY_NUMBERS[2], true);
      const id = String(await openLogin(app));
      const done = await Promise.all(pair().map((client) => complete(client, id, PERSONAL_IDENTITY_NUMBERS[2])));
      expect(done.flat()).toEqual([{ identity_id: person, bankid_enabled: true }]);
    });

    it("completes no login order for an identity whose deletion it waited for", async () => {
      const { person } = await numbered(PERSONAL_IDENTITY_NUMBERS[0], true);
      const id = String(await openLogin(app));
      expect(await afterDeletion(person, (client) => complete(client, id, PERSONAL_IDENTITY_NUMBERS[0]))).toEqual([{ identity_id: null, bankid_enabled: false }]);
      expect(await orderRow(id)).toMatchObject({ status: "failed", identity_id: null, personal_identity_number: null });
    });

    describe("the first BankID login's password step", () => {
      /** An identity whose BankID is off, and a login order of it at the password step. */
      async function atPasswordStep(number: string, binding = tokenHash()): Promise<{ person: string; password: string; order: string; binding: Buffer }> {
        const { person, password } = await numbered(number);
        const order = String(await openLogin(app, { binding }));
        await complete(app, order, number);
        return { person, password, order, binding };
      }

      it("turns BankID on once, with the password that the step checked, and uses the order once", async () => {
        const step = await atPasswordStep(PERSONAL_IDENTITY_NUMBERS[0]);
        expect(await bankidOf(step.person)).toBeNull();
        expect(await confirm(app, step.person, step.order, step.binding, step.password, later(T0, 2))).toBe("confirmed");
        expect(await bankidOf(step.person)).toEqual(later(T0, 2));
        expect(await orderRow(step.order)).toMatchObject({ status: "password-step", used_at: later(T0, 2) });
        // A used order is at the step no more, though the login holds.
        expect(await confirm(app, step.person, step.order, step.binding, step.password, later(T0, 3))).toBe("no-step");
        // Another browser's order at the step, of the same identity: the step gives its session, and BankID stays on from the first.
        const second = String(await openLogin(app, { binding: step.binding }));
        expect(await complete(app, second, PERSONAL_IDENTITY_NUMBERS[0])).toEqual([{ identity_id: step.person, bankid_enabled: true }]);
        expect(await bankidOf(step.person)).toEqual(later(T0, 2));
      });

      it("refuses another password, another browser's cookie, another person, an ended order and one that gives its session at collect, and says why", async () => {
        const step = await atPasswordStep(PERSONAL_IDENTITY_NUMBERS[1]);
        // The login it was checked against does not hold: another password hash, another person, no person.
        expect(await confirm(app, step.person, step.order, step.binding, phcString())).toBe("login-changed");
        const stranger = await addIdentity(owner);
        await addPassword(owner, stranger, step.password);
        expect(await confirm(app, stranger, step.order, step.binding, step.password)).toBe("login-changed");
        expect(await first(anonymously<{ done: string }>(app, "SELECT access.confirm_bankid_login($1, $2, $3, $4) AS done", [step.order, step.binding, step.password, later(T0, 2)]))).toEqual({
          done: "login-changed",
        });
        // The login holds, but the order is not this browser's, or is past its end.
        expect(await confirm(app, step.person, step.order, tokenHash(), step.password)).toBe("no-step");
        expect(await confirm(app, step.person, step.order, step.binding, step.password, later(T0, 10))).toBe("no-step");
        expect(await bankidOf(step.person)).toBeNull();
        expect(await bankidOf(stranger)).toBeNull();
        expect(await orderRow(step.order)).toMatchObject({ used_at: null });
        // A password changed since the step read it: the step holds the login it checked.
        await asPerson(app, step.person, () => app.query("SELECT access.set_password($1, $2)", [phcString(), later(T0, 1)]));
        expect(await confirm(app, step.person, step.order, step.binding, step.password)).toBe("login-changed");
        expect(await bankidOf(step.person)).toBeNull();
      });

      it("uses the order once from two parallel confirms", async () => {
        const step = await atPasswordStep(PERSONAL_IDENTITY_NUMBERS[2]);
        const done = await Promise.all(pair().map((client) => confirm(client, step.person, step.order, step.binding, step.password)));
        expect([...done].sort()).toEqual(["confirmed", "no-step"]);
      });

      it("locks the identity's row first, FOR NO KEY UPDATE, and confirms nothing for an identity whose deletion it waited for", async () => {
        const step = await atPasswordStep(PERSONAL_IDENTITY_NUMBERS[0]);
        expect(await afterDeletion(step.person, (client) => confirm(client, step.person, step.order, step.binding, step.password))).toBe("login-changed");
        // A confirm that holds the row makes a share lock of it, as a password step takes, wait for it.
        const again = await atPasswordStep(PERSONAL_IDENTITY_NUMBERS[1]);
        const [holding, waiting] = pair();
        const pid = await backendPid(waiting);
        await begin(holding, { actor: again.person, kind: "user", channel: "rest" });
        try {
          expect((await holding.query<{ done: string }>("SELECT access.confirm_bankid_login($1, $2, $3, $4) AS done", [again.order, again.binding, again.password, later(T0, 2)])).rows).toEqual([
            { done: "confirmed" },
          ]);
          const shared = asPerson(waiting, again.person, () => waiting.query("SELECT 1 FROM access.identities WHERE id = $1 FOR SHARE", [again.person]));
          await untilWaitingForLock(app, pid);
          await holding.query("COMMIT");
          await shared;
        } catch (error) {
          await holding.query("ROLLBACK");
          throw error;
        }
      });
    });

    describe("a verification", () => {
      interface VerificationRow {
        readonly order_id: string;
        readonly status: string;
        readonly operation: string;
        readonly change_hash: Buffer;
        readonly order_ref: string;
        readonly qr_start_token: string;
        readonly qr_start_secret: Buffer;
        readonly started_at: Date;
        readonly expires_at: Date;
      }

      function verificationOf(person: string, hash: Buffer, at = later(T0, 1)): Promise<VerificationRow[]> {
        return asThePerson<VerificationRow>(app, person, "SELECT * FROM access.bankid_verification_order($1, $2, $3)", [hash, SESSION, at]);
      }

      function completeVerification(client: Client, person: string, order: string, number: string, at = later(T0, 1)): Promise<string | null | undefined> {
        return first(
          asThePerson<{ status: string | null }>(client, person, "SELECT access.complete_bankid_verification($1, $2, $3) AS status", [order, number, at]),
        ).then((row) => row?.status);
      }

      function useVerification(client: Client, person: string, hash: Buffer, operation: string, change: Buffer, at = later(T0, 2)): Promise<boolean | undefined> {
        return first(
          asThePerson<{ used: boolean }>(client, person, "SELECT access.use_bankid_verification($1, $2, $3, $4, $5) AS used", [hash, SESSION, operation, change, at]),
        ).then((row) => row?.used);
      }

      function fail(client: Client, person: string | null, order: string, at = later(T0, 1)): Promise<boolean | undefined> {
        const sql = "SELECT access.fail_bankid_order($1, NULL, false, $2) AS failed";
        const rows = person === null ? anonymously<{ failed: boolean }>(client, sql, [order, at]) : asThePerson<{ failed: boolean }>(client, person, sql, [order, at]);
        return first(rows).then((row) => row?.failed);
      }

      it("opens an order for the transaction's person, who has a personnummer, for one operation and change, and gives it to that person alone", async () => {
        const { person } = await numbered(PERSONAL_IDENTITY_NUMBERS[0]);
        const hash = tokenHash();
        const change = changeHashOf({ name: "Alva Berg Holm" });
        const id = await openVerification(app, person, { hash, operation: "updateMe", change });
        expect(await verificationOf(person, hash)).toEqual([
          expect.objectContaining({ order_id: id, status: "pending", operation: "updateMe", change_hash: change, started_at: T0, expires_at: later(T0, 10) }),
        ]);
        const kept = await owner.query("SELECT purpose, identity_id, binding_hash, personal_identity_number FROM access.bankid_orders WHERE id = $1", [id]);
        expect(kept.rows).toEqual([{ purpose: "verification", identity_id: person, binding_hash: SESSION, personal_identity_number: null }]);
        expect(await verificationOf(person, tokenHash())).toEqual([]);
        expect(await verificationOf(await addIdentity(owner), hash)).toEqual([]);
        expect(await anonymously(app, "SELECT * FROM access.bankid_verification_order($1, $2, $3)", [hash, SESSION, later(T0, 1)])).toEqual([]);
        expect(await verificationOf(person, hash, later(T0, 10))).toEqual([]);
        // None for an identity without a personnummer, for no person, or for the internal system user.
        expect(await openVerification(app, await addIdentity(owner))).toBeNull();
        expect(
          await first(
            anonymously<{ id: string | null }>(app, "SELECT access.open_bankid_verification($1, $2, 'other-device', NULL, NULL, 'deleteMe', $3, 'x', 'y', $4, $5, $6) AS id", [
              tokenHash(),
              SESSION,
              changeHashOf({}),
              someQrSecret(),
              T0,
              later(T0, 10),
            ]),
          ),
        ).toEqual({ id: null });
        expect(
          await inTransaction(app, { actor: person, kind: "system", channel: "rest" }, async () =>
            (
              await app.query<{ id: string | null }>("SELECT access.open_bankid_verification($1, $2, 'other-device', NULL, NULL, 'deleteMe', $3, 'x', 'y', $4, $5, $6) AS id", [
                tokenHash(),
                SESSION,
                changeHashOf({}),
                someQrSecret(),
                T0,
                later(T0, 10),
              ])
            ).rows,
          ),
        ).toEqual([{ id: null }]);
      });

      it("opens no order for an identity whose deletion it waited for", async () => {
        const { person } = await numbered(PERSONAL_IDENTITY_NUMBERS[1]);
        expect(await afterDeletion(person, (client) => openVerification(client, person))).toBeNull();
        expect((await owner.query("SELECT count(*)::int AS count FROM access.bankid_orders WHERE identity_id = $1", [person])).rows).toEqual([{ count: 0 }]);
      });

      it("completes an order with the person's own personnummer, keeps it, and fails one with another, which it keeps nowhere", async () => {
        const { person } = await numbered(PERSONAL_IDENTITY_NUMBERS[2]);
        const right = String(await openVerification(app, person));
        expect(await completeVerification(app, person, right, PERSONAL_IDENTITY_NUMBERS[2])).toBe("complete");
        expect(await orderRow(right)).toEqual({ status: "complete", identity_id: person, personal_identity_number: PERSONAL_IDENTITY_NUMBERS[2], used_at: null });
        expect(await completeVerification(app, person, right, PERSONAL_IDENTITY_NUMBERS[2])).toBeNull();
        const wrong = String(await openVerification(app, person));
        expect(await completeVerification(app, person, wrong, PERSONAL_IDENTITY_NUMBERS[0])).toBe("failed");
        expect(await orderRow(wrong)).toEqual({ status: "failed", identity_id: person, personal_identity_number: null, used_at: null });
        // Only its own person's, and only from pending, before its end.
        const other = String(await openVerification(app, person));
        expect(await completeVerification(app, await addIdentity(owner), other, PERSONAL_IDENTITY_NUMBERS[2])).toBeNull();
        expect(await completeVerification(app, person, other, PERSONAL_IDENTITY_NUMBERS[2], later(T0, 10))).toBeNull();
        expect(await orderRow(other)).toMatchObject({ status: "pending" });
        // Two parallel collects complete it once.
        const twice = String(await openVerification(app, person));
        const done = await Promise.all(pair().map((client) => completeVerification(client, person, twice, PERSONAL_IDENTITY_NUMBERS[2])));
        expect([...done].sort()).toEqual(["complete", null]);
      });

      it("uses a complete order once, for its own operation and change, from two parallel calls too, and never a pending, failed or ended one", async () => {
        const { person } = await numbered(PERSONAL_IDENTITY_NUMBERS[0]);
        const hash = tokenHash();
        const change = changeHashOf({ mobile: "070-174 06 20" });
        const id = String(await openVerification(app, person, { hash, operation: "updateMe", change }));
        expect(await useVerification(app, person, hash, "updateMe", change)).toBe(false);
        await completeVerification(app, person, id, PERSONAL_IDENTITY_NUMBERS[0]);
        expect(await useVerification(app, person, hash, "deleteMe", change)).toBe(false);
        expect(await useVerification(app, person, hash, "updateMe", changeHashOf({ mobile: "070-174 06 21" }))).toBe(false);
        expect(await useVerification(app, await addIdentity(owner), hash, "updateMe", change)).toBe(false);
        expect(await useVerification(app, person, hash, "updateMe", change, later(T0, 10))).toBe(false);
        const used = await Promise.all(pair().map((client) => useVerification(client, person, hash, "updateMe", change)));
        expect([...used].sort()).toEqual([false, true]);
        expect(await orderRow(id)).toMatchObject({ status: "complete", used_at: later(T0, 2) });
        expect(await verificationOf(person, hash, later(T0, 3))).toEqual([]);
        // A failed one is never used.
        const failedHash = tokenHash();
        const failed = String(await openVerification(app, person, { hash: failedHash }));
        expect(await fail(app, person, failed)).toBe(true);
        expect(await useVerification(app, person, failedHash, "deleteMe", changeHashOf({ confirmation: true }))).toBe(false);
      });

      it("fails a pending order once: a login order in any transaction, a verification order only as its person", async () => {
        const { person } = await numbered(PERSONAL_IDENTITY_NUMBERS[1]);
        const login = String(await openLogin(app));
        const results = await Promise.all(pair().map((client) => fail(client, null, login)));
        expect([...results].sort()).toEqual([false, true]);
        expect(await orderRow(login)).toMatchObject({ status: "failed" });
        const verification = String(await openVerification(app, person));
        expect(await fail(app, null, verification)).toBe(false);
        expect(await fail(app, await addIdentity(owner), verification)).toBe(false);
        expect(await fail(app, person, verification, later(T0, 10))).toBe(false);
        expect(await orderRow(verification)).toMatchObject({ status: "pending" });
        expect(await fail(app, person, verification)).toBe(true);
        expect(await fail(app, person, verification)).toBe(false);
      });

      it("locks the identity's row first in each function that writes a verification order, and does nothing for an identity whose deletion it waited for", async () => {
        const hash = tokenHash();
        const change = changeHashOf({ confirmation: true });
        let { person } = await numbered(PERSONAL_IDENTITY_NUMBERS[2]);
        let id = String(await openVerification(app, person, { hash, change }));
        expect(await afterDeletion(person, (client) => completeVerification(client, person, id, PERSONAL_IDENTITY_NUMBERS[2]))).toBeNull();
        ({ person } = await numbered(PERSONAL_IDENTITY_NUMBERS[2]));
        id = String(await openVerification(app, person));
        expect(await afterDeletion(person, (client) => fail(client, person, id))).toBe(false);
        ({ person } = await numbered(PERSONAL_IDENTITY_NUMBERS[2]));
        const usedHash = tokenHash();
        id = String(await openVerification(app, person, { hash: usedHash, change }));
        await completeVerification(app, person, id, PERSONAL_IDENTITY_NUMBERS[2]);
        expect(await afterDeletion(person, (client) => useVerification(client, person, usedHash, "deleteMe", change))).toBe(false);
      });
    });
  });

  describe("the OIDC requests", () => {
    interface NewLoginRequest {
      readonly state?: Buffer;
      readonly nonce?: string;
      readonly verifier?: Buffer;
      readonly provider?: string;
      readonly binding?: Buffer;
      readonly request?: string | null;
      readonly requestToken?: Buffer | null;
      readonly at?: Date;
      readonly end?: Date;
    }

    function openLogin(client: Client, request: NewLoginRequest = {}): Promise<string | null | undefined> {
      const at = request.at ?? T0;
      return first(
        anonymously<{ id: string | null }>(client, "SELECT access.open_oidc_login($1, $2, $3, $4, $5, $6, $7, $8, $9) AS id", [
          request.state ?? tokenHash(),
          request.nonce ?? someNonce(),
          request.verifier ?? someVerifier(),
          request.provider ?? "google",
          request.binding ?? tokenHash(),
          request.request ?? null,
          request.requestToken ?? null,
          at,
          request.end ?? later(at, 10),
        ]),
      ).then((row) => row?.id);
    }

    function openLink(client: Client, person: string, session: string, request: { state?: Buffer; provider?: string; at?: Date; end?: Date } = {}): Promise<string | null | undefined> {
      const at = request.at ?? T0;
      return first(
        asThePerson<{ id: string | null }>(client, person, "SELECT access.open_oidc_link($1, $2, $3, $4, $5, $6, $7) AS id", [
          request.state ?? tokenHash(),
          someNonce(),
          someVerifier(),
          request.provider ?? "google",
          session,
          at,
          request.end ?? later(at, 10),
        ]),
      ).then((row) => row?.id);
    }

    interface UsedLogin {
      readonly request_id: string;
      readonly nonce: string;
      readonly code_verifier: Buffer;
      readonly oauth_request_id: string | null;
      readonly oauth_request_token: Buffer | null;
      readonly compatible_request_id: string | null;
      readonly device_hash: Buffer | null;
    }

    function useLogin(client: Client, state: Buffer, binding: Buffer, provider = "google", at = later(T0, 1)): Promise<UsedLogin[]> {
      return anonymously<UsedLogin>(client, "SELECT * FROM access.use_oidc_login($1, $2, $3, $4)", [state, binding, provider, at]);
    }

    function linkRequest(person: string, state: Buffer, provider: string, session: string, at = later(T0, 1)): Promise<{ request_id: string; nonce: string; code_verifier: Buffer }[]> {
      return asThePerson(app, person, "SELECT * FROM access.oidc_link_request($1, $2, $3, $4)", [state, provider, session, at]);
    }

    interface NewLink {
      readonly state: Buffer;
      readonly provider?: string;
      readonly session: string;
      readonly tid?: string | null;
      readonly subject?: string;
      readonly label?: string;
      readonly at?: Date;
    }

    function link(client: Client, person: string, made: NewLink): Promise<string | null | undefined> {
      return first(
        asThePerson<{ id: string | null }>(client, person, "SELECT access.link_oidc($1, $2, $3, $4, $5, $6, $7) AS id", [
          made.state,
          made.provider ?? "google",
          made.session,
          made.tid ?? null,
          made.subject ?? randomUUID(),
          made.label ?? "alva.berg@example.com",
          made.at ?? later(T0, 1),
        ]),
      ).then((row) => row?.id);
    }

    async function usedAt(id: string | null | undefined): Promise<Date | null | undefined> {
      return (await owner.query<{ used_at: Date | null }>("SELECT used_at FROM access.oidc_requests WHERE id = $1", [id])).rows[0]?.used_at;
    }

    it("keeps the state, a NortFox token of its own letter, only as its hash, the code verifier sealed, and the request's parts in their forms", async () => {
      const state = newToken("oidcState");
      expect(state).toMatch(/^nff_[A-Za-z0-9_-]{43}$/);
      const nonce = someNonce();
      const verifier = someVerifier();
      const binding = tokenHash();
      const id = await openLogin(app, { state: hashOfToken(state), nonce, verifier, binding });
      const kept = await owner.query("SELECT state_hash, nonce, code_verifier, provider, purpose, identity_id, session_id, binding_hash, created_at, expires_at FROM access.oidc_requests WHERE id = $1", [id]);
      expect(kept.rows).toEqual([
        {
          state_hash: hashOfToken(state),
          nonce,
          code_verifier: verifier,
          provider: "google",
          purpose: "login",
          identity_id: null,
          session_id: null,
          binding_hash: binding,
          created_at: T0,
          expires_at: later(T0, 10),
        },
      ]);
      await expectError(openLogin(app, { state: randomBytes(31) }), CHECK_VIOLATION, /oidc_requests_state_hash_form/);
      const hash = tokenHash();
      await openLogin(app, { state: hash });
      await expectError(openLogin(app, { state: hash }), UNIQUE_VIOLATION, /oidc_requests_state_hash_key/);
      for (const bad of ["", "kort", `${someNonce()}=`, "x".repeat(44)]) {
        await expectError(openLogin(app, { nonce: bad }), CHECK_VIOLATION, /oidc_requests_nonce_form/);
      }
      for (const bad of [Buffer.from("a".repeat(80), "utf8"), sealedOf(72), sealedOf(159), Buffer.concat([Buffer.from([1, 0]), randomBytes(71)])]) {
        await expectError(openLogin(app, { verifier: bad }), CHECK_VIOLATION, /oidc_requests_code_verifier_sealed/);
      }
      expect(await openLogin(app, { verifier: sealedOf(158) })).toEqual(expect.any(String));
      for (const bad of ["", "Google", "my_idp", "-idp", "idp-", `a${"b".repeat(64)}`]) {
        await expectError(openLogin(app, { provider: bad }), CHECK_VIOLATION, /oidc_requests_provider_form/);
      }
      expect(await openLogin(app, { provider: "keycloak-2" })).toEqual(expect.any(String));
      await expectError(openLogin(app, { binding: randomBytes(31) }), CHECK_VIOLATION, /oidc_requests_binding_hash_form/);
    });

    it("keeps an authorization request's id with its nfq_ id sealed, both or neither, and only on a login request", async () => {
      await expectError(openLogin(app, { request: randomUUID() }), CHECK_VIOLATION, /oidc_requests_oauth_request_whole/);
      await expectError(openLogin(app, { requestToken: someSealedRequest() }), CHECK_VIOLATION, /oidc_requests_oauth_request_whole/);
      for (const bad of [sealedOf(76), sealedOf(78), Buffer.from(newToken("oauthRequest").padEnd(77, "x"), "utf8")]) {
        await expectError(openLogin(app, { request: randomUUID(), requestToken: bad }), CHECK_VIOLATION, /oidc_requests_oauth_request_token_sealed/);
      }
      expect(await openLogin(app, { request: randomUUID(), requestToken: someSealedRequest() })).toEqual(expect.any(String));
      const person = await addIdentity(owner);
      const insert = (values: Record<string, unknown>): Promise<unknown> => {
        const row: Record<string, unknown> = {
          state_hash: tokenHash(),
          nonce: someNonce(),
          code_verifier: someVerifier(),
          provider: "google",
          purpose: "link",
          identity_id: person,
          session_id: randomUUID(),
          created_at: T0,
          expires_at: later(T0, 10),
          ...values,
        };
        const names = Object.keys(row);
        return owner.query(`INSERT INTO access.oidc_requests (${names.join(", ")}) VALUES (${names.map((_, place) => `$${String(place + 1)}`).join(", ")})`, Object.values(row));
      };
      await insert({});
      await expectError(insert({ identity_id: null }), CHECK_VIOLATION, /oidc_requests_link_form/);
      await expectError(insert({ session_id: null }), CHECK_VIOLATION, /oidc_requests_link_form/);
      await expectError(insert({ binding_hash: tokenHash() }), CHECK_VIOLATION, /oidc_requests_link_form/);
      await expectError(insert({ oauth_request_id: randomUUID(), oauth_request_token: someSealedRequest() }), CHECK_VIOLATION, /oidc_requests_link_form/);
      await expectError(insert({ purpose: "login", binding_hash: tokenHash() }), CHECK_VIOLATION, /oidc_requests_login_form/);
      await expectError(insert({ purpose: "login", identity_id: null, session_id: null }), CHECK_VIOLATION, /oidc_requests_login_form/);
      await expectError(insert({ purpose: "signup" }), CHECK_VIOLATION, /oidc_requests_purpose_known/);
    });

    it("uses a login request once, from two parallel calls too, by its state, the login cookie and its provider, before its end", async () => {
      const state = tokenHash();
      const binding = tokenHash();
      const nonce = someNonce();
      const verifier = someVerifier();
      const id = await openLogin(app, { state, binding, nonce, verifier, provider: "microsoft" });
      expect(await useLogin(app, tokenHash(), binding, "microsoft")).toEqual([]);
      expect(await useLogin(app, state, tokenHash(), "microsoft")).toEqual([]);
      expect(await useLogin(app, state, binding, "google")).toEqual([]);
      expect(await useLogin(app, state, binding, "microsoft", later(T0, 10))).toEqual([]);
      expect(await usedAt(id)).toBeNull();
      const used = await Promise.all(pair().map((client) => useLogin(client, state, binding, "microsoft")));
      expect(used.flat()).toEqual([{ request_id: id, nonce, code_verifier: verifier, oauth_request_id: null, oauth_request_token: null, compatible_request_id: null, device_hash: null }]);
      expect(await usedAt(id)).toEqual(later(T0, 1));
      expect(await useLogin(app, state, binding, "microsoft", later(T0, 2))).toEqual([]);
    });

    it("keeps the hash of the device that a login started on, and gives it to the return alone", async () => {
      const [state, binding, device] = [tokenHash(), tokenHash(), tokenHash()];
      await anonymously(app, "SELECT access.open_oidc_login($1, $2, $3, 'google', $4, NULL, NULL, $5, $6, device_hash => $7)", [
        state,
        someNonce(),
        someVerifier(),
        binding,
        T0,
        later(T0, 10),
        device,
      ]);
      expect(await useLogin(app, state, tokenHash())).toEqual([]);
      expect(await useLogin(app, state, binding)).toEqual([expect.objectContaining({ device_hash: device })]);
      expect(await useLogin(app, state, binding)).toEqual([]);
    });

    describe("the device cookie that a sign-in sets while a login of the same browser is away at its provider", () => {
      const KEEP = "SELECT access.keep_oidc_device($1, $2, $3)";
      const HOLD = "SELECT device_hash FROM access.hold_oidc_device($1, $2, $3)";

      /** The device's hash that a login request keeps, or null. */
      async function deviceHashOf(id: string | null | undefined): Promise<Buffer | null | undefined> {
        return (await owner.query<{ device_hash: Buffer | null }>("SELECT device_hash FROM access.oidc_requests WHERE id = $1", [id])).rows[0]?.device_hash;
      }

      /** What a return of the request `id` is given of its browser's device. */
      function hold(client: Client, binding: Buffer, id: string | null | undefined, at = later(T0, 1)): Promise<{ device_hash: Buffer | null }[]> {
        return anonymously(client, HOLD, [binding, id, at]);
      }

      it("is kept by each login request of the browser's login cookie that lives and keeps none, used or not, and by no other", async () => {
        const [binding, state, device, first, second] = [tokenHash(), tokenHash(), tokenHash(), tokenHash(), tokenHash()];
        const waiting = await openLogin(app, { binding });
        const used = await openLogin(app, { binding, state });
        await useLogin(app, state, binding);
        const ended = await openLogin(app, { binding, end: later(T0, 2) });
        const elsewhere = await openLogin(app, { binding: tokenHash() });
        const started = await openLogin(app, { binding });
        await owner.query("UPDATE access.oidc_requests SET device_hash = $2 WHERE id = $1", [started, device]);
        await anonymously(app, KEEP, [binding, first, later(T0, 2)]);
        // A later sign-in finds none that keeps nothing.
        await anonymously(app, KEEP, [binding, second, later(T0, 2)]);
        expect(await Promise.all([waiting, used, ended, elsewhere, started].map(deviceHashOf))).toEqual([first, first, null, null, device]);
      });

      it("is given to the return of the request alone, by the login cookie, also past the request's end", async () => {
        const [binding, state, device] = [tokenHash(), tokenHash(), tokenHash()];
        const id = await openLogin(app, { binding, state });
        const other = await openLogin(app, { binding });
        const [used] = await useLogin(app, state, binding);
        expect(used).toMatchObject({ request_id: id, device_hash: null });
        expect(await hold(app, binding, id)).toEqual([{ device_hash: null }]);
        await anonymously(app, KEEP, [binding, device, later(T0, 1)]);
        expect(await hold(app, binding, id)).toEqual([{ device_hash: device }]);
        expect(await hold(app, binding, id, later(T0, 11))).toEqual([{ device_hash: device }]);
        expect(await hold(app, binding, other)).toEqual([{ device_hash: device }]);
        expect(await hold(app, tokenHash(), id)).toEqual([]);
        expect(await hold(app, binding, randomUUID())).toEqual([]);
      });

      it("reaches a return that waits for that sign-in, and a sign-in that waits for the return changes nothing", async () => {
        const [binding, first, second] = [tokenHash(), tokenHash(), tokenHash()];
        const [one, two] = pair();
        const twoPid = await backendPid(two);
        const id = await openLogin(app, { binding });
        // The sign-in is first: the return waits for its commit, and is told.
        await begin(one, { channel: "rest" });
        await one.query(KEEP, [binding, first, later(T0, 1)]);
        const returning = hold(two, binding, id);
        await untilWaitingForLock(app, twoPid);
        await one.query("COMMIT");
        expect(await returning).toEqual([{ device_hash: first }]);
        // The return is first, and makes a device of its own: the sign-in waits, and finds that the request has one.
        const next = await openLogin(app, { binding });
        await begin(one, { channel: "rest" });
        expect((await one.query(HOLD, [binding, next, later(T0, 1)])).rows).toEqual([{ device_hash: null }]);
        const signingIn = anonymously(two, KEEP, [binding, second, later(T0, 1)]);
        await untilWaitingForLock(app, twoPid);
        await one.query(KEEP, [binding, first, later(T0, 1)]);
        await one.query("COMMIT");
        await signingIn;
        expect(await deviceHashOf(next)).toEqual(first);
      });

      it("reaches a request that its return uses while the sign-in waits for it", async () => {
        const [binding, state, device] = [tokenHash(), tokenHash(), tokenHash()];
        const [one, two] = pair();
        const twoPid = await backendPid(two);
        const id = await openLogin(app, { binding, state });
        await begin(one, { channel: "rest" });
        expect((await one.query("SELECT request_id FROM access.use_oidc_login($1, $2, 'google', $3)", [state, binding, later(T0, 1)])).rows).toEqual([{ request_id: id }]);
        const signingIn = anonymously(two, KEEP, [binding, device, later(T0, 1)]);
        await untilWaitingForLock(app, twoPid);
        await one.query("COMMIT");
        await signingIn;
        expect([await deviceHashOf(id), await usedAt(id)]).toEqual([device, later(T0, 1)]);
      });

      it("lets two returns with one login cookie take turns, in whatever order their requests were made", async () => {
        const binding = tokenHash();
        const [one, two] = pair();
        const twoPid = await backendPid(two);
        const requests = [await openLogin(app, { binding }), await openLogin(app, { binding })];
        for (const [mine, theirs] of [requests, [...requests].reverse()]) {
          await owner.query("UPDATE access.oidc_requests SET device_hash = NULL WHERE binding_hash = $1", [binding]);
          const device = tokenHash();
          await begin(one, { channel: "rest" });
          expect((await one.query(HOLD, [binding, mine, later(T0, 1)])).rows).toEqual([{ device_hash: null }]);
          const other = hold(two, binding, theirs);
          await untilWaitingForLock(app, twoPid);
          await one.query(KEEP, [binding, device, later(T0, 1)]);
          await one.query("COMMIT");
          expect(await other).toEqual([{ device_hash: device }]);
        }
      });
    });

    it("gives a login request's authorization request, with its sealed nfq_ id, only while that request lives and is bound to the same login cookie", async () => {
      const client = await registerClient(app, { at: T0 });
      const live = await openRequest(app, client.id, { at: T0 });
      const sealed = someSealedRequest();
      const state = tokenHash();
      await openLogin(app, { state, binding: live.binding, request: live.id, requestToken: sealed });
      expect(await useLogin(app, state, live.binding)).toEqual([expect.objectContaining({ oauth_request_id: live.id, oauth_request_token: sealed })]);
      // An ended request.
      const ended = await openRequest(app, client.id, { at: T0 });
      const endedState = tokenHash();
      await openLogin(app, { state: endedState, binding: ended.binding, request: ended.id, requestToken: someSealedRequest(), end: later(T0, 20) });
      expect(await useLogin(app, endedState, ended.binding, "google", later(T0, 10))).toEqual([expect.objectContaining({ oauth_request_id: null, oauth_request_token: null })]);
      // Another browser's request.
      const theirs = await openRequest(app, client.id, { at: T0 });
      const ownState = tokenHash();
      const own = tokenHash();
      await openLogin(app, { state: ownState, binding: own, request: theirs.id, requestToken: someSealedRequest() });
      expect(await useLogin(app, ownState, own)).toEqual([expect.objectContaining({ oauth_request_id: null, oauth_request_token: null })]);
    });

    it("opens a link request for the transaction's person and one of the person's live sessions, and gives it to that person and session alone", async () => {
      const person = await addIdentity(owner);
      const session = await sessionOf(person);
      const state = tokenHash();
      const id = await openLink(app, person, session, { state, provider: "apple" });
      const kept = await owner.query("SELECT purpose, identity_id, session_id, binding_hash, provider FROM access.oidc_requests WHERE id = $1", [id]);
      expect(kept.rows).toEqual([{ purpose: "link", identity_id: person, session_id: session, binding_hash: null, provider: "apple" }]);
      expect(await linkRequest(person, state, "apple", session)).toEqual([{ request_id: id, nonce: expect.any(String) as unknown, code_verifier: expect.any(Buffer) as unknown }]);
      expect(await linkRequest(person, tokenHash(), "apple", session)).toEqual([]);
      expect(await linkRequest(person, state, "google", session)).toEqual([]);
      expect(await linkRequest(person, state, "apple", await sessionOf(person))).toEqual([]);
      expect(await linkRequest(await addIdentity(owner), state, "apple", session)).toEqual([]);
      expect(await linkRequest(person, state, "apple", session, later(T0, 10))).toEqual([]);
      // None for another person's session, an ended one, no person, or the internal system user.
      const stranger = await addIdentity(owner);
      expect(await openLink(app, person, await sessionOf(stranger))).toBeNull();
      const ended = await sessionOf(person);
      await anonymously(app, "SELECT access.end_session($1, 'logout', $2)", [ended, T0]);
      expect(await openLink(app, person, ended)).toBeNull();
      expect(await openLink(app, person, randomUUID())).toBeNull();
      const anonymous = "SELECT access.open_oidc_link($1, $2, $3, 'google', $4, $5, $6) AS id";
      expect(await first(anonymously<{ id: string | null }>(app, anonymous, [tokenHash(), someNonce(), someVerifier(), session, T0, later(T0, 10)]))).toEqual({ id: null });
      expect(
        await inTransaction(app, { actor: person, kind: "system", channel: "rest" }, async () =>
          (await app.query<{ id: string | null }>(anonymous, [tokenHash(), someNonce(), someVerifier(), session, T0, later(T0, 10)])).rows,
        ),
      ).toEqual([{ id: null }]);
    });

    it("links once from a link request of the person's session and provider, from two parallel calls too, and refuses a login request", async () => {
      const person = await addIdentity(owner);
      const session = await sessionOf(person);
      const state = tokenHash();
      const id = await openLink(app, person, session, { state });
      // Not another person's, another session's or another provider's, not from its end on, and not a login request's state.
      const stranger = await addIdentity(owner);
      expect(await link(app, stranger, { state, session })).toBeNull();
      expect(await link(app, person, { state, session: await sessionOf(person) })).toBeNull();
      expect(await link(app, person, { state, session, provider: "apple" })).toBeNull();
      expect(await link(app, person, { state, session, at: later(T0, 10) })).toBeNull();
      const loginState = tokenHash();
      await openLogin(app, { state: loginState });
      expect(await link(app, person, { state: loginState, session })).toBeNull();
      expect(await usedAt(id)).toBeNull();
      const subject = randomUUID();
      const linked = await Promise.all(pair().map((client) => link(client, person, { state, session, subject, label: "alva.berg@example.com" })));
      expect(linked.filter((made) => made !== null)).toHaveLength(1);
      expect(await usedAt(id)).toEqual(later(T0, 1));
      const kept = await owner.query("SELECT identity_id, provider, tid, subject, account_label, linked_at FROM access.oidc_links WHERE id = $1", [linked.find((made) => made !== null)]);
      expect(kept.rows).toEqual([{ identity_id: person, provider: "google", tid: null, subject, account_label: "alva.berg@example.com", linked_at: later(T0, 1) }]);
      // A login request's use refuses a link request's state.
      const linkState = tokenHash();
      await openLink(app, person, session, { state: linkState, provider: "apple" });
      expect(await useLogin(app, linkState, tokenHash(), "apple")).toEqual([]);
    });

    it("refuses the person's second link of a provider by the key of one link per provider, also of the account the person linked, in turn and after waiting for the first, and leaves its request unused", async () => {
      const person = await addIdentity(owner);
      const session = await sessionOf(person);
      const subject = randomUUID();
      const [firstState, againState, otherState] = [tokenHash(), tokenHash(), tokenHash()];
      await openLink(app, person, session, { state: firstState });
      const again = await openLink(app, person, session, { state: againState });
      const other = await openLink(app, person, session, { state: otherState });
      expect(await link(app, person, { state: firstState, session, subject })).toEqual(expect.any(String));
      // The same account again, and another account of the provider: the person's own link of it, not another identity's.
      await expectError(link(app, person, { state: againState, session, subject }), UNIQUE_VIOLATION, /oidc_links_one_per_provider/);
      await expectError(link(app, person, { state: otherState, session, subject: randomUUID() }), UNIQUE_VIOLATION, /oidc_links_one_per_provider/);
      expect(await usedAt(again)).toBeNull();
      expect(await usedAt(other)).toBeNull();
      // Two links of one account at once: the second waits at the identity's lock, and then finds the person's link.
      const racer = await addIdentity(owner);
      const raceSession = await sessionOf(racer);
      const raced = randomUUID();
      const [oneState, twoState] = [tokenHash(), tokenHash()];
      await openLink(app, racer, raceSession, { state: oneState });
      const two = await openLink(app, racer, raceSession, { state: twoState });
      const [holding, waiting] = pair();
      const pid = await backendPid(waiting);
      await begin(holding, { actor: racer, kind: "user", channel: "rest" });
      try {
        const made = await holding.query<{ id: string | null }>("SELECT access.link_oidc($1, $2, $3, $4, $5, $6, $7) AS id", [
          oneState,
          "google",
          raceSession,
          null,
          raced,
          "alva.berg@example.com",
          later(T0, 1),
        ]);
        expect(made.rows).toEqual([{ id: expect.any(String) as unknown }]);
        const late = failureOf(link(waiting, racer, { state: twoState, session: raceSession, subject: raced }));
        await untilWaitingForLock(app, pid);
        await holding.query("COMMIT");
        const error = (await late) as { code?: unknown; constraint?: unknown } | undefined;
        expect({ code: error?.code, constraint: error?.constraint }).toEqual({ code: UNIQUE_VIOLATION, constraint: "oidc_links_one_per_provider" });
      } catch (error) {
        await holding.query("ROLLBACK");
        throw error;
      }
      expect(await usedAt(two)).toBeNull();
      // Another identity's link of an account is still refused by the account's key.
      const stranger = await addIdentity(owner);
      const strangerSession = await sessionOf(stranger);
      const strangerState = tokenHash();
      await openLink(app, stranger, strangerSession, { state: strangerState });
      await expectError(link(app, stranger, { state: strangerState, session: strangerSession, subject: raced }), UNIQUE_VIOLATION, /oidc_links_account_key/);
    });

    it("never changes the time a request was used once it is set, nor clears it, for every role", async () => {
      const state = tokenHash();
      const binding = tokenHash();
      const id = await openLogin(app, { state, binding });
      await useLogin(app, state, binding);
      for (const value of [later(T0, 2), null]) {
        await expectRefusal(owner.query("UPDATE access.oidc_requests SET used_at = $2 WHERE id = $1", [id, value]), "immutable_field", { field: "used_at", operation: "update" });
      }
    });

    it("locks the identity's row first when it opens or uses a link request, and does nothing for an identity whose deletion it waited for", async () => {
      let person = await addIdentity(owner);
      let session = await sessionOf(person);
      expect(await afterDeletion(person, (client) => openLink(client, person, session))).toBeNull();
      person = await addIdentity(owner);
      session = await sessionOf(person);
      const state = tokenHash();
      await openLink(app, person, session, { state });
      expect(await afterDeletion(person, (client) => link(client, person, { state, session }))).toBeNull();
      expect((await owner.query("SELECT count(*)::int AS count FROM access.oidc_links WHERE identity_id = $1", [person])).rows).toEqual([{ count: 0 }]);
    });
  });

  describe("the OIDC links", () => {
    /** Adds a link as the owner, as access.link_oidc does, and gives its id. */
    async function addLink(person: string, provider: string, subject: string, tid: string | null = null, label = "konto@example.com"): Promise<string> {
      return (
        await owner.query<{ id: string }>(
          "INSERT INTO access.oidc_links (identity_id, provider, tid, subject, account_label, linked_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
          [person, provider, tid, subject, label, T0],
        )
      ).rows[0]?.id ?? "";
    }

    function loginIdentity(provider: string, tid: string | null, subject: string): Promise<{ identity_id: string; account_label: string }[]> {
      return anonymously(app, "SELECT identity_id, account_label FROM access.oidc_login_identity($1, $2, $3)", [provider, tid, subject]);
    }

    function unlink(client: Client, person: string, provider: string): Promise<string | null | undefined> {
      return first(asThePerson<{ label: string | null }>(client, person, "SELECT access.unlink_oidc($1) AS label", [provider])).then((row) => row?.label);
    }

    it("links a google or apple account once, a microsoft account once per tenant, and one account of a provider per identity", async () => {
      const [alva, bodil] = [await addIdentity(owner), await addIdentity(owner)];
      const subject = `1${randomBytes(10).toString("hex")}`;
      await addLink(alva, "google", subject);
      await expectError(addLink(bodil, "google", subject), UNIQUE_VIOLATION, /oidc_links_account_key/);
      // The same subject at another provider is another account.
      await addLink(bodil, "apple", subject);
      // A subject is unique only within its issuer: the same subject under two tenants is two accounts.
      const microsoft = randomUUID();
      const [tenantA, tenantB] = [randomUUID(), randomUUID()];
      await addLink(alva, "microsoft", microsoft, tenantA);
      await addLink(bodil, "microsoft", microsoft, tenantB);
      const carin = await addIdentity(owner);
      await expectError(addLink(carin, "microsoft", microsoft, tenantA), UNIQUE_VIOLATION, /oidc_links_account_key/);
      // A microsoft link keeps its tenant, and only a microsoft link has one.
      await expectError(addLink(carin, "microsoft", randomUUID(), null), CHECK_VIOLATION, /oidc_links_tid_of_microsoft/);
      await expectError(addLink(carin, "google", randomUUID(), tenantA), CHECK_VIOLATION, /oidc_links_tid_of_microsoft/);
      // One link of a provider per identity: linkOidc and unlinkOidc name only the provider.
      await expectError(addLink(alva, "google", randomUUID()), UNIQUE_VIOLATION, /oidc_links_one_per_provider/);
      await expectError(addLink(alva, "microsoft", randomUUID(), tenantB), UNIQUE_VIOLATION, /oidc_links_one_per_provider/);
      await expectError(addLink(randomUUID(), "keycloak", randomUUID()), FOREIGN_KEY_VIOLATION, /oidc_links_identity_id_fkey/);
    });

    it("keeps a subject, a provider and a label in their forms", async () => {
      const person = await addIdentity(owner);
      for (const bad of ["", "x".repeat(256), "rad\nbrytning", "åäö"]) {
        await expectError(addLink(person, "google", bad), CHECK_VIOLATION, /oidc_links_subject_form/);
      }
      await expectError(addLink(person, "Google", "s"), CHECK_VIOLATION, /oidc_links_provider_form/);
      for (const bad of ["", "x".repeat(321), "två\nrader", `a${String.fromCodePoint(0x202e)}b`, `a${String.fromCodePoint(0x2028)}b`]) {
        await expectError(addLink(person, "google", randomUUID(), null, bad), CHECK_VIOLATION, /oidc_links_account_label_form/);
      }
      await addLink(person, "google", "x".repeat(255), null, "x".repeat(320));
    });

    it.each([
      ["identity_id", "pg_catalog.gen_random_uuid()"],
      ["provider", "'apple'"],
      ["tid", "pg_catalog.gen_random_uuid()"],
      ["subject", "'another-subject'"],
      ["account_label", "'another@example.com'"],
      ["linked_at", "linked_at + interval '1 second'"],
    ])("never changes a link's %s once it is set, nor clears it, for every role", async (name, other) => {
      const id = await addLink(await addIdentity(owner), "microsoft", randomUUID(), randomUUID());
      for (const value of [other, "NULL"]) {
        await expectRefusal(owner.query(`UPDATE access.oidc_links SET ${name} = ${value} WHERE id = $1`, [id]), "immutable_field", { field: name, operation: "update" });
      }
    });

    it("finds the active identity of a linked account by its provider, tenant and subject, with the label, and never by the label or another tenant", async () => {
      const person = await addIdentity(owner);
      const subject = randomUUID();
      const tid = randomUUID();
      await addLink(person, "microsoft", subject, tid, "alva@kontoret.example.com");
      expect(await loginIdentity("microsoft", tid, subject)).toEqual([{ identity_id: person, account_label: "alva@kontoret.example.com" }]);
      expect(await loginIdentity("microsoft", randomUUID(), subject)).toEqual([]);
      expect(await loginIdentity("microsoft", null, subject)).toEqual([]);
      expect(await loginIdentity("google", null, subject)).toEqual([]);
      expect(await loginIdentity("microsoft", tid, "alva@kontoret.example.com")).toEqual([]);
      const google = await addIdentity(owner);
      const googleSubject = randomUUID();
      await addLink(google, "google", googleSubject, null, "eva.ek@example.com");
      expect(await loginIdentity("google", null, googleSubject)).toEqual([{ identity_id: google, account_label: "eva.ek@example.com" }]);
      expect(await loginIdentity("google", null, "eva.ek@example.com")).toEqual([]);
      // The same subject at another provider, with no tenant either, is another account: only the provider tells them apart.
      expect(await loginIdentity("apple", null, googleSubject)).toEqual([]);
      expect(await loginIdentity("test-idp", null, googleSubject)).toEqual([]);
    });

    // The label is personal data, which the person reads in their own links:
    // nothing ever matches an account by it.
    it("puts the label in no index, key or policy, and names it only in the functions that store it and give it", async () => {
      const indexes = await owner.query<{ name: string }>(
        `SELECT i.relname AS name FROM pg_catalog.pg_index AS x JOIN pg_catalog.pg_class AS i ON i.oid = x.indexrelid
         WHERE x.indrelid = 'access.oidc_links'::pg_catalog.regclass ORDER BY 1`,
      );
      expect(indexes.rows.map((row) => row.name)).toEqual(["oidc_links_account_key", "oidc_links_one_per_provider", "oidc_links_pkey"]);
      const labelled = await owner.query<{ name: string }>(
        `SELECT i.relname AS name FROM pg_catalog.pg_index AS x JOIN pg_catalog.pg_class AS i ON i.oid = x.indexrelid
         WHERE x.indrelid = 'access.oidc_links'::pg_catalog.regclass
           AND (pg_catalog.pg_get_indexdef(x.indexrelid) LIKE '%account_label%'
             OR (SELECT a.attnum FROM pg_catalog.pg_attribute AS a WHERE a.attrelid = x.indrelid AND a.attname = 'account_label') = ANY (x.indkey::int2[]))`,
      );
      expect(labelled.rows).toEqual([]);
      const keys = await owner.query<{ name: string }>(
        `SELECT k.conname AS name FROM pg_catalog.pg_constraint AS k
         WHERE k.contype NOT IN ('c', 'n')
           AND (SELECT a.attnum FROM pg_catalog.pg_attribute AS a WHERE a.attrelid = 'access.oidc_links'::pg_catalog.regclass AND a.attname = 'account_label') = ANY (k.conkey)
           AND k.conrelid = 'access.oidc_links'::pg_catalog.regclass`,
      );
      expect(keys.rows).toEqual([]);
      const policies = await owner.query<{ name: string }>(
        `SELECT p.polname AS name FROM pg_catalog.pg_policy AS p
         WHERE pg_catalog.concat(pg_catalog.pg_get_expr(p.polqual, p.polrelid), pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid)) LIKE '%account_label%'`,
      );
      expect(policies.rows).toEqual([]);
      const routines = await owner.query<{ name: string; args: string }>(
        `SELECT n.nspname || '.' || p.proname AS name, pg_catalog.pg_get_function_identity_arguments(p.oid) AS args
         FROM pg_catalog.pg_proc AS p JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
         WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND p.prokind = 'f' AND pg_catalog.pg_get_functiondef(p.oid) LIKE '%account\\_label%'
         ORDER BY 1`,
      );
      // link_oidc stores it, and unlink_oidc and oidc_login_identity give it for Kontoaktivitet; none of them matches on it.
      expect(routines.rows.map((row) => row.name)).toEqual(["access.link_oidc", "access.oidc_login_identity", "access.unlink_oidc"]);
      expect(routines.rows.find((row) => row.name === "access.oidc_login_identity")?.args).not.toContain("account_label");
      expect(routines.rows.find((row) => row.name === "access.unlink_oidc")?.args).not.toContain("account_label");
    });

    it("unlinks the person's own account of a provider and gives its label, once from two parallel calls, and nothing else", async () => {
      const person = await addIdentity(owner);
      const other = await addIdentity(owner);
      await addLink(person, "apple", randomUUID(), null, "x7k2p@privaterelay.example.com");
      await addLink(person, "google", randomUUID(), null, "alva.berg@example.com");
      await addLink(other, "apple", randomUUID(), null, "bodil@example.com");
      expect(await unlink(app, person, "keycloak")).toBeNull();
      const gone = await Promise.all(pair().map((client) => unlink(client, person, "apple")));
      expect([...gone].sort()).toEqual(["x7k2p@privaterelay.example.com", null].sort());
      const left = await owner.query("SELECT identity_id, provider FROM access.oidc_links WHERE identity_id = ANY ($1) ORDER BY provider", [[person, other]]);
      expect(left.rows).toEqual([
        { identity_id: other, provider: "apple" },
        { identity_id: person, provider: "google" },
      ]);
      expect(await first(anonymously<{ label: string | null }>(app, "SELECT access.unlink_oidc('google') AS label"))).toEqual({ label: null });
    });

    it("unlinks nothing for an identity whose deletion it waited for, which erases the links itself", async () => {
      const person = await addIdentity(owner);
      await addLink(person, "google", randomUUID());
      expect(await afterDeletion(person, (client) => unlink(client, person, "google"))).toBeNull();
      expect((await owner.query("SELECT count(*)::int AS count FROM access.oidc_links WHERE identity_id = $1", [person])).rows).toEqual([{ count: 0 }]);
      expect(await loginIdentity("google", null, "x")).toEqual([]);
    });
  });
});
