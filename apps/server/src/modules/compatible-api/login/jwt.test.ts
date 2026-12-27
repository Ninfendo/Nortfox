// SPDX-License-Identifier: AGPL-3.0-only

// The compatible access token (slice 2e; decision 8; plan D18; P9's half): a
// JWT with the established token's header and claims, each name in its place
// and of its type, signed with RS256 by a key that the process makes and
// keeps in memory. The payload is read here without its signature, as a
// program that takes the company's number from it does. The server itself
// reads neither: it looks the token up by its hash (tokens.db.test.ts).

import { createPublicKey, verify } from "node:crypto";
import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { tokenHash, tokenKind } from "../../../auth/tokens.ts";
import { isAccessTokenForm, newSigningKey, signAccessToken, type AccessTokenFacts } from "./jwt.ts";

/** What a token says, made up: a person's number, a company's, a client and its scopes. */
const FACTS: AccessTokenFacts = {
  userNumber: 7,
  databaseNumber: 100001,
  clientId: "nfg_AbCd1234",
  scopes: ["bookkeeping", "companyinformation"],
  at: new Date("2090-03-15T10:00:00.750Z"),
};

/** The three parts of a token: the text of its header and of its claims, and its signature. */
function partsOf(token: string): { readonly header: string; readonly claims: string; readonly signed: string; readonly signature: Buffer } {
  const parts = token.split(".");
  expect(parts).toHaveLength(3);
  const [header = "", claims = "", signature = ""] = parts;
  const textOf = (part: string): string => Buffer.from(part, "base64url").toString("utf8");
  return { header: textOf(header), claims: textOf(claims), signed: `${header}.${claims}`, signature: Buffer.from(signature, "base64url") };
}

describe("a compatible access token", () => {
  const key = newSigningKey();

  it("has the established header, its three names in their order", () => {
    const { header } = partsOf(signAccessToken(key, FACTS));
    expect(key.kid).toMatch(/^[A-Za-z0-9]{43}$/);
    expect(header).toBe(`{"typ":"JWT","alg":"RS256","kid":"${key.kid}"}`);
  });

  it("holds the nineteen claims in the established order and with the established types", () => {
    const { claims } = partsOf(signAccessToken(key, FACTS));
    const jti = (JSON.parse(claims) as { jti: string }).jti;
    // The nine claims whose established values are not known are empty, and say nothing untrue.
    expect(claims).toBe(
      `{"userId":7,"tenantId":100001,"rightsAsJson":"","rights":"","appsServerHost":"","excludedScopes":[],"roles":[],"clientId":"nfg_AbCd1234",` +
        `"scopes":["bookkeeping","companyinformation"],"authsource":"","id":"","jti":"${jti}","iss":"","aud":"","sub":"",` +
        `"exp":3793258800,"iat":3793255200,"token_type":"","scope":"bookkeeping companyinformation"}`,
    );
    expect(Object.keys(JSON.parse(claims) as object)).toHaveLength(19);
  });

  it("ends an hour after it is signed, in whole seconds", () => {
    const { exp, iat } = JSON.parse(partsOf(signAccessToken(key, FACTS)).claims) as { exp: number; iat: number };
    expect(iat).toBe(Math.floor(FACTS.at.getTime() / 1000));
    expect(exp - iat).toBe(3600);
  });

  it("keeps the scopes in the order given, as a list and as one text", () => {
    const { scopes, scope } = JSON.parse(partsOf(signAccessToken(key, { ...FACTS, scopes: ["invoice", "article", "bookkeeping"] })).claims) as { scopes: string[]; scope: string };
    expect(scopes).toEqual(["invoice", "article", "bookkeeping"]);
    expect(scope).toBe("invoice article bookkeeping");
  });

  it("has 32 random bytes of its own as jti, so two tokens of the same facts are two tokens", () => {
    const ids = Array.from({ length: 20 }, () => (JSON.parse(partsOf(signAccessToken(key, FACTS)).claims) as { jti: string }).jti);
    for (const id of ids) {
      expect(id).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(id, "base64url")).toHaveLength(32);
    }
    expect(new Set(ids).size).toBe(20);
  });

  it("is signed with RS256 by the key that its process made, of 2048 bits, and by no other", () => {
    const { signed, signature } = partsOf(signAccessToken(key, FACTS));
    expect(key.privateKey.asymmetricKeyType).toBe("rsa");
    expect(key.privateKey.asymmetricKeyDetails?.modulusLength).toBe(2048);
    expect(signature).toHaveLength(256);
    expect(verify("sha256", Buffer.from(signed, "ascii"), createPublicKey(key.privateKey), signature)).toBe(true);
    const other = newSigningKey();
    expect(other.kid).not.toBe(key.kid);
    expect(verify("sha256", Buffer.from(signed, "ascii"), createPublicKey(other.privateKey), signature)).toBe(false);
  });

  it("is found by its form, which no other token of NortFox's has", () => {
    const token = signAccessToken(key, FACTS);
    expect(isAccessTokenForm(token)).toBe(true);
    expect(tokenKind(token)).toBeUndefined();
    expect(tokenHash(token)).toHaveLength(32);
    const [header = "", claims = "", signature = ""] = token.split(".");
    for (const other of [
      "",
      "x",
      `nfo_${"A".repeat(43)}`,
      `nfh_${"0".repeat(36)}`,
      `${header}.${claims}`,
      `${header}.${claims}.`,
      `${header}..${signature}`,
      `${token}.${signature}`,
      `${token}=`,
      ` ${token}`,
      `${token}\n`,
      `x${token}`,
    ]) {
      expect(isAccessTokenForm(other), JSON.stringify(other)).toBe(false);
    }
  });

  it("leaves its key out of anything that is written of it", () => {
    const pem = key.privateKey.export({ type: "pkcs8", format: "pem" }).toString().split("\n")[1] ?? "";
    expect(pem).toHaveLength(64);
    expect(inspect(key, { depth: 9, showHidden: true })).not.toContain(pem);
    expect(JSON.stringify(key)).toBe(`{"kid":"${key.kid}","privateKey":{}}`);
  });
});
