// SPDX-License-Identifier: AGPL-3.0-only

// The clients of the compatible API as the database tests make them
// (db/README.md, the clients of the compatible API). A test registers a
// client as the app does, in the transaction's company, and gives it its
// first secret through access.renew_compatible_client_secret; it makes a
// service account as the owner, in the account's company, as the function of
// an activation does; and it gives a consent as the app, in the transaction's
// company, for a membership there. An API test registers one with
// createClient, by a browser session. The names, the redirect URIs and the
// secrets are made up.

import { createHash, randomInt, randomUUID } from "node:crypto";
import type { Client } from "pg";
import { inTransaction } from "./database.ts";
import type { Actor } from "./ledger.ts";
import { TEST_ORIGIN, cookieHeader, type SignInApp } from "./sign-in.ts";

/** The letters and digits a client id and a secret are drawn from. */
const ALPHANUMERIC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** `length` random letters and digits. */
function alphanumeric(length: number): string {
  return Array.from({ length }, () => ALPHANUMERIC[randomInt(ALPHANUMERIC.length)]).join("");
}

/** A made-up client id in its form: nfg_ and 8 letters and digits. */
export function someCompatibleClientId(): string {
  return `nfg_${alphanumeric(8)}`;
}

/** A made-up secret in its form: nfx_ and 28 letters and digits. */
export function someCompatibleSecret(): string {
  return `nfx_${alphanumeric(28)}`;
}

/** A secret's hash, as the database keeps it: the SHA-256 of the whole secret. */
export function secretHash(secret: string): Buffer {
  return createHash("sha256").update(secret, "utf8").digest();
}

/** The Authorization header of a program that proves its client with HTTP Basic (RFC 7617). */
export function basicHeader(clientId: string, secret: string): string {
  return `Basic ${Buffer.from(`${clientId}:${secret}`, "utf8").toString("base64")}`;
}

/** A made-up redirect URI of a program. */
export const PROGRAM_REDIRECT_URI = "https://program.example.com/callback";

/** A client as the database holds it, with its times as text. */
export interface CompatibleClientRow {
  readonly id: string;
  readonly client_id: string;
  readonly client_company_id: string;
  readonly name: string;
  readonly redirect_uri: string;
  readonly scopes: string[];
  readonly pkce_required: boolean;
  readonly service_accounts_allowed: boolean;
  readonly created_at: string;
  readonly deleted_at: string | null;
}

/** The columns of a client, with its times as text. */
export const COMPATIBLE_CLIENT_COLUMNS =
  "id, client_id, client_company_id, name, redirect_uri, scopes, pkce_required, service_accounts_allowed, created_at::text AS created_at, deleted_at::text AS deleted_at";

/** What a test may give a new client. Each value left out takes a made-up one. */
export interface NewCompatibleClient {
  readonly clientId?: string;
  readonly name?: string;
  readonly redirectUri?: string;
  readonly scopes?: readonly string[];
  readonly pkceRequired?: boolean;
  readonly serviceAccountsAllowed?: boolean;
  readonly secret?: string;
}

/** A client as a test made it: its row, and its secret in clear. */
export interface MadeCompatibleClient {
  readonly row: CompatibleClientRow;
  readonly secret: string;
}

/** The statement that registers a client, as the app runs it. */
export const INSERT_COMPATIBLE_CLIENT = `INSERT INTO access.compatible_clients (client_id, client_company_id, name, redirect_uri, scopes, pkce_required, service_accounts_allowed)
  VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${COMPATIBLE_CLIENT_COLUMNS}`;

/**
 * Registers a client as `app` in `company`, as `who`, through REST, and gives
 * it its first secret, at `at`, in the same transaction.
 */
export async function addCompatibleClient(
  app: Client,
  company: string,
  who: Actor,
  wanted: NewCompatibleClient = {},
  at: Date = new Date(),
): Promise<MadeCompatibleClient> {
  const secret = wanted.secret ?? someCompatibleSecret();
  const clientId = wanted.clientId ?? someCompatibleClientId();
  const row = await inTransaction(app, { company, ...who, channel: "rest" }, async () => {
    const made = await app.query<CompatibleClientRow>(INSERT_COMPATIBLE_CLIENT, [
      clientId,
      company,
      wanted.name ?? "Testprogrammet",
      wanted.redirectUri ?? PROGRAM_REDIRECT_URI,
      wanted.scopes ?? ["bookkeeping", "companyinformation"],
      wanted.pkceRequired ?? false,
      wanted.serviceAccountsAllowed ?? true,
    ]);
    await app.query("SELECT access.renew_compatible_client_secret($1, $2, $3)", [clientId, secretHash(secret), at]);
    return made.rows[0];
  });
  if (row === undefined) {
    throw new Error("The client was not registered.");
  }
  return { row, secret };
}

/** The row id of a client by its client id, read past row level security by `superuser`. */
export async function clientRowIdOf(superuser: Client, clientId: string): Promise<string> {
  const found = await superuser.query<{ id: string }>("SELECT id FROM access.compatible_clients WHERE client_id = $1", [clientId]);
  const [row] = found.rows;
  if (row === undefined) {
    throw new Error(`No client has the client id ${clientId}.`);
  }
  return row.id;
}

/**
 * Makes the service account of `clientRowId` in `company` as the owner, in
 * the company's transaction, and gives its id and number. It works on every
 * schema since the table came, so an upgrade's test may use it too.
 */
export async function addServiceAccount(owner: Client, company: string, clientRowId: string): Promise<{ readonly id: string; readonly number: number }> {
  const found = await inTransaction(owner, { company }, () =>
    owner.query<{ id: string; number: number }>(
      "INSERT INTO access.service_accounts (account_company_id, compatible_client_id) VALUES ($1, $2) RETURNING id, number",
      [company, clientRowId],
    ),
  );
  const [row] = found.rows;
  if (row === undefined) {
    throw new Error("The service account was not made.");
  }
  return row;
}

/** A consent of a compatible client as the database holds it, with its times as text. */
export interface CompatibleConsentRow {
  readonly id: string;
  readonly consent_company_id: string;
  readonly kind: string;
  readonly membership_id: string;
  readonly identity_id: string;
  readonly compatible_client_id: string;
  readonly service_account_id: string | null;
  readonly scopes: string[];
  readonly approved_at: string;
  readonly revoked_at: string | null;
  readonly revoked_by: string | null;
}

/** The columns of a consent, with its times as text. */
export const COMPATIBLE_CONSENT_COLUMNS =
  "id, consent_company_id, kind, membership_id, identity_id, compatible_client_id, service_account_id, scopes, approved_at::text AS approved_at, revoked_at::text AS revoked_at, revoked_by";

/** What a test gives a new consent. */
export interface NewCompatibleConsent {
  readonly clientRowId: string;
  readonly kind?: "user" | "serviceAccount";
  readonly serviceAccountId?: string;
  readonly scopes?: readonly string[];
}

/** The statement that gives a consent, as the app will run it. */
export const INSERT_COMPATIBLE_CONSENT = `INSERT INTO access.compatible_consents (consent_company_id, kind, membership_id, compatible_client_id, service_account_id, scopes)
  VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${COMPATIBLE_CONSENT_COLUMNS}`;

/** Gives a consent as `app` in `company`, for `membership`, as `who`, through REST, and gives its row. */
export async function addCompatibleConsent(app: Client, company: string, membership: string, who: Actor, consent: NewCompatibleConsent): Promise<CompatibleConsentRow> {
  const row = await inTransaction(app, { company, ...who, channel: "rest" }, async () => {
    const made = await app.query<CompatibleConsentRow>(INSERT_COMPATIBLE_CONSENT, [
      company,
      consent.kind ?? "user",
      membership,
      consent.clientRowId,
      consent.serviceAccountId ?? null,
      consent.scopes ?? ["bookkeeping"],
    ]);
    return made.rows[0];
  });
  if (row === undefined) {
    throw new Error("The consent was not given.");
  }
  return row;
}

/** What createClient answers: the client, and its secret, which only this answer and rotateClientSecret's give. */
export interface MadeClient {
  readonly clientId: string;
  readonly name: string;
  readonly redirectUri: string;
  readonly scopes: readonly string[];
  readonly pkceRequired: boolean;
  readonly serviceAccountsAllowed: boolean;
  readonly createdAt: string;
  readonly clientSecret: string;
}

/** What a test may give createClient. Each value left out takes a made-up one. */
export interface WantedClient {
  readonly name?: string;
  readonly redirectUri?: string;
  readonly scopes?: readonly string[];
  readonly pkceRequired?: boolean;
  readonly serviceAccountsAllowed?: boolean;
  readonly key?: string;
}

/** The body of createClient, as a system administrator's browser sends it. */
export function clientBody(wanted: WantedClient = {}): Readonly<Record<string, unknown>> {
  return {
    name: wanted.name ?? "Testprogrammet",
    redirectUri: wanted.redirectUri ?? PROGRAM_REDIRECT_URI,
    scopes: wanted.scopes ?? ["bookkeeping", "companyinformation"],
    pkceRequired: wanted.pkceRequired ?? false,
    serviceAccountsAllowed: wanted.serviceAccountsAllowed ?? true,
  };
}

/**
 * Registers a client with createClient, by `session`, as a browser does. The
 * request goes past the sign-in app's record of answers: its answer holds the
 * secret, as it must, so the scan of the other answers stays strict.
 */
export async function makeClient(server: SignInApp, session: string, wanted: WantedClient = {}): Promise<MadeClient> {
  const response = await server.app.hono.request("/v1/clients", {
    method: "POST",
    headers: { origin: TEST_ORIGIN, "content-type": "application/json", "idempotency-key": wanted.key ?? randomUUID(), ...cookieHeader({ session }) },
    body: JSON.stringify(clientBody(wanted)),
  });
  const text = await response.text();
  if (response.status !== 201) {
    throw new Error(`createClient answered ${String(response.status)}: ${text}`);
  }
  return JSON.parse(text) as MadeClient;
}

/**
 * Sends createClient's or rotateClientSecret's request by `session`, as a
 * browser does, past the sign-in app's record of answers, as makeClient does:
 * an answer that holds a secret holds it as it must, so the scan of the
 * other answers stays strict. A refusal, which holds no secret, is recorded
 * too, so the scan reads it.
 */
export async function sendSecretWrite(
  server: SignInApp,
  session: string,
  path: string,
  body: unknown,
  key: string = randomUUID(),
): Promise<{ readonly status: number; readonly body: Readonly<Record<string, unknown>> }> {
  const response = await server.app.hono.request(path, {
    method: "POST",
    headers: { origin: TEST_ORIGIN, "content-type": "application/json", "idempotency-key": key, ...cookieHeader({ session }) },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  if (response.status >= 400) {
    server.bodies.push(text);
  }
  return { status: response.status, body: JSON.parse(text) as Readonly<Record<string, unknown>> };
}
