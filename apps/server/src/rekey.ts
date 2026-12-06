// SPDX-License-Identifier: AGPL-3.0-only

// The rekey command (deploy/README.md, A change of install secret). After a
// change of install secret, the server starts with the new key and the old
// keys' files (NORTFOX_OLD_SECRET_KEY_FILES), so every value sealed under an
// old key still opens. The command, run with the same keys, but connected as
// nortfox_owner, the role that the migrate step connects as (rekey-main.ts):
//
// 0. stops at once, before it reads or writes anything, when it is
//    connected as another role: since migration 0014 no other role runs
//    the functions below, which list and move every person's sealed values
//    (issue 116);
// 1. runs the key check, as a start does (auth/install-key.ts): it stores
//    the new key id's check value once every old key opens its own, and
//    stops at a wrong or a missing key file;
// 2. moves every sealed value that is not under the current key to it: it
//    opens the value with the key of its key id, seals the same secret again
//    under the current key, for the same use and row, and writes it in a
//    transaction of its own, only while the row still holds the old value.
//    These are the TOTP secrets, active and pending, the BankID orders' QR
//    start secrets and the start addresses of the orders for this device,
//    and the OIDC requests' code verifiers and sealed authorization request
//    ids. A value that no key given opens stays as it is, and the command
//    says so;
// 3. counts, for each old key id, the rows that still need its key: the
//    sealed values not moved, and the recovery codes and e-mail changes,
//    which keep their code only as an HMAC under their row's key id. The
//    command cannot make such an HMAC again without the code, so they keep
//    their key id, and they check while the old key's file is given, until
//    they are used or have ended. A recovery code of a person who has added
//    a personnummer since can no longer be used, so it needs no key;
// 4. retires the check value of each old key id that no row needs, so a
//    start needs no key for it after, and its file can leave
//    NORTFOX_OLD_SECRET_KEY_FILES. A restore to a backup from before the
//    retirement brings the check value back, not retired, with the rows
//    sealed under that key, and needs the file again (decision 7; issue
//    112). So the report says to keep a copy off the host as long as such
//    a backup is kept.
//
// A second run changes nothing. The counters of failed attempts need no
// old key: their subjects are made under the current key, so after a change
// they start again. The command writes nothing that it prints: the report
// names key ids, kinds and counts, never a secret.

import { checkInstallKey, type InstallKey, type SealPurpose } from "./auth/install-key.ts";
import { open, seal } from "./auth/secret-box.ts";
import { commit, type Database } from "./db/database.ts";
import { qrContext, startAddressContext } from "./modules/auth/bankid/orders.ts";
import { requestContext } from "./modules/auth/oidc-login.ts";

/** The kinds of sealed value that the command moves, as access.sealed_values_to_move names them. */
export type SealedKind = "totp-secret" | "bankid-qr-start-secret" | "bankid-start-address" | "oidc-code-verifier" | "oidc-authorization-request";

/** A sealed value, as access.sealed_values_to_move gives it, with what it is sealed for: a TOTP secret's identity, an order's reference, a request's state hash. */
type SealedValue = { readonly row_id: string; readonly sealed: Buffer } & (
  | { readonly kind: "totp-secret"; readonly identity_id: string }
  | { readonly kind: "bankid-qr-start-secret" | "bankid-start-address"; readonly order_ref: string }
  | { readonly kind: "oidc-code-verifier" | "oidc-authorization-request"; readonly state_hash: Buffer }
);

/** The use and the row that a sealed value of each kind is sealed for, as the server seals it. */
function sealedFor(value: SealedValue): { readonly purpose: SealPurpose; readonly context: string[] } {
  switch (value.kind) {
    case "totp-secret":
      // As completeSetup, enrolTotp and the TOTP step seal and open it: the identity and the secret's row.
      return { purpose: "totp-secret v1", context: [value.identity_id, value.row_id] };
    case "bankid-qr-start-secret":
      return { purpose: "provider-secret v1", context: qrContext(value.order_ref) };
    case "bankid-start-address":
      return { purpose: "provider-secret v1", context: startAddressContext(value.order_ref) };
    case "oidc-code-verifier":
      return { purpose: "provider-secret v1", context: requestContext(value.state_hash, "verifier") };
    case "oidc-authorization-request":
      return { purpose: "provider-secret v1", context: requestContext(value.state_hash, "authorization-request") };
  }
}

/** An old key id, as access.install_key_needs counts it: whether it is retired, and the rows that need its key. */
export interface KeyNeeds {
  readonly keyId: number;
  /** Whether its check value was retired before this run. */
  readonly retired: boolean;
  readonly recoveryCodes: number;
  readonly emailChanges: number;
  /** The sealed values under it that are not moved. */
  readonly sealed: number;
}

/** What a run did. */
export interface RekeyOutcome {
  /** The current key id, which every moved value is sealed under. */
  readonly keyId: number;
  /** How many sealed values it moved to the current key. */
  readonly moved: number;
  /** Each sealed value that no key given opens, which stays as it is: its kind and its key id, by key id and kind. */
  readonly unmoved: readonly { readonly kind: SealedKind; readonly keyId: number }[];
  /** Each old key id: what needs it after the moves, and whether this run retired its check value. */
  readonly oldKeys: readonly (KeyNeeds & { readonly retiredNow: boolean })[];
}

/** A row of access.install_key_needs. */
interface NeedsRow {
  readonly key_id: number;
  readonly retired: boolean;
  readonly recovery_codes: number;
  readonly email_changes: number;
  readonly sealed: number;
}

/** The role that the command runs as: the owner, as the migrate step does. */
const OWNER = "nortfox_owner";

/**
 * Runs the command on `database`, whose connections log in as the owner,
 * with the install secret `key` and the old keys it carries, and the
 * server's clock `now`, which decides whether an e-mail change has ended.
 */
export async function rekey(database: Database, key: InstallKey, now: () => Date): Promise<RekeyOutcome> {
  const role = await database.read({ channel: "rest" }, async (tx) => commit((await tx.query<{ role: string }>("SELECT current_user::text AS role")).rows[0]?.role));
  if (role !== OWNER) {
    throw new Error(
      `The rekey command runs as ${OWNER}, the role that the migrate step connects as, not as ${String(role)}. ` +
        "Give it the migrate step's NORTFOX_DATABASE_URL and NORTFOX_DATABASE_PASSWORD_FILE (deploy/README.md).",
    );
  }
  await checkInstallKey(database, key);
  const values = await database.read({ channel: "rest" }, async (tx) =>
    commit((await tx.query<SealedValue>("SELECT kind, row_id, identity_id, order_ref, state_hash, sealed FROM access.sealed_values_to_move($1)", [key.keyId])).rows),
  );
  let moved = 0;
  const unmoved: { kind: SealedKind; keyId: number }[] = [];
  for (const value of values) {
    const { purpose, context } = sealedFor(value);
    const secret = open(key, purpose, value.sealed, context);
    if (secret === undefined) {
      unmoved.push({ kind: value.kind, keyId: value.sealed.readUInt8(1) });
      continue;
    }
    const done = await database.write({ channel: "rest" }, async (tx) => {
      const found = await tx.query<{ moved: boolean }>("SELECT access.move_sealed_value($1, $2, $3, $4) AS moved", [
        value.kind,
        value.row_id,
        value.sealed,
        seal(key, purpose, secret, context),
      ]);
      // A SELECT of one function call gives one row: false when the row no longer holds the value, which a request used, replaced or deleted since.
      return commit((found.rows as [{ readonly moved: boolean }])[0].moved);
    });
    moved += Number(done);
  }
  unmoved.sort((a, b) => a.keyId - b.keyId || a.kind.localeCompare(b.kind));
  const needs = await database.read({ channel: "rest" }, async (tx) =>
    commit((await tx.query<NeedsRow>("SELECT key_id, retired, recovery_codes, email_changes, sealed FROM access.install_key_needs($1)", [now()])).rows),
  );
  const oldKeys: (KeyNeeds & { retiredNow: boolean })[] = [];
  for (const row of needs.filter((each) => each.key_id !== key.keyId)) {
    const needed = row.recovery_codes + row.email_changes + row.sealed > 0;
    const retiredNow =
      !row.retired &&
      !needed &&
      (await database.write({ channel: "rest" }, async (tx) => {
        const found = await tx.query<{ retired: boolean }>("SELECT access.retire_install_key($1, $2, $3) AS retired", [row.key_id, key.keyId, now()]);
        // A SELECT of one function call gives one row: false when a row came to need the key since it was counted.
        return commit((found.rows as [{ readonly retired: boolean }])[0].retired);
      }));
    oldKeys.push({
      keyId: row.key_id,
      retired: row.retired,
      recoveryCodes: row.recovery_codes,
      emailChanges: row.email_changes,
      sealed: row.sealed,
      retiredNow,
    });
  }
  return { keyId: key.keyId, moved, unmoved, oldKeys };
}

/** `count` of a thing, with its name in the singular or the plural. */
function counted(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

/** The parts of a list, as a sentence joins them: a, b and c. */
function joined(parts: readonly string[]): string {
  return parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${String(parts.at(-1))}`;
}

/** What the command prints of a run: one line for the moves, one for each key id whose values did not open, and one for each old key id. */
export function rekeyReport(outcome: RekeyOutcome): string[] {
  const lines: string[] = [];
  if (outcome.moved > 0) {
    lines.push(`Moved ${counted(outcome.moved, "sealed value", "sealed values")} to key id ${String(outcome.keyId)}.`);
  } else {
    lines.push(outcome.unmoved.length === 0 ? "No sealed value was under an old key." : `Moved no sealed value to key id ${String(outcome.keyId)}.`);
  }
  for (const keyId of [...new Set(outcome.unmoved.map((value) => value.keyId))]) {
    const count = outcome.unmoved.filter((value) => value.keyId === keyId).length;
    const [verb, rest] = count === 1 ? ["does", "stays as it is"] : ["do", "stay as they are"];
    lines.push(`${counted(count, "sealed value", "sealed values")} under key id ${String(keyId)} ${verb} not open with the keys given, and ${rest}.`);
  }
  if (outcome.oldKeys.length === 0) {
    lines.push("The install has no old key id.");
  }
  for (const old of outcome.oldKeys) {
    const id = String(old.keyId);
    if (old.retired) {
      lines.push(
        `Key id ${id}: retired before. A start needs no file for it, but keep a copy off the host as long as a backup from before its retirement is kept: ` +
          "a restore to such a backup needs it.",
      );
    } else if (old.retiredNow) {
      lines.push(
        `Key id ${id}: no row needs it any more, so its check value is retired. Take its file out of NORTFOX_OLD_SECRET_KEY_FILES, ` +
          "and keep a copy off the host as long as a backup from before this retirement is kept: a restore to such a backup needs it.",
      );
    } else {
      const total = old.recoveryCodes + old.emailChanges + old.sealed;
      const parts = [
        ...(old.recoveryCodes > 0 ? [counted(old.recoveryCodes, "recovery code", "recovery codes")] : []),
        ...(old.emailChanges > 0 ? [counted(old.emailChanges, "e-mail change", "e-mail changes")] : []),
        ...(old.sealed > 0 ? [counted(old.sealed, "sealed value", "sealed values")] : []),
      ];
      const hmac = old.recoveryCodes + old.emailChanges > 0;
      lines.push(
        `Key id ${id}: ${counted(total, "row still needs", "rows still need")} it: ${joined(parts)}. ` +
          (hmac
            ? `A recovery code or an e-mail code is kept as an HMAC, which only its code makes again. Keep the file of key id ${id} until they are used or have ended, and run the command again.`
            : `Keep the file of key id ${id}, and run the command again.`),
      );
    }
  }
  return lines;
}
