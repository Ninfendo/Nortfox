// SPDX-License-Identifier: AGPL-3.0-only

// The migration of the compatible requests on an install that is already in
// use (slice 2e, plan 2.21). Sign-ins may wait on it when it is upgraded: a
// login challenge, a BankID order and an OIDC request, each serving an MCP
// client's request, a verification order and a link request. Each keeps
// what it held and still gives its request; none serves a compatible one.
// The behandlingshistorik is not touched. The people are made up.

import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { emptyDatabase, type TestDatabase } from "../../../../test/database.ts";
import { addIdentity, anonymously, later, tokenHash } from "../../../../test/identities.ts";
import { aCompany } from "../../../../test/memberships.ts";
import { openRequest, registerClient } from "../../../../test/oauth.ts";
import { migrate, readMigrations } from "../../../db/migrate.ts";
import { tableGuardProblems } from "../../../db/table-guard.ts";

/** The server's clock when the rows are made. */
const T0 = new Date("2090-03-15T10:00:00.000Z");

/** A made-up sealed value of `length` bytes in the sealed form: version 1, key id 1, then the rest. */
const sealedOf = (length: number): Buffer => Buffer.concat([Buffer.from([1, 1]), randomBytes(length - 2)]);

/** The three tables of the sign-ins that may serve a request. */
const SIGN_IN_TABLES = ["access.login_challenges", "access.bankid_orders", "access.oidc_requests"] as const;

describe("the migration of the compatible requests on an install in use", () => {
  const databases: TestDatabase[] = [];

  afterEach(async () => {
    await Promise.all(databases.splice(0).map((db) => db.close()));
  });

  it("keeps every sign-in that waits, with the MCP client's request it serves, and touches no history", async () => {
    const db = await emptyDatabase();
    databases.push(db);
    const owner = await db.connect("owner");
    const all = readMigrations();
    const place = all.findIndex((migration) => migration.name.endsWith("_compatible_requests.sql"));
    expect(place).toBeGreaterThan(0);
    await migrate(owner, all.slice(0, place));

    const app = await db.connect("app");
    await aCompany(app, "Testbolaget Alfa AB");
    const person = await addIdentity(owner, { name: "Alva Berg", personalIdentityNumber: "19900101-2385" });
    const request = await openRequest(app, (await registerClient(app, { at: T0 })).id, { at: T0 });
    const [challenge, order, state] = [tokenHash(), tokenHash(), tokenHash()];
    const nonce = (): string => randomBytes(32).toString("base64url");
    const sealed = sealedOf(77);
    await anonymously(app, "SELECT access.open_challenge($1, $2, 'password-email', NULL, $3, $4, $5)", [challenge, person, T0, later(T0, 20), request.id]);
    await anonymously(app, "SELECT access.open_bankid_login($1, $2, $3, 'other-device', NULL, NULL, $4, $5, $6, $7, $8)", [
      order,
      request.binding,
      request.id,
      randomUUID(),
      randomUUID(),
      sealedOf(66),
      T0,
      later(T0, 10),
    ]);
    await anonymously(app, "SELECT access.open_oidc_login($1, $2, $3, 'test-idp', $4, $5, $6, $7, $8)", [state, nonce(), sealedOf(73), request.binding, request.id, sealed, T0, later(T0, 10)]);
    await owner.query(
      `INSERT INTO access.bankid_orders (token_hash, purpose, identity_id, operation, change_hash, binding_hash, kind, order_ref, qr_start_token, qr_start_secret, started_at, collected_at, expires_at)
       VALUES ($1, 'verification', $2, 'deleteMe', $3, $3, 'other-device', $4, $5, $6, $7, $7, $8)`,
      [tokenHash(), person, randomBytes(32), randomUUID(), randomUUID(), sealedOf(66), T0, later(T0, 10)],
    );
    await owner.query(
      `INSERT INTO access.oidc_requests (state_hash, nonce, code_verifier, provider, purpose, identity_id, session_id, created_at, expires_at)
       VALUES ($1, $2, $3, 'test-idp', 'link', $4, $5, $6, $7)`,
      [tokenHash(), nonce(), sealedOf(73), person, randomUUID(), T0, later(T0, 10)],
    );
    const superuser = await db.admin();
    const rowsOf = async (table: string): Promise<Record<string, unknown>[]> =>
      (await superuser.query<{ row: Record<string, unknown> }>(`SELECT pg_catalog.to_jsonb(t) AS row FROM ${table} AS t ORDER BY t.id`)).rows.map((found) => found.row);
    const before = await Promise.all(SIGN_IN_TABLES.map(rowsOf));
    expect(before.map((rows) => rows.length)).toEqual([1, 2, 2]);
    const history = await rowsOf("audit.history");
    expect(history.length).toBeGreaterThan(0);

    expect(await migrate(owner, all)).toEqual(all.slice(place).map((migration) => migration.name));
    expect(await tableGuardProblems(owner)).toEqual([]);
    expect(await Promise.all(SIGN_IN_TABLES.map(rowsOf))).toEqual(before.map((rows) => rows.map((row) => ({ ...row, compatible_request_id: null }))));
    expect(await rowsOf("audit.history")).toEqual(history);

    // Each sign-in goes on and names the MCP client's request it serves.
    const at = later(T0, 1);
    const serves = { oauth_request_id: request.id, compatible_request_id: null };
    expect(await anonymously(app, "SELECT oauth_request_id, compatible_request_id FROM access.challenge_by_token($1, $2)", [challenge, at])).toEqual([serves]);
    expect(await anonymously(app, "SELECT oauth_request_id, compatible_request_id FROM access.bankid_login_order($1, $2, $3)", [order, request.binding, at])).toEqual([serves]);
    expect(
      await anonymously(app, "SELECT oauth_request_id, compatible_request_id, oauth_request_token FROM access.use_oidc_login($1, $2, 'test-idp', $3)", [state, request.binding, at]),
    ).toEqual([{ ...serves, oauth_request_token: sealed }]);
  });
});
