// SPDX-License-Identifier: AGPL-3.0-only

// What the compose test's logins share (mcp-login.ts, compatible-login.ts):
// their settings, their checks and what they print, the five browser
// headers, the person's browser, played by the script, and the six digits
// of the person's TOTP secret.

import { createHmac } from "node:crypto";
import type { FetchFunction } from "@nortfox/client";

/** A setting that run.sh gives a script. */
export function setting(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") {
    throw new Error(`${name} is not set. run.sh sets it.`);
  }
  return value;
}

export function check(ok: boolean, problem: string): asserts ok {
  if (!ok) {
    throw new Error(`compose-test: ${problem}`);
  }
}

export function passed(what: string): void {
  console.log(`compose-test: ok, ${what}`);
}

/** The headers that Caddy sets on every answer over HTTPS (deploy/caddy/Caddyfile; scripts/guards/deploy.ts). */
export const BROWSER_HEADERS: readonly (readonly [string, string])[] = [
  ["Strict-Transport-Security", "max-age=31536000"],
  [
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  ],
  ["X-Frame-Options", "DENY"],
  ["Referrer-Policy", "no-referrer"],
  ["X-Content-Type-Options", "nosniff"],
];

/** Fails unless the answer to `path` carries each of the five headers once, with its value. */
export function expectBrowserHeaders(answer: Response, path: string): void {
  for (const [name, value] of BROWSER_HEADERS) {
    const found = answer.headers.get(name);
    check(found === value, `${path} answers ${name}: ${found ?? "nothing"}, not ${value}.`);
  }
}

/**
 * The person's browser, on a page of the install at `origin`: it keeps the
 * cookies that the install sets and sends them back, sends the page's origin
 * with every request that is not a GET, as a browser does, and follows no
 * redirect by itself.
 */
export class Browser {
  readonly cookies = new Map<string, string>();
  readonly #origin: string;

  constructor(origin: string) {
    this.#origin = origin;
  }

  readonly fetch: FetchFunction = async (input, init) => {
    const headers = new Headers(init.headers);
    if (this.cookies.size > 0) {
      headers.set("cookie", [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "));
    }
    if (init.method !== undefined && init.method !== "GET" && init.method !== "HEAD") {
      headers.set("origin", this.#origin);
    }
    const answer = await fetch(input, { ...init, headers, redirect: "manual" });
    for (const line of answer.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const name = pair.slice(0, pair.indexOf("=")).trim();
      const value = pair.slice(pair.indexOf("=") + 1).trim();
      if (value === "" || /;\s*max-age=0(?:;|$)/i.test(line)) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
    return answer;
  };
}

/** The made-up person that mcp-login.ts sets up, as the file that run.sh names in NORTFOX_E2E_PERSON holds it, for the logins that come after: the server takes each step of a TOTP secret once, so the file names the last one used. */
export interface Person {
  readonly email: string;
  readonly password: string;
  readonly totpSecret: string;
  readonly totpStepUsed: number;
}

/** The bytes of a base32 text (RFC 4648), as the otpauth URI holds the TOTP secret. */
function base32Bytes(text: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of text.replace(/=+$/, "").toUpperCase()) {
    const digit = alphabet.indexOf(char);
    check(digit >= 0, `the TOTP secret holds ${char}, which is no base32 digit.`);
    value = (value << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 0xff);
      value &= (1 << bits) - 1;
    }
  }
  return Buffer.from(bytes);
}

/** The 30-second step of a time (RFC 6238). */
export function totpStep(at: number): number {
  return Math.floor(at / 30_000);
}

/** The six digits of a TOTP secret at a step (RFC 6238): HMAC-SHA1 over the step. */
export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", base32Bytes(secret)).update(counter).digest();
  const offset = mac.readUInt8(mac.length - 1) & 0x0f;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
