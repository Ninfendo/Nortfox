// SPDX-License-Identifier: AGPL-3.0-only

// The key check at start, on PostgreSQL as nortfox_app. The first start of
// an install stores, in access.install_keys, the key id and a fixed text
// sealed under the install secret. Each later start opens it with its own
// key, and refuses to start when it cannot, or when the install has the
// check value of a key id that it gives no key for: a key made again by
// mistake, with any key id, fails loudly, before it writes anything the old
// key cannot read. A change of install secret gives the old keys' files
// (NORTFOX_OLD_SECRET_KEY_FILES): the start stores the check value of the
// new key id once every old key opens its own, and the rekey command later
// retires an old key id's check value, which a start then needs no key for
// (modules/auth/rekey.db.test.ts).

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool } from "../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../test/database.ts";
import { InstallKey, checkInstallKey, opensCheckValue } from "./install-key.ts";

const SECRET = Buffer.from("4b6d8f0a2c4e6b8d0f1a3c5e7b9d1f3a5c7e9b0d2f4a6c8e0b1d3f5a7c9e1b3d", "hex");
const OTHER_SECRET = Buffer.from("a3c5e7b9d1f3a5c7e9b0d2f4a6c8e0b1d3f5a7c9e1b3d4b6d8f0a2c4e6b8d0f1", "hex");
const THIRD_SECRET = Buffer.from("5e7b9d1f3a5c7e9b0d2f4a6c8e0b1d3f5a7c9e1b3d4b6d8f0a2c4e6b8d0f1a3c", "hex");

/** The message of a start that the key check refused, after checking that it names no secret. */
async function refusal(start: Promise<void>): Promise<string> {
  const message = await start.then(
    () => "The start passed.",
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
  for (const secret of [SECRET, OTHER_SECRET, THIRD_SECRET]) {
    expect(message).not.toContain(secret.toString("hex"));
    expect(message).not.toContain(secret.toString("hex").slice(0, 16));
  }
  return message;
}

describe("the key check at start", () => {
  let db: TestDatabase;
  let pool: AppPool;
  let owner: Client;

  beforeAll(async () => {
    db = await freshDatabase();
    pool = appPool(db, 2);
    owner = await db.connect("owner");
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  async function stored(): Promise<{ key_id: number; check_value: Buffer }[]> {
    return (await owner.query<{ key_id: number; check_value: Buffer }>("SELECT key_id, check_value FROM access.install_keys ORDER BY key_id")).rows;
  }

  it("stores the check value on the first start, as the app, and the value opens with the key", async () => {
    expect(await stored()).toEqual([]);
    const key = new InstallKey(1, SECRET);
    await checkInstallKey(pool.database, key);
    const rows = await stored();
    expect(rows.map((row) => row.key_id)).toEqual([1]);
    expect(opensCheckValue(key, rows[0]?.check_value ?? Buffer.alloc(0))).toBe(true);
    expect(rows[0]?.check_value.includes(SECRET)).toBe(false);
  });

  it("lets a later start with the same key pass, and stores nothing new", async () => {
    const before = await stored();
    await checkInstallKey(pool.database, new InstallKey(1, SECRET));
    expect(await stored()).toEqual(before);
  });

  it("stops a start whose key does not open the check value of its id, and never names the secret", async () => {
    const before = await stored();
    expect(await refusal(checkInstallKey(pool.database, new InstallKey(1, OTHER_SECRET)))).toBe(
      "The install secret does not open the check value that this install stored for key id 1. " +
        "It is not the key that the install used under that key id. Start the server with that key, from your backup of it.",
    );
    expect(await stored()).toEqual(before);
  });

  it("stops a start with another key id and no old key file, while the install has the check value of its first key, names that key id, and stores nothing", async () => {
    // A key made again by mistake with the next key id: the server cannot open what the first key sealed.
    const before = await stored();
    for (const key of [new InstallKey(2, OTHER_SECRET), new InstallKey(2, SECRET)]) {
      expect(await refusal(checkInstallKey(pool.database, key))).toBe(
        "The install secret has key id 2, and no key is given for key id 1, whose check value this install stored. " +
          "Give the key of every key id that this install stored, as the install secret or in NORTFOX_OLD_SECRET_KEY_FILES, from your backup.",
      );
    }
    expect(await stored()).toEqual(before);
    // The first key still starts.
    await checkInstallKey(pool.database, new InstallKey(1, SECRET));
  });

  it("leaves the app no way to change a stored check value", async () => {
    const app = await db.connect("app");
    await expect(app.query("UPDATE access.install_keys SET check_value = '\\x00'")).rejects.toThrow(/permission denied/);
    await expect(app.query("UPDATE access.install_keys SET retired_at = now()")).rejects.toThrow(/permission denied/);
    await expect(app.query("DELETE FROM access.install_keys")).rejects.toThrow(/permission denied/);
    await expect(app.query("SELECT key_id FROM access.install_keys")).rejects.toThrow(/permission denied/);
    // Nor to retire one: the rekey command runs as the owner, which alone runs its functions (migration 0014).
    await expect(app.query("SELECT access.retire_install_key(1, 2, now())")).rejects.toThrow(/permission denied for function retire_install_key/);
  });
});

// The build notes of part 1 (step 3 and review round 3) ask this of part 7:
// with old key files, a start stores the check value of a new key id once
// the old ones open, and needs a key for every stored key id that is not
// retired.
describe("the key check at start, with old key files", () => {
  let db: TestDatabase;
  let pool: AppPool;
  let owner: Client;
  const first = new InstallKey(1, SECRET);

  beforeAll(async () => {
    db = await freshDatabase();
    pool = appPool(db, 2);
    owner = await db.connect("owner");
    await checkInstallKey(pool.database, first);
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  async function stored(): Promise<{ key_id: number; check_value: Buffer; retired: boolean }[]> {
    return (
      await owner.query<{ key_id: number; check_value: Buffer; retired: boolean }>(
        "SELECT key_id, check_value, retired_at IS NOT NULL AS retired FROM access.install_keys ORDER BY key_id",
      )
    ).rows;
  }

  it("stops a start whose old key file does not open its key id's check value, and stores nothing", async () => {
    const before = await stored();
    expect(await refusal(checkInstallKey(pool.database, new InstallKey(2, OTHER_SECRET, [new InstallKey(1, THIRD_SECRET)])))).toBe(
      "The old key file of key id 1 does not open the check value that this install stored for key id 1. " +
        "It is not the key that the install used under that key id. Give that key's file, from your backup of it.",
    );
    expect(await stored()).toEqual(before);
  });

  it("stops a start with an old key file of a key id that the install stored no check value for, and stores nothing", async () => {
    const before = await stored();
    expect(await refusal(checkInstallKey(pool.database, new InstallKey(2, OTHER_SECRET, [first, new InstallKey(5, THIRD_SECRET)])))).toBe(
      "An old key file has key id 5, and this install stored no check value for key id 5: the install never used that key. Take its file out of NORTFOX_OLD_SECRET_KEY_FILES.",
    );
    expect(await stored()).toEqual(before);
  });

  it("stores the check value of a new key id once every old key opens its own, and the new key opens it", async () => {
    const second = new InstallKey(2, OTHER_SECRET, [first]);
    await checkInstallKey(pool.database, second);
    const rows = await stored();
    expect(rows.map((row) => [row.key_id, row.retired])).toEqual([
      [1, false],
      [2, false],
    ]);
    expect(opensCheckValue(new InstallKey(2, OTHER_SECRET), rows[1]?.check_value ?? Buffer.alloc(0))).toBe(true);
    // A later start with the same keys passes, and stores nothing new; so does one that gives the old key as the install secret, and the new one as an old key.
    await checkInstallKey(pool.database, second);
    await checkInstallKey(pool.database, new InstallKey(1, SECRET, [new InstallKey(2, OTHER_SECRET)]));
    expect(await stored()).toEqual(rows);
  });

  it("refuses a start that gives no key for a key id with a stored check value that is not retired, names that key id, and stores nothing", async () => {
    const before = await stored();
    // The new key alone: the old key file went too early.
    expect(await refusal(checkInstallKey(pool.database, new InstallKey(2, OTHER_SECRET)))).toBe(
      "The install secret has key id 2, and no key is given for key id 1, whose check value this install stored. " +
        "Give the key of every key id that this install stored, as the install secret or in NORTFOX_OLD_SECRET_KEY_FILES, from your backup.",
    );
    // The old key alone, as the install secret.
    expect(await refusal(checkInstallKey(pool.database, first))).toBe(
      "The install secret has key id 1, and no key is given for key id 2, whose check value this install stored. " +
        "Give the key of every key id that this install stored, as the install secret or in NORTFOX_OLD_SECRET_KEY_FILES, from your backup.",
    );
    // A third key with only one of the two: nothing is stored for it.
    expect(await refusal(checkInstallKey(pool.database, new InstallKey(3, THIRD_SECRET, [new InstallKey(2, OTHER_SECRET)])))).toBe(
      "The install secret has key id 3, and no key is given for key id 1, whose check value this install stored. " +
        "Give the key of every key id that this install stored, as the install secret or in NORTFOX_OLD_SECRET_KEY_FILES, from your backup.",
    );
    // A key made again by mistake names every key id it lacks.
    expect(await refusal(checkInstallKey(pool.database, new InstallKey(4, THIRD_SECRET)))).toBe(
      "The install secret has key id 4, and no key is given for key ids 1, 2, whose check values this install stored. " +
        "Give the key of every key id that this install stored, as the install secret or in NORTFOX_OLD_SECRET_KEY_FILES, from your backup.",
    );
    expect(await stored()).toEqual(before);
  });

  it("needs no key for a retired key id, still checks one that is given, and refuses a retired key id as the install secret", async () => {
    // Nothing on this install needs key id 1, so the rekey command's function retires it, as the owner, as the command runs.
    const retired = await owner.query<{ retired: boolean }>("SELECT access.retire_install_key(1, 2, pg_catalog.now()) AS retired");
    expect(retired.rows).toEqual([{ retired: true }]);
    const before = await stored();
    expect(before.map((row) => [row.key_id, row.retired])).toEqual([
      [1, true],
      [2, false],
    ]);
    await checkInstallKey(pool.database, new InstallKey(2, OTHER_SECRET));
    await checkInstallKey(pool.database, new InstallKey(2, OTHER_SECRET, [first]));
    expect(await refusal(checkInstallKey(pool.database, new InstallKey(2, OTHER_SECRET, [new InstallKey(1, THIRD_SECRET)])))).toBe(
      "The old key file of key id 1 does not open the check value that this install stored for key id 1. " +
        "It is not the key that the install used under that key id. Give that key's file, from your backup of it.",
    );
    expect(await refusal(checkInstallKey(pool.database, new InstallKey(1, SECRET, [new InstallKey(2, OTHER_SECRET)])))).toBe(
      "The install secret has key id 1, whose check value the rekey command retired: the install no longer uses that key. Start the server with the install's current key.",
    );
    // A new key id after the retirement needs only the key ids that are not retired.
    await checkInstallKey(pool.database, new InstallKey(3, THIRD_SECRET, [new InstallKey(2, OTHER_SECRET)]));
    expect((await stored()).map((row) => [row.key_id, row.retired])).toEqual([
      [1, true],
      [2, false],
      [3, false],
    ]);
  });
});

// access.install_key itself, as the app calls it: the database stores the
// check value of a new key id only beside a key for every stored key id that
// is not retired, whatever the server then does.
describe("access.install_key", () => {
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

  /** Calls the function with the old key ids `old`, or with two arguments when `old` is "none given"; gives the key ids it gave back, each with whether it is retired. */
  async function keep(keyId: number, old: readonly number[] | null | "none given"): Promise<[number, boolean][]> {
    const found =
      old === "none given"
        ? await app.query<{ kept_key_id: number; retired: boolean }>("SELECT kept_key_id, retired FROM access.install_key($1, $2)", [keyId, Buffer.from("a made-up value")])
        : await app.query<{ kept_key_id: number; retired: boolean }>("SELECT kept_key_id, retired FROM access.install_key($1, $2, $3)", [keyId, Buffer.from("a made-up value"), old]);
    return found.rows.map((row) => [row.kept_key_id, row.retired]);
  }

  it("stores the value of a new key id only when every stored key id that is not retired is among the old key ids given", async () => {
    expect(await keep(1, "none given")).toEqual([[1, false]]);
    // Key id 2 with no old key id, with another, or with none at all, stores nothing.
    for (const old of ["none given", [], [3], [2], null] as const) {
      expect(await keep(2, old)).toEqual([[1, false]]);
    }
    expect(await keep(2, [1])).toEqual([
      [1, false],
      [2, false],
    ]);
    // Key id 3 needs both.
    for (const old of [[1], [2], [1, 4]] as const) {
      expect(await keep(3, old)).toEqual([
        [1, false],
        [2, false],
      ]);
    }
    // A stored key id stores nothing again, with any old key ids.
    const before = (await owner.query<{ key_id: number; check_value: Buffer }>("SELECT key_id, check_value FROM access.install_keys ORDER BY key_id")).rows;
    expect(await keep(1, [2])).toEqual([
      [1, false],
      [2, false],
    ]);
    expect((await owner.query("SELECT key_id, check_value FROM access.install_keys ORDER BY key_id")).rows).toEqual(before);
    // Once key id 1 is retired, key id 3 needs key id 2 alone; key id 1 never comes back.
    expect((await owner.query<{ retired: boolean }>("SELECT access.retire_install_key(1, 2, pg_catalog.now()) AS retired")).rows).toEqual([{ retired: true }]);
    expect(await keep(3, [2])).toEqual([
      [1, true],
      [2, false],
      [3, false],
    ]);
    expect(await keep(1, [2, 3])).toEqual([
      [1, true],
      [2, false],
      [3, false],
    ]);
  });
});
