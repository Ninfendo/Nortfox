// SPDX-License-Identifier: AGPL-3.0-only

// PKCE (RFC 7636), with S256 only (issue 12, OAuth for MCP clients 3). The
// client makes a verifier, 43 to 128 unreserved characters, and sends its
// challenge, BASE64URL(SHA256(verifier)) without padding, with the
// authorization request. At the token endpoint it sends the verifier, and the
// code works only when the verifier's challenge is the request's. The
// database compares the two challenges (access.redeem_oauth_code), so the
// server never keeps a verifier.

import { createHash } from "node:crypto";

/** A verifier: 43 to 128 of RFC 3986's unreserved characters (RFC 7636, 4.1). */
const VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;

/** An S256 challenge: the base64url of 32 bytes, without padding, 43 characters. */
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

/** The S256 challenge of a verifier: BASE64URL(SHA256(ASCII(verifier))) (RFC 7636, 4.2). */
export function s256Challenge(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

/** Whether a text is a verifier in RFC 7636's form. */
export function isVerifier(text: string): boolean {
  return VERIFIER.test(text);
}

/** Whether a text is an S256 challenge in its form. */
export function isChallenge(text: string): boolean {
  return CHALLENGE.test(text);
}
