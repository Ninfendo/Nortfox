// SPDX-License-Identifier: AGPL-3.0-only

// Apple's client secret (I21; plan 2.17): an ES256 JWT that the server signs
// with the operator's .p8 key, with the key id in its header, and the team
// id, the client id and Apple's audience in its claims, living at most 6
// months. The server signs a new one before the current one ends. The key
// and the ids are made up: a key made for the test, and ids of the form
// Apple gives.

import { generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { APPLE_AUDIENCE, APPLE_SECRET_MARGIN_SECONDS, APPLE_SECRET_MAX_SECONDS, APPLE_SECRET_SECONDS, AppleSecret, signAppleSecret, type AppleKey } from "./oidc-apple-secret.ts";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });

const APPLE: AppleKey = { key: privateKey, keyId: "TESTKEY123", teamId: "TESTTEAM12", clientId: "example.nortfox.signin" };

/** The parts of a JWT: its header and claims as JSON, and whether its signature verifies with the key's public half. */
function readJwt(jwt: string): { readonly header: Record<string, unknown>; readonly claims: Record<string, unknown>; readonly verifies: boolean } {
  const [header = "", claims = "", signature = ""] = jwt.split(".");
  return {
    header: JSON.parse(Buffer.from(header, "base64url").toString("utf8")) as Record<string, unknown>,
    claims: JSON.parse(Buffer.from(claims, "base64url").toString("utf8")) as Record<string, unknown>,
    verifies: verify("sha256", Buffer.from(`${header}.${claims}`, "ascii"), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")),
  };
}

describe("Apple's client secret", () => {
  it("the secret is an ES256 JWT with the key id, the team id, the client id and Apple's audience, living at most 6 months", () => {
    const at = new Date("2090-03-15T10:00:00.000Z");
    const jwt = signAppleSecret(APPLE, at);
    expect(jwt.split(".")).toHaveLength(3);
    const { header, claims, verifies } = readJwt(jwt);
    expect(header).toEqual({ alg: "ES256", kid: "TESTKEY123", typ: "JWT" });
    const iat = at.getTime() / 1000;
    expect(claims).toEqual({ iss: "TESTTEAM12", iat, exp: iat + APPLE_SECRET_SECONDS, aud: "https://appleid.apple.com", sub: "example.nortfox.signin" });
    expect(APPLE_AUDIENCE).toBe("https://appleid.apple.com");
    expect(Number(claims["exp"]) - Number(claims["iat"])).toBeLessThanOrEqual(APPLE_SECRET_MAX_SECONDS);
    expect(APPLE_SECRET_MAX_SECONDS).toBe(15_777_000);
    expect(verifies).toBe(true);
    // Another key's public half does not verify it.
    const other = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey;
    const [head = "", body = "", signature = ""] = jwt.split(".");
    expect(verify("sha256", Buffer.from(`${head}.${body}`, "ascii"), { key: other, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))).toBe(false);
  });

  it("a new one is signed before the old one ends", () => {
    let now = new Date("2090-03-15T10:00:00.000Z");
    const secret = new AppleSecret(APPLE, () => now);
    const first = secret.current();
    const firstExp = Number(readJwt(first).claims["exp"]);
    // While more than the margin is left, the same secret.
    now = new Date((firstExp - APPLE_SECRET_MARGIN_SECONDS) * 1000 - 1000);
    expect(secret.current()).toBe(first);
    // With the margin left, a new one, made now, which ends later; the old one has not ended yet.
    now = new Date((firstExp - APPLE_SECRET_MARGIN_SECONDS) * 1000);
    const second = secret.current();
    expect(second).not.toBe(first);
    expect(now.getTime() / 1000).toBeLessThan(firstExp);
    const { claims, verifies } = readJwt(second);
    expect(verifies).toBe(true);
    expect(claims["iat"]).toBe(now.getTime() / 1000);
    expect(Number(claims["exp"])).toBeGreaterThan(firstExp);
    expect(secret.current()).toBe(second);
  });
});
