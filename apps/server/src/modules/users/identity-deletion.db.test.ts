// SPDX-License-Identifier: AGPL-3.0-only

// Deleting an identity, in the database (issue 12, the login identity 13
// and 14, and "Users in a company" 7; plan 2.7 and 2.22). An identity
// becomes deleted by the update that sets its status, as the person does it
// in deleteMe, and as a setup link does it to the unfinished identity it
// replaces. The database holds, for every role, whatever the settings:
//
// - An identity becomes deleted only while it holds no active and no
//   inactive membership (identity_has_memberships), and a deleted identity
//   never gets one. A deletion and a change that would make the identity a
//   member take turns on the identity's row, so of the two at once the
//   second sees the first and is refused. The deletion runs at READ
//   COMMITTED only.
// - The same update erases, in the same transaction, what the identity's
//   login and profile hold and no entry needs (access.erase_identity, the
//   identities' trigger): the password, the TOTP secrets, the known devices,
//   the login challenges, the sessions, the reset links, the recovery code,
//   the pending e-mail change, the counts of failed attempts (also those of
//   an identifier form of the identity), Kontoaktivitet, the recent
//   companies, the idempotency keys of the person's writes, the OIDC links
//   with their labels, the requests to link one, the BankID orders that
//   name the identity (its verifications, and a login that completed for
//   it), and the work e-mail and phone of every membership of the identity,
//   the removed and left ones too; and it revokes every MCP access and
//   refresh token of the person's consents, and every one of the person's
//   own consents of the compatible API's clients, but none of a service
//   account that the person activated. The same update empties the
//   time BankID was turned on. It keeps everything else: the identity's id
//   and name, every membership as it was, the API tokens and the consents,
//   the invitations, the entries and the behandlingshistorik.
// - The erasure never waits for a row that another transaction holds, and
//   leaves it to the purge. No row that it or the purge deletes is one that
//   such a row points to: a session or an authorization request that a held
//   row names is erased with no wait.
// - Migration 0012 erases the same of each identity that was deleted before
//   it, such as one that a setup link replaced.

import { randomBytes, randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  backendPid,
  begin,
  emptyDatabase,
  expectRefusal,
  freshDatabase,
  inTransaction,
  untilWaitingForLock,
  type IsolationLevel,
  type TestDatabase,
} from "../../../test/database.ts";
import { addCompatibleClient, addCompatibleConsent, addServiceAccount } from "../../../test/clients.ts";
import { logInCompatible, redeemCompatibleRefresh, somePair } from "../../../test/compatible-login.ts";
import { REQUEST_HASH } from "../../../test/every-table.ts";
import {
  DELETE_IDENTITY,
  PERSONAL_IDENTITY_NUMBERS,
  addIdentity,
  addPassword,
  addTotpSecret,
  anonymously,
  asPerson,
  later,
  phcString,
  sealedSecret,
  someEmail,
  tokenHash,
} from "../../../test/identities.ts";
import { aCompany, addMembership, asMember, changeMembership, type Company } from "../../../test/memberships.ts";
import { logIn, openRequest, registerClient } from "../../../test/oauth.ts";
import { expectNoSecretsAtRest } from "../../../test/secrets.ts";
import { addApiToken } from "../../../test/tokens.ts";
import { migrate, readMigrations } from "../../db/migrate.ts";
import { tableGuardProblems } from "../../db/table-guard.ts";

/** The server's clock when the rows are made. */
const T0 = new Date("2090-03-15T10:00:00.000Z");

/** The schemas whose every row the comparison reads. */
const SCHEMAS = ["access", "ledger", "audit"];

/** Every row of every table of the schemas, as JSON text, by table, read as the superuser. */
type Rows = ReadonlyMap<string, readonly string[]>;

/** What changed in one table between two readings: the rows that went, and those that came. */
interface Change {
  readonly removed: readonly Record<string, unknown>[];
  readonly added: readonly Record<string, unknown>[];
}

/** Reads every row of every table of the schemas, as the superuser. */
async function everyRow(db: TestDatabase): Promise<Rows> {
  const admin = await db.admin();
  try {
    const tables = await admin.query<{ name: string }>(
      `SELECT n.nspname || '.' || c.relname AS name FROM pg_catalog.pg_class AS c JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
       WHERE c.relkind IN ('r', 'p') AND n.nspname = ANY ($1) ORDER BY 1`,
      [SCHEMAS],
    );
    const rows = new Map<string, string[]>();
    for (const { name } of tables.rows) {
      const found = await admin.query<{ row: string }>(`SELECT pg_catalog.to_jsonb(t)::text AS row FROM ${name} AS t ORDER BY 1`);
      rows.set(
        name,
        found.rows.map((row) => row.row),
      );
    }
    return rows;
  } finally {
    await admin.end();
  }
}

/** The tables whose rows changed from `before` to `after`, with what changed. */
function changes(before: Rows, after: Rows): Record<string, Change> {
  const found: Record<string, Change> = {};
  for (const [table, rows] of after) {
    const was = new Set(before.get(table) ?? []);
    const is = new Set(rows);
    const removed = [...was].filter((row) => !is.has(row)).map((row) => JSON.parse(row) as Record<string, unknown>);
    const added = [...is].filter((row) => !was.has(row)).map((row) => JSON.parse(row) as Record<string, unknown>);
    if (removed.length > 0 || added.length > 0) {
      found[table] = { removed, added };
    }
  }
  return found;
}

/** A made-up HMAC of a code: 32 bytes. */
function someHmac(): Buffer {
  return randomBytes(32);
}

/** A made-up sealed value of `length` bytes: version 1, key id 1, then the nonce, the ciphertext and the tag. */
function sealedOf(length: number): Buffer {
  return Buffer.concat([Buffer.from([1, 1]), randomBytes(length - 2)]);
}

/** A nonce as the server makes one: 43 characters of base64url. */
function someNonce(): string {
  return randomBytes(32).toString("base64url");
}

/** Deletes `person`'s identity as the app, as the person, as deleteMe does. */
function deleteAsPerson(app: Client, person: string): Promise<unknown> {
  return asPerson(app, person, () => app.query(DELETE_IDENTITY, [person]));
}

describe("deleting an identity", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Connections of their own as the app, for the races. */
  let first: Client;
  let second: Client;
  let alfa: Company;
  let beta: Company;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    first = await db.connect("app");
    second = await db.connect("app");
    alfa = await aCompany(app, "Testbolaget Alfa AB");
    beta = await aCompany(app, "Testbolaget Beta AB");
  });

  afterAll(async () => {
    await expectNoSecretsAtRest(db);
    await db.close();
  });

  /** Makes `person` leave a membership of `company`, as the person. */
  function leave(company: Company, membership: string, person: string): Promise<unknown> {
    return changeMembership(app, company, membership, "status = 'left'", [], { actor: person, kind: "user" });
  }

  /** The identity's status and what it still holds of its login data. */
  async function identityOf(person: string): Promise<Record<string, unknown> | undefined> {
    const found = await owner.query<Record<string, unknown>>(
      "SELECT status, email, personal_identity_number, mobile, deleted_at IS NOT NULL AS stamped FROM access.identities WHERE id = $1",
      [person],
    );
    return found.rows[0];
  }

  describe("its memberships", () => {
    it("is refused while the identity holds an active membership, or an inactive one, and changes nothing", async () => {
      const person = await addIdentity(owner, { name: "Hedda Sjö" });
      const membership = await addMembership(app, owner, alfa, { user: person });
      await expectRefusal(deleteAsPerson(app, person), "identity_has_memberships", {});
      expect(await identityOf(person)).toMatchObject({ status: "active", stamped: false });
      await changeMembership(app, alfa, membership, "status = 'inactive'");
      await expectRefusal(deleteAsPerson(app, person), "identity_has_memberships", {});
      expect(await identityOf(person)).toMatchObject({ status: "active", stamped: false });
    });

    it("goes through once the identity holds only removed and left memberships, or none", async () => {
      const removed = await addIdentity(owner, { name: "Ivar Ek" });
      await changeMembership(app, alfa, await addMembership(app, owner, alfa, { user: removed }), "status = 'removed'");
      const left = await addIdentity(owner, { name: "Jonna Lind" });
      await leave(beta, await addMembership(app, owner, beta, { user: left }), left);
      const none = await addIdentity(owner, { name: "Klara Ström" });
      for (const person of [removed, left, none]) {
        await deleteAsPerson(app, person);
        expect(await identityOf(person)).toEqual({ status: "deleted", email: null, personal_identity_number: null, mobile: null, stamped: true });
      }
    });

    it("is refused for every role, whatever the transaction's person and company", async () => {
      const person = await addIdentity(owner, { name: "Lova Berg" });
      await addMembership(app, owner, beta, { user: person });
      const stranger = await addIdentity(owner, { name: "Mats Holm" });
      for (const settings of [{}, { company: alfa.id }, { company: beta.id }, { actor: stranger, kind: "user" }, { actor: person, kind: "system" }]) {
        await expectRefusal(
          inTransaction(owner, settings, () => owner.query(DELETE_IDENTITY, [person])),
          "identity_has_memberships",
          {},
        );
      }
      expect(await identityOf(person)).toMatchObject({ status: "active" });
    });

    it("never makes a deleted identity a member: neither a new membership nor an accepted invitation, for every role", async () => {
      const person = await addIdentity(owner, { name: "Nils Dahl" });
      await deleteAsPerson(app, person);
      await expectRefusal(addMembership(app, owner, alfa, { user: person }), "identity_has_memberships", {});
      const invited = await addMembership(app, owner, alfa, { status: "invited" });
      await expectRefusal(changeMembership(app, alfa, invited, "status = 'active', user_id = $2", [person], { actor: person, kind: "user" }), "identity_has_memberships", {});
      await expectRefusal(
        inTransaction(owner, { company: alfa.id, ...alfa.asOwner, channel: "rest" }, () =>
          owner.query("INSERT INTO access.memberships (company_id, user_id, status) VALUES ($1, $2, 'active')", [alfa.id, person]),
        ),
        "identity_has_memberships",
        {},
      );
    });

    it("keeps a deleted identity on its removed and left memberships, which change no more", async () => {
      const person = await addIdentity(owner, { name: "Olle Sand" });
      const removed = await addMembership(app, owner, alfa, { user: person });
      await changeMembership(app, alfa, removed, "status = 'removed'");
      const left = await addMembership(app, owner, beta, { user: person });
      await leave(beta, left, person);
      await deleteAsPerson(app, person);
      const kept = await owner.query("SELECT status, user_id FROM access.memberships WHERE id = ANY ($1) ORDER BY status", [[removed, left]]);
      // The owner reads them through its policy on a deleted identity's memberships.
      expect(kept.rows).toEqual([
        { status: "left", user_id: person },
        { status: "removed", user_id: person },
      ]);
    });

    it("of a deletion and a new membership of the identity at once, refuses the second, in either order", async () => {
      // The deletion first: the new membership waits for it, and then finds the identity deleted.
      const deleted = await addIdentity(owner, { name: "Pia Vik" });
      const waiter = await backendPid(second);
      await begin(first, { actor: deleted, kind: "user", channel: "rest" });
      try {
        await first.query(DELETE_IDENTITY, [deleted]);
        const joining = addMembership(second, owner, alfa, { user: deleted });
        await untilWaitingForLock(app, waiter);
        await first.query("COMMIT");
        await expectRefusal(joining, "identity_has_memberships", {});
      } catch (error) {
        await first.query("ROLLBACK");
        throw error;
      }
      expect(await identityOf(deleted)).toMatchObject({ status: "deleted" });
      // The acceptance first: the deletion waits for it, and then finds the membership.
      const member = await addIdentity(owner, { name: "Rut Falk" });
      const invited = await addMembership(app, owner, beta, { status: "invited" });
      const deleter = await backendPid(second);
      await begin(first, { company: beta.id, actor: member, kind: "user", channel: "rest" });
      try {
        await first.query("UPDATE access.memberships SET status = 'active', user_id = $2 WHERE id = $1", [invited, member]);
        const deleting = deleteAsPerson(second, member);
        await untilWaitingForLock(app, deleter);
        await first.query("COMMIT");
        await expectRefusal(deleting, "identity_has_memberships", {});
      } catch (error) {
        await first.query("ROLLBACK");
        throw error;
      }
      expect(await identityOf(member)).toMatchObject({ status: "active" });
    });

    it.each<IsolationLevel>(["repeatable read", "serializable"])("is refused at %s (read_committed_only), and changes nothing", async (isolation) => {
      const person = await addIdentity(owner, { name: "Sigrid Lund" });
      await expectRefusal(
        inTransaction(app, { actor: person, kind: "user", channel: "rest", isolation }, () => app.query(DELETE_IDENTITY, [person])),
        "read_committed_only",
        { isolation },
      );
      expect(await identityOf(person)).toMatchObject({ status: "active", stamped: false });
    });
  });

  describe("what it erases", () => {
    it("erases what the identity's login and profile hold, and nothing else: the person stays on its entries, memberships, tokens and consents", async () => {
      // The person: a member of Alfa who left, and of Beta, removed; with a work e-mail and phone on both.
      const alva = await addIdentity(owner, { name: "Alva Berg", personalIdentityNumber: PERSONAL_IDENTITY_NUMBERS[0], mobile: "070-174 06 07" });
      // Another person with the same kinds of rows, which stay as they are.
      const bodil = await addIdentity(owner, { name: "Bodil Ek", personalIdentityNumber: PERSONAL_IDENTITY_NUMBERS[1], mobile: "070-174 06 08" });
      const gamma = await aCompany(app, "Testbolaget Gamma AB");
      const inAlfa = await addMembership(app, owner, alfa, { user: alva });
      const inBeta = await addMembership(app, owner, beta, { user: alva });
      const bodilInGamma = await addMembership(app, owner, gamma, { user: bodil });
      // Alva's membership of Gamma, disconnected: it holds no person now, and its contacts are no longer Alva's.
      const disconnected = await addMembership(app, owner, gamma, { user: alva });
      for (const [company, membership, address] of [
        [alfa, inAlfa, "alva.arbete@example.com"],
        [beta, inBeta, "alva.beta@example.com"],
        [gamma, bodilInGamma, "bodil.arbete@example.com"],
        [gamma, disconnected, "kvar.i.gamma@example.com"],
      ] as const) {
        await asMember(app, company.id, company.asOwner, "INSERT INTO access.membership_contacts (contact_company_id, membership_id, work_email, work_phone) VALUES ($1, $2, $3, '070-174 06 09')", [
          company.id,
          membership,
          address,
        ]);
      }
      await changeMembership(app, gamma, disconnected, "status = 'invited', user_id = NULL");
      // Tokens and consents of both people, in Alfa and Gamma, with MCP tokens.
      await addApiToken(app, alfa.id, inAlfa, { actor: alva, kind: "user" });
      await addApiToken(app, gamma.id, bodilInGamma, { actor: bodil, kind: "user" });
      const client = await registerClient(app, { name: "Kodassistenten" });
      await logIn(app, { company: alfa.id, membership: inAlfa, who: { actor: alva, kind: "user" } }, { client });
      await logIn(app, { company: gamma.id, membership: bodilInGamma, who: { actor: bodil, kind: "user" } }, { client });
      // The same with a client of the compatible API, with a used refresh token beside the new one.
      const program = (await addCompatibleClient(app, gamma.id, gamma.asOwner, { name: "Lönesystemet" }, T0)).row;
      for (const approver of [
        { company: alfa.id, membership: inAlfa, who: { actor: alva, kind: "user" } },
        { company: gamma.id, membership: bodilInGamma, who: { actor: bodil, kind: "user" } },
      ] as const) {
        const login = await logInCompatible(app, program.id, approver, { at: T0 });
        expect(await redeemCompatibleRefresh(app, program.id, login.pair.refresh, somePair(), later(T0, 1))).toBe(true);
      }
      // Alva also activated Alfa's service account of the client, whose token is the company's. Only the owner makes one until the activation does.
      const account = await addServiceAccount(owner, alfa.id, program.id);
      const service = await addCompatibleConsent(app, alfa.id, inAlfa, { actor: alva, kind: "user" }, { clientRowId: program.id, kind: "serviceAccount", serviceAccountId: account.id });
      await owner.query(
        `INSERT INTO access.compatible_access_tokens (token_hash, consent_id, compatible_client_id, scopes, created_at, expires_at)
         VALUES ($1, $2, $3, '{bookkeeping}', $4, $5)`,
        [tokenHash(), service.id, program.id, T0, later(T0, 60)],
      );
      // The login and profile rows of both.
      for (const [person, company] of [
        [alva, alfa],
        [bodil, gamma],
      ] as const) {
        await addPassword(owner, person);
        await addTotpSecret(owner, person, "active");
        await addTotpSecret(owner, person, "pending");
        await addTotpSecret(owner, person, "replaced");
        await anonymously(app, "SELECT access.remember_device($1, $2, $3)", [person, tokenHash(), T0]);
        await anonymously(app, "SELECT access.open_session($1, $2, 'password-email', 'totp', NULL, $3)", [tokenHash(), person, T0]);
        await anonymously(app, "SELECT access.open_challenge($1, $2, 'password-email', NULL, $3, $4)", [tokenHash(), person, T0, later(T0, 20)]);
        const address = (await owner.query<{ email: string }>("SELECT email FROM access.identities WHERE id = $1", [person])).rows[0]?.email;
        await anonymously(app, "SELECT * FROM access.issue_reset_token($1, $2, $3, $4)", [tokenHash(), address, T0, later(T0, 20)]);
        await owner.query("INSERT INTO access.recovery_codes (identity_id, code_hmac, key_id, created_at) VALUES ($1, $2, 1, $3)", [person, someHmac(), T0]);
        await asPerson(app, person, () => app.query("SELECT access.open_email_change($1, $2, 1, NULL, $3, $4)", [someEmail(), someHmac(), T0, later(T0, 20)]));
        for (const kind of ["password", "totp", "verification", "recovery"]) {
          await anonymously(app, "SELECT access.count_failure($1, $2, '1 hour', $3)", [person, kind, T0]);
        }
        // A count under the HMAC of an identifier form of the person, and one of no identity.
        await anonymously(app, "SELECT access.count_failure($1, 'password', '1 hour', $2, $3)", [`hmac:1:${randomBytes(32).toString("hex")}`, T0, person]);
        await anonymously(app, "SELECT access.count_failure($1, 'password', '1 hour', $2)", [`hmac:1:${randomBytes(32).toString("hex")}`, T0]);
        await asPerson(app, person, async () => {
          await app.query("INSERT INTO access.account_events (identity_id, kind, details) VALUES ($1, 'sign-in', '{\"ipAddress\": \"192.0.2.10\"}')", [person]);
          await app.query("INSERT INTO access.recent_companies (identity_id, chosen_company_id, chosen_at) VALUES ($1, $2, $3)", [person, company.id, T0]);
          await app.query(
            `INSERT INTO access.appearances (identity_id, style, base, accent, chart, mode, radius, menu, menu_accent, body, heading, density, row_tint, number_format, updated_at)
             VALUES ($1, 'nova', 'stone', 'blue', 'blue', 'dark', 'default', 'default', 'subtle', 'inter', 'inherit', 'compact', 'action', 'comma-point', $2)`,
            [person, T0],
          );
          await app.query(
            "INSERT INTO access.idempotency_keys (idempotency_key, operation_id, request_hash, response_status, response_body) VALUES ('k-1', 'logout', $1, 204, '{}')",
            [REQUEST_HASH],
          );
        });
        await inTransaction(app, { company: company.id, actor: person, kind: "user", channel: "rest" }, () =>
          app.query(
            "INSERT INTO access.idempotency_keys (idempotency_key, operation_id, request_hash, response_status, response_body) VALUES ('k-2', 'updateMyMembership', $1, 200, '{}')",
            [REQUEST_HASH],
          ),
        );
        // BankID on, a login that completed for the person, a verification, an OIDC link with its label, and a request to link one.
        const number = (await owner.query<{ number: string }>("SELECT personal_identity_number AS number FROM access.identities WHERE id = $1", [person])).rows[0]?.number;
        await owner.query("UPDATE access.identities SET bankid_enabled_at = $2 WHERE id = $1", [person, T0]);
        const [login] = await anonymously<{ id: string }>(app, "SELECT access.open_bankid_login($1, $2, NULL, 'other-device', NULL, NULL, $3, $4, $5, $6, $7) AS id", [
          tokenHash(),
          tokenHash(),
          randomUUID(),
          randomUUID(),
          sealedOf(66),
          T0,
          later(T0, 10),
        ]);
        await anonymously(app, "SELECT * FROM access.complete_bankid_login($1, $2, $3)", [login?.id, number, later(T0, 1)]);
        await asPerson(app, person, () =>
          app.query("SELECT access.open_bankid_verification($1, $2, 'other-device', NULL, NULL, 'unlinkOidc', $3, $4, $5, $6, $7, $8)", [tokenHash(), tokenHash(), someHmac(), randomUUID(), randomUUID(), sealedOf(66), T0, later(T0, 10)]),
        );
        await owner.query("INSERT INTO access.oidc_links (identity_id, provider, subject, account_label, linked_at) VALUES ($1, 'google', $2, $3, $4)", [
          person,
          randomUUID(),
          `${person === alva ? "alva" : "bodil"}.privat@example.com`,
          T0,
        ]);
        const [session] = await anonymously<{ id: string }>(app, "SELECT access.open_session($1, $2, 'bankid', NULL, NULL, $3) AS id", [tokenHash(), person, T0]);
        await asPerson(app, person, () =>
          app.query("SELECT access.open_oidc_link($1, $2, $3, 'apple', $4, $5, $6)", [tokenHash(), someNonce(), sealedOf(73), session?.id, T0, later(T0, 10)]),
        );
      }
      // Rows that name no identity stay: a BankID login order still pending, and a request to sign in with OIDC.
      await anonymously(app, "SELECT access.open_bankid_login($1, $2, NULL, 'other-device', NULL, NULL, $3, $4, $5, $6, $7)", [tokenHash(), tokenHash(), randomUUID(), randomUUID(), sealedOf(66), T0, later(T0, 10)]);
      await anonymously(app, "SELECT access.open_oidc_login($1, $2, $3, 'google', $4, NULL, NULL, $5, $6)", [tokenHash(), someNonce(), sealedOf(73), tokenHash(), T0, later(T0, 10)]);
      // Alva leaves Alfa and is removed from Beta; the server revokes her token and consent when she goes, which this test leaves as they are.
      await leave(alfa, inAlfa, alva);
      await changeMembership(app, beta, inBeta, "status = 'removed'");
      const before = await everyRow(db);
      await deleteAsPerson(app, alva);
      const after = await everyRow(db);
      const changed = changes(before, after);
      const ofAlva = (column: string) => (row: Record<string, unknown>) => row[column] === alva;
      const erased: Readonly<Record<string, (row: Record<string, unknown>) => boolean>> = {
        "access.password_credentials": ofAlva("identity_id"),
        "access.totp_secrets": ofAlva("identity_id"),
        "access.known_devices": ofAlva("identity_id"),
        "access.sessions": ofAlva("identity_id"),
        "access.login_challenges": ofAlva("identity_id"),
        "access.reset_tokens": ofAlva("identity_id"),
        "access.recovery_codes": ofAlva("identity_id"),
        "access.email_changes": ofAlva("identity_id"),
        "access.attempt_counters": (row) => row["subject"] === alva || row["identity_id"] === alva,
        "access.account_events": ofAlva("identity_id"),
        "access.recent_companies": ofAlva("identity_id"),
        "access.appearances": ofAlva("identity_id"),
        "access.idempotency_keys": ofAlva("actor_id"),
        "access.membership_contacts": (row) => row["membership_id"] === inAlfa || row["membership_id"] === inBeta,
        "access.oidc_links": ofAlva("identity_id"),
        "access.oidc_requests": ofAlva("identity_id"),
        "access.bankid_orders": ofAlva("identity_id"),
      };
      const revoked = {
        "access.oauth_access_tokens": 1,
        "access.oauth_refresh_tokens": 1,
        "access.compatible_access_tokens": 2,
        "access.compatible_refresh_tokens": 2,
      };
      expect(Object.keys(changed).sort()).toEqual([...Object.keys(erased), "access.identities", ...Object.keys(revoked)].sort());
      for (const [table, isAlvas] of Object.entries(erased)) {
        const change = changed[table];
        expect(change?.added, table).toEqual([]);
        // Each table loses exactly Alva's rows, all of them: none of hers is left, and no one else's went.
        const wereAlvas = (before.get(table) ?? []).map((row) => JSON.parse(row) as Record<string, unknown>).filter(isAlvas);
        expect(wereAlvas.length, table).toBeGreaterThan(0);
        expect(change?.removed, table).toEqual(wereAlvas);
      }
      expect(changed["access.attempt_counters"]?.removed).toHaveLength(5);
      expect(changed["access.idempotency_keys"]?.removed).toHaveLength(2);
      expect(changed["access.sessions"]?.removed).toHaveLength(2);
      // Her login order that completed, and her verification; the order that names no one stays.
      expect(changed["access.bankid_orders"]?.removed.map((row) => row["purpose"]).sort()).toEqual(["login", "verification"]);
      expect(changed["access.oidc_requests"]?.removed.map((row) => row["purpose"])).toEqual(["link"]);
      expect(changed["access.oidc_links"]?.removed.map((row) => row["account_label"])).toEqual(["alva.privat@example.com"]);
      // The identity keeps its id, its name and when it was made, and holds no e-mail address, personnummer or mobile number, and BankID is off.
      const identity = changed["access.identities"];
      expect(identity?.removed).toHaveLength(1);
      expect(identity?.removed[0]?.["bankid_enabled_at"]).toEqual(expect.any(String));
      expect(identity?.added).toEqual([
        {
          ...identity?.removed[0],
          email: null,
          personal_identity_number: null,
          mobile: null,
          bankid_enabled_at: null,
          status: "deleted",
          deleted_at: expect.any(String) as unknown,
        },
      ]);
      // Every access and refresh token of Alva's consents is revoked, an MCP client's and a compatible client's, a used refresh token too, and nothing else of them changes.
      for (const [table, count] of Object.entries(revoked)) {
        const change = changed[table];
        expect(change?.removed, table).toHaveLength(count);
        expect(change?.removed.map((row) => row["revoked_at"]), table).toEqual(Array.from({ length: count }, () => null));
        const byId = (one: Record<string, unknown>, other: Record<string, unknown>): number => String(one["id"]).localeCompare(String(other["id"]));
        expect(change?.added.toSorted(byId), table).toEqual(change?.removed.toSorted(byId).map((row) => ({ ...row, revoked_at: expect.any(String) as unknown })));
      }
      const consents = await owner.query<{ identity_id: string; kind: string }>(
        `SELECT k.identity_id, 'mcp' AS kind FROM access.oauth_access_tokens AS t JOIN access.consents AS k ON k.id = t.consent_id WHERE t.revoked_at IS NOT NULL
         UNION
         SELECT k.identity_id, k.kind FROM access.compatible_access_tokens AS t JOIN access.compatible_consents AS k ON k.id = t.consent_id WHERE t.revoked_at IS NOT NULL
         ORDER BY kind`,
      );
      expect(consents.rows).toEqual([
        { identity_id: alva, kind: "mcp" },
        { identity_id: alva, kind: "user" },
      ]);
    });

    it("never waits for a row that another transaction holds: erases the rest, and leaves that row to the purge", async () => {
      const person = await addIdentity(owner, { name: "Unni Berg" });
      await anonymously(app, "SELECT access.count_failure($1, 'password', '1 hour', $2)", [person, T0]);
      await anonymously(app, "SELECT access.open_session($1, $2, 'password-email', 'totp', NULL, $3)", [tokenHash(), person, T0]);
      await asPerson(app, person, () => app.query("INSERT INTO access.account_events (identity_id, kind) VALUES ($1, 'logout')", [person]));
      const held = async (): Promise<{ counters: number; sessions: number; events: number }> =>
        (
          await owner.query<{ counters: number; sessions: number; events: number }>(
            `SELECT (SELECT count(*)::int FROM access.attempt_counters WHERE subject = $1::text) AS counters,
               (SELECT count(*)::int FROM access.sessions WHERE identity_id = $1::uuid) AS sessions,
               (SELECT count(*)::int FROM access.account_events WHERE identity_id = $1::uuid) AS events`,
            [person],
          )
        ).rows[0] ?? { counters: -1, sessions: -1, events: -1 };
      // A transaction in flight holds the person's counter, as a sign-in step does; the deletion would fail on its lock timeout if it
      // waited for it.
      await owner.query("BEGIN");
      try {
        await owner.query("SELECT 1 FROM access.attempt_counters WHERE subject = $1::text FOR UPDATE", [person]);
        await inTransaction(app, { actor: person, kind: "user", channel: "rest" }, async () => {
          await app.query("SET LOCAL lock_timeout = '5s'");
          await app.query(DELETE_IDENTITY, [person]);
        });
      } finally {
        await owner.query("COMMIT");
      }
      expect(await identityOf(person)).toMatchObject({ status: "deleted" });
      expect(await held()).toEqual({ counters: 1, sessions: 0, events: 0 });
      // The purge erases what the deletion left: here the counter, whose hour has not passed.
      await inTransaction(app, { channel: "rest" }, () => app.query("SELECT access.purge_expired($1)", [T0]));
      expect(await held()).toEqual({ counters: 0, sessions: 0, events: 0 });
    });

    // A row that the deletion skips can point to a row that it erases: a
    // session to its known device (ON DELETE SET NULL), and an e-mail change
    // to the recovery code it waits on (ON DELETE CASCADE). Erasing the row
    // pointed to would change the held row, and wait for it. A logout holds
    // its session and then waits for the identity's row, which the deletion
    // holds, so that wait would close a circle (40P01). The deletion leaves
    // such a row, and what it points to, to the purge.
    for (const held of ["a session, and its known device", "an e-mail change, and its recovery code"] as const) {
      it(`never waits for ${held}, which another transaction holds: leaves both to the purge`, async () => {
        const person = await addIdentity(owner, { name: "Ylva Dahl" });
        const [device] = await anonymously<{ id: string }>(app, "SELECT access.remember_device($1, $2, $3) AS id", [person, tokenHash(), T0]);
        const [session] = await anonymously<{ id: string }>(app, "SELECT access.open_session($1, $2, 'password-email', 'totp', $3, $4) AS id", [
          tokenHash(),
          person,
          device?.id,
          T0,
        ]);
        const code = await owner.query<{ id: string }>("INSERT INTO access.recovery_codes (identity_id, code_hmac, key_id, created_at) VALUES ($1, $2, 1, $3) RETURNING id", [
          person,
          someHmac(),
          T0,
        ]);
        const change = await asPerson(app, person, () =>
          app.query<{ id: string }>("SELECT access.open_email_change($1, $2, 1, $3, $4, $5) AS id", [someEmail(), someHmac(), code.rows[0]?.id, T0, later(T0, 20)]),
        );
        const rows = async (): Promise<Record<string, number>> =>
          (
            await owner.query<Record<string, number>>(
              `SELECT (SELECT count(*)::int FROM access.sessions WHERE identity_id = $1) AS sessions,
                 (SELECT count(*)::int FROM access.known_devices WHERE identity_id = $1) AS devices,
                 (SELECT count(*)::int FROM access.email_changes WHERE identity_id = $1) AS changes,
                 (SELECT count(*)::int FROM access.recovery_codes WHERE identity_id = $1) AS codes`,
              [person],
            )
          ).rows[0] ?? {};
        const holder = await db.admin();
        try {
          await holder.query("BEGIN");
          if (held === "a session, and its known device") {
            await holder.query("SELECT 1 FROM access.sessions WHERE id = $1 FOR UPDATE", [session?.id]);
          } else {
            await holder.query("SELECT 1 FROM access.email_changes WHERE id = $1 FOR UPDATE", [change.rows[0]?.id]);
          }
          // The deletion would fail on its lock timeout if it waited for the held row.
          await inTransaction(app, { actor: person, kind: "user", channel: "rest" }, async () => {
            await app.query("SET LOCAL lock_timeout = '2s'");
            await app.query(DELETE_IDENTITY, [person]);
          });
        } finally {
          await holder.query("COMMIT");
          await holder.end();
        }
        expect(await identityOf(person)).toMatchObject({ status: "deleted" });
        expect(await rows()).toEqual(
          held === "a session, and its known device" ? { sessions: 1, devices: 1, changes: 0, codes: 0 } : { sessions: 0, devices: 0, changes: 1, codes: 1 },
        );
        await inTransaction(app, { channel: "rest" }, () => app.query("SELECT access.purge_expired($1)", [T0]));
        expect(await rows()).toEqual({ sessions: 0, devices: 0, changes: 0, codes: 0 });
      });
    }

    // The rows of BankID and OIDC name a session or an authorization request
    // by a plain id, with no foreign key (0013). So the deletion erases a
    // session that a held link request names, and the purge an authorization
    // request that a held BankID order or login challenge names, with no
    // wait; each held row stays until the purge's next run.
    it("never waits for a request to link an OIDC account that another transaction holds: erases the session it names, and leaves it to the purge", async () => {
      const person = await addIdentity(owner, { name: "Åke Nord" });
      const [session] = await anonymously<{ id: string }>(app, "SELECT access.open_session($1, $2, 'password-email', 'totp', NULL, $3) AS id", [tokenHash(), person, T0]);
      const request = await asPerson(app, person, () =>
        app.query<{ id: string }>("SELECT access.open_oidc_link($1, $2, $3, 'google', $4, $5, $6) AS id", [tokenHash(), someNonce(), sealedOf(73), session?.id, T0, later(T0, 10)]),
      );
      const rows = async (): Promise<Record<string, number>> =>
        (
          await owner.query<Record<string, number>>(
            `SELECT (SELECT count(*)::int FROM access.sessions WHERE identity_id = $1) AS sessions,
               (SELECT count(*)::int FROM access.oidc_requests WHERE identity_id = $1) AS requests`,
            [person],
          )
        ).rows[0] ?? {};
      const holder = await db.admin();
      try {
        await holder.query("BEGIN");
        await holder.query("SELECT 1 FROM access.oidc_requests WHERE id = $1 FOR UPDATE", [request.rows[0]?.id]);
        await inTransaction(app, { actor: person, kind: "user", channel: "rest" }, async () => {
          await app.query("SET LOCAL lock_timeout = '2s'");
          await app.query(DELETE_IDENTITY, [person]);
        });
      } finally {
        await holder.query("COMMIT");
        await holder.end();
      }
      expect(await identityOf(person)).toMatchObject({ status: "deleted" });
      expect(await rows()).toEqual({ sessions: 0, requests: 1 });
      await inTransaction(app, { channel: "rest" }, () => app.query("SELECT access.purge_expired($1)", [T0]));
      expect(await rows()).toEqual({ sessions: 0, requests: 0 });
    });

    it("never waits for a BankID order or a login challenge that another transaction holds and that names an authorization request: the purge erases the request with no wait, and then them", async () => {
      const person = await addIdentity(owner, { name: "Bror Viklund", personalIdentityNumber: PERSONAL_IDENTITY_NUMBERS[2] });
      await owner.query("UPDATE access.identities SET bankid_enabled_at = $2 WHERE id = $1", [person, T0]);
      const client = await registerClient(app, { at: T0 });
      const request = await openRequest(app, client.id, { at: T0 });
      const [order] = await anonymously<{ id: string }>(app, "SELECT access.open_bankid_login($1, $2, $3, 'other-device', NULL, NULL, $4, $5, $6, $7, $8) AS id", [
        tokenHash(),
        request.binding,
        request.id,
        randomUUID(),
        randomUUID(),
        sealedOf(66),
        T0,
        later(T0, 15),
      ]);
      await anonymously(app, "SELECT * FROM access.complete_bankid_login($1, $2, $3)", [order?.id, PERSONAL_IDENTITY_NUMBERS[2], later(T0, 1)]);
      const [challenge] = await anonymously<{ id: string }>(app, "SELECT access.open_challenge($1, $2, 'password-personnummer', NULL, $3, $4, $5) AS id", [
        tokenHash(),
        person,
        T0,
        later(T0, 20),
        request.id,
      ]);
      const rows = async (): Promise<Record<string, number>> =>
        (
          await owner.query<Record<string, number>>(
            `SELECT (SELECT count(*)::int FROM access.bankid_orders WHERE id = $1) AS orders,
               (SELECT count(*)::int FROM access.login_challenges WHERE id = $2) AS challenges,
               (SELECT count(*)::int FROM access.oauth_requests WHERE id = $3) AS requests`,
            [order?.id, challenge?.id, request.id],
          )
        ).rows[0] ?? {};
      const purge = (at: Date): Promise<unknown> =>
        inTransaction(app, { channel: "rest" }, async () => {
          await app.query("SET LOCAL lock_timeout = '2s'");
          await app.query("SELECT access.purge_expired($1)", [at]);
        });
      const holder = await db.admin();
      try {
        await holder.query("BEGIN");
        await holder.query("SELECT 1 FROM access.bankid_orders WHERE id = $1 FOR UPDATE", [order?.id]);
        await holder.query("SELECT 1 FROM access.login_challenges WHERE id = $1 FOR UPDATE", [challenge?.id]);
        // The deletion and the purge would each fail on its lock timeout if it waited for a held row.
        await inTransaction(app, { actor: person, kind: "user", channel: "rest" }, async () => {
          await app.query("SET LOCAL lock_timeout = '2s'");
          await app.query(DELETE_IDENTITY, [person]);
        });
        expect(await rows()).toEqual({ orders: 1, challenges: 1, requests: 1 });
        await purge(later(T0, 10));
        expect(await rows()).toEqual({ orders: 1, challenges: 1, requests: 0 });
      } finally {
        await holder.query("COMMIT");
        await holder.end();
      }
      await purge(later(T0, 10));
      expect(await rows()).toEqual({ orders: 0, challenges: 0, requests: 0 });
    });

    it("waits for a work contact that another transaction holds, and then erases it: the purge never would", async () => {
      const person = await addIdentity(owner, { name: "Vera Strand" });
      const membership = await addMembership(app, owner, alfa, { user: person });
      await asMember(app, alfa.id, alfa.asOwner, "INSERT INTO access.membership_contacts (contact_company_id, membership_id, work_email, work_phone) VALUES ($1, $2, $3, '070-174 06 10')", [
        alfa.id,
        membership,
        "vera.arbete@example.com",
      ]);
      await leave(alfa, membership, person);
      // Another transaction holds the left membership's contacts; no server path does, so the deletion may wait for it.
      const holder = await db.admin();
      try {
        await holder.query("BEGIN");
        await holder.query("SELECT 1 FROM access.membership_contacts WHERE membership_id = $1 FOR UPDATE", [membership]);
        const pid = await backendPid(first);
        const deleting = inTransaction(first, { actor: person, kind: "user", channel: "rest" }, async () => {
          await first.query("SET LOCAL lock_timeout = '20s'");
          await first.query(DELETE_IDENTITY, [person]);
        });
        const waited = await Promise.race([untilWaitingForLock(app, pid).then(() => "waited", () => "never"), deleting.then(() => "done")]);
        await holder.query("COMMIT");
        await deleting;
        expect(waited).toBe("waited");
        expect(await identityOf(person)).toMatchObject({ status: "deleted" });
        const left = await holder.query<{ count: number }>("SELECT count(*)::int AS count FROM access.membership_contacts WHERE membership_id = $1", [membership]);
        expect(left.rows).toEqual([{ count: 0 }]);
      } finally {
        await holder.end();
      }
    });

    it("erases the attempt counts and Kontoaktivitet of an identity that a setup link replaced, and its other login rows", async () => {
      const install = await freshDatabase();
      try {
        const installApp = await install.connect("app");
        const installOwner = await install.connect("owner");
        const end = later(T0, 28 * 24 * 60);
        const firstLink = tokenHash();
        await anonymously(installApp, "SELECT access.create_setup_token($1, $2, $3)", [firstLink, T0, end]);
        const unfinished = randomUUID();
        await anonymously(installApp, "SELECT access.complete_setup($1, $2, $3, 'Alva', 'Berg', $4, $5, $6, $7)", [
          firstLink,
          T0,
          unfinished,
          someEmail(),
          phcString(),
          randomUUID(),
          sealedSecret(),
        ]);
        // Failed sign-ins of the unfinished identity, with their counts and Kontoaktivitet, and a device it was seen on.
        await anonymously(installApp, "SELECT access.count_failure($1, 'password', '1 hour', $2)", [unfinished, T0]);
        await anonymously(installApp, "SELECT access.count_failure($1, 'password', '1 hour', $2, $3)", [`hmac:1:${randomBytes(32).toString("hex")}`, T0, unfinished]);
        await asPerson(installApp, unfinished, () =>
          installApp.query("INSERT INTO access.account_events (identity_id, kind, details) VALUES ($1, 'sign-in', '{\"outcome\": \"failed\", \"ipAddress\": \"192.0.2.10\"}')", [unfinished]),
        );
        await anonymously(installApp, "SELECT access.remember_device($1, $2, $3)", [unfinished, tokenHash(), T0]);
        const secondLink = tokenHash();
        await anonymously(installApp, "SELECT access.create_setup_token($1, $2, $3)", [secondLink, later(T0, 1), end]);
        const replacing = randomUUID();
        await anonymously(installApp, "SELECT access.complete_setup($1, $2, $3, 'Alva', 'Berg', $4, $5, $6, $7)", [
          secondLink,
          later(T0, 2),
          replacing,
          someEmail(),
          phcString(),
          randomUUID(),
          sealedSecret(),
        ]);
        const left = await installOwner.query<{ table: string; count: number }>(
          `SELECT 'counters' AS table, count(*)::int AS count FROM access.attempt_counters WHERE subject = $1 OR identity_id = $1::uuid
           UNION ALL SELECT 'events', count(*)::int FROM access.account_events WHERE identity_id = $1::uuid
           UNION ALL SELECT 'devices', count(*)::int FROM access.known_devices WHERE identity_id = $1::uuid
           UNION ALL SELECT 'passwords', count(*)::int FROM access.password_credentials WHERE identity_id = $1::uuid
           UNION ALL SELECT 'secrets', count(*)::int FROM access.totp_secrets WHERE identity_id = $1::uuid`,
          [unfinished],
        );
        expect(left.rows).toEqual([
          { table: "counters", count: 0 },
          { table: "events", count: 0 },
          { table: "devices", count: 0 },
          { table: "passwords", count: 0 },
          { table: "secrets", count: 0 },
        ]);
        const identities = await installOwner.query("SELECT id, status FROM access.identities ORDER BY status");
        expect(identities.rows).toEqual([
          { id: replacing, status: "active" },
          { id: unfinished, status: "deleted" },
        ]);
        await expectNoSecretsAtRest(install);
      } finally {
        await install.close();
      }
    });
  });
});

describe("migration 0012 on an install whose identities were deleted before it", () => {
  const databases: TestDatabase[] = [];

  afterEach(async () => {
    await Promise.all(databases.splice(0).map((database) => database.close()));
  });

  it("erases what a setup link left of the identity it replaced, and keeps the rows of the active identity", async () => {
    const database = await emptyDatabase();
    databases.push(database);
    const owner = await database.connect("owner");
    const before = readMigrations().filter((migration) => migration.name < "0012");
    expect(before.map((migration) => migration.name).at(-1)).toBe("0011_oauth.sql");
    await migrate(owner, before);
    const app = await database.connect("app");
    const end = later(T0, 28 * 24 * 60);
    const firstLink = tokenHash();
    await anonymously(app, "SELECT access.create_setup_token($1, $2, $3)", [firstLink, T0, end]);
    const replaced = randomUUID();
    await anonymously(app, "SELECT access.complete_setup($1, $2, $3, 'Alva Berg', $4, $5, $6, $7)", [firstLink, T0, replaced, someEmail(), phcString(), randomUUID(), sealedSecret()]);
    await anonymously(app, "SELECT access.count_failure($1, 'password', '1 hour', $2)", [replaced, T0]);
    await asPerson(app, replaced, () =>
      app.query("INSERT INTO access.account_events (identity_id, kind, details) VALUES ($1, 'sign-in', '{\"outcome\": \"failed\", \"ipAddress\": \"192.0.2.10\"}')", [replaced]),
    );
    const secondLink = tokenHash();
    await anonymously(app, "SELECT access.create_setup_token($1, $2, $3)", [secondLink, later(T0, 1), end]);
    const active = randomUUID();
    await anonymously(app, "SELECT access.complete_setup($1, $2, $3, 'Alva Berg', $4, $5, $6, $7)", [secondLink, later(T0, 2), active, someEmail(), phcString(), randomUUID(), sealedSecret()]);
    await anonymously(app, "SELECT access.count_failure($1, 'password', '1 hour', $2)", [active, later(T0, 3)]);
    await asPerson(app, active, () => app.query("INSERT INTO access.account_events (identity_id, kind, details) VALUES ($1, 'sign-in', '{}')", [active]));
    // Before 0012 the replaced identity keeps its counter and its event.
    const counts = async (): Promise<{ person: string; counters: number; events: number }[]> =>
      (
        await owner.query<{ person: string; counters: number; events: number }>(
          `SELECT i.id AS person,
             (SELECT count(*)::int FROM access.attempt_counters AS a WHERE a.subject = i.id::text) AS counters,
             (SELECT count(*)::int FROM access.account_events AS e WHERE e.identity_id = i.id) AS events
           FROM access.identities AS i ORDER BY i.status`,
        )
      ).rows;
    expect(await counts()).toEqual([
      { person: active, counters: 1, events: 1 },
      { person: replaced, counters: 1, events: 1 },
    ]);
    expect(await migrate(owner, readMigrations())).toContain("0012_profile.sql");
    expect(await tableGuardProblems(owner)).toEqual([]);
    expect(await counts()).toEqual([
      { person: active, counters: 1, events: 1 },
      { person: replaced, counters: 0, events: 0 },
    ]);
    await expectNoSecretsAtRest(database);
  });
});
