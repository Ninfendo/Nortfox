// SPDX-License-Identifier: AGPL-3.0-only

// The database's functions of the person's own login data (plan 2.5, 2.6 and
// 2.18): the app reaches the password and the TOTP secrets, secret tables,
// only through them, as nortfox_app. Each acts for the transaction's person,
// read from the settings, never from a parameter, and only for an active
// identity. One that writes locks the identity's row first, so a deletion of
// the identity at the same time waits for it, and then erases what it
// wrote:
//
// - access.verification_password(): the person's password hash, which a
//   verification checks.
// - access.set_password(hash, at): the person's new password.
// - access.enrol_totp_secret(id, secret, at): a new pending TOTP secret, in
//   place of a pending one.
// - access.pending_totp_secret(): the pending secret, sealed.
// - access.confirm_totp_secret(id, step, at): the pending secret becomes
//   the person's, once, with a code's step, and the one it replaces is
//   deleted.
// - access.forget_known_devices(): every known device of the person is
//   forgotten, as a password reset does.
// - access.hold_password_login(two_step, password_hash): the login that a
//   password step checked, held for the rest of its second transaction,
//   which runs as the person: true while the person is active with that
//   two-step choice and that password hash.

import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CHECK_VIOLATION, backendPid, begin, expectError, freshDatabase, untilWaitingForLock, type TestDatabase } from "../../../test/database.ts";
import { DELETE_IDENTITY, addIdentity, addPassword, addTotpSecret, anonymously, asPerson, phcString, sealedSecret, tokenHash } from "../../../test/identities.ts";

const T0 = new Date("2090-03-15T10:00:00.000Z");

describe("the functions of the person's own login data", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let superuser: Client;
  const parallel: Client[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    for (let count = 0; count < 2; count += 1) {
      parallel.push(await db.connect("app"));
    }
  });

  afterAll(async () => {
    await db.close();
  });

  /** Runs one statement as the app, as `person`, and gives its first row. */
  async function asThePerson<T extends object>(person: string, sql: string, params: readonly unknown[] = [], client: Client = app): Promise<T | undefined> {
    return asPerson(client, person, async () => (await client.query<T>(sql, [...params])).rows[0]);
  }

  async function secretsOf(person: string): Promise<{ id: string; state: string; last_used_step: string | null }[]> {
    const found = await superuser.query<{ id: string; state: string; last_used_step: string | null }>(
      "SELECT id, state, last_used_step::text AS last_used_step FROM access.totp_secrets WHERE identity_id = $1 ORDER BY state",
      [person],
    );
    return found.rows;
  }

  async function hashOf(person: string): Promise<string | undefined> {
    return (await superuser.query<{ password_hash: string }>("SELECT password_hash FROM access.password_credentials WHERE identity_id = $1", [person])).rows[0]?.password_hash;
  }

  it("verification_password gives the person's own password hash, NULL without one, and nothing of anyone else", async () => {
    const person = await addIdentity(owner);
    const other = await addIdentity(owner);
    const hash = await addPassword(owner, person);
    await addPassword(owner, other);
    expect(await asThePerson(person, "SELECT access.verification_password() AS hash")).toEqual({ hash });
    const without = await addIdentity(owner);
    expect(await asThePerson(without, "SELECT access.verification_password() AS hash")).toEqual({ hash: null });
    expect(await anonymously(app, "SELECT access.verification_password() AS hash")).toEqual([{ hash: null }]);
  });

  it("set_password sets the person's own password, makes one for a person who had none, and keeps only an Argon2id hash", async () => {
    const person = await addIdentity(owner);
    const old = await addPassword(owner, person);
    const fresh = phcString();
    expect(await asThePerson(person, "SELECT access.set_password($1, $2) AS done", [fresh, T0])).toEqual({ done: true });
    expect(await hashOf(person)).toBe(fresh);
    expect(fresh).not.toBe(old);
    const none = await addIdentity(owner);
    expect(await asThePerson(none, "SELECT access.set_password($1, $2) AS done", [fresh, T0])).toEqual({ done: true });
    expect(await hashOf(none)).toBe(fresh);
    await expectError(asThePerson(person, "SELECT access.set_password($1, $2) AS done", ["lösenord-i-klartext", T0]), CHECK_VIOLATION);
    expect(await anonymously(app, "SELECT access.set_password($1, $2) AS done", [phcString(), T0])).toEqual([{ done: false }]);
    expect(await hashOf(person)).toBe(fresh);
  });

  it("enrol_totp_secret makes one pending secret of the person's, in place of a pending one, and leaves the active one", async () => {
    const person = await addIdentity(owner);
    const active = await addTotpSecret(owner, person, "active");
    const first = randomUUID();
    const second = randomUUID();
    expect(await asThePerson(person, "SELECT access.enrol_totp_secret($1, $2, $3) AS done", [first, sealedSecret(), T0])).toEqual({ done: true });
    expect(await asThePerson(person, "SELECT access.enrol_totp_secret($1, $2, $3) AS done", [second, sealedSecret(), T0])).toEqual({ done: true });
    expect(await secretsOf(person)).toEqual([
      { id: active, state: "active", last_used_step: null },
      { id: second, state: "pending", last_used_step: null },
    ]);
    expect(await asThePerson<{ secret_id: string }>(person, "SELECT secret_id FROM access.pending_totp_secret()")).toEqual({ secret_id: second });
    // Another person sees no pending secret of the person's, and a transaction with no person makes none.
    const other = await addIdentity(owner);
    expect(await asThePerson(other, "SELECT secret_id FROM access.pending_totp_secret()")).toBeUndefined();
    expect(await anonymously(app, "SELECT access.enrol_totp_secret($1, $2, $3) AS done", [randomUUID(), sealedSecret(), T0])).toEqual([{ done: false }]);
  });

  it("confirm_totp_secret makes the person's pending secret active once, with a step after the last, and deletes the one it replaces", async () => {
    const person = await addIdentity(owner);
    await addTotpSecret(owner, person, "active");
    const pending = randomUUID();
    await asThePerson(person, "SELECT access.enrol_totp_secret($1, $2, $3)", [pending, sealedSecret(), T0]);
    // Another person cannot confirm it, and neither can a transaction with no person.
    const other = await addIdentity(owner);
    expect(await asThePerson(other, "SELECT access.confirm_totp_secret($1, $2, $3) AS done", [pending, 100, T0])).toEqual({ done: false });
    expect(await anonymously(app, "SELECT access.confirm_totp_secret($1, $2, $3) AS done", [pending, 100, T0])).toEqual([{ done: false }]);
    // Of two confirmations at once, one confirms.
    const [one, two] = parallel as [Client, Client];
    const both = await Promise.all(
      [one, two].map((client) => asThePerson<{ done: boolean }>(person, "SELECT access.confirm_totp_secret($1, $2, $3) AS done", [pending, 100, T0], client)),
    );
    expect(both.map((row) => row?.done).sort()).toEqual([false, true]);
    expect(await secretsOf(person)).toEqual([{ id: pending, state: "active", last_used_step: "100" }]);
    // The secret is active now, so it confirms nothing more.
    expect(await asThePerson(person, "SELECT access.confirm_totp_secret($1, $2, $3) AS done", [pending, 101, T0])).toEqual({ done: false });
  });

  it("confirm_totp_secret refuses a step that is not after the last one taken of the secret", async () => {
    const person = await addIdentity(owner);
    const pending = randomUUID();
    await asThePerson(person, "SELECT access.enrol_totp_secret($1, $2, $3)", [pending, sealedSecret(), T0]);
    await owner.query("UPDATE access.totp_secrets SET last_used_step = 200 WHERE id = $1", [pending]);
    expect(await asThePerson(person, "SELECT access.confirm_totp_secret($1, $2, $3) AS done", [pending, 200, T0])).toEqual({ done: false });
    expect(await asThePerson(person, "SELECT access.confirm_totp_secret($1, $2, $3) AS done", [pending, 201, T0])).toEqual({ done: true });
  });

  it("a deletion of the identity waits for a new password, and then erases it; one that comes first leaves no row to write", async () => {
    const person = await addIdentity(owner);
    await addPassword(owner, person);
    const [writer, deleter] = parallel as [Client, Client];
    await begin(writer, { actor: person, kind: "user", channel: "rest" });
    expect((await writer.query("SELECT access.set_password($1, $2) AS done", [phcString(), T0])).rows).toEqual([{ done: true }]);
    const pid = await backendPid(deleter);
    const deleting = asPerson(deleter, person, () => deleter.query(DELETE_IDENTITY, [person]));
    await untilWaitingForLock(superuser, pid);
    await writer.query("COMMIT");
    await deleting;
    expect(await hashOf(person)).toBeUndefined();
    // Once deleted, the identity gets no password and no secret.
    expect(await asThePerson(person, "SELECT access.set_password($1, $2) AS done", [phcString(), T0])).toEqual({ done: false });
    expect(await asThePerson(person, "SELECT access.enrol_totp_secret($1, $2, $3) AS done", [randomUUID(), sealedSecret(), T0])).toEqual({ done: false });
    expect(await hashOf(person)).toBeUndefined();
    expect(await secretsOf(person)).toEqual([]);
  });

  it("forget_known_devices forgets every known device of the person's own, and of no one else, and gives how many", async () => {
    const person = await addIdentity(owner);
    const other = await addIdentity(owner);
    for (const each of [person, person, other]) {
      await anonymously(app, "SELECT access.remember_device($1, $2, 'chrome', 'windows', true, $3)", [each, tokenHash(), T0]);
    }
    const devicesOf = async (who: string): Promise<number> =>
      (await superuser.query<{ count: number }>("SELECT count(*)::int AS count FROM access.known_devices WHERE identity_id = $1", [who])).rows[0]?.count ?? 0;
    // A transaction with no person forgets nothing.
    expect(await anonymously(app, "SELECT access.forget_known_devices() AS forgotten")).toEqual([{ forgotten: 0 }]);
    expect(await asThePerson(person, "SELECT access.forget_known_devices() AS forgotten")).toEqual({ forgotten: 2 });
    expect(await devicesOf(person)).toBe(0);
    expect(await devicesOf(other)).toBe(1);
    expect(await asThePerson(person, "SELECT access.forget_known_devices() AS forgotten")).toEqual({ forgotten: 0 });
  });

  it("hold_password_login holds the person's own login only: the two-step choice and the password hash it was checked against, and no one else's", async () => {
    const person = await addIdentity(owner);
    const other = await addIdentity(owner);
    const hash = await addPassword(owner, person);
    const otherHash = await addPassword(owner, other);
    const hold = async (as: string | undefined, twoStep: string, passwordHash: string): Promise<unknown> =>
      as === undefined
        ? (await anonymously(app, "SELECT access.hold_password_login($1, $2) AS held", [twoStep, passwordHash]))[0]
        : asThePerson(as, "SELECT access.hold_password_login($1, $2) AS held", [twoStep, passwordHash]);
    expect(await hold(person, "new_device_90_days", hash)).toEqual({ held: true });
    expect(await hold(person, "every_login", hash)).toEqual({ held: false });
    expect(await hold(person, "new_device_90_days", phcString())).toEqual({ held: false });
    // The login of another person than the transaction's is never held: false, also with that person's own two-step choice and hash.
    expect(await hold(person, "new_device_90_days", otherHash)).toEqual({ held: false });
    expect(await hold(other, "new_device_90_days", hash)).toEqual({ held: false });
    expect(await hold(undefined, "new_device_90_days", hash)).toEqual({ held: false });
  });

  it("the app runs each of them, and reads neither table itself", async () => {
    for (const table of ["access.password_credentials", "access.totp_secrets", "access.known_devices"]) {
      await expectError(anonymously(app, `SELECT 1 FROM ${table}`), "42501");
    }
  });
});
