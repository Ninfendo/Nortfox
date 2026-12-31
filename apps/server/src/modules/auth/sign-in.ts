// SPDX-License-Identifier: AGPL-3.0-only

// What the sign-ins share (docs/api.md, Signing in): the one answer of every
// failure of a password's two steps, the lifetimes, the known device, and the
// opening of a session on the device that the sign-in is on, whatever way the
// person signs in. Each token is random, goes to the browser in a cookie or,
// for a login challenge, in the answer, and is kept only as its hash
// (auth/tokens.ts).

import { isToken, sessionOf, type Credential, type PersonContext, type SecondStep, type SignInMethod } from "../../api/context.ts";
import type { RequestFacts, RuleRefusal } from "../../api/operation.ts";
import type { CookieEffect } from "../../auth/cookies.ts";
import { UNKNOWN_DEVICE, type DeviceKind } from "../../auth/device-kind.ts";
import { newToken, tokenHash, tokenKind } from "../../auth/tokens.ts";
import type { Queryable } from "../../db/database.ts";
import { message } from "@nortfox/i18n";

/** The one answer of every failed password step: an unknown identifier, a deleted identity, no password and a wrong password. */
export const PASSWORD_FAILED: RuleRefusal = { code: "sign-in-failed", detail: message("problem.sign-in-failed") };

/** The one answer of every failed TOTP step: a wrong code, a code used before, and a challenge that has ended. */
export const CODE_FAILED: RuleRefusal = {
  code: "sign-in-failed",
  detail: message("problem.sign-in-failed.code"),
};

/**
 * The refusal of a session from a BankID login, which makes no API token and
 * approves no authorization request (the owner's choice G of 2026-12-01):
 * BankID's rules let its sign-in give out no other credential.
 */
export const BANKID_SESSION_NOT_ALLOWED: RuleRefusal = {
  code: "bankid-session-not-allowed",
  detail: message("problem.bankid-session-not-allowed"),
};

/** Whether a credential is a browser session from a BankID login. */
export function fromBankIdLogin(credential: Credential): boolean {
  return !isToken(credential) && credential.method === "bankid";
}

/** A login challenge works this long, as long as the established system's codes work (choice 3). */
export const CHALLENGE_LIFETIME_MS = 20 * 60 * 1000;

/** A device counts as known this long after its last TOTP step (issue 12, behaviour 4). */
export const KNOWN_DEVICE_MS = 90 * 24 * 60 * 60 * 1000;

/** The hash of the browser's device cookie, when it holds a device's token. */
export function deviceHashOf(device: string | undefined): Buffer | undefined {
  return device !== undefined && tokenKind(device) === "device" ? tokenHash(device) : undefined;
}

/**
 * When a code of the person last passed on the device with this token's hash,
 * at any age. Undefined when the person has no such device, and when no code
 * of theirs has passed on it: a BankID sign-in or a linked account made it,
 * and NortFox never gave that token to this person at a code. So a token that
 * somebody else put in the browser never skips a code. The device's row is
 * held until the transaction ends, so its removal waits for the sign-in.
 */
export async function lastCodeOn(tx: Queryable, identityId: string, deviceHash: Buffer): Promise<Date | undefined> {
  const found = await tx.query<{ last_totp_at: Date | null }>("SELECT last_totp_at FROM access.known_device($1, $2)", [identityId, deviceHash]);
  return found.rows[0]?.last_totp_at ?? undefined;
}

/** Whether a password alone signs the person in on this device at `at`: a code of theirs passed on it less than 90 days before. */
export async function knownDevice(tx: Queryable, identityId: string, deviceHash: Buffer, at: Date): Promise<boolean> {
  const last = await lastCodeOn(tx, identityId, deviceHash);
  return last !== undefined && at.getTime() < last.getTime() + KNOWN_DEVICE_MS;
}

/**
 * Ends every other live session of the person who changed their login data,
 * and keeps the session that made the change (open point 19): the password,
 * the TOTP secret or the two-step choice. Each ends with the reason
 * credentials-changed, and its cookie is refused from the next request.
 */
export async function endOtherSessions(tx: Queryable, operationId: string, context: PersonContext, at: Date): Promise<void> {
  const { sessionId } = sessionOf(operationId, context.credential);
  await tx.query("SELECT access.end_other_sessions($1, $2, 'credentials-changed', $3)", [context.personId, sessionId, at]);
}

/** A sign-in whose every check has passed. */
export interface PassedSignIn {
  readonly identityId: string;
  readonly method: SignInMethod;
  /** The second step, or null for BankID and a linked account, which ask for none. */
  readonly secondStep: SecondStep | null;
  /**
   * The hash of the device token that the sign-in keeps, with the browser's
   * cookie as it is. Undefined for a new device with a new token, whose
   * cookie the answer sets. A password's sign-in keeps only a device where a
   * code of the person has passed; BankID and a linked account keep whatever
   * device token the browser holds, since another person may have their 90
   * days on it: the person then gets a row of their own for the same token.
   */
  readonly keptDevice: Buffer | undefined;
  /** The request that ends the sign-in, whose User-Agent header tells of the device. */
  readonly request: RequestFacts;
}

/** What a sign-in opened: its session, on its device. */
export interface OpenedSession {
  /** The session's token, which only its cookie carries. */
  readonly session: string;
  /** The browser and the platform of the device when this sign-in made it: the person had none with this token before. Undefined for a device that the person had. */
  readonly newDevice: DeviceKind | undefined;
  /** The new device's token, which only its cookie carries; undefined when the browser keeps the cookie that it holds. */
  readonly deviceToken: string | undefined;
}

/** The device token that a sign-in keeps, by its hash, or a new one. */
function deviceTokenOf(kept: Buffer | undefined): { readonly hash: Buffer; readonly token: string | undefined } {
  if (kept !== undefined) {
    return { hash: kept, token: undefined };
  }
  const token = newToken("device");
  return { hash: tokenHash(token), token };
}

/**
 * Opens a session of an active identity on the device that the sign-in is
 * on, the one way that a session opens. The device is made when the person
 * has none with this token, and gets the browser and the platform, as two
 * codes, and the time of its last use; only a right code sets or moves the
 * time of the last code. A sign-in with a linked account that is away at its
 * provider in the same browser is told of a new cookie, since its return
 * cannot see it (oidc-login.ts). Undefined, with nothing opened, when the
 * identity is no longer active: the caller then rolls back.
 */
export async function openSession(tx: Queryable, { identityId, method, secondStep, keptDevice, request }: PassedSignIn, at: Date): Promise<OpenedSession | undefined> {
  const device = deviceTokenOf(keptDevice);
  const kind = request.deviceKind ?? UNKNOWN_DEVICE;
  const remembered = await tx.query<{ device_id: string; made: boolean }>("SELECT device_id, made FROM access.remember_device($1, $2, $3, $4, $5, $6)", [
    identityId,
    device.hash,
    kind.browser,
    kind.platform,
    secondStep === "totp",
    at,
  ]);
  const [row] = remembered.rows;
  if (row === undefined) {
    return undefined;
  }
  const token = newToken("session");
  const opened = await tx.query<{ id: string | null }>("SELECT access.open_session($1, $2, $3, $4, $5, $6) AS id", [
    tokenHash(token),
    identityId,
    method,
    secondStep,
    row.device_id,
    at,
  ]);
  // A SELECT of one function call gives one row: the session's id, or NULL.
  const [session] = opened.rows as [{ readonly id: string | null }];
  if (session.id === null) {
    return undefined;
  }
  if (device.token !== undefined && request.login !== undefined) {
    await tx.query("SELECT access.keep_oidc_device($1, $2, $3)", [tokenHash(request.login), device.hash, at]);
  }
  return { session: token, newDevice: row.made ? kind : undefined, deviceToken: device.token };
}

/** The cookies of an opened session: the session's, and a new device's. */
export function signedInCookies({ session, deviceToken }: OpenedSession): CookieEffect[] {
  return [{ kind: "set-session", token: session }, ...(deviceToken === undefined ? [] : [{ kind: "set-device", token: deviceToken } as const])];
}
