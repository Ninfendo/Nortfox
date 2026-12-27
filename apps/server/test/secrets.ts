// SPDX-License-Identifier: AGPL-3.0-only

// The two secret scans (docs/api.md; db/README.md). Every sign-in, token,
// TOTP, recovery and verification test ends with both:
//
// - expectNoTokens reads what the server gave or told: answers, problems,
//   tool results and what the reporter received. It fails on any token of
//   NortFox's (nf, a letter, an underscore and 43 characters), or a
//   compatible client's secret (nfx_ and 28 letters and digits), code,
//   refresh token or access token, which is a JWT (slice 2e), that the
//   test did not expect there. A login challenge in the answer of
//   loginWithPassword is expected, a BankID order's id (nfb_) in the answer
//   of the start that gives it, and the code and tokens of an MCP client's or
//   a compatible client's login in the answer that issues each
//   (test/oauth.ts), in that answer only; an OIDC
//   request's state (nff_) in the address that a start gives, and an MCP
//   client's request id (nfq_) or a compatible client's (nfw_) in the
//   consent page's address that an OIDC sign-in sends the browser back to,
//   each in that answer only, where the address's nonce and PKCE challenge
//   are read by their form, since a value made at random may hold a token's
//   pattern by chance (ANY_TOKEN); a session's token never is, since it comes
//   only in a cookie. A list's cursor is read by its form anywhere: the sort
//   key it holds, and not its signature, which is such a value
//   (withCursorsRead). It also fails on any PKCE verifier that the test file
//   kept (below), in any answer. Beside it, expectNoSecretsInAnswers fails on any password, recovery code
//   or code of six digits that the test sent, was shown or was mailed, in an
//   answer that does not need it or in what the reporter received: only
//   createRecoveryCode's answer shows a recovery code, once, and no answer
//   ever shows a password or a code (test/sign-in.ts gathers them). It fails
//   on a TOTP secret of the test, in base32 or in hexadecimal, or any
//   otpauth URI, outside the otpauthUri of the one answer that gives it, and
//   in what the reporter received; on a QR start secret that a BankID
//   provider gave, in any answer and any report; and on an OIDC request's
//   nonce in any report, and in any answer but the start's that gives the
//   provider's address, which carries it. expectNoBankIdTokensInAnswers
//   fails on a BankID auto-start token or QR start token in any report, and
//   in any answer but the start's that gives them and, for the QR start
//   token, a pending collect's QR data: so no stored answer that a repeat
//   shows, and no problem, holds one. An address that BankID saw on a
//   device fails in any answer, any report and any row: the server compares
//   it once, in memory, and keeps it nowhere (slice 2f). It counts as a
//   whole address, in any letter case, and in a row as the hexadecimal of
//   its text too. A test writes each in lower case, in a form that no
//   request of the test has, so the sign-in entries, which hold the
//   request's address, stay in the scan.
// - expectNoSecretsInMails reads every mail that the fake mail sink kept. A
//   mail carries one secret, a link's token or a code on a line of its own,
//   and holds no other: no password, recovery code or TOTP secret, no token
//   or code but its own, no link or code of another mail, no OIDC nonce or
//   PKCE verifier, and no BankID QR start secret, auto-start token or QR
//   start token.
//
// The secrets of the test identity providers count as passwords in every
// scan: NortFox's client secrets there, Apple's key and the client secrets
// that NortFox signed, and each authorization code, ID token and access
// token that a provider gave (test/identity-provider.ts), and each
// provider's code that a sign-in app sent a callback (test/sign-in.ts).
// - expectNoSecretsAtRest reads, as the cluster's superuser, every column of
//   every table in ledger, audit and access, as text. It fails on any token,
//   but reads a nonce or a PKCE challenge in its own column by its form
//   (tokensAtRest), and on any password, TOTP secret, code, PKCE verifier
//   or BankID QR start secret that the test used, in clear; and on an OIDC
//   request's nonce
//   anywhere but in its own row's nonce column, which keeps it to check the
//   ID token: a nonce is no credential, and the provider's ID token carries it
//   back. It fails on a BankID auto-start token anywhere, and on a QR start
//   token anywhere but in its order's own qr_start_token column, which each
//   collect makes the QR data from. A password, a secret or a verifier counts anywhere in a
//   row, in any letter case. A code of six digits counts as a whole JSON
//   string, so the digits of a time or an id are no hit. Nor is a
//   transaction id: to_jsonb writes an xid8 as a JSON string of digits, which
//   can be a code's. So the scan sets the value of each xid8 column to null
//   before it looks for a code, at the top level of a row and of the old and
//   the new row in audit.history, and no column of another type may have the
//   name of one. The sign-in apps keep every password and code they send, and
//   test/sign-in.ts gives them to the scan.
//
// A PKCE verifier has no prefix to find it by, so the test file keeps each
// one it uses: test/oauth.ts every one that someVerifier makes, and
// test/sign-in.ts every code_verifier that a sign-in app sends, as a form or
// as JSON, such as one that an MCP client's own library made; and the test
// identity provider every one that NortFox sent its token endpoint
// (test/identity-provider.ts). Both scans look for every verifier kept, also
// when the test names none.

import { expect } from "vitest";
import { base32Encode } from "../src/auth/totp.ts";
import type { MailMessage } from "../src/mail/mailer.ts";
import type { TestDatabase } from "./database.ts";

/**
 * A token of any kind, anywhere in a text: nf, a letter, an underscore and
 * 43 characters, or of the compatible login (slice 2e, D17), a client's
 * secret, nfx_ and 28 letters and digits, or its code or refresh token, nfe_
 * or nfh_ and 36 hexadecimal digits. The range takes them all, and a public client id,
 * nfg_ and 8, is no secret. It has no boundary, so it finds a token written
 * straight after other characters: after another value in a log, or after
 * %2F or %3D in an encoded address. So it matches inside a longer random
 * value by chance: a value of 43 characters of base64url holds nf, a letter,
 * an underscore and 28 characters more about once in 50,000 (#172). The
 * scans read such a value by its form (RANDOM_VALUE) where they know it is
 * one: the nonce and the PKCE challenge of an OIDC start's address
 * (isOidcLocationAnswer), and the columns that hold them (tokensAtRest); and
 * a list's cursor, whose signature is such a value, anywhere (tokensIn).
 */
export const ANY_TOKEN = /nf[a-z]_[A-Za-z0-9_-]{28,43}/g;

/**
 * A JWT anywhere in a text, as a compatible client's access token is one
 * (slice 2e, D18): three parts of base64url with a point between them, the
 * first a JSON object that begins with a name. Its signature is made at
 * random, so it may hold ANY_TOKEN by chance, and tokensIn reads it whole. A
 * list's cursor has two parts.
 */
export const ANY_JWT = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/;

/** A token of any kind: a JWT whole, or one with a prefix of NortFox's. */
const ANY = new RegExp(`${ANY_JWT.source}|${ANY_TOKEN.source}`, "g");

/**
 * A list's cursor in a text, as signCursor writes it (src/api/cursor.ts):
 * base64url of its payload, a point, and its signature, 43 characters of
 * base64url, with no character of base64url before or after it. So a
 * character glued before the cursor is in its payload. The pattern starts
 * only where a run of base64url starts, so a long run takes time in step
 * with its length, not with its square.
 */
const CURSOR = /(?<![A-Za-z0-9_-])([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g;

/**
 * The sort key in a cursor's payload, when the payload is exactly what
 * signCursor makes of one: base64url of {"v":1,"after":[...]}, with strings
 * only. Any other text, also one that decodes to the same JSON, gives
 * undefined.
 */
function cursorSortKey(payload: string): readonly string[] | undefined {
  const parsed = parsedBody(Buffer.from(payload, "base64url").toString("utf8"));
  if (!isObject(parsed) || Object.keys(parsed).join() !== "v,after") {
    return undefined;
  }
  const { v, after } = parsed;
  if (v !== 1 || !Array.isArray(after) || !after.every((part) => typeof part === "string")) {
    return undefined;
  }
  return Buffer.from(JSON.stringify({ v, after }), "utf8").toString("base64url") === payload ? after : undefined;
}

/**
 * A text with each list's cursor in it read by its form: the sort key that
 * its payload holds, each part on a line of its own, in the cursor's place.
 * The payload is exactly the base64url of the sort key (cursorSortKey), so
 * it holds nothing more. The signature is not read: it is an HMAC over ids
 * that each run makes at random, so it may hold a token's pattern by chance
 * (#172), and it is shorter than a token of NortFox's, 47 characters, so it
 * holds none whole. A compatible client's secret, 32 characters, and its
 * code, 40, would fit, but no list gives either. A token glued to a cursor,
 * before or after it, or in its sort key, is still found: glued, the text is
 * no cursor, and is read whole.
 */
function withCursorsRead(text: string): string {
  return text.replace(CURSOR, (cursor, payload: string) => {
    const after = cursorSortKey(payload);
    return after === undefined ? cursor : ["", ...after, ""].join("\n");
  });
}

/**
 * A value made at random, as an OIDC request's nonce (32 random bytes) and a
 * PKCE challenge (RFC 7636, 4.2) are: 43 characters of base64url. It is
 * shorter than a token of NortFox's, 47 characters, so it holds none whole.
 * A compatible client's secret, 32 characters, and its code, 40, would fit,
 * but no step puts either in a nonce or a PKCE challenge, and only those are
 * read by this form.
 */
const RANDOM_VALUE = /^[A-Za-z0-9_-]{43}$/;

/** A value as the scan reads it: an Error by its message, stack and causes; anything else as JSON, or as text. */
function textOf(value: unknown): string {
  if (value instanceof Error) {
    return [value.message, value.stack ?? "", textOf(value.cause)].join("\n");
  }
  if (typeof value === "string") {
    return value;
  }
  return jsonOf(value) ?? String(value);
}

/** A PKCE verifier's form: 43 to 128 unreserved characters (RFC 7636, 4.1). */
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;

/** Every PKCE verifier that the test file made or sent. */
const verifiers = new Set<string>();

/** Keeps a PKCE verifier that the test made or sent, for both scans. A text that is no verifier by its form, such as a wrong one that a test sends on purpose, is not kept. */
export function keepVerifier(value: string): void {
  if (VERIFIER.test(value)) {
    verifiers.add(value);
  }
}

/** Keeps the code_verifier of a request's body: a form, as text or as URLSearchParams, or JSON. Any other body holds none. */
export function keepVerifiersOf(body: unknown): void {
  let fields: URLSearchParams | undefined;
  if (body instanceof URLSearchParams) {
    fields = body;
  } else if (typeof body === "string") {
    const parsed = parsedBody(body);
    if (typeof parsed === "object" && parsed !== null) {
      const value = (parsed as { code_verifier?: unknown }).code_verifier;
      if (typeof value === "string") {
        keepVerifier(value);
      }
      return;
    }
    fields = new URLSearchParams(body);
  }
  for (const value of fields?.getAll("code_verifier") ?? []) {
    keepVerifier(value);
  }
}

/** Every PKCE verifier that the test file kept. */
export function keptVerifiers(): readonly string[] {
  return [...verifiers];
}

/**
 * The secrets of the test identity providers of the test file: NortFox's
 * client secrets there, Apple's key and the client secrets that NortFox
 * signed with it, and each authorization code, ID token and access token
 * that a provider gave; and each provider's code that a sign-in app sent
 * NortFox's callback.
 */
const providerSecrets = new Set<string>();

/** The nonces of the OIDC requests that a test identity provider of the test file saw. */
const nonces = new Set<string>();

/** Keeps a secret of a test identity provider, which no answer, report, mail or row may hold. */
export function keepProviderSecret(value: string): void {
  if (value !== "") {
    providerSecrets.add(value);
  }
}

/**
 * Keeps a provider's authorization code that a test sent NortFox, as a
 * secret of the provider's. A short code, such as "c0de", which a test
 * makes up on purpose, is not kept, since any text could hold it; nor is
 * one longer than NortFox takes (4096 characters).
 */
export function keepProviderCode(value: string | null): void {
  if (value !== null && value.length >= 20 && value.length <= 4096) {
    providerSecrets.add(value);
  }
}

/** Keeps the nonce of an OIDC request. */
export function keepNonce(value: string): void {
  if (value !== "") {
    nonces.add(value);
  }
}

/** The secrets of the test identity providers, and the codes and tokens they gave, and the nonces they saw, that the test file kept. */
export function keptProviderSecrets(): { readonly secrets: readonly string[]; readonly nonces: readonly string[] } {
  return { secrets: [...providerSecrets], nonces: [...nonces] };
}

/** A value as JSON, or undefined for a value that JSON has no form for, such as undefined, which JSON.stringify gives back so. */
function jsonOf(value: unknown): string | undefined {
  return JSON.stringify(value);
}

/** The tokens in a value, in the order they come, where a list's cursor is read by its form (withCursorsRead). */
export function tokensIn(value: unknown): string[] {
  return [...withCursorsRead(textOf(value)).matchAll(ANY)].map((match) => match[0]);
}

/**
 * The columns that hold a value made at random, which the database holds to
 * 43 characters of base64url: an OIDC request's nonce, and the PKCE
 * challenge that a client sent, in its request and in its code.
 */
const RANDOM_COLUMNS: Readonly<Partial<Record<string, readonly string[]>>> = {
  "access.oidc_requests": ["nonce"],
  "access.oauth_requests": ["code_challenge"],
  "access.oauth_codes": ["code_challenge"],
  "access.compatible_requests": ["code_challenge"],
  "access.compatible_codes": ["code_challenge"],
};

/**
 * The tokens in a row of `table`, as JSON text, as the scan of the database
 * reads them: every column for a token's pattern (ANY_TOKEN), but a column of
 * RANDOM_COLUMNS whose value has the form of a random value (RANDOM_VALUE),
 * which may hold the pattern by chance and holds no token whole. Such a
 * column with any other value is read for the pattern too.
 */
export function tokensAtRest(table: string, row: string): string[] {
  const columns = RANDOM_COLUMNS[table] ?? [];
  const parsed = parsedBody(row);
  if (columns.length === 0 || !isObject(parsed)) {
    return tokensIn(row);
  }
  for (const column of columns) {
    const value = parsed[column];
    if (typeof value === "string" && RANDOM_VALUE.test(value)) {
      parsed[column] = null;
    }
  }
  return tokensIn(JSON.stringify(parsed));
}

/** Fails when any of the values holds a PKCE verifier that the test file kept. */
export function expectNoVerifiers(values: readonly unknown[]): void {
  const texts = values.map(textOf);
  const found = keptVerifiers().filter((verifier) => texts.some((text) => text.includes(verifier)));
  expect(found, "A PKCE verifier reached an answer, a tool result or a report.").toEqual([]);
}

/** Fails when any of the values holds a token that is not in `expected`, or a PKCE verifier that the test file kept. */
export function expectNoTokens(values: readonly unknown[], expected: readonly string[] = []): void {
  const allowed = new Set(expected);
  const found = values.flatMap(tokensIn).filter((token) => !allowed.has(token));
  expect(found, "A token reached an answer, a tool result or a report.").toEqual([]);
  expectNoVerifiers(values);
}

/** A body as JSON, or undefined when it is none, such as the empty body of a 204. */
export function parsedBody(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return undefined;
  }
}

/** Whether a body is loginWithPassword's answer of the TOTP step: its outcome and its challenge, and nothing else. */
function isChallengeAnswer(body: string): boolean {
  const parsed = parsedBody(body);
  return (
    typeof parsed === "object" &&
    parsed !== null &&
    Object.keys(parsed).sort().join() === "challenge,outcome" &&
    (parsed as { outcome?: unknown }).outcome === "totp-required" &&
    /^nfc_[A-Za-z0-9_-]{43}$/.test(String((parsed as { challenge?: unknown }).challenge))
  );
}

/**
 * Whether a body is the answer of startBankIdLogin or of
 * startBankIdVerification, which gives a BankID order's id: the order id, the
 * kind, and the QR data of an order for another device or the auto-start
 * token of one for this device, and nothing else, with no other token.
 */
function isBankIdOrderAnswer(body: string): boolean {
  const parsed = parsedBody(body);
  const fields = typeof parsed === "object" && parsed !== null ? Object.keys(parsed).sort().join() : "";
  const { orderId, kind, autoStartToken, qrData } = (parsed ?? {}) as Readonly<Record<string, unknown>>;
  const byKind = (kind === "other-device" && fields === "kind,orderId,qrData") || (kind === "this-device" && fields === "autoStartToken,kind,orderId");
  return byKind && /^nfb_[A-Za-z0-9_-]{43}$/.test(String(orderId)) && tokensIn(`${String(autoStartToken)} ${String(qrData)}`).length === 0;
}

/** The parameters of a provider's address that hold a value made at random: the request's nonce, and the PKCE challenge of its verifier. */
const RANDOM_PARAMETERS = ["nonce", "code_challenge"];

/**
 * Whether a body is the answer of an OIDC start or callback that sends the
 * browser on: its location alone, which holds a token only in one
 * parameter, once and whole: the state (nff_) of the provider's address that
 * startOidcLogin or startOidcLink gives, or the request id (nfq_ or nfw_) of the
 * consent page's address that completeOidcLogin sends the browser back to.
 * The provider's address also carries the nonce and the PKCE challenge,
 * each at most once: values made at random, which may hold a token's
 * pattern by chance (#172), so each is read by its form (RANDOM_VALUE).
 * The rest of the address, its other parameters decoded, holds no token,
 * also none glued to other characters. The address is in the URL parser's
 * own form, as the server writes it, so the parsed address that the scan
 * reads holds all of the answer's text.
 */
export function isOidcLocationAnswer(body: string): boolean {
  const parsed = parsedBody(body);
  if (typeof parsed !== "object" || parsed === null || Object.keys(parsed).join() !== "location") {
    return false;
  }
  const { location } = parsed as { readonly location: unknown };
  if (typeof location !== "string" || !URL.canParse(location)) {
    return false;
  }
  const url = new URL(location);
  // The parser drops a path segment before a dot segment, and a token in it with it: an address that parsing changes is refused.
  if (url.href !== location) {
    return false;
  }
  const consent = url.pathname === "/oauth/authorize";
  const name = consent ? "request" : "state";
  const carried = url.searchParams.getAll(name);
  if (carried.length !== 1 || !(consent ? /^nf[qw]_[A-Za-z0-9_-]{43}$/ : /^nff_[A-Za-z0-9_-]{43}$/).test(carried[0] ?? "")) {
    return false;
  }
  url.searchParams.delete(name);
  for (const parameter of consent ? [] : RANDOM_PARAMETERS) {
    const values = url.searchParams.getAll(parameter);
    if (values.length > 1 || values.some((value) => !RANDOM_VALUE.test(value))) {
      return false;
    }
    url.searchParams.delete(parameter);
  }
  return tokensIn(url.href).length === 0 && tokensIn([...url.searchParams].flat().join("\n")).length === 0;
}

/**
 * Fails on any token in the answers' bodies but the challenge in the answer
 * of loginWithPassword that gives it, a BankID order's id in the answer of
 * the start that gives it, and the tokens of an answer that `issuing` takes
 * as one that gives them, such as the MCP login's token answer
 * (test/oauth.ts); and on any token at all in what the reporter received.
 * Each is let through only in the answer that gives it, so a challenge, an
 * order's id or a token that comes back in a later answer, a problem or a
 * report fails too. A PKCE verifier that the test file kept fails in any
 * answer, one that issues tokens too.
 */
export function expectNoTokensButChallenges(bodies: readonly string[], reports: readonly unknown[], issuing: (body: string) => boolean = () => false): void {
  expectNoVerifiers(bodies);
  expectNoTokens(bodies.filter((body) => !isChallengeAnswer(body) && !isBankIdOrderAnswer(body) && !isOidcLocationAnswer(body) && !issuing(body)));
  expectNoTokens(reports);
}

/** A recovery code as createRecoveryCode's answer shows it: 26 characters of base32 in groups of four. */
export const RECOVERY_CODE_SHOWN = /[A-Z2-7]{4}(-[A-Z2-7]{4}){5}-[A-Z2-7]{2}/g;

/** Whether a body is createRecoveryCode's answer: its one field, the code it shows once, and nothing else. */
export function isRecoveryCodeAnswer(body: string): boolean {
  const parsed = parsedBody(body);
  return (
    typeof parsed === "object" &&
    parsed !== null &&
    Object.keys(parsed).join() === "code" &&
    new RegExp(`^${RECOVERY_CODE_SHOWN.source}$`).test(String((parsed as { code?: unknown }).code))
  );
}

/**
 * What, in a lower-case text, makes an address part of a longer address,
 * each read at a place in the text by its lastIndex. Before an IPv4 address:
 * a digit, a letter, a dot after a digit, or the start of an IPv6 address
 * with two colons or more, such as ::ffff: or 64:ff9b::. Before an IPv6
 * address: a digit, a letter, a dot after a digit, a whole group of one to
 * four hex digits with its colon, or a double colon. After an IPv4 address:
 * a digit, a letter, or a dot before a digit. After an IPv6 address: the
 * same, or a colon before a hex digit.
 */
const LONGER_ADDRESS = {
  beforeIpv4: /(?<=[0-9a-z]|[0-9]\.|(?:^|[^0-9a-z])(?:[0-9a-f]{0,4}:){2,})/y,
  beforeIpv6: /(?<=[0-9a-z]|[0-9]\.|(?:^|[^0-9a-z])[0-9a-f]{1,4}:|::)/y,
  afterIpv4: /(?=[0-9a-z]|\.[0-9])/y,
  afterIpv6: /(?=[0-9a-z]|\.[0-9]|:[0-9a-f])/y,
};

/** Whether `pattern`, one of LONGER_ADDRESS's, holds at `place` in `text`. */
function holdsAt(pattern: RegExp, text: string, place: number): boolean {
  pattern.lastIndex = place;
  return pattern.test(text);
}

/**
 * Whether a text holds one of the addresses that BankID saw on a device, as a
 * whole address, in any letter case: nothing beside it makes it part of a
 * longer address (LONGER_ADDRESS). So a sentence's last period ends an
 * address, and so do a port after an IPv4 address and a label's colon before
 * an address, as in "device:198.51.100.9".
 */
function holdsDeviceAddress(text: string, secrets: SecretsInClear): boolean {
  const folded = text.toLowerCase();
  return (secrets.deviceAddresses ?? []).some((address) => {
    const sought = address.toLowerCase();
    const ipv6 = sought.includes(":");
    const longerBefore = ipv6 ? LONGER_ADDRESS.beforeIpv6 : LONGER_ADDRESS.beforeIpv4;
    const longerAfter = ipv6 ? LONGER_ADDRESS.afterIpv6 : LONGER_ADDRESS.afterIpv4;
    for (let found = folded.indexOf(sought); found !== -1; found = folded.indexOf(sought, found + 1)) {
      if (!holdsAt(longerBefore, folded, found) && !holdsAt(longerAfter, folded, found + sought.length)) {
        return true;
      }
    }
    return false;
  });
}

/** Whether a text, such as a report's message and stack, holds a password, a BankID QR start secret or an OIDC nonce anywhere, in any letter case, a code as six digits with no digit beside them, or a device's address that BankID saw. */
function textHoldsSecret(text: string, secrets: SecretsInClear): boolean {
  const folded = text.toLowerCase();
  const passwords = [...(secrets.passwords ?? []), ...(secrets.qrStartSecrets ?? []), ...(secrets.nonces ?? [])].filter((password) => password !== "");
  const codes = (secrets.codes ?? []).filter((code) => code !== "");
  const holdsCode = (code: string): boolean => (/^[0-9]+$/.test(code) ? new RegExp(`(?<![0-9])${code}(?![0-9])`).test(text) : text.includes(code));
  return passwords.some((password) => folded.includes(password.toLowerCase())) || codes.some(holdsCode) || holdsDeviceAddress(text, secrets);
}

/** Each TOTP secret as a text may hold it: in base32, as an otpauth URI does, and in hexadecimal. */
function totpTexts(secrets: SecretsInClear): string[] {
  return (secrets.totpSecrets ?? []).flatMap((secret) => [base32Encode(secret), Buffer.from(secret).toString("hex")]);
}

/** Whether a text holds an otpauth URI, or a TOTP secret of `texts`, in any letter case. */
function holdsTotp(text: string, texts: readonly string[]): boolean {
  const folded = text.toLowerCase();
  return folded.includes("otpauth:") || texts.some((secret) => folded.includes(secret.toLowerCase()));
}

/** The values of every field named otpauthUri in a value, at any depth: the URIs an answer gives. */
function otpauthUrisOf(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap(otpauthUrisOf);
  }
  if (!isObject(value)) {
    return [];
  }
  return Object.entries(value).flatMap(([name, item]) => (name === "otpauthUri" && typeof item === "string" ? [item] : otpauthUrisOf(item)));
}

/** A value without the fields named otpauthUri, at any depth. */
function withoutOtpauthUris(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withoutOtpauthUris);
  }
  if (!isObject(value)) {
    return value;
  }
  return Object.fromEntries(Object.entries(value).flatMap(([name, item]) => (name === "otpauthUri" && typeof item === "string" ? [] : [[name, withoutOtpauthUris(item)]])));
}

/**
 * Fails on a password, a recovery code or a code of the test, `secrets`,
 * in an answer that does not need it or in what the reporter received: in an
 * answer anywhere, a code as a whole JSON string; in a report anywhere, a
 * code as its six digits. Only createRecoveryCode's answer shows a recovery
 * code, once (isRecoveryCodeAnswer), and no answer ever shows a password or a
 * code. A TOTP secret of the test, or any otpauth URI, is let through only
 * in the otpauthUri field of an answer, and each URI in one answer only: the
 * one that gives it. Anywhere else in an answer, and anywhere in a report,
 * it fails.
 */
export function expectNoSecretsInAnswers(bodies: readonly string[], reports: readonly unknown[], secrets: SecretsInClear): void {
  const sought: SecretsInClear = {
    passwords: secrets.passwords ?? [],
    qrStartSecrets: secrets.qrStartSecrets ?? [],
    codes: (secrets.codes ?? []).filter((code) => code !== ""),
    deviceAddresses: secrets.deviceAddresses ?? [],
  };
  const holds = holdsSecretOf(sought);
  const inAnswers = bodies.filter((body) => !isRecoveryCodeAnswer(body) && holds(body));
  expect(inAnswers.length, "A password or a code reached an answer.").toBe(0);
  const nonces = (secrets.nonces ?? []).filter((nonce) => nonce !== "");
  const withNonce = bodies.filter((body) => !isOidcLocationAnswer(body) && nonces.some((nonce) => body.includes(nonce)));
  expect(withNonce.length, "An OIDC nonce reached an answer other than the start that gives it.").toBe(0);
  const inReports = reports.map(textOf).filter((text) => textHoldsSecret(text, secrets));
  expect(inReports.length, "A password or a code reached a report.").toBe(0);
  const totp = totpTexts(secrets);
  const given = bodies.flatMap((body) => otpauthUrisOf(parsedBody(body)));
  const outside = bodies.filter((body) => {
    const parsed = parsedBody(body);
    return holdsTotp(parsed === undefined ? body : JSON.stringify(withoutOtpauthUris(parsed)), totp);
  });
  expect(outside.length + given.length - new Set(given).size, "A TOTP secret reached an answer.").toBe(0);
  const totpInReports = reports.map(textOf).filter((text) => holdsTotp(text, totp));
  expect(totpInReports.length, "A TOTP secret reached a report.").toBe(0);
}

/** A line of a mail that is a link, and its token: the one secret of a mail that carries a link. It takes the lengths that ANY_TOKEN takes. */
export const LINK_LINE = /^https:\/\/\S+\/(nf[a-z]_[A-Za-z0-9_-]{28,43})$/;

/** A line of a mail that is a code of six digits: the one secret of a mail that carries a code. */
const CODE_LINE = /^[0-9]{6}$/;

/**
 * Fails on a secret in a mail that does not carry it. A mail carries at most
 * one secret: a link's token, on the link's own line, or a code, on a line
 * of its own; and each in one mail only. Its subject and the rest of its
 * text hold no token and no code of six digits that the test used or that a
 * mail carries, and no mail holds a password, a recovery code, a TOTP secret
 * or an otpauth URI, an OIDC nonce, a PKCE verifier (those of `secrets` and
 * every one that the test file kept), a BankID QR start secret, auto-start
 * token or QR start token. The expectation tells how many mails, never the
 * secrets.
 */
export function expectNoSecretsInMails(messages: readonly MailMessage[], secrets: SecretsInClear): void {
  const carried = messages.map((message) => {
    const lines = message.text.split("\n");
    return {
      tokens: lines.flatMap((line) => LINK_LINE.exec(line)?.[1] ?? []),
      codes: lines.filter((line) => CODE_LINE.test(line)),
      rest: [message.subject, ...lines.filter((line) => !LINK_LINE.test(line) && !CODE_LINE.test(line))].join("\n"),
      text: `${message.subject}\n${message.text}`,
    };
  });
  const allCarried = carried.flatMap((mail) => [...mail.tokens, ...mail.codes]);
  const codes = [...(secrets.codes ?? []), ...carried.flatMap((mail) => mail.codes)].filter((code) => /^[0-9]+$/.test(code));
  const totp = totpTexts(secrets);
  const passwords = (secrets.passwords ?? []).filter((password) => password !== "").map((password) => password.toLowerCase());
  const others = [
    ...(secrets.nonces ?? []),
    ...(secrets.verifiers ?? []),
    ...keptVerifiers(),
    ...(secrets.qrStartSecrets ?? []),
    ...(secrets.autoStartTokens ?? []),
    ...(secrets.qrStartTokens ?? []),
  ].filter((secret) => secret !== "");
  const leaks = carried.filter(
    (mail) =>
      mail.tokens.length + mail.codes.length > 1 ||
      tokensIn(mail.rest).length > 0 ||
      codes.some((code) => new RegExp(`(?<![0-9])${code}(?![0-9])`).test(mail.rest)) ||
      passwords.some((password) => mail.text.toLowerCase().includes(password)) ||
      others.some((secret) => mail.text.includes(secret)) ||
      holdsTotp(mail.text, totp),
  );
  expect(leaks.length + allCarried.length - new Set(allCarried).size, "A secret reached a mail that does not carry it.").toBe(0);
}

/** What a test used in clear, which the database must never hold so. */
export interface SecretsInClear {
  readonly passwords?: readonly string[];
  readonly totpSecrets?: readonly Uint8Array[];
  readonly codes?: readonly string[];
  readonly verifiers?: readonly string[];
  /** The QR start secrets that a BankID provider gave: the server keeps each sealed, and no answer or report holds one. */
  readonly qrStartSecrets?: readonly string[];
  /** The nonces of OIDC requests: only the start's answer, and the request's own row, hold one. */
  readonly nonces?: readonly string[];
  /** The auto-start tokens that a BankID provider gave: only the start's answer holds one, and no row. */
  readonly autoStartTokens?: readonly string[];
  /** The QR start tokens that a BankID provider gave: only the QR data of a start's answer and of a pending collect's hold one, and the order's own row, to make that data. */
  readonly qrStartTokens?: readonly string[];
  /** The addresses that BankID saw on a device: no row, answer or report holds one. */
  readonly deviceAddresses?: readonly string[];
}

/** Whether a body is a pending collect's answer of a BankID order: its status, its hint code and its fresh QR data, and nothing else. */
function isPendingCollectAnswer(body: string): boolean {
  const parsed = parsedBody(body);
  return isObject(parsed) && parsed["status"] === "pending" && Object.keys(parsed).every((key) => ["status", "hintCode", "qrData"].includes(key));
}

/**
 * Fails on a BankID auto-start token or QR start token of `secrets` in an
 * answer that does not need it: the start's answer gives both, and a pending
 * collect's QR data the QR start token; no other answer, a problem among
 * them, and no report holds either.
 */
export function expectNoBankIdTokensInAnswers(bodies: readonly string[], reports: readonly unknown[], secrets: SecretsInClear): void {
  const tokens = [...(secrets.autoStartTokens ?? []), ...(secrets.qrStartTokens ?? [])].filter((token) => token !== "");
  const holds = (text: string): boolean => tokens.some((token) => text.includes(token));
  const inAnswers = bodies.filter((body) => !isBankIdOrderAnswer(body) && !isPendingCollectAnswer(body) && holds(body));
  expect(inAnswers.length, "A BankID auto-start token or QR start token reached an answer that does not need it.").toBe(0);
  expect(reports.map(textOf).filter(holds).length, "A BankID auto-start token or QR start token reached a report.").toBe(0);
}

/** The schemas whose every table the scan reads. */
const SCANNED_SCHEMAS = ["ledger", "audit", "access"];

/** Where a scanned table's rows hold PostgreSQL's own transaction ids: the table, as schema.name, and the names of the xid8 columns of the scanned schemas. */
export interface TransactionIds {
  readonly table: string;
  readonly columns: readonly string[];
}

/** The members of a table's row that hold a whole row of another table, whose top level holds that table's columns. */
const WHOLE_ROWS: Readonly<Partial<Record<string, readonly string[]>>> = { "audit.history": ["old_values", "new_values"] };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A row, as JSON text, with the value of each xid8 column set to null: a
 * member with a column's name and a value of digits, at the top level of the
 * row and of each whole row that it holds. A key with that name deeper inside
 * a jsonb value stays.
 */
function withoutTransactionIds(row: string, ids: TransactionIds): string {
  const parsed = parsedBody(row);
  if (!isObject(parsed)) {
    return row;
  }
  for (const values of [parsed, ...(WHOLE_ROWS[ids.table] ?? []).map((member) => parsed[member])].filter(isObject)) {
    for (const column of ids.columns) {
      const value = values[column];
      if (typeof value === "string" && /^[0-9]+$/.test(value)) {
        values[column] = null;
      }
    }
  }
  return JSON.stringify(parsed);
}

/**
 * The longest needle that holdsAnyOf puts in its pattern. V8 compiles no
 * pattern of alternatives where one is longer than 32,767 characters, and
 * the sign-in apps keep every password that a test sends, of any length.
 */
const LONGEST_IN_PATTERN = 1000;

/**
 * Whether a text holds any of `needles`, each as it is, as includes does: an
 * empty needle is in every text, and with no needle no text holds one. The
 * needles are one pattern, so a text is read once for them all; a needle
 * longer than LONGEST_IN_PATTERN is looked for alone.
 */
function holdsAnyOf(needles: readonly string[]): (text: string) => boolean {
  const distinct = [...new Set(needles)];
  const long = distinct.filter((needle) => needle.length > LONGEST_IN_PATTERN);
  const short = distinct.filter((needle) => needle.length <= LONGEST_IN_PATTERN);
  // No flag: a pattern with g or y would start the next text where the last match ended.
  const pattern = short.length === 0 ? undefined : new RegExp(short.map((needle) => needle.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")).join("|"));
  return (text) => pattern?.test(text) === true || long.some((needle) => text.includes(needle));
}

/**
 * holdsSecret for many rows or answers and the same secrets, as the scans
 * read them: each form of each secret is made once, and each text is read
 * once for them all. A scan of the database reads thousands of rows for
 * hundreds of secrets (#218).
 */
export function holdsSecretOf(secrets: SecretsInClear): (row: string, ids?: TransactionIds) => boolean {
  const anywhere = holdsAnyOf(
    [
      ...(secrets.passwords ?? []).filter((password) => password !== ""),
      ...(secrets.totpSecrets ?? []).flatMap((secret) => [Buffer.from(secret).toString("hex"), base32Encode(secret)]),
      ...(secrets.verifiers ?? []).flatMap((verifier) => [verifier, Buffer.from(verifier, "ascii").toString("hex")]),
      ...(secrets.qrStartSecrets ?? []).filter((secret) => secret !== "").flatMap((secret) => [secret, Buffer.from(secret, "utf8").toString("hex")]),
    ].map((secret) => secret.toLowerCase()),
  );
  const codes = secrets.codes ?? [];
  const anyCode = holdsAnyOf(codes.map((code) => JSON.stringify(code)));
  const addresses: SecretsInClear = { deviceAddresses: [...new Set(secrets.deviceAddresses ?? [])] };
  const anyAddressInHex = holdsAnyOf((addresses.deviceAddresses ?? []).map((address) => Buffer.from(address, "utf8").toString("hex")));
  return (row, ids) => {
    const folded = row.toLowerCase();
    return (
      anywhere(folded) ||
      anyCode(codes.length === 0 || ids === undefined ? row : withoutTransactionIds(row, ids)) ||
      holdsDeviceAddress(row, addresses) ||
      anyAddressInHex(folded)
    );
  };
}

/**
 * Whether a row, as JSON text, holds a secret in clear: a password, a TOTP
 * secret or a PKCE verifier anywhere in it, in any letter case, a secret and
 * a verifier also as the hexadecimal of their bytes, or a code as a whole
 * JSON string, but not as the value of an xid8 column of `ids`. An empty
 * password is no secret: every text holds it.
 */
export function holdsSecret(row: string, secrets: SecretsInClear, ids?: TransactionIds): boolean {
  return holdsSecretOf(secrets)(row, ids);
}

/**
 * Reads every row of every table in the scanned schemas as the superuser, as
 * JSON text, where a bytea is \x and its hexadecimal digits, and fails on a
 * token or on a secret of the test in clear: those it names, and every PKCE
 * verifier that the test file kept.
 */
export async function expectNoSecretsAtRest(db: TestDatabase, named: SecretsInClear = {}): Promise<void> {
  const secrets: SecretsInClear = { ...named, verifiers: [...(named.verifiers ?? []), ...keptVerifiers()] };
  const admin = await db.admin();
  try {
    const tables = await admin.query<{ schema: string; name: string }>(
      `SELECT n.nspname AS schema, c.relname AS name FROM pg_catalog.pg_class AS c JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
       WHERE c.relkind IN ('r', 'p') AND n.nspname = ANY ($1) ORDER BY 1, 2`,
      [SCANNED_SCHEMAS],
    );
    expect(tables.rows.map((table) => table.schema)).toContain("access");
    const columns = await admin.query<{ relation: string; name: string; xid8: boolean }>(
      `SELECT n.nspname || '.' || c.relname AS relation, a.attname AS name, a.atttypid = 'pg_catalog.xid8'::pg_catalog.regtype AS xid8
       FROM pg_catalog.pg_attribute AS a JOIN pg_catalog.pg_class AS c ON c.oid = a.attrelid JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
       WHERE c.relkind IN ('r', 'p') AND n.nspname = ANY ($1) AND a.attnum > 0 AND NOT a.attisdropped`,
      [SCANNED_SCHEMAS],
    );
    const xids = [...new Set(columns.rows.filter((column) => column.xid8).map((column) => column.name))];
    expect(xids).toContain("transaction_id");
    const clashes = columns.rows.filter((column) => !column.xid8 && xids.includes(column.name)).map((column) => `${column.relation}.${column.name}`);
    expect(clashes, "A column of another type has the name of an xid8 column, whose value the scan takes for a transaction id.").toEqual([]);
    const found: string[] = [];
    const nonces = (secrets.nonces ?? []).filter((nonce) => nonce !== "");
    const autoStartTokens = (secrets.autoStartTokens ?? []).filter((token) => token !== "");
    const qrStartTokens = (secrets.qrStartTokens ?? []).filter((token) => token !== "");
    const holds = holdsSecretOf(secrets);
    for (const { schema, name } of tables.rows) {
      const rows = await admin.query<{ row: string }>(`SELECT pg_catalog.to_jsonb(t)::text AS row FROM ${admin.escapeIdentifier(schema)}.${admin.escapeIdentifier(name)} AS t`);
      for (const { row } of rows.rows) {
        for (const token of tokensAtRest(`${schema}.${name}`, row)) {
          found.push(`${schema}.${name} holds a token`, token);
        }
        if (holds(row, { table: `${schema}.${name}`, columns: xids })) {
          found.push(`${schema}.${name} holds a secret in clear`);
        }
        // A request's own row keeps its nonce, in clear, to check the ID token: nowhere else.
        const parsed = JSON.parse(row) as Record<string, unknown>;
        if (`${schema}.${name}` === "access.oidc_requests") {
          delete parsed["nonce"];
        }
        const rest = JSON.stringify(parsed);
        if (nonces.some((nonce) => rest.includes(nonce))) {
          found.push(`${schema}.${name} holds an OIDC nonce outside its request's row`);
        }
        if (autoStartTokens.some((token) => row.includes(token))) {
          found.push(`${schema}.${name} holds a BankID auto-start token`);
        }
        // An order's own row keeps its QR start token, in clear, to make each collect's QR data: nowhere else.
        if (`${schema}.${name}` === "access.bankid_orders") {
          delete parsed["qr_start_token"];
        }
        const outsideOrder = JSON.stringify(parsed);
        if (qrStartTokens.some((token) => outsideOrder.includes(token))) {
          found.push(`${schema}.${name} holds a BankID QR start token outside its order's row`);
        }
      }
    }
    expect(found, "The database holds a token or a secret in clear.").toEqual([]);
  } finally {
    await admin.end();
  }
}
