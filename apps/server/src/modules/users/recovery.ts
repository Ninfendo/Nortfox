// SPDX-License-Identifier: AGPL-3.0-only

// Återställning (issue 12, The login identity 12; plan 2.18 and 2.20): an
// identity without a personnummer makes a recovery code, and with it the
// person changes the mobile number or the personal e-mail address while
// signed out.
//
// - createRecoveryCode needs the person's password, checked before the
//   call's transaction (verification.ts). It makes a code of 128 random bits,
//   written as 26 characters of base32 in groups of four, and gives it once:
//   the runner keeps the answer of its key without it. The database keeps
//   only its HMAC under the install secret's key for recovery codes, with
//   the key's id, taken over the person and the code together, so a kept HMAC
//   fits no other identity. A new code takes the place of the old one. An
//   identity with a personnummer makes none: personal-identity-number-set.
// - useRecoveryCode runs before there is an actor. In this order:
//   1. A new e-mail address on an install with no mail set up is refused
//      with mail-not-configured, before anything counts: the setting is the
//      install's, so the answer tells nothing about anyone.
//   2. One transaction finds the identifier's login, as the password step
//      does, counts the attempt as a failure of the identifier's form in the
//      recovery counter, with the password step's delays and cap (limits.ts),
//      and reads the identity's live recovery code: the same statements for a
//      known and an unknown identifier. An attempt that comes too soon rolls
//      its count back and gets 429 too-many-attempts.
//   3. The HMAC of the code given is taken and compared, in constant time,
//      every time: against the stored one, or a dummy when there is none, so
//      the time tells nothing. Every failure gets one answer, recovery-failed:
//      an unknown identifier, an identity with a personnummer, a wrong code
//      and a used one. The failure has counted; the one that brings the
//      counter to 100 locks it until the window's hour has passed, and
//      Kontoaktivitet records the lock after the answer, when the identifier
//      is an e-mail address: the one form a recovery code is used with. A
//      personnummer's lock locks no code, so it writes none.
//   4. A right code acts as the person, and gives back its own count. A new
//      mobile number holds at once, and uses the code up. A new e-mail
//      address opens a change that waits on the code, and sends its code of
//      six digits to the new address (email-change.ts); nothing else changes.
//      The second call, with the code sent there, claims one of the change's
//      five attempts and checks it: a wrong one gets verification-failed at
//      /emailCode, and counts in the recovery counter too. The right one makes
//      the address the person's and uses the recovery code up, in one
//      transaction; an address that another identity has gets email-taken,
//      from the unique index.
//   A code used, or replaced, between its check and its use changes nothing,
//   and gets recovery-failed.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { createRecoveryCode, useRecoveryCode } from "@nortfox/contract";
import { handleNone, handlePerson, ok, refused, tooManyAttempts, type Answer, type NoneCall, type RuleRefusal } from "../../api/operation.ts";
import type { InstallKey } from "../../auth/install-key.ts";
import { base32Encode } from "../../auth/totp.ts";
import { commit, rollBack, type Ending } from "../../db/database.ts";
import { MAIL_NOT_CONFIGURED_FOR_CODE } from "../../mail/mailer.ts";
import { addAccountEvent, asPerson, changeDetails } from "../auth/account-events.ts";
import { formSubject, readIdentifier } from "../auth/identifier.ts";
import { PASSWORD_CAP, PASSWORD_WINDOW_MS, countFailure, giveBackFailure, lockAttempts, passwordLockEnd, passwordWait, type Counted } from "../auth/limits.ts";
import { findLogin } from "../auth/login.ts";
import { claimEmailChange, codeMatches, openEmailChange } from "./email-change.ts";
import { readMe } from "./identity.ts";
import { CODE_FAILED, checkPassword, whileActive, type PasswordChecked } from "./verification.ts";
import { message } from "@nortfox/i18n";

/** The random bytes of a recovery code: 128 bits. */
export const RECOVERY_CODE_BYTES = 16;

/** The characters of a group, as a recovery code is shown. */
const GROUP = 4;

/** A new recovery code, as it is shown: 26 characters of base32, in groups of four with a hyphen between two. */
export function newRecoveryCode(): string {
  const plain = base32Encode(randomBytes(RECOVERY_CODE_BYTES));
  const groups: string[] = [];
  for (let start = 0; start < plain.length; start += GROUP) {
    groups.push(plain.slice(start, start + GROUP));
  }
  return groups.join("-");
}

/** The HMAC that the database keeps of a recovery code, bound to its person: of the code's 26 characters, in capitals and without the hyphens. */
export function recoveryCodeHmac(installKey: InstallKey, person: string, code: string): Buffer {
  return Buffer.from(installKey.mac("recovery-code v1", JSON.stringify([person, code.replaceAll("-", "").toUpperCase()])), "hex");
}

/** What a code given is compared with when the identifier has no live code: no HMAC is all zeros. */
const DUMMY_HMAC = Buffer.alloc(32);

/** The refusal of a personnummer's identity: it makes no recovery code. */
const NUMBER_SET: RuleRefusal = {
  code: "personal-identity-number-set",
  detail: message("problem.personal-identity-number-set.recovery"),
};

/** The one refusal of every recovery that fails. */
const RECOVERY_FAILED: RuleRefusal = { code: "recovery-failed", detail: message("problem.recovery-failed") };

/** The refusal of an e-mail code of the second call that confirms no change: wrong, used, past its end, or of no change. */
const EMAIL_CODE_FAILED: RuleRefusal = { ...CODE_FAILED, pointer: "/emailCode" };

export const createRecoveryCodeHandler = handlePerson<typeof createRecoveryCode, PasswordChecked>(
  createRecoveryCode,
  whileActive(async ({ context, tx, now, request, services }) => {
    const person = context.personId;
    const code = newRecoveryCode();
    const made = await tx.query<{ id: string | null }>("SELECT access.make_recovery_code($1, $2, $3) AS id", [
      recoveryCodeHmac(services.installKey, person, code),
      services.installKey.keyId,
      now(),
    ]);
    // A SELECT of one function call gives one row. The identity's row is held active, so NULL is an identity with a personnummer.
    if ((made.rows as [{ readonly id: string | null }])[0].id === null) {
      return refused(NUMBER_SET);
    }
    await addAccountEvent(tx, person, { kind: "recovery-code-made", details: changeDetails(request) });
    return ok({ code });
  }, (checked) => checked),
  { check: (call, { body }) => checkPassword(call, body.verification.password, "/verification") },
);

/** The live recovery code of an identity, as access.recovery_code_for gives it: its id, the id of the key its HMAC was taken under, and its HMAC. */
interface StoredCode {
  readonly code_id: string;
  readonly key_id: number;
  readonly code_hmac: Buffer;
}

/** An attempt, counted and free to run: the identity its identifier names, if any, its count in its form's counter, and the identity's live code, if any. */
interface Attempt {
  readonly person: string | undefined;
  readonly subject: string;
  readonly counted: Counted;
  readonly stored: StoredCode | undefined;
}

/**
 * Whether `code` is the stored one of `attempt`'s person, compared in
 * constant time; against a dummy, and false, when there is none. The HMAC
 * is taken under the key of the stored code's key id: the install secret's
 * own, or after a change of install secret an old key that it carries
 * (auth/install-key.ts). A stored code under a key id that the install
 * secret carries no key for fits no code: the HMAC is then taken under the
 * install secret's own key, as for no code, and the answer is no.
 */
function codeIsRight(installKey: InstallKey, attempt: Attempt, code: string): boolean {
  const key = attempt.stored === undefined ? installKey : installKey.keyOf(attempt.stored.key_id);
  const same = timingSafeEqual(recoveryCodeHmac(key ?? installKey, attempt.person ?? "", code), attempt.stored?.code_hmac ?? DUMMY_HMAC);
  return same && attempt.stored !== undefined && key !== undefined;
}

/**
 * A refused attempt: its count stays, and the one that brought the counter
 * to the cap locks it, with Kontoaktivitet's entry after the answer when
 * `byEmail`: an identity's e-mail address is the one form whose lock locks
 * its recovery code.
 */
async function failed(call: NoneCall, attempt: Attempt, byEmail: boolean): Promise<Answer<never>> {
  const { database, channel, later } = call;
  if (attempt.counted.after.failures === PASSWORD_CAP) {
    const until = passwordLockEnd(attempt.counted.after);
    await database.write({ channel }, async (tx) => {
      await lockAttempts(tx, attempt.subject, "recovery", until);
      return commit(undefined);
    });
    const { person } = attempt;
    if (person !== undefined && byEmail) {
      later(() =>
        database.write(asPerson(person, channel), async (tx) => {
          await addAccountEvent(tx, person, { kind: "recovery-locked", details: { until: until.toISOString() } });
          return commit(undefined);
        }),
      );
    }
  }
  return refused(RECOVERY_FAILED);
}

export const useRecoveryCodeHandler = handleNone(useRecoveryCode, async (call, { body }) => {
  const { database, services, channel, request } = call;
  const { mail } = services;
  if (body.email !== undefined && mail === undefined) {
    return refused(MAIL_NOT_CONFIGURED_FOR_CODE);
  }
  const at = call.now();
  const identifier = readIdentifier(body.identifier, at);
  const claim = await database.write({ channel }, async (tx): Promise<Ending<Attempt | { readonly wait: number }>> => {
    const { login, form } = await findLogin(tx, identifier.value);
    const person = login?.identityId;
    const subject = formSubject(services.installKey, form);
    const counted = await countFailure(tx, subject, "recovery", PASSWORD_WINDOW_MS, at, person);
    const wait = passwordWait(counted.before, at);
    if (wait !== undefined) {
      return rollBack({ wait });
    }
    // The same statement for a known and an unknown identifier: an unknown one has no code.
    const found = await tx.query<StoredCode>("SELECT code_id, key_id, code_hmac FROM access.recovery_code_for($1)", [person ?? null]);
    return commit({ person, subject, counted, stored: found.rows[0] });
  });
  if ("wait" in claim) {
    return tooManyAttempts(claim.wait);
  }
  const { person, stored } = claim;
  if (!codeIsRight(services.installKey, claim, body.recoveryCode) || person === undefined || stored === undefined) {
    return failed(call, claim, identifier.kind === "email");
  }
  const settings = asPerson(person, channel);
  const details = changeDetails(request);
  if (body.mobile !== undefined) {
    const { mobile } = body;
    const changed = await database.write(settings, async (tx): Promise<Ending<boolean>> => {
      const used = await tx.query<{ used: boolean }>("SELECT access.use_recovery_code($1, $2) AS used", [stored.code_id, at]);
      // A SELECT of one function call gives one row: false when the code was used, or replaced, since it was checked.
      if (!(used.rows as [{ readonly used: boolean }])[0].used) {
        return rollBack(false);
      }
      await tx.query("UPDATE access.identities SET mobile = $2 WHERE id = $1", [person, mobile]);
      await giveBackFailure(tx, claim.subject, "recovery", claim.counted);
      await addAccountEvent(tx, person, { kind: "mobile-changed", details });
      await addAccountEvent(tx, person, { kind: "recovery-code-used", details });
      return commit(true);
    });
    return changed ? ok({}) : refused(RECOVERY_FAILED);
  }
  if (mail !== undefined && body.email !== undefined) {
    const { email } = body;
    const opened = await database.write(settings, async (tx): Promise<Ending<boolean>> => {
      const { user } = await readMe(tx, person);
      // A recovery comes before sign-in, so its code mail is in Swedish (plan D9).
      if (!(await openEmailChange(tx, mail, services.installKey, { person, name: user.name, email, language: "sv" }, at, stored.code_id))) {
        return rollBack(false);
      }
      await giveBackFailure(tx, claim.subject, "recovery", claim.counted);
      return commit(true);
    });
    return opened ? ok({}) : refused(RECOVERY_FAILED);
  }
  // The body's check gave one change: the code that was sent to the new address.
  const emailCode = String(body.emailCode);
  const change = await database.write(settings, async (tx) => commit(await claimEmailChange(tx, at, stored.code_id)));
  if (change === undefined || !codeMatches(services.installKey, person, change, emailCode)) {
    return refused(EMAIL_CODE_FAILED);
  }
  const confirmed = await database.write(settings, async (tx): Promise<Ending<boolean>> => {
    const used = await tx.query<{ email: string | null }>("SELECT access.use_email_change($1, $2) AS email", [change.changeId, at]);
    // A SELECT of one function call gives one row: the new address, or NULL when the recovery code was used, or replaced, since the change's code was checked.
    const address = (used.rows as [{ readonly email: string | null }])[0].email;
    if (address === null) {
      return rollBack(false);
    }
    await tx.query("UPDATE access.identities SET email = $2 WHERE id = $1", [person, address]);
    await giveBackFailure(tx, claim.subject, "recovery", claim.counted);
    await addAccountEvent(tx, person, { kind: "email-changed", details });
    await addAccountEvent(tx, person, { kind: "recovery-code-used", details });
    return commit(true);
  });
  return confirmed ? ok({}) : refused(RECOVERY_FAILED);
});
