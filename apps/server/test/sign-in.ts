// SPDX-License-Identifier: AGPL-3.0-only

// What the sign-in tests share: an app with the server's own resolver,
// a clock the test moves and a fake mail sink, identities with a real
// password hash and a real sealed TOTP secret, the steps of a sign-in as a
// browser sends them, and the cookies an answer sets. Every value is made
// up: the addresses are at example.com, and a personnummer comes only from
// the fixture guard's list. The passwords are hashed at the tests' small
// cost (test/api.ts), unless a test asks for the production cost.

import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Client } from "pg";
import { expect } from "vitest";
import { buildTestApp, gate, testPasswords, TEST_INSTALL_KEY, TEST_NOW, TEST_PASSWORD_COST, TEST_REGISTRY, type Gate, type ProblemBody } from "./api.ts";
import type { TestDatabase } from "./database.ts";
import { addIdentity, addPassword, someEmail } from "./identities.ts";
import { FakeBankId } from "./bankid.ts";
import { FakeMailSink, testMail } from "./mail.ts";
import {
  RECOVERY_CODE_SHOWN,
  expectNoBankIdTokensInAnswers,
  expectNoSecretsAtRest,
  expectNoSecretsInAnswers,
  expectNoSecretsInMails,
  expectNoTokensButChallenges,
  keepProviderCode,
  keepVerifiersOf,
  keptProviderSecrets,
  type SecretsInClear,
} from "./secrets.ts";
import type { AppOptions, ServerApp } from "../src/app.ts";
import { credentialResolver } from "../src/auth/resolver.ts";
import type { BankIdProvider, BankIdStarted } from "../src/modules/auth/bankid/provider.ts";
import { seal } from "../src/auth/secret-box.ts";
import { base32Decode, newTotpSecret, totpCode } from "../src/auth/totp.ts";
import { PasswordHasher, nodeArgon2id, type Argon2id } from "../src/auth/password.ts";
import type { Database, Ending, TransactionSettings } from "../src/db/database.ts";

/** The install's own origin in the sign-in tests: the one a browser sends. */
export const TEST_ORIGIN = "https://nortfox.example";

/** The server's clock as a test moves it: only forwards. */
export interface TestClock {
  readonly now: () => Date;
  /** Moves the clock on by `ms` milliseconds. */
  advance(ms: number): void;
}

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export function testClock(start: Date = TEST_NOW): TestClock {
  let at = start.getTime();
  return {
    now: () => new Date(at),
    advance: (ms) => {
      if (ms < 0) {
        throw new Error("The tests move the server's clock only forwards.");
      }
      at += ms;
    },
  };
}

/** The test app with the server's own resolver and a clock of its own, and what it reported. */
export interface SignInApp {
  readonly app: ServerApp;
  readonly clock: TestClock;
  /** The fake mail sink that the app's mail goes to: empty, and unused, for an app with no mail set up. */
  readonly mail: FakeMailSink;
  /** The fake BankID provider of the app: unused for an app with no BankID provider set up, or with one that the test gave it. */
  readonly bankId: FakeBankId;
  /**
   * What a BankID provider that the test gave the app answered each start,
   * such as the relying party provider against the stand-in, for the scans:
   * its QR start secrets, auto-start tokens and QR start tokens, as the fake
   * keeps its own. Empty for an app with its own fake.
   */
  readonly providerStarts: readonly BankIdStarted[];
  /** Every error the app reported, for the secret scan. */
  readonly reports: unknown[];
  /** The body of every answer that send gave, as text, for the secret scan. */
  readonly bodies: string[];
  /** Every password and code that send sent in a body, right or wrong, for the scan of the database. */
  readonly sent: { readonly passwords: string[]; readonly codes: string[] };
  /** Sends a request to the app, as app.request does, and keeps the answer's body. */
  send(path: string, init: RequestInit, bindings?: unknown): Promise<Response>;
}

export interface SignInAppOptions {
  readonly clock?: TestClock;
  readonly passwords?: PasswordHasher;
  readonly options?: Partial<AppOptions>;
  /** The install's mail: a fake sink of its own by default, or none set up. */
  readonly mail?: "none";
  /** The install's BankID provider: a fake of its own by default, or none set up. */
  readonly bankId?: "none";
}

/** Every sign-in app that the test file made, for the secret scan at its end. */
const made: SignInApp[] = [];

/** Every sign-in app that the test file made, for a scan of its own (test/oauth.ts). */
export function signInApps(): readonly SignInApp[] {
  return made;
}

/**
 * Fails on a token in an answer or a report of any sign-in app that the test
 * file made, but a login challenge where loginWithPassword gives it; and on
 * a password, a recovery code or a code of the test file in an answer that
 * does not need it or in a report (expectNoSecretsFromSignInApps).
 */
export function expectNoTokensFromSignInApps(): void {
  expect(made.length, "The test file made no sign-in app.").toBeGreaterThan(0);
  for (const server of made) {
    expectNoTokensButChallenges(server.bodies, server.reports);
  }
  expectNoSecretsFromSignInApps();
}

/**
 * Fails on a password, a recovery code or a code of six digits in an answer
 * that does not need it, or in what the reporter received, of any sign-in
 * app that the test file made: every one that an app sent, right or wrong,
 * every recovery code that an answer showed, and every code that a mail of
 * the fake mail sink held. Only createRecoveryCode's answer shows its code.
 * It fails on a TOTP secret that addSignInIdentity made or an answer gave, or
 * any otpauth URI, outside the one answer that gives it, and in a report.
 * And it fails on any of these, and on a token or a code that is not the
 * mail's own, in a mail that each app's fake mail sink kept
 * (expectNoSecretsInMails). It fails on a secret of a test identity provider
 * of the test file anywhere, an authorization code, an ID token or an access
 * token that it gave among them, and on an OIDC request's nonce outside the
 * start's answer that carries it (test/identity-provider.ts), and in any
 * mail. It fails on an auto-start token or a QR start token of a BankID
 * provider of a sign-in app of the test file, its fake or one that the test
 * gave it such as the relying party provider against the stand-in, in an
 * answer that does not need it
 * (expectNoBankIdTokensInAnswers), and in any mail, as on a QR start secret
 * and a PKCE verifier; and on an address that the fake said BankID saw on a
 * device, in any answer and any report.
 */
export function expectNoSecretsFromSignInApps(): void {
  const providers = keptProviderSecrets();
  const own = secretsOfSignInApps();
  const bankIdTokens = bankIdTokensOfSignInApps();
  const secrets = {
    ...own,
    passwords: [...own.passwords, ...providers.secrets],
    totpSecrets: [...madeTotpSecrets, ...givenTotpSecrets()],
    qrStartSecrets: qrStartSecretsOfSignInApps(),
    nonces: providers.nonces,
    deviceAddresses: made.flatMap((server) => server.bankId.deviceAddresses),
  };
  for (const server of made) {
    expectNoSecretsInAnswers(server.bodies, server.reports, secrets);
    expectNoSecretsInMails(server.mail.messages, { ...secrets, ...bankIdTokens });
    expectNoBankIdTokensInAnswers(server.bodies, server.reports, bankIdTokens);
  }
}

/** Every auto-start token and QR start token that a BankID provider of a sign-in app of the test file gave: its fake, or one that the test gave it. */
function bankIdTokensOfSignInApps(): { readonly autoStartTokens: string[]; readonly qrStartTokens: string[] } {
  return {
    autoStartTokens: made.flatMap((server) => [...server.bankId.autoStartTokens, ...server.providerStarts.map((started) => started.autoStartToken)]),
    qrStartTokens: made.flatMap((server) => [...server.bankId.qrStartTokens, ...server.providerStarts.map((started) => started.qrStartToken)]),
  };
}

/** Every recovery code that an answer of a sign-in app of the test file showed, as it was shown and without its hyphens. */
function shownRecoveryCodes(): string[] {
  return made.flatMap((server) => server.bodies.flatMap((body) => [...body.matchAll(RECOVERY_CODE_SHOWN)].flatMap((match) => [match[0], match[0].replaceAll("-", "")])));
}

/** Every code of six digits that a mail to the fake mail sink of a sign-in app of the test file held: a new personal e-mail address's code. */
function mailedCodes(): string[] {
  return made.flatMap((server) => server.mail.messages.flatMap((message) => message.text.split("\n").filter((line) => /^[0-9]{6}$/.test(line))));
}

/** The passwords and codes of the test file that no answer but their own and no report may hold: sent, shown and mailed. */
function secretsOfSignInApps(): { readonly passwords: string[]; readonly codes: string[] } {
  const sent = sentSecrets();
  return { passwords: [...sent.passwords, ...shownRecoveryCodes()], codes: [...sent.codes, ...mailedCodes()] };
}

/** Every TOTP secret that addSignInIdentity made in the test file, for the secret scan at its end. */
const madeTotpSecrets: Buffer[] = [];

/** Every QR start secret that a BankID provider of a sign-in app of the test file gave: its fake, or one that the test gave it. */
function qrStartSecretsOfSignInApps(): string[] {
  return made.flatMap((server) => [...server.bankId.qrStartSecrets, ...server.providerStarts.map((started) => started.qrStartSecret)]);
}

/** Every password and TOTP code that the sign-in apps of the test file sent. */
export function sentSecrets(): { readonly passwords: string[]; readonly codes: string[] } {
  return { passwords: made.flatMap((server) => server.sent.passwords), codes: made.flatMap((server) => server.sent.codes) };
}

/** The secret of every otpauth URI in an answer of a sign-in app of the test file, as completeSetup gives one. */
function givenTotpSecrets(): Buffer[] {
  return made.flatMap((server) =>
    server.bodies.flatMap((body) => [...body.matchAll(/[?&]secret=([A-Z2-7]+)/g)].flatMap((match) => base32Decode(match[1] ?? "") ?? [])),
  );
}

/**
 * Fails on a token, or on a secret in clear, in the database: the secrets
 * the test names, every password and code, right or wrong, that a sign-in
 * app of the test file sent, every recovery code that an answer showed and
 * every code that a mail held, every TOTP secret that addSignInIdentity
 * made, and every one that an answer gave in its otpauth URI; every secret
 * of a test identity provider of the test file, and every OIDC nonce outside
 * its request's own row; every QR start secret and auto-start token of a
 * BankID provider of a sign-in app of the test file, its fake or one that the
 * test gave it, and every QR start token outside its order's own row; and
 * every address that the fake said BankID saw on a device.
 */
export async function expectNoSecretsAtRestFromSignInApps(db: TestDatabase, secrets: SecretsInClear = {}): Promise<void> {
  const sent = secretsOfSignInApps();
  const providers = keptProviderSecrets();
  const bankIdTokens = bankIdTokensOfSignInApps();
  await expectNoSecretsAtRest(db, {
    ...secrets,
    passwords: [...(secrets.passwords ?? []), ...sent.passwords, ...providers.secrets],
    nonces: [...(secrets.nonces ?? []), ...providers.nonces],
    totpSecrets: [...(secrets.totpSecrets ?? []), ...madeTotpSecrets, ...givenTotpSecrets()],
    codes: [...(secrets.codes ?? []), ...sent.codes],
    qrStartSecrets: [...(secrets.qrStartSecrets ?? []), ...qrStartSecretsOfSignInApps()],
    autoStartTokens: [...(secrets.autoStartTokens ?? []), ...bankIdTokens.autoStartTokens],
    qrStartTokens: [...(secrets.qrStartTokens ?? []), ...bankIdTokens.qrStartTokens],
    deviceAddresses: [...(secrets.deviceAddresses ?? []), ...made.flatMap((server) => server.bankId.deviceAddresses)],
  });
}

/** The names of the fields that hold a password: a new identity's, a verification's, and changePassword's and resetPassword's old and new one. */
const PASSWORD_FIELDS: ReadonlySet<string> = new Set(["password", "oldPassword", "newPassword"]);

/** The names of the fields that hold a code of six digits: a TOTP code, and the code of a new personal e-mail address. */
const CODE_FIELDS: ReadonlySet<string> = new Set(["code", "emailCode"]);

/**
 * Keeps each password and code of a JSON value, at any depth, such as a new
 * identity's password. A recovery code counts as a password, anywhere in a
 * row and in any letter case, as it was sent and without its hyphens.
 */
function keepSecretsOf(value: unknown, sent: SignInApp["sent"]): void {
  if (typeof value !== "object" || value === null) {
    return;
  }
  for (const [name, item] of Object.entries(value)) {
    if (PASSWORD_FIELDS.has(name) && typeof item === "string") {
      sent.passwords.push(item);
    } else if (name === "recoveryCode" && typeof item === "string") {
      sent.passwords.push(item, item.replaceAll("-", ""));
    } else if (CODE_FIELDS.has(name) && typeof item === "string") {
      sent.codes.push(item);
    } else {
      keepSecretsOf(item, sent);
    }
  }
}

/** The fields of a JSON body that are secrets in clear: its passwords and its codes, when it has them. */
function keepSecrets(body: unknown, sent: SignInApp["sent"]): void {
  if (typeof body !== "string") {
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return;
  }
  keepSecretsOf(parsed, sent);
}

/** A BankID provider that keeps what it answered each start in `starts`, and passes every call through. */
function recordingStarts(provider: BankIdProvider, starts: BankIdStarted[]): BankIdProvider {
  return {
    start: async (order) => {
      const started = await provider.start(order);
      starts.push(started);
      return started;
    },
    collect: (orderRef) => provider.collect(orderRef),
    cancel: (orderRef) => provider.cancel(orderRef),
  };
}

export function signInApp(database: Database, options: SignInAppOptions = {}): SignInApp {
  const clock = options.clock ?? testClock();
  const given = options.options?.bankId;
  const providerStarts: BankIdStarted[] = [];
  const reports: unknown[] = [];
  const bodies: string[] = [];
  const sent: SignInApp["sent"] = { passwords: [], codes: [] };
  const mail = new FakeMailSink();
  const bankId = new FakeBankId();
  const app = buildTestApp({
    database,
    // By the registry that the app serves, as the server's own resolver is.
    resolve: credentialResolver({ database, now: clock.now, registry: options.options?.registry ?? TEST_REGISTRY }),
    now: clock.now,
    allowedOrigins: [TEST_ORIGIN],
    passwordHasher: options.passwords ?? testPasswords(),
    report: (error) => reports.push(error),
    ...(options.mail === "none" ? {} : { mail: testMail(mail) }),
    ...(options.bankId === "none" ? {} : { bankId }),
    ...options.options,
    ...(given === undefined ? {} : { bankId: recordingStarts(given, providerStarts) }),
  });
  const server: SignInApp = {
    app,
    clock,
    mail,
    bankId,
    providerStarts,
    reports,
    bodies,
    sent,
    async send(path, init, bindings) {
      keepSecrets(init.body, sent);
      keepVerifiersOf(init.body);
      // An OIDC provider's code comes to the sign-in's callback in the query of a GET.
      if ((init.method ?? "GET").toUpperCase() === "GET" && /^\/v1\/auth\/oidc\/[^/?]+\/callback\?/.test(path)) {
        keepProviderCode(new URL(path, TEST_ORIGIN).searchParams.get("code"));
      }
      const response = await app.hono.request(path, init, bindings);
      // The answer keeps its own body: the scan reads a copy.
      bodies.push(await response.clone().text());
      return response;
    },
  };
  made.push(server);
  return server;
}

/** An identity that can sign in: its password and, unless it has none, its TOTP secret in clear, as only the test knows them. */
export interface TestIdentity {
  readonly id: string;
  readonly email: string;
  readonly password: string;
  readonly personalIdentityNumber?: string;
  readonly totpSecret?: Buffer;
  readonly totpSecretId?: string;
}

export interface NewSignInIdentity {
  readonly email?: string;
  readonly password?: string;
  readonly personalIdentityNumber?: string;
  readonly twoStep?: "new_device_90_days" | "every_login";
  /** The state of its TOTP secret, or none. By default active. */
  readonly totp?: "active" | "pending" | "none";
  readonly passwords?: PasswordHasher;
}

/** A made-up password of 20 characters. */
export function somePassword(): string {
  return `lösen-${randomUUID().slice(0, 14)}`;
}

/**
 * Adds an identity as the owner, as the database's own functions do, with a
 * password hashed by the server's wrapper and a TOTP secret sealed with the
 * test install key, as completeSetup keeps them.
 */
export async function addSignInIdentity(owner: Client, wanted: NewSignInIdentity = {}): Promise<TestIdentity> {
  const email = wanted.email ?? someEmail();
  const password = wanted.password ?? somePassword();
  const id = await addIdentity(owner, {
    email,
    ...(wanted.personalIdentityNumber === undefined ? {} : { personalIdentityNumber: wanted.personalIdentityNumber }),
    ...(wanted.twoStep === undefined ? {} : { twoStep: wanted.twoStep }),
  });
  const hashed = await (wanted.passwords ?? testPasswords()).hash(password, "/password");
  if (!hashed.ok) {
    throw new Error("The test's password is not a password the server takes.");
  }
  await addPassword(owner, id, hashed.hash);
  const base = { id, email, password, ...(wanted.personalIdentityNumber === undefined ? {} : { personalIdentityNumber: wanted.personalIdentityNumber }) };
  const state = wanted.totp ?? "active";
  if (state === "none") {
    return base;
  }
  const totpSecret = newTotpSecret();
  madeTotpSecrets.push(totpSecret);
  const totpSecretId = randomUUID();
  await owner.query(
    `INSERT INTO access.totp_secrets (id, identity_id, secret, state, created_at, confirmed_at)
     VALUES ($1, $2, $3, $4, pg_catalog.clock_timestamp(), CASE WHEN $4 = 'active' THEN pg_catalog.clock_timestamp() END)`,
    [totpSecretId, id, seal(TEST_INSTALL_KEY, "totp-secret v1", totpSecret, [id, totpSecretId]), state],
  );
  return { ...base, totpSecret, totpSecretId };
}

/** The TOTP code of an identity's secret at the server's time. */
export function codeOf(identity: TestIdentity, at: Date): string {
  if (identity.totpSecret === undefined) {
    throw new Error("The identity has no TOTP secret.");
  }
  return totpCode(identity.totpSecret, at);
}

/** A wrong code at `at`: the right one with its last digit moved on. */
export function wrongCodeOf(identity: TestIdentity, at: Date): string {
  const right = codeOf(identity, at);
  return `${right.slice(0, 5)}${String((Number(right.slice(5)) + 1) % 10)}`;
}

/**
 * A password wrapper at the tests' cost whose first Argon2id run, of a
 * check or of a hash, runs `meanwhile` once it has hashed and before it gives
 * its result. So a test runs another request to its end while a request
 * checks a password, with no transaction of its open, as a slow check gives
 * the time to. Every later run is as it is.
 */
export function passwordsWith(meanwhile: () => Promise<void>): PasswordHasher {
  let armed = true;
  const racing: Argon2id = async (parameters) => {
    const hash = await nodeArgon2id(parameters);
    if (armed) {
      armed = false;
      await meanwhile();
    }
    return hash;
  };
  return new PasswordHasher({ cost: TEST_PASSWORD_COST, argon2id: racing });
}

/** The cookies a browser holds, by name. */
export interface Cookies {
  readonly session?: string;
  readonly device?: string;
  /** The login cookie, which binds an authorization request of the MCP login to the browser that started it. */
  readonly login?: string;
}

/** The Cookie header of the browser's cookies. */
export function cookieHeader(cookies: Cookies): Record<string, string> {
  const parts = [
    ...(cookies.session === undefined ? [] : [`__Host-nortfox-session=${cookies.session}`]),
    ...(cookies.device === undefined ? [] : [`__Host-nortfox-device=${cookies.device}`]),
    ...(cookies.login === undefined ? [] : [`__Host-nortfox-login=${cookies.login}`]),
  ];
  return parts.length === 0 ? {} : { cookie: parts.join("; ") };
}

/** A cookie as an answer sets it: its value and each of its attributes. */
export interface SetCookie {
  readonly value: string;
  readonly attributes: readonly string[];
}

/** The cookies an answer sets, by name. */
export function setCookiesOf(response: Response): Readonly<Record<string, SetCookie>> {
  return Object.fromEntries(
    response.headers.getSetCookie().map((line) => {
      const [pair = "", ...attributes] = line.split("; ");
      const equals = pair.indexOf("=");
      return [pair.slice(0, equals), { value: pair.slice(equals + 1), attributes }];
    }),
  );
}

/** What a browser sends with a sign-in: its own origin, its cookies, and its User-Agent header when a test names one. */
export interface Browser {
  readonly cookies?: Cookies;
  /** The request's address, as Node gives it to the server. */
  readonly ipAddress?: string;
  /** The User-Agent header, made up; none when a test names none. */
  readonly userAgent?: string;
}

/** What the event of a sign-in on a new device says of it in Kontoaktivitet, when the browser sends no User-Agent header. */
export const NEW_DEVICE = { device: "new", browser: "unknown", platform: "unknown" } as const;

/** The headers that tell of the browser: its cookies and its User-Agent. */
export function browserHeaders(browser: Browser): Record<string, string> {
  return { ...cookieHeader(browser.cookies ?? {}), ...(browser.userAgent === undefined ? {} : { "user-agent": browser.userAgent }) };
}

/** The bindings that give the server a request's address, as @hono/node-server does. */
function addressOf(browser: Browser): { incoming: { socket: { remoteAddress: string } } } | undefined {
  return browser.ipAddress === undefined ? undefined : { incoming: { socket: { remoteAddress: browser.ipAddress } } };
}

/** Posts JSON to `path` as a browser on the install's own site does. */
export function postAsBrowser(app: SignInApp, path: string, body: unknown, browser: Browser = {}, headers: Record<string, string> = {}): Promise<Response> {
  return app.send(
    path,
    {
      method: "POST",
      headers: { origin: TEST_ORIGIN, "content-type": "application/json", ...browserHeaders(browser), ...headers },
      body: JSON.stringify(body),
    },
    addressOf(browser),
  );
}

/** Sends a request that carries the browser's cookies, from its own site. */
export function sendAsBrowser(app: SignInApp, method: string, path: string, browser: Browser = {}, headers: Record<string, string> = {}): Promise<Response> {
  return app.send(path, { method, headers: { origin: TEST_ORIGIN, ...browserHeaders(browser), ...headers } }, addressOf(browser));
}

/** loginWithPassword, as the web app sends it; at a client's authorization step, with the id of the request that the step's page serves. */
export function passwordStep(app: SignInApp, identifier: string, password: string, browser: Browser = {}, authorizationRequestId?: string): Promise<Response> {
  return postAsBrowser(app, "/v1/auth/password", { identifier, password, ...(authorizationRequestId === undefined ? {} : { authorizationRequestId }) }, browser);
}

export function totpStep(app: SignInApp, challenge: string, code: string, browser: Browser = {}): Promise<Response> {
  return postAsBrowser(app, "/v1/auth/totp", { challenge, code }, browser);
}

/** The answer of loginWithPassword. */
export interface PasswordAnswer {
  readonly outcome: "signed-in" | "totp-required";
  readonly challenge?: string;
}

/** The challenge of a right password's answer, after checking that the TOTP step comes next. */
export async function challengeOf(response: Response): Promise<string> {
  const answer = (await response.json()) as PasswordAnswer;
  if (response.status !== 200 || answer.outcome !== "totp-required" || answer.challenge === undefined) {
    throw new Error(`The password step answered ${String(response.status)} ${JSON.stringify(answer)}, not the TOTP step.`);
  }
  return answer.challenge;
}

/** A browser after a sign-in: the cookies it holds. */
export interface SignedIn extends Cookies {
  readonly session: string;
  readonly device: string;
}

/**
 * Signs `identity` in with its e-mail, its password and the TOTP code of the
 * server's time, as a browser on the install's own site does, and gives the
 * cookies the browser then holds.
 */
export async function signIn(app: SignInApp, identity: TestIdentity, browser: Browser = {}): Promise<SignedIn> {
  const challenge = await challengeOf(await passwordStep(app, identity.email, identity.password, browser));
  const answer = await totpStep(app, challenge, codeOf(identity, app.clock.now()), browser);
  if (answer.status !== 204) {
    throw new Error(`The TOTP step answered ${String(answer.status)}: ${await answer.text()}`);
  }
  const set = setCookiesOf(answer);
  const session = set["__Host-nortfox-session"]?.value;
  const device = set["__Host-nortfox-device"]?.value ?? browser.cookies?.device;
  if (session === undefined || device === undefined) {
    throw new Error("The TOTP step set no session cookie, or the browser has no device cookie.");
  }
  return { session, device };
}

/**
 * A database whose next write that `holds` picks, a write of a company or a
 * person's write, waits at a gate until the test opens it: at its start,
 * before its work runs, or before its commit, after its work, with its row
 * locks held. Every other transaction runs as it is.
 */
export function holdingWrites(
  database: Database,
  holds: (settings: TransactionSettings) => boolean,
  where: "start" | "commit",
): { readonly database: Database; readonly gate: Gate } {
  const held = gate();
  let armed = true;
  const picks = (settings: TransactionSettings): boolean => {
    const picked = armed && holds(settings);
    armed &&= !picked;
    return picked;
  };
  /** The work, held at the gate when `settings` are picked. */
  const heldWork =
    <Q, T>(settings: TransactionSettings, work: (tx: Q) => Promise<Ending<T>>) =>
    async (tx: Q): Promise<Ending<T>> => {
      const picked = picks(settings);
      if (picked && where === "start") {
        await held.pass();
      }
      const ending = await work(tx);
      if (picked && where === "commit") {
        await held.pass();
      }
      return ending;
    };
  return {
    gate: held,
    database: {
      ...database,
      write: (settings, work) => database.write(settings, heldWork(settings, work)),
      person: (mode, settings, work) => database.person(mode, settings, mode === "write" ? heldWork(settings, work) : work),
    },
  };
}

/** Waits until a backend of the test's database waits for a lock that another holds. `observer` logs in as the role whose backends it watches. */
export async function untilSomeoneWaitsForLock(observer: Client): Promise<void> {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const found = await observer.query("SELECT 1 FROM pg_catalog.pg_stat_activity WHERE datname = pg_catalog.current_database() AND wait_event_type = 'Lock'");
    if ((found.rowCount ?? 0) > 0) {
      return;
    }
    await delay(10);
  }
  throw new Error("No backend ever waited for a lock.");
}

/**
 * The answer of `call`, when it comes before any backend of the test's
 * database waits for a lock; or "waited" when one waits first, and the call
 * still runs. `observer` logs in as the role whose backends it watches.
 */
export async function answeredWithoutWaiting<T>(observer: Client, call: Promise<T>): Promise<T | "waited"> {
  const state = { settled: false };
  const watched = call.finally(() => {
    state.settled = true;
  });
  // A call that throws later, after the test moved on, is the test's own to await.
  void watched.catch(() => undefined);
  for (let attempt = 0; attempt < 1000 && !state.settled; attempt += 1) {
    const found = await observer.query("SELECT 1 FROM pg_catalog.pg_stat_activity WHERE datname = pg_catalog.current_database() AND wait_event_type = 'Lock'");
    if ((found.rowCount ?? 0) > 0) {
      return "waited";
    }
    await delay(10);
  }
  return watched;
}

/**
 * The answer of `call` when it comes within `ms`, or "no answer" while it
 * still runs, as a call does that waits for a turn or for a connection of
 * the pool. The call runs on either way, and is the test's own to await.
 */
export async function answeredWithin<T>(call: Promise<T>, ms: number): Promise<T | "no answer"> {
  void call.catch(() => undefined);
  return Promise.race([call, delay(ms).then(() => "no answer" as const)]);
}

/** Whether `check` holds within `ms`, asked again every 10 ms: for work that runs beside the test, such as the work after an answer. */
export async function eventually(check: () => Promise<boolean> | boolean, ms = 5000): Promise<boolean> {
  const end = Date.now() + ms;
  for (;;) {
    if (await check()) {
      return true;
    }
    if (Date.now() >= end) {
      return false;
    }
    await delay(10);
  }
}

/** Reads `path` with the browser's session cookie, as the web app does. */
export function getAs(app: SignInApp, session: string, path: string, browser: Omit<Browser, "cookies"> = {}): Promise<Response> {
  return sendAsBrowser(app, "GET", path, { ...browser, cookies: { session } });
}

/**
 * Sends a write with a body and an idempotency key, with the browser's
 * session cookie, as the web app does, and with its login cookie when the
 * test gives one.
 */
export function writeAs(
  app: SignInApp,
  session: string,
  method: "POST" | "PATCH" | "PUT" | "DELETE",
  path: string,
  body: unknown,
  options: { readonly key?: string | null; readonly ipAddress?: string; readonly login?: string } = {},
): Promise<Response> {
  return app.send(
    path,
    {
      method,
      headers: {
        origin: TEST_ORIGIN,
        "content-type": "application/json",
        // A keyless write (slice 2f) gets no key with null.
        ...(options.key === null ? {} : { "idempotency-key": options.key ?? randomUUID() }),
        ...cookieHeader({ session, ...(options.login === undefined ? {} : { login: options.login }) }),
      },
      body: JSON.stringify(body),
    },
    addressOf(options.ipAddress === undefined ? {} : { ipAddress: options.ipAddress }),
  );
}

/** Byt företag: the session chooses the company, as the web app does. */
export function chooseCompany(app: SignInApp, session: string, companyId: string, options: { readonly key?: string; readonly ipAddress?: string } = {}): Promise<Response> {
  return writeAs(app, session, "POST", "/v1/session/company", { companyId }, options);
}

/** The answer's JSON, after checking its status. */
export async function jsonOf<T = Record<string, unknown>>(response: Response, status = 200): Promise<T> {
  const text = await response.text();
  if (response.status !== status) {
    throw new Error(`The answer is ${String(response.status)}, not ${String(status)}: ${text}`);
  }
  return JSON.parse(text) as T;
}

/** The problem details of a 422 sign-in-failed, the one answer of every failed sign-in step. */
export function signInFailed(detail: string): ProblemBody {
  return { type: "about:blank", title: "Unprocessable Content", status: 422, detail, code: "sign-in-failed" };
}

/** The detail of a failed password step. */
export const PASSWORD_FAILED = "Inloggningen misslyckades: e-postadressen, personnumret eller lösenordet är fel.";

/** The detail of a failed TOTP step. */
export const CODE_FAILED = "Inloggningen misslyckades: koden är fel, eller så har inloggningen tagit slut. Börja om med lösenordet om den har tagit slut.";
