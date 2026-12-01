// SPDX-License-Identifier: AGPL-3.0-only

// The consents of the MCP login (issue 12, OAuth for MCP clients 7;
// db/README.md, the MCP login). access.consents is an install-wide table of
// the company class: the app reads and revokes only the consents of the
// transaction's company. A consent is given at the person's step of the
// login (modules/oauth/authorization-step.ts); the database stamps who
// revoked it, and writes its entries in the company's behandlingshistorik.
//
// - listConsents: the company's live consents, by when they were given, with
//   their client: the actor's own, or every one with consents:all, which a
//   system administrator holds.
// - revokeConsent: a live consent of the company, the actor's own, or any
//   with consents:all, by the server's clock. Every token it gave is refused
//   from the next request on: the lookups of the tokens read the consent.
//   Any other id, also one of a revoked consent, gets consent-not-found, so
//   a member learns nothing of another's consents.

import { listConsents, revokeConsent, type Consent } from "@nortfox/contract";
import type { CompanyContext } from "../../api/context.ts";
import { handleData, handleList, ok, refused } from "../../api/operation.ts";

/** A consent with its client, as the app reads it. */
interface ConsentRow {
  readonly id: string;
  readonly client_id: string;
  readonly client_name: string;
  readonly scopes: Consent["scopes"];
  readonly identity_id: string;
  readonly approved_at: Date;
}

/** A consent as the API gives it. */
function consentOf(row: ConsentRow): Consent {
  return {
    id: row.id,
    client: { clientId: row.client_id, clientName: row.client_name },
    scopes: row.scopes,
    userId: row.identity_id,
    approvedAt: row.approved_at.toISOString(),
  };
}

/** The person whose consents the actor reaches: their own, or null for every one of the company with consents:all. */
function ownerOf(context: CompanyContext): string | null {
  return context.company.permissions.includes("consents:all") ? null : context.personId;
}

export const listConsentsHandler = handleList(listConsents, async ({ context, tx, page }) => {
  const owner = ownerOf(context);
  const [afterAt, afterId] = page.after ?? [];
  const found = await tx.query<ConsentRow>(
    `SELECT k.id, c.client_id, c.client_name, k.scopes, k.identity_id, k.approved_at
     FROM access.consents AS k JOIN access.oauth_clients AS c ON c.id = k.oauth_client_id
     WHERE k.revoked_at IS NULL AND ($1::uuid IS NULL OR k.identity_id = $1) AND ($2::timestamptz IS NULL OR (k.approved_at, k.id) > ($2, $3::uuid))
     ORDER BY k.approved_at, k.id LIMIT $4`,
    [owner, afterAt ?? null, afterId ?? null, page.limit + 1],
  );
  const counted = await tx.query<{ total: string }>("SELECT count(*) AS total FROM access.consents WHERE revoked_at IS NULL AND ($1::uuid IS NULL OR identity_id = $1)", [
    owner,
  ]);
  const items = found.rows.slice(0, page.limit).map(consentOf);
  // A count gives one row.
  const total = Number((counted.rows as [{ readonly total: string }])[0].total);
  const last = found.rows.length > page.limit ? found.rows[page.limit - 1] : undefined;
  return ok(last === undefined ? { items, total } : { items, total, next: [last.approved_at.toISOString(), last.id] });
});

export const revokeConsentHandler = handleData(revokeConsent, async ({ context, tx, now }, { params }) => {
  const revoked = await tx.query(
    "UPDATE access.consents SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL AND ($3::uuid IS NULL OR identity_id = $3) RETURNING id",
    [params.consentId, now(), ownerOf(context)],
  );
  if (revoked.rows.length === 0) {
    return refused({
      code: "consent-not-found",
      detail: "The company has no live consent with the id that consentId names that the actor may revoke.",
      pointer: "/consentId",
    });
  }
  return ok({});
});
