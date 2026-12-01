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
// is in use: the confirmation asks it, after the right code.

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
}

/**
 * Opens the change of `address` in the person's transaction, in place of the
 * person's change before, with a new code, and sends the code to the new
 * address. The person's identity is held active (verification.ts,
 * whileActive), so the database opens it.
 */
export async function openEmailChange(tx: Queryable, mail: InstallMail, installKey: InstallKey, address: NewAddress, at: Date): Promise<void> {
  const code = newEmailCode();
  await tx.query("SELECT access.open_email_change($1, $2, $3, NULL, $4, $5)", [
    address.email,
    emailCodeHmac(installKey, address.person, address.email, code),
    installKey.keyId,
    at,
    new Date(at.getTime() + EMAIL_CODE_MS),
  ]);
  await mail.mailer.send(emailCodeMail({ to: address.email, name: address.name, code }));
}

/** A live change of the person's, as access.email_change_for gives it. */
export interface LiveChange {
  readonly changeId: string;
  readonly email: string;
  readonly codeHmac: Buffer;
}

/**
 * The person's live change that waits on no recovery code, with one of its
 * five attempts claimed for the code given, in one statement; undefined when
 * there is none, or no attempt is left.
 */
export async function claimEmailChange(tx: Queryable, at: Date): Promise<LiveChange | undefined> {
  const found = await tx.query<{ change_id: string; email: string; code_hmac: Buffer }>(
    `SELECT c.change_id, c.email, c.code_hmac FROM access.email_change_for(NULL, $1) AS c
     WHERE access.claim_email_change_attempt(c.change_id, $1) IS NOT NULL`,
    [at],
  );
  const [change] = found.rows;
  return change === undefined ? undefined : { changeId: change.change_id, email: change.email, codeHmac: change.code_hmac };
}

/**
 * Whether `code` is the change's, compared in constant time. The install
 * has one key until part 7 brings old key files, so the code's HMAC is taken
 * under the install's key; a kept HMAC under another key fits no code.
 */
export function codeMatches(installKey: InstallKey, person: string, change: LiveChange, code: string): boolean {
  return timingSafeEqual(emailCodeHmac(installKey, person, change.email, code), change.codeHmac);
}
