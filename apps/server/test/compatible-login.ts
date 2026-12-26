// SPDX-License-Identifier: AGPL-3.0-only

// The login of the compatible API as the database tests make it (slice 2e;
// db/README.md, the clients of the compatible API). A test opens an
// authorization request of a registered client through
// access.open_compatible_request, as the authorization step does, reads and
// uses it through the database's functions, and issues its code as the
// person's approval will. An API test sends a browser to the step itself.
// The clients come from ./clients.ts. The times are the server's clock,
// which the tests move forwards only.

import type { Client } from "pg";
import { inTransaction } from "./database.ts";
import { anonymously, later, tokenHash } from "./identities.ts";
import type { Actor } from "./ledger.ts";
import type { OpenedOverHttp } from "./oauth.ts";
import type { SignInApp } from "./sign-in.ts";

/** How long a request and a code of the compatible login live, in minutes. */
export const COMPATIBLE_LIFETIMES = { request: 10, code: 10 } as const;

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
