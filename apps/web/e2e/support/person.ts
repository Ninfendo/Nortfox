// SPDX-License-Identifier: AGPL-3.0-only

// The made-up person that the compose test set up (deploy/compose-test/
// mcp-login.ts), from the file that run.sh names in NORTFOX_E2E_PERSON: the
// e-mail address, the password, the TOTP secret and the step of the last
// code that a sign-in of this person used. mcp-login.ts writes the file
// first; the suite's global setup (global-setup.ts) and people.ts's
// remember write it again after each sign-in of theirs with a code. And
// the six digits of that secret (RFC 6238), as the person's authenticator
// app gives them. The server takes each step of a secret once, so a
// sign-in takes a step that no sign-in has used (people.ts, freshCode).

import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";

export interface Person {
  readonly email: string;
  readonly password: string;
  /** The TOTP secret, in base32, as the setup's otpauth URI held it. */
  readonly totpSecret: string;
  /** The 30-second step of the last code that a sign-in of this person used: mcp-login.ts's, then the global setup's, then people.ts's remember. */
  readonly totpStepUsed: number;
}

/** The person of the compose test. */
export function person(): Person {
  const file = process.env["NORTFOX_E2E_PERSON"];
  if (file === undefined || file === "") {
    throw new Error("NORTFOX_E2E_PERSON is not set. The compose test sets it: pnpm compose:test runs the browser suite.");
  }
  return JSON.parse(readFileSync(file, "utf8")) as Person;
}

/** The bytes of a base32 text (RFC 4648). */
function base32Bytes(text: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const char of text.replace(/=+$/, "").toUpperCase()) {
    const digit = alphabet.indexOf(char);
    if (digit < 0) {
      throw new Error("The TOTP secret is not base32.");
    }
    bits += digit.toString(2).padStart(5, "0");
  }
  const bytes = bits.match(/.{8}/g) ?? [];
  return Buffer.from(bytes.map((byte) => Number.parseInt(byte, 2)));
}

/** The 30-second step of a time (RFC 6238). */
export const totpStep = (at: number): number => Math.floor(at / 30_000);

/** The six digits of a TOTP secret at a step: HMAC-SHA1 over the step. */
export function totpCodeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", base32Bytes(secret)).update(counter).digest();
  const offset = (mac.at(-1) ?? 0) & 0x0f;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
