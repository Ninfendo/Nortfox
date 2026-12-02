// SPDX-License-Identifier: AGPL-3.0-only

// What the two steps of a password sign-in share (docs/api.md, Signing in):
// the one answer of every failure, the lifetimes, the known device, and the
// opening of a session. Each token is random, goes to the browser in a
// cookie or, for a login challenge, in the answer, and is kept only as its
// hash (auth/tokens.ts).

import { isToken, sessionOf, type Credential, type RequestContext, type SecondStep, type SignInMethod } from "../../api/context.ts";
import type { RuleRefusal } from "../../api/operation.ts";
import { newToken, tokenHash, tokenKind } from "../../auth/tokens.ts";
import type { Queryable } from "../../db/database.ts";

/** The one answer of every failed password step: an unknown identifier, a deleted identity, no password and a wrong password. */
export const PASSWORD_FAILED: RuleRefusal = { code: "sign-in-failed", detail: "The sign-in failed: the identifier or the password is wrong." };

/** The one answer of every failed TOTP step: a wrong code, a code used before, and a challenge that has ended. */
export const CODE_FAILED: RuleRefusal = {
  code: "sign-in-failed",
  detail: "The sign-in failed: the code is wrong, or the sign-in has ended. Start again with the password when it has ended.",
};

/**
 * The refusal of a session from a BankID login, which makes no API token and
 * approves no authorization request (the owner's choice G of 2026-12-01):
 * BankID's rules let its sign-in give out no other credential.
 */
export const BANKID_SESSION_NOT_ALLOWED: RuleRefusal = {
  code: "bankid-session-not-allowed",
  detail: "A session from a BankID login makes no API token and approves no MCP client. Sign in with the password to do it.",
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

/** A device the person knows, inside its 90 days at `at`: its id, or undefined. */
export async function knownDevice(tx: Queryable, identityId: string, deviceHash: Buffer, at: Date): Promise<string | undefined> {
  const found = await tx.query<{ device_id: string; last_totp_at: Date }>("SELECT device_id, last_totp_at FROM access.known_device($1, $2)", [identityId, deviceHash]);
  const [device] = found.rows;
  return device !== undefined && at.getTime() < device.last_totp_at.getTime() + KNOWN_DEVICE_MS ? device.device_id : undefined;
}

/**
 * Ends every other live session of the person who changed their login data,
 * and keeps the session that made the change (open point 19): the password,
 * the TOTP secret or the two-step choice. Each ends with the reason
 * credentials-changed, and its cookie is refused from the next request.
 */
export async function endOtherSessions(tx: Queryable, operationId: string, context: RequestContext, at: Date): Promise<void> {
  const { sessionId } = sessionOf(operationId, context.credential);
  await tx.query("SELECT access.end_other_sessions($1, $2, 'credentials-changed', $3)", [context.personId, sessionId, at]);
}

/**
 * Opens a session of an active identity, after its second step, on its
 * device if any, and gives the session's token, which only the cookie
 * carries; undefined when the identity is no longer active. A BankID
 * sign-in has no second step and no device.
 */
export async function openSession(
  tx: Queryable,
  identityId: string,
  method: SignInMethod,
  secondStep: SecondStep | null,
  deviceId: string | null,
  at: Date,
): Promise<string | undefined> {
  const token = newToken("session");
  const opened = await tx.query<{ id: string | null }>("SELECT access.open_session($1, $2, $3, $4, $5, $6) AS id", [
    tokenHash(token),
    identityId,
    method,
    secondStep,
    deviceId,
    at,
  ]);
  // A SELECT of one function call gives one row: the session's id, or NULL.
  const [row] = opened.rows as [{ readonly id: string | null }];
  return row.id === null ? undefined : token;
}
