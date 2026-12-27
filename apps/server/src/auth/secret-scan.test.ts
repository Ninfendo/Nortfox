// SPDX-License-Identifier: AGPL-3.0-only

// The tests' scans (test/secrets.ts) are guards of their own. The scan of
// answers and reports must fail on a token that leaks, also a login
// challenge outside the one answer that gives it, and an MCP login's code
// or token outside the one answer that issues it, and a PKCE verifier that
// the test made or sent in any answer; and on a password, a recovery code or
// a code of the test in an answer that does not need it or in a report; and
// on a TOTP secret or an otpauth URI outside the one answer that gives it.
// The scan of mails must fail on any secret in a mail but the one link or
// code it carries. The scan of the database must find a
// password, a code, a TOTP secret or a PKCE verifier in clear in a row, and
// take no digits of a time, an id or a transaction id for a code.

import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { CURSOR_KEY } from "../../test/api.ts";
import { challengeOf, expectNoTokensButIssued, someVerifier } from "../../test/oauth.ts";
import { MAIL_ORIGIN } from "../../test/mail.ts";
import {
  ANY_TOKEN,
  expectNoBankIdTokensInAnswers,
  expectNoSecretsInAnswers,
  expectNoSecretsInMails,
  expectNoTokens,
  expectNoTokensButChallenges,
  isOidcLocationAnswer,
  LINK_LINE,
  holdsSecret,
  holdsSecretOf,
  keepVerifiersOf,
  keptVerifiers,
  tokensAtRest,
  tokensIn,
} from "../../test/secrets.ts";
import { signCursor } from "../api/cursor.ts";
import type { MailMessage } from "../mail/mailer.ts";
import { emailCodeMail, invitationLink, invitationMail, resetLink, resetMail } from "../mail/texts.ts";
import { base32Encode, newTotpSecret, otpauthUri } from "./totp.ts";
import { newToken, TOKEN_LETTERS, type TokenKind } from "./tokens.ts";
import { newSigningKey, signAccessToken } from "../modules/compatible-api/login/jwt.ts";
import { newClientId, newClientSecret, newCompatibleCode, newCompatibleRefreshToken } from "./client-credentials.ts";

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

  // PostgreSQL writes an xid8 as a JSON string of digits, so a transaction id
  // can have the six digits of a code that a test sent. The value of an xid8
  // column is no hit: at the top level of a row, and at the top level of the
  // old and the new row that audit.history holds. The same digits anywhere
  // else are.
  it("takes no transaction id for a code", () => {
    const columns = ["created_xact", "deleted_xact", "transaction_id"];
    const code = { codes: ["476399"] };
    // A void range, and the history row of transaction 476399, which made it
    // or changed it from `old`, as the scan reads them: PostgreSQL's own text
    // of to_jsonb.
    const range = (reason = "Felslag", more = ""): string =>
      `{"id": "4b0e7f3a-2c1d-4e5f-8a9b-0c1d2e3f4a5b", "reason": "${reason}", ${more}"company_id": "6c2f9e1d-3a4b-4c5d-9e6f-7a8b9c0d1e2f", "last_number": 9, "created_xact": "476399", "first_number": 7}`;
    const history = (made = range(), old = "null", tableName = "ledger.void_ranges"): string =>
      `{"at": "2090-03-15T10:00:00.123456+00:00", "id": 17, "row_id": "4b0e7f3a-2c1d-4e5f-8a9b-0c1d2e3f4a5b", "via_id": null, "channel": "rest", "actor_id": "0d1a5c3e-1234-4567-8901-123456789012", "via_kind": null, "operation": "${old === "null" ? "INSERT" : "UPDATE"}", "actor_kind": "user", "company_id": "6c2f9e1d-3a4b-4c5d-9e6f-7a8b9c0d1e2f", "new_values": ${made}, "old_values": ${old}, "table_name": "${tableName}", "transaction_id": "476399"}`;
    const inHistory = { table: "audit.history", columns };
    expect(holdsSecret(history(), code, inHistory)).toBe(false);
    expect(holdsSecret(history(range("Rättat"), range()), code, inHistory)).toBe(false);
    // The same digits in any other field are a hit: in the new row, in the old row, in the history row.
    expect(holdsSecret(history(range("476399")), code, inHistory)).toBe(true);
    expect(holdsSecret(history(range(), range("476399")), code, inHistory)).toBe(true);
    expect(holdsSecret(history(range(), "null", "476399"), code, inHistory)).toBe(true);
    // So is a key with an xid8 column's name deeper inside a jsonb value: in a history row's new row, or in access.events.details.
    expect(holdsSecret(history(range("Felslag", '"details": {"created_xact": "476399"}, ')), code, inHistory)).toBe(true);
    const event = `{"at": "2090-03-15T10:00:00.123456+00:00", "id": "8e7d6c5b-4a39-4281-9f0e-1d2c3b4a5968", "details": {"transaction_id": "476399"}, "heading": "sign-in", "program": "registry", "company_id": "6c2f9e1d-3a4b-4c5d-9e6f-7a8b9c0d1e2f", "subject_id": null}`;
    expect(holdsSecret(event, code, { table: "access.events", columns })).toBe(true);
    // Only audit.history holds whole rows. Another table holds a transaction id at its top level only, as ledger.transaction_actors does.
    expect(holdsSecret(history(), code, { table: "access.events", columns })).toBe(true);
    const actor = `{"via_id": null, "channel": null, "actor_id": "0d1a5c3e-1234-4567-8901-123456789012", "via_kind": null, "actor_kind": "user", "backend_pid": 4711, "transaction_id": "476399", "transaction_began": "2090-03-15T10:00:00.123456+00:00"}`;
    expect(holdsSecret(actor, code, { table: "ledger.transaction_actors", columns })).toBe(false);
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

  // A scan of the database reads thousands of rows for hundreds of secrets
  // (#218). holdsSecretOf makes each form of each secret once, and reads a
  // row once for them all, with one pattern. So it reads a secret as it is,
  // whatever characters it holds, and it keeps nothing from one row to the
  // next.
  it("reads a secret as it is, also one that holds the characters of a pattern", () => {
    const holds = holdsSecretOf({ passwords: ["a.b(c", "x|y", "[z]", "\\d+", "^$", "{2}*?", "a+b", "(e)", "q?"] });
    for (const typed of ["A.B(C", "X|Y", "[Z]", "\\D+", "^$", "{2}*?", "A+B", "(E)", "Q?"]) {
      expect(holds(row({ details: { typed } })), typed).toBe(true);
    }
    // Read as patterns, x|y, [z] and \d+ would match this row, q? matches
    // every row, a+b does not match its own text, and a.b(c, {2}*? and (e)
    // are no pattern at all. So the test fails when any one of these
    // characters is not escaped. A pattern reads ] as itself when [ is
    // escaped, and { or } when the other one is, so no test can see that.
    expect(holds(row({ details: { typed: "axb(c, x, z, 2 and 7" } }))).toBe(false);
  });

  // V8 compiles no pattern of alternatives where one is longer than 32,767
  // characters, and the sign-in apps keep every password that a test sends,
  // of any length.
  it("finds a secret longer than a pattern may hold, beside others", () => {
    const holds = holdsSecretOf({ passwords: ["x".repeat(40_000), "y".repeat(40_000), "kort-lösenord"] });
    expect(holds(row({ details: { typed: "X".repeat(40_000) } }))).toBe(true);
    expect(holds(row({ details: { typed: "Y".repeat(40_000) } }))).toBe(true);
    expect(holds(row({ details: { typed: "kort-lösenord" } }))).toBe(true);
    expect(holds(row({ details: { typed: "x".repeat(39_999) } }))).toBe(false);
  });

  it("finds each of many secrets of every kind, row after row, with one finder, and none in a row that holds none", () => {
    const passwords = Array.from({ length: 200 }, (_, index) => `lösen-${String(index)}-${randomBytes(6).toString("hex")}`);
    const totpSecrets = Array.from({ length: 50 }, () => newTotpSecret());
    const verifiers = Array.from({ length: 50 }, () => someVerifier());
    const codes = Array.from({ length: 100 }, (_, index) => String(100000 + 7 * index));
    const qrStartSecrets = Array.from({ length: 50 }, () => randomBytes(16).toString("hex"));
    const deviceAddresses = ["198.51.100.9", "198.51.100.9", "2001:db8:0:2::9"];
    const holds = holdsSecretOf({ passwords, totpSecrets, verifiers, codes, qrStartSecrets, deviceAddresses });
    const rows = [
      ...passwords.map((password) => row({ details: { typed: password.toUpperCase() } })),
      ...totpSecrets.flatMap((secret) => [row({ secret: `\\x${secret.toString("hex")}` }), row({ uri: `otpauth://totp/x?secret=${base32Encode(secret)}` })]),
      ...verifiers.flatMap((verifier) => [row({ details: { verifier } }), row({ kept: `\\x${Buffer.from(verifier, "ascii").toString("hex")}` })]),
      ...codes.map((code) => row({ details: { code } })),
      ...qrStartSecrets.flatMap((secret) => [row({ qr_start_secret: secret }), row({ qr_start_secret: `\\x${Buffer.from(secret).toString("hex")}` })]),
      ...deviceAddresses.flatMap((address) => [row({ details: { ipAddress: address } }), row({ kept: `\\x${Buffer.from(address).toString("hex")}` })]),
    ];
    expect(rows.filter((each) => !holds(each))).toEqual([]);
    expect(holds(row({ details: { typed: "något annat", ipAddress: "198.51.100.90" } }))).toBe(false);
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

  it("finds a token written straight after other characters: a value in a log, an encoded slash or equals sign in an address", () => {
    const token = newToken("session");
    for (const glued of [`request=0d1a5c3e-1234-4567-8901-123456789012${token}`, `redirect_uri=https%3A%2F%2Fnortfox.example%2Fback%3Ft%3D${token}`, `x${token}y`]) {
      expect(tokensIn(glued), glued).toEqual([token]);
      expect(() => {
        expectNoTokensButChallenges([], [new Error(glued)]);
      }, glued).toThrow("A token reached an answer, a tool result or a report.");
    }
  });
});

// A value made at random, 43 characters of base64url as a nonce and a PKCE
// challenge are, holds nf, a letter, an underscore and 28 characters more
// by chance about once in 50,000 (#172). The scans find a token glued to
// other characters, so they read such a value by its form, where they know
// it is one, and not for a token's pattern.
describe("the scan of an OIDC start's address", () => {
  /** A made-up value of 43 characters of base64url, with nfs_ in its middle: ANY_TOKEN finds nfs_ and the 28 characters after it. */
  const BY_CHANCE = "Gq7XbLw2PzRnfs_Vt8kHy3MaJc6EoQ1uWd9iBx-Zr4F";
  const state = newToken("oidcState");

  /** The start's answer: the provider's address, with the parameters that authorizationUrl gives, and `changes`; an undefined value takes one out. */
  function started(changes: Readonly<Record<string, string | undefined>> = {}, address = "https://idp.example.org/authorize"): string {
    const parameters: Record<string, string | undefined> = {
      client_id: "nortfox-test",
      response_type: "code",
      redirect_uri: "https://nortfox.example/v1/auth/oidc/test-idp/callback",
      scope: "openid email",
      state,
      nonce: "Hk3TqZ8wLm2PvX5cRb9NdY4sGf7JaE1oUi6WtC0yQ-_",
      code_challenge: "Pz4Mq9TwKe2XbN7rLc5VhY8sJg1DfA6uEo3WiR0tS_-",
      code_challenge_method: "S256",
      ...changes,
    };
    const url = new URL(address);
    for (const [name, value] of Object.entries(parameters)) {
      if (value !== undefined) {
        url.searchParams.append(name, value);
      }
    }
    return JSON.stringify({ location: url.href });
  }

  /** The start's answer with its address written as it stands, `address` and then the start's query: an address that the URL parser changes, such as one with a dot segment. */
  function startedAs(address: string): string {
    const { search } = new URL((JSON.parse(started()) as { readonly location: string }).location);
    return JSON.stringify({ location: `${address}${search}` });
  }

  it("holds a made-up value that ANY_TOKEN matches inside", () => {
    expect(BY_CHANCE).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tokensIn(BY_CHANCE)).toEqual([BY_CHANCE.slice(11)]);
  });

  it("lets the state through in the start's answer, with a nonce or a PKCE challenge that holds a token's pattern by chance", () => {
    for (const answer of [started(), started({ nonce: BY_CHANCE }), started({ code_challenge: BY_CHANCE }), started({ nonce: BY_CHANCE, code_challenge: BY_CHANCE })]) {
      expect(isOidcLocationAnswer(answer), answer).toBe(true);
      expect(() => {
        expectNoTokensButChallenges([answer], []);
      }, answer).not.toThrow();
    }
    expect(() => {
      expectNoSecretsInAnswers([started({ nonce: BY_CHANCE })], [], { nonces: [BY_CHANCE] });
    }).not.toThrow();
  });

  it("lets the request id through in the consent page's address, an MCP client's and a compatible client's, and no other token there", () => {
    const answer = (request: string): string => JSON.stringify({ location: `https://nortfox.example/oauth/authorize?request=${request}` });
    for (const kind of ["oauthRequest", "compatibleRequest"] as const) {
      expect(isOidcLocationAnswer(answer(newToken(kind))), kind).toBe(true);
      expect(isOidcLocationAnswer(answer(`${newToken(kind)}x`)), kind).toBe(false);
    }
    for (const kind of ["session", "oauthCode", "oidcState", "login"] as const) {
      expect(isOidcLocationAnswer(answer(newToken(kind))), kind).toBe(false);
    }
  });

  it("fails on a token anywhere else in the address, also glued to other characters", () => {
    const token = newToken("session");
    const leaks = [
      started({ redirect_uri: `https://nortfox.example/v1/auth/oidc/test-idp/callback?t=${token}` }),
      started({ scope: `openid${token}` }),
      started({ prompt: token }),
      started({}, `https://idp.example.org/authorize/${token}`),
      started({}, `https://idp.example.org/authorize#${token}`),
      started({ nonce: token }),
      started({ nonce: `${BY_CHANCE}${token}` }),
      started({ code_challenge: token }),
      started({ code_challenge: `x${token}` }),
      // A path segment that a dot segment after it takes out of the parsed address: the answer's text still holds the token.
      startedAs(`https://idp.example.org/${token}/../authorize`),
      startedAs(`https://idp.example.org/${token}/%2e%2e/authorize`),
      startedAs(`https://idp.example.org/${token}/%2E%2E/authorize`),
      startedAs(`https://idp.example.org/authorize/./${token}/..`),
      JSON.stringify({ location: `https://nortfox.example/${token}/../oauth/authorize?request=${newToken("oauthRequest")}` }),
      JSON.stringify({ location: `https://nortfox.example/${token}/%2e%2e/oauth/authorize?request=${newToken("oauthRequest")}` }),
    ];
    for (const leak of leaks) {
      expect(isOidcLocationAnswer(leak), leak).toBe(false);
      expect(() => {
        expectNoTokensButChallenges([leak], []);
      }, leak).toThrow("A token reached an answer, a tool result or a report.");
    }
  });

  it("reads a nonce or a challenge by its form only once, as 43 characters of base64url, and only in a provider's address", () => {
    const shapes = [
      started({ nonce: `${BY_CHANCE}x` }),
      started({ nonce: BY_CHANCE.slice(0, 42) }),
      started({ code_challenge: `${BY_CHANCE}.` }),
      `${started({ nonce: BY_CHANCE }).slice(0, -2)}&nonce=${BY_CHANCE}"}`,
      JSON.stringify({ location: `https://nortfox.example/oauth/authorize?request=${newToken("oauthRequest")}&nonce=${BY_CHANCE}` }),
    ];
    for (const shape of shapes) {
      expect(isOidcLocationAnswer(shape), shape).toBe(false);
      expect(() => {
        expectNoTokensButChallenges([shape], []);
      }, shape).toThrow("A token reached an answer, a tool result or a report.");
    }
  });

  it("fails on a state that is no nff_ token whole, on two states, and on no state", () => {
    const shapes = [
      started({ state: newToken("session") }),
      started({ state: `${state}x` }),
      started({ state: state.slice(0, -1) }),
      `${started().slice(0, -2)}&state=${newToken("oidcState")}"}`,
      started({ state: undefined, nonce: BY_CHANCE }),
    ];
    for (const shape of shapes) {
      expect(isOidcLocationAnswer(shape), shape).toBe(false);
    }
  });
});

// The scan of the database reads each column that holds a value made at
// random, 43 characters of base64url that the database holds to that form,
// by its form, and every other column for a token's pattern (#172).
describe("the scan of a database row for tokens", () => {
  const BY_CHANCE = "Gq7XbLw2PzRnfs_Vt8kHy3MaJc6EoQ1uWd9iBx-Zr4F";
  const row = (fields: Record<string, unknown>): string => JSON.stringify({ id: "0d1a5c3e-1234-4567-8901-123456789012", ...fields });

  it("takes an OIDC request's nonce and the PKCE challenge of a request or a code, an MCP client's or a compatible one's, for no token, though it holds a token's pattern by chance", () => {
    expect(tokensAtRest("access.oidc_requests", row({ nonce: BY_CHANCE, provider: "google" }))).toEqual([]);
    expect(tokensAtRest("access.oauth_requests", row({ code_challenge: BY_CHANCE, state: "made-up-state" }))).toEqual([]);
    expect(tokensAtRest("access.oauth_codes", row({ code_challenge: BY_CHANCE }))).toEqual([]);
    expect(tokensAtRest("access.compatible_requests", row({ code_challenge: BY_CHANCE, state: "made-up-state" }))).toEqual([]);
    expect(tokensAtRest("access.compatible_codes", row({ code_challenge: BY_CHANCE }))).toEqual([]);
  });

  it("still finds the pattern in any other column and table, and a token in such a column that is not 43 characters of base64url", () => {
    const token = newToken("session");
    expect(tokensAtRest("access.identities", row({ name: BY_CHANCE }))).toEqual([BY_CHANCE.slice(11)]);
    expect(tokensAtRest("access.oidc_requests", row({ nonce: BY_CHANCE, provider: BY_CHANCE }))).toEqual([BY_CHANCE.slice(11)]);
    expect(tokensAtRest("access.oauth_requests", row({ code_challenge: BY_CHANCE, state: BY_CHANCE }))).toEqual([BY_CHANCE.slice(11)]);
    expect(tokensAtRest("access.oauth_codes", row({ nonce: BY_CHANCE }))).toEqual([BY_CHANCE.slice(11)]);
    expect(tokensAtRest("access.compatible_requests", row({ code_challenge: BY_CHANCE, state: BY_CHANCE }))).toEqual([BY_CHANCE.slice(11)]);
    expect(tokensAtRest("access.oidc_requests", row({ nonce: token }))).toEqual([token]);
    expect(tokensAtRest("access.oidc_requests", row({ nonce: `${BY_CHANCE}x` }))).toEqual([`${BY_CHANCE.slice(11)}x`]);
    expect(tokensAtRest("access.oauth_codes", row({ code_challenge: `x${token}` }))).toEqual([token]);
    expect(tokensAtRest("ledger.companies", row({ name: `x${token}` }))).toEqual([token]);
  });
});

// A list's cursor (src/api/cursor.ts) ends in its signature: 43 characters
// of base64url, an HMAC over ids that each run makes at random. So it holds
// nf, a letter, an underscore and 28 characters more by chance as often as
// a nonce does (#172). The scans read a cursor by its form: the sort key in
// its payload, but not its signature. The form is exactly what signCursor
// makes, so a token glued to a cursor, or in its sort key, is still found.
describe("the scan of a list's cursor", () => {
  const scope = { operationId: "listCompanies", companyId: "", personId: "5e2b7c41-8d3a-4f6e-9a1b-2c4d6e8f0a13" };
  const after = ["Testbolaget AB", "0d1a5c3e-1234-4567-8901-000000014852"];
  /** The cursor that signCursor makes of `after` with the tests' key: its signature holds nfq_ and 31 characters more. */
  const BY_CHANCE = "eyJ2IjoxLCJhZnRlciI6WyJUZXN0Ym9sYWdldCBBQiIsIjBkMWE1YzNlLTEyMzQtNDU2Ny04OTAxLTAwMDAwMDAxNDg1MiJdfQ.Gjz2nfq_wE5ep1OoDcMzUJIqdOYEo6P51JsJPUURvBM";
  const [payload = "", signature = ""] = BY_CHANCE.split(".");
  /** A cursor of the same list whose signature holds no token's pattern. */
  const plain = signCursor(CURSOR_KEY, scope, ["Testbolaget AB", "0d1a5c3e-1234-4567-8901-000000000000"]);
  const [plainPayload = "", plainSignature = ""] = plain.split(".");
  const base64url = (text: string): string => Buffer.from(text, "utf8").toString("base64url");

  it("holds a made-up cursor whose signature ANY_TOKEN matches inside, and another whose signature it does not", () => {
    expect(signCursor(CURSOR_KEY, scope, after)).toBe(BY_CHANCE);
    expect(signature).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(BY_CHANCE.match(ANY_TOKEN)).toEqual([signature.slice(4)]);
    expect(plain.match(ANY_TOKEN)).toBeNull();
  });

  it("lets the cursor through in a page, in a problem that gives it back, in a tool result, in a report and in an address", () => {
    const page = { items: [], total: 3, nextCursor: BY_CHANCE };
    const problem = { status: 400, code: "invalid-request", errors: [{ code: "cursor-invalid", pointer: "/cursor", data: { value: BY_CHANCE } }] };
    const result = { content: [{ type: "text", text: JSON.stringify(page) }], structuredContent: page };
    const address = `https://nortfox.example/v1/companies?limit=1&cursor=${encodeURIComponent(BY_CHANCE)}`;
    for (const value of [JSON.stringify(page), JSON.stringify(problem), result, address, BY_CHANCE]) {
      expect(tokensIn(value), JSON.stringify(value)).toEqual([]);
    }
    expect(() => {
      expectNoTokensButChallenges([JSON.stringify(page), JSON.stringify(problem)], [new Error(`No page at ${address}.`)]);
    }).not.toThrow();
    expect(() => {
      expectNoTokens([result]);
    }).not.toThrow();
  });

  it("still finds a token glued before or after a cursor, before its point, in the place of its signature, in its sort key, and beside it", () => {
    const token = newToken("session");
    const leaks = [
      `${token}${plain}`,
      `${plain}${token}`,
      `${plainPayload}${token}.${plainSignature}`,
      `${plainPayload}.${token}`,
      signCursor(CURSOR_KEY, scope, [token, "0d1a5c3e-1234-4567-8901-000000000000"]),
      signCursor(CURSOR_KEY, scope, [`Testbolaget AB${token}`]),
      `${plain} ${token}`,
    ];
    for (const leak of leaks) {
      const page = JSON.stringify({ items: [], total: 3, nextCursor: leak });
      expect(tokensIn(page), leak).toEqual([token]);
      expect(() => {
        expectNoTokensButChallenges([page], []);
      }, leak).toThrow("A token reached an answer, a tool result or a report.");
      expect(() => {
        expectNoTokens([{ content: [{ type: "text", text: page }], structuredContent: JSON.parse(page) as unknown }]);
      }, leak).toThrow("A token reached an answer, a tool result or a report.");
      expect(() => {
        expectNoTokensButChallenges([], [new Error(`No page at /v1/companies?cursor=${leak}.`)]);
      }, leak).toThrow("A token reached an answer, a tool result or a report.");
    }
  });

  it("reads a long run of base64url at once, with no point in it or with one", () => {
    for (const text of ["a".repeat(100_000), `${"a".repeat(50_000)}.${"b".repeat(50_000)}`]) {
      const started = performance.now();
      expect(tokensIn(text)).toEqual([]);
      // About a millisecond; a pattern that starts inside the run takes seconds.
      expect(performance.now() - started).toBeLessThan(1_000);
    }
  });

  it("reads a cursor by its form only when it is exactly what signCursor makes, with a signature of 43 characters", () => {
    const shapes = [
      `${base64url('{"v":2,"after":["Testbolaget AB"]}')}.${signature}`,
      `${base64url('{"v":1,"after":["Testbolaget AB"],"more":1}')}.${signature}`,
      `${base64url('{"v":1,"after":[1]}')}.${signature}`,
      `${base64url('{"v":1,"after":"Testbolaget AB"}')}.${signature}`,
      `${base64url('{"after":["Testbolaget AB"],"v":1}')}.${signature}`,
      `${base64url('{"v":1, "after":["Testbolaget AB"]}')}.${signature}`,
      `${payload}A.${signature}`,
      `x${BY_CHANCE}`,
      `${BY_CHANCE}x`,
      `${payload}.${signature.slice(1)}`,
    ];
    for (const shape of shapes) {
      expect(tokensIn(shape), shape).not.toEqual([]);
      expect(() => {
        expectNoTokensButChallenges([JSON.stringify({ items: [], total: 3, nextCursor: shape })], []);
      }, shape).toThrow("A token reached an answer, a tool result or a report.");
    }
  });
});

describe("the scan of a BankID order's answers", () => {
  const orderId = newToken("bankidOrder");
  // The start's answer by its order's kind (slice 2f): the QR data for another device, the auto-start token for this one.
  const started = JSON.stringify({ orderId, kind: "other-device", qrData: "bankid.a-made-up-token.0.00" });
  const startedHere = JSON.stringify({ orderId: newToken("bankidOrder"), kind: "this-device", autoStartToken: "a-made-up-auto-start-token" });
  const qrStartSecret = "a-made-up-qr-start-secret";

  it("lets an order's id through only in the answer of the start that gives it", () => {
    expect(() => {
      expectNoTokensButChallenges([started, startedHere, JSON.stringify({ status: "pending", hintCode: "outstandingTransaction", qrData: "bankid.a-made-up-token.1.00" })], []);
    }).not.toThrow();
  });

  it("fails on the order's id in a later answer, a problem, an answer with more fields or another token, and a report", () => {
    const leaks: [string[], unknown[]][] = [
      [[started, JSON.stringify({ status: "complete", orderId })], []],
      [[started, JSON.stringify({ code: "verification-failed", detail: `No ${orderId}.` })], []],
      [[JSON.stringify({ orderId, kind: "other-device", qrData: "b", extra: true })], []],
      [[JSON.stringify({ orderId, kind: "this-device", autoStartToken: newToken("login") })], []],
      [[JSON.stringify({ orderId, kind: "other-device", qrData: newToken("login") })], []],
      [[JSON.stringify({ orderId: newToken("challenge"), kind: "other-device", qrData: "b" })], []],
      // An answer whose fields are not its kind's: both data, the other kind's, or no kind.
      [[JSON.stringify({ orderId, kind: "other-device", autoStartToken: "a", qrData: "b" })], []],
      [[JSON.stringify({ orderId, kind: "other-device", autoStartToken: "a" })], []],
      [[JSON.stringify({ orderId, kind: "this-device", qrData: "b" })], []],
      [[JSON.stringify({ orderId, autoStartToken: "a", qrData: "b" })], []],
      [[JSON.stringify({ orderId, kind: "any-device", qrData: "b" })], []],
      [[started], [new Error(`It failed for ${orderId}.`)]],
    ];
    for (const [bodies, reports] of leaks) {
      expect(() => {
        expectNoTokensButChallenges(bodies, reports);
      }).toThrow("A token reached an answer, a tool result or a report.");
    }
  });

  it("fails on a QR start secret in an answer, in a report and in a row", () => {
    const secrets = { qrStartSecrets: [qrStartSecret] };
    expect(() => {
      expectNoSecretsInAnswers([started], [new Error("A fault.")], secrets);
    }).not.toThrow();
    expect(() => {
      expectNoSecretsInAnswers([JSON.stringify({ qrData: qrStartSecret })], [], secrets);
    }).toThrow("A password or a code reached an answer.");
    expect(() => {
      expectNoSecretsInAnswers([], [new Error(`The QR start secret ${qrStartSecret.toUpperCase()} failed.`)], secrets);
    }).toThrow("A password or a code reached a report.");
    expect(holdsSecret(JSON.stringify({ qr_start_secret: qrStartSecret }), secrets)).toBe(true);
    expect(holdsSecret(JSON.stringify({ qr_start_secret: `\\x${Buffer.from(qrStartSecret).toString("hex")}` }), secrets)).toBe(true);
    expect(holdsSecret(JSON.stringify({ qr_start_secret: "\\x0109aa" }), secrets)).toBe(false);
  });

  it("lets the auto-start token and the QR start token through only in the start's answer, and the QR start token in a pending collect's QR data", () => {
    const tokens = { autoStartTokens: ["a-made-up-auto-start-token"], qrStartTokens: ["a-made-up-token"] };
    const pending = JSON.stringify({ status: "pending", hintCode: "userSign", qrData: "bankid.a-made-up-token.2.00" });
    expect(() => {
      expectNoBankIdTokensInAnswers([started, startedHere, pending, JSON.stringify({ status: "complete" })], [new Error("A fault.")], tokens);
    }).not.toThrow();
    const leaks: [string[], unknown[]][] = [
      // A repeat's 409, whose answer is the stored one.
      [[JSON.stringify({ code: "answer-shown-once", answer: { autoStartToken: "a-made-up-auto-start-token" } })], []],
      [[JSON.stringify({ code: "answer-shown-once", answer: { qrData: "bankid.a-made-up-token.0.00" } })], []],
      [[JSON.stringify({ status: "failed", qrData: "bankid.a-made-up-token.2.00" })], []],
      [[JSON.stringify({ status: "pending", qrData: "bankid.a-made-up-token.2.00", autoStartToken: "a-made-up-auto-start-token" })], []],
    ];
    for (const [bodies, reports] of leaks) {
      expect(() => {
        expectNoBankIdTokensInAnswers(bodies, reports, tokens);
      }).toThrow("A BankID auto-start token or QR start token reached an answer that does not need it.");
    }
    expect(() => {
      expectNoBankIdTokensInAnswers([], [new Error("The start a-made-up-auto-start-token failed.")], tokens);
    }).toThrow("A BankID auto-start token or QR start token reached a report.");
  });

  it("fails on an address that BankID saw on a device, as a whole address in any letter case, in an answer, a report and a row, and passes one inside another address", () => {
    const addresses = { deviceAddresses: ["198.51.100.9", "2001:0db8:0000:0000:0000:0000:0000:0009", "::ffff:198.51.100.7", "2001:db8:0:2::9"] };
    expect(() => {
      expectNoSecretsInAnswers(
        [JSON.stringify({ ipAddress: "198.51.100.90" }), JSON.stringify({ ipAddress: "198.51.100.7" }), JSON.stringify({ ipAddress: "2001:0db8:0000:0000:0000:0000:0000:00091" })],
        [new Error("From 198.51.100.91 and 10.198.51.100.9.")],
        addresses,
      );
    }).not.toThrow();
    for (const body of [JSON.stringify({ device: "198.51.100.9" }), JSON.stringify({ device: "2001:0DB8:0000:0000:0000:0000:0000:0009" }), "seen at ::ffff:198.51.100.7, then"]) {
      expect(() => {
        expectNoSecretsInAnswers([body], [], addresses);
      }, body).toThrow("A password or a code reached an answer.");
    }
    expect(() => {
      expectNoSecretsInAnswers([], [new Error("The device 198.51.100.9 differs.")], addresses);
    }).toThrow("A password or a code reached a report.");
    // A sentence's last period and a port end an address, as nothing that cannot make it part of a longer address does.
    // So does a label's colon before it: only an IPv6 group's colon, or two colons or more before an IPv4 address, go on to a longer address.
    for (const text of [
      "BankID saw the device at 198.51.100.9.",
      "BankID saw the device at 198.51.100.9:443",
      "BankID saw the device at 198.51.100.9: no match",
      "BankID saw the device at 2001:0db8:0000:0000:0000:0000:0000:0009.",
      "BankID saw the device at [2001:0db8:0000:0000:0000:0000:0000:0009]:443",
      "device:198.51.100.9",
      "ipAddress:198.51.100.9",
      "BankID saw the device at ip:198.51.100.9",
      "deviceIp:198.51.100.9 differs",
      "face:198.51.100.9",
      "device:2001:db8:0:2::9",
      "BankID saw the device at 2001:db8:0:2::9: no match",
    ]) {
      expect(() => {
        expectNoSecretsInAnswers([], [new Error(text)], addresses);
      }, text).toThrow("A password or a code reached a report.");
      expect(() => {
        expectNoSecretsInAnswers([JSON.stringify({ detail: text })], [], addresses);
      }, text).toThrow("A password or a code reached an answer.");
      expect(holdsSecret(JSON.stringify({ message: text }), addresses), text).toBe(true);
    }
    // A dot with a digit after it, or before it, makes it part of a longer address.
    expect(() => {
      expectNoSecretsInAnswers([], [new Error("Not 198.51.100.9.5, nor 4.198.51.100.9, nor 2001:0db8:0000:0000:0000:0000:0000:0009.1.")], addresses);
    }).not.toThrow();
    // So does the start of an IPv6 address before an IPv4 one, and an IPv6 group before or after an IPv6 one.
    for (const text of ["Not ::ffff:198.51.100.9.", "Not 64:ff9b::198.51.100.9.", "Not 0:0:0:0:0:ffff:198.51.100.9.", "Not 1:2001:db8:0:2::9.", "Not 2001:db8:0:2::9:1."]) {
      expect(() => {
        expectNoSecretsInAnswers([JSON.stringify({ detail: text })], [new Error(text)], addresses);
      }, text).not.toThrow();
      expect(holdsSecret(JSON.stringify({ message: text }), addresses), text).toBe(false);
    }
    expect(holdsSecret(JSON.stringify({ details: { ipAddress: "198.51.100.9" } }), addresses)).toBe(true);
    expect(holdsSecret(JSON.stringify({ kept: `\\x${Buffer.from("198.51.100.9").toString("hex")}` }), addresses)).toBe(true);
    expect(holdsSecret(JSON.stringify({ details: { ipAddress: "198.51.100.90" } }), addresses)).toBe(false);
    expect(holdsSecret(JSON.stringify({ details: { ipAddress: "198.51.100.7" } }), addresses)).toBe(false);
  });
});

describe("the scan of answers and reports for passwords and codes", () => {
  const password = "ett-lösenord-i-klartext";
  const recoveryCode = "ABCD-EFGH-IJKL-MNOP-QRST-UVWX-YZ";
  const code = "482913";
  const secrets = { passwords: [password, recoveryCode, recoveryCode.replaceAll("-", "")], codes: [code] };

  it("lets a recovery code through only in createRecoveryCode's answer, and passes answers and reports that hold none", () => {
    expect(() => {
      expectNoSecretsInAnswers(
        [JSON.stringify({ code: recoveryCode }), "", JSON.stringify({ user: { name: "Lina Ek" }, at: "2090-03-15T10:48:29.130Z", id: "0d1a5c3e-1234-4567-8901-482913123456" })],
        [new Error("A fault at line 4829130.")],
        secrets,
      );
    }).not.toThrow();
  });

  it("fails on a password, a recovery code or a code in an answer that does not need it", () => {
    for (const body of [
      JSON.stringify({ detail: `The password ${password.toUpperCase()} is wrong.` }),
      JSON.stringify({ code: recoveryCode, extra: true }),
      JSON.stringify({ name: recoveryCode.replaceAll("-", "").toLowerCase() }),
      JSON.stringify({ emailCode: code }),
    ]) {
      expect(() => {
        expectNoSecretsInAnswers([body], [], secrets);
      }).toThrow("A password or a code reached an answer.");
    }
  });

  it("fails on a password, a recovery code or a code in a report, as a code's six digits too", () => {
    for (const report of [new Error(`A sign-in failed with ${password}.`), new Error(`A recovery failed with the code ${recoveryCode}.`), new Error(`The code was ${code}.`), `code=${code};`]) {
      expect(() => {
        expectNoSecretsInAnswers([], [report], secrets);
      }).toThrow("A password or a code reached a report.");
    }
  });
});

// A TOTP secret is given once, as the otpauth URI of the one answer that
// makes it: enrolTotp's, and the enrolment in completeSetup's and
// acceptInvitation's. In any other answer or problem, a second answer with
// the same URI, or anything the reporter received, the secret or an otpauth
// URI is a leak, in base32 or in hexadecimal.
describe("the scan of answers and reports for TOTP secrets", () => {
  const secret = newTotpSecret();
  const uri = otpauthUri(secret, "alva.berg@example.com");
  const secrets = { totpSecrets: [secret] };

  it("lets a secret through only in the otpauth URI of the one answer that gives it", () => {
    expect(() => {
      expectNoSecretsInAnswers([JSON.stringify({ otpauthUri: uri }), JSON.stringify({ outcome: "signed-in" })], [new Error("A fault.")], secrets);
    }).not.toThrow();
    expect(() => {
      expectNoSecretsInAnswers([JSON.stringify({ user: { name: "Alva Berg" }, totpEnrolment: { otpauthUri: uri } })], [], secrets);
    }).not.toThrow();
  });

  it("fails on the secret or an otpauth URI in another answer, in a second answer that gives it again, and in a problem", () => {
    for (const bodies of [
      [JSON.stringify({ otpauthUri: uri }), JSON.stringify({ otpauthUri: uri })],
      [JSON.stringify({ otpauthUri: uri, echo: uri })],
      [JSON.stringify({ code: "verification-failed", detail: `The secret ${base32Encode(secret)} is wrong.` })],
      [JSON.stringify({ kept: secret.toString("hex").toUpperCase() })],
      [JSON.stringify({ link: uri })],
    ]) {
      expect(() => {
        expectNoSecretsInAnswers(bodies, [], secrets);
      }).toThrow("A TOTP secret reached an answer.");
    }
  });

  it("fails on the secret or any otpauth URI in a report", () => {
    for (const report of [new Error(`enrolled ${uri}`), `secret=${base32Encode(secret).toLowerCase()}`, new Error(`The key ${secret.toString("hex")} did not open.`), "otpauth://totp/x"]) {
      expect(() => {
        expectNoSecretsInAnswers([], [report], secrets);
      }).toThrow("A TOTP secret reached a report.");
    }
  });
});

// A mail holds the one secret it carries: a link's token, or a code on a
// line of its own. A password, a recovery code, a TOTP secret, another
// mail's token or code, or a second token or code in the same mail, is a
// leak. The fake mail sink keeps every mail, so the scan reads them all.
describe("the scan of mails", () => {
  const password = "ett-lösenord-i-klartext";
  const recoveryCode = "ABCD-EFGH-IJKL-MNOP-QRST-UVWX-YZ";
  const code = "482913";
  const totp = newTotpSecret();
  const secrets = { passwords: [password, recoveryCode, recoveryCode.replaceAll("-", "")], codes: [code], totpSecrets: [totp] };
  const reset = newToken("reset");
  const invitation = newToken("invitation");
  const mails = (): MailMessage[] => [
    resetMail({ to: "alva.berg@example.com", name: "Alva Berg", link: resetLink(MAIL_ORIGIN, reset) }),
    invitationMail({ to: "bo.ek@example.com", name: "Bo Ek", companyName: "Testbolaget Alfa AB", inviterName: "Alva Berg", link: invitationLink(MAIL_ORIGIN, invitation) }),
    emailCodeMail({ to: "alva.ny@example.com", name: "Alva Berg", code }, "sv"),
  ];

  it("lets each mail hold its own link or code", () => {
    expect(() => {
      expectNoSecretsInMails(mails(), secrets);
    }).not.toThrow();
  });

  it("fails on a password, a recovery code or a TOTP secret in a mail", () => {
    for (const name of [`Alva ${password}`, `Alva ${recoveryCode}`, `Alva ${recoveryCode.replaceAll("-", "").toLowerCase()}`, `Alva ${base32Encode(totp)}`, "otpauth://totp/x"]) {
      expect(() => {
        expectNoSecretsInMails([emailCodeMail({ to: "alva.ny@example.com", name, code }, "sv")], secrets);
      }).toThrow("A secret reached a mail that does not carry it.");
    }
  });

  it("fails on an OIDC nonce, a PKCE verifier, a BankID QR start secret, an auto-start token or a QR start token in a mail", () => {
    const nonce = randomBytes(32).toString("base64url");
    // A verifier that the test file kept, which the scan finds though the test names none, and one that the test names.
    const kept = someVerifier();
    const named = randomBytes(48).toString("base64url");
    const qrStartSecret = randomBytes(16).toString("hex");
    const autoStartToken = randomBytes(16).toString("hex");
    const qrStartToken = randomBytes(16).toString("hex");
    const all = { ...secrets, nonces: [nonce], verifiers: [named], qrStartSecrets: [qrStartSecret], autoStartTokens: [autoStartToken], qrStartTokens: [qrStartToken] };
    expect(() => {
      expectNoSecretsInMails(mails(), all);
    }).not.toThrow();
    for (const leak of [nonce, kept, named, qrStartSecret, autoStartToken, qrStartToken]) {
      expect(() => {
        expectNoSecretsInMails([emailCodeMail({ to: "alva.ny@example.com", name: `Alva ${leak}`, code }, "sv")], all);
      }).toThrow("A secret reached a mail that does not carry it.");
    }
  });

  it("fails on a token or a code that is not the mail's own: in the text, a second link, the same link in two mails, a code beside a link", () => {
    const own = mails();
    const [resetOne, invitationOne, codeOne] = own as [MailMessage, MailMessage, MailMessage];
    for (const sent of [
      [{ ...resetOne, text: `${resetOne.text}\nAnd ${invitation}.` }],
      [{ ...resetOne, text: `${resetOne.text}\n${invitationLink(MAIL_ORIGIN, invitation)}` }],
      [resetOne, { ...invitationOne, text: `${invitationOne.text}\n${resetLink(MAIL_ORIGIN, reset)}` }],
      [{ ...resetOne, subject: `Återställ ${reset}` }],
      [{ ...resetOne, text: `${resetOne.text}\n${code}` }],
      [codeOne, { ...invitationOne, text: `${invitationOne.text}\nKod ${code}.` }],
      [{ ...codeOne, text: `${codeOne.text}\nKoden igen: ${code}` }],
      [{ ...codeOne, text: `${codeOne.text}\n123456` }],
    ]) {
      expect(() => {
        expectNoSecretsInMails(sent, secrets);
      }).toThrow("A secret reached a mail that does not carry it.");
    }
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
  // A compatible client's code is nfe_ and 36 hexadecimal digits (slice 2e, D17).
  const compatibleCode = newCompatibleCode();
  const compatibleApproval = JSON.stringify({ redirectTo: `https://program.example.com/callback?code=${compatibleCode}&state=made-up-state` });

  function scan(bodies: string[], reports: unknown[] = []): void {
    expectNoTokensButIssued({ bodies, reports });
  }

  it("lets the tokens through in the answers that issue them", () => {
    expect(() => {
      scan([tokens, approval, compatibleApproval, JSON.stringify({ access_token: access, token_type: "Bearer", expires_in: 3600, scope: "profile" }), ""]);
    }).not.toThrow();
  });

  it("fails on an issued token in any later answer, and in a report", () => {
    const leaks: [string[], unknown[]][] = [
      [[tokens, JSON.stringify({ error: "invalid_grant", error_description: `The refresh token ${refreshed} was used before.` })], []],
      [[tokens, JSON.stringify({ code: "authentication-required", detail: `No ${access}.` })], []],
      [[approval, JSON.stringify({ error: "invalid_grant", error_description: `The code ${code} was used.` })], []],
      [[tokens], [new Error(`It failed for ${refreshed}.`)]],
      [[compatibleApproval, JSON.stringify({ code: "authorization-request-invalid", detail: `No ${compatibleCode}.` })], []],
      [[compatibleApproval], [new Error(`It failed for ${compatibleCode}.`)]],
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
      JSON.stringify({ redirectTo: `https://program.example.com/callback?code=${compatibleCode}&state=${newCompatibleCode()}` }),
      JSON.stringify({ redirectTo: `https://program.example.com/callback?code=${compatibleCode}&code=${newCompatibleCode()}` }),
      JSON.stringify({ redirectTo: `https://program.example.com/callback?code=${compatibleCode}a` }),
      JSON.stringify({ redirectTo: `https://program.example.com/callback?code=${compatibleCode.toUpperCase().replace("NFE_", "nfe_")}` }),
      JSON.stringify({ redirectTo: `https://program.example.com/callback?state=${compatibleCode}` }),
      JSON.stringify({ access_token: compatibleCode, token_type: "Bearer", expires_in: 3600, scope: "profile" }),
    ];
    for (const leak of leaks) {
      expect(() => {
        scan([leak]);
      }, leak).toThrow("A token reached an answer, a tool result or a report.");
    }
  });
});

// A compatible client's tokens (slice 2e, D17, D18): an access token, which
// is a JWT and has no prefix of NortFox's, and a refresh token, nfh_ and 36
// hexadecimal digits. The token step's good answer may hold one of each, or
// the access token alone, as client credentials get it, and nothing else may
// hold either. A JWT is random over hundreds of characters,
// so it may hold another token's pattern by chance, and is read whole.
describe("the scans and a compatible client's tokens", () => {
  const key = newSigningKey();
  const newAccessToken = (): string => signAccessToken(key, { userNumber: 1, databaseNumber: 100001, clientId: newClientId(), scopes: ["bookkeeping"], at: new Date("2090-03-15T10:00:00.000Z") });
  const access = newAccessToken();
  const refreshed = newCompatibleRefreshToken();
  const answer = (changes: Readonly<Record<string, unknown>> = {}): string =>
    JSON.stringify({ access_token: access, expires_in: 3600, token_type: "bearer", scope: "bookkeeping", refresh_token: refreshed, ...changes });

  function scan(bodies: string[], reports: unknown[] = []): void {
    expectNoTokensButIssued({ bodies, reports });
  }

  it("find each, once and whole, in any text", () => {
    expect(tokensIn(answer())).toEqual([access, refreshed]);
    expect(tokensIn(`token=${access}; and ${refreshed}.`)).toEqual([access, refreshed]);
    expect(tokensIn(JSON.stringify({ id: "0d1a5c3e-1234-4567-8901-123456789012", details: { token: access } }))).toEqual([access]);
    // One whose signature holds the pattern of another token is one token.
    const byChance = `${access.slice(0, -60)}nfo_${"A".repeat(56)}`;
    expect(tokensIn(byChance)).toEqual([byChance]);
  });

  it("let both through in the answer that gives them, and in no other", () => {
    expect(() => {
      scan([answer(), answer({ refresh_token: undefined }), ""]);
    }).not.toThrow();
    const leaks: [string[], unknown[]][] = [
      [[answer(), JSON.stringify({ message: "unauthorized", token: access })], []],
      [[answer(), JSON.stringify({ error: "invalid_grant", error_description: `No ${refreshed}.` })], []],
      [[answer()], [new Error(`It failed for ${access}.`)]],
      [[answer()], [new Error(`It failed for ${refreshed}.`)]],
    ];
    for (const [bodies, reports] of leaks) {
      expect(() => {
        scan(bodies, reports);
      }).toThrow("A token reached an answer, a tool result or a report.");
    }
  });

  it("fail on such an answer with another field or another kind of token, or with a second token", () => {
    for (const leak of [
      answer({ note: "x" }),
      answer({ refresh_token: newToken("mcpRefresh") }),
      answer({ refresh_token: access }),
      answer({ access_token: newToken("mcpAccess") }),
      answer({ access_token: refreshed }),
      answer({ access_token: `${access} ${newAccessToken()}` }),
      answer({ scope: `bookkeeping ${refreshed}` }),
      answer({ token_type: "Bearer" }),
      answer({ token_type: refreshed }),
      answer({ expires_in: refreshed }),
      // The same with no refresh token, and one that is there and is none.
      answer({ refresh_token: undefined, note: "x" }),
      answer({ refresh_token: undefined, access_token: newToken("mcpAccess") }),
      answer({ refresh_token: undefined, token_type: "Bearer" }),
      answer({ refresh_token: null }),
    ]) {
      expect(() => {
        scan([leak]);
      }, leak).toThrow("A token reached an answer, a tool result or a report.");
    }
  });

  it("read a list's cursor by its form beside one, and take no other text of three parts for one", () => {
    const cursor = signCursor(CURSOR_KEY, { operationId: "listCustomers", companyId: "5d1e7c3a-9b2f-4e8d-a6c4-1f0e2d3c4b5a" }, ["Testbolaget AB"]);
    expect(tokensIn(JSON.stringify({ nextCursor: cursor, note: access }))).toEqual([access]);
    expect(tokensIn("at Object.handler.run (src/api/operation.ts:12:3) of nortfox.example.com")).toEqual([]);
  });
});

// A compatible client's secret is nfx_ and 28 letters and digits, the
// established length (slice 2e, D17; the owner's choice B of 2026-12-03),
// shorter than a token's 43. The scans take both lengths, so a leaked
// secret fails them as a token does, in an answer, a report, a mail and a
// row; a public client id, nfg_ and 8, is no secret.
describe("the scans and a compatible client's secret", () => {
  const secret = newClientSecret();
  const clientId = newClientId();

  it("find a secret of nfx_ and 28 characters, and still a token of 43, in an answer, a report and a row", () => {
    for (const leak of [secret, newToken("apiToken")]) {
      expect(() => {
        expectNoTokens([JSON.stringify({ clientId, note: leak })]);
      }).toThrow("A token reached an answer, a tool result or a report.");
      expect(() => {
        expectNoTokensButChallenges([], [new Error(`It failed for ${leak}.`)]);
      }).toThrow("A token reached an answer, a tool result or a report.");
      expect(tokensIn(JSON.stringify({ id: "0d1a5c3e-1234-4567-8901-123456789012", details: { secret: leak } }))).toEqual([leak]);
    }
    expect(tokensIn(`${secret} ${newToken("session")}`)).toHaveLength(2);
  });

  it("still find a token of 43 characters of every other kind, whole, in a text and on a link's line", () => {
    for (const kind of Object.keys(TOKEN_LETTERS) as TokenKind[]) {
      const token = newToken(kind);
      expect(tokensIn(JSON.stringify({ kind, note: `${token} and more` })), kind).toEqual([token]);
      expect(LINK_LINE.exec(`${MAIL_ORIGIN}/x/${token}`)?.[1], kind).toBe(token);
    }
  });

  it("find such a secret in a mail, as a token, also on a link's own line beside another", () => {
    const mail: MailMessage = resetMail({ to: "alva.berg@example.com", name: "Alva Berg", link: resetLink(MAIL_ORIGIN, newToken("reset")) });
    expect(() => {
      expectNoSecretsInMails([{ ...mail, text: `${mail.text}\nAnd ${secret}.` }], {});
    }).toThrow("A secret reached a mail that does not carry it.");
    expect(LINK_LINE.exec(`${MAIL_ORIGIN}/x/${secret}`)?.[1]).toBe(secret);
    expect(LINK_LINE.exec(`${MAIL_ORIGIN}/x/${newToken("reset")}`)?.[1]).toMatch(/^nfp_/);
  });

  it("take a public client id, nfg_ and 8 letters and digits, for no secret", () => {
    expect(tokensIn(JSON.stringify({ client: { clientId, clientName: "Testprogrammet" } }))).toEqual([]);
    expect(() => {
      expectNoTokens([JSON.stringify({ clientId })]);
    }).not.toThrow();
    // Nor anything shorter than the secret: 27 characters after the prefix.
    expect(tokensIn(secret.slice(0, -1))).toEqual([]);
  });
});
