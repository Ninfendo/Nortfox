// SPDX-License-Identifier: AGPL-3.0-only

// The answers of the token step and of the revoke endpoint (plan 2.14, 2.16,
// D36, D54). A program reads them, so each is the established one byte for
// byte where that is known: the status, the body {"error",
// "error_description"} in that order, and the content type seen for its
// case. The established system sends some refusals as text/html and others
// as text/plain. Two rules hold for the rest: an answer that borrows a seen
// text takes the type of the answer it borrows from, and one that repeats
// what the program sent, or holds a text of NortFox's own, is text/plain, so
// no page on the install's own origin ever shows a sent value (D20). No
// refusal names a challenge in WWW-Authenticate, and no answer has a CORS
// header. mount.ts adds Cache-Control: no-store to each.

import { wireText } from "../wire/json.ts";
import { MAX_PARAMETERS, type FormFault } from "./form.ts";
import { REFUSALS } from "./refusals.ts";

/** The content types seen, byte for byte: a refusal shown as a page, and one that is not. */
const HTML = "text/html; charset=UTF-8";
const PLAIN = "text/plain;charset=UTF-8";

/** The established texts, byte for byte. */
const INVALID_CLIENT = "The client credentials are invalid";
const INVALID_CODE = "Authorization code doesn't exist or is invalid for the client";
const INVALID_REFRESH_TOKEN = "Invalid refresh token";
const UNKNOWN_TENANT = "Tenant does not exist.";

/** NortFox's own texts of a request that is not well formed, where the established answer is not known. docs/api.md lists each. */
export const FORM_REFUSALS = {
  cut: "The body ended before its end.",
  "not-a-form": "The body must be a form, application/x-www-form-urlencoded.",
  "too-many": `The form holds more than ${String(MAX_PARAMETERS)} parameters.`,
  "no-text": "The form must be text in UTF-8, without U+0000.",
  repeated: "A parameter is given more than once.",
  grantTypeMissing: "grant_type is required: authorization_code, refresh_token or client_credentials.",
  codeMissing: "code is required.",
  refreshTokenMissing: "refresh_token is required.",
  verifierUnasked: "code_verifier was sent, but the authorization request had no code_challenge.",
} as const satisfies Readonly<Record<FormFault, string> & Record<string, string>>;

function refusal(error: string, description: string, type: typeof HTML | typeof PLAIN, status = 400): Response {
  return new Response(wireText({ error, error_description: description }), { status, headers: { "Content-Type": type } });
}

/** The client did not prove itself: one answer for every way it can fail. */
export function invalidClient(): Response {
  return refusal("invalid_client", INVALID_CLIENT, HTML);
}

/** The request is not well formed. */
export function invalidRequest(fault: keyof typeof FORM_REFUSALS): Response {
  return refusal("invalid_request", FORM_REFUSALS[fault], PLAIN);
}

/** A code that names nothing, or that this request may not use. */
export function invalidCode(): Response {
  return refusal("invalid_grant", INVALID_CODE, PLAIN);
}

/** A code that was used before. */
export function usedCode(): Response {
  return refusal("invalid_grant", INVALID_CODE, HTML);
}

/** A refresh token that names nothing, or that this client may not use now. */
export function invalidRefreshToken(): Response {
  return refusal("invalid_grant", INVALID_REFRESH_TOKEN, HTML);
}

/** A tenant id that gives the client's own credentials nothing, 403: one answer for every one, so it never tells whether a company exists. */
export function unknownTenant(): Response {
  return refusal("invalid_request", UNKNOWN_TENANT, PLAIN, 403);
}

/** A scope that the service account does not have. The established answer is not known, so it is the authorization step's text of such a scope, with RFC 6749's code. */
export function invalidScope(): Response {
  return refusal("invalid_scope", REFUSALS.scopeUnsupported, PLAIN);
}

/** A grant type that the token step does not have. The text repeats what was sent, so it is never a page. */
export function unsupportedGrantType(sent: string): Response {
  return refusal("unsupported_grant_type", `Grant type "${sent}" not supported`, PLAIN);
}

/** A body past 1 MiB (D54): no body back. */
export function tooLarge(): Response {
  return new Response(null, { status: 413 });
}

/** What a good grant gives. */
export interface GivenTokens {
  readonly accessToken: string;
  readonly expiresIn: number;
  readonly scopes: readonly string[];
  /** A code and a refresh token give one, and a client's own credentials none. */
  readonly refreshToken?: string;
}

/** The good answer, its keys in the established order. Without a refresh token, its key is left out. */
export function tokensAnswer(given: GivenTokens): Response {
  const body = {
    access_token: given.accessToken,
    expires_in: given.expiresIn,
    token_type: "bearer",
    scope: given.scopes.join(" "),
    refresh_token: given.refreshToken,
  };
  return new Response(wireText(body), { status: 200, headers: { "Content-Type": "application/json", Pragma: "no-cache" } });
}

/** The one good answer of the revoke endpoint (D37), whatever the token was: a fixed text, so it may be a page. */
export function revokedAnswer(): Response {
  return new Response(wireText({ revoked: true }), { status: 200, headers: { "Content-Type": HTML } });
}
