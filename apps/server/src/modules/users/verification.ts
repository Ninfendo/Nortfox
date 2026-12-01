// SPDX-License-Identifier: AGPL-3.0-only

// The verification of a change of login data (issue 12, The login identity
// 9; plan 2.18 and 2.20): the person's password, sent with the change, and
// the codes that confirm a change, the code of a new personal e-mail address
// and the first code of a new TOTP secret. Each is checked in the check of
// the operation (api/operation.ts, PersonOptions), before the call's own
// transaction, in this order:
//
// 1. One transaction as the person counts the attempt in the identity's
//    verification counter before it is checked, under the counter's row
//    lock, with the delays and the cap of the password step (limits.ts): an
//    attempt that comes too soon rolls its count back and gets 429
//    too-many-attempts. The same transaction reads what the attempt is
//    checked against, and commits.
// 2. The check runs with no transaction open: Argon2id for a password,
//    against the dummy hash when the person has none, so no connection waits
//    for it; an HMAC or a TOTP code for a code.
// 3. A wrong one has counted already, and gets 422 verification-failed at
//    its field. The one that brings the counter to 100 locks the
//    verification until the window's hour has passed, and Kontoaktivitet
//    records the lock once. A right one gives back its own count, and clears
//    none of the failures before it: so a right password never opens more
//    guesses of a code.
//
// So a stolen session cannot guess the person's password, nor the six digits
// of a code across new changes, without limit. A password that the wrapper
// could not check, such as when it is busy, gives its count back.

import { credentialEnded, ok, refused, tooManyAttempts, type Answer, type CheckCall, type PersonCall, type RuleRefusal } from "../../api/operation.ts";
import { commit, rollBack, type Ending, type Queryable } from "../../db/database.ts";
import { addAccountEvent, asPerson } from "../auth/account-events.ts";
import { PASSWORD_CAP, PASSWORD_WINDOW_MS, countFailure, giveBackFailure, lockAttempts, passwordLockEnd, passwordWait, type AttemptCounter } from "../auth/limits.ts";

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

/** What an attempt's first transaction gives: the counter after its count, and what the attempt is checked against; or the seconds it must wait. */
type Counted<Against> = { readonly counted: AttemptCounter; readonly against: Against } | { readonly wait: number };

/**
 * Checks one verification of the person's, in the order above. `read`
 * gives, in the counting transaction, what the attempt is checked against;
 * `matches` checks it, with no transaction open; `refusal` is the answer to
 * a wrong one. It gives what `matches` gave of a right one.
 */
export async function verified<Against, Right>(
  call: CheckCall,
  read: (tx: Queryable, at: Date) => Promise<Against>,
  matches: (against: Against, at: Date) => Promise<Right | undefined>,
  refusal: RuleRefusal,
): Promise<Answer<Right>> {
  const { database, context } = call;
  const person = context.personId;
  const settings = asPerson(person, context.channel);
  const at = call.now();
  const first = await database.write(settings, async (tx): Promise<Ending<Counted<Against>>> => {
    const { before, after } = await countFailure(tx, person, "verification", PASSWORD_WINDOW_MS, at);
    const wait = passwordWait(before, at);
    return wait === undefined ? commit({ counted: after, against: await read(tx, at) }) : rollBack({ wait });
  });
  if ("wait" in first) {
    return tooManyAttempts(first.wait);
  }
  const giveBack = (): Promise<void> =>
    database.write(settings, async (tx) => {
      await giveBackFailure(tx, person, "verification");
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
  const { counted } = first;
  if (counted.failures === PASSWORD_CAP) {
    const until = passwordLockEnd(counted);
    await database.write(settings, async (tx) => {
      await lockAttempts(tx, person, "verification", until);
      await addAccountEvent(tx, person, { kind: "verification-locked", details: { until: until.toISOString() } });
      return commit(undefined);
    });
  }
  return refused(refusal);
}

/**
 * The run of a change of the person's login data, once the person's
 * identity is held, active, until the call's transaction ends: so a
 * deletion of the identity at the same time waits for the change, and then
 * erases it, or comes first, and the change gets 401 as a call whose
 * credential ended. While the row is held, the database's functions of the
 * person's login data find the identity active.
 */
export function whileActive<Call extends PersonCall<unknown>, In, Out>(run: (call: Call, input: In) => Promise<Answer<Out>>): (call: Call, input: In) => Promise<Answer<Out>> {
  return async (call, input) => {
    const held = await call.tx.query("SELECT 1 FROM access.identities WHERE id = $1 AND status = 'active' FOR NO KEY UPDATE", [call.context.personId]);
    return held.rows.length === 0 ? credentialEnded() : run(call, input);
  };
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
 * person has none.
 */
export function checkPassword(call: CheckCall, password: string, pointer: string): Promise<Answer<true>> {
  return verified(
    call,
    passwordHashOf,
    async (stored) => ((await call.services.passwords.verify(password, stored)) ? true : undefined),
    passwordFailed(pointer),
  );
}
