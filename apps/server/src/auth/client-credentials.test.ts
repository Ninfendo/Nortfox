// SPDX-License-Identifier: AGPL-3.0-only

// A compatible client's id and secret (slice 2e, Clients 1; plan D17): the
// established lengths, with NortFox's prefix, so a program's fields fit and
// a scrub finds a leaked secret (the owner's choice B of 2026-12-03). The id
// is nfg_ and 8 letters and digits, 12 in all, and the secret nfx_ and 28,
// 32 in all, about 166 bits. Each character is drawn from the 62 letters
// and digits without bias: a random byte of 248 or more is drawn again, so
// each of the 62 is as likely as every other. The code of its login is nfe_
// and 36 hexadecimal digits, 40 in all, 18 random bytes, and its refresh
// token nfh_ and 36.

import { describe, expect, it } from "vitest";
import { ALPHANUMERIC, drawAlphanumeric, newClientId, newClientSecret, newCompatibleCode, newCompatibleRefreshToken } from "./client-credentials.ts";
import { tokenKind } from "./tokens.ts";

describe("a compatible client's id and secret", () => {
  it("are nfg_ and 8 letters and digits, and nfx_ and 28, which no token's form takes", () => {
    for (let count = 0; count < 50; count += 1) {
      const id = newClientId();
      const secret = newClientSecret();
      expect(id).toMatch(/^nfg_[A-Za-z0-9]{8}$/);
      expect(secret).toMatch(/^nfx_[A-Za-z0-9]{28}$/);
      expect(tokenKind(id)).toBeUndefined();
      expect(tokenKind(secret)).toBeUndefined();
    }
  });

  it.each([
    ["a code of nfe_", newCompatibleCode, /^nfe_[0-9a-f]{36}$/],
    ["a refresh token of nfh_", newCompatibleRefreshToken, /^nfh_[0-9a-f]{36}$/],
  ])("have %s and 36 hexadecimal digits in small letters, which no token's form takes, each random", (_what, make, form) => {
    const codes = Array.from({ length: 500 }, make);
    for (const code of codes) {
      expect(code).toMatch(form);
      expect(tokenKind(code)).toBeUndefined();
    }
    expect(new Set(codes).size).toBe(500);
    // Each of the 36 places takes every digit over 500 codes: the chance that one of the 576 pairs never comes up is below 1 in 10^11.
    for (let place = 4; place < 40; place += 1) {
      expect(new Set(codes.map((code) => code.charAt(place))).size, String(place)).toBe(16);
    }
  });

  it("are random: no two are the same", () => {
    expect(new Set(Array.from({ length: 500 }, newClientSecret)).size).toBe(500);
    expect(new Set(Array.from({ length: 500 }, newClientId)).size).toBe(500);
  });

  it("draw every one of the 62 letters and digits, over many draws", () => {
    expect(ALPHANUMERIC).toHaveLength(62);
    expect(new Set(ALPHANUMERIC).size).toBe(62);
    // Without the prefixes, so n, f, g and x count only when they are drawn. 200 secrets draw 5,600
    // characters and 500 ids 4,000: the chance that one of the 62 never comes up is below 1 in 10^25.
    const secrets = new Set(Array.from({ length: 200 }, () => newClientSecret().slice(4)).join(""));
    const ids = new Set(Array.from({ length: 500 }, () => newClientId().slice(4)).join(""));
    for (const character of ALPHANUMERIC) {
      expect(secrets.has(character), `${character} in a secret`).toBe(true);
      expect(ids.has(character), `${character} in an id`).toBe(true);
    }
  });

  it("draw each character as likely as every other: a byte of 248 or more is drawn again", () => {
    // 248 is the largest multiple of 62 that a byte holds; 0 to 247 map onto the 62 four times each.
    const bytes = [0, 61, 62, 247, 248, 255, 123];
    let at = 0;
    const random = (size: number): Buffer => {
      const chunk = Buffer.from(Array.from({ length: size }, () => bytes[at++ % bytes.length] ?? 0));
      return chunk;
    };
    expect(drawAlphanumeric(5, random)).toBe([0, 61, 0, 61, 123 % 62].map((index) => ALPHANUMERIC[index]).join(""));
    // A byte of 248 to 255 is never used: the next byte below 248 is.
    for (let byte = 248; byte < 256; byte += 1) {
      expect(drawAlphanumeric(1, () => Buffer.from([byte, 5])), String(byte)).toBe(ALPHANUMERIC[5]);
    }
    // Every byte below 248 is used, and each character comes from exactly four of them.
    const counts = new Map<string, number>();
    for (let byte = 0; byte < 248; byte += 1) {
      const drawn = drawAlphanumeric(1, () => Buffer.from([byte]));
      counts.set(drawn, (counts.get(drawn) ?? 0) + 1);
    }
    expect(counts.size).toBe(62);
    expect([...counts.values()].every((count) => count === 4)).toBe(true);
  });
});
