// SPDX-License-Identifier: AGPL-3.0-only

// The tests' scans (test/secrets.ts) are guards of their own. The scan of
// answers and reports must fail on a token that leaks, also a login
// challenge outside the one answer that gives it, and an MCP login's code
// or token outside the one answer that issues it, and a PKCE verifier that
// the test made or sent in any answer. The scan of the database must find a
// password, a code, a TOTP secret or a PKCE verifier in clear in a row, and
// take no digits of a time or an id for a code.

import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { challengeOf, expectNoTokensButIssued, someVerifier } from "../../test/oauth.ts";
import { expectNoTokens, expectNoTokensButChallenges, holdsSecret, keepVerifiersOf, keptVerifiers } from "../../test/secrets.ts";
import { base32Encode, newTotpSecret } from "./totp.ts";
import { newToken } from "./tokens.ts";

describe("the scan of a database row", () => {
  const row = (fields: Record<string, unknown>): string => JSON.stringify({ id: "0d1a5c3e-1234-4567-8901-123456789012", at: "2090-03-15T10:00:00.123456+00:00", ...fields });

  it("finds a typed password anywhere in a row, in any letter case, but not the empty one", () => {
    expect(holdsSecret(row({ details: { typed: "Fel-Lösenord-Här" } }), { passwords: ["fel-lösenord-här"] })).toBe(true);
    expect(holdsSecret(row({ note: "it was fel-lösenord-här, I think" }), { passwords: ["fel-lösenord-här"] })).toBe(true);
    expect(holdsSecret(row({ details: { typed: "något annat" } }), { passwords: ["fel-lösenord-här", ""] })).toBe(false);
  });

  it("finds a code as a whole JSON string, and not in the digits of a time or an id", () => {
    expect(holdsSecret(row({ details: { code: "123456" } }), { codes: ["123456"] })).toBe(true);
    expect(holdsSecret(row({ name: "123456" }), { codes: ["123456"] })).toBe(true);
    expect(holdsSecret(row({}), { codes: ["123456", "567890"] })).toBe(false);
  });

  it("finds a TOTP secret in hexadecimal or in base32", () => {
    const secret = newTotpSecret();
    expect(holdsSecret(row({ secret: `\\x${secret.toString("hex")}` }), { totpSecrets: [secret] })).toBe(true);
    expect(holdsSecret(row({ uri: `otpauth://totp/x?secret=${base32Encode(secret)}` }), { totpSecrets: [secret] })).toBe(true);
    expect(holdsSecret(row({}), { totpSecrets: [secret] })).toBe(false);
  });

  it("finds a PKCE verifier anywhere in a row, in clear or as the hexadecimal of its bytes, but not its challenge", () => {
    const verifier = someVerifier();
    expect(holdsSecret(row({ details: { verifier } }), { verifiers: [verifier] })).toBe(true);
    expect(holdsSecret(row({ note: `sent ${verifier} at 10:02` }), { verifiers: [verifier] })).toBe(true);
    expect(holdsSecret(row({ kept: `\\x${Buffer.from(verifier, "ascii").toString("hex")}` }), { verifiers: [verifier] })).toBe(true);
    expect(holdsSecret(row({ code_challenge: challengeOf(verifier) }), { verifiers: [verifier] })).toBe(false);
  });
});

// A PKCE verifier is a secret (RFC 7636): the server never gives one back,
// in an answer, an OAuth error, a problem or a report. The tests' helpers
// keep every verifier they make (someVerifier) and every one a sign-in app
// sends at the token endpoint, and both scans look for each.
describe("the scan for PKCE verifiers", () => {
  it("fails on a verifier that the test made in an OAuth error, a problem, a tool result, a token answer or a report", () => {
    const verifier = someVerifier();
    const tokens = JSON.stringify({ access_token: newToken("mcpAccess"), token_type: "Bearer", expires_in: 3600, scope: `profile ${verifier}` });
    const leaks: [string[], unknown[]][] = [
      [[JSON.stringify({ error: "invalid_grant", error_description: `The code_verifier ${verifier} does not match.` })], []],
      [[JSON.stringify({ code: "bad-format", detail: `No ${verifier}.` })], []],
      [[tokens], []],
      [[""], [new Error(`It failed for ${verifier}.`)]],
    ];
    for (const [bodies, reports] of leaks) {
      expect(() => {
        expectNoTokensButIssued({ bodies, reports });
      }).toThrow("A PKCE verifier reached an answer, a tool result or a report.");
    }
    expect(() => {
      expectNoTokens([{ content: [{ type: "text", text: verifier }] }]);
    }).toThrow("A PKCE verifier reached an answer, a tool result or a report.");
  });

  it("fails on a verifier that a sign-in app sent at the token endpoint, as a form, once an answer holds it", () => {
    // Made here, outside someVerifier, as an MCP client's own library makes it.
    const verifier = randomBytes(48).toString("base64url");
    const sent = new URLSearchParams({ grant_type: "authorization_code", code: newToken("oauthCode"), code_verifier: verifier });
    keepVerifiersOf(sent);
    keepVerifiersOf(new URLSearchParams({ code_verifier: "a".repeat(42) }).toString());
    expect(keptVerifiers()).toContain(verifier);
    expect(keptVerifiers()).not.toContain("a".repeat(42));
    expect(() => {
      expectNoTokensButChallenges([JSON.stringify({ error: "invalid_grant", error_description: verifier })], []);
    }).toThrow("A PKCE verifier reached an answer, a tool result or a report.");
    expect(() => {
      expectNoTokensButChallenges([JSON.stringify({ error: "invalid_grant", error_description: "The grant is not valid." }), "a".repeat(42)], []);
    }).not.toThrow();
  });
});

describe("the scan of answers and reports", () => {
  const challenge = newToken("challenge");
  const answer = JSON.stringify({ outcome: "totp-required", challenge });

  it("lets a login challenge through only in the answer of loginWithPassword that gives it", () => {
    expect(() => {
      expectNoTokensButChallenges([answer, "", JSON.stringify({ outcome: "signed-in" })], [new Error("A fault.")]);
    }).not.toThrow();
  });

  it("fails on the same challenge in a problem, in an answer with more fields, or in a report", () => {
    const leaks: [string[], unknown[]][] = [
      [[answer, JSON.stringify({ code: "sign-in-failed", detail: `No ${challenge}.` })], []],
      [[JSON.stringify({ outcome: "totp-required", challenge, extra: true })], []],
      [[JSON.stringify({ outcome: "signed-in", challenge })], []],
      [[answer], [new Error(`It failed for ${challenge}.`)]],
    ];
    for (const [bodies, reports] of leaks) {
      expect(() => {
        expectNoTokensButChallenges(bodies, reports);
      }).toThrow("A token reached an answer, a tool result or a report.");
    }
  });

  it("fails on a token of another kind anywhere", () => {
    expect(() => {
      expectNoTokensButChallenges([JSON.stringify({ outcome: "totp-required", challenge: newToken("session") })], []);
    }).toThrow("A token reached an answer, a tool result or a report.");
  });
});

// The MCP login's answers give its tokens: the token endpoint's good answer
// and an approval's redirect with its code. Each may hold them only in the
// answer that issues them, so a token that comes back in a later answer, an
// OAuth error, a problem or a tool result, is a leak.
describe("the scan of the MCP login's answers", () => {
  const access = newToken("mcpAccess");
  const refreshed = newToken("mcpRefresh");
  const code = newToken("oauthCode");
  const tokens = JSON.stringify({ access_token: access, token_type: "Bearer", expires_in: 3600, refresh_token: refreshed, scope: "profile" });
  const approval = JSON.stringify({ redirectTo: `http://127.0.0.1:33418/callback?code=${code}&state=made-up-state&iss=https%3A%2F%2Fnortfox.example` });

  function scan(bodies: string[], reports: unknown[] = []): void {
    expectNoTokensButIssued({ bodies, reports });
  }

  it("lets the tokens through in the answers that issue them", () => {
    expect(() => {
      scan([tokens, approval, JSON.stringify({ access_token: access, token_type: "Bearer", expires_in: 3600, scope: "profile" }), ""]);
    }).not.toThrow();
  });

  it("fails on an issued token in any later answer, and in a report", () => {
    const leaks: [string[], unknown[]][] = [
      [[tokens, JSON.stringify({ error: "invalid_grant", error_description: `The refresh token ${refreshed} was used before.` })], []],
      [[tokens, JSON.stringify({ code: "authentication-required", detail: `No ${access}.` })], []],
      [[approval, JSON.stringify({ error: "invalid_grant", error_description: `The code ${code} was used.` })], []],
      [[tokens], [new Error(`It failed for ${refreshed}.`)]],
    ];
    for (const [bodies, reports] of leaks) {
      expect(() => {
        scan(bodies, reports);
      }).toThrow("A token reached an answer, a tool result or a report.");
    }
  });

  it("fails on a token answer with more fields or another kind of token, and on a redirect with a second token", () => {
    const leaks = [
      JSON.stringify({ access_token: access, token_type: "Bearer", expires_in: 3600, refresh_token: refreshed, scope: "profile", note: "x" }),
      JSON.stringify({ access_token: newToken("session"), token_type: "Bearer", expires_in: 3600, scope: "profile" }),
      JSON.stringify({ access_token: access, token_type: "Bearer", expires_in: 3600, refresh_token: newToken("apiToken"), scope: "profile" }),
      JSON.stringify({ access_token: access, token_type: "Bearer", expires_in: 3600, scope: `profile ${refreshed}` }),
      JSON.stringify({ redirectTo: `http://127.0.0.1:33418/callback?code=${code}&state=${refreshed}` }),
      JSON.stringify({ redirectTo: `http://127.0.0.1:33418/callback?code=${code}&code=${newToken("oauthCode")}` }),
      JSON.stringify({ redirectTo: `http://127.0.0.1:33418/callback?code=${newToken("session")}` }),
      JSON.stringify({ redirectTo: `http://127.0.0.1:33418/callback?code=${code}`, more: true }),
    ];
    for (const leak of leaks) {
      expect(() => {
        scan([leak]);
      }, leak).toThrow("A token reached an answer, a tool result or a report.");
    }
  });
});
