// SPDX-License-Identifier: AGPL-3.0-only

// The tables of the profile (issue 12, the login identity 7, 8 and 12; plan
// 2.6, 2.7 and 2.18). Three secret install-wide tables, which the app
// reaches only through the database's functions:
//
// - access.reset_tokens: a password reset link (nfp_), kept only as its
//   hash, for an identity, until its end. It works once.
// - access.recovery_codes: an identity's recovery code, Återställning, kept
//   only as its HMAC with the id of the install key it was taken under. Only
//   an identity without a personnummer has one, one at a time: a new code
//   replaces the old. It works once.
// - access.email_changes: a new personal e-mail address that waits for the
//   code sent to it, kept only as the code's HMAC with its key id, until its
//   end, with five wrong attempts. One at a time per identity: a new change
//   replaces the old. It may wait on a recovery code of its identity, which
//   it then uses up in the same call. It works once.
//
// A function that makes a row makes it only for an active identity, and
// holds the identity's row until its transaction ends, so a deletion of the
// identity at the same time waits for it, and then erases the row; or it
// waits for the deletion, and then makes none. The functions that act for a
// person read the person from the transaction's settings. The tests move the
// server's clock forwards only.

import { randomBytes, randomUUID } from "node:crypto";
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
  type TestDatabase,
} from "../../../test/database.ts";
import { DELETE_IDENTITY, PERSONAL_IDENTITY_NUMBERS, addIdentity, anonymously, asPerson, later, phcString, someEmail, tokenHash } from "../../../test/identities.ts";
import { expectNoSecretsAtRest } from "../../../test/secrets.ts";

/** PostgreSQL's SQLSTATE for a foreign key that refused a row. */
const FOREIGN_KEY_VIOLATION = "23503";

/** The server's clock when the rows are made. */
const T0 = new Date("2090-03-15T10:00:00.000Z");

/** The three secret tables of the profile. */
const SECRET_TABLES = ["access.reset_tokens", "access.recovery_codes", "access.email_changes"] as const;

/** A made-up HMAC of a code: 32 bytes, as HMAC-SHA256 gives. */
function someHmac(): Buffer {
  return randomBytes(32);
}

/** The first row of a query, or undefined. */
async function first<T>(rows: Promise<T[]>): Promise<T | undefined> {
  return (await rows)[0];
}

describe("the tables of the profile", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Connections of their own as the app, for the parallel calls. */
  const parallel: Client[] = [];
  /** The first two of them, for two calls at once. */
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
    for (let count = 0; count < 6; count += 1) {
      parallel.push(await db.connect("app"));
    }
  });

  afterAll(async () => {
    await expectNoSecretsAtRest(db);
    await db.close();
  });

  /** The columns of `table`, with their types and whether they may be NULL. */
  async function columnsOf(table: string): Promise<{ name: string; type: string; nullable: boolean }[]> {
    const found = await owner.query<{ name: string; type: string; nullable: boolean }>(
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
    await owner.query("UPDATE access.identities SET status = 'deleted', email = NULL, personal_identity_number = NULL, mobile = NULL WHERE personal_identity_number = $1", [number]);
    await owner.query("UPDATE access.identities SET personal_identity_number = $2 WHERE id = $1", [person, number]);
  }

  /** Runs `sql` as the app in a transaction of `person`, a user, and gives its rows. */
  function asThePerson<T extends object>(client: Client, person: string, sql: string, params: readonly unknown[]): Promise<T[]> {
    return asPerson(client, person, async () => (await client.query<T>(sql, [...params])).rows);
  }

  describe("the columns", () => {
    it("keeps a reset link only as its hash, and a recovery code and an e-mail code only as their HMAC with the key's id: no column holds one in clear", async () => {
      const column = (name: string, type: string, nullable = false): { name: string; type: string; nullable: boolean } => ({ name, type, nullable });
      const uuid = "uuid";
      const time = "timestamp with time zone";
      expect(await columnsOf("access.reset_tokens")).toEqual([
        column("id", uuid),
        column("token_hash", "bytea"),
        column("identity_id", uuid),
        column("created_at", time),
        column("expires_at", time),
        column("used_at", time, true),
      ]);
      expect(await columnsOf("access.recovery_codes")).toEqual([
        column("id", uuid),
        column("identity_id", uuid),
        column("code_hmac", "bytea"),
        column("key_id", "smallint"),
        column("created_at", time),
        column("used_at", time, true),
      ]);
      expect(await columnsOf("access.email_changes")).toEqual([
        column("id", uuid),
        column("identity_id", uuid),
        column("email", "text"),
        column("code_hmac", "bytea"),
        column("key_id", "smallint"),
        column("recovery_code_id", uuid, true),
        column("created_at", time),
        column("expires_at", time),
        column("wrong_attempts", "smallint"),
        column("used_at", time, true),
      ]);
    });

    it("lets the app read and write none of them directly, and a reader neither them nor their functions", async () => {
      for (const table of SECRET_TABLES) {
        await expectError(app.query(`SELECT * FROM ${table}`), INSUFFICIENT_PRIVILEGE, /permission denied for table/);
        await expectError(app.query(`INSERT INTO ${table} DEFAULT VALUES`), INSUFFICIENT_PRIVILEGE, /permission denied for table/);
        await expectError(app.query(`UPDATE ${table} SET id = id`), INSUFFICIENT_PRIVILEGE, /permission denied for table/);
        await expectError(app.query(`DELETE FROM ${table}`), INSUFFICIENT_PRIVILEGE, /permission denied for table/);
      }
      const reader = await db.connect("readerA");
      try {
        for (const table of SECRET_TABLES) {
          await expectError(reader.query(`SELECT * FROM ${table}`), INSUFFICIENT_PRIVILEGE, /permission denied for table/);
        }
        await expectError(reader.query("SELECT access.use_reset_token($1, $2)", [tokenHash(), T0]), INSUFFICIENT_PRIVILEGE, /permission denied for function/);
        await expectError(reader.query("SELECT * FROM access.recovery_code_for($1)", [randomUUID()]), INSUFFICIENT_PRIVILEGE, /permission denied for function/);
        await expectError(reader.query("SELECT * FROM access.email_change_for(NULL, $1)", [T0]), INSUFFICIENT_PRIVILEGE, /permission denied for function/);
      } finally {
        await reader.end();
      }
    });
  });

  describe("the password reset links", () => {
    /** Issues a link for the identity of `address`, as requestPasswordReset does, and gives the address and the name the mail goes to, or undefined for none. */
    function issueTo(client: Client, hash: Buffer, address: string, at = T0, end = later(T0, 20)): Promise<{ email: string; name: string } | undefined> {
      return first(anonymously<{ email: string; name: string }>(client, "SELECT email, name FROM access.issue_reset_token($1, $2, $3, $4)", [hash, address, at, end]));
    }

    /** Issues a link for `person`, by the person's address. */
    async function issue(client: Client, hash: Buffer, person: string, at = T0, end = later(T0, 20)): Promise<{ email: string; name: string } | undefined> {
      const found = await owner.query<{ email: string }>("SELECT email FROM access.identities WHERE id = $1", [person]);
      return issueTo(client, hash, found.rows[0]?.email ?? "", at, end);
    }

    function use(client: Client, hash: Buffer, at = T0): Promise<string | null | undefined> {
      return first(anonymously<{ person: string | null }>(client, "SELECT access.use_reset_token($1, $2) AS person", [hash, at])).then((row) => row?.person);
    }

    it("issues a link for the active identity of an address, in any letter case, at the server's time, gives the address and the name it is mailed to, and none for a deleted or unknown one", async () => {
      const email = someEmail();
      const person = await addIdentity(owner, { email, name: "Alva Berg" });
      const hash = tokenHash();
      expect(await issueTo(app, hash, email.toUpperCase(), T0, later(T0, 20))).toEqual({ email, name: "Alva Berg" });
      const kept = await owner.query("SELECT identity_id, created_at, expires_at, used_at FROM access.reset_tokens WHERE token_hash = $1", [hash]);
      expect(kept.rows).toEqual([{ identity_id: person, created_at: T0, expires_at: later(T0, 20), used_at: null }]);
      const deletedAddress = someEmail();
      const deleted = await addIdentity(owner, { email: deletedAddress });
      await asPerson(app, deleted, () => app.query(DELETE_IDENTITY, [deleted]));
      expect(await issueTo(app, tokenHash(), deletedAddress)).toBeUndefined();
      expect(await issueTo(app, tokenHash(), someEmail())).toBeUndefined();
      // A link goes by the e-mail address alone: a personnummer finds no identity.
      const numbered = await addIdentity(owner);
      await giveNumber(numbered, PERSONAL_IDENTITY_NUMBERS[2]);
      expect(await issueTo(app, tokenHash(), PERSONAL_IDENTITY_NUMBERS[2])).toBeUndefined();
      const links = await owner.query("SELECT count(*)::int AS count FROM access.reset_tokens WHERE identity_id = ANY ($1)", [[deleted, numbered]]);
      expect(links.rows).toEqual([{ count: 0 }]);
    });

    it("lets two links of one identity be used at once, one after the other, each with the new password that follows", async () => {
      const person = await addIdentity(owner);
      const [hashA, hashB] = [tokenHash(), tokenHash()];
      await issue(app, hashA, person);
      await issue(app, hashB, person);
      const [one, two] = pair();
      const pid = await backendPid(two);
      await begin(one, { channel: "rest" });
      try {
        expect((await one.query<{ person: string | null }>("SELECT access.use_reset_token($1, $2) AS person", [hashA, later(T0, 1)])).rows).toEqual([{ person }]);
        // The second use waits for the first's lock on the identity's row, so neither waits for the other in a circle when each sets the password.
        const waited = inTransaction(two, { channel: "rest" }, async () => {
          const used = await two.query<{ person: string | null }>("SELECT access.use_reset_token($1, $2) AS person", [hashB, later(T0, 1)]);
          await two.query("SELECT pg_catalog.set_config('nortfox.actor_id', $1, true), pg_catalog.set_config('nortfox.actor_kind', 'user', true)", [person]);
          await two.query("SELECT access.set_password($1, $2)", [phcString(), later(T0, 1)]);
          return used.rows;
        });
        await untilWaitingForLock(app, pid);
        await one.query("SELECT pg_catalog.set_config('nortfox.actor_id', $1, true), pg_catalog.set_config('nortfox.actor_kind', 'user', true)", [person]);
        await one.query("SELECT access.set_password($1, $2)", [phcString(), later(T0, 1)]);
        await one.query("COMMIT");
        expect(await waited).toEqual([{ person }]);
      } catch (error) {
        await one.query("ROLLBACK");
        throw error;
      }
    });

    it("takes a hash of 32 bytes, once in the install", async () => {
      const person = await addIdentity(owner);
      await expectError(issue(app, randomBytes(31), person), CHECK_VIOLATION, /reset_tokens_token_hash_form/);
      await expectError(issue(app, randomBytes(33), person), CHECK_VIOLATION, /reset_tokens_token_hash_form/);
      const hash = tokenHash();
      await issue(app, hash, person);
      await expectError(issue(app, hash, person), UNIQUE_VIOLATION, /reset_tokens_token_hash_key/);
    });

    it("uses a link once, also from two parallel calls, before its end, and gives its identity", async () => {
      const person = await addIdentity(owner);
      const hash = tokenHash();
      await issue(app, hash, person, T0, later(T0, 20));
      expect(await use(app, tokenHash(), later(T0, 1))).toBeNull();
      const used = await Promise.all(pair().map((client) => use(client, hash, later(T0, 1))));
      expect([...used].sort()).toEqual([person, null].sort());
      const kept = await owner.query("SELECT used_at FROM access.reset_tokens WHERE token_hash = $1", [hash]);
      expect(kept.rows).toEqual([{ used_at: later(T0, 1) }]);
      expect(await use(app, hash, later(T0, 2))).toBeNull();
      // From its end on, a link is not used.
      const ended = tokenHash();
      await issue(app, ended, person, T0, later(T0, 20));
      expect(await use(app, ended, later(T0, 20))).toBeNull();
      expect(await use(app, ended, later(T0, 19))).toBe(person);
    });

    it("uses no link of an identity whose deletion it waited for", async () => {
      const person = await addIdentity(owner);
      const hash = tokenHash();
      await issue(app, hash, person);
      const [deleting, using] = pair();
      const pid = await backendPid(using);
      await begin(deleting, { actor: person, kind: "user", channel: "rest" });
      try {
        await deleting.query(DELETE_IDENTITY, [person]);
        const waited = use(using, hash, later(T0, 1));
        await untilWaitingForLock(app, pid);
        await deleting.query("COMMIT");
        expect(await waited).toBeNull();
      } catch (error) {
        await deleting.query("ROLLBACK");
        throw error;
      }
      const left = await owner.query("SELECT count(*)::int AS count FROM access.reset_tokens WHERE identity_id = $1", [person]);
      expect(left.rows).toEqual([{ count: 0 }]);
    });

    it("holds the identity's row until the use's transaction ends, so a deletion waits for the new password that follows", async () => {
      const person = await addIdentity(owner);
      const hash = tokenHash();
      await issue(app, hash, person);
      const [using, deleting] = pair();
      const pid = await backendPid(deleting);
      await begin(using, { channel: "rest" });
      try {
        expect((await using.query<{ person: string | null }>("SELECT access.use_reset_token($1, $2) AS person", [hash, later(T0, 1)])).rows).toEqual([{ person }]);
        const deleted = asPerson(deleting, person, () => deleting.query(DELETE_IDENTITY, [person]));
        await untilWaitingForLock(app, pid);
        await using.query("COMMIT");
        await deleted;
      } catch (error) {
        await using.query("ROLLBACK");
        throw error;
      }
      const left = await owner.query("SELECT count(*)::int AS count FROM access.reset_tokens WHERE identity_id = $1", [person]);
      expect(left.rows).toEqual([{ count: 0 }]);
    });

    it("keeps the time a link was used once it is set, for every role", async () => {
      const person = await addIdentity(owner);
      const hash = tokenHash();
      await issue(app, hash, person);
      await use(app, hash, later(T0, 1));
      for (const value of [later(T0, 2), null]) {
        await expectRefusal(owner.query("UPDATE access.reset_tokens SET used_at = $2 WHERE token_hash = $1", [hash, value]), "immutable_field", {
          field: "used_at",
          operation: "update",
        });
      }
    });
  });

  describe("the recovery codes", () => {
    function make(client: Client, person: string, hmac = someHmac(), keyId = 1, at = T0): Promise<string | null | undefined> {
      return first(asThePerson<{ id: string | null }>(client, person, "SELECT access.make_recovery_code($1, $2, $3) AS id", [hmac, keyId, at])).then((row) => row?.id);
    }

    function codeFor(person: string): Promise<{ code_id: string; key_id: number; code_hmac: Buffer }[]> {
      return anonymously<{ code_id: string; key_id: number; code_hmac: Buffer }>(app, "SELECT * FROM access.recovery_code_for($1)", [person]);
    }

    function useCode(client: Client, person: string, code: string, at = T0): Promise<boolean | undefined> {
      return first(asThePerson<{ used: boolean }>(client, person, "SELECT access.use_recovery_code($1, $2) AS used", [code, at])).then((row) => row?.used);
    }

    it("makes a code for the transaction's person, active and without a personnummer, and gives the live one with its key's id and HMAC", async () => {
      const person = await addIdentity(owner);
      const hmac = someHmac();
      const id = await make(app, person, hmac, 7, T0);
      expect(await codeFor(person)).toEqual([{ code_id: id, key_id: 7, code_hmac: hmac }]);
      const kept = await owner.query("SELECT identity_id, created_at, used_at FROM access.recovery_codes WHERE id = $1", [id]);
      expect(kept.rows).toEqual([{ identity_id: person, created_at: T0, used_at: null }]);
      // None with no person set, nor as the internal system user.
      expect(await first(anonymously<{ id: string | null }>(app, "SELECT access.make_recovery_code($1, 1, $2) AS id", [someHmac(), T0]))).toEqual({ id: null });
      expect(
        await inTransaction(app, { actor: person, kind: "system", channel: "rest" }, async () =>
          (await app.query<{ id: string | null }>("SELECT access.make_recovery_code($1, 1, $2) AS id", [someHmac(), T0])).rows,
        ),
      ).toEqual([{ id: null }]);
      // None for an identity with a personnummer, or a deleted one.
      const numbered = await addIdentity(owner);
      await giveNumber(numbered, PERSONAL_IDENTITY_NUMBERS[0]);
      expect(await make(app, numbered)).toBeNull();
      const deleted = await addIdentity(owner);
      await asPerson(app, deleted, () => app.query(DELETE_IDENTITY, [deleted]));
      expect(await make(app, deleted)).toBeNull();
      expect(await codeFor(numbered)).toEqual([]);
      expect(await codeFor(deleted)).toEqual([]);
      expect(await codeFor(randomUUID())).toEqual([]);
    });

    it("replaces the person's code with a new one, also when two are made at once, so one code is left", async () => {
      const person = await addIdentity(owner);
      const old = await make(app, person);
      const made = await Promise.all(pair().map((client) => make(client, person)));
      const left = await codeFor(person);
      expect(left).toHaveLength(1);
      expect(made).toContain(left[0]?.code_id);
      expect(made).not.toContain(old);
      const rows = await owner.query("SELECT count(*)::int AS count FROM access.recovery_codes WHERE identity_id = $1", [person]);
      expect(rows.rows).toEqual([{ count: 1 }]);
    });

    it("gives no code once the identity has a personnummer, and no used one", async () => {
      const person = await addIdentity(owner);
      const code = String(await make(app, person));
      await giveNumber(person, PERSONAL_IDENTITY_NUMBERS[1]);
      expect(await codeFor(person)).toEqual([]);
      expect(await useCode(app, person, code)).toBe(false);
      const other = await addIdentity(owner);
      const used = String(await make(app, other));
      expect(await useCode(app, other, used, later(T0, 1))).toBe(true);
      expect(await codeFor(other)).toEqual([]);
    });

    it("uses a code once for its own person, also from two parallel calls", async () => {
      const person = await addIdentity(owner);
      const code = String(await make(app, person));
      const stranger = await addIdentity(owner);
      expect(await useCode(app, stranger, code)).toBe(false);
      expect(await first(anonymously<{ used: boolean }>(app, "SELECT access.use_recovery_code($1, $2) AS used", [code, T0]))).toEqual({ used: false });
      const used = await Promise.all(pair().map((client) => useCode(client, person, code, later(T0, 1))));
      expect([...used].sort()).toEqual([false, true]);
      const kept = await owner.query("SELECT used_at FROM access.recovery_codes WHERE id = $1", [code]);
      expect(kept.rows).toEqual([{ used_at: later(T0, 1) }]);
      expect(await useCode(app, person, code, later(T0, 2))).toBe(false);
    });

    it("lets two uses of one code, each with the change of the mobile number that follows, take turns: the second finds it used", async () => {
      const person = await addIdentity(owner);
      const code = String(await make(app, person));
      const [one, two] = pair();
      const pid = await backendPid(two);
      await begin(one, { actor: person, kind: "user", channel: "rest" });
      try {
        expect((await one.query<{ used: boolean }>("SELECT access.use_recovery_code($1, $2) AS used", [code, later(T0, 1)])).rows).toEqual([{ used: true }]);
        // The second use waits for the first's lock on the identity's row, so the first's change of the row never waits for the second in a circle.
        const waited = asPerson(two, person, async () => (await two.query<{ used: boolean }>("SELECT access.use_recovery_code($1, $2) AS used", [code, later(T0, 1)])).rows);
        await untilWaitingForLock(app, pid);
        await one.query("UPDATE access.identities SET mobile = '070-174 06 07' WHERE id = $1", [person]);
        await one.query("COMMIT");
        expect(await waited).toEqual([{ used: false }]);
      } catch (error) {
        await one.query("ROLLBACK");
        throw error;
      }
    });

    it("takes an HMAC of 32 bytes, a key id from 1 to 255, and one code per identity", async () => {
      const person = await addIdentity(owner);
      await expectError(make(app, person, randomBytes(31)), CHECK_VIOLATION, /recovery_codes_code_hmac_form/);
      await expectError(make(app, person, randomBytes(33)), CHECK_VIOLATION, /recovery_codes_code_hmac_form/);
      await expectError(make(app, person, someHmac(), 0), CHECK_VIOLATION, /recovery_codes_key_id_range/);
      await expectError(make(app, person, someHmac(), 256), CHECK_VIOLATION, /recovery_codes_key_id_range/);
      expect(await make(app, person, someHmac(), 255)).toEqual(expect.any(String));
      await expectError(
        owner.query("INSERT INTO access.recovery_codes (identity_id, code_hmac, key_id, created_at) VALUES ($1, $2, 1, $3)", [person, someHmac(), T0]),
        UNIQUE_VIOLATION,
        /recovery_codes_one_per_identity/,
      );
    });

    it("keeps the time a code was used once it is set, for every role", async () => {
      const person = await addIdentity(owner);
      const code = String(await make(app, person));
      await useCode(app, person, code, later(T0, 1));
      for (const value of [later(T0, 2), null]) {
        await expectRefusal(owner.query("UPDATE access.recovery_codes SET used_at = $2 WHERE id = $1", [code, value]), "immutable_field", {
          field: "used_at",
          operation: "update",
        });
      }
    });
  });

  describe("the e-mail changes", () => {
    /** A change as the app opens it for `person`: the address, the code's HMAC and key id, the recovery code it waits on, if any. */
    function open(
      client: Client,
      person: string,
      change: { readonly email?: string; readonly hmac?: Buffer; readonly keyId?: number; readonly recoveryCode?: string | null; readonly at?: Date; readonly end?: Date } = {},
    ): Promise<string | null | undefined> {
      return first(
        asThePerson<{ id: string | null }>(client, person, "SELECT access.open_email_change($1, $2, $3, $4, $5, $6) AS id", [
          change.email ?? someEmail(),
          change.hmac ?? someHmac(),
          change.keyId ?? 1,
          change.recoveryCode ?? null,
          change.at ?? T0,
          change.end ?? later(T0, 20),
        ]),
      ).then((row) => row?.id);
    }

    interface ChangeRow {
      readonly change_id: string;
      readonly email: string;
      readonly key_id: number;
      readonly code_hmac: Buffer;
      readonly wrong_attempts: number;
      readonly expires_at: Date;
    }

    function changeFor(person: string, recoveryCode: string | null = null, at = T0): Promise<ChangeRow[]> {
      return asThePerson<ChangeRow>(app, person, "SELECT * FROM access.email_change_for($1, $2)", [recoveryCode, at]);
    }

    function claim(client: Client, person: string, change: string, at = T0): Promise<number | null | undefined> {
      return first(asThePerson<{ attempt: number | null }>(client, person, "SELECT access.claim_email_change_attempt($1, $2) AS attempt", [change, at])).then(
        (row) => row?.attempt,
      );
    }

    function useChange(client: Client, person: string, change: string, at = T0): Promise<string | null | undefined> {
      return first(asThePerson<{ email: string | null }>(client, person, "SELECT access.use_email_change($1, $2) AS email", [change, at])).then((row) => row?.email);
    }

    function makeCode(person: string): Promise<string> {
      return first(asThePerson<{ id: string }>(app, person, "SELECT access.make_recovery_code($1, 1, $2) AS id", [someHmac(), T0])).then((row) => String(row?.id));
    }

    async function usedAt(table: "access.email_changes" | "access.recovery_codes", id: string): Promise<Date | null | undefined> {
      const found = await owner.query<{ used_at: Date | null }>(`SELECT used_at FROM ${table} WHERE id = $1`, [id]);
      return found.rows[0]?.used_at;
    }

    it("opens a change for the transaction's person, with the new address, the code's HMAC and key id, and gives it while it lives", async () => {
      const person = await addIdentity(owner);
      const hmac = someHmac();
      const id = await open(app, person, { email: "ny.adress@example.com", hmac, keyId: 3, at: T0, end: later(T0, 20) });
      expect(await changeFor(person)).toEqual([{ change_id: id, email: "ny.adress@example.com", key_id: 3, code_hmac: hmac, wrong_attempts: 0, expires_at: later(T0, 20) }]);
      const kept = await owner.query("SELECT identity_id, recovery_code_id, created_at, expires_at, used_at FROM access.email_changes WHERE id = $1", [id]);
      expect(kept.rows).toEqual([{ identity_id: person, recovery_code_id: null, created_at: T0, expires_at: later(T0, 20), used_at: null }]);
      // From its end on it is gone, and another person, or no person, sees none.
      expect(await changeFor(person, null, later(T0, 20))).toEqual([]);
      expect(await changeFor(await addIdentity(owner))).toEqual([]);
      expect(await anonymously(app, "SELECT * FROM access.email_change_for(NULL, $1)", [T0])).toEqual([]);
    });

    it("opens none with no person set, nor for a deleted identity", async () => {
      expect(await first(anonymously<{ id: string | null }>(app, "SELECT access.open_email_change($1, $2, 1, NULL, $3, $4) AS id", [someEmail(), someHmac(), T0, later(T0, 20)]))).toEqual({
        id: null,
      });
      const deleted = await addIdentity(owner);
      await asPerson(app, deleted, () => app.query(DELETE_IDENTITY, [deleted]));
      expect(await open(app, deleted)).toBeNull();
    });

    it("replaces the person's change with a new one, also when two are opened at once, so one change is left", async () => {
      const person = await addIdentity(owner);
      const old = await open(app, person);
      const opened = await Promise.all(pair().map((client) => open(client, person)));
      const left = await changeFor(person);
      expect(left).toHaveLength(1);
      expect(opened).toContain(left[0]?.change_id);
      expect(opened).not.toContain(old);
      const rows = await owner.query("SELECT count(*)::int AS count FROM access.email_changes WHERE identity_id = $1", [person]);
      expect(rows.rows).toEqual([{ count: 1 }]);
    });

    it("takes an address of 1 to 254 characters whose fold is its lower case, an HMAC of 32 bytes, a key id from 1 to 255 and at most five wrong attempts", async () => {
      const person = await addIdentity(owner);
      await expectError(open(app, person, { email: "" }), CHECK_VIOLATION, /email_changes_email_length/);
      await expectError(open(app, person, { email: `${"a".repeat(243)}@example.com` }), CHECK_VIOLATION, /email_changes_email_length/);
      expect(await open(app, person, { email: `${"a".repeat(242)}@example.com` })).toEqual(expect.any(String));
      await expectError(open(app, person, { email: "strasse@straße.example.com" }), CHECK_VIOLATION, /email_changes_email_folds_as_lower_case/);
      await expectError(open(app, person, { hmac: randomBytes(31) }), CHECK_VIOLATION, /email_changes_code_hmac_form/);
      await expectError(open(app, person, { keyId: 0 }), CHECK_VIOLATION, /email_changes_key_id_range/);
      await expectError(open(app, person, { keyId: 256 }), CHECK_VIOLATION, /email_changes_key_id_range/);
      const id = String(await open(app, person));
      await expectError(owner.query("UPDATE access.email_changes SET wrong_attempts = 6 WHERE id = $1", [id]), CHECK_VIOLATION, /email_changes_attempts_range/);
    });

    it("claims five attempts of a change in all, also from parallel calls, and only for its own person", async () => {
      const person = await addIdentity(owner);
      const change = String(await open(app, person));
      expect(await claim(app, await addIdentity(owner), change)).toBeNull();
      const claimed = await Promise.all(parallel.map((client) => claim(client, person, change)));
      expect(claimed.filter((attempt) => attempt !== null).sort()).toEqual([1, 2, 3, 4, 5]);
      expect(claimed.filter((attempt) => attempt === null)).toHaveLength(1);
      expect(await claim(app, person, change)).toBeNull();
      expect(await changeFor(person)).toEqual([]);
      // None from its end on.
      const ended = String(await open(app, person, { end: later(T0, 20) }));
      expect(await claim(app, person, ended, later(T0, 20))).toBeNull();
    });

    it("uses a change once after a claimed attempt, gives that attempt back and the new address, also from two parallel calls", async () => {
      const person = await addIdentity(owner);
      const change = String(await open(app, person, { email: "ny.adress@example.com" }));
      // With no attempt claimed, it is not used.
      expect(await useChange(app, person, change)).toBeNull();
      await claim(app, person, change);
      await claim(app, person, change);
      expect(await useChange(app, await addIdentity(owner), change)).toBeNull();
      const used = await Promise.all(pair().map((client) => useChange(client, person, change, later(T0, 1))));
      expect([...used].sort()).toEqual(["ny.adress@example.com", null].sort());
      const kept = await owner.query("SELECT used_at, wrong_attempts FROM access.email_changes WHERE id = $1", [change]);
      expect(kept.rows).toEqual([{ used_at: later(T0, 1), wrong_attempts: 1 }]);
      expect(await useChange(app, person, change, later(T0, 2))).toBeNull();
      expect(await changeFor(person, null, later(T0, 2))).toEqual([]);
    });

    it("opens a change that waits on a live recovery code of its own person alone, without a personnummer, and none on another", async () => {
      const person = await addIdentity(owner);
      const code = await makeCode(person);
      const change = await open(app, person, { recoveryCode: code });
      expect((await changeFor(person, code)).map((row) => row.change_id)).toEqual([change]);
      // The change waits on that code: none is given without it, or with another.
      expect(await changeFor(person)).toEqual([]);
      expect(await changeFor(person, randomUUID())).toEqual([]);
      const stranger = await addIdentity(owner);
      expect(await open(app, stranger, { recoveryCode: code })).toBeNull();
      expect(await open(app, person, { recoveryCode: randomUUID() })).toBeNull();
      // Not on a used code, nor for an identity with a personnummer.
      const other = await addIdentity(owner);
      const used = await makeCode(other);
      await asPerson(app, other, () => app.query("SELECT access.use_recovery_code($1, $2)", [used, T0]));
      expect(await open(app, other, { recoveryCode: used })).toBeNull();
      const numbered = await addIdentity(owner);
      const before = await makeCode(numbered);
      await giveNumber(numbered, PERSONAL_IDENTITY_NUMBERS[2]);
      expect(await open(app, numbered, { recoveryCode: before })).toBeNull();
    });

    it("refuses a change that waits on another identity's recovery code, for every role", async () => {
      const person = await addIdentity(owner);
      const code = await makeCode(person);
      const stranger = await addIdentity(owner);
      await expectError(
        owner.query(
          "INSERT INTO access.email_changes (identity_id, email, code_hmac, key_id, recovery_code_id, created_at, expires_at) VALUES ($1, $2, $3, 1, $4, $5, $6)",
          [stranger, someEmail(), someHmac(), code, T0, later(T0, 20)],
        ),
        FOREIGN_KEY_VIOLATION,
        /email_changes_recovery_code_fkey/,
      );
    });

    it("uses the recovery code that a change waits on in the same call, and only while that code is unused", async () => {
      const person = await addIdentity(owner);
      const code = await makeCode(person);
      const change = String(await open(app, person, { email: "ny.adress@example.com", recoveryCode: code }));
      await claim(app, person, change);
      expect(await useChange(app, person, change, later(T0, 1))).toBe("ny.adress@example.com");
      expect(await usedAt("access.recovery_codes", code)).toEqual(later(T0, 1));
      // A change whose recovery code was used for the mobile number meanwhile is not used, and changes nothing.
      const other = await addIdentity(owner);
      const otherCode = await makeCode(other);
      const waiting = String(await open(app, other, { recoveryCode: otherCode }));
      await claim(app, other, waiting);
      await asPerson(app, other, () => app.query("SELECT access.use_recovery_code($1, $2)", [otherCode, later(T0, 1)]));
      expect(await useChange(app, other, waiting, later(T0, 2))).toBeNull();
      expect(await usedAt("access.email_changes", waiting)).toBeNull();
      // And one whose identity got a personnummer meanwhile is not used either.
      const third = await addIdentity(owner);
      const thirdCode = await makeCode(third);
      const thirdChange = String(await open(app, third, { recoveryCode: thirdCode }));
      await claim(app, third, thirdChange);
      await giveNumber(third, PERSONAL_IDENTITY_NUMBERS[0]);
      expect(await useChange(app, third, thirdChange, later(T0, 2))).toBeNull();
      expect(await usedAt("access.recovery_codes", thirdCode)).toBeNull();
    });

    it("uses the recovery code once between a change that waits on it and a use of it for the mobile number, at the same time", async () => {
      const person = await addIdentity(owner);
      const code = await makeCode(person);
      const change = String(await open(app, person, { recoveryCode: code }));
      await claim(app, person, change);
      const [one, other] = pair();
      const outcomes = await Promise.all([
        useChange(one, person, change, later(T0, 1)).then((email) => email !== null),
        asPerson(other, person, () => other.query<{ used: boolean }>("SELECT access.use_recovery_code($1, $2) AS used", [code, later(T0, 1)])).then(
          (found) => found.rows[0]?.used === true,
        ),
      ]);
      expect(outcomes.filter(Boolean)).toHaveLength(1);
      expect(await usedAt("access.recovery_codes", code)).toEqual(later(T0, 1));
      expect((await usedAt("access.email_changes", change)) === null).toBe(!outcomes[0]);
    });

    it("takes away the change that waits on a recovery code when a new code replaces it", async () => {
      const person = await addIdentity(owner);
      const code = await makeCode(person);
      const change = String(await open(app, person, { recoveryCode: code }));
      await makeCode(person);
      const left = await owner.query("SELECT count(*)::int AS count FROM access.email_changes WHERE id = $1", [change]);
      expect(left.rows).toEqual([{ count: 0 }]);
    });

    it("keeps the time a change was used once it is set, for every role", async () => {
      const person = await addIdentity(owner);
      const change = String(await open(app, person));
      await claim(app, person, change);
      await useChange(app, person, change, later(T0, 1));
      for (const value of [later(T0, 2), null]) {
        await expectRefusal(owner.query("UPDATE access.email_changes SET used_at = $2 WHERE id = $1", [change, value]), "immutable_field", {
          field: "used_at",
          operation: "update",
        });
      }
    });
  });
});
