// SPDX-License-Identifier: AGPL-3.0-only

// The two kinds of BankID order in access.bankid_orders (slice 2f, part 2a;
// plan 2.9; the migration NNNN_bankid_kinds.sql). An order is for another
// device, by its QR code, or for this device, by the BankID app on the same
// device and a return URL with a nonce. The rows of 0013 count as orders for
// another device. An order for this device keeps its nonce only as the
// nonce's hash, and the address it started from only sealed; an order for
// another device keeps neither. Every verification order is bound to the
// session that started it, by the session token's hash, and the migration
// deleted the verification orders it found, since none had a binding.
//
// An order for this device that BankID completed waits in the held status
// signed until its nonce comes: a login's keeps the identity and the
// personnummer, or the unknown mark and neither; a verification's keeps the
// person's own number. Only the right login cookie or session with the
// right nonce's hash moves it on, once. A signed order that fails keeps no
// personnummer, and a login order no identity. An unknown personnummer fails
// an order for another device and keeps nothing (since part 2b the server
// commits that). The start address changes only when the rekey command moves
// it.
//
// The pace (part 3a; plan 2.10; the migration NNNN_bankid_pace.sql): an
// order keeps when it last asked BankID, from the start's answer on, and a
// collect claims the right to ask with one conditional update, two seconds
// after the last ask, so two at once claim once. It keeps BankID's last
// pending hint code, and BankID's failed one; every fail of NortFox's own
// clears it, and a failed order never keeps one of BankID's pending codes. It
// counts BankID's maintenance answers in a row, and marks an order that
// NortFox failed on its own error. The cancels that part 3b calls fail an
// order here: a cancel of a pending or signed order, and of a login at the
// password step, which only that cancel moves out of the step; and a new
// start's cancel of the browser's or the session's own pending and signed
// orders.
//
// The takeover (issue #222; the migration NNNN_bankid_takeover.sql): an order
// counts the asks of BankID that no note has ended since BankID's last
// pending answer, so a claim tells whether it took over a lease that no note
// ended. The people, the numbers and the sealed values are made up.

import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BANKID_NUMBERS } from "../../../test/bankid.ts";
import {
  CHECK_VIOLATION,
  backendPid,
  begin,
  emptyDatabase,
  expectError,
  expectRefusal,
  freshDatabase,
  untilWaitingForLock,
  type TestDatabase,
} from "../../../test/database.ts";
import { DELETE_IDENTITY, addIdentity, addPassword, anonymously, asPerson, later, tokenHash } from "../../../test/identities.ts";
import { expectNoSecretsAtRest } from "../../../test/secrets.ts";
import { migrate, readMigrations } from "../../db/migrate.ts";
import { tableGuardProblems } from "../../db/table-guard.ts";

/** The server's clock when the rows are made. */
const T0 = new Date("2090-05-04T09:00:00.000Z");

/** PostgreSQL's SQLSTATE for a NOT NULL column that a row leaves out. */
const NOT_NULL_VIOLATION = "23502";

type Kind = "other-device" | "this-device";
type Purpose = "login" | "verification";

/** The statuses an order can have. */
const STATUSES = ["pending", "signed", "failed", "complete", "password-step"] as const;
type Status = (typeof STATUSES)[number];

/** A made-up sealed value of `length` bytes: the version 1, the key id, then the nonce, the ciphertext and the tag. */
function sealedOf(length: number, keyId = 1): Buffer {
  return Buffer.concat([Buffer.from([1, keyId]), randomBytes(length - 2)]);
}

/** A sealed QR start secret: a UUID's 36 characters, sealed (66 bytes). */
const someQrSecret = (): Buffer => sealedOf(66);

/** A sealed start address: the 11 characters of an address such as 203.0.113.7, sealed (41 bytes). */
const someStartAddress = (): Buffer => sealedOf(41);

/** The moves of section 3 of the issue that the table lets through, by the order's kind; every other move is refused. */
const MOVES: Readonly<Record<Kind, readonly (readonly [Status, Status])[]>> = {
  "other-device": [
    ["pending", "failed"],
    ["pending", "complete"],
    ["pending", "password-step"],
  ],
  "this-device": [
    ["pending", "signed"],
    ["pending", "failed"],
    ["signed", "complete"],
    ["signed", "password-step"],
    ["signed", "failed"],
  ],
};

/** The migration of part 2a, found by its name's end, so a new number for it changes nothing here. */
const KINDS_MIGRATION = "_bankid_kinds.sql";

/** The migration of part 3a, found the same way. */
const PACE_MIGRATION = "_bankid_pace.sql";

/** The migration of the takeover (issue #222), found the same way. */
const TAKEOVER_MIGRATION = "_bankid_takeover.sql";

/**
 * BankID's hint codes of a pending order, which no failed order keeps: those
 * of its Collect page (its API reference 6.0, read 2026-12-04) and of the
 * status table of issue #153's section 9.
 */
const PENDING_HINT_CODES = ["outstandingTransaction", "noClient", "started", "userSign", "processing", "userMrtd", "userFace", "userStepUp", "userCallConfirm"];

/** What a new order may name; each value left out takes a made-up one that fits its kind. */
interface NewOrder {
  readonly hash?: Buffer;
  readonly binding?: Buffer | null;
  readonly kind?: string;
  readonly nonce?: Buffer | null;
  readonly address?: Buffer | null;
  readonly operation?: string;
  readonly change?: Buffer;
  readonly at?: Date;
  readonly end?: Date;
}

/** An order as a test opened it: its id, its hash, its binding, its order reference and, for this device, its nonce's hash and its sealed address. */
interface Opened {
  readonly id: string;
  readonly hash: Buffer;
  readonly binding: Buffer;
  readonly ref: string;
  readonly nonce: Buffer | null;
  readonly address: Buffer | null;
}

/** The kind of a new order, and its nonce's hash and its sealed address: made up for this device, none for another. */
function kindOf(order: NewOrder): { kind: string; nonce: Buffer | null; address: Buffer | null } {
  const kind = order.kind ?? "other-device";
  const thisDevice = kind === "this-device";
  return {
    kind,
    nonce: order.nonce === undefined ? (thisDevice ? tokenHash() : null) : order.nonce,
    address: order.address === undefined ? (thisDevice ? someStartAddress() : null) : order.address,
  };
}

describe("the two kinds of BankID order", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let superuser: Client;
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
    superuser = await db.admin();
    for (let count = 0; count < 2; count += 1) {
      parallel.push(await db.connect("app"));
    }
  });

  afterAll(async () => {
    await expectNoSecretsAtRest(db);
    await db.close();
  });

  /**
   * A new identity with the personnummer `number`, and BankID on when
   * `bankid` is set. The owner first deletes the identity that holds the
   * number, if any, which frees it.
   */
  async function numbered(number: string, bankid = false): Promise<string> {
    await owner.query(DELETE_IDENTITY.replace("WHERE id = $1", "WHERE personal_identity_number = $1"), [number]);
    const person = await addIdentity(owner, { personalIdentityNumber: number });
    if (bankid) {
      await owner.query("UPDATE access.identities SET bankid_enabled_at = $2 WHERE id = $1", [person, T0]);
    }
    return person;
  }

  /** A personnummer of the list that no identity holds: the owner deletes the identity that holds it, if any. */
  async function unknownNumber(number: string): Promise<string> {
    await owner.query(DELETE_IDENTITY.replace("WHERE id = $1", "WHERE personal_identity_number = $1"), [number]);
    return number;
  }

  /** Opens a login order, as startBankIdLogin does once the provider has answered. */
  async function openLogin(order: NewOrder = {}, client = app): Promise<Opened> {
    const at = order.at ?? T0;
    const hash = order.hash ?? tokenHash();
    const binding = order.binding === undefined ? tokenHash() : order.binding;
    const { kind, nonce, address } = kindOf(order);
    const ref = randomUUID();
    const [row] = await anonymously<{ id: string }>(client, "SELECT access.open_bankid_login($1, $2, NULL, $3, $4, $5, $6, $7, $8, $9, $10) AS id", [
      hash,
      binding,
      kind,
      nonce,
      address,
      ref,
      randomUUID(),
      someQrSecret(),
      at,
      order.end ?? later(at, 10),
    ]);
    return { id: String(row?.id), hash, binding: binding ?? Buffer.alloc(0), ref, nonce, address };
  }

  /** Opens a verification order of `person`, bound to the session whose token's hash is the binding, as startBankIdVerification does. */
  async function openVerification(person: string, order: NewOrder = {}, client = app): Promise<Opened> {
    const at = order.at ?? T0;
    const hash = order.hash ?? tokenHash();
    const binding = order.binding === undefined ? tokenHash() : order.binding;
    const { kind, nonce, address } = kindOf(order);
    const ref = randomUUID();
    const [row] = await asPerson(client, person, async () =>
      (
        await client.query<{ id: string | null }>("SELECT access.open_bankid_verification($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) AS id", [
          hash,
          binding,
          kind,
          nonce,
          address,
          order.operation ?? "deleteMe",
          order.change ?? tokenHash(),
          ref,
          randomUUID(),
          someQrSecret(),
          at,
          order.end ?? later(at, 10),
        ])
      ).rows,
    );
    return { id: String(row?.id), hash, binding: binding ?? Buffer.alloc(0), ref, nonce, address };
  }

  interface Completed {
    readonly identity_id: string | null;
    readonly bankid_enabled: boolean;
    readonly status: string;
  }

  function completeLogin(order: string, number: string, at = later(T0, 1), client = app): Promise<Completed[]> {
    return anonymously<Completed>(client, "SELECT identity_id, bankid_enabled, status FROM access.complete_bankid_login($1, $2, $3)", [order, number, at]);
  }

  function useSignedLogin(order: Opened, nonce: Buffer | null = order.nonce, binding = order.binding, at = later(T0, 2), client = app): Promise<Completed[]> {
    return anonymously<Completed>(client, "SELECT identity_id, bankid_enabled, status FROM access.use_signed_bankid_login($1, $2, $3, $4)", [
      order.id,
      binding,
      nonce,
      at,
    ]);
  }

  async function completeVerification(person: string, order: string, number: string, at = later(T0, 1)): Promise<string | null | undefined> {
    const rows = await asPerson(app, person, async () =>
      (await app.query<{ status: string | null }>("SELECT access.complete_bankid_verification($1, $2, $3) AS status", [order, number, at])).rows,
    );
    return rows[0]?.status;
  }

  async function useSignedVerification(person: string, order: Opened, nonce = order.nonce, binding = order.binding, at = later(T0, 2), client = app): Promise<boolean | undefined> {
    const rows = await asPerson(client, person, async () =>
      (await client.query<{ used: boolean }>("SELECT access.use_signed_bankid_verification($1, $2, $3, $4) AS used", [order.id, binding, nonce, at])).rows,
    );
    return rows[0]?.used;
  }

  /** Fails an order as NortFox's own fail does, with no hint code; with `code`, as BankID's failed answer does; with `ownError`, on NortFox's own error. */
  async function failOrder(order: string, person: string | null = null, at = later(T0, 3), code: string | null = null, ownError = false): Promise<boolean | undefined> {
    const sql = "SELECT access.fail_bankid_order($1, $2, $3, $4) AS failed";
    const values = [order, code, ownError, at];
    const rows =
      person === null
        ? await anonymously<{ failed: boolean }>(app, sql, values)
        : await asPerson(app, person, async () => (await app.query<{ failed: boolean }>(sql, values)).rows);
    return rows[0]?.failed;
  }

  async function orderRow(id: string): Promise<Record<string, unknown> | undefined> {
    const found = await owner.query<Record<string, unknown>>(
      "SELECT status, kind, identity_id, personal_identity_number, unknown_person, used_at FROM access.bankid_orders WHERE id = $1",
      [id],
    );
    return found.rows[0];
  }

  /** Adds an order as the owner, with what a login or a verification of `kind` needs, and these values over it; gives its id. */
  async function insertOrder(values: Record<string, unknown>): Promise<string> {
    const purpose = values["purpose"] ?? "login";
    const thisDevice = values["kind"] === "this-device";
    const row: Record<string, unknown> = {
      token_hash: tokenHash(),
      purpose,
      binding_hash: tokenHash(),
      kind: "other-device",
      nonce_hash: thisDevice ? tokenHash() : null,
      start_address: thisDevice ? someStartAddress() : null,
      order_ref: randomUUID(),
      qr_start_token: randomUUID(),
      qr_start_secret: someQrSecret(),
      started_at: T0,
      collected_at: T0,
      expires_at: later(T0, 10),
      ...(purpose === "verification" ? { operation: "deleteMe", change_hash: tokenHash() } : {}),
      ...values,
    };
    const names = Object.keys(row);
    const found = await owner.query<{ id: string }>(
      `INSERT INTO access.bankid_orders (${names.join(", ")}) VALUES (${names.map((_, place) => `$${String(place + 1)}`).join(", ")}) RETURNING id`,
      Object.values(row),
    );
    return String(found.rows[0]?.id);
  }

  describe("an install made before the migration", () => {
    it("counts the rows of 0013 as orders for another device, and deletes every verification order, which had no session binding", async () => {
      const old = await emptyDatabase();
      try {
        const oldOwner = await old.connect("owner");
        const migrations = readMigrations();
        const place = migrations.findIndex((migration) => migration.name.endsWith(KINDS_MIGRATION));
        expect(place).toBeGreaterThan(0);
        await migrate(oldOwner, migrations.slice(0, place));
        const person = await addIdentity(oldOwner, { personalIdentityNumber: BANKID_NUMBERS[0] ?? "" });
        const before = async (purpose: Purpose, status: Status): Promise<string> => {
          const found = await oldOwner.query<{ id: string }>(
            `INSERT INTO access.bankid_orders (token_hash, purpose, identity_id, operation, change_hash, binding_hash, order_ref, qr_start_token, qr_start_secret, started_at, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
            [
              tokenHash(),
              purpose,
              purpose === "verification" ? person : null,
              purpose === "verification" ? "deleteMe" : null,
              purpose === "verification" ? tokenHash() : null,
              purpose === "login" ? tokenHash() : null,
              randomUUID(),
              randomUUID(),
              someQrSecret(),
              T0,
              later(T0, 10),
            ],
          );
          const id = String(found.rows[0]?.id);
          if (status !== "pending") {
            await oldOwner.query(
              `UPDATE access.bankid_orders SET status = $2,
                 identity_id = CASE WHEN $2 = 'failed' THEN identity_id ELSE $3::uuid END,
                 personal_identity_number = CASE WHEN $2 = 'failed' THEN NULL ELSE $4 END
               WHERE id = $1`,
              [id, status, person, BANKID_NUMBERS[0]],
            );
          }
          return id;
        };
        const logins = [await before("login", "pending"), await before("login", "failed"), await before("login", "complete"), await before("login", "password-step")];
        await before("verification", "pending");
        await before("verification", "complete");
        await before("verification", "failed");

        const applied = await migrate(oldOwner, migrations);
        expect(applied.some((name) => name.endsWith(KINDS_MIGRATION))).toBe(true);
        expect(await tableGuardProblems(oldOwner)).toEqual([]);
        const rows = await oldOwner.query<{ id: string; purpose: string; status: string; kind: string; nonce_hash: Buffer | null; start_address: Buffer | null; unknown_person: boolean }>(
          "SELECT id, purpose, status, kind, nonce_hash, start_address, unknown_person FROM access.bankid_orders ORDER BY id",
        );
        expect(rows.rows.map((row) => row.id).sort()).toEqual([...logins].sort());
        for (const row of rows.rows) {
          expect(row).toMatchObject({ purpose: "login", kind: "other-device", nonce_hash: null, start_address: null, unknown_person: false });
        }
        // The kind had a default only while the migration added it: a new row names its kind.
        await expectError(
          oldOwner.query(
            `INSERT INTO access.bankid_orders (token_hash, purpose, binding_hash, order_ref, qr_start_token, qr_start_secret, started_at, expires_at)
             VALUES ($1, 'login', $1, 'order-ref', 'qr-token', $2, $3, $4)`,
            [tokenHash(), someQrSecret(), T0, later(T0, 10)],
          ),
          NOT_NULL_VIOLATION,
          /kind/,
        );
      } finally {
        await old.close();
      }
    });

    it("gives the orders that were there their start's time as their last ask, and no hint code, no maintenance answer and no own-error mark", async () => {
      const old = await emptyDatabase();
      try {
        const oldOwner = await old.connect("owner");
        const migrations = readMigrations();
        const place = migrations.findIndex((migration) => migration.name.endsWith(PACE_MIGRATION));
        expect(place).toBeGreaterThan(migrations.findIndex((migration) => migration.name.endsWith(KINDS_MIGRATION)));
        await migrate(oldOwner, migrations.slice(0, place));
        const insert = (at: Date): Promise<unknown> =>
          oldOwner.query(
            `INSERT INTO access.bankid_orders (token_hash, purpose, binding_hash, kind, order_ref, qr_start_token, qr_start_secret, started_at, expires_at)
             VALUES ($1, 'login', $2, 'other-device', $3, $4, $5, $6, $7)`,
            [tokenHash(), tokenHash(), randomUUID(), randomUUID(), someQrSecret(), at, later(at, 10)],
          );
        await insert(T0);
        await insert(later(T0, 1));
        await oldOwner.query("UPDATE access.bankid_orders SET status = 'failed' WHERE started_at = $1", [later(T0, 1)]);
        const applied = await migrate(oldOwner, migrations);
        expect(applied.some((name) => name.endsWith(PACE_MIGRATION))).toBe(true);
        expect(await tableGuardProblems(oldOwner)).toEqual([]);
        const rows = await oldOwner.query(
          "SELECT status, started_at, collected_at, hint_code, maintenance_count, failed_on_own_error FROM access.bankid_orders ORDER BY started_at",
        );
        expect(rows.rows).toEqual([
          { status: "pending", started_at: T0, collected_at: T0, hint_code: null, maintenance_count: 0, failed_on_own_error: false },
          { status: "failed", started_at: later(T0, 1), collected_at: later(T0, 1), hint_code: null, maintenance_count: 0, failed_on_own_error: false },
        ]);
        // The last ask had a value only for the rows that were there: a new row names it.
        await expectError(insert(later(T0, 2)), NOT_NULL_VIOLATION, /collected_at/);
      } finally {
        await old.close();
      }
    });

    it("counts no open ask for an order that a collect claimed before the migration, and takes that ask's note after it", async () => {
      const old = await emptyDatabase();
      try {
        const oldOwner = await old.connect("owner");
        const oldApp = await old.connect("app");
        const migrations = readMigrations();
        const place = migrations.findIndex((migration) => migration.name.endsWith(TAKEOVER_MIGRATION));
        expect(place).toBeGreaterThan(migrations.findIndex((migration) => migration.name.endsWith(PACE_MIGRATION)));
        await migrate(oldOwner, migrations.slice(0, place));
        const made = await oldOwner.query<{ id: string }>(
          `INSERT INTO access.bankid_orders (token_hash, purpose, binding_hash, kind, order_ref, qr_start_token, qr_start_secret, started_at, collected_at, expires_at)
           VALUES ($1, 'login', $2, 'other-device', $3, $4, $5, $6, $6, $7) RETURNING id`,
          [tokenHash(), tokenHash(), randomUUID(), randomUUID(), someQrSecret(), T0, later(T0, 10)],
        );
        const id = made.rows[0]?.id;
        const at = (seconds: number): Date => new Date(T0.getTime() + seconds * 1000);
        await anonymously(oldApp, "SELECT access.claim_bankid_collect($1, $2, $3)", [id, at(2), at(23)]);
        const applied = await migrate(oldOwner, migrations);
        expect(applied.some((name) => name.endsWith(TAKEOVER_MIGRATION))).toBe(true);
        expect(await tableGuardProblems(oldOwner)).toEqual([]);
        const row = async (): Promise<unknown> => (await oldOwner.query("SELECT collected_at, maintenance_count, open_asks FROM access.bankid_orders WHERE id = $1", [id])).rows[0];
        expect(await row()).toEqual({ collected_at: at(23), maintenance_count: 0, open_asks: 0 });
        await anonymously(oldApp, "SELECT access.note_bankid_pending($1, NULL, true, $2, $3)", [id, at(23), at(3)]);
        expect(await row()).toEqual({ collected_at: at(3), maintenance_count: 1, open_asks: 0 });
      } finally {
        await old.close();
      }
    });
  });

  describe("the columns and the forms", () => {
    it("needs the nonce's hash and the sealed start address for an order for this device, and neither for one for another device", async () => {
      const person = await numbered(BANKID_NUMBERS[0] ?? "");
      for (const open of [(order: NewOrder) => openLogin(order), (order: NewOrder) => openVerification(person, order)]) {
        const nonce = tokenHash();
        const address = someStartAddress();
        const made = await open({ kind: "this-device", nonce, address });
        expect(await orderRow(made.id)).toMatchObject({ status: "pending", kind: "this-device" });
        const kept = await owner.query("SELECT nonce_hash, start_address FROM access.bankid_orders WHERE id = $1", [made.id]);
        expect(kept.rows).toEqual([{ nonce_hash: nonce, start_address: address }]);
        expect(await orderRow((await open({ kind: "other-device" })).id)).toMatchObject({ kind: "other-device" });
        for (const bad of [
          { kind: "this-device", nonce: null },
          { kind: "this-device", address: null },
          { kind: "other-device", nonce: tokenHash() },
          { kind: "other-device", address: someStartAddress() },
        ]) {
          await expectError(open(bad), CHECK_VIOLATION, /bankid_orders_this_device_form/);
        }
        await expectError(open({ kind: "a-third-way" }), CHECK_VIOLATION, /bankid_orders_kind_known/);
        await expectError(open({ kind: "this-device", nonce: randomBytes(31) }), CHECK_VIOLATION, /bankid_orders_nonce_hash_form/);
      }
      // The address in clear, and a sealed form of another version, of no key or of a wrong length, are refused.
      for (const bad of [
        Buffer.from("203.0.113.7", "utf8"),
        Buffer.from("2001:0db8:0000:0000:0000:0000:0000:0001", "utf8"),
        Buffer.concat([Buffer.from([2, 1]), randomBytes(39)]),
        Buffer.concat([Buffer.from([1, 0]), randomBytes(39)]),
        sealedOf(30),
        sealedOf(76),
      ]) {
        await expectError(openLogin({ kind: "this-device", address: bad }), CHECK_VIOLATION, /bankid_orders_start_address_sealed/);
      }
      expect(await orderRow((await openLogin({ kind: "this-device", address: sealedOf(31) })).id)).toMatchObject({ kind: "this-device" });
      expect(await orderRow((await openLogin({ kind: "this-device", address: sealedOf(75) })).id)).toMatchObject({ kind: "this-device" });
    });

    it("gives a live order's kind, nonce's hash and sealed start address, and a login's unknown mark, by its hash and its binding", async () => {
      const login = await openLogin({ kind: "this-device" });
      const found = await anonymously(app, "SELECT kind, nonce_hash, start_address, unknown_person, status FROM access.bankid_login_order($1, $2, $3)", [
        login.hash,
        login.binding,
        later(T0, 1),
      ]);
      expect(found).toEqual([{ kind: "this-device", nonce_hash: login.nonce, start_address: login.address, unknown_person: false, status: "pending" }]);
      const other = await openLogin();
      expect(await anonymously(app, "SELECT kind, nonce_hash, start_address FROM access.bankid_login_order($1, $2, $3)", [other.hash, other.binding, later(T0, 1)])).toEqual([
        { kind: "other-device", nonce_hash: null, start_address: null },
      ]);
      const person = await numbered(BANKID_NUMBERS[1] ?? "");
      const verification = await openVerification(person, { kind: "this-device" });
      const read = (binding: Buffer): Promise<Record<string, unknown>[]> =>
        asPerson(app, person, async () =>
          (
            await app.query<Record<string, unknown>>("SELECT kind, nonce_hash, start_address FROM access.bankid_verification_order($1, $2, $3)", [
              verification.hash,
              binding,
              later(T0, 1),
            ])
          ).rows,
        );
      expect(await read(verification.binding)).toEqual([{ kind: "this-device", nonce_hash: verification.nonce, start_address: verification.address }]);
    });

    it("needs a verification order's session binding, and gives and uses the order in that session alone", async () => {
      const number = BANKID_NUMBERS[2] ?? "";
      const person = await numbered(number);
      await expectError(openVerification(person, { binding: null }), CHECK_VIOLATION, /bankid_orders_verification_form/);
      const change = tokenHash();
      const order = await openVerification(person, { change });
      const kept = await owner.query("SELECT binding_hash FROM access.bankid_orders WHERE id = $1", [order.id]);
      expect(kept.rows).toEqual([{ binding_hash: order.binding }]);
      const found = (binding: Buffer): Promise<{ order_id: string }[]> =>
        asPerson(app, person, async () => (await app.query<{ order_id: string }>("SELECT order_id FROM access.bankid_verification_order($1, $2, $3)", [order.hash, binding, later(T0, 1)])).rows);
      expect(await found(order.binding)).toEqual([{ order_id: order.id }]);
      expect(await found(tokenHash())).toEqual([]);
      expect(await completeVerification(person, order.id, number)).toBe("complete");
      const use = (binding: Buffer) =>
        asPerson(app, person, async () =>
          (await app.query<{ used: boolean }>("SELECT access.use_bankid_verification($1, $2, 'deleteMe', $3, $4) AS used", [order.hash, binding, change, later(T0, 2)])).rows,
        );
      expect(await use(tokenHash())).toEqual([{ used: false }]);
      expect(await orderRow(order.id)).toMatchObject({ status: "complete", used_at: null });
      expect(await use(order.binding)).toEqual([{ used: true }]);
      expect(await orderRow(order.id)).toMatchObject({ status: "complete", used_at: later(T0, 2) });
    });

    // A later migration that restates bankid_orders_verification_form, as 2e's part 4a will, must keep this clause.
    it("refuses a verification row with no session binding, for every role", async () => {
      const person = await addIdentity(owner);
      for (const client of [owner, superuser]) {
        await expectError(
          (async () => {
            const names = ["token_hash", "purpose", "identity_id", "operation", "change_hash", "kind", "order_ref", "qr_start_token", "qr_start_secret", "started_at", "collected_at", "expires_at"];
            const values = [tokenHash(), "verification", person, "deleteMe", tokenHash(), "other-device", randomUUID(), randomUUID(), someQrSecret(), T0, T0, later(T0, 10)];
            await client.query(`INSERT INTO access.bankid_orders (${names.join(", ")}) VALUES (${names.map((_, place) => `$${String(place + 1)}`).join(", ")})`, values);
          })(),
          CHECK_VIOLATION,
          /bankid_orders_verification_form/,
        );
      }
      expect(await orderRow(await insertOrder({ purpose: "verification", identity_id: person }))).toMatchObject({ status: "pending" });
    });
  });

  describe("the status moves", () => {
    /** The identity and the number that an order of the moves names: the table checks the number's form, not whose it is. */
    let holder: string;
    const number = "19900101-2385";

    beforeAll(async () => {
      holder = await addIdentity(owner);
    });

    /** Moves an order to `status`, with the columns that status needs: a personnummer and, for a login, the identity; a failed order keeps neither but a verification's identity. */
    function move(id: string, status: Status, client: Client = owner): Promise<unknown> {
      return client.query(
        `UPDATE access.bankid_orders SET status = $2,
           identity_id = CASE WHEN $2 IN ('failed', 'pending') AND purpose = 'login' THEN NULL ELSE COALESCE(identity_id, $3::uuid) END,
           personal_identity_number = CASE WHEN $2 IN ('failed', 'pending') THEN NULL ELSE COALESCE(personal_identity_number, $4) END,
           unknown_person = false
         WHERE id = $1`,
        [id, status, holder, number],
      );
    }

    /** A new order of the purpose and the kind, moved to `status` by moves that the table lets through. */
    async function orderAt(purpose: Purpose, kind: Kind, status: Status): Promise<string> {
      const id = await insertOrder({ purpose, kind, ...(purpose === "verification" ? { identity_id: holder } : {}) });
      const path: Status[] = status === "pending" ? [] : kind === "this-device" && status !== "failed" && status !== "signed" ? ["signed", status] : [status];
      for (const step of path) {
        await move(id, step);
      }
      expect(await orderRow(id)).toMatchObject({ status });
      return id;
    }

    /** Whether an order of the purpose and the kind can have the status at all. */
    const reachable = (purpose: Purpose, kind: Kind, status: Status): boolean =>
      !(kind === "other-device" && status === "signed") && !(purpose === "verification" && status === "password-step");

    it.each([
      ["login", "other-device"],
      ["login", "this-device"],
      ["verification", "other-device"],
      ["verification", "this-device"],
    ] as const)("lets a %s order for %s make only the moves of section 3, for every role", async (purpose, kind) => {
      for (const from of STATUSES.filter((status) => reachable(purpose, kind, status))) {
        for (const to of STATUSES.filter((status) => status !== from)) {
          const allowed = MOVES[kind].some(([one, two]) => one === from && two === to);
          const id = await orderAt(purpose, kind, from);
          const name = `${purpose}, ${kind}: ${from} to ${to}`;
          if (allowed && purpose === "verification" && to === "password-step") {
            await expectError(move(id, to), CHECK_VIOLATION, /bankid_orders_verification_form/);
          } else if (allowed) {
            await move(id, to);
            expect(await orderRow(id), name).toMatchObject({ status: to });
          } else {
            for (const client of [owner, superuser]) {
              await expectRefusal(move(id, to, client), "immutable_field", { field: "status", operation: "update" });
            }
            expect(await orderRow(id), name).toMatchObject({ status: from });
          }
        }
      }
    });

    it("makes an order pending alone", async () => {
      for (const status of STATUSES.filter((one) => one !== "pending")) {
        await expectRefusal(insertOrder({ status, kind: "this-device" }), "immutable_field", { field: "status", operation: "create" });
      }
    });

    it("fails a signed order clearing its number, and a login order's identity, while a verification order keeps its identity", async () => {
      const login = await orderAt("login", "this-device", "signed");
      expect(await orderRow(login)).toMatchObject({ identity_id: holder, personal_identity_number: number });
      // The number and the identity go with the move: a failed order that keeps either is refused.
      await expectError(owner.query("UPDATE access.bankid_orders SET status = 'failed' WHERE id = $1", [login]), CHECK_VIOLATION, /bankid_orders_number_when_complete/);
      await expectError(
        owner.query("UPDATE access.bankid_orders SET status = 'failed', personal_identity_number = NULL WHERE id = $1", [login]),
        CHECK_VIOLATION,
        /bankid_orders_login_form/,
      );
      await owner.query("UPDATE access.bankid_orders SET status = 'failed', personal_identity_number = NULL, identity_id = NULL WHERE id = $1", [login]);
      expect(await orderRow(login)).toMatchObject({ status: "failed", identity_id: null, personal_identity_number: null });
      const verification = await orderAt("verification", "this-device", "signed");
      await expectRefusal(
        owner.query("UPDATE access.bankid_orders SET status = 'failed', personal_identity_number = NULL, identity_id = NULL WHERE id = $1", [verification]),
        "immutable_field",
        { field: "identity_id", operation: "update" },
      );
      await owner.query("UPDATE access.bankid_orders SET status = 'failed', personal_identity_number = NULL WHERE id = $1", [verification]);
      expect(await orderRow(verification)).toMatchObject({ status: "failed", identity_id: holder, personal_identity_number: null });
    });

    it("never changes or clears an order's identity and number once set, but for the move of a signed order to failed, for every role", async () => {
      for (const status of ["signed", "complete", "password-step"] as const) {
        const id = await orderAt("login", status === "complete" ? "other-device" : "this-device", status);
        for (const client of [owner, superuser]) {
          for (const [field, value] of [
            ["identity_id", "pg_catalog.gen_random_uuid()"],
            ["identity_id", "NULL"],
            ["personal_identity_number", "'20000101-2384'"],
            ["personal_identity_number", "NULL"],
          ] as const) {
            await expectRefusal(client.query(`UPDATE access.bankid_orders SET ${field} = ${value} WHERE id = $1`, [id]), "immutable_field", { field, operation: "update" });
          }
        }
        expect(await orderRow(id)).toMatchObject({ status, identity_id: holder, personal_identity_number: number });
      }
    });

    it("never changes an order's kind or its nonce's hash, and sets the unknown mark only on a login's move to signed, and clears it only on its move to failed", async () => {
      const id = await insertOrder({ kind: "this-device" });
      for (const client of [owner, superuser]) {
        await expectRefusal(client.query("UPDATE access.bankid_orders SET kind = 'other-device' WHERE id = $1", [id]), "immutable_field", {
          field: "kind",
          operation: "update",
        });
        await expectRefusal(client.query("UPDATE access.bankid_orders SET nonce_hash = $2 WHERE id = $1", [id, tokenHash()]), "immutable_field", {
          field: "nonce_hash",
          operation: "update",
        });
        await expectRefusal(client.query("UPDATE access.bankid_orders SET unknown_person = true WHERE id = $1", [id]), "immutable_field", {
          field: "unknown_person",
          operation: "update",
        });
      }
      await owner.query("UPDATE access.bankid_orders SET status = 'signed', unknown_person = true WHERE id = $1", [id]);
      expect(await orderRow(id)).toMatchObject({ status: "signed", unknown_person: true, identity_id: null, personal_identity_number: null });
      // A signed order with the mark names no one: no later move gives it an identity, a number, or the step.
      for (const status of ["complete", "password-step"]) {
        await expectRefusal(
          owner.query("UPDATE access.bankid_orders SET status = $2, unknown_person = false, identity_id = $3, personal_identity_number = $4 WHERE id = $1", [id, status, holder, number]),
          "immutable_field",
          { field: "unknown_person", operation: "update" },
        );
      }
      await expectRefusal(owner.query("UPDATE access.bankid_orders SET unknown_person = false WHERE id = $1", [id]), "immutable_field", { field: "unknown_person", operation: "update" });
      await expectError(owner.query("UPDATE access.bankid_orders SET status = 'failed' WHERE id = $1", [id]), CHECK_VIOLATION, /bankid_orders_unknown_person_form/);
      await owner.query("UPDATE access.bankid_orders SET status = 'failed', unknown_person = false WHERE id = $1", [id]);
      expect(await orderRow(id)).toMatchObject({ status: "failed", unknown_person: false });
    });

    it("holds the unknown mark only on a signed login order, which then holds no identity and no number", async () => {
      const signed = await insertOrder({ kind: "this-device" });
      await expectError(
        owner.query("UPDATE access.bankid_orders SET status = 'signed', unknown_person = true, identity_id = $2, personal_identity_number = $3 WHERE id = $1", [signed, holder, number]),
        CHECK_VIOLATION,
        /bankid_orders_number_when_complete/,
      );
      await expectError(
        owner.query("UPDATE access.bankid_orders SET status = 'signed', unknown_person = true, identity_id = $2 WHERE id = $1", [signed, holder]),
        CHECK_VIOLATION,
        /bankid_orders_login_form/,
      );
      await expectError(owner.query("UPDATE access.bankid_orders SET status = 'signed' WHERE id = $1", [signed]), CHECK_VIOLATION, /bankid_orders_number_when_complete/);
      const verification = await insertOrder({ purpose: "verification", kind: "this-device", identity_id: holder });
      await expectError(
        owner.query("UPDATE access.bankid_orders SET status = 'signed', unknown_person = true WHERE id = $1", [verification]),
        CHECK_VIOLATION,
        /bankid_orders_unknown_person_form/,
      );
      await expectError(insertOrder({ unknown_person: true }), CHECK_VIOLATION, /bankid_orders_unknown_person_form/);
    });
  });

  describe("completing an order", () => {
    it("moves a login order for this device to signed, with the identity and the number, or with the unknown mark and neither", async () => {
      const number = BANKID_NUMBERS[0] ?? "";
      const person = await numbered(number, true);
      const known = await openLogin({ kind: "this-device" });
      expect(await completeLogin(known.id, number)).toEqual([{ identity_id: person, bankid_enabled: true, status: "signed" }]);
      expect(await orderRow(known.id)).toEqual({
        status: "signed",
        kind: "this-device",
        identity_id: person,
        personal_identity_number: number,
        unknown_person: false,
        used_at: null,
      });
      const read = await anonymously(app, "SELECT status, identity_id, identity_status, personal_identity_number, unknown_person FROM access.bankid_login_order($1, $2, $3)", [
        known.hash,
        known.binding,
        later(T0, 2),
      ]);
      expect(read).toEqual([{ status: "signed", identity_id: person, identity_status: "active", personal_identity_number: number, unknown_person: false }]);
      const unknown = await openLogin({ kind: "this-device" });
      const free = await unknownNumber(BANKID_NUMBERS[3] ?? "");
      expect(await completeLogin(unknown.id, free)).toEqual([{ identity_id: null, bankid_enabled: false, status: "signed" }]);
      expect(await orderRow(unknown.id)).toMatchObject({ status: "signed", identity_id: null, personal_identity_number: null, unknown_person: true });
      // A signed order is completed no more.
      expect(await completeLogin(known.id, number)).toEqual([]);
    });

    it("fails a login order for another device whose personnummer no active identity holds, and keeps nothing; completes one whose number an identity holds as 0013 did", async () => {
      const free = await unknownNumber(BANKID_NUMBERS[3] ?? "");
      const order = await openLogin();
      expect(await completeLogin(order.id, free)).toEqual([{ identity_id: null, bankid_enabled: false, status: "failed" }]);
      expect(await orderRow(order.id)).toMatchObject({ status: "failed", identity_id: null, personal_identity_number: null, unknown_person: false });
      const on = BANKID_NUMBERS[1] ?? "";
      const off = BANKID_NUMBERS[2] ?? "";
      const [withBankId, withoutBankId] = [await numbered(on, true), await numbered(off)];
      const complete = await openLogin();
      expect(await completeLogin(complete.id, on)).toEqual([{ identity_id: withBankId, bankid_enabled: true, status: "complete" }]);
      expect(await orderRow(complete.id)).toMatchObject({ status: "complete", identity_id: withBankId, used_at: later(T0, 1) });
      const step = await openLogin();
      expect(await completeLogin(step.id, off)).toEqual([{ identity_id: withoutBankId, bankid_enabled: false, status: "password-step" }]);
      expect(await orderRow(step.id)).toMatchObject({ status: "password-step", identity_id: withoutBankId, used_at: null });
    });

    it("moves a verification order for this device to signed with the person's own number, and fails it with another, which it keeps nowhere", async () => {
      const own = BANKID_NUMBERS[0] ?? "";
      const person = await numbered(own);
      const right = await openVerification(person, { kind: "this-device" });
      expect(await completeVerification(person, right.id, own)).toBe("signed");
      expect(await orderRow(right.id)).toMatchObject({ status: "signed", identity_id: person, personal_identity_number: own });
      const wrong = await openVerification(person, { kind: "this-device" });
      expect(await completeVerification(person, wrong.id, BANKID_NUMBERS[1] ?? "")).toBe("failed");
      expect(await orderRow(wrong.id)).toMatchObject({ status: "failed", identity_id: person, personal_identity_number: null });
      const other = await openVerification(person);
      expect(await completeVerification(person, other.id, own)).toBe("complete");
    });

    it("fails a signed order of either purpose, clearing its number and a login's identity and mark, and leaves a failed one as it is", async () => {
      const number = BANKID_NUMBERS[2] ?? "";
      const person = await numbered(number);
      const login = await openLogin({ kind: "this-device" });
      await completeLogin(login.id, number);
      expect(await failOrder(login.id)).toBe(true);
      expect(await orderRow(login.id)).toMatchObject({ status: "failed", identity_id: null, personal_identity_number: null, unknown_person: false });
      expect(await failOrder(login.id)).toBe(false);
      const unknown = await openLogin({ kind: "this-device" });
      await completeLogin(unknown.id, await unknownNumber(BANKID_NUMBERS[3] ?? ""));
      expect(await failOrder(unknown.id)).toBe(true);
      expect(await orderRow(unknown.id)).toMatchObject({ status: "failed", unknown_person: false });
      const verification = await openVerification(person, { kind: "this-device" });
      expect(await completeVerification(person, verification.id, number)).toBe("signed");
      expect(await failOrder(verification.id, person)).toBe(true);
      expect(await orderRow(verification.id)).toMatchObject({ status: "failed", identity_id: person, personal_identity_number: null });
    });
  });

  describe("a signed order and its nonce", () => {
    it("uses a signed login order with its login cookie and its nonce's hash alone, once: the session at once when BankID is on, else the password step", async () => {
      const on = BANKID_NUMBERS[0] ?? "";
      const off = BANKID_NUMBERS[1] ?? "";
      const [withBankId, withoutBankId] = [await numbered(on, true), await numbered(off)];
      const order = await openLogin({ kind: "this-device" });
      await completeLogin(order.id, on);
      // No row for another nonce, another cookie, no nonce, or from the order's end on: the order stays signed.
      expect(await useSignedLogin(order, tokenHash())).toEqual([]);
      expect(await useSignedLogin(order, null)).toEqual([]);
      expect(await useSignedLogin(order, order.nonce, tokenHash())).toEqual([]);
      expect(await useSignedLogin(order, order.nonce, order.binding, later(T0, 10))).toEqual([]);
      expect(await orderRow(order.id)).toMatchObject({ status: "signed", used_at: null });
      expect(await useSignedLogin(order)).toEqual([{ identity_id: withBankId, bankid_enabled: true, status: "complete" }]);
      expect(await orderRow(order.id)).toMatchObject({ status: "complete", identity_id: withBankId, personal_identity_number: on, used_at: later(T0, 2) });
      expect(await useSignedLogin(order)).toEqual([]);
      const step = await openLogin({ kind: "this-device" });
      await completeLogin(step.id, off);
      expect(await useSignedLogin(step)).toEqual([{ identity_id: withoutBankId, bankid_enabled: false, status: "password-step" }]);
      expect(await orderRow(step.id)).toMatchObject({ status: "password-step", identity_id: withoutBankId, used_at: null });
      // A pending order, and one for another device, are no signed orders.
      const pending = await openLogin({ kind: "this-device" });
      expect(await useSignedLogin(pending)).toEqual([]);
      expect(await orderRow(pending.id)).toMatchObject({ status: "pending" });
    });

    it("fails a signed login order with the unknown mark at its nonce, keeping nothing", async () => {
      const order = await openLogin({ kind: "this-device" });
      await completeLogin(order.id, await unknownNumber(BANKID_NUMBERS[3] ?? ""));
      expect(await useSignedLogin(order)).toEqual([{ identity_id: null, bankid_enabled: false, status: "failed" }]);
      expect(await orderRow(order.id)).toMatchObject({ status: "failed", identity_id: null, personal_identity_number: null, unknown_person: false, used_at: null });
      expect(await useSignedLogin(order)).toEqual([]);
    });

    it("uses a signed login order once from two parallel calls", async () => {
      const number = BANKID_NUMBERS[2] ?? "";
      const person = await numbered(number, true);
      const order = await openLogin({ kind: "this-device" });
      await completeLogin(order.id, number);
      const done = await Promise.all(pair().map((client) => useSignedLogin(order, order.nonce, order.binding, later(T0, 2), client)));
      expect(done.flat()).toEqual([{ identity_id: person, bankid_enabled: true, status: "complete" }]);
    });

    it("uses no signed login order of an identity whose deletion it waited for", async () => {
      const number = BANKID_NUMBERS[0] ?? "";
      const person = await numbered(number, true);
      const order = await openLogin({ kind: "this-device" });
      await completeLogin(order.id, number);
      const [deleting, calling] = pair();
      const pid = await backendPid(calling);
      await begin(deleting, { actor: person, kind: "user", channel: "rest" });
      try {
        await deleting.query(DELETE_IDENTITY, [person]);
        const waited = useSignedLogin(order, order.nonce, order.binding, later(T0, 2), calling);
        await untilWaitingForLock(app, pid);
        await deleting.query("COMMIT");
        expect(await waited).toEqual([]);
      } catch (error) {
        await deleting.query("ROLLBACK");
        throw error;
      }
      // The deletion erased the person's orders, the signed one too.
      expect(await orderRow(order.id)).toBeUndefined();
    });

    it("fails a signed login order, and uses no signed verification order, of an identity deleted while another transaction held the orders", async () => {
      // The deletion skips an order whose row another transaction holds (erase_identity_rows, SKIP LOCKED),
      // such as the rekey command's move of a sealed value. So the order outlives its identity until the purge.
      const number = BANKID_NUMBERS[1] ?? "";
      const person = await numbered(number, true);
      const login = await openLogin({ kind: "this-device" });
      await completeLogin(login.id, number);
      const verification = await openVerification(person, { kind: "this-device" });
      expect(await completeVerification(person, verification.id, number)).toBe("signed");
      await superuser.query("BEGIN");
      try {
        await superuser.query("SELECT 1 FROM access.bankid_orders WHERE id = ANY ($1::uuid[]) FOR UPDATE", [[login.id, verification.id]]);
        await owner.query(DELETE_IDENTITY, [person]);
      } finally {
        await superuser.query("ROLLBACK");
      }
      for (const order of [login, verification]) {
        expect(await orderRow(order.id)).toMatchObject({ status: "signed", identity_id: person, personal_identity_number: number });
      }
      expect(await useSignedLogin(login)).toEqual([{ identity_id: null, bankid_enabled: false, status: "failed" }]);
      expect(await orderRow(login.id)).toMatchObject({ status: "failed", identity_id: null, personal_identity_number: null, used_at: null });
      expect(await useSignedVerification(person, verification)).toBe(false);
      expect(await orderRow(verification.id)).toMatchObject({ status: "signed", identity_id: person, personal_identity_number: number, used_at: null });
    });

    it("completes a signed verification order of the person with its session and its nonce's hash alone, once", async () => {
      const number = BANKID_NUMBERS[1] ?? "";
      const person = await numbered(number);
      const change = tokenHash();
      const order = await openVerification(person, { kind: "this-device", change });
      expect(await useSignedVerification(person, order)).toBe(false);
      expect(await completeVerification(person, order.id, number)).toBe("signed");
      expect(await useSignedVerification(person, order, tokenHash())).toBe(false);
      expect(await useSignedVerification(person, order, null)).toBe(false);
      expect(await useSignedVerification(person, order, order.nonce, tokenHash())).toBe(false);
      expect(await useSignedVerification(person, order, order.nonce, order.binding, later(T0, 10))).toBe(false);
      expect(await useSignedVerification(await addIdentity(owner), order)).toBe(false);
      expect(await orderRow(order.id)).toMatchObject({ status: "signed" });
      const both = await Promise.all(pair().map((client) => useSignedVerification(person, order, order.nonce, order.binding, later(T0, 2), client)));
      expect([...both].sort()).toEqual([false, true]);
      expect(await orderRow(order.id)).toMatchObject({ status: "complete", identity_id: person, personal_identity_number: number, used_at: null });
      // The complete order then works once for its change, in its session.
      const used = await asPerson(app, person, async () =>
        (await app.query<{ used: boolean }>("SELECT access.use_bankid_verification($1, $2, 'deleteMe', $3, $4) AS used", [order.hash, order.binding, change, later(T0, 3)])).rows,
      );
      expect(used).toEqual([{ used: true }]);
    });
  });

  describe("the sealed start address", () => {
    it("changes only when access.move_sealed_value moves it to another key, for every role", async () => {
      await owner.query("INSERT INTO access.install_keys (key_id, check_value) VALUES (9, $1) ON CONFLICT DO NOTHING", [randomBytes(32)]);
      const held = sealedOf(41, 3);
      const order = await openLogin({ kind: "this-device", address: held });
      const moved = sealedOf(41, 9);
      const stored = async (): Promise<Buffer | undefined> =>
        (await owner.query<{ address: Buffer }>("SELECT start_address AS address FROM access.bankid_orders WHERE id = $1", [order.id])).rows[0]?.address;
      for (const client of [owner, superuser]) {
        await expectRefusal(client.query("UPDATE access.bankid_orders SET start_address = $2 WHERE id = $1", [order.id, moved]), "immutable_field", {
          field: "start_address",
          operation: "update",
        });
      }
      const move = async (sealed: Buffer, to: Buffer): Promise<boolean | undefined> =>
        (await owner.query<{ moved: boolean }>("SELECT access.move_sealed_value('bankid-start-address', $1, $2, $3) AS moved", [order.id, sealed, to])).rows[0]?.moved;
      expect(await move(sealedOf(41, 3), moved)).toBe(false);
      expect(await stored()).toEqual(held);
      expect(await move(held, moved)).toBe(true);
      expect(await stored()).toEqual(moved);
      await expectRefusal(owner.query("UPDATE access.bankid_orders SET start_address = $2 WHERE id = $1", [order.id, held]), "immutable_field", {
        field: "start_address",
        operation: "update",
      });
    });
  });

  describe("the pace, the kept hint code and the cancels", () => {
    /** The time `count` seconds after T0. */
    const seconds = (count: number): Date => new Date(T0.getTime() + count * 1000);

    /** What a cancel gives: what the caller does next, and the order reference of a pending order, which BankID's cancel then takes. */
    interface Cancelled {
      readonly outcome: string;
      readonly order_ref: string | null;
    }

    /** The one answer of a cancel of an order that is unknown, used, past its end, or another browser's or session's. */
    const UNKNOWN: readonly Cancelled[] = [{ outcome: "unknown", order_ref: null }];

    /** The one answer of a cancel of an order that has failed, or of a verification that is complete. */
    const UNCHANGED: readonly Cancelled[] = [{ outcome: "unchanged", order_ref: null }];

    /** Runs `sql` with `values`, as the person, or anonymously with none, as `client`. */
    async function run<T extends object>(sql: string, values: readonly unknown[], person: string | null, client = app): Promise<T[]> {
      return person === null ? anonymously<T>(client, sql, values) : asPerson(client, person, async () => (await client.query<T>(sql, [...values])).rows);
    }

    /** What a claim at `at` gives, with a lease that ends at `leaseEnd`: claimed, taken-over, or null for no claim. */
    async function claimOf(order: string, at: Date, person: string | null = null, client = app, leaseEnd = at): Promise<string | null | undefined> {
      return (await run<{ claimed: string | null }>("SELECT access.claim_bankid_collect($1, $2, $3) AS claimed", [order, at, leaseEnd], person, client))[0]?.claimed;
    }

    /** Whether a claim at `at` gives the right to ask, with a lease that ends at `leaseEnd`: by default at `at`, so the claim holds the pace alone. */
    async function claim(order: string, at: Date, person: string | null = null, client = app, leaseEnd = at): Promise<boolean> {
      return typeof (await claimOf(order, at, person, client, leaseEnd)) === "string";
    }

    /**
     * Notes BankID's pending answer with `code`, or with maintenance its
     * answer that it is down: the count of maintenance answers in a row after,
     * or null. With the ask's lease and the answer's time, an order that still
     * holds that lease gets the answer's time as its last ask.
     */
    async function note(
      order: string,
      code: string | null,
      maintenance = false,
      person: string | null = null,
      lease: { readonly end: Date; readonly answered: Date } | null = null,
    ): Promise<number | null | undefined> {
      return (
        await run<{ count: number | null }>(
          "SELECT access.note_bankid_pending($1, $2, $3, $4, $5) AS count",
          [order, code, maintenance, lease?.end ?? null, lease?.answered ?? null],
          person,
        )
      )[0]?.count;
    }

    function cancelLogin(order: Opened, at = later(T0, 3), binding = order.binding, client = app): Promise<Cancelled[]> {
      return run<Cancelled>("SELECT outcome, order_ref FROM access.cancel_bankid_login($1, $2, $3)", [order.hash, binding, at], null, client);
    }

    function cancelVerification(person: string | null, order: Opened, at = later(T0, 3), binding = order.binding): Promise<Cancelled[]> {
      return run<Cancelled>("SELECT outcome, order_ref FROM access.cancel_bankid_verification($1, $2, $3)", [order.hash, binding, at], person);
    }

    /** The references that a new start's cancel of the browser's or the session's own orders gives, in order. */
    async function cancelOwn(purpose: Purpose, binding: Buffer, at = later(T0, 3), person: string | null = null): Promise<string[]> {
      const rows = await run<{ order_ref: string }>("SELECT order_ref FROM access.cancel_own_bankid_orders($1, $2, $3)", [purpose, binding, at], person);
      return rows.map((row) => row.order_ref).sort();
    }

    async function paceOf(id: string): Promise<Record<string, unknown> | undefined> {
      const found = await owner.query<Record<string, unknown>>(
        `SELECT status, collected_at, hint_code, maintenance_count, failed_on_own_error, identity_id, personal_identity_number, unknown_person
         FROM access.bankid_orders WHERE id = $1`,
        [id],
      );
      return found.rows[0];
    }

    /** Runs two calls at once, each in a connection of its own, which wait for the order's row until both wait; then lets them go. */
    async function atOnce<A, B>(order: string, first: (client: Client) => Promise<A>, second: (client: Client) => Promise<B>): Promise<[A, B]> {
      const [one, two] = pair();
      const pids = [await backendPid(one), await backendPid(two)];
      await superuser.query("BEGIN");
      await superuser.query("SELECT 1 FROM access.bankid_orders WHERE id = $1 FOR UPDATE", [order]);
      const both = Promise.all([first(one), second(two)]);
      try {
        for (const pid of pids) {
          await untilWaitingForLock(app, pid);
        }
      } catch (error) {
        await superuser.query("ROLLBACK");
        await both.catch(() => undefined);
        throw error;
      }
      await superuser.query("ROLLBACK");
      return both;
    }

    it("takes the start's answer as the order's last ask, and claims the right to ask two seconds after the last ask, by one conditional update", async () => {
      const order = await openLogin();
      expect(await paceOf(order.id)).toMatchObject({ status: "pending", collected_at: T0, hint_code: null, maintenance_count: 0, failed_on_own_error: false });
      for (const at of [T0, seconds(1), seconds(1.5), seconds(1.999)]) {
        expect(await claim(order.id, at), String(at)).toBe(false);
      }
      expect(await paceOf(order.id)).toMatchObject({ collected_at: T0 });
      expect(await claim(order.id, seconds(2))).toBe(true);
      expect(await paceOf(order.id)).toMatchObject({ status: "pending", collected_at: seconds(2) });
      expect(await claim(order.id, seconds(2))).toBe(false);
      expect(await claim(order.id, seconds(3.9))).toBe(false);
      expect(await claim(order.id, seconds(4))).toBe(true);
      // A verification order is claimed as its person alone.
      const person = await numbered(BANKID_NUMBERS[0] ?? "");
      const verification = await openVerification(person, { at: seconds(10) });
      expect(await paceOf(verification.id)).toMatchObject({ collected_at: seconds(10) });
      expect(await claim(verification.id, seconds(12))).toBe(false);
      expect(await claim(verification.id, seconds(12), await addIdentity(owner))).toBe(false);
      expect(await claim(verification.id, seconds(12), person)).toBe(true);
      expect(await paceOf(verification.id)).toMatchObject({ collected_at: seconds(12) });
    });

    it("claims no order that is held, failed, complete, at the password step, or past its end", async () => {
      const on = BANKID_NUMBERS[1] ?? "";
      const off = BANKID_NUMBERS[2] ?? "";
      await numbered(on, true);
      await numbered(off);
      const held = await openLogin({ kind: "this-device" });
      await completeLogin(held.id, on);
      const failed = await openLogin();
      await failOrder(failed.id);
      const complete = await openLogin();
      await completeLogin(complete.id, on);
      const step = await openLogin();
      await completeLogin(step.id, off);
      for (const order of [held, failed, complete, step]) {
        const before = await paceOf(order.id);
        expect(await claim(order.id, seconds(5))).toBe(false);
        expect(await paceOf(order.id)).toEqual(before);
      }
      const ending = await openLogin({ end: seconds(5) });
      expect(await claim(ending.id, seconds(5))).toBe(false);
      expect(await claim(ending.id, seconds(4.999))).toBe(true);
    });

    it("lets one of two claims at once claim", async () => {
      const order = await openLogin();
      const claims = await atOnce(
        order.id,
        (client) => claim(order.id, seconds(2), null, client),
        (client) => claim(order.id, seconds(2), null, client),
      );
      expect([...claims].sort()).toEqual([false, true]);
      expect(await paceOf(order.id)).toMatchObject({ collected_at: seconds(2) });
    });

    // The lease (0020): a claim holds the order for its whole ask, not for the pace alone.
    it("holds a claimed order until its lease ends, and the note of its own ask sets the last ask back to the answer's time", async () => {
      const order = await openLogin();
      // The claim at 2.0 holds the order for the provider's time-out, 10 seconds.
      expect(await claim(order.id, seconds(2), null, app, seconds(12))).toBe(true);
      expect(await paceOf(order.id)).toMatchObject({ collected_at: seconds(12) });
      for (const at of [seconds(4), seconds(5), seconds(9), seconds(13.999)]) {
        expect(await claim(order.id, at), String(at)).toBe(false);
      }
      // BankID answered the ask at 5.0: the last ask is the answer's time, and the pace runs from it.
      expect(await note(order.id, "userSign", false, null, { end: seconds(12), answered: seconds(5) })).toBe(0);
      expect(await paceOf(order.id)).toMatchObject({ collected_at: seconds(5), hint_code: "userSign" });
      expect(await claim(order.id, seconds(6.999))).toBe(false);
      expect(await claim(order.id, seconds(7), null, app, seconds(17))).toBe(true);
      // A maintenance answer of its own ask sets it back too.
      expect(await note(order.id, null, true, null, { end: seconds(17), answered: seconds(8) })).toBe(1);
      expect(await paceOf(order.id)).toMatchObject({ collected_at: seconds(8), hint_code: "userSign", maintenance_count: 1 });
    });

    it("ends a lease that no note follows, as after a crash before the note, at its end: a claim may come the pace's two seconds after it", async () => {
      const order = await openLogin();
      expect(await claim(order.id, seconds(2), null, app, seconds(12))).toBe(true);
      expect(await claim(order.id, seconds(12))).toBe(false);
      expect(await claim(order.id, seconds(13.999))).toBe(false);
      expect(await claim(order.id, seconds(14), null, app, seconds(24))).toBe(true);
      expect(await paceOf(order.id)).toMatchObject({ collected_at: seconds(24) });
    });

    it("keeps a later claim's lease when the note of an earlier ask comes after it, and claims nothing with a lease that ends before its claim", async () => {
      const order = await openLogin();
      expect(await claim(order.id, seconds(2), null, app, seconds(12))).toBe(true);
      expect(await claim(order.id, seconds(14), null, app, seconds(24))).toBe(true);
      // The first ask's answer is noted late: its code is BankID's, but the lease is no more its own.
      expect(await note(order.id, "userSign", false, null, { end: seconds(12), answered: seconds(11) })).toBe(0);
      expect(await paceOf(order.id)).toMatchObject({ collected_at: seconds(24), hint_code: "userSign" });
      expect(await claim(order.id, seconds(25.999))).toBe(false);
      const other = await openLogin();
      expect(await claim(other.id, seconds(2), null, app, seconds(1.999))).toBe(false);
      expect(await paceOf(other.id)).toMatchObject({ collected_at: T0 });
    });

    // The takeover (issue #222): the last ask's time alone does not say whether it is a lease's end or an answer's time, so the order counts its open asks.
    it.each(["login", "verification"] as const)("tells a claim that took over a lease that no note ended from one after a noted answer: a %s order", async (purpose) => {
      const person = purpose === "login" ? null : await numbered(BANKID_NUMBERS[0] ?? "");
      const order = person === null ? await openLogin() : await openVerification(person);
      const openAsks = async (): Promise<unknown> => (await owner.query<{ open_asks: number }>("SELECT open_asks FROM access.bankid_orders WHERE id = $1", [order.id])).rows[0]?.open_asks;
      const claimAt = (at: number): Promise<string | null | undefined> => claimOf(order.id, seconds(at), person, app, seconds(at + 10));
      /** The note at `answered` of the ask that was claimed at `claimed`. */
      const noteOf = (claimed: number, answered: number, maintenance = false): Promise<number | null | undefined> =>
        note(order.id, maintenance ? null : "userSign", maintenance, person, { end: seconds(claimed + 10), answered: seconds(answered) });
      expect(await openAsks()).toBe(0);
      // The start's answer is no ask that a note ends, and a claim that the pace refuses is no ask.
      expect(await claimAt(1)).toBeNull();
      expect(await openAsks()).toBe(0);
      expect(await claimAt(2)).toBe("claimed");
      expect(await claimAt(13)).toBeNull();
      expect(await openAsks()).toBe(1);
      await noteOf(2, 3);
      expect(await openAsks()).toBe(0);
      expect(await claimAt(5)).toBe("claimed");
      // The lease ends at 15 with no note: the claim at 17 took over, and so did the one that takes its own lease over.
      expect(await claimAt(17)).toBe("taken-over");
      expect(await claimAt(29)).toBe("taken-over");
      expect(await openAsks()).toBe(3);
      // A late note of an earlier ask leaves the later claim's ask open.
      await noteOf(17, 27);
      expect(await openAsks()).toBe(3);
      // BankID's maintenance answer ends its own ask alone, since it says nothing of the order: the earlier asks are open still.
      await noteOf(29, 30, true);
      expect(await openAsks()).toBe(2);
      expect(await claimAt(32)).toBe("taken-over");
      // BankID's pending answer shows that no earlier ask got the order's end.
      await noteOf(32, 33);
      expect(await openAsks()).toBe(0);
      expect(await claimAt(35)).toBe("claimed");
      // With no earlier ask open, a maintenance answer leaves none.
      await noteOf(35, 36, true);
      expect(await openAsks()).toBe(0);
      expect(await claimAt(38)).toBe("claimed");
    });

    it("counts no fewer than no open asks", async () => {
      await expectError(insertOrder({ open_asks: -1 }), CHECK_VIOLATION, /bankid_orders_open_asks_range/);
    });

    it("keeps BankID's last pending hint code, counts its maintenance answers in a row up to three, and notes nothing on an order that is not pending", async () => {
      const order = await openLogin();
      expect(await note(order.id, "outstandingTransaction")).toBe(0);
      expect(await paceOf(order.id)).toMatchObject({ hint_code: "outstandingTransaction", maintenance_count: 0 });
      expect(await note(order.id, null, true)).toBe(1);
      expect(await note(order.id, null, true)).toBe(2);
      // The code is kept while BankID is down.
      expect(await paceOf(order.id)).toMatchObject({ hint_code: "outstandingTransaction", maintenance_count: 2 });
      // A pending answer ends the run of maintenance answers.
      expect(await note(order.id, "userSign")).toBe(0);
      expect(await paceOf(order.id)).toMatchObject({ hint_code: "userSign", maintenance_count: 0 });
      for (const count of [1, 2, 3]) {
        expect(await note(order.id, null, true)).toBe(count);
      }
      await expectError(note(order.id, null, true), CHECK_VIOLATION, /bankid_orders_maintenance_count_range/);
      expect(await paceOf(order.id)).toMatchObject({ hint_code: "userSign", maintenance_count: 3 });
      // A pending answer with no hint code keeps none.
      expect(await note(order.id, null)).toBe(0);
      expect(await paceOf(order.id)).toMatchObject({ hint_code: null, maintenance_count: 0 });
      // A verification order is noted as its person alone.
      const person = await numbered(BANKID_NUMBERS[0] ?? "");
      const verification = await openVerification(person);
      expect(await note(verification.id, "userSign")).toBeNull();
      expect(await note(verification.id, "userSign", false, await addIdentity(owner))).toBeNull();
      expect(await note(verification.id, "userSign", false, person)).toBe(0);
      expect(await paceOf(verification.id)).toMatchObject({ hint_code: "userSign" });
      // An order that is not pending is noted no more.
      expect(await failOrder(order.id)).toBe(true);
      expect(await note(order.id, "userSign")).toBeNull();
      expect(await note(order.id, null, true)).toBeNull();
      expect(await paceOf(order.id)).toMatchObject({ status: "failed", hint_code: null, maintenance_count: 0 });
    });

    it("keeps a hint code only of letters, 1 to 64 of them", async () => {
      const order = await openLogin();
      for (const bad of ["", "user1Sign", "user-sign", "user sign", "a".repeat(65)]) {
        await expectError(note(order.id, bad), CHECK_VIOLATION, /bankid_orders_hint_code_form/);
        await expectError(failOrder(order.id, null, later(T0, 3), bad), CHECK_VIOLATION, /bankid_orders_hint_code_form/);
      }
      expect(await note(order.id, "a".repeat(64))).toBe(0);
      expect(await failOrder(order.id, null, later(T0, 3), "Z".repeat(64))).toBe(true);
      expect(await paceOf(order.id)).toMatchObject({ status: "failed", hint_code: "Z".repeat(64) });
    });

    it("keeps BankID's failed code on the failed order, one that BankID adds later too, and never one of BankID's pending codes", async () => {
      for (const code of ["userCancel", "expiredTransaction", "startFailed", "certificateErr", "aFailedCodeOfLater"]) {
        const order = await openLogin();
        await note(order.id, "userSign");
        expect(await failOrder(order.id, null, later(T0, 3), code)).toBe(true);
        expect(await paceOf(order.id)).toMatchObject({ status: "failed", hint_code: code, failed_on_own_error: false });
        // The failed order's code is kept for every later collect: it never changes, for every role.
        for (const client of [owner, superuser]) {
          for (const other of ["cancelled", null]) {
            await expectRefusal(client.query("UPDATE access.bankid_orders SET hint_code = $2 WHERE id = $1", [order.id, other]), "immutable_field", {
              field: "hint_code",
              operation: "update",
            });
          }
        }
      }
      // A held order is BankID's completed one: a fail of it keeps no code.
      const number = BANKID_NUMBERS[0] ?? "";
      await numbered(number);
      const held = await openLogin({ kind: "this-device" });
      await completeLogin(held.id, number);
      expect(await failOrder(held.id, null, later(T0, 3), "userCancel")).toBe(true);
      expect(await paceOf(held.id)).toMatchObject({ status: "failed", hint_code: null });
      for (const code of PENDING_HINT_CODES) {
        const order = await openLogin();
        await expectError(failOrder(order.id, null, later(T0, 3), code), CHECK_VIOLATION, /bankid_orders_failed_code/);
        expect(await paceOf(order.id), code).toMatchObject({ status: "pending", hint_code: null });
      }
      // The check holds without the trigger too, for every role.
      const order = await openLogin();
      await superuser.query("BEGIN");
      try {
        await superuser.query("SET LOCAL session_replication_role = replica");
        for (const code of PENDING_HINT_CODES) {
          await superuser.query("SAVEPOINT each");
          await expectError(superuser.query("UPDATE access.bankid_orders SET status = 'failed', hint_code = $2 WHERE id = $1", [order.id, code]), CHECK_VIOLATION, /bankid_orders_failed_code/);
          await superuser.query("ROLLBACK TO SAVEPOINT each");
        }
      } finally {
        await superuser.query("ROLLBACK");
      }
    });

    it("clears the kept hint code at every fail of NortFox's own, and at every move out of pending but BankID's failed answer", async () => {
      const known = BANKID_NUMBERS[0] ?? "";
      const person = await numbered(known);
      const free = await unknownNumber(BANKID_NUMBERS[3] ?? "");
      /** A pending order with a kept hint code, as a collect noted it. */
      const noted = async (order: Opened, as: string | null = null): Promise<Opened> => {
        expect(await note(order.id, "userSign", false, as)).toBe(0);
        return order;
      };
      const cases: readonly (readonly [string, () => Promise<string>])[] = [
        [
          "fail_bankid_order with no code: a wrong nonce, another device address, the third maintenance answer, a 502",
          async () => {
            const order = await noted(await openLogin());
            expect(await failOrder(order.id)).toBe(true);
            return order.id;
          },
        ],
        [
          "fail_bankid_order on NortFox's own error",
          async () => {
            const order = await noted(await openLogin());
            expect(await failOrder(order.id, null, later(T0, 3), null, true)).toBe(true);
            return order.id;
          },
        ],
        [
          "cancel_bankid_login",
          async () => {
            const order = await noted(await openLogin());
            expect(await cancelLogin(order)).toEqual([{ outcome: "cancel-at-bankid", order_ref: order.ref }]);
            return order.id;
          },
        ],
        [
          "cancel_bankid_verification",
          async () => {
            const order = await noted(await openVerification(person), person);
            expect(await cancelVerification(person, order)).toEqual([{ outcome: "cancel-at-bankid", order_ref: order.ref }]);
            return order.id;
          },
        ],
        [
          "cancel_own_bankid_orders, at a new start",
          async () => {
            const order = await noted(await openLogin());
            expect(await cancelOwn("login", order.binding)).toEqual([order.ref]);
            return order.id;
          },
        ],
        [
          "complete_bankid_login with a personnummer that no identity holds",
          async () => {
            const order = await noted(await openLogin());
            expect(await completeLogin(order.id, free)).toEqual([{ identity_id: null, bankid_enabled: false, status: "failed" }]);
            return order.id;
          },
        ],
        [
          "complete_bankid_verification with another personnummer",
          async () => {
            const order = await noted(await openVerification(person), person);
            expect(await completeVerification(person, order.id, free)).toBe("failed");
            return order.id;
          },
        ],
        [
          "use_signed_bankid_login of a held order with the unknown mark",
          async () => {
            const order = await noted(await openLogin({ kind: "this-device" }));
            expect(await completeLogin(order.id, free)).toEqual([{ identity_id: null, bankid_enabled: false, status: "signed" }]);
            expect(await useSignedLogin(order)).toEqual([{ identity_id: null, bankid_enabled: false, status: "failed" }]);
            return order.id;
          },
        ],
      ];
      for (const [name, fails] of cases) {
        expect(await paceOf(await fails()), name).toMatchObject({ status: "failed", hint_code: null });
      }
      // A move to signed, complete or the password step keeps no hint code either.
      const on = BANKID_NUMBERS[1] ?? "";
      const off = BANKID_NUMBERS[2] ?? "";
      await numbered(on, true);
      await numbered(off);
      for (const [kind, number, status] of [
        ["this-device", on, "signed"],
        ["other-device", on, "complete"],
        ["other-device", off, "password-step"],
      ] as const) {
        const order = await noted(await openLogin({ kind }));
        expect(await completeLogin(order.id, number)).toMatchObject([{ status }]);
        expect(await paceOf(order.id), status).toMatchObject({ status, hint_code: null });
      }
      const verification = await noted(await openVerification(person), person);
      expect(await completeVerification(person, verification.id, known)).toBe("complete");
      expect(await paceOf(verification.id)).toMatchObject({ status: "complete", hint_code: null });
      // The table holds a hint code only on a pending or a failed order, for every role.
      await superuser.query("BEGIN");
      try {
        await superuser.query("SET LOCAL session_replication_role = replica");
        await expectError(superuser.query("UPDATE access.bankid_orders SET hint_code = 'userSign' WHERE id = $1", [verification.id]), CHECK_VIOLATION, /bankid_orders_hint_code_when/);
      } finally {
        await superuser.query("ROLLBACK");
      }
    });

    it("marks an order that NortFox failed on its own error, with no hint code, only with its move to failed, and for good", async () => {
      const order = await openLogin();
      await note(order.id, "userSign");
      await expectError(failOrder(order.id, null, later(T0, 3), "userCancel", true), CHECK_VIOLATION, /bankid_orders_own_error_form/);
      expect(await failOrder(order.id, null, later(T0, 3), null, true)).toBe(true);
      expect(await paceOf(order.id)).toMatchObject({ status: "failed", hint_code: null, failed_on_own_error: true });
      const pending = await openLogin();
      for (const client of [owner, superuser]) {
        await expectRefusal(client.query("UPDATE access.bankid_orders SET failed_on_own_error = false WHERE id = $1", [order.id]), "immutable_field", {
          field: "failed_on_own_error",
          operation: "update",
        });
        await expectRefusal(client.query("UPDATE access.bankid_orders SET failed_on_own_error = true WHERE id = $1", [pending.id]), "immutable_field", {
          field: "failed_on_own_error",
          operation: "update",
        });
      }
      // A failed order of BankID's code is no order failed on NortFox's own error, and gets no mark later.
      const bankIds = await openLogin();
      await failOrder(bankIds.id, null, later(T0, 3), "userCancel");
      await expectRefusal(owner.query("UPDATE access.bankid_orders SET failed_on_own_error = true WHERE id = $1", [bankIds.id]), "immutable_field", {
        field: "failed_on_own_error",
        operation: "update",
      });
      // Only a failed order holds the mark, for every role.
      await superuser.query("BEGIN");
      try {
        await superuser.query("SET LOCAL session_replication_role = replica");
        await expectError(superuser.query("UPDATE access.bankid_orders SET failed_on_own_error = true WHERE id = $1", [pending.id]), CHECK_VIOLATION, /bankid_orders_own_error_when/);
      } finally {
        await superuser.query("ROLLBACK");
      }
    });

    it("gives a live order's kept hint code and its own-error mark, by its hash and its binding", async () => {
      const login = await openLogin();
      await note(login.id, "userSign");
      const readLogin = (order: Opened): Promise<Record<string, unknown>[]> =>
        anonymously(app, "SELECT status, hint_code, failed_on_own_error FROM access.bankid_login_order($1, $2, $3)", [order.hash, order.binding, later(T0, 4)]);
      expect(await readLogin(login)).toEqual([{ status: "pending", hint_code: "userSign", failed_on_own_error: false }]);
      await failOrder(login.id, null, later(T0, 3), "userCancel");
      expect(await readLogin(login)).toEqual([{ status: "failed", hint_code: "userCancel", failed_on_own_error: false }]);
      const ownError = await openLogin();
      await failOrder(ownError.id, null, later(T0, 3), null, true);
      expect(await readLogin(ownError)).toEqual([{ status: "failed", hint_code: null, failed_on_own_error: true }]);
      const person = await numbered(BANKID_NUMBERS[0] ?? "");
      const verification = await openVerification(person);
      await note(verification.id, "outstandingTransaction", false, person);
      const readVerification = async (): Promise<Record<string, unknown>[]> =>
        asPerson(app, person, async () =>
          (
            await app.query<Record<string, unknown>>("SELECT status, hint_code, failed_on_own_error FROM access.bankid_verification_order($1, $2, $3)", [
              verification.hash,
              verification.binding,
              later(T0, 4),
            ])
          ).rows,
        );
      expect(await readVerification()).toEqual([{ status: "pending", hint_code: "outstandingTransaction", failed_on_own_error: false }]);
      await failOrder(verification.id, person, later(T0, 3), null, true);
      expect(await readVerification()).toEqual([{ status: "failed", hint_code: null, failed_on_own_error: true }]);
    });

    it("moves an order at the password step to failed only by access.cancel_bankid_login, which clears its number and its identity", async () => {
      const number = BANKID_NUMBERS[1] ?? "";
      const person = await numbered(number);
      const order = await openLogin();
      expect(await completeLogin(order.id, number)).toEqual([{ identity_id: person, bankid_enabled: false, status: "password-step" }]);
      expect(await failOrder(order.id)).toBe(false);
      for (const client of [owner, superuser]) {
        await expectRefusal(
          client.query("UPDATE access.bankid_orders SET status = 'failed', identity_id = NULL, personal_identity_number = NULL WHERE id = $1", [order.id]),
          "immutable_field",
          { field: "status", operation: "update" },
        );
      }
      expect(await orderRow(order.id)).toMatchObject({ status: "password-step", identity_id: person, personal_identity_number: number });
      // Another browser's cookie, or the order's end: no order, and it stays at the step.
      expect(await cancelLogin(order, later(T0, 3), tokenHash())).toEqual(UNKNOWN);
      expect(await cancelLogin(order, later(T0, 10))).toEqual(UNKNOWN);
      expect(await orderRow(order.id)).toMatchObject({ status: "password-step" });
      expect(await cancelLogin(order)).toEqual([{ outcome: "failed-here", order_ref: null }]);
      expect(await orderRow(order.id)).toEqual({
        status: "failed",
        kind: "other-device",
        identity_id: null,
        personal_identity_number: null,
        unknown_person: false,
        used_at: null,
      });
      // The step then takes no password, and a cancel again changes nothing.
      const hash = await addPassword(owner, person);
      const confirmed = await asPerson(app, person, async () =>
        (await app.query<{ done: string }>("SELECT access.confirm_bankid_login($1, $2, $3, $4) AS done", [order.id, order.binding, hash, later(T0, 4)])).rows,
      );
      expect(confirmed).toEqual([{ done: "no-step" }]);
      expect(await cancelLogin(order)).toEqual(UNCHANGED);
    });

    it("cancels a login order of the browser: a pending one at NortFox and then at BankID, a held one at NortFox alone, and leaves a failed one as it is", async () => {
      const number = BANKID_NUMBERS[2] ?? "";
      const person = await numbered(number, true);
      const pending = await openLogin();
      await note(pending.id, "userSign");
      expect(await cancelLogin(pending)).toEqual([{ outcome: "cancel-at-bankid", order_ref: pending.ref }]);
      expect(await paceOf(pending.id)).toMatchObject({ status: "failed", hint_code: null, failed_on_own_error: false });
      expect(await cancelLogin(pending)).toEqual(UNCHANGED);
      const held = await openLogin({ kind: "this-device" });
      await completeLogin(held.id, number);
      expect(await cancelLogin(held)).toEqual([{ outcome: "failed-here", order_ref: null }]);
      expect(await orderRow(held.id)).toMatchObject({ status: "failed", identity_id: null, personal_identity_number: null, unknown_person: false });
      const unknown = await openLogin({ kind: "this-device" });
      await completeLogin(unknown.id, await unknownNumber(BANKID_NUMBERS[3] ?? ""));
      expect(await cancelLogin(unknown)).toEqual([{ outcome: "failed-here", order_ref: null }]);
      expect(await orderRow(unknown.id)).toMatchObject({ status: "failed", unknown_person: false });
      const failed = await openLogin();
      await failOrder(failed.id, null, later(T0, 3), "userCancel");
      expect(await cancelLogin(failed)).toEqual(UNCHANGED);
      expect(await paceOf(failed.id)).toMatchObject({ status: "failed", hint_code: "userCancel" });
      // A used order, another browser's cookie, another hash, the order's end, and a verification order: no order.
      const used = await openLogin();
      expect(await completeLogin(used.id, number)).toEqual([{ identity_id: person, bankid_enabled: true, status: "complete" }]);
      expect(await cancelLogin(used)).toEqual(UNKNOWN);
      const other = await openLogin();
      expect(await cancelLogin(other, later(T0, 3), tokenHash())).toEqual(UNKNOWN);
      expect(await cancelLogin({ ...other, hash: tokenHash() })).toEqual(UNKNOWN);
      expect(await cancelLogin(other, later(T0, 10))).toEqual(UNKNOWN);
      expect(await cancelLogin(await openVerification(person))).toEqual(UNKNOWN);
      expect(await orderRow(other.id)).toMatchObject({ status: "pending" });
      expect(await orderRow(used.id)).toMatchObject({ status: "complete", identity_id: person });
    });

    it("cancels a verification order of the person, in its session alone: a pending one at NortFox and then at BankID, a held one at NortFox alone, and leaves a failed or complete one as it is", async () => {
      const number = BANKID_NUMBERS[0] ?? "";
      const person = await numbered(number);
      const pending = await openVerification(person);
      await note(pending.id, "userSign", false, person);
      expect(await cancelVerification(person, pending)).toEqual([{ outcome: "cancel-at-bankid", order_ref: pending.ref }]);
      expect(await paceOf(pending.id)).toMatchObject({ status: "failed", hint_code: null, identity_id: person });
      expect(await cancelVerification(person, pending)).toEqual(UNCHANGED);
      const held = await openVerification(person, { kind: "this-device" });
      expect(await completeVerification(person, held.id, number)).toBe("signed");
      expect(await cancelVerification(person, held)).toEqual([{ outcome: "failed-here", order_ref: null }]);
      expect(await orderRow(held.id)).toMatchObject({ status: "failed", identity_id: person, personal_identity_number: null });
      const change = tokenHash();
      const complete = await openVerification(person, { change });
      expect(await completeVerification(person, complete.id, number)).toBe("complete");
      expect(await cancelVerification(person, complete)).toEqual(UNCHANGED);
      expect(await orderRow(complete.id)).toMatchObject({ status: "complete", personal_identity_number: number });
      // Another session, another person, no person, the order's end, a used order and a login order: no order.
      const other = await openVerification(person);
      expect(await cancelVerification(person, other, later(T0, 3), tokenHash())).toEqual(UNKNOWN);
      expect(await cancelVerification(await addIdentity(owner), other)).toEqual(UNKNOWN);
      expect(await cancelVerification(null, other)).toEqual(UNKNOWN);
      expect(await cancelVerification(person, other, later(T0, 10))).toEqual(UNKNOWN);
      expect(await cancelVerification(person, await openLogin())).toEqual(UNKNOWN);
      expect(await orderRow(other.id)).toMatchObject({ status: "pending" });
      const used = await asPerson(app, person, async () =>
        (await app.query<{ used: boolean }>("SELECT access.use_bankid_verification($1, $2, 'deleteMe', $3, $4) AS used", [complete.hash, complete.binding, change, later(T0, 2)])).rows,
      );
      expect(used).toEqual([{ used: true }]);
      expect(await cancelVerification(person, complete)).toEqual(UNKNOWN);
    });

    it("fails the browser's own pending and held login orders at a new start, gives the pending ones' references, and leaves every other order as it is", async () => {
      const on = BANKID_NUMBERS[1] ?? "";
      const off = BANKID_NUMBERS[2] ?? "";
      const person = await numbered(on, true);
      await numbered(off);
      const browser = tokenHash();
      const first = await openLogin({ binding: browser });
      await note(first.id, "userSign");
      const second = await openLogin({ binding: browser, kind: "this-device" });
      const held = await openLogin({ binding: browser, kind: "this-device" });
      await completeLogin(held.id, on);
      const step = await openLogin({ binding: browser });
      await completeLogin(step.id, off);
      const failed = await openLogin({ binding: browser });
      await failOrder(failed.id, null, later(T0, 3), "userCancel");
      const ended = await openLogin({ binding: browser, end: later(T0, 2) });
      const another = await openLogin();
      const verification = await openVerification(person, { binding: browser });
      expect(await cancelOwn("login", browser)).toEqual([first.ref, second.ref].sort());
      expect(await paceOf(first.id)).toMatchObject({ status: "failed", hint_code: null });
      expect(await orderRow(second.id)).toMatchObject({ status: "failed" });
      expect(await orderRow(held.id)).toMatchObject({ status: "failed", identity_id: null, personal_identity_number: null });
      expect(await orderRow(step.id)).toMatchObject({ status: "password-step" });
      expect(await paceOf(failed.id)).toMatchObject({ status: "failed", hint_code: "userCancel" });
      for (const order of [ended, another, verification]) {
        expect(await orderRow(order.id)).toMatchObject({ status: "pending" });
      }
      expect(await cancelOwn("login", browser)).toEqual([]);
    });

    it("fails the session's own pending and held verification orders at a new start, as its person alone, and leaves every other order as it is", async () => {
      const number = BANKID_NUMBERS[0] ?? "";
      const person = await numbered(number);
      const session = tokenHash();
      const pending = await openVerification(person, { binding: session });
      const held = await openVerification(person, { binding: session, kind: "this-device" });
      expect(await completeVerification(person, held.id, number)).toBe("signed");
      const complete = await openVerification(person, { binding: session });
      expect(await completeVerification(person, complete.id, number)).toBe("complete");
      const another = await openVerification(person);
      const login = await openLogin({ binding: session });
      expect(await cancelOwn("verification", session, later(T0, 3), await addIdentity(owner))).toEqual([]);
      expect(await cancelOwn("verification", session)).toEqual([]);
      expect(await orderRow(pending.id)).toMatchObject({ status: "pending" });
      expect(await cancelOwn("verification", session, later(T0, 3), person)).toEqual([pending.ref]);
      expect(await orderRow(pending.id)).toMatchObject({ status: "failed", identity_id: person });
      expect(await orderRow(held.id)).toMatchObject({ status: "failed", identity_id: person, personal_identity_number: null });
      expect(await orderRow(complete.id)).toMatchObject({ status: "complete" });
      for (const order of [another, login]) {
        expect(await orderRow(order.id)).toMatchObject({ status: "pending" });
      }
    });

    it("lets one of a cancel and a complete at once move a login order: it is failed or complete after, never both", async () => {
      const number = BANKID_NUMBERS[2] ?? "";
      const person = await numbered(number, true);
      const order = await openLogin();
      const [completed, cancelled] = await atOnce(
        order.id,
        (client) => completeLogin(order.id, number, later(T0, 1), client),
        (client) => cancelLogin(order, later(T0, 1), order.binding, client),
      );
      const row = await orderRow(order.id);
      if (row?.["status"] === "complete") {
        expect(completed).toEqual([{ identity_id: person, bankid_enabled: true, status: "complete" }]);
        expect(cancelled).toEqual(UNKNOWN);
      } else {
        expect(row).toMatchObject({ status: "failed", identity_id: null, personal_identity_number: null });
        expect(completed).toEqual([]);
        expect(cancelled).toEqual([{ outcome: "cancel-at-bankid", order_ref: order.ref }]);
      }
    });
  });

  describe("the functions", () => {
    // Each function whose arguments or columns changed was dropped by its old signature and made again:
    // CREATE OR REPLACE with another argument list makes a second function, and the old one's grant keeps it callable.
    it("has each BankID function once, by its signature, and lets the app call each but the trigger's", async () => {
      const found = await owner.query<{ signature: string; app: boolean }>(
        `SELECT p.oid::pg_catalog.regprocedure::text AS signature, pg_catalog.has_function_privilege('nortfox_app', p.oid, 'EXECUTE') AS app
         FROM pg_catalog.pg_proc AS p JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
         WHERE n.nspname = 'access' AND p.proname ~ 'bankid'
         ORDER BY 1`,
      );
      const TIME = "timestamp with time zone";
      expect(found.rows).toEqual([
        { signature: `access.bankid_login_order(bytea,bytea,${TIME})`, app: true },
        { signature: "access.bankid_orders_rules()", app: false },
        { signature: `access.bankid_verification_order(bytea,bytea,${TIME})`, app: true },
        { signature: `access.cancel_bankid_login(bytea,bytea,${TIME})`, app: true },
        { signature: `access.cancel_bankid_verification(bytea,bytea,${TIME})`, app: true },
        { signature: `access.cancel_own_bankid_orders(text,bytea,${TIME})`, app: true },
        { signature: `access.claim_bankid_collect(uuid,${TIME},${TIME})`, app: true },
        { signature: `access.complete_bankid_login(uuid,text,${TIME})`, app: true },
        { signature: `access.complete_bankid_verification(uuid,text,${TIME})`, app: true },
        { signature: `access.confirm_bankid_login(uuid,bytea,text,${TIME})`, app: true },
        { signature: `access.fail_bankid_order(uuid,text,boolean,${TIME})`, app: true },
        { signature: `access.note_bankid_pending(uuid,text,boolean,${TIME},${TIME})`, app: true },
        { signature: `access.open_bankid_login(bytea,bytea,uuid,text,bytea,bytea,text,text,bytea,${TIME},${TIME},uuid)`, app: true },
        { signature: `access.open_bankid_verification(bytea,bytea,text,bytea,bytea,text,bytea,text,text,bytea,${TIME},${TIME})`, app: true },
        { signature: `access.use_bankid_verification(bytea,bytea,text,bytea,${TIME})`, app: true },
        { signature: `access.use_signed_bankid_login(uuid,bytea,bytea,${TIME})`, app: true },
        { signature: `access.use_signed_bankid_verification(uuid,bytea,bytea,${TIME})`, app: true },
      ]);
    });

    // db/README.md's table of the lookup functions writes each as `access.name(arguments)`, by short names of its arguments.
    it("is in db/README.md's table of the lookup functions, each that the app may call, with as many arguments as it takes", async () => {
      const found = await owner.query<{ name: string; args: number }>(
        `SELECT p.proname AS name, p.pronargs AS args
         FROM pg_catalog.pg_proc AS p JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
         WHERE n.nspname = 'access' AND p.proname ~ 'bankid' AND pg_catalog.has_function_privilege('nortfox_app', p.oid, 'EXECUTE')
         ORDER BY 1`,
      );
      const readme = readFileSync(new URL("../../../../../db/README.md", import.meta.url), "utf8").split(/\r?\n/);
      const listed = new Map<string, number>();
      for (const row of readme.filter((line) => line.startsWith("| `access."))) {
        for (const [, name = "", args = ""] of (row.split("|")[1] ?? "").matchAll(/`access\.([a-z_]+)\(([^)]*)\)`/g)) {
          listed.set(name, args.trim() === "" ? 0 : args.split(",").length);
        }
      }
      expect(found.rows.length).toBeGreaterThan(0);
      expect(found.rows.map(({ name }) => [name, listed.get(name)])).toEqual(found.rows.map(({ name, args }) => [name, args]));
    });
  });
});
