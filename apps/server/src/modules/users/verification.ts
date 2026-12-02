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
// The change itself runs later, in the call's transaction, once that
// transaction holds the person's identity row (whileActive): the row that a
// change of the password, a reset and a deletion hold while they change it.
// Then it reads that the call's session has not ended, and that a password
// the check verified is still the person's. So a call whose session the
// person's own changePassword or resetPassword ended while its check ran
// gets 401 and changes nothing, and one whose verified password the same
// session's change replaced since gets verification-failed.

import { sessionOf, type RequestContext } from "../../api/context.ts";
import { credentialEnded, ok, refused, tooManyAttempts, type Answer, type CheckCall, type PersonCall, type RuleRefusal } from "../../api/operation.ts";
import { commit, rollBack, type Ending, type Queryable } from "../../db/database.ts";
import { addAccountEvent, asPerson } from "../auth/account-events.ts";
import { PASSWORD_CAP, PASSWORD_WINDOW_MS, countFailure, giveBackFailure, lockAttempts, passwordCapWait, passwordLockEnd, passwordWait, type Counted } from "../auth/limits.ts";

/** The refusal of a change of login data that came with no verification. */
export const VERIFICATION_REQUIRED: RuleRefusal = {
  code: "verification-required",
  detail: "A change of login data needs a verification: the person's password, sent with the change.",
  pointer: "/verification",
};

/** The refusal of a wrong password, at its field. */
export function passwordFailed(pointer: string): RuleRefusal {
  return { code: "verification-failed", detail: "The verification failed: the password is wrong.", pointer };
}

/** The refusal of a code that confirms no change: wrong, used, past its end, or of no change. */
export const CODE_FAILED: RuleRefusal = { code: "verification-failed", detail: "The verification failed: the code is wrong, or it has ended.", pointer: "/code" };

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
  const giveBack = (): Promise<void> =>
    database.write(settings, async (tx) => {
      await giveBackFailure(tx, person, "verification", counted);
      if (capped !== undefined) {
        await giveBackFailure(tx, person, "password", capped);
      }
      return commit(undefined);
    });
  let right: Right | undefined;
  try {
    right = await matches(first.against, at);
  } catch (error) {
    await giveBack();
    throw error;
  }
  if (right !== undefined) {
    await giveBack();
    return ok(right);
  }
  if (counted.after.failures === PASSWORD_CAP) {
    const until = passwordLockEnd(counted.after);
    await database.write(settings, async (tx) => {
      await lockAttempts(tx, person, "verification", until);
      await addAccountEvent(tx, person, { kind: "verification-locked", details: { until: until.toISOString() } });
      return commit(undefined);
    });
  }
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
async function holdIdentity(tx: Queryable, context: RequestContext): Promise<Answer<never> | undefined> {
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
  return verified(
    call,
    passwordHashOf,
    async (stored) => {
      // Against the dummy hash too when there is none, so the time tells nothing; the dummy is never right.
      const right = await call.services.passwords.verify(password, stored);
      return right && stored !== undefined ? { hash: stored, pointer } : undefined;
    },
    passwordFailed(pointer),
    "password",
  );
}
