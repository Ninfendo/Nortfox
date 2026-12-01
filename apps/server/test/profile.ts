// SPDX-License-Identifier: AGPL-3.0-only

// The person's own login data as the tests change it (docs/api.md, The
// profile): each operation as the web app sends it, with the browser's
// session cookie and an idempotency key, and the codes the person gets: the
// code of a new personal e-mail address, from the fake mail sink, and a code
// of a new TOTP secret, from the otpauth URI of its enrolment. Every value
// is made up.

import { base32Decode, totpCode } from "../src/auth/totp.ts";
import { jsonOf, writeAs, type SignInApp } from "./sign-in.ts";

/** The ids of the operations that change the person's login data in part 6, in the registry's order. */
export const LOGIN_DATA_OPERATIONS = ["updateMe", "confirmPersonalEmail", "addPersonalIdentityNumber", "changePassword", "enrolTotp", "confirmTotp", "updateTwoStep"] as const;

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
