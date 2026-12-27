// SPDX-License-Identifier: AGPL-3.0-only

// A compatible client's id and secret, and the code and the refresh token of
// its login (slice 2e, Clients 1; plan D17). They keep the established
// lengths, so a program's fields fit, with NortFox's prefix, so Caddy's log
// filter, report() and the test scans find a leaked secret (the owner's
// choice B of 2026-12-03): the id is nfg_ and 8 letters and digits, 12
// characters in all, and public; the secret is nfx_ and 28, 32 in all, about
// 166 bits, kept only as the SHA-256 of the whole string (tokenHash,
// tokens.ts). A code is nfe_ and 36 hexadecimal digits, 40 in all and 144
// bits, and a refresh token nfh_ and 36, kept the same way. None has a
// token's form of 43 characters, so they are drawn here, beside newToken: the
// id and the secret from the 62 letters and digits without bias, and the code
// and the refresh token from the 16 digits of their bytes. The access token
// is a JWT (modules/compatible-api/login/jwt.ts).

import { randomBytes } from "node:crypto";

/** The letters and digits a client's id and secret are drawn from. */
export const ALPHANUMERIC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** The largest multiple of 62 that a byte holds: a byte below it maps onto the 62 four times each, and one at or above it is drawn again. */
const UNBIASED_BELOW = 248;

/** `length` letters and digits, each from a random byte below 248, so each of the 62 is as likely as every other. */
export function drawAlphanumeric(length: number, random: (size: number) => Buffer = randomBytes): string {
  let drawn = "";
  while (drawn.length < length) {
    for (const byte of random(length - drawn.length + 2)) {
      if (byte < UNBIASED_BELOW && drawn.length < length) {
        drawn += ALPHANUMERIC.charAt(byte % ALPHANUMERIC.length);
      }
    }
  }
  return drawn;
}

/** A new client id: nfg_ and 8 letters and digits. It is public. */
export function newClientId(): string {
  return `nfg_${drawAlphanumeric(8)}`;
}

/** A new client secret: nfx_ and 28 letters and digits. */
export function newClientSecret(): string {
  return `nfx_${drawAlphanumeric(28)}`;
}

/** 18 random bytes, 144 bits, as 36 hexadecimal digits in small letters. */
function drawHexadecimal(): string {
  return randomBytes(18).toString("hex");
}

/** A new code of a compatible client's login: nfe_ and 36 hexadecimal digits. */
export function newCompatibleCode(): string {
  return `nfe_${drawHexadecimal()}`;
}

/** A new refresh token of a compatible client's login: nfh_ and 36 hexadecimal digits. */
export function newCompatibleRefreshToken(): string {
  return `nfh_${drawHexadecimal()}`;
}
