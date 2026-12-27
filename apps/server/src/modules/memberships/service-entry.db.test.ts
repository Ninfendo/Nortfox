// SPDX-License-Identifier: AGPL-3.0-only

// How a service account of a compatible client comes into its company
// (issue #14, A request through the compatible API; plan 2.17, D26). It is
// nobody's person and has no membership, so the one membership function gives
// it nothing. Its live access token is its way in: the lookup that found the
// token enters the one company of its consent, as the account, through its
// client, and only that lookup may. It reads that company's rows and no
// other's, and no row that belongs to a person, also not one of the person
// who approved it. These run on PostgreSQL as nortfox_app, through the
// server's own database layer. The companies, the people and the program are
// made up.

import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool } from "../../../test/api.ts";
import { addCompatibleClient } from "../../../test/clients.ts";
import { activateServiceAccount, logInCompatible } from "../../../test/compatible-login.ts";
import { failureOf, freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { aCompany, addMembership, asMember, type Company } from "../../../test/memberships.ts";
import { commit, type CompanySettings, type Queryable } from "../../db/database.ts";
import { INSTALL_TABLES } from "../../db/table-guard.ts";
import { activeMemberships, liveForDeletion, resolveActive, serviceAccountEntry, type ServiceAccess, type ServiceAccountEntry, type ServiceAccountRow } from "./resolve.ts";

/** The server's clock when the login is made, and one second into it. */
const T0 = new Date("2090-03-15T10:00:00.000Z");
const NOW = new Date(T0.getTime() + 1000);

/** The tables whose rows belong to a person, as the table guard lists them. */
const PERSON_TABLES = [...INSTALL_TABLES].filter(([, table]) => table.class === "person").map(([name]) => name);

/** What the transaction sets, "" when unset. */
async function settingsOf(tx: Queryable): Promise<Record<string, unknown>> {
  const found = await tx.query(
    `SELECT COALESCE(pg_catalog.current_setting('nortfox.company_id', true), '') AS company, COALESCE(pg_catalog.current_setting('nortfox.actor_id', true), '') AS actor,
       COALESCE(pg_catalog.current_setting('nortfox.actor_kind', true), '') AS kind, COALESCE(pg_catalog.current_setting('nortfox.via_kind', true), '') AS via_kind,
       COALESCE(pg_catalog.current_setting('nortfox.via_id', true), '') AS via_id`,
  );
  return found.rows[0] ?? {};
}

/** The companies whose rows the transaction reads, from the companies and from the memberships. */
async function companiesSeen(tx: Queryable): Promise<unknown> {
  const found = await tx.query(
    `SELECT (SELECT pg_catalog.array_agg(company_id) FROM ledger.companies) AS companies,
       (SELECT pg_catalog.array_agg(DISTINCT company_id) FROM access.memberships) AS memberships`,
  );
  return found.rows[0];
}

/** How many rows of each table about persons the transaction reads. */
async function personRowsSeen(tx: Queryable): Promise<Record<string, number>> {
  const seen: Record<string, number> = {};
  for (const table of PERSON_TABLES) {
    const found = await tx.query<{ rows: number }>(`SELECT count(*)::integer AS rows FROM ${table}`);
    seen[table] = found.rows[0]?.rows ?? -1;
  }
  return seen;
}

describe("a service account's way into its company", () => {
  let db: TestDatabase;
  let app: Client;
  let pool: AppPool;
  let alfa: Company;
  let beta: Company;
  let client: string;
  let account: string;
  let access: Buffer;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    const owner = await db.connect("owner");
    pool = appPool(db, 2);
    alfa = await aCompany(app);
    beta = await aCompany(app, "Testbolaget Beta AB");
    // The one who approves for Alfa works in Beta too.
    await addMembership(app, owner, beta, { user: alfa.owner });
    client = (await addCompatibleClient(app, beta.id, beta.asOwner, {}, T0)).row.id;
    const [membership] = await asMember<{ id: string }>(app, alfa.id, alfa.asOwner, "SELECT id FROM access.memberships WHERE user_id = $1", [alfa.owner]);
    const approver = { company: alfa.id, membership: membership?.id ?? "", who: alfa.asOwner };
    account = (await activateServiceAccount(app, client, approver)) ?? "";
    access = (await logInCompatible(app, client, { ...approver, serviceAccount: account }, { at: T0 })).pair.access;
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** The entry of the account's live access token, looked up in `tx`. */
  async function entryIn(tx: Queryable): Promise<ServiceAccountEntry> {
    const found = await tx.query<ServiceAccountRow>("SELECT * FROM access.compatible_access_token_by_token($1, $2)", [access, NOW]);
    const [row] = found.rows;
    if (row === undefined) {
      throw new Error("The access token lives.");
    }
    return serviceAccountEntry(tx, row);
  }

  /** The settings of a request's own transaction, with the access that a lookup made. */
  async function ownSettings(): Promise<CompanySettings> {
    const company: ServiceAccess = await pool.database.lookup("compatible", async (tx) => commit((await entryIn(tx)).access([])));
    return { company, actorId: account, actorKind: "integration", via: { kind: "service-account", id: client }, channel: "compatible" };
  }

  const its = (): Record<string, unknown> => ({ company: alfa.id, actor: account, kind: "integration", via_kind: "service-account", via_id: client });
  const nothing = { company: "", actor: "", kind: "", via_kind: "", via_id: "" };

  it("is its token's lookup, which enters as the account, through its client, and reads that company's rows alone", async () => {
    const seen = await pool.database.lookup("compatible", async (tx) => {
      const before = [await settingsOf(tx), await companiesSeen(tx)];
      await tx.enter(await entryIn(tx));
      return commit({ before, after: [await settingsOf(tx), await companiesSeen(tx)] });
    });
    const alone = { companies: [alfa.id], memberships: [alfa.id] };
    expect(seen).toEqual({ before: [nothing, { companies: null, memberships: null }], after: [its(), alone] });
    // The request's own transaction works there with the access that the entry gave, in a read and in a write.
    const settings = await ownSettings();
    const own = async (tx: Queryable): Promise<unknown> => [await settingsOf(tx), await companiesSeen(tx)];
    expect(await pool.database.read(settings, async (tx) => commit(await own(tx)))).toEqual([its(), alone]);
    expect(await pool.database.write(settings, async (tx) => commit(await own(tx)))).toEqual([its(), alone]);
  });

  it("is that lookup alone: an entry of another transaction enters nothing", async () => {
    const earlier = await pool.database.lookup("compatible", async (tx) => commit(await entryIn(tx)));
    const refused = await pool.database.lookup("compatible", async (tx) => {
      await entryIn(tx);
      return commit([await failureOf(tx.enter(earlier)), await settingsOf(tx)]);
    });
    expect(refused).toEqual([
      new Error("tx.enter takes only a membership that the one membership function gave in this transaction (modules/memberships/resolve.ts)."),
      nothing,
    ]);
  });

  it("makes it nobody's person: the one membership function gives it nothing, in its own company, in another or in every one", async () => {
    const asked = async (tx: Queryable): Promise<unknown> => ({
      person: (await tx.query<{ person: string | null }>("SELECT access.current_person_id() AS person")).rows[0]?.person,
      own: await resolveActive(tx, alfa.id),
      another: await resolveActive(tx, beta.id),
      none: await resolveActive(tx, randomUUID()),
      every: await activeMemberships(tx),
      live: await liveForDeletion(tx),
    });
    const nobody = { person: null, own: undefined, another: undefined, none: undefined, every: [], live: [] };
    const entered = await pool.database.lookup("compatible", async (tx) => {
      await tx.enter(await entryIn(tx));
      return commit(await asked(tx));
    });
    expect(entered).toEqual(nobody);
    expect(await pool.database.read(await ownSettings(), async (tx) => commit(await asked(tx)))).toEqual(nobody);
  });

  it("shows it no row that belongs to a person, also not of the one who approved it", async () => {
    expect(PERSON_TABLES).toContain("access.identities");
    const none = Object.fromEntries(PERSON_TABLES.map((table) => [table, 0]));
    const entered = await pool.database.lookup("compatible", async (tx) => {
      await tx.enter(await entryIn(tx));
      return commit(await personRowsSeen(tx));
    });
    expect(entered).toEqual(none);
    expect(await pool.database.read(await ownSettings(), async (tx) => commit(await personRowsSeen(tx)))).toEqual(none);
    // The approver has rows there, which they read as themselves.
    const theirs = await pool.database.read({ actorId: alfa.owner, actorKind: "user", channel: "rest" }, async (tx) => commit(await personRowsSeen(tx)));
    expect(theirs["access.identities"]).toBe(1);
  });
});
