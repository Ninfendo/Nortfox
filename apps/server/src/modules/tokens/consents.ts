// SPDX-License-Identifier: AGPL-3.0-only

// The consents (issue 12, OAuth for MCP clients 7; slice 2e, Clients;
// db/README.md, the MCP login and the clients of the compatible API). Two
// install-wide tables of the company class hold them: access.consents an MCP
// client's, and access.compatible_consents a compatible client's, a
// person's or a service account's. The app reads and revokes only the
// transaction's company's. A consent is given at the person's step of a
// login (modules/oauth/authorization-step.ts); the database stamps who
// revoked it, and writes its entries in the company's behandlingshistorik.
// A compatible consent may name a client of another company: the app reads
// of that client only its id, its name and whether it is deleted, through
// access.compatible_consent_clients (D55).
//
// - listConsents: the company's live consents of both tables, by when they
//   were given, each with its kind and its client: the actor's own, or every
//   one with consents:all, which a system administrator holds. A consent of
//   a deleted client is listed no more (Q6's A).
// - revokeConsent: a live consent of the company, of either table, the
//   actor's own, or any with consents:all, by the server's clock. Every
//   token it gave is refused from the next request on: the lookups of the
//   tokens read the consent. Any other id, also one of a revoked consent or
//   of a deleted client's, gets consent-not-found, so a member learns
//   nothing of another's consents.

import { listConsents, revokeConsent, type Consent } from "@nortfox/contract";
import { contextOfPerson, type CompanyContext } from "../../api/context.ts";
import { handleData, handleList, ok, refused } from "../../api/operation.ts";
import { message } from "@nortfox/i18n";

/** A consent with its kind and its client, as the app reads it. */
interface ConsentRow {
  readonly id: string;
  readonly kind: Consent["kind"];
  readonly client_id: string;
  readonly client_name: string;
  readonly scopes: Consent["scopes"];
  readonly identity_id: string;
  readonly approved_at: Date;
}

/**
 * The company's live consents of both tables, with their clients, the
 * actor's own when $1 names the actor: an MCP client's, of kind mcp, and a
 * compatible client's that is not deleted, with the client's id and name
 * from the lookup function.
 */
const LIVE_CONSENTS = `
  SELECT k.id, 'mcp' AS kind, c.client_id, c.client_name, k.scopes, k.identity_id, k.approved_at
  FROM access.consents AS k JOIN access.oauth_clients AS c ON c.id = k.oauth_client_id
  WHERE k.revoked_at IS NULL AND ($1::uuid IS NULL OR k.identity_id = $1)
  UNION ALL
  SELECT k.id, k.kind, c.client_id, c.name AS client_name, k.scopes, k.identity_id, k.approved_at
  FROM access.compatible_consents AS k JOIN access.compatible_consent_clients() AS c ON c.id = k.compatible_client_id
  WHERE k.revoked_at IS NULL AND NOT c.deleted AND ($1::uuid IS NULL OR k.identity_id = $1)`;

/** A consent as the API gives it. */
function consentOf(row: ConsentRow): Consent {
  return {
    id: row.id,
    kind: row.kind,
    client: { clientId: row.client_id, clientName: row.client_name },
    scopes: row.scopes,
    userId: row.identity_id,
    approvedAt: row.approved_at.toISOString(),
  };
}

/** The person whose consents the actor reaches: their own, or null for every one of the company with consents:all. */
function ownerOf(context: CompanyContext): string | null {
  const { company, personId } = contextOfPerson(context);
  return company.permissions.includes("consents:all") ? null : personId;
}

export const listConsentsHandler = handleList(listConsents, async ({ context, tx, page }) => {
  const owner = ownerOf(context);
  const [afterAt, afterId] = page.after ?? [];
  const found = await tx.query<ConsentRow>(
    `SELECT * FROM (${LIVE_CONSENTS}) AS k
     WHERE $2::timestamptz IS NULL OR (k.approved_at, k.id) > ($2, $3::uuid)
     ORDER BY k.approved_at, k.id LIMIT $4`,
    [owner, afterAt ?? null, afterId ?? null, page.limit + 1],
  );
  const counted = await tx.query<{ total: string }>(`SELECT count(*) AS total FROM (${LIVE_CONSENTS}) AS k`, [owner]);
  const items = found.rows.slice(0, page.limit).map(consentOf);
  // A count gives one row.
  const total = Number((counted.rows as [{ readonly total: string }])[0].total);
  const last = found.rows.length > page.limit ? found.rows[page.limit - 1] : undefined;
  return ok(last === undefined ? { items, total } : { items, total, next: [last.approved_at.toISOString(), last.id] });
});

export const revokeConsentHandler = handleData(revokeConsent, async ({ context, tx, now }, { params }) => {
  const owner = ownerOf(context);
  const revoked = await tx.query(
    "UPDATE access.consents SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL AND ($3::uuid IS NULL OR identity_id = $3) RETURNING id",
    [params.consentId, now(), owner],
  );
  // An MCP client's consent, or else a compatible client's of a client that is not deleted.
  const done =
    revoked.rows.length > 0
      ? revoked
      : await tx.query(
          `UPDATE access.compatible_consents AS k SET revoked_at = $2
           WHERE k.id = $1 AND k.revoked_at IS NULL AND ($3::uuid IS NULL OR k.identity_id = $3)
             AND k.compatible_client_id IN (SELECT c.id FROM access.compatible_consent_clients() AS c WHERE NOT c.deleted)
           RETURNING k.id`,
          [params.consentId, now(), owner],
        );
  if (done.rows.length === 0) {
    return refused({
      code: "consent-not-found",
      detail: message("problem.consent-not-found"),
      pointer: "/consentId",
    });
  }
  return ok({});
});
