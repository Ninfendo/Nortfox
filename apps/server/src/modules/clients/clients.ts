// SPDX-License-Identifier: AGPL-3.0-only

// The clients of the compatible API (slice 2e, Clients; db/README.md, the
// clients of the compatible API). access.compatible_clients is an
// install-wide table of the company class: the app reads, registers,
// changes and deletes only the transaction's company's clients. The
// database stamps a client's registration, and writes each registration,
// change, new secret and deletion in the company's behandlingshistorik. A
// handler never reads a secret's hash: the secrets are reached only through
// access.renew_compatible_client_secret.
//
// - createClient, in a browser session (the session-only mark): a new client
//   id, nfg_ and 8 letters and digits, drawn again while another client
//   holds it, and a new secret, nfx_ and 28, stored as its SHA-256. The
//   scopes are kept once each, in the order of CLIENT_SCOPES. The answer
//   holds the secret, which the runner never keeps with the write's key: a
//   repeat with the key gets answer-shown-once, with the client. A session
//   from a BankID login registers none: 422 bankid-session-not-allowed, and
//   nothing is written (the owner's choice N of 2026-12-01).
// - listClients: the company's live clients, by when they were registered.
// - getClient: one live client of the company, by its client id.
// - updateClient: any of its name, redirect URI, scopes and two settings. A
//   field left out stays. A change that changes nothing writes nothing.
//   Every consent and service account keeps what it was given.
// - rotateClientSecret, in a browser session: a new secret, and the old one
//   is refused from then on. Shown once, as createClient's. A session from a
//   BankID login gets none: 422 bankid-session-not-allowed.
// - deleteClient: the client is deleted, by the server's clock, and every
//   lookup finds it no more, so every token it gave stops, in every company.
//
// A client of another company, a deleted one and an id that names none get
// the same 422 client-not-found, so a company learns nothing of another's
// clients.

import {
  CLIENT_SCOPES,
  createClient,
  deleteClient,
  getClient,
  listClients,
  rotateClientSecret,
  updateClient,
  type Client,
  type ClientScopeName,
} from "@nortfox/contract";
import { message } from "@nortfox/i18n";
import { handleData, handleList, ok, refused, type RuleRefusal } from "../../api/operation.ts";
import { newClientId, newClientSecret } from "../../auth/client-credentials.ts";
import { tokenHash } from "../../auth/tokens.ts";
import type { Queryable } from "../../db/database.ts";
import { BANKID_SESSION_NOT_ALLOWED, fromBankIdLogin } from "../auth/sign-in.ts";

/** A client as the app reads it: never a secret. */
interface ClientRow {
  readonly id: string;
  readonly client_id: string;
  readonly name: string;
  readonly redirect_uri: string;
  readonly scopes: ClientScopeName[];
  readonly pkce_required: boolean;
  readonly service_accounts_allowed: boolean;
  readonly created_at: Date;
}

/** The columns of a client that the API gives, with its row id for the list's order. */
const CLIENT_COLUMNS = "id, client_id, name, redirect_uri, scopes, pkce_required, service_accounts_allowed, created_at";

/** The refusal of a client id that names no live client of the company. */
const CLIENT_NOT_FOUND: RuleRefusal = { code: "client-not-found", detail: message("problem.client-not-found"), pointer: "/clientId" };

/** How many client ids a registration draws, each taken by another client, before it gives up as a fault. 62^8 ids make a second one rare. */
export const MOST_CLIENT_ID_DRAWS = 5;

/** A client as the API gives it. */
function clientOf(row: ClientRow): Client {
  return {
    clientId: row.client_id,
    name: row.name,
    redirectUri: row.redirect_uri,
    scopes: row.scopes,
    pkceRequired: row.pkce_required,
    serviceAccountsAllowed: row.service_accounts_allowed,
    createdAt: row.created_at.toISOString(),
  };
}

/** The scopes, each once, in the order of CLIENT_SCOPES. */
function inListOrder(scopes: readonly ClientScopeName[]): ClientScopeName[] {
  return CLIENT_SCOPES.filter((scope) => scopes.includes(scope));
}

/** A live client of the transaction's company by its client id, locked FOR NO KEY UPDATE when `lock` says so, or undefined. */
async function liveClient(tx: Queryable, clientId: string, lock = false): Promise<ClientRow | undefined> {
  const found = await tx.query<ClientRow>(
    `SELECT ${CLIENT_COLUMNS} FROM access.compatible_clients WHERE client_id = $1 AND deleted_at IS NULL${lock ? " FOR NO KEY UPDATE" : ""}`,
    [clientId],
  );
  return found.rows[0];
}

/**
 * Gives `client`, a live client of the transaction's company that the
 * transaction found, a new secret at `at`, and gives the secret. The old
 * one, if any, is replaced. The function holds the client's row first.
 */
async function newSecretOf(tx: Queryable, client: ClientRow, at: Date): Promise<string> {
  const secret = newClientSecret();
  await tx.query("SELECT access.renew_compatible_client_secret($1, $2, $3)", [client.client_id, tokenHash(secret), at]);
  return secret;
}

export const createClientHandler = handleData(createClient, async ({ context, tx, now }, { body }) => {
  if (fromBankIdLogin(context.credential)) {
    return refused(BANKID_SESSION_NOT_ALLOWED);
  }
  const scopes = inListOrder(body.scopes);
  for (let draw = 0; draw < MOST_CLIENT_ID_DRAWS; draw += 1) {
    // A client id that another client holds, of any company, makes no row, and the next draw tries again.
    const made = await tx.query<ClientRow>(
      `INSERT INTO access.compatible_clients (client_id, client_company_id, name, redirect_uri, scopes, pkce_required, service_accounts_allowed)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (client_id) DO NOTHING RETURNING ${CLIENT_COLUMNS}`,
      [newClientId(), context.company.companyId, body.name, body.redirectUri, scopes, body.pkceRequired, body.serviceAccountsAllowed],
    );
    const [row] = made.rows;
    if (row !== undefined) {
      return ok({ ...clientOf(row), clientSecret: await newSecretOf(tx, row, now()) });
    }
  }
  throw new Error(`${String(MOST_CLIENT_ID_DRAWS)} client ids in a row were taken.`);
});

export const listClientsHandler = handleList(listClients, async ({ tx, page }) => {
  const [afterAt, afterId] = page.after ?? [];
  const found = await tx.query<ClientRow>(
    `SELECT ${CLIENT_COLUMNS} FROM access.compatible_clients
     WHERE deleted_at IS NULL AND ($1::timestamptz IS NULL OR (created_at, id) > ($1, $2::uuid))
     ORDER BY created_at, id LIMIT $3`,
    [afterAt ?? null, afterId ?? null, page.limit + 1],
  );
  const counted = await tx.query<{ total: string }>("SELECT count(*) AS total FROM access.compatible_clients WHERE deleted_at IS NULL");
  const items = found.rows.slice(0, page.limit).map(clientOf);
  // A count gives one row.
  const total = Number((counted.rows as [{ readonly total: string }])[0].total);
  const last = found.rows.length > page.limit ? found.rows[page.limit - 1] : undefined;
  return ok(last === undefined ? { items, total } : { items, total, next: [last.created_at.toISOString(), last.id] });
});

export const getClientHandler = handleData(getClient, async ({ tx }, { params }) => {
  const row = await liveClient(tx, params.clientId);
  return row === undefined ? refused(CLIENT_NOT_FOUND) : ok(clientOf(row));
});

export const updateClientHandler = handleData(updateClient, async ({ tx }, { params, body }) => {
  // The row is locked first, so two changes at once take turns, and each keeps the fields the other gave.
  const current = await liveClient(tx, params.clientId, true);
  if (current === undefined) {
    return refused(CLIENT_NOT_FOUND);
  }
  const changed = {
    name: body.name ?? current.name,
    redirect_uri: body.redirectUri ?? current.redirect_uri,
    scopes: body.scopes === undefined ? current.scopes : inListOrder(body.scopes),
    pkce_required: body.pkceRequired ?? current.pkce_required,
    service_accounts_allowed: body.serviceAccountsAllowed ?? current.service_accounts_allowed,
  };
  const same =
    changed.name === current.name &&
    changed.redirect_uri === current.redirect_uri &&
    changed.scopes.join() === current.scopes.join() &&
    changed.pkce_required === current.pkce_required &&
    changed.service_accounts_allowed === current.service_accounts_allowed;
  if (same) {
    return ok(clientOf(current));
  }
  const written = await tx.query<ClientRow>(
    `UPDATE access.compatible_clients SET name = $2, redirect_uri = $3, scopes = $4, pkce_required = $5, service_accounts_allowed = $6 WHERE id = $1 RETURNING ${CLIENT_COLUMNS}`,
    [current.id, changed.name, changed.redirect_uri, changed.scopes, changed.pkce_required, changed.service_accounts_allowed],
  );
  // The locked row is still there: no client is deleted from the table.
  return ok(clientOf((written.rows as [ClientRow])[0]));
});

export const rotateClientSecretHandler = handleData(rotateClientSecret, async ({ context, tx, now }, { params }) => {
  if (fromBankIdLogin(context.credential)) {
    return refused(BANKID_SESSION_NOT_ALLOWED);
  }
  // The row is locked first, so two new secrets of one client take turns, and a deletion waits.
  const row = await liveClient(tx, params.clientId, true);
  return row === undefined ? refused(CLIENT_NOT_FOUND) : ok({ ...clientOf(row), clientSecret: await newSecretOf(tx, row, now()) });
});

export const deleteClientHandler = handleData(deleteClient, async ({ tx, now }, { params }) => {
  const deleted = await tx.query("UPDATE access.compatible_clients SET deleted_at = $2 WHERE client_id = $1 AND deleted_at IS NULL RETURNING id", [params.clientId, now()]);
  return deleted.rows.length === 0 ? refused(CLIENT_NOT_FOUND) : ok({});
});
