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
// an order for another device and keeps nothing (the server still rolls
// that back until part 2b). The start address changes only when the rekey
// command moves it. The people, the numbers and the sealed values are made up.

import { randomBytes, randomUUID } from "node:crypto";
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
import { DELETE_IDENTITY, addIdentity, anonymously, asPerson, later, tokenHash } from "../../../test/identities.ts";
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

/** An order as a test opened it: its id, its hash, its binding and, for this device, its nonce's hash. */
interface Opened {
  readonly id: string;
  readonly hash: Buffer;
  readonly binding: Buffer;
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
    const [row] = await anonymously<{ id: string }>(client, "SELECT access.open_bankid_login($1, $2, NULL, $3, $4, $5, $6, $7, $8, $9, $10) AS id", [
      hash,
      binding,
      kind,
      nonce,
      address,
      randomUUID(),
      randomUUID(),
      someQrSecret(),
      at,
      order.end ?? later(at, 10),
    ]);
    return { id: String(row?.id), hash, binding: binding ?? Buffer.alloc(0), nonce, address };
  }

  /** Opens a verification order of `person`, bound to the session whose token's hash is the binding, as startBankIdVerification does. */
  async function openVerification(person: string, order: NewOrder = {}, client = app): Promise<Opened> {
    const at = order.at ?? T0;
    const hash = order.hash ?? tokenHash();
    const binding = order.binding === undefined ? tokenHash() : order.binding;
    const { kind, nonce, address } = kindOf(order);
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
          randomUUID(),
          randomUUID(),
          someQrSecret(),
          at,
          order.end ?? later(at, 10),
        ])
      ).rows,
    );
    return { id: String(row?.id), hash, binding: binding ?? Buffer.alloc(0), nonce, address };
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

  async function failOrder(order: string, person: string | null = null, at = later(T0, 3)): Promise<boolean | undefined> {
    const sql = "SELECT access.fail_bankid_order($1, $2) AS failed";
    const rows =
      person === null
        ? await anonymously<{ failed: boolean }>(app, sql, [order, at])
        : await asPerson(app, person, async () => (await app.query<{ failed: boolean }>(sql, [order, at])).rows);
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
            const names = ["token_hash", "purpose", "identity_id", "operation", "change_hash", "kind", "order_ref", "qr_start_token", "qr_start_secret", "started_at", "expires_at"];
            const values = [tokenHash(), "verification", person, "deleteMe", tokenHash(), "other-device", randomUUID(), randomUUID(), someQrSecret(), T0, later(T0, 10)];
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
        { signature: `access.complete_bankid_login(uuid,text,${TIME})`, app: true },
        { signature: `access.complete_bankid_verification(uuid,text,${TIME})`, app: true },
        { signature: `access.confirm_bankid_login(uuid,bytea,text,${TIME})`, app: true },
        { signature: `access.fail_bankid_order(uuid,${TIME})`, app: true },
        { signature: `access.open_bankid_login(bytea,bytea,uuid,text,bytea,bytea,text,text,bytea,${TIME},${TIME})`, app: true },
        { signature: `access.open_bankid_verification(bytea,bytea,text,bytea,bytea,text,bytea,text,text,bytea,${TIME},${TIME})`, app: true },
        { signature: `access.use_bankid_verification(bytea,bytea,text,bytea,${TIME})`, app: true },
        { signature: `access.use_signed_bankid_login(uuid,bytea,bytea,${TIME})`, app: true },
        { signature: `access.use_signed_bankid_verification(uuid,bytea,bytea,${TIME})`, app: true },
      ]);
    });
  });
});
