// SPDX-License-Identifier: AGPL-3.0-only

// Apple's client secret (plan 2.17; the owner's choice S of 2026-12-01).
// Apple takes no fixed client secret: the client sends a JWT that it signs
// with the operator's private key, the .p8 file that Apple gives, with
// ES256. Its header names the key id (kid), and its claims are the team id
// (iss), when it was made (iat), when it ends (exp), Apple's audience
// https://appleid.apple.com (aud) and the client id, the Services ID (sub).
// Apple takes one that lives at most 15,777,000 seconds, 6 months.
//
// The server signs it with node:crypto, keeps it only in memory, and signs
// a new one before the current one ends: each secret lives one day, and a
// new one is signed once less than an hour of it is left. So no secret
// outlives a day, nothing of it is kept on disk or in the database, and a
// token request never sends one that is about to end.

import { sign, type KeyObject } from "node:crypto";

/** Apple's audience of the client secret. */
export const APPLE_AUDIENCE = "https://appleid.apple.com";

/** The longest life that Apple takes for a client secret, in seconds: 6 months. */
export const APPLE_SECRET_MAX_SECONDS = 15_777_000;

/** The life of each client secret that the server signs, in seconds: one day. */
export const APPLE_SECRET_SECONDS = 24 * 60 * 60;

/** How long before its end a secret is signed anew, in seconds: one hour. */
export const APPLE_SECRET_MARGIN_SECONDS = 60 * 60;

/** What Apple's client secret is signed with: the operator's key, by its id, of the team, for the client. */
export interface AppleKey {
  /** The private key of the .p8 file: an EC key on P-256. */
  readonly key: KeyObject;
  /** The key's id, which Apple gave with the file. */
  readonly keyId: string;
  /** The team's id. */
  readonly teamId: string;
  /** The client id: the Services ID. */
  readonly clientId: string;
}

function base64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

/** A client secret for Apple, made at `at`: an ES256 JWT that lives APPLE_SECRET_SECONDS. */
export function signAppleSecret(apple: AppleKey, at: Date): string {
  const iat = Math.floor(at.getTime() / 1000);
  const header = base64url({ alg: "ES256", kid: apple.keyId, typ: "JWT" });
  const claims = base64url({ iss: apple.teamId, iat, exp: iat + APPLE_SECRET_SECONDS, aud: APPLE_AUDIENCE, sub: apple.clientId });
  const input = `${header}.${claims}`;
  // JWS takes an ECDSA signature as r and s side by side (RFC 7518, 3.4), not in DER.
  const signature = sign("sha256", Buffer.from(input, "ascii"), { key: apple.key, dsaEncoding: "ieee-p1363" });
  return `${input}.${signature.toString("base64url")}`;
}

/** Apple's client secret of the moment: signed when first asked for, and again once less than the margin of it is left. */
export class AppleSecret {
  readonly #apple: AppleKey;
  readonly #now: () => Date;
  #secret: { readonly jwt: string; readonly renewAt: number } | undefined;

  constructor(apple: AppleKey, now: () => Date) {
    this.#apple = apple;
    this.#now = now;
  }

  /** The client secret to send now. */
  current(): string {
    const at = this.#now();
    if (this.#secret === undefined || at.getTime() >= this.#secret.renewAt) {
      const jwt = signAppleSecret(this.#apple, at);
      const renewAt = (Math.floor(at.getTime() / 1000) + APPLE_SECRET_SECONDS - APPLE_SECRET_MARGIN_SECONDS) * 1000;
      this.#secret = { jwt, renewAt };
    }
    return this.#secret.jwt;
  }
}
