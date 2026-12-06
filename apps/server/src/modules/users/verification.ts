// SPDX-License-Identifier: AGPL-3.0-only

// The verification of a change of login data (issue 12, The login identity
// 9; plan 2.18 and 2.20): the person's password, sent with the change, and
// the codes that confirm a change, the code of a new personal e-mail address
// and the first code of a new TOTP secret. Each is checked in the check of
// the operation (api/operation.ts, PersonOptions), before the call's own
// transaction, in this order:
//
// 1. One transaction as the person reads that the identity is still active,
//    and holds it so until it ends (FOR KEY SHARE, which a deletion waits
//    for): an identity that a deletion at the same time deleted first gets
//    401, as a call whose session has ended, and counts nothing. Then it
//    counts the attempt in the identity's verification counter before it is
//    checked, under the counter's row lock, with the delays and the cap of
//    the password step (limits.ts): an attempt that comes too soon rolls its
//    count back and gets 429 too-many-attempts. A password counts in the
//    identity's own cap of the password step too, which the sign-in counts
//    its failures by both identifier forms in: while that is at its 100 an
//    hour, the attempt rolls both counts back and gets 429 until the hour
//    has passed. So the sign-in and the verifications together check no more
//    than 100 of an identity's passwords an hour (ASVS 4.0.3 2.2.1). The same
//    transaction reads what the attempt is checked against, and commits.
// 2. The check runs with no transaction open: Argon2id for a password,
//    against the dummy hash when the person has none, so no connection waits
//    for it; an HMAC or a TOTP code for a code.
// 3. A wrong one has counted already, and gets 422 verification-failed at
//    its field. The one that brings the counter to 100 locks the
//    verification until the window's hour has passed, and Kontoaktivitet
//    records the lock once; a password that brings the identity's cap to 100
//    locks the sign-in's password step the same way, and Kontoaktivitet
//    records that lock as the sign-in does. A right one gives back its own
//    counts, and with them its time as the last failure, and clears none of
//    the failures before it: so a right password never opens more guesses of
//    a code, and the next step of the same change, such as confirmTotp after
//    enrolTotp, waits for no failure that did not happen.
//
// So a stolen session cannot guess the person's password, nor the six digits
// of a code across new changes, without limit. A password that the wrapper
// could not check, such as when it is busy, gives its count back.
//
// A BankID verification (plan 2.16 and 2.18; the owner's choices D and F of
// 2026-12-01) is no password: an order that startBankIdVerification started
// for exactly the change, with the SHA-256 of the change's canonical JSON,
// the body that the key's fingerprint keeps without its verification
// (changeHashOf). Only a session from a BankID login may give one, and only
// for a change that BankID may approve (BANKID_VERIFIABLE, the one list);
// otherwise 422 bankid-login-required or password-verification-required,
// with nothing counted. The check reads the order in the counting
// transaction, in the session that started it, and counts it as a code: a
// refused order, also one that another session started, counts one failure
// in the verification counter (422 verification-failed at /verification),
// never in the identity's cap of the password step.
// The change itself uses the order once, in its own transaction, once that
// transaction holds the identity (useVerification), and gives no password to
// read again: the session alone.
//
// A taken personnummer counts too, after a right password
// (checkPasswordKeepingCount): addPersonalIdentityNumber's check keeps the
// right password's count, under the wait and the cap it was counted with,
// and the call's own transaction gives it back only when it adds the number.
// A taken number rolls that back, so the count stays, and the hook after the
// refusal locks the verification when it was the hundredth.
//
// The change itself runs later, in the call's transaction, once that
// transaction holds the person's identity row (whileActive): the row that a
// change of the password, a reset and a deletion hold while they change it.
// Then it reads that the call's session has not ended, and that a password
// the check verified is still the person's. So a call whose session the
// person's own changePassword or resetPassword ended while its check ran
// gets 401 and changes nothing, and one whose verified password the same
// session's change replaced since gets verification-failed.

import { createHash } from "node:crypto";
import type { ChangeVerification, VerifiedChange } from "@nortfox/contract";
import { sessionOf, type RequestContext } from "../../api/context.ts";
import { canonicalJson, fingerprintBody } from "../../api/idempotency.ts";
import { credentialEnded, ok, refused, tooManyAttempts, type Answer, type CheckCall, type PersonCall, type RuleRefusal } from "../../api/operation.ts";
import { tokenHash } from "../../auth/tokens.ts";
import { commit, rollBack, type Ending, type Queryable } from "../../db/database.ts";
import { addAccountEvent, asPerson } from "../auth/account-events.ts";
import { PASSWORD_CAP, PASSWORD_WINDOW_MS, countFailure, giveBackFailure, lockAttempts, passwordCapWait, passwordLockEnd, passwordWait, type Counted } from "../auth/limits.ts";
import { fromBankIdLogin } from "../auth/sign-in.ts";
import { message } from "@nortfox/i18n";

/** The refusal of a change of login data that came with no verification. */
export const VERIFICATION_REQUIRED: RuleRefusal = {
  code: "verification-required",
  detail: message("problem.verification-required"),
  pointer: "/verification",
};

/** The refusal of a wrong password, at its field. */
export function passwordFailed(pointer: string): RuleRefusal {
  return { code: "verification-failed", detail: message("problem.verification-failed"), pointer };
}

/** The refusal of a code that confirms no change: wrong, used, past its end, or of no change. */
export const CODE_FAILED: RuleRefusal = { code: "verification-failed", detail: message("problem.verification-failed.code"), pointer: "/code" };

/** A password that a check verified: the hash it was checked against, which the change compares with the person's when it runs, and the field it came in. */
export interface PasswordChecked {
  readonly hash: string;
  readonly pointer: string;
}

/**
 * What an attempt's first transaction gives: its count in the verification
 * counter, its count in the identity's own cap of the password step for a
 * password, and what the attempt is checked against; the seconds it must
 * wait; or that the identity is active no more.
 */
type Claimed<Against> = { readonly counted: Counted; readonly capped: Counted | undefined; readonly against: Against } | { readonly wait: number } | "ended";

/**
 * Checks one verification of the person's, in the order above. `read`
 * gives, in the counting transaction, what the attempt is checked against;
 * `matches` checks it, with no transaction open; `refusal` is the answer to
 * a wrong one. `kind` is what it checks: a password counts in the
 * identity's own cap of the password step too, and a code does not. It
 * gives what `matches` gave of a right one.
 */
export async function verified<Against, Right>(
  call: CheckCall,
  read: (tx: Queryable, at: Date) => Promise<Against>,
  matches: (against: Against, at: Date) => Promise<Right | undefined>,
  refusal: RuleRefusal,
  kind: "password" | "code",
): Promise<Answer<Right>> {
  const checked = await countedCheck(call, read, matches, refusal, kind, false);
  return checked.ok ? ok(checked.output.right) : checked;
}

/**
 * A right attempt whose count in the verification counter its check kept
 * (checkPasswordKeepingCount): what the check gave, and that count.
 */
export interface Kept<Right> {
  readonly right: Right;
  readonly counted: Counted;
}

/**
 * Checks one verification as verified() does, and gives a right one with its
 * count in the verification counter. With `keep`, a right one keeps that
 * count, and gives back only its count in the identity's cap of the
 * password step: the caller then gives it back, or lets it stand.
 */
async function countedCheck<Against, Right>(
  call: CheckCall,
  read: (tx: Queryable, at: Date) => Promise<Against>,
  matches: (against: Against, at: Date) => Promise<Right | undefined>,
  refusal: RuleRefusal,
  kind: "password" | "code",
  keep: boolean,
): Promise<Answer<Kept<Right>>> {
  const { database, context } = call;
  const person = context.personId;
  const settings = asPerson(person, context.channel);
  const at = call.now();
  const first = await database.write(settings, async (tx): Promise<Ending<Claimed<Against>>> => {
    const live = await tx.query("SELECT 1 FROM access.identities WHERE id = $1 AND status = 'active' FOR KEY SHARE", [person]);
    if (live.rows.length === 0) {
      return rollBack("ended");
    }
    const counted = await countFailure(tx, person, "verification", PASSWORD_WINDOW_MS, at);
    const wait = passwordWait(counted.before, at);
    if (wait !== undefined) {
      return rollBack({ wait });
    }
    // The identity's own counter, whose subject is its id: the one the sign-in counts its cap in (access.count_password_identity).
    const capped = kind === "password" ? await countFailure(tx, person, "password", PASSWORD_WINDOW_MS, at) : undefined;
    const cap = passwordCapWait(capped?.before, at);
    return cap === undefined ? commit({ counted, capped, against: await read(tx, at) }) : rollBack({ wait: cap });
  });
  if (first === "ended") {
    return credentialEnded();
  }
  if ("wait" in first) {
    return tooManyAttempts(first.wait);
  }
  const { counted, capped } = first;
  const giveBack = (verification: boolean): Promise<void> =>
    database.write(settings, async (tx) => {
      if (verification) {
        await giveBackFailure(tx, person, "verification", counted);
      }
      if (capped !== undefined) {
        await giveBackFailure(tx, person, "password", capped);
      }
      return commit(undefined);
    });
  let right: Right | undefined;
  try {
    right = await matches(first.against, at);
  } catch (error) {
    await giveBack(true);
    throw error;
  }
  if (right !== undefined) {
    await giveBack(!keep);
    return ok({ right, counted });
  }
  await lockAtCap(call, counted);
  if (capped?.after.failures === PASSWORD_CAP) {
    // The identity's cap, which this password reached, locks the sign-in's password step as the sign-in's own hundredth failure does.
    const until = passwordLockEnd(capped.after);
    await database.write(settings, async (tx) => {
      await lockAttempts(tx, person, "password", until);
      await addAccountEvent(tx, person, { kind: "sign-in-locked", details: { step: "password", until: until.toISOString() } });
      return commit(undefined);
    });
  }
  return refused(refusal);
}

/** Locks the verification until the window's hour has passed, when `counted` brought its counter to the cap, and records the lock in Kontoaktivitet once. */
async function lockAtCap(call: CheckCall, counted: Counted): Promise<void> {
  if (counted.after.failures !== PASSWORD_CAP) {
    return;
  }
  const person = call.context.personId;
  const until = passwordLockEnd(counted.after);
  await call.database.write(asPerson(person, call.context.channel), async (tx) => {
    await lockAttempts(tx, person, "verification", until);
    await addAccountEvent(tx, person, { kind: "verification-locked", details: { until: until.toISOString() } });
    return commit(undefined);
  });
}

/**
 * Checks the person's password as checkPassword does, but keeps a right
 * password's count in the verification counter, under the wait and the cap
 * that the check counted it with: for a change whose own transaction can
 * still refuse it as a failure, which only the database tells, such as a
 * personnummer that another identity has (plan 2.18). The change gives the
 * count back in its own transaction (giveBackKept), so the count goes only
 * when the change commits; the hook after a refusal settles it
 * (settleKept). Until then, the attempt stands as a failure, so a call at
 * the same time waits for it as for a wrong password. The count in the
 * identity's cap of the password step goes back at once, as a right
 * password's does.
 */
export async function checkPasswordKeepingCount(call: CheckCall, password: string, pointer: string): Promise<Answer<Kept<PasswordChecked>>> {
  return countedCheck(call, passwordHashOf, (stored) => passwordMatches(call, password, pointer, stored), passwordFailed(pointer), "password", true);
}

/** Gives back, in the change's own transaction, the count that its check kept (checkPasswordKeepingCount): it goes only when the change commits. */
export async function giveBackKept(tx: Queryable, person: string, kept: Kept<unknown>): Promise<void> {
  await giveBackFailure(tx, person, "verification", kept.counted);
}

/**
 * Settles the count that a check kept (checkPasswordKeepingCount), once the
 * change's transaction has rolled back with a refusal: one that `counts`, as
 * a wrong password, leaves the count where the check put it, and the
 * hundredth locks the verification and writes Kontoaktivitet's lock once, as
 * a wrong password's does; any other refusal gives it back, as a right
 * password's.
 */
export async function settleKept(call: CheckCall, kept: Kept<unknown>, counts: boolean): Promise<void> {
  if (counts) {
    await lockAtCap(call, kept.counted);
    return;
  }
  const person = call.context.personId;
  await call.database.write(asPerson(person, call.context.channel), async (tx) => {
    await giveBackKept(tx, person, kept);
    return commit(undefined);
  });
}

/**
 * Whether `password`, the password a check verified, is still the person's,
 * read once the transaction holds the person's identity row: a change of the
 * password and a reset replace it, each while it holds that row. It gives
 * verification-failed at the password's field, or undefined to go on.
 */
export async function passwordUnchanged(tx: Queryable, password: PasswordChecked): Promise<Answer<never> | undefined> {
  const found = await tx.query<{ hash: string | null }>("SELECT access.verification_password() AS hash");
  // A SELECT of one function call gives one row.
  return (found.rows as [{ readonly hash: string | null }])[0].hash === password.hash ? undefined : refused(passwordFailed(password.pointer));
}

/**
 * Whether the call may still change the person's login data, read once its
 * transaction holds the person's identity row: the call's session has not
 * ended, and `password`, the password its check verified, if any, is still
 * the person's. It gives the refusal, or undefined to go on: 401 as a call
 * whose session has ended, or verification-failed at the password's field.
 */
export async function stillVerified(tx: Queryable, context: RequestContext, password: PasswordChecked | undefined): Promise<Answer<never> | undefined> {
  const { sessionId } = sessionOf("A change of the person's login data", context.credential);
  const found = await tx.query<{ lives: boolean }>("SELECT access.session_lives($1) AS lives", [sessionId]);
  // A SELECT of one function call gives one row.
  if (!(found.rows as [{ readonly lives: boolean }])[0].lives) {
    return credentialEnded();
  }
  return password === undefined ? undefined : passwordUnchanged(tx, password);
}

/** Holds the person's identity, active, until the transaction ends, with the lock that a change of the password and a reset take too (FOR NO KEY UPDATE); 401 when it is active no more. */
export async function holdIdentity(tx: Queryable, context: RequestContext): Promise<Answer<never> | undefined> {
  const held = await tx.query("SELECT 1 FROM access.identities WHERE id = $1 AND status = 'active' FOR NO KEY UPDATE", [context.personId]);
  return held.rows.length === 0 ? credentialEnded() : undefined;
}

/**
 * Holds the person's identity (holdIdentity), and then reads whether the call
 * may still change the person's login data (stillVerified). It gives the
 * refusal, or undefined to go on.
 */
export async function holdVerified(tx: Queryable, context: RequestContext, password: PasswordChecked | undefined): Promise<Answer<never> | undefined> {
  return (await holdIdentity(tx, context)) ?? stillVerified(tx, context, password);
}

/**
 * Holds the person's identity (holdIdentity), and then reads whether
 * `password` is still the person's (passwordUnchanged), but not the session:
 * for a deletion's leaves, which end the sessions that chose each company,
 * the call's own too, once a transaction of its own has read both
 * (holdVerified).
 */
export async function holdPassword(tx: Queryable, context: RequestContext, password: PasswordChecked): Promise<Answer<never> | undefined> {
  return (await holdIdentity(tx, context)) ?? passwordUnchanged(tx, password);
}

/**
 * The run of a change of the person's login data, once the person's
 * identity is held, active, until the call's transaction ends (holdVerified):
 * so a deletion of the identity at the same time waits for the change, and
 * then erases it, or comes first, and the change gets 401 as a call whose
 * credential ended. While the row is held, the database's functions of the
 * person's login data find the identity active. A change of the password or
 * a reset that ended the call's session first also gives 401, and one that
 * replaced the password that `passwordOf` names, of what the check gave,
 * gives verification-failed.
 */
export function whileActive<Call extends PersonCall<unknown>, In, Out>(
  run: (call: Call, input: In) => Promise<Answer<Out>>,
  passwordOf: (checked: Call["checked"]) => PasswordChecked | undefined = () => undefined,
): (call: Call, input: In) => Promise<Answer<Out>> {
  return async (call, input) => (await holdVerified(call.tx, call.context, passwordOf(call.checked))) ?? run(call, input);
}

/** The person's password hash, which a verification is checked against: undefined for an identity with none. */
async function passwordHashOf(tx: Queryable): Promise<string | undefined> {
  const found = await tx.query<{ hash: string | null }>("SELECT access.verification_password() AS hash");
  // A SELECT of one function call gives one row.
  return (found.rows as [{ readonly hash: string | null }])[0].hash ?? undefined;
}

/**
 * Checks the person's password, sent as the verification of a change at
 * `pointer`, through the one wrapper: against the dummy hash when the
 * person has none. A right one gives the hash it was checked against.
 */
export function checkPassword(call: CheckCall, password: string, pointer: string): Promise<Answer<PasswordChecked>> {
  return verified(call, passwordHashOf, (stored) => passwordMatches(call, password, pointer, stored), passwordFailed(pointer), "password");
}

/** Whether `password` is the person's, whose hash is `stored`: the hash it was checked against, at `pointer`, or undefined. */
async function passwordMatches(call: CheckCall, password: string, pointer: string, stored: string | undefined): Promise<PasswordChecked | undefined> {
  // Against the dummy hash too when there is none, so the time tells nothing; the dummy is never right.
  const right = await call.services.passwords.verify(password, stored);
  return right && stored !== undefined ? { hash: stored, pointer } : undefined;
}

/** The text that the BankID app shows for a deletion of the NortFox ID (the owner's choice Q of 2026-12-01; slice 2f's draft text), as plain text. */
export const DELETION_TEXT = "Godkänn borttagning av ditt NortFox ID";

/** What BankID may approve of one operation's change. */
export interface BankIdApproval {
  /** The field that BankID may not approve when the change holds it, since it gives out another way to sign in: the change then needs the password, whole. */
  readonly passwordOnly?: string;
  /** The text that the BankID app shows the person for the change, as plain text, when it has one. */
  readonly userVisibleData?: string;
}

/**
 * What a BankID verification may approve (the owner's choice F of
 * 2026-12-01): only a change that gives out no other way to sign in. The one
 * list: startBankIdVerification starts an order only for a change on it, and
 * the change refuses an order for one that is not. updateMe approves the name
 * and the mobile number, and not a new personal e-mail address, also with
 * another field; unlinkOidc an unlink, of the provider that its change
 * names; deleteMe the deletion, with its text for the BankID app. enrolTotp
 * (which confirmTotp completes), updateTwoStep, createRecoveryCode and
 * linkOidc need the password.
 */
export const BANKID_VERIFIABLE: Readonly<Partial<Record<VerifiedChange, BankIdApproval>>> = {
  updateMe: { passwordOnly: "email" },
  unlinkOidc: {},
  deleteMe: { userVisibleData: DELETION_TEXT },
};

/** The refusal of a BankID verification in a session that did not come from a BankID login (the owner's choice D of 2026-12-01). */
export const BANKID_LOGIN_REQUIRED: RuleRefusal = {
  code: "bankid-login-required",
  detail: message("problem.bankid-login-required"),
};

/** The refusal of a BankID verification of a change that only the password approves, at `pointer`. */
export function passwordVerificationRequired(pointer: string): RuleRefusal {
  return {
    code: "password-verification-required",
    detail: message("problem.password-verification-required"),
    pointer,
  };
}

/** Where BankID may not approve `change` of `operation`: the operation, or the field of the change that needs the password; undefined when BankID approves it. */
export function bankIdRefused(operation: string, change: object): string | undefined {
  const approval = (BANKID_VERIFIABLE as Readonly<Record<string, BankIdApproval | undefined>>)[operation];
  if (approval === undefined) {
    return "/operation";
  }
  return approval.passwordOnly !== undefined && approval.passwordOnly in change ? `/change/${approval.passwordOnly}` : undefined;
}

/**
 * The SHA-256 of a change's canonical JSON: the body that the fingerprint of
 * a verified write's key keeps, without its verification
 * (api/idempotency.ts). So an order and the key's fingerprint name the same
 * change, and an order works only for exactly that change.
 */
export function changeHashOf(body: unknown): Buffer {
  return createHash("sha256").update(canonicalJson(fingerprintBody(body, true)), "utf8").digest();
}

/** The refusal of a BankID order that does not count for the change. */
export const BANKID_FAILED: RuleRefusal = {
  code: "verification-failed",
  detail: message("problem.verification-failed.bankid"),
  pointer: "/verification",
};

/** A BankID order that a check found complete for the change: its hash, the session it is bound to, the operation and the change's hash. */
export interface BankIdChecked {
  readonly orderHash: Buffer;
  /** The hash of the token of the call's session, which alone finds and uses an order that it started. */
  readonly bindingHash: Buffer;
  readonly operation: VerifiedChange;
  readonly changeHash: Buffer;
}

/** What a check of a change that BankID may approve gave: the password it checked, or the order. */
export type Verified = { readonly kind: "password"; readonly password: PasswordChecked } | { readonly kind: "bankid"; readonly order: BankIdChecked };

/** A live verification order of the person's, as access.bankid_verification_order gives what a check needs. */
interface VerificationOrderRow {
  readonly status: string;
  readonly operation: string;
  readonly change_hash: Buffer;
}

/** The person's live verification order of `order`, in the order's session, or undefined: another person's or session's, used or past its end gives none. */
async function verificationOrderOf(tx: Queryable, order: BankIdChecked, at: Date): Promise<VerificationOrderRow | undefined> {
  const found = await tx.query<VerificationOrderRow>("SELECT status, operation, change_hash FROM access.bankid_verification_order($1, $2, $3)", [
    order.orderHash,
    order.bindingHash,
    at,
  ]);
  return found.rows[0];
}

/** Whether an order counts for `order`'s change: complete, for exactly that operation and that change. */
function countsFor(row: VerificationOrderRow | undefined, order: BankIdChecked): boolean {
  return row?.status === "complete" && row.operation === order.operation && row.change_hash.equals(order.changeHash);
}

/**
 * Whether the person's order still counts for its change, read once the
 * transaction holds the person's identity: deleteMe's leaves read it again in
 * place of the password. It gives verification-failed, or undefined to go on.
 */
export async function orderStillCounts(tx: Queryable, order: BankIdChecked, at: Date): Promise<Answer<never> | undefined> {
  return countsFor(await verificationOrderOf(tx, order, at), order) ? undefined : refused(BANKID_FAILED);
}

/**
 * Checks the verification of a change that BankID may approve too: the
 * password, as checkPassword checks it; or a BankID order, in a session from
 * a BankID login, for a change on BANKID_VERIFIABLE, counted as a code by
 * verified(). `body` is the change's body as its schema parsed it.
 */
export async function checkVerification(call: CheckCall, operation: VerifiedChange, body: object, verification: ChangeVerification): Promise<Answer<Verified>> {
  if ("password" in verification) {
    const checked = await checkPassword(call, verification.password, "/verification");
    return checked.ok ? ok({ kind: "password", password: checked.output }) : checked;
  }
  if (!fromBankIdLogin(call.context.credential)) {
    return refused({ ...BANKID_LOGIN_REQUIRED, pointer: "/verification" });
  }
  if (bankIdRefused(operation, body) !== undefined) {
    return refused(passwordVerificationRequired("/verification"));
  }
  const order: BankIdChecked = {
    orderHash: tokenHash(verification.bankIdOrderId),
    bindingHash: sessionOf(operation, call.context.credential).tokenHash,
    operation,
    changeHash: changeHashOf(body),
  };
  const checked = await verified(
    call,
    (tx, at) => verificationOrderOf(tx, order, at),
    (row) => Promise.resolve(countsFor(row, order) ? order : undefined),
    BANKID_FAILED,
    "code",
  );
  return checked.ok ? ok({ kind: "bankid", order: checked.output }) : checked;
}

/** The password that a verification checked, when it was one; a BankID order gives none, and the change reads the session alone. */
export function passwordOf(verified: Verified | undefined): PasswordChecked | undefined {
  return verified?.kind === "password" ? verified.password : undefined;
}

/**
 * Uses the BankID order of a verification once, in the change's own
 * transaction, once that transaction holds the person's identity: an order
 * that a call at the same time used, or that ended since its check, gives
 * verification-failed, and the change rolls back. A password uses nothing.
 */
export async function useVerification(tx: Queryable, verified: Verified | undefined, at: Date): Promise<Answer<never> | undefined> {
  if (verified?.kind !== "bankid") {
    return undefined;
  }
  const { order } = verified;
  const used = await tx.query<{ used: boolean }>("SELECT access.use_bankid_verification($1, $2, $3, $4, $5) AS used", [
    order.orderHash,
    order.bindingHash,
    order.operation,
    order.changeHash,
    at,
  ]);
  // A SELECT of one function call gives one row.
  return (used.rows as [{ readonly used: boolean }])[0].used ? undefined : refused(BANKID_FAILED);
}
