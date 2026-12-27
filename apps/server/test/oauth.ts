// SPDX-License-Identifier: AGPL-3.0-only

// The MCP clients, their consents, and the codes and tokens of their login,
// as the database tests make them (db/README.md, the schema access). Each
// helper calls the database's own functions as the app does, in the
// transaction that the server's step would run in: a registration, a
// request and a redemption in an anonymous one, with only the channel; a
// consent and its code in a transaction of the company, as the person who
// approves. Every client, name and address is made up, and every token is
// random: the database keeps only its hash.

import { createHash, randomBytes } from "node:crypto";
import { SCOPES, type Scope } from "@nortfox/contract";
import type { Client } from "pg";
import { expect } from "vitest";
import { newToken, tokenHash as hashOf } from "../src/auth/tokens.ts";
import { inTransaction } from "./database.ts";
import { anonymously, later, tokenHash } from "./identities.ts";
import type { Actor } from "./ledger.ts";
import { ANY_JWT, expectNoTokensButChallenges, keepVerifier, parsedBody, tokensIn } from "./secrets.ts";
import { TEST_ORIGIN, expectNoSecretsFromSignInApps, sendAsBrowser, signInApps, writeAs, type SignInApp } from "./sign-in.ts";

/** A loopback redirect URI, where a native MCP client listens (RFC 8252). */
export const REDIRECT_URI = "http://127.0.0.1:33418/callback";

/** The lifetimes of the login (issue 12, open point 9), in minutes. */
export const LIFETIMES = { request: 10, code: 10, accessToken: 60, refreshToken: 45 * 24 * 60 } as const;

/** A made-up client id: nfk_ and 22 characters of base64url, from 16 random bytes. */
export function someClientId(): string {
  return `nfk_${randomBytes(16).toString("base64url")}`;
}

/** A made-up code verifier: 43 characters of base64url, from 32 random bytes (RFC 7636). The secret scans look for it (test/secrets.ts). */
export function someVerifier(): string {
  const verifier = randomBytes(32).toString("base64url");
  keepVerifier(verifier);
  return verifier;
}

/** The S256 code challenge of a verifier: BASE64URL(SHA256(verifier)), 43 characters (RFC 7636). */
export function challengeOf(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

/** What a test may give a new client. Each value left out takes a made-up one. */
export interface NewClient {
  readonly clientId?: string;
  readonly name?: string;
  readonly redirectUris?: readonly string[];
  readonly grantTypes?: readonly string[];
  readonly at?: Date;
}

/** A registered client: its row's id, and its client id. */
export interface RegisteredClient {
  readonly id: string;
  readonly clientId: string;
}

/** Registers a client with access.register_oauth_client, as the registration endpoint does, and gives it. */
export async function registerClient(app: Client, client: NewClient = {}): Promise<RegisteredClient> {
  const clientId = client.clientId ?? someClientId();
  const [row] = await anonymously<{ id: string | null }>(app, "SELECT access.register_oauth_client($1, $2, $3, $4, $5) AS id", [
    clientId,
    client.name ?? "Testklienten",
    client.redirectUris ?? [REDIRECT_URI],
    client.grantTypes ?? ["authorization_code", "refresh_token"],
    client.at ?? new Date("2090-03-15T10:00:00.000Z"),
  ]);
  if (row?.id === undefined || row.id === null) {
    throw new Error("The client was not registered.");
  }
  return { id: row.id, clientId };
}

/** What a test may give a new authorization request. Each value left out takes a made-up one. */
export interface NewRequest {
  readonly hash?: Buffer;
  readonly binding?: Buffer;
  readonly redirectUri?: string;
  readonly scopes?: readonly string[];
  readonly challenge?: string;
  readonly state?: string | null;
  readonly resource?: string | null;
  readonly at?: Date;
  readonly expiresAt?: Date;
}

/** An authorization request as a test opened it: its id, its hash, its binding's hash, and the verifier of its challenge. */
export interface OpenedRequest {
  readonly id: string | null;
  readonly hash: Buffer;
  readonly binding: Buffer;
  readonly verifier: string;
  readonly challenge: string;
}

/** Opens a request of `client` (its row's id) with access.open_oauth_request, as the authorization endpoint does. Its id is null when the database made none. */
export async function openRequest(app: Client, client: string, request: NewRequest = {}): Promise<OpenedRequest> {
  const verifier = someVerifier();
  const challenge = request.challenge ?? challengeOf(verifier);
  const hash = request.hash ?? tokenHash();
  const binding = request.binding ?? tokenHash();
  const at = request.at ?? new Date("2090-03-15T10:00:00.000Z");
  const [row] = await anonymously<{ id: string | null }>(app, "SELECT access.open_oauth_request($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) AS id", [
    hash,
    client,
    request.redirectUri ?? REDIRECT_URI,
    request.scopes ?? ["companyinformation", "profile"],
    challenge,
    request.state === undefined ? "made-up-state" : request.state,
    request.resource === undefined ? "https://nortfox.example/mcp" : request.resource,
    binding,
    at,
    request.expiresAt ?? later(at, LIFETIMES.request),
  ]);
  return { id: row?.id ?? null, hash, binding, verifier, challenge };
}

/** A consent as the database holds it, with its times as text. */
export interface ConsentRow {
  readonly id: string;
  readonly consent_company_id: string;
  readonly membership_id: string;
  readonly oauth_client_id: string;
  readonly identity_id: string;
  readonly scopes: string[];
  readonly approved_at: string;
  readonly revoked_at: string | null;
  readonly revoked_by: string | null;
}

/** The columns of a consent, with its times as text. */
export const CONSENT_COLUMNS =
  "id, consent_company_id, membership_id, oauth_client_id, identity_id, scopes, approved_at::text AS approved_at, revoked_at::text AS revoked_at, revoked_by";

/** The statement that gives a consent, as the app runs it. */
export const INSERT_CONSENT = `INSERT INTO access.consents (consent_company_id, membership_id, oauth_client_id, scopes)
  VALUES ($1, $2, $3, $4) RETURNING ${CONSENT_COLUMNS}`;

/** Gives a consent as `client` in a transaction of its own in `company`, for `membership` and the MCP client `oauthClient`, as `who`, through REST. */
export async function addConsent(
  client: Client,
  company: string,
  membership: string,
  who: Actor,
  oauthClient: string,
  scopes: readonly string[] = ["companyinformation"],
): Promise<ConsentRow> {
  const row = await inTransaction(client, { company, ...who, channel: "rest" }, async () => {
    const found = await client.query<ConsentRow>(INSERT_CONSENT, [company, membership, oauthClient, scopes]);
    return found.rows[0];
  });
  if (row === undefined) {
    throw new Error("The consent was not given.");
  }
  return row;
}

/** Where a person approves: the company, the membership there, and the person as an actor. */
export interface Approver {
  readonly company: string;
  readonly membership: string;
  readonly who: Actor;
}

/** An approved request: its consent, and its code's hash and id. */
export interface Approval {
  readonly consent: ConsentRow;
  readonly code: Buffer;
  readonly codeId: string | null;
}

/**
 * Approves `request` as the server's approve step does, in one transaction
 * of the company as the person: uses the request, gives the consent, and
 * issues the code. The code's id is null when the database issued none.
 */
export async function approve(app: Client, approver: Approver, request: OpenedRequest, scopes?: readonly string[], at = new Date("2090-03-15T10:01:00.000Z")): Promise<Approval> {
  const code = tokenHash();
  return inTransaction(app, { company: approver.company, ...approver.who, channel: "rest" }, async () => {
    const used = await app.query<{ oauth_client_id: string; scopes: string[] }>("SELECT oauth_client_id, scopes FROM access.use_oauth_request($1, $2, $3)", [
      request.hash,
      request.binding,
      at,
    ]);
    const [found] = used.rows;
    if (found === undefined) {
      throw new Error("The request was not used.");
    }
    const given = await app.query<ConsentRow>(INSERT_CONSENT, [approver.company, approver.membership, found.oauth_client_id, scopes ?? found.scopes]);
    const consent = given.rows[0];
    if (consent === undefined) {
      throw new Error("The consent was not given.");
    }
    const issued = await app.query<{ id: string | null }>("SELECT access.issue_oauth_code($1, $2, $3, $4, $5) AS id", [
      code,
      request.id,
      consent.id,
      at,
      later(at, LIFETIMES.code),
    ]);
    return { consent, code, codeId: issued.rows[0]?.id ?? null };
  });
}

/** What a redemption gives: its outcome, the person, the scopes, and the new tokens' ids and hashes. */
export interface Redemption {
  readonly outcome: string | null;
  readonly identityId: string | null;
  readonly scopes: string[] | null;
  readonly accessTokenId: string | null;
  readonly refreshTokenId: string | null;
  readonly accessHash: Buffer;
  readonly refreshHash: Buffer;
}

interface RedemptionRow {
  readonly outcome: string;
  readonly identity_id: string;
  readonly scopes: string[];
  readonly access_token_id: string | null;
  readonly refresh_token_id: string | null;
}

function redemptionOf(row: RedemptionRow | undefined, accessHash: Buffer, refreshHash: Buffer): Redemption {
  return {
    outcome: row?.outcome ?? null,
    identityId: row?.identity_id ?? null,
    scopes: row?.scopes ?? null,
    accessTokenId: row?.access_token_id ?? null,
    refreshTokenId: row?.refresh_token_id ?? null,
    accessHash,
    refreshHash,
  };
}

/** What the token endpoint sends with a code: the client's id, the redirect URI and the challenge of the verifier. */
export interface CodeGrant {
  readonly clientId: string;
  readonly redirectUri?: string;
  readonly challenge: string;
  readonly at?: Date;
}

/** Redeems a code with access.redeem_oauth_code, as the token endpoint does, on `client` in one statement, and gives what it gave. */
export async function redeemCode(client: Client, code: Buffer, grant: CodeGrant): Promise<Redemption> {
  const accessHash = tokenHash();
  const refreshHash = tokenHash();
  const at = grant.at ?? new Date("2090-03-15T10:02:00.000Z");
  const found = await client.query<RedemptionRow>("SELECT * FROM access.redeem_oauth_code($1, $2, $3, $4, $5, $6, $7, $8, $9)", [
    code,
    grant.clientId,
    grant.redirectUri ?? REDIRECT_URI,
    grant.challenge,
    accessHash,
    refreshHash,
    at,
    later(at, LIFETIMES.accessToken),
    later(at, LIFETIMES.refreshToken),
  ]);
  return redemptionOf(found.rows[0], accessHash, refreshHash);
}

/** What the token endpoint sends with a refresh token: the client's id, and the scopes it narrows to, if any. */
export interface RefreshGrant {
  readonly clientId: string;
  readonly scopes?: readonly string[] | null;
  readonly at?: Date;
}

/** Redeems a refresh token with access.redeem_oauth_refresh_token, as the token endpoint does, on `client` in one statement. */
export async function redeemRefreshToken(client: Client, token: Buffer, grant: RefreshGrant): Promise<Redemption> {
  const accessHash = tokenHash();
  const refreshHash = tokenHash();
  const at = grant.at ?? new Date("2090-03-15T10:30:00.000Z");
  const found = await client.query<RedemptionRow>("SELECT * FROM access.redeem_oauth_refresh_token($1, $2, $3, $4, $5, $6, $7, $8)", [
    token,
    grant.clientId,
    grant.scopes ?? null,
    accessHash,
    refreshHash,
    at,
    later(at, LIFETIMES.accessToken),
    later(at, LIFETIMES.refreshToken),
  ]);
  return redemptionOf(found.rows[0], accessHash, refreshHash);
}

/** A whole login of a client: the client, its request, the approval, and the redemption of its code. */
export interface Login {
  readonly client: RegisteredClient;
  readonly request: OpenedRequest;
  readonly approval: Approval;
  readonly tokens: Redemption;
}

/** Registers a client (unless one is given), opens a request, approves it as `approver` and redeems its code. */
export async function logIn(app: Client, approver: Approver, options: { readonly client?: RegisteredClient; readonly scopes?: readonly string[] } = {}): Promise<Login> {
  const client = options.client ?? (await registerClient(app));
  const request = await openRequest(app, client.id, options.scopes === undefined ? {} : { scopes: options.scopes });
  const approval = await approve(app, approver, request);
  const tokens = await redeemCode(app, approval.code, { clientId: client.clientId, challenge: request.challenge });
  return { client, request, approval, tokens };
}

// The endpoints of the login over HTTP (modules/oauth), as an MCP client and
// its person's browser call them. The approval is the database's, as the
// approve step of the authorization step will make it (approveOpened).

/** What a test sends to the registration endpoint by default: a loopback redirect URI, a name, and both grant types. */
export const CLIENT_METADATA = {
  redirect_uris: [REDIRECT_URI],
  client_name: "Testklienten",
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  token_endpoint_auth_method: "none",
} as const;

/** Posts JSON to the registration endpoint. */
export function postRegistration(server: SignInApp, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return server.send("/v1/oauth/register", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
}

/** Registers a client through the registration endpoint, and gives its client id. */
export async function registerOverHttp(server: SignInApp, metadata: Readonly<Record<string, unknown>> = {}): Promise<string> {
  const response = await postRegistration(server, { ...CLIENT_METADATA, ...metadata });
  const body = (await response.json()) as { client_id?: unknown };
  if (response.status !== 201 || typeof body.client_id !== "string") {
    throw new Error(`The registration answered ${String(response.status)}: ${JSON.stringify(body)}`);
  }
  return body.client_id;
}

/** The query of an authorization request: the client, a challenge of `verifier`, and a state; `extra` adds, and an empty value takes a parameter out. */
export function authorizationQuery(clientId: string, verifier: string, extra: Readonly<Record<string, string>> = {}): string {
  const query = new URLSearchParams({
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    response_type: "code",
    code_challenge: challengeOf(verifier),
    code_challenge_method: "S256",
    state: "made-up-state",
    scope: "companyinformation profile",
    resource: `${TEST_ORIGIN}/mcp`,
  });
  for (const [name, value] of Object.entries(extra)) {
    if (value === "") {
      query.delete(name);
    } else {
      query.set(name, value);
    }
  }
  return query.toString();
}

/** Sends a browser to the authorization endpoint with a query. */
export function getAuthorize(server: SignInApp, query: string): Promise<Response> {
  return server.send(`/v1/oauth/authorize?${query}`, { method: "GET" });
}

/** What the authorization endpoint gave the browser for a good request: the request's token, from Location, and the login cookie's token. */
export interface OpenedOverHttp {
  readonly request: string;
  readonly binding: string;
}

/** The request's token and the login cookie of an answer of the authorization endpoint, after checking that it sends the browser to the web app's page. */
export function openedOf(response: Response): OpenedOverHttp {
  const location = response.headers.get("location") ?? "";
  const request = /^https:\/\/nortfox\.example\/oauth\/authorize\?request=(nfq_[A-Za-z0-9_-]{43})$/.exec(location)?.[1];
  const binding = /^__Host-nortfox-login=(nfl_[A-Za-z0-9_-]{43});/.exec(response.headers.get("set-cookie") ?? "")?.[1];
  if (response.status !== 303 || request === undefined || binding === undefined) {
    throw new Error(`The authorization endpoint answered ${String(response.status)} to ${location}, not the web app's page with a login cookie.`);
  }
  return { request, binding };
}

/** Opens an authorization request of `clientId` through the authorization endpoint, with a challenge of `verifier`. */
export async function authorizeOverHttp(server: SignInApp, clientId: string, verifier: string, extra: Readonly<Record<string, string>> = {}): Promise<OpenedOverHttp> {
  return openedOf(await getAuthorize(server, authorizationQuery(clientId, verifier, extra)));
}

/** A code in clear, as the approve step gives it to the client, and the consent it was issued for. */
export interface ApprovedOverHttp {
  readonly code: string;
  readonly consent: ConsentRow;
}

/**
 * Approves a request that the authorization endpoint opened, in one
 * transaction of the company as the person, as the approve step will (part
 * 5, step 3): uses the request with its token and its login cookie, gives
 * the consent with the scopes asked or `scopes`, and issues a code for it,
 * which lasts 10 minutes from `at`.
 */
export async function approveOpened(app: Client, approver: Approver, opened: OpenedOverHttp, at: Date, scopes?: readonly string[]): Promise<ApprovedOverHttp> {
  const code = newToken("oauthCode");
  return inTransaction(app, { company: approver.company, ...approver.who, channel: "rest" }, async () => {
    const used = await app.query<{ request_id: string; oauth_client_id: string; scopes: string[] }>(
      "SELECT request_id, oauth_client_id, scopes FROM access.use_oauth_request($1, $2, $3)",
      [hashOf(opened.request), hashOf(opened.binding), at],
    );
    const [found] = used.rows;
    if (found === undefined) {
      throw new Error("The request was not used.");
    }
    const given = await app.query<ConsentRow>(INSERT_CONSENT, [approver.company, approver.membership, found.oauth_client_id, scopes ?? found.scopes]);
    const consent = given.rows[0];
    if (consent === undefined) {
      throw new Error("The consent was not given.");
    }
    const issued = await app.query<{ id: string | null }>("SELECT access.issue_oauth_code($1, $2, $3, $4, $5) AS id", [
      hashOf(code),
      found.request_id,
      consent.id,
      at,
      later(at, LIFETIMES.code),
    ]);
    if ((issued.rows[0]?.id ?? null) === null) {
      throw new Error("The code was not issued.");
    }
    return { code, consent };
  });
}

/** Posts a form to an endpoint of the login, as an MCP client does. */
export function postForm(server: SignInApp, path: string, form: Readonly<Record<string, string>>, headers: Record<string, string> = {}): Promise<Response> {
  return server.send(path, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams(form).toString() });
}

/** The token endpoint's answer to a good grant (RFC 6749, 5.1). */
export interface TokenAnswer {
  readonly access_token: string;
  readonly token_type: string;
  readonly expires_in: number;
  readonly refresh_token?: string;
  readonly scope: string;
}

/** An OAuth error's answer (RFC 6749, 5.2). */
export interface OAuthErrorBody {
  readonly error: string;
  readonly error_description: string;
}

/** Exchanges a code at the token endpoint, as the client of `clientId` with `verifier`; `extra` adds or changes parameters. */
export function exchangeCode(server: SignInApp, clientId: string, code: string, verifier: string, extra: Readonly<Record<string, string>> = {}): Promise<Response> {
  return postForm(server, "/v1/oauth/token", { grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI, client_id: clientId, code_verifier: verifier, ...extra });
}

/** Refreshes at the token endpoint, as the client of `clientId`; `extra` adds parameters, such as scope. */
export function refresh(server: SignInApp, clientId: string, refreshToken: string, extra: Readonly<Record<string, string>> = {}): Promise<Response> {
  return postForm(server, "/v1/oauth/token", { grant_type: "refresh_token", refresh_token: refreshToken, client_id: clientId, ...extra });
}

/** The tokens of a good answer of the token endpoint, after checking its status. */
export async function tokensOf(response: Response): Promise<TokenAnswer> {
  const body = (await response.json()) as TokenAnswer;
  if (response.status !== 200) {
    throw new Error(`The token endpoint answered ${String(response.status)}: ${JSON.stringify(body)}`);
  }
  return body;
}

/** The OAuth error of an answer, after checking its status. */
export async function oauthErrorOf(response: Response, status = 400): Promise<OAuthErrorBody> {
  const body = (await response.json()) as OAuthErrorBody;
  if (response.status !== status) {
    throw new Error(`The endpoint answered ${String(response.status)}, not ${String(status)}: ${JSON.stringify(body)}`);
  }
  return body;
}

/** A whole login over HTTP: the client, its verifier, its consent and its first tokens. */
export interface HttpLogin {
  readonly clientId: string;
  readonly verifier: string;
  readonly consent: ConsentRow;
  readonly tokens: TokenAnswer;
}

/** Registers a client (unless one is given), opens a request through the authorization endpoint, approves it as `approver` and exchanges its code, at the server's time. */
export async function logInOverHttp(
  server: SignInApp,
  app: Client,
  approver: Approver,
  options: { readonly clientId?: string; readonly extra?: Readonly<Record<string, string>> } = {},
): Promise<HttpLogin> {
  const clientId = options.clientId ?? (await registerOverHttp(server));
  const verifier = someVerifier();
  const opened = await authorizeOverHttp(server, clientId, verifier, options.extra);
  const { code, consent } = await approveOpened(app, approver, opened, server.clock.now());
  const tokens = await tokensOf(await exchangeCode(server, clientId, code, verifier));
  return { clientId, verifier, consent, tokens };
}

/** A row of access.oauth_access_token_by_token: the live access token that the resolver of /mcp reads. */
export interface LiveAccessToken {
  readonly token_id: string;
  readonly identity_id: string;
  readonly consent_id: string;
  readonly client_id: string;
  readonly scopes: string[];
}

/** The live access token of `token` at `at`, as the resolver of /mcp reads it (part 5, step 4), or undefined when it is refused. */
export async function liveAccessToken(app: Client, token: string, at: Date): Promise<LiveAccessToken | undefined> {
  const [row] = await anonymously<LiveAccessToken>(app, "SELECT token_id, identity_id, consent_id, client_id, scopes FROM access.oauth_access_token_by_token($1, $2)", [
    hashOf(token),
    at,
  ]);
  return row;
}

/** The code of a redirect back to the client, or undefined when it holds none. */
function codeIn(redirectTo: unknown): string | undefined {
  return typeof redirectTo === "string" && URL.canParse(redirectTo) ? (new URL(redirectTo).searchParams.get("code") ?? undefined) : undefined;
}

const ACCESS_TOKEN = /^nfo_[A-Za-z0-9_-]{43}$/;
const REFRESH_TOKEN = /^nfr_[A-Za-z0-9_-]{43}$/;
/** An MCP client's code, or a compatible client's (slice 2e, D17). */
const CODE = /^(?:nfa_[A-Za-z0-9_-]{43}|nfe_[0-9a-f]{36})$/;

/** A compatible client's access token, a JWT, and its refresh token (slice 2e, D17, D18). */
const COMPATIBLE_ACCESS_TOKEN = new RegExp(`^${ANY_JWT.source}$`);
const COMPATIBLE_REFRESH_TOKEN = /^nfh_[0-9a-f]{36}$/;

/** The fields of the token endpoint's good answer, with and without a refresh token (RFC 6749, 5.1). */
const TOKEN_ANSWER_FIELDS = ["access_token,expires_in,scope,token_type", "access_token,expires_in,refresh_token,scope,token_type"];

/** Whether the value of a field is a text of a form. */
function hasForm(value: unknown, form: RegExp): boolean {
  return typeof value === "string" && form.test(value);
}

/**
 * Whether a body is exactly an answer that gives a login's tokens: the token
 * endpoint's good answer to an MCP client, with an access token, a refresh
 * token when it has one, and no other token; the token step's to a
 * compatible client, whose token_type is in small letters, with one of each,
 * or with an access token alone for the client's own credentials; or an
 * approval's redirect back to the client of either kind, whose one token is
 * its one code. Any other body, and one of those with a field more, another
 * kind of token or a second token, is not.
 */
export function issuesTokens(body: string): boolean {
  const parsed = parsedBody(body);
  if (typeof parsed !== "object" || parsed === null) {
    return false;
  }
  const answer = parsed as Readonly<Record<string, unknown>>;
  const fields = Object.keys(answer).sort().join();
  if (fields === "redirectTo") {
    const { redirectTo } = answer;
    if (typeof redirectTo !== "string" || !URL.canParse(redirectTo)) {
      return false;
    }
    const url = new URL(redirectTo);
    const codes = url.searchParams.getAll("code");
    url.searchParams.delete("code");
    return codes.length === 1 && CODE.test(codes[0] ?? "") && tokensIn(url.toString()).length === 0;
  }
  const { access_token: access, refresh_token: refreshed, token_type: type } = answer;
  const [accessForm, refreshForm] = type === "bearer" ? ([COMPATIBLE_ACCESS_TOKEN, COMPATIBLE_REFRESH_TOKEN] as const) : ([ACCESS_TOKEN, REFRESH_TOKEN] as const);
  return (
    (type === "bearer" || type === "Bearer") &&
    hasForm(access, accessForm) &&
    (refreshed === undefined || hasForm(refreshed, refreshForm)) &&
    TOKEN_ANSWER_FIELDS.includes(fields) &&
    typeof answer["expires_in"] === "number" &&
    typeof answer["scope"] === "string" &&
    tokensIn(answer["scope"]).length === 0
  );
}

/**
 * Fails on a token in an answer or a report of `server`, but a login
 * challenge where loginWithPassword gives it, and the code or the tokens of
 * an answer of the MCP login that gives them (issuesTokens), each in that
 * answer only. So a token that comes back in a later answer fails.
 */
export function expectNoTokensButIssued(server: Pick<SignInApp, "bodies" | "reports">): void {
  expectNoTokensButChallenges(server.bodies, server.reports, issuesTokens);
}

// The person's step of an authorization request over HTTP (issue 12, OAuth
// for MCP clients 3), as the web app's page /oauth/authorize takes it: in
// the browser that started the request, which holds its login cookie, with
// the person's session. getAuthorizationRequest reads the request, and
// approveAuthorizationRequest or denyAuthorizationRequest answers where the
// browser goes back to the client.

/** The authorization request as getAuthorizationRequest gives it. */
export interface AuthorizationRequestAnswer {
  readonly kind: "mcp" | "compatible";
  readonly clientName: string;
  readonly redirectHost: string;
  readonly scopes: readonly string[];
  readonly serviceAccount: boolean;
  readonly companies: readonly { readonly id: string; readonly name: string; readonly organizationNumber: string; readonly databaseNumber: number }[];
}

/** The cookies of a browser of the step: the session's and the login cookie, each when the test gives it. */
function stepCookies(session: string | undefined, login: string | undefined): { readonly session?: string; readonly login?: string } {
  return { ...(session === undefined ? {} : { session }), ...(login === undefined ? {} : { login }) };
}

/** Reads the request `requestId` with getAuthorizationRequest, with the session `session` and the login cookie `login`, each when given. */
export function getRequest(server: SignInApp, session: string | undefined, requestId: string, login: string | undefined): Promise<Response> {
  return sendAsBrowser(server, "GET", `/v1/oauth/requests/${requestId}`, { cookies: stepCookies(session, login) });
}

/** What an approval or a denial sends beside its session: the login cookie, an idempotency key and the address, each when given. */
export interface StepOptions {
  readonly login?: string;
  readonly key?: string;
  readonly ipAddress?: string;
}

/** Approves the request `requestId` with approveAuthorizationRequest, in a company with scopes, as the web app does. */
export function approveRequest(
  server: SignInApp,
  session: string,
  requestId: string,
  body: { readonly companyId: string; readonly scopes: readonly string[] },
  options: StepOptions = {},
): Promise<Response> {
  return writeAs(server, session, "POST", `/v1/oauth/requests/${requestId}/approve`, body, options);
}

/** Denies the request `requestId` with denyAuthorizationRequest, as the web app does. */
export function denyRequest(server: SignInApp, session: string, requestId: string, options: StepOptions = {}): Promise<Response> {
  return writeAs(server, session, "POST", `/v1/oauth/requests/${requestId}/deny`, undefined, options);
}

/** The parameters of a redirect back to the client, by name, after checking that it goes to `redirectUri`. */
export function redirectParams(redirectTo: string, redirectUri = REDIRECT_URI): Readonly<Record<string, string>> {
  const url = new URL(redirectTo);
  if (`${url.origin}${url.pathname}` !== redirectUri) {
    throw new Error(`The redirect goes to ${url.origin}${url.pathname}, not to ${redirectUri}.`);
  }
  return Object.fromEntries(url.searchParams);
}

/** A request approved through the person's step: its client and verifier, what the authorization endpoint gave the browser, and the redirect with the code. */
export interface StepApproval {
  readonly clientId: string;
  readonly verifier: string;
  readonly opened: OpenedOverHttp;
  readonly redirectTo: string;
  readonly code: string;
}

/** What a test may give a login through the person's step. */
export interface StepLogin {
  /** The client, by its client id. By default a new one. */
  readonly clientId?: string;
  /** The scopes approved. By default those the request asks: companyinformation and profile. */
  readonly scopes?: readonly string[];
  /** Parameters of the authorization request to add or change (authorizationQuery). */
  readonly extra?: Readonly<Record<string, string>>;
  readonly ipAddress?: string;
}

/**
 * Registers a client (unless one is given), opens a request through the
 * authorization endpoint, and approves it with the session `session` in
 * `companyId`, in the browser that started it, through the person's step.
 */
export async function approveThroughStep(server: SignInApp, session: string, companyId: string, login: StepLogin = {}): Promise<StepApproval> {
  const clientId = login.clientId ?? (await registerOverHttp(server));
  const verifier = someVerifier();
  const opened = await authorizeOverHttp(server, clientId, verifier, login.extra);
  const answer = await approveRequest(
    server,
    session,
    opened.request,
    { companyId, scopes: login.scopes ?? ["companyinformation", "profile"] },
    { login: opened.binding, ...(login.ipAddress === undefined ? {} : { ipAddress: login.ipAddress }) },
  );
  const text = await answer.text();
  const redirectTo = answer.status === 200 ? (JSON.parse(text) as { redirectTo?: unknown }).redirectTo : undefined;
  const code = codeIn(redirectTo);
  if (typeof redirectTo !== "string" || code === undefined) {
    throw new Error(`The approval answered ${String(answer.status)}: ${text}`);
  }
  return { clientId, verifier, opened, redirectTo, code };
}

/** A whole login through the person's step: the approval, and the tokens of its code. */
export interface StepTokens extends StepApproval {
  readonly tokens: TokenAnswer;
}

/** Approves through the person's step (approveThroughStep), and exchanges the code at the token endpoint. */
export async function logInThroughStep(server: SignInApp, session: string, companyId: string, login: StepLogin = {}): Promise<StepTokens> {
  const approval = await approveThroughStep(server, session, companyId, login);
  return { ...approval, tokens: await tokensOf(await exchangeCode(server, approval.clientId, approval.code, approval.verifier)) };
}

/**
 * An MCP client's login for the person of `session` in `companyId`, through
 * the person's step: a new client asks `scopes`, every scope by default, and
 * the person approves them all. The access token is the MCP token that /mcp
 * takes.
 */
export function mcpLogin(server: SignInApp, session: string, companyId: string, scopes: readonly Scope[] = SCOPES): Promise<StepTokens> {
  return logInThroughStep(server, session, companyId, { scopes, extra: { scope: scopes.join(" ") } });
}

/**
 * Fails on a token in an answer or a report of any sign-in app that the test
 * file made, but a login challenge where loginWithPassword gives it, and the
 * codes and tokens that the MCP login's answers give (issuesTokens), each in
 * that answer only; and on a password, a recovery code or a code of the test
 * file in an answer that does not need it or in a report
 * (expectNoSecretsFromSignInApps).
 */
export function expectNoTokensButIssuedFromSignInApps(): void {
  expect(signInApps().length, "The test file made no sign-in app.").toBeGreaterThan(0);
  for (const server of signInApps()) {
    expectNoTokensButIssued(server);
  }
  expectNoSecretsFromSignInApps();
}
