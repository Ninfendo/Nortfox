// SPDX-License-Identifier: AGPL-3.0-only

// The install secret (deploy/README.md): a key id from 1 to 255 and at least
// 32 random bytes, which the operator keeps in a file and backs up apart
// from the database. The server needs it to start (config.ts).
//
// - HKDF-SHA256 derives one key of 32 bytes for each use, with the use's name
//   as its info and no salt, so no two uses share a key. Three uses seal a
//   value that the server reads again (secret-box.ts): a TOTP secret, a
//   provider's secret, and the key check value. Four make an HMAC: an e-mail
//   code, a recovery code, the form of an identifier, which every sign-in and
//   recovery counts under, and a request's fingerprint. A sealed value keeps
//   the key id in its header, a recovery code's and an e-mail code's HMAC
//   keep it in their row, and an identifier's HMAC keeps it in its subject
//   (hmac:<key id>:...). A request's fingerprint keeps none: it is 64
//   hexadecimal digits, which the idempotency key tables check. So after a
//   change of install key, a retry of an older write no longer matches its
//   stored request, and is refused as another request instead of getting
//   the stored answer again.
// - The key never shows itself: the secret and the derived keys live in
//   private fields, and inspecting the key, writing it as JSON or as text
//   gives only its key id, and the old keys' ids.
// - A change of install secret. The new secret has a key id of its own, and
//   the server starts with it and the old keys' files
//   (NORTFOX_OLD_SECRET_KEY_FILES). The install secret carries each old key
//   by its key id (keyOf): a sealed value opens with the key of the key id in
//   its header, and a recovery code's or an e-mail code's HMAC is taken under
//   the key of its row's key id. Every new value is sealed, and every new
//   HMAC taken, under the current key. The rekey command (rekey.ts) then
//   moves every sealed value to the current key, and retires an old key id
//   once no row needs it.
// - The key check value. The first start of an install stores, in
//   access.install_keys, the key id and a fixed text sealed under the key.
//   Each later start opens the check value of each key id it gives a key
//   for, and refuses to start when one does not open, or when the install
//   has the check value of a key id that the start gives no key for and that
//   the rekey command has not retired. So a key made again by mistake, with
//   the same key id or another, fails loudly, before it writes anything that
//   the old key cannot read. A start with a new key id stores its check value
//   once every old key opens its own, in the same transaction, so a wrong old
//   key file stores nothing. A retired key id never comes back as the
//   install secret.

import { createHmac, hkdfSync } from "node:crypto";
import { inspect } from "node:util";
import { commit, type Database } from "../db/database.ts";
import { open, seal } from "./secret-box.ts";

/** The uses whose keys seal a value that the server reads again. */
export const SEAL_PURPOSES = ["totp-secret v1", "provider-secret v1", "key-check v1"] as const;

/** The uses whose keys make an HMAC. */
export const MAC_PURPOSES = ["email-code v1", "recovery-code v1", "identifier v1", "idempotency-fingerprint v1"] as const;

export type SealPurpose = (typeof SEAL_PURPOSES)[number];
export type MacPurpose = (typeof MAC_PURPOSES)[number];
export type KeyPurpose = SealPurpose | MacPurpose;

/** The fewest secret bytes an install secret has. */
export const INSTALL_SECRET_MIN_BYTES = 32;

/** The highest key id: the sealed form keeps it in one byte, and 0 is never one. */
export const KEY_ID_MAX = 255;

/** The length of each derived key: AES-256 and HMAC-SHA256 both take 32 bytes. */
const DERIVED_KEY_BYTES = 32;

/** The install secret, as the keys it derives, with the old keys it carries after a change of install secret. */
export class InstallKey {
  readonly keyId: number;
  readonly #keys: Readonly<Record<KeyPurpose, Buffer>>;
  readonly #old: ReadonlyMap<number, InstallKey>;

  constructor(keyId: number, secret: Uint8Array, oldKeys: readonly InstallKey[] = []) {
    if (!Number.isInteger(keyId) || keyId < 1 || keyId > KEY_ID_MAX) {
      throw new Error(`The install secret's key id must be a whole number from 1 to ${String(KEY_ID_MAX)}.`);
    }
    if (secret.length < INSTALL_SECRET_MIN_BYTES) {
      throw new Error(`The install secret must be at least ${String(INSTALL_SECRET_MIN_BYTES)} bytes.`);
    }
    const old = new Map<number, InstallKey>();
    for (const key of oldKeys) {
      if (key.keyId === keyId) {
        throw new Error(`An old key has key id ${String(keyId)}, the install secret's own. An old key has a key id of its own.`);
      }
      if (old.has(key.keyId)) {
        throw new Error(`Two old keys have key id ${String(key.keyId)}. Each old key has a key id of its own.`);
      }
      if (key.oldKeyIds.length > 0) {
        throw new Error(`The old key of key id ${String(key.keyId)} carries old keys of its own. Give every old key to the install secret itself.`);
      }
      old.set(key.keyId, key);
    }
    this.keyId = keyId;
    // Every purpose gets its key here.
    this.#keys = Object.fromEntries(
      [...SEAL_PURPOSES, ...MAC_PURPOSES].map((purpose) => [purpose, Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), purpose, DERIVED_KEY_BYTES))]),
    ) as Record<KeyPurpose, Buffer>;
    this.#old = old;
  }

  /** The ids of the old keys it carries, in order: none but after a change of install secret. */
  get oldKeyIds(): readonly number[] {
    return [...this.#old.keys()].sort((a, b) => a - b);
  }

  /** The key of `keyId`: this one, or an old key it carries; undefined for any other key id. */
  keyOf(keyId: number): InstallKey | undefined {
    return keyId === this.keyId ? this : this.#old.get(keyId);
  }

  /** A copy of the key of `purpose`. */
  key(purpose: KeyPurpose): Buffer {
    return Buffer.from(this.#keys[purpose]);
  }

  /** The HMAC-SHA256 of `data` under the key of `purpose`, as 64 lower-case hexadecimal digits. */
  mac(purpose: MacPurpose, data: string | Uint8Array): string {
    return createHmac("sha256", this.#keys[purpose]).update(data).digest("hex");
  }

  toJSON(): { readonly keyId: number } {
    return { keyId: this.keyId };
  }

  toString(): string {
    return `InstallKey ${String(this.keyId)}`;
  }

  [inspect.custom](): string {
    const old = this.oldKeyIds;
    return old.length === 0 ? `InstallKey { keyId: ${String(this.keyId)} }` : `InstallKey { keyId: ${String(this.keyId)}, oldKeyIds: [ ${old.join(", ")} ] }`;
  }
}

/** The fixed text that the key check value seals. */
const CHECK_TEXT = Buffer.from("The install key of this NortFox install.", "utf8");

/** The key check value of `key`: the fixed text, sealed under its key-check key, bound to its key id. */
export function checkValue(key: InstallKey): Buffer {
  return seal(key, "key-check v1", CHECK_TEXT, [String(key.keyId)]);
}

/** Whether `value` is a key check value that `key` made. */
export function opensCheckValue(key: InstallKey, value: Uint8Array): boolean {
  return open(key, "key-check v1", value, [String(key.keyId)])?.equals(CHECK_TEXT) === true;
}

/** A stored check value, as access.install_key gives it. */
interface StoredCheckValue {
  readonly kept_key_id: number;
  readonly kept: Buffer;
  readonly retired: boolean;
}

/** Why a start with `key` may not go on, with the check values the install has; undefined when it may. */
function keyCheckProblem(key: InstallKey, stored: readonly StoredCheckValue[]): string | undefined {
  const current = stored.find((row) => row.kept_key_id === key.keyId);
  if (current?.retired === true) {
    return `The install secret has key id ${String(key.keyId)}, whose check value the rekey command retired: the install no longer uses that key. Start the server with the install's current key.`;
  }
  const missing = stored.filter((row) => !row.retired && key.keyOf(row.kept_key_id) === undefined).map((row) => row.kept_key_id);
  if (missing.length > 0) {
    const [ids, values] = missing.length === 1 ? ["key id", "check value"] : ["key ids", "check values"];
    return (
      `The install secret has key id ${String(key.keyId)}, and no key is given for ${ids} ${missing.join(", ")}, whose ${values} this install stored. ` +
      "Give the key of every key id that this install stored, as the install secret or in NORTFOX_OLD_SECRET_KEY_FILES, from your backup."
    );
  }
  const unknown = key.oldKeyIds.find((keyId) => !stored.some((row) => row.kept_key_id === keyId));
  if (unknown !== undefined) {
    return (
      `An old key file has key id ${String(unknown)}, and this install stored no check value for key id ${String(unknown)}: the install never used that key. ` +
      "Take its file out of NORTFOX_OLD_SECRET_KEY_FILES."
    );
  }
  // Every stored key id that is not retired has its key now, and the current key id has its check value: the one just stored at the least.
  for (const row of stored) {
    const given = key.keyOf(row.kept_key_id);
    if (given !== undefined && !opensCheckValue(given, row.kept)) {
      const id = String(row.kept_key_id);
      return given === key
        ? `The install secret does not open the check value that this install stored for key id ${id}. It is not the key that the install used under that key id. Start the server with that key, from your backup of it.`
        : `The old key file of key id ${id} does not open the check value that this install stored for key id ${id}. It is not the key that the install used under that key id. Give that key's file, from your backup of it.`;
    }
  }
  return undefined;
}

/**
 * The key check at start, in one transaction: access.install_key stores the
 * key's check value on an install that has none, or for a new key id once
 * the start gives a key for every stored key id that is not retired, and
 * gives every stored check value. The start then needs each of those
 * values to open with its key, and throws when one does not, when it gives
 * no key for a stored key id that is not retired, when an old key's id has
 * no stored check value, or when its own key id is retired. A throw rolls
 * the transaction back, so it stores nothing. No row the function writes
 * takes the channel; it is set because every transaction needs one.
 */
export async function checkInstallKey(database: Database, key: InstallKey): Promise<void> {
  await database.write({ channel: "rest" }, async (tx) => {
    const found = await tx.query<StoredCheckValue>("SELECT kept_key_id, kept, retired FROM access.install_key($1, $2, $3)", [key.keyId, checkValue(key), key.oldKeyIds]);
    const problem = keyCheckProblem(key, found.rows);
    if (problem !== undefined) {
      throw new Error(problem);
    }
    return commit(undefined);
  });
}
