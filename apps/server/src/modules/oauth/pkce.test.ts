// SPDX-License-Identifier: AGPL-3.0-only

// PKCE with S256 (RFC 7636), the only method the MCP login takes (issue 12,
// OAuth for MCP clients 3). The challenge is BASE64URL(SHA256(verifier)),
// with no padding: 43 characters. A verifier is 43 to 128 unreserved
// characters. Appendix B of the RFC gives the worked example.

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isChallenge, isVerifier, s256Challenge } from "./pkce.ts";

/** RFC 7636, appendix B. */
const APPENDIX_B = {
  verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
  challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
} as const;

/** The unreserved characters of RFC 3986, which a verifier is made of. */
const UNRESERVED = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";

describe("s256Challenge", () => {
  it("gives RFC 7636 appendix B's challenge for its verifier", () => {
    expect(s256Challenge(APPENDIX_B.verifier)).toBe(APPENDIX_B.challenge);
  });

  it("gives 43 characters of base64url without padding for any verifier", async () => {
    await fc.assert(
      fc.property(fc.string({ unit: fc.constantFrom(...UNRESERVED.split("")), minLength: 43, maxLength: 128 }), (verifier) => {
        expect(s256Challenge(verifier)).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(isChallenge(s256Challenge(verifier))).toBe(true);
      }),
    );
  });
});

describe("isVerifier", () => {
  it.each([
    ["appendix B's verifier", APPENDIX_B.verifier],
    ["43 characters", "a".repeat(43)],
    ["128 characters", "a".repeat(128)],
    ["every unreserved character", `${UNRESERVED}${UNRESERVED}`.slice(0, 128)],
  ])("takes %s", (_name, verifier) => {
    expect(isVerifier(verifier)).toBe(true);
  });

  it.each([
    ["42 characters", "a".repeat(42)],
    ["129 characters", "a".repeat(129)],
    ["a plus", `${"a".repeat(42)}+`],
    ["a slash", `${"a".repeat(42)}/`],
    ["padding", `${"a".repeat(42)}=`],
    ["a space", `${"a".repeat(42)} `],
    ["a letter outside ASCII", `${"a".repeat(42)}å`],
    ["a line end", `${"a".repeat(43)}\n`],
    ["nothing", ""],
  ])("refuses %s", (_name, verifier) => {
    expect(isVerifier(verifier)).toBe(false);
  });
});

describe("isChallenge", () => {
  it("takes 43 characters of base64url", () => {
    expect(isChallenge(APPENDIX_B.challenge)).toBe(true);
  });

  it.each([
    ["42 characters", APPENDIX_B.challenge.slice(1)],
    ["44 characters", `${APPENDIX_B.challenge}A`],
    ["padding", `${APPENDIX_B.challenge.slice(1)}=`],
    ["a plus", `${APPENDIX_B.challenge.slice(1)}+`],
    ["a tilde, which base64url never holds", `${APPENDIX_B.challenge.slice(1)}~`],
    ["a line end", `${APPENDIX_B.challenge}\n`],
  ])("refuses %s", (_name, challenge) => {
    expect(isChallenge(challenge)).toBe(false);
  });
});
