// SPDX-License-Identifier: AGPL-3.0-only

// The login of the compatible API as the database tests make it (slice 2e;
// db/README.md, the clients of the compatible API). A test opens an
// authorization request of a registered client through
// access.open_compatible_request, as the authorization step does, reads and
// uses it through the database's functions, issues its code as the person's
// approval does, and redeems the code and its refresh tokens as the token
// step does. An API test sends a browser to the step itself.
// The clients come from ./clients.ts. The times are the server's clock,
// which the tests move forwards only.

import type { Client } from "pg";
import { expect } from "vitest";
import { addCompatibleConsent, basicHeader, makeClient, type MadeClient, type WantedClient } from "./clients.ts";
import { inTransaction } from "./database.ts";
import { anonymously, later, tokenHash } from "./identities.ts";
import type { Actor } from "./ledger.ts";
import { approveRequest, type OpenedOverHttp } from "./oauth.ts";
import type { SignInApp } from "./sign-in.ts";

/** How long a request, a code and the tokens of the compatible login live, in minutes. */
export const COMPATIBLE_LIFETIMES = { request: 10, code: 10, access: 60, refresh: 45 * 24 * 60 } as const;

/** How long a used refresh token is taken again, in minutes. */
export const COMPATIBLE_REUSE_WINDOW = 1;

/** The server's clock when a test names no time. */
const AT = new Date("2090-03-15T10:00:00.000Z");

/** What a test may give a new request. Each value left out takes a made-up one; no redirect URI is one that was not sent. */
export interface NewCompatibleRequest {
  readonly hash?: Buffer;
  readonly binding?: Buffer;
  readonly redirectUri?: string | null;
  readonly scopes?: readonly string[];
  readonly state?: string;
  readonly challenge?: string | null;
  readonly accountType?: string | null;
  readonly at?: Date;
  readonly expiresAt?: Date;
}

/** A request as a test opened it: its row's id, its hash and its binding's hash. */
export interface OpenedCompatibleRequest {
  readonly id: string | null;
  readonly hash: Buffer;
  readonly binding: Buffer;
}

/** Opens a request of `client` (its row's id), as the authorization step does. Its id is null when the database made none. */
export async function openCompatibleRequest(app: Client, client: string, request: NewCompatibleRequest = {}): Promise<OpenedCompatibleRequest> {
  const hash = request.hash ?? tokenHash();
  const binding = request.binding ?? tokenHash();
  const at = request.at ?? AT;
  const [row] = await anonymously<{ id: string | null }>(app, "SELECT access.open_compatible_request($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) AS id", [
    hash,
    client,
    request.redirectUri ?? null,
    request.scopes ?? ["bookkeeping"],
    request.state ?? "made-up-state",
    request.challenge ?? null,
    request.accountType ?? null,
    binding,
    at,
    request.expiresAt ?? later(at, COMPATIBLE_LIFETIMES.request),
  ]);
  return { id: row?.id ?? null, hash, binding };
}

/** A row of access.compatible_request_by_token and access.use_compatible_request. */
export interface CompatibleRequestRow {
  readonly request_id: string;
  readonly compatible_client_id: string;
  readonly client_id: string;
  readonly client_name: string;
  readonly redirect_uri: string;
  readonly scopes: string[];
  readonly state: string;
  readonly account_type: string | null;
}

/** The live request, as the consent page reads it. */
export function compatibleRequestOf(app: Client, request: Pick<OpenedCompatibleRequest, "hash" | "binding">, at = AT): Promise<CompatibleRequestRow[]> {
  return anonymously<CompatibleRequestRow>(app, "SELECT * FROM access.compatible_request_by_token($1, $2, $3)", [request.hash, request.binding, at]);
}

/** Uses the live request, as an approval or a denial does, in the connection's own transaction or a new one. */
export async function useCompatibleRequest(client: Client, request: Pick<OpenedCompatibleRequest, "hash" | "binding">, at = AT): Promise<CompatibleRequestRow[]> {
  return (await client.query<CompatibleRequestRow>("SELECT * FROM access.use_compatible_request($1, $2, $3)", [request.hash, request.binding, at])).rows;
}

/** The client of a live request, by its row's id, as a sign-in names it. */
export function compatibleClientOf(app: Client, request: string | null, binding: Buffer, at = AT): Promise<{ client_id: string; client_name: string }[]> {
  return anonymously(app, "SELECT * FROM access.compatible_client_of_request($1, $2, $3)", [request, binding, at]);
}

/** Issues the code of a used request for a consent as `who` in `company`, and gives its row's id, or null when the database issued none. */
export function issueCompatibleCode(app: Client, company: string, who: Actor, request: string | null, consent: string, code = tokenHash(), at = AT): Promise<string | null> {
  return inTransaction(app, { company, ...who, channel: "rest" }, async () => {
    const made = await app.query<{ id: string | null }>("SELECT access.issue_compatible_code($1, $2, $3, $4, $5) AS id", [
      code,
      request,
      consent,
      at,
      later(at, COMPATIBLE_LIFETIMES.code),
    ]);
    return made.rows[0]?.id ?? null;
  });
}

/** The two kinds of consent: a person's, and a service account's. */
export type CompatibleConsentKind = "user" | "serviceAccount";

/** What the token step reads of a code before it signs: the row of access.compatible_code_grant. A service account's names no person and no membership, and holds its company's number. */
export interface CompatibleCodeGrant {
  readonly kind: CompatibleConsentKind;
  readonly identity_id: string | null;
  readonly user_number: number;
  readonly consent_company_id: string;
  readonly membership_id: string | null;
  readonly database_number: number | null;
  readonly scopes: string[];
  readonly used: boolean;
  readonly challenged: boolean;
}

/** What the token step reads of a refresh token before it signs: the row of access.compatible_refresh_grant. */
export type CompatibleRefreshGrant = Omit<CompatibleCodeGrant, "used" | "challenged">;

/** The grant of a code of `client` (its row's id), as the token step reads it. */
export function compatibleCodeGrant(app: Client, client: string, code: Buffer, at = AT): Promise<CompatibleCodeGrant[]> {
  return anonymously<CompatibleCodeGrant>(app, "SELECT * FROM access.compatible_code_grant($1, $2, $3)", [code, client, at]);
}

/** The hashes of a pair of tokens, as a test gives them to the database. */
export interface TokenPair {
  readonly access: Buffer;
  readonly refresh: Buffer;
}

/** The made-up hashes of a new pair. */
export function somePair(): TokenPair {
  return { access: tokenHash(), refresh: tokenHash() };
}

/** What the token step sends with a code. No redirect URI and no challenge are ones that the program did not send. */
export interface SentWithCode {
  readonly redirectUri?: string | null | undefined;
  readonly challenge?: string | null | undefined;
  readonly at?: Date | undefined;
}

/** Redeems a code of `client` for `pair`, as the token step does, and gives the outcome: issued, reused, or null for a refusal. It runs in the connection's own transaction or a new one. */
export async function redeemCompatibleCode(connection: Client, client: string, code: Buffer, pair: TokenPair = somePair(), sent: SentWithCode = {}): Promise<string | null> {
  const at = sent.at ?? AT;
  const found = await connection.query<{ outcome: string | null }>("SELECT access.redeem_compatible_code($1, $2, $3, $4, $5, $6, $7, $8, $9) AS outcome", [
    code,
    client,
    sent.redirectUri ?? null,
    sent.challenge ?? null,
    pair.access,
    pair.refresh,
    at,
    later(at, COMPATIBLE_LIFETIMES.access),
    later(at, COMPATIBLE_LIFETIMES.refresh),
  ]);
  return found.rows[0]?.outcome ?? null;
}

/** Who approves a compatible client's request, and for which membership of which company. With a service account, the approval activates it. */
export interface CompatibleApprover {
  readonly company: string;
  readonly membership: string;
  readonly who: Actor;
  readonly serviceAccount?: string;
}

/** A login of a compatible client as the database holds it: the consent, the code's hash and its row's id, and the pair that the code gave. */
export interface CompatibleLogin {
  readonly consent: string;
  readonly code: Buffer;
  readonly codeId: string;
  readonly pair: TokenPair;
}

/** The service account of `client` (its row's id) in the company of `approver`, made or found as an activation does, or null when the client may have none. */
export async function activateServiceAccount(app: Client, client: string, approver: CompatibleApprover): Promise<string | null> {
  const [row] = await inTransaction(
    app,
    { company: approver.company, ...approver.who, channel: "rest" },
    async () => (await app.query<{ id: string | null }>("SELECT access.activate_service_account($1) AS id", [client])).rows,
  );
  return row?.id ?? null;
}

/** Approves a request of `client` (its row's id) as `approver` at `at`: a consent, which replaces a live one, and its code, by the code's hash. */
export async function approveCompatible(
  app: Client,
  client: string,
  approver: CompatibleApprover,
  request: NewCompatibleRequest = {},
  code: Buffer = tokenHash(),
): Promise<Omit<CompatibleLogin, "pair">> {
  const at = request.at ?? AT;
  const { serviceAccount } = approver;
  const opened = await openCompatibleRequest(app, client, serviceAccount === undefined ? request : { ...request, accountType: "service" });
  await useCompatibleRequest(app, opened, at);
  const consent = await addCompatibleConsent(app, approver.company, approver.membership, approver.who, {
    clientRowId: client,
    scopes: request.scopes ?? ["bookkeeping"],
    ...(serviceAccount === undefined ? {} : { kind: "serviceAccount", serviceAccountId: serviceAccount }),
  });
  const codeId = await issueCompatibleCode(app, approver.company, approver.who, opened.id, consent.id, code, at);
  if (codeId === null) {
    throw new Error("The database issued no code.");
  }
  return { consent: consent.id, code, codeId };
}

/** Logs a compatible client in for `approver` at `at`: an approval, and its code redeemed. */
export async function logInCompatible(app: Client, client: string, approver: CompatibleApprover, request: NewCompatibleRequest = {}): Promise<CompatibleLogin> {
  const approved = await approveCompatible(app, client, approver, request);
  const pair = somePair();
  const outcome = await redeemCompatibleCode(app, client, approved.code, pair, { redirectUri: request.redirectUri, challenge: request.challenge, at: request.at });
  if (outcome !== "issued") {
    throw new Error(`The code gave ${String(outcome)}, not tokens.`);
  }
  return { ...approved, pair };
}

/** Stops the tokens of a used code of `client`, as the token step does when the code comes back. */
export async function reuseCompatibleCode(connection: Client, client: string, code: Buffer, at = AT): Promise<void> {
  await connection.query("SELECT access.reuse_compatible_code($1, $2, $3)", [code, client, at]);
}

/** The grant of a refresh token of `client`, as the token step reads it. */
export function compatibleRefreshGrant(app: Client, client: string, refresh: Buffer, at = AT): Promise<CompatibleRefreshGrant[]> {
  return anonymously<CompatibleRefreshGrant>(app, "SELECT * FROM access.compatible_refresh_grant($1, $2, $3, $4)", [refresh, client, later(at, -COMPATIBLE_REUSE_WINDOW), at]);
}

/** Uses a refresh token of `client` for `pair`, as the token step does, and tells whether it gave the pair. It runs in the connection's own transaction or a new one. */
export async function redeemCompatibleRefresh(connection: Client, client: string, refresh: Buffer, pair: TokenPair = somePair(), at = AT): Promise<boolean> {
  const found = await connection.query<{ issued: boolean }>("SELECT access.redeem_compatible_refresh_token($1, $2, $3, $4, $5, $6, $7, $8) AS issued", [
    refresh,
    client,
    later(at, -COMPATIBLE_REUSE_WINDOW),
    pair.access,
    pair.refresh,
    at,
    later(at, COMPATIBLE_LIFETIMES.access),
    later(at, COMPATIBLE_LIFETIMES.refresh),
  ]);
  return found.rows[0]?.issued === true;
}

/** Revokes a refresh token of `client`, as the revoke endpoint does. */
export async function revokeCompatibleRefresh(connection: Client, client: string, refresh: Buffer, at = AT): Promise<void> {
  await connection.query("SELECT access.revoke_compatible_refresh_token($1, $2, $3)", [refresh, client, at]);
}

/** The live consent of a client's service account in the company of a number, as client credentials find it: the row of access.compatible_service_account_consent. */
export interface ServiceAccountConsent {
  readonly consent_id: string;
  readonly user_number: number;
  readonly scopes: string[];
}

/** The live service account's consent of `client` (its row's id) in the company with the number `databaseNumber`. */
export function serviceAccountConsentOf(app: Client, client: string, databaseNumber: number): Promise<ServiceAccountConsent[]> {
  return anonymously<ServiceAccountConsent>(app, "SELECT * FROM access.compatible_service_account_consent($1, $2)", [client, databaseNumber]);
}

/** Issues an access token of a client's own credentials for a service account's consent, as the token step does, and tells whether the database did. It runs in the connection's own transaction or a new one. */
export async function issueServiceAccountToken(connection: Client, client: string, consent: string, scopes: readonly string[], access: Buffer = tokenHash(), at = AT): Promise<boolean> {
  const found = await connection.query<{ issued: boolean }>("SELECT access.issue_compatible_service_account_token($1, $2, $3, $4, $5, $6) AS issued", [
    access,
    client,
    consent,
    scopes,
    at,
    later(at, COMPATIBLE_LIFETIMES.access),
  ]);
  return found.rows[0]?.issued === true;
}

/** What the lookup gives of a live access token: the row of access.compatible_access_token_by_token. A person's token names no service account, and a service account's nothing of the person who approved it. */
export interface CompatibleAccessRow {
  readonly token_id: string;
  readonly kind: CompatibleConsentKind;
  readonly identity_id: string | null;
  readonly status: string | null;
  readonly consent_id: string;
  readonly consent_company_id: string;
  readonly membership_id: string | null;
  readonly service_account_id: string | null;
  readonly account_number: number | null;
  readonly database_number: number | null;
  readonly compatible_client_id: string;
  readonly client_id: string;
  readonly client_name: string;
  readonly scopes: string[];
  readonly language: string | null;
}

/** The live access token of a hash, as the resolver looks it up. */
export function compatibleAccessOf(app: Client, access: Buffer, at = AT): Promise<CompatibleAccessRow[]> {
  return anonymously<CompatibleAccessRow>(app, "SELECT * FROM access.compatible_access_token_by_token($1, $2)", [access, at]);
}

/** The established path of the authorization step. */
export const AUTHORIZATION_PATH = "/oauth-v1/auth";

/** The query of a good request of `clientId`, without a redirect URI and a challenge. `extra` adds a parameter or gives it another value, and undefined takes it out. */
export function compatibleQuery(clientId: string, extra: Readonly<Record<string, string | undefined>> = {}): string {
  const given: Readonly<Record<string, string | undefined>> = {
    client_id: clientId,
    response_type: "code",
    state: "made-up-state",
    scope: "bookkeeping companyinformation",
    access_type: "offline",
    ...extra,
  };
  return Object.entries(given)
    .flatMap(([name, value]) => (value === undefined ? [] : [`${encodeURIComponent(name)}=${encodeURIComponent(value)}`]))
    .join("&");
}

/** Sends a browser to the authorization step with a query. */
export function getAuthorizationStep(server: SignInApp, query: string): Promise<Response> {
  return server.send(`${AUTHORIZATION_PATH}?${query}`, { method: "GET" });
}

/** The request's id and the login cookie of an answer of the authorization step, after checking that it sends the browser to the web app's page and nowhere else. */
export function openedStepOf(response: Response): OpenedOverHttp {
  const location = response.headers.get("location") ?? "";
  const request = /^https:\/\/nortfox\.example\/oauth\/authorize\?request=(nfw_[A-Za-z0-9_-]{43})$/.exec(location)?.[1];
  const binding = /^__Host-nortfox-login=(nfl_[A-Za-z0-9_-]{43});/.exec(response.headers.get("set-cookie") ?? "")?.[1];
  if (response.status !== 303 || request === undefined || binding === undefined) {
    throw new Error(`The authorization step answered ${String(response.status)} to ${location}, not the web app's page with a login cookie.`);
  }
  return { request, binding };
}

/** Opens a request of `clientId` through the authorization step, in a browser of its own: `extra` changes the query (compatibleQuery). */
export async function openStep(server: SignInApp, clientId: string, extra: Readonly<Record<string, string | undefined>> = {}): Promise<OpenedOverHttp> {
  return openedStepOf(await getAuthorizationStep(server, compatibleQuery(clientId, extra)));
}

// The login over HTTP, as a program written for the established system makes
// it: the person approves its request in a browser, and the program sends the
// code, and later each refresh token, to the token step with HTTP Basic.

/** The established path of the token step. */
export const TOKEN_PATH = "/oauth-v1/token";

/** The established path of the revoke endpoint. */
export const REVOKE_PATH = "/oauth-v1/revoke";

/** The content types of the two endpoints' answers, byte for byte: one that a browser would show as a page, and plain text. */
export const PROGRAM_HTML = "text/html; charset=UTF-8";
export const PROGRAM_PLAIN = "text/plain;charset=UTF-8";

/** A refusal of the token step or the revoke endpoint, as the program gets it: its content type and its body, byte for byte. */
export interface ProgramRefusal {
  readonly type: string;
  readonly body: string;
  /** 400 when it is left out. */
  readonly status?: number;
}

const CODE_TEXT = '{"error":"invalid_grant","error_description":"Authorization code doesn\'t exist or is invalid for the client"}';

/** The established refusals. A used code gets the text of any other code that does not hold, as a page's type. */
export const PROGRAM_REFUSALS = {
  client: { type: PROGRAM_HTML, body: '{"error":"invalid_client","error_description":"The client credentials are invalid"}' },
  code: { type: PROGRAM_PLAIN, body: CODE_TEXT },
  usedCode: { type: PROGRAM_HTML, body: CODE_TEXT },
  refreshToken: { type: PROGRAM_HTML, body: '{"error":"invalid_grant","error_description":"Invalid refresh token"}' },
  tenant: { type: PROGRAM_PLAIN, body: '{"error":"invalid_request","error_description":"Tenant does not exist."}', status: 403 },
} as const satisfies Readonly<Record<string, ProgramRefusal>>;

/** The refusal of a request that is not well formed, with a text of NortFox's own. The body is written as every other of the compatible API: a slash is escaped. */
export function invalidProgramRequest(text: string): ProgramRefusal {
  return { type: PROGRAM_PLAIN, body: JSON.stringify({ error: "invalid_request", error_description: text }).replaceAll("/", "\\/") };
}

/** Expects a refusal: its status, its body and its content type, kept by no cache, and nothing else in its head. */
export async function expectProgramRefused(response: Response, refusal: ProgramRefusal): Promise<void> {
  expect(await response.text()).toBe(refusal.body);
  expect(response.status).toBe(refusal.status ?? 400);
  expect([...response.headers]).toEqual([
    ["cache-control", "no-store"],
    ["content-type", refusal.type],
  ]);
}

/** A program's client: its public id, and the secret it proves itself with. */
export type ProgramClient = Pick<MadeClient, "clientId" | "clientSecret">;

/** The scopes that a program of these helpers asks for. A person needs no permission in the company to give them. */
const PROGRAM_SCOPES = ["companyinformation", "profile"] as const;

/** Registers a program's client with createClient, by `session` (makeClient), with the scopes that the helpers ask for. */
export function makeProgram(server: SignInApp, session: string, wanted: WantedClient = {}): Promise<MadeClient> {
  return makeClient(server, session, { scopes: PROGRAM_SCOPES, ...wanted });
}

/** Posts a form to an endpoint of the login, as the program of `client` does with HTTP Basic, or as nobody. A body given as text is sent as it is. */
export function postAsProgram(
  server: SignInApp,
  path: string,
  client: ProgramClient | undefined,
  form: Readonly<Record<string, string>> | string,
  headers: Readonly<Record<string, string>> = {},
): Promise<Response> {
  return server.send(path, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      ...(client === undefined ? {} : { authorization: basicHeader(client.clientId, client.clientSecret) }),
      ...headers,
    },
    body: typeof form === "string" ? form : new URLSearchParams(form).toString(),
  });
}

/** Sends a code to the token step, as `client`; `extra` adds a parameter, such as code_verifier. */
export function exchangeProgramCode(server: SignInApp, client: ProgramClient, code: string, extra: Readonly<Record<string, string>> = {}): Promise<Response> {
  return postAsProgram(server, TOKEN_PATH, client, { grant_type: "authorization_code", code, ...extra });
}

/** Sends a refresh token to the token step, as `client`. */
export function refreshProgram(server: SignInApp, client: ProgramClient, refreshToken: string): Promise<Response> {
  return postAsProgram(server, TOKEN_PATH, client, { grant_type: "refresh_token", refresh_token: refreshToken });
}

/** Asks the token step for a service account's token with the client's own credentials, for the company of the tenant id: its number as the program knows it, or nothing for a request without the header. `form` adds a parameter, such as scope. */
export function askForAccount(server: SignInApp, client: ProgramClient, tenantId: number | string | undefined, form: Readonly<Record<string, string>> = {}): Promise<Response> {
  return postAsProgram(server, TOKEN_PATH, client, { grant_type: "client_credentials", ...form }, tenantId === undefined ? {} : { TenantId: String(tenantId) });
}

/** The token step's good answer to client credentials: an access token, and no refresh token. */
export interface AccountTokens {
  readonly access_token: string;
  readonly expires_in: number;
  readonly token_type: string;
  readonly scope: string;
}

/** The token step's good answer to a code and to a refresh token. */
export interface ProgramTokens extends AccountTokens {
  readonly refresh_token: string;
}

/** The JSON of a good answer of the token step, after checking its status. */
async function goodAnswerOf(response: Response): Promise<unknown> {
  const text = await response.text();
  if (response.status !== 200) {
    throw new Error(`The token step answered ${String(response.status)}: ${text}`);
  }
  return JSON.parse(text);
}

/** The tokens of a good answer of the token step to a code or a refresh token, after checking its status. */
export async function programTokensOf(response: Response): Promise<ProgramTokens> {
  return (await goodAnswerOf(response)) as ProgramTokens;
}

/** The access token of a service account, which the token step gives for the client's own credentials (askForAccount), after checking the status. */
export async function accountTokensOf(...asked: Parameters<typeof askForAccount>): Promise<AccountTokens> {
  return (await goodAnswerOf(await askForAccount(...asked))) as AccountTokens;
}

/** The claims of an access token that name its subject, its company, its client and its scopes. */
export function claimsOf(accessToken: string): Readonly<Record<"userId" | "tenantId" | "clientId" | "scope", unknown>> {
  const { userId, tenantId, clientId, scope } = JSON.parse(Buffer.from(accessToken.split(".")[1] ?? "", "base64url").toString("utf8")) as Readonly<Record<string, unknown>>;
  return { userId, tenantId, clientId, scope };
}

/** Who approves a program's request over HTTP: a session, and the company it is for. */
export interface ApprovingSession {
  readonly session: string;
  readonly id: string;
}

/** Opens a request of `client` at the authorization step and approves it as asked, in the approver's browser and company, and gives the code. `extra` changes the query (compatibleQuery). */
export async function approveProgram(server: SignInApp, client: ProgramClient, approver: ApprovingSession, extra: Readonly<Record<string, string | undefined>> = {}): Promise<string> {
  const scope = extra["scope"] ?? PROGRAM_SCOPES.join(" ");
  const scopes = scope.split(" ");
  const opened = await openStep(server, client.clientId, { ...extra, scope });
  const answer = await approveRequest(server, approver.session, opened.request, { companyId: approver.id, scopes }, { login: opened.binding });
  const text = await answer.text();
  const redirectTo = answer.status === 200 ? (JSON.parse(text) as { redirectTo: string }).redirectTo : undefined;
  const code = redirectTo === undefined ? null : new URL(redirectTo).searchParams.get("code");
  if (code === null) {
    throw new Error(`The approval answered ${String(answer.status)}: ${text}`);
  }
  return code;
}

/** A whole login of a program: the approval of its request, and the tokens of its code. */
export async function logInProgram(server: SignInApp, client: ProgramClient, approver: ApprovingSession, extra: Readonly<Record<string, string | undefined>> = {}): Promise<ProgramTokens> {
  return programTokensOf(await exchangeProgramCode(server, client, await approveProgram(server, client, approver, extra)));
}

/** A login of a program's service account: the account's id and number, its consent, and the tokens that its code gave. */
export interface ServiceAccountLogin {
  readonly id: string;
  readonly number: number;
  readonly consent: string;
  readonly tokens: ProgramTokens;
}

/** The live consent of the service account of `client` in `company`, with the account, read past row level security by `superuser`, or undefined. */
export async function serviceAccountOf(superuser: Client, client: Pick<ProgramClient, "clientId">, company: string): Promise<Omit<ServiceAccountLogin, "tokens"> | undefined> {
  const found = await superuser.query<Omit<ServiceAccountLogin, "tokens">>(
    `SELECT a.id, a.number, k.id AS consent FROM access.service_accounts AS a
     JOIN access.compatible_clients AS c ON c.id = a.compatible_client_id
     JOIN access.compatible_consents AS k ON k.service_account_id = a.id AND k.revoked_at IS NULL
     WHERE c.client_id = $1 AND a.account_company_id = $2`,
    [client.clientId, company],
  );
  return found.rows[0];
}

/** A code of the service account of `client`, in clear, with the account and its consent: `approver`, a system administrator, activates it in their company at the authorization step and in their browser. */
export async function approveServiceAccount(
  server: SignInApp,
  superuser: Client,
  client: ProgramClient,
  approver: ApprovingSession,
  scopes: readonly string[] = PROGRAM_SCOPES,
): Promise<Omit<ServiceAccountLogin, "tokens"> & { readonly code: string }> {
  const code = await approveProgram(server, client, approver, { account_type: "service", scope: scopes.join(" ") });
  const account = await serviceAccountOf(superuser, client, approver.id);
  if (account === undefined) {
    throw new Error("The activation made no service account.");
  }
  return { ...account, code };
}

/** A whole login of a program's service account: its activation, and the tokens that the token step gives the program for its code. */
export async function logInServiceAccount(...given: Parameters<typeof approveServiceAccount>): Promise<ServiceAccountLogin> {
  const [server, , client] = given;
  const { code, ...account } = await approveServiceAccount(...given);
  return { ...account, tokens: await programTokensOf(await exchangeProgramCode(server, client, code)) };
}

/** Sends a refresh token to the revoke endpoint, as `client` and as an established program sends it. */
export function revokeAsProgram(server: SignInApp, client: ProgramClient, refreshToken: string): Promise<Response> {
  return postAsProgram(server, REVOKE_PATH, client, { token_type_hint: "refresh_token", token: refreshToken });
}

/** Expects the revoke endpoint's one good answer, byte for byte, with nothing else in its head. */
export async function expectRevokeAnswer(response: Response): Promise<void> {
  expect(await response.text()).toBe('{"revoked":true}');
  expect(response.status).toBe(200);
  expect([...response.headers]).toEqual([
    ["cache-control", "no-store"],
    ["content-type", PROGRAM_HTML],
  ]);
}

/** Reads `path` on /3 with a bearer token, as a program does. */
export function readAsProgram(server: SignInApp, token: string, path = "/3/companyinformation"): Promise<Response> {
  return server.send(path, { method: "GET", headers: { authorization: `Bearer ${token}` } });
}

/** Expects that an access token names an actor on /3: it reads the company's information. */
export async function expectReads(server: SignInApp, accessToken: string): Promise<void> {
  expect((await readAsProgram(server, accessToken)).status).toBe(200);
}

/** Expects that an access token names no actor on /3: the 401 of a token that is wrong, old or stopped. */
export async function expectNamesNobody(server: SignInApp, accessToken: string): Promise<void> {
  const answer = await readAsProgram(server, accessToken);
  expect({ status: answer.status, text: await answer.text() }).toEqual({ status: 401, text: '{"message":"unauthorized"}' });
}
