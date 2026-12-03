// SPDX-License-Identifier: AGPL-3.0-only

// A new personal e-mail address waits for the code that is sent to it
// (issue 12, The login identity 8 and 12; plan 2.18). The code is six random
// digits, which work for 20 minutes, once, and for five attempts
// (access.email_changes). The database keeps only its HMAC, under the
// install secret's key for e-mail codes, with the key's id, taken over the
// person, the new address and the code together, so a kept HMAC fits no
// other change. The mail goes to the new address alone, inside the request:
// a mail that fails rolls the change back. Whether another identity has the
// address is not asked here, so the answer tells nobody whether an address
// is in use: the confirmation asks it, after the right code. A change that
// a recovery code opened, while the person is signed out, waits on that code,
// and only its own second call finds it (recovery.ts). The mail is in the
// language that the change gives: the person's for a signed-in change, and
// Swedish for a recovery, which comes before sign-in (plan D9).

import type { Language } from "@nortfox/i18n";
import { randomInt, timingSafeEqual } from "node:crypto";
import type { InstallKey } from "../../auth/install-key.ts";
import type { Queryable } from "../../db/database.ts";
import type { InstallMail } from "../../mail/mailer.ts";
import { EMAIL_CODE_MINUTES, emailCodeMail } from "../../mail/texts.ts";

/** How long a code works. */
const EMAIL_CODE_MS = EMAIL_CODE_MINUTES * 60 * 1000;

/** A new code: six random digits. */
export function newEmailCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

/** The HMAC that the database keeps of a code, bound to its person and its new address. */
export function emailCodeHmac(installKey: InstallKey, person: string, email: string, code: string): Buffer {
  return Buffer.from(installKey.mac("email-code v1", JSON.stringify([person, email, code])), "hex");
}

/** A new address, the person it is for, and the person's name, which the mail greets. */
export interface NewAddress {
  readonly person: string;
  readonly name: string;
  readonly email: string;
  /** The language of the mail that carries the code. */
  readonly language: Language;
}

/**
 * Opens the change of `address` in the person's transaction, in place of the
 * person's change before, with a new code, and sends the code to the new
 * address; with `recoveryCode`, the change waits on that recovery code of
 * the person's. It gives whether the database opened it: always for a
 * signed-in person, whose identity is held active (verification.ts,
 * whileActive); not when the recovery code was used, or replaced, since it
 * was checked, and then no code is sent.
 */
export async function openEmailChange(tx: Queryable, mail: InstallMail, installKey: InstallKey, address: NewAddress, at: Date, recoveryCode: string | null = null): Promise<boolean> {
  const code = newEmailCode();
  const opened = await tx.query<{ id: string | null }>("SELECT access.open_email_change($1, $2, $3, $4, $5, $6) AS id", [
    address.email,
    emailCodeHmac(installKey, address.person, address.email, code),
    installKey.keyId,
    recoveryCode,
    at,
    new Date(at.getTime() + EMAIL_CODE_MS),
  ]);
  // A SELECT of one function call gives one row: the change's id, or NULL.
  if ((opened.rows as [{ readonly id: string | null }])[0].id === null) {
    return false;
  }
  await mail.mailer.send(emailCodeMail({ to: address.email, name: address.name, code }, address.language));
  return true;
}

/** A live change of the person's, as access.email_change_for gives it. */
export interface LiveChange {
  readonly changeId: string;
  readonly email: string;
  /** The id of the key that its code's HMAC was taken under. */
  readonly keyId: number;
  readonly codeHmac: Buffer;
}

/**
 * The person's live change that waits on `recoveryCode`, or on none when it
 * is null, with one of its five attempts claimed for the code given, in one
 * statement; undefined when there is none, or no attempt is left.
 */
export async function claimEmailChange(tx: Queryable, at: Date, recoveryCode: string | null = null): Promise<LiveChange | undefined> {
  const found = await tx.query<{ change_id: string; email: string; key_id: number; code_hmac: Buffer }>(
    `SELECT c.change_id, c.email, c.key_id, c.code_hmac FROM access.email_change_for($2, $1) AS c
     WHERE access.claim_email_change_attempt(c.change_id, $1) IS NOT NULL`,
    [at, recoveryCode],
  );
  const [change] = found.rows;
  return change === undefined ? undefined : { changeId: change.change_id, email: change.email, keyId: change.key_id, codeHmac: change.code_hmac };
}

/**
 * Whether `code` is the change's, compared in constant time, under the key
 * of the change's key id: the install secret's own, or after a change of
 * install secret an old key that it carries (auth/install-key.ts). A kept
 * HMAC under a key id that the install secret carries no key for fits no
 * code: the HMAC is then taken under the install secret's own key, so the
 * work is the same, and the answer is no.
 */
export function codeMatches(installKey: InstallKey, person: string, change: LiveChange, code: string): boolean {
  const key = installKey.keyOf(change.keyId);
  const same = timingSafeEqual(emailCodeHmac(key ?? installKey, person, change.email, code), change.codeHmac);
  return same && key !== undefined;
}
