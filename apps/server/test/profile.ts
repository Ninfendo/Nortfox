// SPDX-License-Identifier: AGPL-3.0-only

// The person's own login data as the tests change it (docs/api.md, The
// profile): each operation as the web app sends it, with the browser's
// session cookie and an idempotency key, and the codes the person gets: the
// code of a new personal e-mail address, from the fake mail sink, and a code
// of a new TOTP secret, from the otpauth URI of its enrolment. A signed-out
// person's operations, Glömt ditt lösenord? and Återställning, go as the web
// app sends them from the install's own site, with no key. Every value is
// made up.

import { base32Decode, totpCode } from "../src/auth/totp.ts";
import { jsonOf, postAsBrowser, writeAs, type Browser, type SignInApp } from "./sign-in.ts";

/** The ids of the operations that change the person's login data, deleteMe, the two of a BankID verification and the link and unlink of an OIDC account among them, in the registry's order. */
export const LOGIN_DATA_OPERATIONS = [
  "updateMe",
  "confirmPersonalEmail",
  "addPersonalIdentityNumber",
  "changePassword",
  "enrolTotp",
  "confirmTotp",
  "updateTwoStep",
  "createRecoveryCode",
  "deleteMe",
  "startBankIdVerification",
  "collectBankIdVerification",
  "linkOidc",
  "unlinkOidc",
] as const;

/** The key of a write, when the test gives one. */
function keyed(key: string | undefined): { readonly key?: string } {
  return key === undefined ? {} : { key };
}

/** The calls of the person's own login data, as the web app sends them with the browser's session. */
export const profile = {
  updateMe: (server: SignInApp, session: string, body: unknown, key?: string): Promise<Response> => writeAs(server, session, "PATCH", "/v1/me", body, keyed(key)),
  confirmPersonalEmail: (server: SignInApp, session: string, code: string, key?: string): Promise<Response> =>
    writeAs(server, session, "POST", "/v1/me/email/confirm", { code }, keyed(key)),
  addPersonalIdentityNumber: (server: SignInApp, session: string, body: unknown, key?: string): Promise<Response> =>
    writeAs(server, session, "POST", "/v1/me/personal-identity-number", body, keyed(key)),
  changePassword: (server: SignInApp, session: string, body: unknown, key?: string): Promise<Response> => writeAs(server, session, "POST", "/v1/me/password", body, keyed(key)),
  enrolTotp: (server: SignInApp, session: string, body: unknown, key?: string): Promise<Response> => writeAs(server, session, "POST", "/v1/me/totp", body, keyed(key)),
  confirmTotp: (server: SignInApp, session: string, code: string, key?: string): Promise<Response> => writeAs(server, session, "POST", "/v1/me/totp/confirm", { code }, keyed(key)),
  updateTwoStep: (server: SignInApp, session: string, body: unknown, key?: string): Promise<Response> => writeAs(server, session, "PUT", "/v1/me/two-step", body, keyed(key)),
  createRecoveryCode: (server: SignInApp, session: string, body: unknown, key?: string): Promise<Response> =>
    writeAs(server, session, "POST", "/v1/me/recovery-code", body, keyed(key)),
  deleteMe: (server: SignInApp, session: string, body: unknown, key?: string): Promise<Response> => writeAs(server, session, "DELETE", "/v1/me", body, keyed(key)),
} as const;

/** The calls of a signed-out person, as the web app sends them from the install's own site: Glömt ditt lösenord? and Återställning. */
export const signedOut = {
  requestPasswordReset: (server: SignInApp, email: string, browser: Browser = {}): Promise<Response> => postAsBrowser(server, "/v1/auth/password/forgot", { email }, browser),
  resetPassword: (server: SignInApp, token: string, newPassword: string, browser: Browser = {}): Promise<Response> =>
    postAsBrowser(server, "/v1/auth/password/reset", { token, newPassword }, browser),
  useRecoveryCode: (server: SignInApp, body: unknown, browser: Browser = {}): Promise<Response> => postAsBrowser(server, "/v1/auth/recovery", body, browser),
} as const;

/** The verification of a change: the person's password. */
export function verification(password: string): { readonly verification: { readonly password: string } } {
  return { verification: { password } };
}

/** The secret of an otpauth URI, in its bytes. */
export function secretOfUri(uri: string): Buffer {
  const secret = /[?&]secret=([A-Z2-7]+)/.exec(uri)?.[1];
  const bytes = secret === undefined ? undefined : base32Decode(secret);
  if (bytes === undefined) {
    throw new Error("The otpauth URI holds no secret.");
  }
  return bytes;
}

/** Enrols a new TOTP secret with enrolTotp, verified with `password`, and gives the secret, as the person's authenticator app reads it. */
export async function enrolNewTotp(server: SignInApp, session: string, password: string): Promise<Buffer> {
  const enrolment = await jsonOf<{ otpauthUri: string }>(await profile.enrolTotp(server, session, verification(password)), 201);
  return secretOfUri(enrolment.otpauthUri);
}

/** The code of a TOTP secret at the server's time. */
export function codeAt(server: SignInApp, secret: Buffer): string {
  return totpCode(secret, server.clock.now());
}

/** Opens a change of the personal e-mail address to `email` with updateMe, verified with `password`, and gives the code that the mail to `email` holds. */
export async function openEmailChange(server: SignInApp, session: string, password: string, email: string): Promise<string> {
  await jsonOf(await profile.updateMe(server, session, { email, ...verification(password) }));
  return server.mail.emailCodeTo(email);
}

/** Makes a recovery code with createRecoveryCode, verified with `password`, and gives it as the answer shows it, once. */
export async function makeRecoveryCode(server: SignInApp, session: string, password: string): Promise<string> {
  return (await jsonOf<{ code: string }>(await profile.createRecoveryCode(server, session, verification(password)), 201)).code;
}

/** Asks for a password reset link for `email`, waits for the work after the answer, and gives the token of the link that the mail to `to` holds. */
export async function resetTokenFor(server: SignInApp, email: string, to: string = email): Promise<string> {
  const answer = await signedOut.requestPasswordReset(server, email);
  if (answer.status !== 202) {
    throw new Error(`requestPasswordReset answered ${String(answer.status)}: ${await answer.text()}`);
  }
  await server.app.afterAnswer.idle();
  return server.mail.resetTokenTo(to);
}
