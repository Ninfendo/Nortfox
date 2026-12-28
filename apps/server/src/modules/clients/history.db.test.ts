// SPDX-License-Identifier: AGPL-3.0-only

// The entries of the compatible API's clients and consents in the
// behandlingshistorik (issue 14, the law's table; plan D45; L16's half).
// Which programs may reach the books, approved by whom and when, is part of
// the instruktioner om behörighet. So each registration, change, new secret
// and deletion of a client, and each consent given and revoked, is a row of
// access.events in its company, written by the database, whose history row
// names who and when; and no role changes or deletes it. A client's
// deletion writes its row in the registering company alone: a company that
// activated the client gets none (the owner's choice A of 2026-12-01, open
// point 12). A person's own consent, given, revoked and replaced, is in the
// person's Kontoaktivitet too, as an MCP client's is, with the application
// compatible-client (D46); a service account's is the company's alone. The
// companies, the people and the programs are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addCompatibleClient, addCompatibleConsent, addServiceAccount, secretHash, someCompatibleSecret } from "../../../test/clients.ts";
import { INSUFFICIENT_PRIVILEGE, expectError, expectRefusal, freshDatabase, inTransaction, type TestDatabase } from "../../../test/database.ts";
import { addIdentity } from "../../../test/identities.ts";
import type { Actor } from "../../../test/ledger.ts";
import { aCompany, addMembership, asMember, type Company } from "../../../test/memberships.ts";
import { ENTRY_WORDS } from "../audit/entries.ts";

/** The server's clock of the acts. */
const T0 = new Date("2090-03-15T10:00:00.000Z");
const T1 = new Date("2090-03-15T11:00:00.000Z");

/** An entry of access.events with its history row's actor, kind and channel. */
interface Entry {
  readonly company_id: string;
  readonly program: string;
  readonly heading: string;
  readonly subject_id: string | null;
  readonly details: Record<string, unknown>;
  readonly at: Date;
  readonly actor_id: string;
  readonly actor_kind: string;
  readonly channel: string;
}

describe("the entries of the compatible API's clients and consents", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let alfa: Company;
  let beta: Company;
  /** Gunnar: a system administrator of Alfa beside its owner. */
  let gunnar: Actor;
  /** Hedda: an active member of Beta. */
  let hedda: Actor;
  let heddaInBeta: string;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    alfa = await aCompany(app, "Testbolaget Alfa AB");
    beta = await aCompany(app, "Testbolaget Beta AB");
    gunnar = { actor: await addIdentity(owner, { name: "Gunnar Holm" }), kind: "user" };
    await addMembership(app, owner, alfa, { user: gunnar.actor, adminLevel: "admin" });
    hedda = { actor: await addIdentity(owner, { name: "Hedda Sjö" }), kind: "user" };
    heddaInBeta = await addMembership(app, owner, beta, { user: hedda.actor });
  });

  afterAll(async () => {
    await db.close();
  });

  /** The entries whose details name `clientId`, in order, each with its history row. */
  async function entriesOf(clientId: string): Promise<Entry[]> {
    const found = await superuser.query<Entry>(
      `SELECT e.company_id, e.program, e.heading, e.subject_id, e.details, e.at, h.actor_id, h.actor_kind, h.channel
       FROM access.events AS e
       JOIN audit.history AS h ON h.table_name = 'access.events' AND h.row_id = e.id AND h.operation = 'INSERT'
       WHERE e.details ->> 'clientId' = $1
       ORDER BY h.id`,
      [clientId],
    );
    return found.rows;
  }

  /** The time by the database's own clock, which stamps a change of a client. */
  async function databaseNow(): Promise<Date> {
    const found = await superuser.query<{ now: Date }>("SELECT pg_catalog.clock_timestamp() AS now");
    // A SELECT without a FROM gives one row.
    return (found.rows as [{ readonly now: Date }])[0].now;
  }

  it("writes a registration, each change, a new secret and a deletion in the registering company, with who and when", async () => {
    const made = await addCompatibleClient(app, alfa.id, alfa.asOwner, { name: "Lönesystemet", scopes: ["salary"], pkceRequired: false, serviceAccountsAllowed: true }, T0);
    const { client_id: clientId, id } = made.row;
    const asOwner = { company_id: alfa.id, program: "users", subject_id: null, actor_id: alfa.asOwner.actor, actor_kind: "user", channel: "rest" };
    const registered = {
      ...asOwner,
      heading: "client-registered",
      details: { clientId, name: "Lönesystemet", redirectUri: "https://program.example.com/callback", scopes: ["salary"], pkceRequired: false, serviceAccountsAllowed: true },
    };
    expect(await entriesOf(clientId)).toEqual([{ ...registered, at: new Date(made.row.created_at) }]);
    // Gunnar changes its name and scopes and turns PKCE on; a change that changes nothing writes no entry.
    const before = await databaseNow();
    await asMember(app, alfa.id, gunnar, "UPDATE access.compatible_clients SET name = 'Lön och personal', scopes = '{salary,bookkeeping}', pkce_required = true WHERE id = $1", [id]);
    const after = await databaseNow();
    await asMember(app, alfa.id, gunnar, "UPDATE access.compatible_clients SET name = name WHERE id = $1", [id]);
    await asMember(app, alfa.id, gunnar, "SELECT access.renew_compatible_client_secret($1, $2, $3)", [clientId, secretHash(someCompatibleSecret()), T1]);
    await asMember(app, alfa.id, alfa.asOwner, "UPDATE access.compatible_clients SET deleted_at = $2 WHERE id = $1", [id, T1]);
    const entries = await entriesOf(clientId);
    expect(entries.map((entry) => ({ ...entry, at: undefined }))).toEqual([
      { ...registered, at: undefined },
      {
        ...asOwner,
        actor_id: gunnar.actor,
        heading: "client-changed",
        details: { clientId, name: "Lön och personal", from: { name: "Lönesystemet", scopes: ["salary"], pkceRequired: false }, to: { name: "Lön och personal", scopes: ["salary", "bookkeeping"], pkceRequired: true } },
        at: undefined,
      },
      { ...asOwner, actor_id: gunnar.actor, heading: "client-secret-renewed", details: { clientId, name: "Lön och personal" }, at: undefined },
      { ...asOwner, heading: "client-deleted", details: { clientId, name: "Lön och personal" }, at: undefined },
    ]);
    // The change has the time when it was made: no statement gives it one, as a new secret and a deletion do.
    const changedAt = entries[1]?.at.getTime();
    expect(changedAt).toBeGreaterThanOrEqual(before.getTime());
    expect(changedAt).toBeLessThanOrEqual(after.getTime());
    expect(entries[2]?.at).toEqual(T1);
    expect(entries[3]?.at).toEqual(T1);
    // A new client's first secret has no entry of its own: its registration has one.
    expect(entries.filter((entry) => entry.heading === "client-secret-renewed")).toHaveLength(1);
  });

  it("refuses a statement that deletes a client and changes another field of it, for every role, so no change goes unwritten", async () => {
    const made = await addCompatibleClient(app, alfa.id, alfa.asOwner, { name: "Lagerprogrammet", scopes: ["warehouse"], pkceRequired: false, serviceAccountsAllowed: true }, T0);
    const { client_id: clientId, id } = made.row;
    for (const [column, value] of [
      ["name", "Annat"],
      ["redirect_uri", "https://annat.example.org/callback"],
      ["scopes", ["warehouse", "bookkeeping", "invoice"]],
      ["pkce_required", true],
      ["service_accounts_allowed", false],
    ] as const) {
      const sql = `UPDATE access.compatible_clients SET ${column} = $2, deleted_at = $3 WHERE id = $1`;
      await expectRefusal(asMember(app, alfa.id, alfa.asOwner, sql, [id, value, T1]), "immutable_field", { field: column, operation: "update" });
      await expectRefusal(inTransaction(owner, { company: alfa.id, ...alfa.asOwner }, () => owner.query(sql, [id, value, T1])), "immutable_field", { field: column, operation: "update" });
    }
    // The client is live and as it was, and its one entry is its registration.
    const kept = await superuser.query("SELECT name, redirect_uri, scopes, pkce_required, service_accounts_allowed, deleted_at FROM access.compatible_clients WHERE id = $1", [id]);
    expect(kept.rows).toEqual([
      { name: "Lagerprogrammet", redirect_uri: "https://program.example.com/callback", scopes: ["warehouse"], pkce_required: false, service_accounts_allowed: true, deleted_at: null },
    ]);
    expect((await entriesOf(clientId)).map((entry) => entry.heading)).toEqual(["client-registered"]);
    // A change and then a deletion, each in its own statement, write both entries.
    await asMember(app, alfa.id, alfa.asOwner, "UPDATE access.compatible_clients SET name = 'Annat' WHERE id = $1", [id]);
    await asMember(app, alfa.id, alfa.asOwner, "UPDATE access.compatible_clients SET deleted_at = $2 WHERE id = $1", [id, T1]);
    expect((await entriesOf(clientId)).map((entry) => [entry.heading, entry.details["name"]])).toEqual([
      ["client-registered", "Lagerprogrammet"],
      ["client-changed", "Annat"],
      ["client-deleted", "Annat"],
    ]);
  });

  it("writes a client's deletion in the registering company alone: a company that activated it gets no row (Q6's A)", async () => {
    const made = await addCompatibleClient(app, alfa.id, alfa.asOwner, { name: "Kassasystemet" }, T0);
    const account = await addServiceAccount(owner, beta.id, made.row.id);
    await addCompatibleConsent(app, beta.id, heddaInBeta, hedda, { clientRowId: made.row.id });
    await addCompatibleConsent(app, beta.id, beta.membership, beta.asOwner, { clientRowId: made.row.id, kind: "serviceAccount", serviceAccountId: account.id });
    const betaBefore = await superuser.query("SELECT id FROM access.events WHERE company_id = $1 ORDER BY id", [beta.id]);
    await asMember(app, alfa.id, alfa.asOwner, "UPDATE access.compatible_clients SET deleted_at = $2 WHERE id = $1", [made.row.id, T1]);
    const betaAfter = await superuser.query("SELECT id FROM access.events WHERE company_id = $1 ORDER BY id", [beta.id]);
    expect(betaAfter.rows).toEqual(betaBefore.rows);
    const deleted = (await entriesOf(made.row.client_id)).filter((entry) => entry.heading === "client-deleted");
    expect(deleted.map((entry) => [entry.company_id, entry.actor_id])).toEqual([[alfa.id, alfa.asOwner.actor]]);
    // The consents stay as they were: not revoked, so no row of Beta's says they were.
    const consents = await superuser.query("SELECT revoked_at FROM access.compatible_consents WHERE compatible_client_id = $1", [made.row.id]);
    expect(consents.rows).toEqual([{ revoked_at: null }, { revoked_at: null }]);
  });

  it("writes each consent given and revoked in the consent's company, about the person who gave it, with who and when", async () => {
    const made = await addCompatibleClient(app, alfa.id, alfa.asOwner, { name: "Fakturaprogrammet" }, T0);
    const first = await addCompatibleConsent(app, beta.id, heddaInBeta, hedda, { clientRowId: made.row.id, scopes: ["invoice", "bookkeeping"] });
    // A second activation replaces the first: its revoke comes before the new consent's entry.
    const second = await addCompatibleConsent(app, beta.id, heddaInBeta, hedda, { clientRowId: made.row.id, scopes: ["bookkeeping"] });
    await asMember(app, beta.id, beta.asOwner, "UPDATE access.compatible_consents SET revoked_at = $2 WHERE id = $1", [second.id, T1]);
    const entries = await entriesOf(made.row.client_id);
    const base = { company_id: beta.id, program: "users", subject_id: hedda.actor, channel: "rest", actor_kind: "user" };
    const details = (consentId: string, scopes: string[]) => ({ consentId, kind: "user", clientId: made.row.client_id, clientName: "Fakturaprogrammet", scopes });
    expect(entries.filter((entry) => entry.company_id === beta.id).map((entry) => ({ ...entry, at: undefined }))).toEqual([
      { ...base, heading: "client-consent-given", actor_id: hedda.actor, details: details(first.id, ["invoice", "bookkeeping"]), at: undefined },
      { ...base, heading: "client-consent-revoked", actor_id: hedda.actor, details: details(first.id, ["invoice", "bookkeeping"]), at: undefined },
      { ...base, heading: "client-consent-given", actor_id: hedda.actor, details: details(second.id, ["bookkeeping"]), at: undefined },
      { ...base, heading: "client-consent-revoked", actor_id: beta.asOwner.actor, details: details(second.id, ["bookkeeping"]), at: undefined },
    ]);
    const atOf = (heading: string, consentId: string) => entries.find((entry) => entry.heading === heading && entry.details["consentId"] === consentId)?.at;
    expect(atOf("client-consent-given", first.id)).toEqual(new Date(first.approved_at));
    expect(atOf("client-consent-revoked", first.id)).toEqual(new Date(second.approved_at));
    expect(atOf("client-consent-revoked", second.id)).toEqual(T1);
  });

  it("writes a person's consent given and revoked in the person's Kontoaktivitet too, both of them for a replacement, and a service account's in none", async () => {
    const made = await addCompatibleClient(app, alfa.id, alfa.asOwner, { name: "Tidprogrammet" }, T0);
    const account = await addServiceAccount(owner, beta.id, made.row.id);
    /** What the consents of the client wrote in a Kontoaktivitet, in order: whose, the kind and the details. */
    const events = async (): Promise<unknown[]> => {
      const found = await superuser.query<{ identity_id: string; kind: string; details: unknown }>(
        "SELECT identity_id, kind, details FROM access.account_events WHERE details ->> 'clientId' = $1 ORDER BY at, id",
        [made.row.client_id],
      );
      return found.rows.map((row) => [row.identity_id, row.kind, row.details]);
    };
    const detailsOf = (consentId: string, scopes: readonly string[]) => ({
      companyId: beta.id,
      consentId,
      scopes,
      application: "compatible-client",
      clientId: made.row.client_id,
      clientName: "Tidprogrammet",
    });
    const service = await addCompatibleConsent(app, beta.id, heddaInBeta, hedda, { clientRowId: made.row.id, kind: "serviceAccount", serviceAccountId: account.id });
    await asMember(app, beta.id, hedda, "UPDATE access.compatible_consents SET revoked_at = $2 WHERE id = $1", [service.id, T1]);
    expect(await events()).toEqual([]);

    const first = await addCompatibleConsent(app, beta.id, heddaInBeta, hedda, { clientRowId: made.row.id, scopes: ["bookkeeping", "archive"] });
    const second = await addCompatibleConsent(app, beta.id, heddaInBeta, hedda, { clientRowId: made.row.id, scopes: ["archive"] });
    // Beta's owner revokes it. The event is still the person's.
    await asMember(app, beta.id, beta.asOwner, "UPDATE access.compatible_consents SET revoked_at = $2 WHERE id = $1", [second.id, T1]);
    expect(await events()).toEqual([
      [hedda.actor, "consent-given", detailsOf(first.id, ["bookkeeping", "archive"])],
      [hedda.actor, "consent-revoked", detailsOf(first.id, ["bookkeeping", "archive"])],
      [hedda.actor, "consent-given", detailsOf(second.id, ["archive"])],
      [hedda.actor, "consent-revoked", detailsOf(second.id, ["archive"])],
    ]);
  });

  it("lets no role but the database change or delete those rows, and the app write none in another company", async () => {
    const made = await addCompatibleClient(app, alfa.id, alfa.asOwner, { name: "Bokslutsprogrammet" }, T0);
    const [entry] = await superuser.query<{ id: string }>("SELECT id FROM access.events WHERE details ->> 'clientId' = $1", [made.row.client_id]).then((found) => found.rows);
    await expectError(inTransaction(app, { company: alfa.id, ...alfa.asOwner }, () => app.query("UPDATE access.events SET heading = 'sign-in' WHERE id = $1", [entry?.id])), INSUFFICIENT_PRIVILEGE);
    await expectError(inTransaction(app, { company: alfa.id, ...alfa.asOwner }, () => app.query("DELETE FROM access.events WHERE id = $1", [entry?.id])), INSUFFICIENT_PRIVILEGE);
    await expectRefusal(
      inTransaction(owner, { company: alfa.id, ...alfa.asOwner }, () => owner.query("UPDATE access.events SET heading = 'sign-in' WHERE id = $1", [entry?.id])),
      "append_only",
      { table: "access.events", operation: "UPDATE" },
    );
    await expectRefusal(inTransaction(owner, { company: alfa.id, ...alfa.asOwner }, () => owner.query("DELETE FROM access.events WHERE id = $1", [entry?.id])), "append_only", {
      table: "access.events",
      operation: "DELETE",
    });
    // A history row of an entry is the behandlingshistorik itself, which no role changes either.
    await expectError(app.query("DELETE FROM audit.history"), INSUFFICIENT_PRIVILEGE);
    // The owner's change of a client of another company than the transaction's writes no entry there: the entry's policy refuses it.
    await expectError(
      inTransaction(owner, { company: beta.id, ...beta.asOwner }, () => owner.query("UPDATE access.compatible_clients SET name = 'Annat namn' WHERE id = $1", [made.row.id])),
      INSUFFICIENT_PRIVILEGE,
    );
  });

  it("has a screen word for each heading that the database writes", () => {
    expect(ENTRY_WORDS.headings).toMatchObject({
      "client-registered": "Integration registrerad",
      "client-changed": "Integration ändrad",
      "client-secret-renewed": "Ny hemlighet för integration",
      "client-deleted": "Integration borttagen",
      "client-consent-given": "Integration aktiverad",
      "client-consent-revoked": "Integration inaktiverad",
    });
  });
});
