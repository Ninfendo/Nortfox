// SPDX-License-Identifier: AGPL-3.0-only

// The tables of the compatible API's clients (slice 2e, Clients and Tokens 6;
// plan 2.11, D16, D55; L15's half). A client is registered in one company,
// and any company may activate it, so a consent in company B may name a
// client of company A. As the app, no query lists another company's
// clients, service accounts or consents. The secrets are secret: the app
// reaches them only through the functions, and the lookup by a client id
// and a secret gives one row, or the same nothing for an unknown id, a
// wrong secret and a deleted client, in one statement. Company B learns of
// company A's client only its id, its name and whether it is deleted, and
// only for a client its own consents name (D55). The database stamps the
// times, keeps a client's id, company and registration, freezes a deleted
// client, and keeps one live consent per person, client and company, and one
// live service account's consent per client and company. A consent that
// another replaced names it, and only the replacement sets that (D24). The
// companies, the people and the programs are made up.

import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  COMPATIBLE_CLIENT_COLUMNS,
  COMPATIBLE_CONSENT_COLUMNS,
  INSERT_COMPATIBLE_CLIENT,
  INSERT_COMPATIBLE_CONSENT,
  addCompatibleClient,
  addCompatibleConsent,
  addServiceAccount,
  secretHash,
  someCompatibleClientId,
  someCompatibleSecret,
  type CompatibleClientRow,
  type CompatibleConsentRow,
  type MadeCompatibleClient,
} from "../../../test/clients.ts";
import { CHECK_VIOLATION, INSUFFICIENT_PRIVILEGE, UNIQUE_VIOLATION, expectError, expectRefusal, freshDatabase, inTransaction, type TestDatabase } from "../../../test/database.ts";
import { addIdentity } from "../../../test/identities.ts";
import type { Actor } from "../../../test/ledger.ts";
import { aCompany, addMembership, asMember, type Company } from "../../../test/memberships.ts";

/** PostgreSQL's SQLSTATE for a foreign key that refused a row. */
const FOREIGN_KEY_VIOLATION = "23503";

/** The server's clock when the secrets are made. */
const T0 = new Date("2090-03-15T10:00:00.000Z");

/** A row of access.compatible_client_by_secret. */
interface ClientBySecret {
  readonly id: string;
  readonly client_id: string;
  readonly name: string;
  readonly redirect_uri: string;
  readonly scopes: string[];
  readonly pkce_required: boolean;
  readonly service_accounts_allowed: boolean;
}

describe("the tables of the compatible API's clients", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let alfa: Company;
  let beta: Company;
  /** Gunnar: an active member of Beta, who activates Alfa's client there. */
  let gunnar: Actor;
  let gunnarInBeta: string;
  /** Alfa's two clients, and Beta's own. */
  let alfaClient: MadeCompatibleClient;
  let alfaOther: MadeCompatibleClient;
  let betaClient: MadeCompatibleClient;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    alfa = await aCompany(app, "Testbolaget Alfa AB");
    beta = await aCompany(app, "Testbolaget Beta AB");
    const gunnarId = await addIdentity(owner, { name: "Gunnar Holm" });
    gunnar = { actor: gunnarId, kind: "user" };
    gunnarInBeta = await addMembership(app, owner, beta, { user: gunnarId });
    alfaClient = await addCompatibleClient(app, alfa.id, alfa.asOwner, { name: "Lönesystemet", scopes: ["salary", "bookkeeping"] }, T0);
    alfaOther = await addCompatibleClient(app, alfa.id, alfa.asOwner, { name: "Kassasystemet", redirectUri: "http://127.0.0.1:53682/callback" }, T0);
    betaClient = await addCompatibleClient(app, beta.id, beta.asOwner, { name: "Fakturaprogrammet" }, T0);
  });

  afterAll(async () => {
    await db.close();
  });

  /** The client ids that the app sees in `company`, as `who`, in the order of their code points, as JavaScript's sort gives them. */
  async function clientsSeen(company: string, who: Actor): Promise<string[]> {
    const rows = await asMember<{ client_id: string }>(app, company, who, `SELECT client_id FROM access.compatible_clients ORDER BY client_id COLLATE "C"`);
    return rows.map((row) => row.client_id);
  }

  /** A client by its id and secret, as the token step will ask it, with no company. */
  async function bySecret(clientId: string, secret: string): Promise<ClientBySecret[]> {
    return inTransaction(app, {}, async () => (await app.query<ClientBySecret>("SELECT * FROM access.compatible_client_by_secret($1, $2)", [clientId, secretHash(secret)])).rows);
  }

  /** The consent that took the place of `consent`, or null. */
  async function replacedBy(consent: string): Promise<string | null | undefined> {
    return (await owner.query<{ replaced_by: string | null }>("SELECT replaced_by FROM access.compatible_consents WHERE id = $1", [consent])).rows[0]?.replaced_by;
  }

  describe("the clients", () => {
    it("stamps when a client was registered, and refuses a time or a deletion that is given", async () => {
      expect(alfaClient.row).toMatchObject({ client_company_id: alfa.id, name: "Lönesystemet", scopes: ["salary", "bookkeeping"], deleted_at: null });
      expect(alfaClient.row.created_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,3})?\+00$/);
      for (const [column, value] of [
        ["created_at", "2090-03-15T10:00:00.000Z"],
        ["deleted_at", "2090-03-15T10:00:00.000Z"],
      ] as const) {
        await expectRefusal(
          asMember(
            app,
            alfa.id,
            alfa.asOwner,
            `INSERT INTO access.compatible_clients (client_id, client_company_id, name, redirect_uri, scopes, pkce_required, service_accounts_allowed, ${column}) VALUES ($1, $2, 'Testprogrammet', 'https://program.example.com/callback', '{bookkeeping}', false, false, $3)`,
            [someCompatibleClientId(), alfa.id, value],
          ),
          "immutable_field",
          { field: column, operation: "create" },
        );
      }
    });

    it("takes a client id of nfg_ and 8 letters and digits alone, once in the install", async () => {
      for (const clientId of ["nfg_Ab3dE5g_", "nfg_Ab3dE5g", "nfg_Ab3dE5gH1", "nfk_Ab3dE5gH", "Ab3dE5gH1234"]) {
        await expectError(
          asMember(app, alfa.id, alfa.asOwner, INSERT_COMPATIBLE_CLIENT, [clientId, alfa.id, "Testprogrammet", "https://program.example.com/", ["bookkeeping"], false, false]),
          CHECK_VIOLATION,
        );
      }
      // A client id that another company holds is taken too.
      await expectError(
        asMember(app, alfa.id, alfa.asOwner, INSERT_COMPATIBLE_CLIENT, [betaClient.row.client_id, alfa.id, "Testprogrammet", "https://program.example.com/", ["bookkeeping"], false, false]),
        UNIQUE_VIOLATION,
      );
    });

    it("takes a redirect URI that is https, or http to a loopback host, with no fragment, and scopes as words of small letters", async () => {
      for (const [uri, scopes] of [
        ["http://program.example.com/callback", ["bookkeeping"]],
        ["https://program.example.com/callback#part", ["bookkeeping"]],
        ["https://program.example.com/", ["Bookkeeping"]],
        ["https://program.example.com/", []],
      ] as const) {
        await expectError(
          asMember(app, alfa.id, alfa.asOwner, INSERT_COMPATIBLE_CLIENT, [someCompatibleClientId(), alfa.id, "Testprogrammet", uri, scopes, false, false]),
          CHECK_VIOLATION,
        );
      }
    });

    it("shows the app only the transaction's company's clients, and refuses one registered in another company", async () => {
      expect(await clientsSeen(alfa.id, alfa.asOwner)).toEqual([alfaClient.row.client_id, alfaOther.row.client_id].sort());
      expect(await clientsSeen(beta.id, gunnar)).toEqual([betaClient.row.client_id]);
      expect(await inTransaction(app, {}, async () => (await app.query<{ one: number }>("SELECT 1 AS one FROM access.compatible_clients")).rows)).toEqual([]);
      await expectError(
        asMember(app, alfa.id, alfa.asOwner, INSERT_COMPATIBLE_CLIENT, [someCompatibleClientId(), beta.id, "Testprogrammet", "https://program.example.com/", ["bookkeeping"], false, false]),
        INSUFFICIENT_PRIVILEGE,
      );
      // An update of another company's client changes no row.
      const changed = await asMember(app, alfa.id, alfa.asOwner, "UPDATE access.compatible_clients SET name = 'Annat namn' WHERE id = $1 RETURNING id", [betaClient.row.id]);
      expect(changed).toEqual([]);
    });

    it("never changes a client's id, company or registration, and freezes a deleted client", async () => {
      const client = await addCompatibleClient(app, alfa.id, alfa.asOwner, {}, T0);
      for (const [column, value] of [
        ["client_id", someCompatibleClientId()],
        ["created_at", "2090-03-16T10:00:00.000Z"],
      ] as const) {
        await expectRefusal(owner.query(`UPDATE access.compatible_clients SET ${column} = $2 WHERE id = $1`, [client.row.id, value]), "immutable_field", { field: column, operation: "update" });
      }
      await expectRefusal(owner.query("UPDATE access.compatible_clients SET client_company_id = $2 WHERE id = $1", [client.row.id, beta.id]), "immutable_field", {
        field: "client_company_id",
        operation: "update",
      });
      await asMember(app, alfa.id, alfa.asOwner, "UPDATE access.compatible_clients SET deleted_at = $2 WHERE id = $1", [client.row.id, T0]);
      for (const [column, value] of [
        ["name", "Ett nytt namn"],
        ["scopes", ["profile"]],
        ["pkce_required", true],
        ["deleted_at", null],
        ["deleted_at", "2090-03-16T10:00:00.000Z"],
      ] as const) {
        await expectRefusal(asMember(app, alfa.id, alfa.asOwner, `UPDATE access.compatible_clients SET ${column} = $2 WHERE id = $1`, [client.row.id, value]), "immutable_field", {
          field: column,
          operation: "update",
        });
      }
      await expectError(app.query("DELETE FROM access.compatible_clients"), INSUFFICIENT_PRIVILEGE);
      await expectRefusal(inTransaction(owner, { company: alfa.id }, () => owner.query("DELETE FROM access.compatible_clients WHERE id = $1", [client.row.id])), "append_only", {
        table: "access.compatible_clients",
        operation: "DELETE",
      });
    });
  });

  describe("the secrets", () => {
    it("are kept only as hashes, which the app cannot read", async () => {
      await expectError(app.query("SELECT * FROM access.compatible_client_secrets"), INSUFFICIENT_PRIVILEGE);
      await expectError(inTransaction(app, { company: alfa.id }, () => app.query("SELECT 1 FROM access.compatible_client_secrets")), INSUFFICIENT_PRIVILEGE);
      const stored = await owner.query<{ secret_hash: Buffer }>("SELECT secret_hash FROM access.compatible_client_secrets WHERE compatible_client_id = $1", [alfaClient.row.id]);
      expect(stored.rows).toEqual([{ secret_hash: secretHash(alfaClient.secret) }]);
    });

    it("gives a live client by its id and its live secret: its facts, and nothing of its company", async () => {
      expect(await bySecret(alfaClient.row.client_id, alfaClient.secret)).toEqual([
        {
          id: alfaClient.row.id,
          client_id: alfaClient.row.client_id,
          name: "Lönesystemet",
          redirect_uri: "https://program.example.com/callback",
          scopes: ["salary", "bookkeeping"],
          pkce_required: false,
          service_accounts_allowed: true,
        },
      ]);
    });

    it("gives the same nothing, in the same one statement, for an unknown id, a wrong secret, another client's secret and a deleted client", async () => {
      const deleted = await addCompatibleClient(app, alfa.id, alfa.asOwner, {}, T0);
      await asMember(app, alfa.id, alfa.asOwner, "UPDATE access.compatible_clients SET deleted_at = $2 WHERE id = $1", [deleted.row.id, T0]);
      for (const [clientId, secret] of [
        [someCompatibleClientId(), alfaClient.secret],
        [alfaClient.row.client_id, someCompatibleSecret()],
        [alfaClient.row.client_id, alfaOther.secret],
        [deleted.row.client_id, deleted.secret],
      ] as const) {
        expect(await bySecret(clientId, secret)).toEqual([]);
      }
      // One SQL statement for every case: no branch that an unknown id could take apart.
      const found = await owner.query<{ language: string; body: string }>(
        `SELECT l.lanname AS language, pg_catalog.pg_get_functiondef(p.oid) AS body
         FROM pg_catalog.pg_proc AS p JOIN pg_catalog.pg_language AS l ON l.oid = p.prolang
         WHERE p.oid = 'access.compatible_client_by_secret(text, bytea)'::pg_catalog.regprocedure`,
      );
      const [definition] = found.rows;
      expect(definition?.language).toBe("sql");
      expect(definition?.body.match(/\bSELECT\b/g)).toHaveLength(1);
    });

    it("gives a client a new secret: the old one fails the lookup and the new one passes; another company's, a deleted one and an unknown id get false and change nothing", async () => {
      const client = await addCompatibleClient(app, alfa.id, alfa.asOwner, {}, T0);
      const renewed = someCompatibleSecret();
      const renew = (company: string, who: Actor, clientId: string, secret: string) =>
        asMember<{ renewed: boolean }>(app, company, who, "SELECT access.renew_compatible_client_secret($1, $2, $3) AS renewed", [clientId, secretHash(secret), T0]);
      expect(await renew(alfa.id, alfa.asOwner, client.row.client_id, renewed)).toEqual([{ renewed: true }]);
      expect(await bySecret(client.row.client_id, client.secret)).toEqual([]);
      expect((await bySecret(client.row.client_id, renewed)).map((row) => row.id)).toEqual([client.row.id]);
      const stored = await owner.query<{ live: number; replaced: number }>(
        "SELECT count(*) FILTER (WHERE replaced_at IS NULL)::integer AS live, count(*) FILTER (WHERE replaced_at IS NOT NULL)::integer AS replaced FROM access.compatible_client_secrets WHERE compatible_client_id = $1",
        [client.row.id],
      );
      expect(stored.rows).toEqual([{ live: 1, replaced: 1 }]);
      const before = await owner.query("SELECT * FROM access.compatible_client_secrets ORDER BY id");
      expect(await renew(beta.id, beta.asOwner, client.row.client_id, someCompatibleSecret())).toEqual([{ renewed: false }]);
      expect(await renew(alfa.id, alfa.asOwner, someCompatibleClientId(), someCompatibleSecret())).toEqual([{ renewed: false }]);
      await asMember(app, alfa.id, alfa.asOwner, "UPDATE access.compatible_clients SET deleted_at = $2 WHERE id = $1", [client.row.id, T0]);
      expect(await renew(alfa.id, alfa.asOwner, client.row.client_id, someCompatibleSecret())).toEqual([{ renewed: false }]);
      expect((await owner.query("SELECT * FROM access.compatible_client_secrets ORDER BY id")).rows).toEqual(before.rows);
    });

    it("keeps one live secret per client, and a replaced one replaced", async () => {
      await expectError(
        owner.query("INSERT INTO access.compatible_client_secrets (compatible_client_id, secret_hash, created_at) VALUES ($1, $2, $3)", [
          alfaClient.row.id,
          secretHash(someCompatibleSecret()),
          T0,
        ]),
        UNIQUE_VIOLATION,
      );
      const client = await addCompatibleClient(app, alfa.id, alfa.asOwner, {}, T0);
      await asMember(app, alfa.id, alfa.asOwner, "SELECT access.renew_compatible_client_secret($1, $2, $3)", [client.row.client_id, secretHash(someCompatibleSecret()), T0]);
      await expectRefusal(
        owner.query("UPDATE access.compatible_client_secrets SET replaced_at = NULL WHERE compatible_client_id = $1 AND replaced_at IS NOT NULL", [client.row.id]),
        "immutable_field",
        { field: "replaced_at", operation: "update" },
      );
    });
  });

  describe("the service accounts", () => {
    it("are one per client and company, each with a user number, and never deleted or changed", async () => {
      const client = await addCompatibleClient(app, alfa.id, alfa.asOwner, {}, T0);
      const account = await addServiceAccount(owner, beta.id, client.row.id);
      expect(account.number).toBeGreaterThan(0);
      await expectError(addServiceAccount(owner, beta.id, client.row.id), UNIQUE_VIOLATION);
      const inAlfa = await addServiceAccount(owner, alfa.id, client.row.id);
      expect(inAlfa.number).not.toBe(account.number);
      await expectRefusal(owner.query("INSERT INTO access.service_accounts (account_company_id, compatible_client_id, number) VALUES ($1, $2, 7)", [beta.id, alfaOther.row.id]), "immutable_field", {
        field: "number",
        operation: "create",
      });
      await expectRefusal(owner.query("UPDATE access.service_accounts SET number = number + 1000 WHERE id = $1", [account.id]), "immutable_field", { field: "number", operation: "update" });
      await expectRefusal(owner.query("UPDATE access.service_accounts SET compatible_client_id = $2 WHERE id = $1", [account.id, alfaOther.row.id]), "immutable_field", {
        field: "compatible_client_id",
        operation: "update",
      });
      await expectRefusal(owner.query("DELETE FROM access.service_accounts WHERE id = $1", [account.id]), "append_only", { table: "access.service_accounts", operation: "DELETE" });
    });

    it("hold their company's number, which the database stamps, never NULL and never changed", async () => {
      const client = await addCompatibleClient(app, alfa.id, alfa.asOwner, {}, T0);
      const inBeta = await addServiceAccount(owner, beta.id, client.row.id);
      const inAlfa = await addServiceAccount(owner, alfa.id, client.row.id);
      const numberOf = async (id: string): Promise<unknown> =>
        (await owner.query<{ database_number: number }>("SELECT database_number FROM access.service_accounts WHERE id = $1", [id])).rows[0]?.database_number;
      expect(await numberOf(inBeta.id)).toBe(beta.row.database_number);
      expect(await numberOf(inAlfa.id)).toBe(alfa.row.database_number);
      expect(alfa.row.database_number).not.toBe(beta.row.database_number);

      // A given number is refused, the right one too.
      const other = await addCompatibleClient(app, alfa.id, alfa.asOwner, {}, T0);
      await expectRefusal(
        inTransaction(owner, { company: beta.id }, () =>
          owner.query("INSERT INTO access.service_accounts (account_company_id, compatible_client_id, database_number) VALUES ($1, $2, $3)", [
            beta.id,
            other.row.id,
            beta.row.database_number,
          ]),
        ),
        "immutable_field",
        { field: "database_number", operation: "create" },
      );
      await expectRefusal(
        owner.query("UPDATE access.service_accounts SET database_number = $2 WHERE id = $1", [inBeta.id, alfa.row.database_number]),
        "immutable_field",
        { field: "database_number", operation: "update" },
      );
      expect(await numberOf(inBeta.id)).toBe(beta.row.database_number);
    });

    it("are made only in their own company's transaction, for the owner too", async () => {
      const client = await addCompatibleClient(app, alfa.id, alfa.asOwner, {}, T0);
      const make = (settings: { readonly company?: string }): Promise<unknown> =>
        inTransaction(owner, settings, () => owner.query("INSERT INTO access.service_accounts (account_company_id, compatible_client_id) VALUES ($1, $2)", [beta.id, client.row.id]));
      for (const settings of [{}, { company: "" }, { company: alfa.id }]) {
        await expectError(make(settings), INSUFFICIENT_PRIVILEGE, /company's transaction/);
      }
      const superuser = await db.admin();
      expect((await superuser.query("SELECT FROM access.service_accounts WHERE compatible_client_id = $1", [client.row.id])).rowCount).toBe(0);
      await make({ company: beta.id });
      expect((await superuser.query("SELECT FROM access.service_accounts WHERE compatible_client_id = $1", [client.row.id])).rowCount).toBe(1);
    });

    it("are never two of one client under one company number, by a key of the database", async () => {
      const found = await owner.query<{ definition: string }>(
        "SELECT pg_catalog.pg_get_constraintdef(oid) AS definition FROM pg_catalog.pg_constraint WHERE conrelid = 'access.service_accounts'::pg_catalog.regclass AND contype = 'u'",
      );
      expect(found.rows.map((row) => row.definition)).toContain("UNIQUE (compatible_client_id, database_number)");
    });

    it("shows the app only the transaction's company's service accounts, and lets it make or change none", async () => {
      const client = await addCompatibleClient(app, alfa.id, alfa.asOwner, {}, T0);
      const account = await addServiceAccount(owner, beta.id, client.row.id);
      expect(await asMember(app, beta.id, gunnar, "SELECT id FROM access.service_accounts WHERE compatible_client_id = $1", [client.row.id])).toEqual([{ id: account.id }]);
      expect(await asMember(app, alfa.id, alfa.asOwner, "SELECT id FROM access.service_accounts WHERE id = $1", [account.id])).toEqual([]);
      await expectError(
        asMember(app, alfa.id, alfa.asOwner, "INSERT INTO access.service_accounts (account_company_id, compatible_client_id) VALUES ($1, $2)", [alfa.id, client.row.id]),
        INSUFFICIENT_PRIVILEGE,
      );
    });
  });

  describe("the consents", () => {
    it("stamps a consent's person and time, keeps its scopes in the order asked, and shows the app only its company's", async () => {
      const consent = await addCompatibleConsent(app, beta.id, gunnarInBeta, gunnar, { clientRowId: alfaClient.row.id, scopes: ["salary", "bookkeeping"] });
      expect(consent).toMatchObject({
        consent_company_id: beta.id,
        kind: "user",
        membership_id: gunnarInBeta,
        identity_id: gunnar.actor,
        compatible_client_id: alfaClient.row.id,
        service_account_id: null,
        scopes: ["salary", "bookkeeping"],
        revoked_at: null,
        revoked_by: null,
      });
      expect(await asMember(app, beta.id, gunnar, "SELECT id FROM access.compatible_consents WHERE id = $1", [consent.id])).toEqual([{ id: consent.id }]);
      // Alfa registered the client, but the consent is Beta's.
      expect(await asMember(app, alfa.id, alfa.asOwner, "SELECT id FROM access.compatible_consents WHERE id = $1", [consent.id])).toEqual([]);
      expect(await asMember(app, alfa.id, alfa.asOwner, "UPDATE access.compatible_consents SET revoked_at = $2 WHERE id = $1 RETURNING id", [consent.id, T0])).toEqual([]);
      for (const [column, value] of [
        ["identity_id", gunnar.actor],
        ["approved_at", T0],
        ["revoked_at", T0],
        ["revoked_by", gunnar.actor],
        ["replaced_by", consent.id],
      ] as const) {
        await expectRefusal(
          asMember(
            app,
            beta.id,
            gunnar,
            `INSERT INTO access.compatible_consents (consent_company_id, kind, membership_id, compatible_client_id, scopes, ${column}) VALUES ($1, 'user', $2, $3, '{bookkeeping}', $4)`,
            [beta.id, gunnarInBeta, alfaClient.row.id, value],
          ),
          "immutable_field",
          { field: column, operation: "create" },
        );
      }
    });

    it("lets a company see of another company's client only its id, its name and whether it is deleted, and only for a client its consents name (D55)", async () => {
      const shown = await addCompatibleClient(app, alfa.id, alfa.asOwner, { name: "Bokslutsprogrammet" }, T0);
      await addCompatibleConsent(app, beta.id, gunnarInBeta, gunnar, { clientRowId: shown.row.id });
      // Alfa's own consent names Alfa's other client, so a consent of some company names it: still not one of Beta's.
      await addCompatibleConsent(app, alfa.id, alfa.membership, alfa.asOwner, { clientRowId: alfaOther.row.id });
      // Beta cannot read Alfa's client row, nor any of Alfa's other clients.
      expect(await asMember(app, beta.id, gunnar, "SELECT id FROM access.compatible_clients WHERE id = $1", [shown.row.id])).toEqual([]);
      const seen = await asMember<{ id: string; client_id: string; name: string; deleted: boolean }>(app, beta.id, gunnar, "SELECT * FROM access.compatible_consent_clients() ORDER BY name");
      expect(Object.keys(seen[0] ?? {})).toEqual(["id", "client_id", "name", "deleted"]);
      expect(seen.find((row) => row.id === shown.row.id)).toEqual({ id: shown.row.id, client_id: shown.row.client_id, name: "Bokslutsprogrammet", deleted: false });
      // Alfa's other client, which Alfa's consent names and no consent of Beta, is not given; nor is Beta's own client, which no consent of Beta names.
      expect(seen.map((row) => row.id)).not.toContain(alfaOther.row.id);
      expect(seen.map((row) => row.id)).not.toContain(betaClient.row.id);
      // Alfa gets the client its own consent names alone, and not the one that only Beta's consent names.
      const seenInAlfa = await asMember<{ id: string }>(app, alfa.id, alfa.asOwner, "SELECT id FROM access.compatible_consent_clients()");
      expect(seenInAlfa.map((row) => row.id)).toEqual([alfaOther.row.id]);
      // No column gives the redirect URI, the scopes, the settings or the company.
      expect(JSON.stringify(seen)).not.toContain("program.example.com");
      expect(JSON.stringify(seen)).not.toContain(alfa.id);
      await asMember(app, alfa.id, alfa.asOwner, "UPDATE access.compatible_clients SET deleted_at = $2 WHERE id = $1", [shown.row.id, T0]);
      const after = await asMember<{ id: string; deleted: boolean }>(app, beta.id, gunnar, "SELECT id, deleted FROM access.compatible_consent_clients() WHERE id = $1", [shown.row.id]);
      expect(after).toEqual([{ id: shown.row.id, deleted: true }]);
      // With no company, the function gives nothing.
      expect(await inTransaction(app, {}, async () => (await app.query<{ id: string }>("SELECT id FROM access.compatible_consent_clients()")).rows)).toEqual([]);
    });

    it("keeps one live consent per person, client and company: a new one revokes the live one, at its own time, by the same actor", async () => {
      const client = await addCompatibleClient(app, alfa.id, alfa.asOwner, {}, T0);
      const first = await addCompatibleConsent(app, beta.id, gunnarInBeta, gunnar, { clientRowId: client.row.id });
      const second = await addCompatibleConsent(app, beta.id, gunnarInBeta, gunnar, { clientRowId: client.row.id, scopes: ["companyinformation"] });
      const rows = await owner.query<CompatibleConsentRow>(`SELECT ${COMPATIBLE_CONSENT_COLUMNS} FROM access.compatible_consents WHERE compatible_client_id = $1 ORDER BY approved_at, id`, [
        client.row.id,
      ]);
      expect(rows.rows.map((row) => [row.id, row.revoked_at === null, row.revoked_by])).toEqual([
        [first.id, false, gunnar.actor],
        [second.id, true, null],
      ]);
      expect(rows.rows[0]?.revoked_at).toBe(second.approved_at);
      expect(await replacedBy(first.id)).toBe(second.id);
      expect(await replacedBy(second.id)).toBeNull();
      // Beta's owner's consent of the same client is their own, beside Gunnar's.
      const owners = await addCompatibleConsent(app, beta.id, beta.membership, beta.asOwner, { clientRowId: client.row.id });
      expect(owners.revoked_at).toBeNull();
      // The unique index holds it also against a row that no trigger would let through, a second live one given as the owner with its stamps.
      await owner.query("ALTER TABLE access.compatible_consents DISABLE TRIGGER compatible_consents_rules");
      try {
        await expectError(
          inTransaction(owner, { company: beta.id, actor: gunnar.actor, kind: "user", channel: "rest" }, () =>
            owner.query(
              `INSERT INTO access.compatible_consents (consent_company_id, kind, membership_id, identity_id, compatible_client_id, scopes, approved_at)
               SELECT consent_company_id, kind, membership_id, identity_id, compatible_client_id, scopes, approved_at FROM access.compatible_consents WHERE id = $1`,
              [second.id],
            ),
          ),
          UNIQUE_VIOLATION,
        );
      } finally {
        await owner.query("ALTER TABLE access.compatible_consents ENABLE TRIGGER compatible_consents_rules");
      }
    });

    it("keeps one live service account's consent per client and company, which names the company's service account of that client", async () => {
      const client = await addCompatibleClient(app, alfa.id, alfa.asOwner, {}, T0);
      const other = await addCompatibleClient(app, alfa.id, alfa.asOwner, {}, T0);
      const account = await addServiceAccount(owner, beta.id, client.row.id);
      const otherAccount = await addServiceAccount(owner, beta.id, other.row.id);
      const inAlfa = await addServiceAccount(owner, alfa.id, client.row.id);
      const first = await addCompatibleConsent(app, beta.id, gunnarInBeta, gunnar, { clientRowId: client.row.id, kind: "serviceAccount", serviceAccountId: account.id });
      expect(first).toMatchObject({ kind: "serviceAccount", service_account_id: account.id, identity_id: gunnar.actor });
      // Another person's activation replaces it: one service account's consent per client and company.
      const second = await addCompatibleConsent(app, beta.id, beta.membership, beta.asOwner, { clientRowId: client.row.id, kind: "serviceAccount", serviceAccountId: account.id });
      const live = await owner.query("SELECT id FROM access.compatible_consents WHERE compatible_client_id = $1 AND revoked_at IS NULL", [client.row.id]);
      expect(live.rows).toEqual([{ id: second.id }]);
      expect(await replacedBy(first.id)).toBe(second.id);
      // A service account of another client, or of another company, is refused; and so is a service account's consent without one, or a person's with one.
      await expectError(
        addCompatibleConsent(app, beta.id, gunnarInBeta, gunnar, { clientRowId: client.row.id, kind: "serviceAccount", serviceAccountId: otherAccount.id }),
        FOREIGN_KEY_VIOLATION,
      );
      await expectError(addCompatibleConsent(app, beta.id, gunnarInBeta, gunnar, { clientRowId: client.row.id, kind: "serviceAccount", serviceAccountId: inAlfa.id }), FOREIGN_KEY_VIOLATION);
      await expectError(addCompatibleConsent(app, beta.id, gunnarInBeta, gunnar, { clientRowId: client.row.id, kind: "serviceAccount" }), CHECK_VIOLATION);
      await expectError(addCompatibleConsent(app, beta.id, gunnarInBeta, gunnar, { clientRowId: client.row.id, serviceAccountId: account.id }), CHECK_VIOLATION);
      await expectError(
        asMember(app, beta.id, gunnar, INSERT_COMPATIBLE_CONSENT, [beta.id, "service-account", gunnarInBeta, client.row.id, account.id, ["bookkeeping"]]),
        CHECK_VIOLATION,
      );
    });

    it("refuses a consent of a deleted client, and one whose membership is of another company", async () => {
      const client = await addCompatibleClient(app, alfa.id, alfa.asOwner, {}, T0);
      await asMember(app, alfa.id, alfa.asOwner, "UPDATE access.compatible_clients SET deleted_at = $2 WHERE id = $1", [client.row.id, T0]);
      await expectError(addCompatibleConsent(app, beta.id, gunnarInBeta, gunnar, { clientRowId: client.row.id }), FOREIGN_KEY_VIOLATION, /deleted/);
      await expectError(addCompatibleConsent(app, beta.id, alfa.membership, gunnar, { clientRowId: alfaClient.row.id }), FOREIGN_KEY_VIOLATION);
    });

    it("revokes a consent once, stamps who revoked it, and changes nothing else of it", async () => {
      const consent = await addCompatibleConsent(app, beta.id, gunnarInBeta, gunnar, { clientRowId: alfaOther.row.id });
      const [revoked] = await asMember<CompatibleConsentRow>(
        app,
        beta.id,
        beta.asOwner,
        `UPDATE access.compatible_consents SET revoked_at = $2 WHERE id = $1 RETURNING ${COMPATIBLE_CONSENT_COLUMNS}`,
        [consent.id, T0],
      );
      expect(revoked).toMatchObject({ revoked_by: beta.asOwner.actor });
      expect(revoked?.revoked_at).not.toBeNull();
      for (const [column, value] of [
        ["revoked_at", null],
        ["revoked_at", "2090-03-16T10:00:00.000Z"],
        ["scopes", ["profile"]],
        ["kind", "serviceAccount"],
        ["compatible_client_id", alfaClient.row.id],
      ] as const) {
        await expectRefusal(asMember(app, beta.id, gunnar, `UPDATE access.compatible_consents SET ${column} = $2 WHERE id = $1`, [consent.id, value]), "immutable_field", {
          field: column,
          operation: "update",
        });
      }
      await expectError(app.query("DELETE FROM access.compatible_consents"), INSUFFICIENT_PRIVILEGE);
      await expectRefusal(owner.query("DELETE FROM access.compatible_consents WHERE id = $1", [consent.id]), "append_only", { table: "access.compatible_consents", operation: "DELETE" });
    });

    it("lets only a replacement name the consent that took another's place: no given, changed or cleared one, and none with a revoke, for every role", async () => {
      const client = await addCompatibleClient(app, alfa.id, alfa.asOwner, {}, T0);
      const first = await addCompatibleConsent(app, beta.id, gunnarInBeta, gunnar, { clientRowId: client.row.id });
      const second = await addCompatibleConsent(app, beta.id, gunnarInBeta, gunnar, { clientRowId: client.row.id });
      const third = await addCompatibleConsent(app, beta.id, gunnarInBeta, gunnar, { clientRowId: client.row.id });
      const refused = { field: "replaced_by", operation: "update" };
      const settings = { company: beta.id, ...gunnar, channel: "rest" };
      for (const role of [app, owner]) {
        // A live consent, alone and with its revoke; a replaced one, to another and to none; and one that a person revoked.
        for (const [id, set, value] of [
          [third.id, "replaced_by = $2", first.id],
          [third.id, "revoked_at = pg_catalog.clock_timestamp(), replaced_by = $2", first.id],
          [first.id, "replaced_by = $2", third.id],
          [first.id, "replaced_by = $2", null],
        ] as const) {
          await expectRefusal(
            inTransaction(role, settings, () => role.query(`UPDATE access.compatible_consents SET ${set} WHERE id = $1`, [id, value])),
            "immutable_field",
            refused,
          );
        }
      }
      expect([await replacedBy(first.id), await replacedBy(second.id), await replacedBy(third.id)]).toEqual([second.id, third.id, null]);
      await asMember(app, beta.id, gunnar, "UPDATE access.compatible_consents SET revoked_at = pg_catalog.clock_timestamp() WHERE id = $1", [third.id]);
      expect(await replacedBy(third.id)).toBeNull();
      await expectRefusal(asMember(app, beta.id, gunnar, "UPDATE access.compatible_consents SET replaced_by = $2 WHERE id = $1", [third.id, first.id]), "immutable_field", refused);
      // A new consent after a revoke replaces none, so the revoked one never leads to it.
      await addCompatibleConsent(app, beta.id, gunnarInBeta, gunnar, { clientRowId: client.row.id });
      expect(await replacedBy(third.id)).toBeNull();
    });
  });

  it("lists no other company's rows to the app, whatever it asks", async () => {
    const consent = await addCompatibleConsent(app, beta.id, gunnarInBeta, gunnar, { clientRowId: betaClient.row.id });
    const seenInAlfa = await asMember<{ clients: number; consents: number; accounts: number }>(
      app,
      alfa.id,
      alfa.asOwner,
      `SELECT (SELECT count(*)::integer FROM access.compatible_clients WHERE client_company_id <> $1) AS clients,
              (SELECT count(*)::integer FROM access.compatible_consents WHERE consent_company_id <> $1) AS consents,
              (SELECT count(*)::integer FROM access.service_accounts WHERE account_company_id <> $1) AS accounts`,
      [alfa.id],
    );
    expect(seenInAlfa).toEqual([{ clients: 0, consents: 0, accounts: 0 }]);
    expect(await asMember(app, alfa.id, alfa.asOwner, "SELECT id FROM access.compatible_consents WHERE id = $1", [consent.id])).toEqual([]);
    const all = await owner.query<CompatibleClientRow>(`SELECT ${COMPATIBLE_CLIENT_COLUMNS} FROM access.compatible_clients WHERE client_company_id = $1`, [beta.id]);
    expect(all.rows.length).toBeGreaterThan(0);
    // A transaction with no company, as before the token step knows one, sees no row of either table.
    expect(
      await inTransaction(app, { actor: randomUUID(), kind: "user" }, async () => (await app.query<{ one: number }>("SELECT 1 AS one FROM access.compatible_consents UNION ALL SELECT 1 FROM access.compatible_clients")).rows),
    ).toEqual([]);
  });
});
