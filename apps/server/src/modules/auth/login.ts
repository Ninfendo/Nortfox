// SPDX-License-Identifier: AGPL-3.0-only

// loginWithPassword: the first step of a password sign-in (issue 12,
// behaviours 2 and 4; docs/api.md, Signing in). In this order:
//
// 1. The identifier is written as the database finds it (identifier.ts),
//    and its login is looked up: the identity, its two-step choice and its
//    password's hash. The failures count under the HMAC of the form that the
//    database matches on, the e-mail address's or the personnummer's, for an
//    identifier that names an identity and for one that names none alike
//    (plan 2.20, an identity's two identifier forms): so failures by one
//    form never show in the answers by the other, and an answer never tells
//    whether two identifiers are one identity's. One statement gives the
//    login and the form for every identifier, and the HMAC is taken every
//    time, so a known and an unknown identifier do the same work before the
//    answer.
// 2. The attempt is counted as a failure of its form before its password is
//    checked, in the same transaction, under the counter's row lock
//    (limits.ts). An attempt that comes too soon after the form's failures,
//    or while the form is locked, rolls its count back and gets 429
//    too-many-attempts and the seconds to wait. Its password is not checked.
//    That count names no identity, so such an attempt does the same work for
//    every identifier, and can be sent again and again with no time to tell.
//    So attempts sent at once come one after another, and a burst gets no
//    more checked than one attempt after another would. For an attempt that
//    may run, one more statement names the identity on the form's counter,
//    and counts the attempt under the identity's id too, in a cap of 100 an
//    hour across its two forms. While the identity is at its cap, an attempt
//    by a form that may run is refused silently: its password is checked
//    against the dummy hash, as for an unknown identifier, and it gets 422
//    sign-in-failed, also with the right password, and counts in its form.
// 3. The password is checked through the one wrapper: against the dummy hash
//    when there is no identity or no password, or the identity is at its
//    cap, so the time tells nothing. A password the wrapper could not check,
//    such as when it is busy, gives its counts back.
// 4. A failure of any kind has counted once, and gets the one answer, 422
//    sign-in-failed. At 100 failures in the window a form is locked until
//    the window's hour has passed, and so is the identity at 100 by its two
//    forms. A failure for an identity is written to its Kontoaktivitet after
//    the answer, and so is a lock, once; and to the behandlingshistorik of
//    each company where it is an active member. An attempt that the
//    identity's cap refused is no failed sign-in, and writes only a lock of
//    its form.
//    Its application is mcp-client or compatible-client, with the client's
//    clientId and clientName beside it, when the sign-in passed the id of a
//    live authorization request of the client that the browser's login
//    cookie is bound to (authorizationRequestId), and web otherwise
//    (servedRequest, account-events.ts), read in the first transaction. The
//    kind stays apart from the name, which the client or its company chose,
//    so no client's name takes the web app's code. The login challenge keeps
//    the request, so the TOTP step names the client the same way.
// 5. A right password first holds the login it was checked against
//    (access.hold_password_login): the identity, active, with the same
//    two-step choice and the same password hash. A change of the password or
//    of the two-step choice that came while the password was checked, such as
//    changePassword, resetPassword or updateTwoStep, makes it 422
//    sign-in-failed, with nothing opened; one that comes after waits for the
//    hold, and then ends what the step opened. Then it clears its form's
//    count, and gives back its own count of the identity's: the failures by
//    the other form stay, as the identity's cap does. With
//    new_device_90_days, on a device of the person's whose last TOTP step is
//    less than 90 days old, it opens a session at once: the session cookie,
//    and a sign-in in Kontoaktivitet. A device where only BankID or a linked
//    account has signed the person in has no TOTP step, so it asks for one. Otherwise it opens a login challenge for
//    the TOTP step, bound to the browser's device cookie if it has one, and
//    gives the challenge.
//
// An identity that is deleted between the steps gets no challenge and no
// session: the database's functions make them only for an active identity.

import { loginWithPassword, type PasswordSignIn } from "@nortfox/contract";
import type { SignInMethod } from "../../api/context.ts";
import { handleNone, ok, refused, tooManyAttempts, type Answer, type NoneCall } from "../../api/operation.ts";
import { newToken, tokenHash } from "../../auth/tokens.ts";
import { commit, rollBack, type Ending, type Queryable } from "../../db/database.ts";
import type { InstallKey } from "../../auth/install-key.ts";
import { addAccountEvent, addFailedSignIn, asPerson, servedRequest, signInDetails, type AccountEvent, type AccountEventDetails, type ServedRequest } from "./account-events.ts";
import { formSubject, readIdentifier } from "./identifier.ts";
import {
  PASSWORD_CAP,
  PASSWORD_WINDOW_MS,
  clearAttempts,
  countFailure,
  countPasswordIdentity,
  giveBackFailure,
  lockAttempts,
  passwordCapped,
  passwordLockEnd,
  passwordWait,
  type AttemptCounter,
  type Counted,
} from "./limits.ts";
import { CHALLENGE_LIFETIME_MS, PASSWORD_FAILED, deviceHashOf, knownDevice, openSession, signedInCookies, type OpenedSession } from "./sign-in.ts";

/** An identity's login, as access.find_login gives it. */
export interface Login {
  readonly identityId: string;
  readonly twoStep: "new_device_90_days" | "every_login";
  readonly passwordHash: string | undefined;
}

/** The one row of the lookup: the login's columns, all NULL when the identifier names no identity, and always the form. */
type LoginRow = { readonly form: string } & (
  | { readonly identity_id: string; readonly two_step: Login["twoStep"]; readonly password_hash: string | null }
  | { readonly identity_id: null; readonly two_step: null; readonly password_hash: null }
);

/** What the lookup found: the login, or undefined when the identifier names none, and the form that the database matches on. */
export interface Found {
  readonly login: Login | undefined;
  readonly form: string;
}

/**
 * The login of an identifier and its form, in one statement that gives one
 * row for every identifier, so a known and an unknown one cost the same. A
 * deleted identity holds no e-mail address and no personnummer, so no
 * identifier finds it. A recovery code's use looks its identifier up the
 * same way (modules/users/recovery.ts).
 */
export async function findLogin(tx: Queryable, identifier: string): Promise<Found> {
  const found = await tx.query<LoginRow>(
    "SELECT f.identity_id, f.two_step, f.password_hash, access.identifier_form($1) AS form FROM (SELECT) AS one LEFT JOIN access.find_login($1) AS f ON true",
    [identifier],
  );
  // The left join gives one row, whether find_login finds the identity or not.
  const [row] = found.rows as [LoginRow];
  const login = row.identity_id === null ? undefined : { identityId: row.identity_id, twoStep: row.two_step, passwordHash: row.password_hash ?? undefined };
  return { login, form: row.form };
}

/** What a right password opened: a session, or a challenge; or nothing, for an identity no longer active. */
type Opened = OpenedSession | { readonly challenge: string } | undefined;

/**
 * A password attempt, counted and free to run: its login, or none for an
 * identifier that names no identity; the counter of its form after the
 * count, and for an identity the identity's own after the count; and whether
 * the identity was at its cap before it.
 */
export interface PasswordAttempt {
  readonly login: Login | undefined;
  readonly subject: string;
  readonly counted: Counted;
  readonly identityCounted: Counted | undefined;
  readonly capped: boolean;
}

/**
 * Counts a password attempt by `identifier`, as the database finds it, in
 * the transaction `tx`, in this order (steps 1 and 2 above): the login and
 * the form, the form's count, which alone decides the wait, and then the
 * identity's part of it. It gives the attempt, or the seconds it must wait;
 * the caller rolls the count back then. The same statements for a known and
 * an unknown identifier. loginWithPassword counts so, and the first BankID
 * login's password step by its personnummer (bankid-login.ts).
 */
export async function countPasswordAttempt(tx: Queryable, installKey: InstallKey, identifier: string, at: Date): Promise<PasswordAttempt | { readonly wait: number }> {
  const { login, form } = await findLogin(tx, identifier);
  // The form's HMAC is taken for a known identifier too, so both cost the same, and count the same way.
  const subject = formSubject(installKey, form);
  // The form's count alone decides the wait, and names no identity: an attempt that must wait does the same work for every identifier.
  const counts = await countFailure(tx, subject, "password", PASSWORD_WINDOW_MS, at);
  const wait = passwordWait(counts.before, at);
  if (wait !== undefined) {
    return { wait };
  }
  // One statement for a known and an unknown identifier: the identity on the form's counter, and an identity's own count, after the form's.
  const identity = await countPasswordIdentity(tx, subject, login?.identityId, at);
  return { login, subject, counted: counts, identityCounted: identity, capped: passwordCapped(identity?.before, at) };
}

/** The counters an attempt counted in, each by its subject with its count: its form's, and an identity's own. */
function countsOf(attempt: PasswordAttempt): [string, Counted | undefined][] {
  const form: [string, Counted | undefined] = [attempt.subject, attempt.counted];
  return attempt.login === undefined ? [form] : [form, [attempt.login.identityId, attempt.identityCounted]];
}

/**
 * Checks the attempt's password against `stored`, or the dummy hash when
 * it is undefined, or when the identity is at its cap. When the wrapper
 * cannot check it, the attempt gives its counts back, and the error goes on.
 */
export async function checkAttempt(call: NoneCall, attempt: PasswordAttempt, password: string, stored: string | undefined): Promise<boolean> {
  try {
    // An identity at its cap is checked as an unknown identifier is: against the dummy hash.
    return await call.services.passwords.verify(password, attempt.capped ? undefined : stored);
  } catch (error) {
    await call.database.write({ channel: call.channel }, async (tx) => {
      for (const [subject, counted] of countsOf(attempt)) {
        await giveBackFailure(tx, subject, "password", counted);
      }
      return commit(undefined);
    });
    throw error;
  }
}

/**
 * A wrong password of `attempt`, which counted before its check (step 4
 * above): the counter it brought to the cap is locked until its window's
 * hour has passed, and for an identity the failure, `failed`, and the
 * lock are written after the answer. An attempt that the identity's cap
 * refused checked no password of the person's: no failed sign-in, only a
 * lock it reached.
 */
export async function failedAttempt(call: NoneCall, attempt: PasswordAttempt, failed: AccountEventDetails, at: Date): Promise<void> {
  const reached = countsOf(attempt).flatMap(([subject, counted]): [string, AttemptCounter][] => (counted?.after.failures === PASSWORD_CAP ? [[subject, counted.after]] : []));
  const { database, channel, later } = call;
  if (reached.length > 0) {
    await database.write({ channel }, async (tx) => {
      for (const [counter, counted] of reached) {
        await lockAttempts(tx, counter, "password", passwordLockEnd(counted));
      }
      return commit(undefined);
    });
  }
  if (attempt.login !== undefined) {
    const until = Math.max(...reached.map(([, counted]) => passwordLockEnd(counted).getTime()));
    const lock: AccountEvent | undefined = reached.length > 0 ? { kind: "sign-in-locked", details: { step: "password", until: new Date(until).toISOString() } } : undefined;
    const failure = attempt.capped ? undefined : failed;
    if (failure !== undefined || lock !== undefined) {
      addFailedSignIn(later, database, channel, attempt.login.identityId, failure, lock, at);
    }
  }
}

/**
 * A right password's counts, in the transaction that holds the login it was
 * checked against (step 5 above): its form's count is cleared, and of the
 * identity's, this attempt's own is given back, so the other form's failures
 * stay.
 */
export async function rightAttempt(tx: Queryable, attempt: PasswordAttempt & { readonly login: Login }): Promise<void> {
  await clearAttempts(tx, attempt.subject, "password");
  await giveBackFailure(tx, attempt.login.identityId, "password", attempt.identityCounted);
}

export const loginWithPasswordHandler = handleNone(loginWithPassword, async (call, { body }): Promise<Answer<PasswordSignIn>> => {
  const { database, services, channel, request } = call;
  const at = call.now();
  const identifier = readIdentifier(body.identifier, at);
  const method: SignInMethod = identifier.kind === "email" ? "password-email" : "password-personnummer";
  const claim = await database.write({ channel }, async (tx): Promise<Ending<(PasswordAttempt & { readonly served: ServedRequest }) | { readonly wait: number }>> => {
    const attempt = await countPasswordAttempt(tx, services.installKey, identifier.value, at);
    if ("wait" in attempt) {
      return rollBack(attempt);
    }
    return commit({ ...attempt, served: await servedRequest(tx, request, body.authorizationRequestId, at) });
  });
  if ("wait" in claim) {
    return tooManyAttempts(claim.wait);
  }
  const { login, served } = claim;
  const { application } = served;
  const right = await checkAttempt(call, claim, body.password, login?.passwordHash);
  if (!right || login === undefined) {
    // The failure counted before the check. The one that reached a cap locks it.
    await failedAttempt(call, claim, signInDetails(method, undefined, request, "failed", application), at);
    return refused(PASSWORD_FAILED);
  }
  const deviceHash = deviceHashOf(request.device);
  const opened = await database.write(asPerson(login.identityId, channel), async (tx): Promise<Ending<Opened>> => {
    // The login the password was checked against, held: a change of it since the read gets the one answer, and nothing opens.
    // A right password was checked against the identity's own hash, so the hash is there.
    const held = await tx.query<{ held: boolean }>("SELECT access.hold_password_login($1, $2) AS held", [login.twoStep, login.passwordHash]);
    // A SELECT of one function call gives one row.
    if (!(held.rows as [{ readonly held: boolean }])[0].held) {
      return rollBack(undefined);
    }
    // The form's count is cleared; of the identity's, this attempt's own is given back, and the other form's failures stay.
    await rightAttempt(tx, { ...claim, login });
    if (login.twoStep === "new_device_90_days" && deviceHash !== undefined && (await knownDevice(tx, login.identityId, deviceHash, at))) {
      const session = await openSession(tx, { identityId: login.identityId, method, secondStep: "known-device", keptDevice: deviceHash, request }, at);
      if (session === undefined) {
        return rollBack(undefined);
      }
      await addAccountEvent(tx, login.identityId, { kind: "sign-in", details: signInDetails(method, "known-device", request, "succeeded", application) });
      return commit(session);
    }
    const challenge = newToken("challenge");
    const made = await tx.query<{ id: string | null }>("SELECT access.open_challenge($1, $2, $3, $4, $5, $6, $7, $8) AS id", [
      tokenHash(challenge),
      login.identityId,
      method,
      deviceHash ?? null,
      at,
      new Date(at.getTime() + CHALLENGE_LIFETIME_MS),
      served.oauth_request_id,
      served.compatible_request_id,
    ]);
    // A SELECT of one function call gives one row: the challenge's id, or NULL.
    return (made.rows as [{ readonly id: string | null }])[0].id === null ? rollBack(undefined) : commit({ challenge });
  });
  if (opened === undefined) {
    return refused(PASSWORD_FAILED);
  }
  if ("session" in opened) {
    return ok({ outcome: "signed-in" }, signedInCookies(opened));
  }
  return ok({ outcome: "totp-required", challenge: opened.challenge });
});
