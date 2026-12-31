// SPDX-License-Identifier: AGPL-3.0-only

// The migrations of the compatible API's login on an install that is already
// in use (slice 2e, plan 2.11 and 2.21).
//
// - The compatible requests. Sign-ins may wait on the install when it is
//   upgraded: a login challenge, a BankID order and an OIDC request, each
//   serving an MCP client's request, a verification order and a link
//   request. Each keeps what it held and still gives its request; none
//   serves a compatible one. The behandlingshistorik is not touched.
// - The compatible tokens. Before it, nothing ended a person's consent when
//   the person's membership ended. The migration ends those, as the internal
//   system user, with their entries, and touches no other consent and no
//   history row.
// - The service accounts. Before it, an account did not hold its company's
//   number, and its code gave nothing. The migration gives each account the
//   number of its own company, touches nothing else, and what waited works:
//   a person's tokens, and a service account's code.
//
// The companies, the people and the programs are made up.

import { randomBytes, randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterEach, describe, expect, it } from "vitest";
import { addCompatibleClient, addCompatibleConsent, addServiceAccount } from "../../../../test/clients.ts";
import {
  activateServiceAccount,
  approveCompatible,
  compatibleAccessOf,
  compatibleCodeGrant,
  logInCompatible,
  redeemCompatibleCode,
  redeemCompatibleRefresh,
  somePair,
} from "../../../../test/compatible-login.ts";
import { emptyDatabase, type TestDatabase } from "../../../../test/database.ts";
import { addIdentity, anonymously, later, tokenHash } from "../../../../test/identities.ts";
import { aCompany, addMembership, asMember, changeMembership, type Company } from "../../../../test/memberships.ts";
import { openRequest, registerClient } from "../../../../test/oauth.ts";
import { migrate, readMigrations } from "../../../db/migrate.ts";
import { tableGuardProblems } from "../../../db/table-guard.ts";

/** The server's clock when the rows are made. */
const T0 = new Date("2090-03-15T10:00:00.000Z");

/** A made-up sealed value of `length` bytes in the sealed form: version 1, key id 1, then the rest. */
const sealedOf = (length: number): Buffer => Buffer.concat([Buffer.from([1, 1]), randomBytes(length - 2)]);

/** The three tables of the sign-ins that may serve a request. */
const SIGN_IN_TABLES = ["access.login_challenges", "access.bankid_orders", "access.oidc_requests"] as const;

/** The rows of `table`, as JSON, in the order of their ids. */
async function rowsOf(superuser: Client, table: string): Promise<Record<string, unknown>[]> {
  return (await superuser.query<{ row: Record<string, unknown> }>(`SELECT pg_catalog.to_jsonb(t) AS row FROM ${table} AS t ORDER BY t.id`)).rows.map((found) => found.row);
}

/** The test databases of this file, which each test closes. */
const databases: TestDatabase[] = [];

afterEach(async () => {
  await Promise.all(databases.splice(0).map((db) => db.close()));
});

/** An install in use: its connections, and its upgrade to the last migration. */
interface Install {
  readonly owner: Client;
  readonly app: Client;
  readonly superuser: Client;
  /** Runs the migrations that wait, and gives their names. */
  readonly upgrade: () => Promise<string[]>;
  /** The names of the migrations that wait. */
  readonly added: string[];
}

/** An install migrated to just before the migration whose name ends with `name`. */
async function anInstallBefore(name: string): Promise<Install> {
  const db = await emptyDatabase();
  databases.push(db);
  const owner = await db.connect("owner");
  const all = readMigrations();
  const place = all.findIndex((migration) => migration.name.endsWith(name));
  expect(place).toBeGreaterThan(0);
  await migrate(owner, all.slice(0, place));
  return { owner, app: await db.connect("app"), superuser: await db.admin(), upgrade: () => migrate(owner, all), added: all.slice(place).map((migration) => migration.name) };
}

describe("the migration of the compatible requests on an install in use", () => {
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
    const waiting = async (): Promise<Record<string, unknown>[][]> => {
      const found: Record<string, unknown>[][] = [];
      for (const table of SIGN_IN_TABLES) {
        found.push(await rowsOf(superuser, table));
      }
      return found;
    };
    const before = await waiting();
    expect(before.map((rows) => rows.length)).toEqual([1, 2, 2]);
    const history = await rowsOf(superuser, "audit.history");
    expect(history.length).toBeGreaterThan(0);

    expect(await migrate(owner, all)).toEqual(all.slice(place).map((migration) => migration.name));
    expect(await tableGuardProblems(owner)).toEqual([]);
    // A later migration keeps the device that a linked account's sign-in started on: a hash that no cookie has for the one that waits, and none for the link.
    const deviceOf = (row: Record<string, unknown>): unknown => (row["purpose"] === "login" ? (expect.stringMatching(/^\\x[0-9a-f]{64}$/) as unknown) : null);
    const [challenges = [], orders = [], requests = []] = before;
    expect(await waiting()).toEqual([
      challenges.map((row) => ({ ...row, compatible_request_id: null })),
      orders.map((row) => ({ ...row, compatible_request_id: null })),
      requests.map((row) => ({ ...row, compatible_request_id: null, device_hash: deviceOf(row) })),
    ]);
    expect(await rowsOf(superuser, "audit.history")).toEqual(history);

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

describe("the migration of the compatible tokens on an install in use", () => {
  const anInstall = (): Promise<Install> => anInstallBefore("_compatible_tokens.sql");

  /** A person who gives a consent of a client in a company, and then what becomes of the membership. */
  interface Case {
    readonly name: string;
    /** What happens to the membership `id` of `company`, whose person is `person`, after the consent. */
    readonly then: (scene: { app: Client; owner: Client; company: Company; id: string; person: string }) => Promise<unknown>;
    /** Whether the migration ends the consent. */
    readonly ends: boolean;
  }

  const DISCONNECT = "status = 'invited', user_id = NULL";
  const accept = (app: Client, company: Company, id: string, person: string): Promise<unknown> =>
    changeMembership(app, company, id, "status = 'active', user_id = $2", [person], { actor: person, kind: "user" });

  const CASES: readonly Case[] = [
    { name: "an active member", then: () => Promise.resolve(), ends: false },
    { name: "an inactive member", then: ({ app, company, id }) => changeMembership(app, company, id, "status = 'inactive'"), ends: false },
    {
      name: "a member who was deactivated and activated again",
      then: async ({ app, company, id }) => {
        await changeMembership(app, company, id, "status = 'inactive'");
        await changeMembership(app, company, id, "status = 'active'");
      },
      ends: false,
    },
    { name: "a removed member", then: ({ app, company, id }) => changeMembership(app, company, id, "status = 'removed'"), ends: true },
    { name: "a member who left", then: ({ app, company, id, person }) => changeMembership(app, company, id, "status = 'left'", [], { actor: person, kind: "user" }), ends: true },
    { name: "a disconnected member", then: ({ app, company, id }) => changeMembership(app, company, id, DISCONNECT), ends: true },
    {
      name: "a disconnected member who accepted the new invitation",
      then: async ({ app, company, id, person }) => {
        await changeMembership(app, company, id, DISCONNECT);
        await accept(app, company, id, person);
      },
      ends: true,
    },
    {
      name: "a disconnected member whose new invitation another person accepted",
      then: async ({ app, owner, company, id }) => {
        await changeMembership(app, company, id, DISCONNECT);
        await accept(app, company, id, await addIdentity(owner, { name: "Nils Dahl" }));
      },
      ends: true,
    },
  ];

  it("ends each live consent of a person whose membership ended, as the internal system user, with its entries, and no other consent, and changes no history row", async () => {
    const { owner, app, superuser, upgrade, added } = await anInstall();
    const alfa = await aCompany(app, "Testbolaget Alfa AB");
    const beta = await aCompany(app, "Testbolaget Beta AB");
    const program = (await addCompatibleClient(app, alfa.id, alfa.asOwner, { name: "Lönesystemet" }, T0)).row;
    const gone = (await addCompatibleClient(app, alfa.id, alfa.asOwner, { name: "Kassasystemet" }, T0)).row;
    /** The consents that the migration ends, and those it leaves, by what tells them. */
    const [ended, kept] = [new Map<string, { company: string; person: string; client: string }>(), new Map<string, string>()];

    for (const company of [alfa, beta]) {
      for (const each of CASES) {
        const person = await addIdentity(owner, { name: "Gunnar Holm" });
        const id = await addMembership(app, owner, company, { user: person });
        const who = { actor: person, kind: "user" } as const;
        const consent = await addCompatibleConsent(app, company.id, id, who, { clientRowId: program.id });
        // A consent of a client that is deleted, which its deletion ended, keeps its row as it is.
        kept.set((await addCompatibleConsent(app, company.id, id, who, { clientRowId: gone.id })).id, `${each.name}, of a deleted client`);
        await each.then({ app, owner, company, id, person });
        if (each.ends) {
          ended.set(consent.id, { company: company.id, person, client: program.client_id });
        } else {
          kept.set(consent.id, each.name);
        }
      }
    }
    // A consent given after the member was disconnected and came back; one that was replaced, and the one that replaced it; and one revoked.
    const back = await addIdentity(owner, { name: "Hedda Sjö" });
    const asBack = { actor: back, kind: "user" } as const;
    const backIn = await addMembership(app, owner, beta, { user: back });
    await changeMembership(app, beta, backIn, DISCONNECT);
    await accept(app, beta, backIn, back);
    kept.set((await addCompatibleConsent(app, beta.id, backIn, asBack, { clientRowId: program.id })).id, "replaced");
    kept.set((await addCompatibleConsent(app, beta.id, backIn, asBack, { clientRowId: program.id })).id, "given after the member came back");
    const leaver = await addIdentity(owner, { name: "Ivar Ek" });
    const leaverIn = await addMembership(app, owner, beta, { user: leaver });
    const revoked = await addCompatibleConsent(app, beta.id, leaverIn, { actor: leaver, kind: "user" }, { clientRowId: program.id });
    await asMember(app, beta.id, beta.asOwner, "UPDATE access.compatible_consents SET revoked_at = $2 WHERE id = $1", [revoked.id, T0]);
    kept.set(revoked.id, "revoked before the member was removed");
    // The company's service account outlives the member who activated it.
    const account = await addServiceAccount(owner, beta.id, program.id);
    kept.set(
      (await addCompatibleConsent(app, beta.id, leaverIn, { actor: leaver, kind: "user" }, { clientRowId: program.id, kind: "serviceAccount", serviceAccountId: account.id })).id,
      "a service account's",
    );
    await changeMembership(app, beta, leaverIn, "status = 'removed'");
    await asMember(app, alfa.id, alfa.asOwner, "UPDATE access.compatible_clients SET deleted_at = $2 WHERE id = $1", [gone.id, later(T0, 1)]);
    // A code that waits, and its consent.
    const waiting = await approveCompatible(app, program.id, { company: alfa.id, membership: alfa.membership, who: alfa.asOwner });
    kept.set(waiting.consent, "with a code that waits");

    const before = {
      consents: await rowsOf(superuser, "access.compatible_consents"),
      codes: await rowsOf(superuser, "access.compatible_codes"),
      requests: await rowsOf(superuser, "access.compatible_requests"),
      history: await rowsOf(superuser, "audit.history"),
      events: await rowsOf(superuser, "access.events"),
      account: await rowsOf(superuser, "access.account_events"),
    };
    expect(before.consents).toHaveLength(ended.size + kept.size);
    expect(ended.size).toBe(10);
    expect(await upgrade()).toEqual(added);
    expect(await tableGuardProblems(owner)).toEqual([]);

    // The consents: each one that is not ended keeps every value, and names no replacement; each ended one is revoked by the one system user.
    const after = await rowsOf(superuser, "access.compatible_consents");
    const system = after.find((row) => ended.has(String(row["id"])))?.["revoked_by"];
    expect(system).toMatch(/^[0-9a-f-]{36}$/);
    expect(after).toEqual(
      before.consents.map((row) => ({
        ...row,
        replaced_by: null,
        ...(ended.has(String(row["id"])) ? { revoked_at: expect.stringMatching(/^2/) as unknown, revoked_by: system } : {}),
      })),
    );
    expect(before.consents.filter((row) => ended.has(String(row["id"]))).map((row) => row["revoked_at"])).toEqual(Array.from({ length: 10 }, () => null));
    expect((await superuser.query("SELECT FROM access.identities WHERE id = $1", [system])).rowCount).toBe(0);
    expect(await rowsOf(superuser, "access.compatible_codes")).toEqual(before.codes);
    expect(await rowsOf(superuser, "access.compatible_requests")).toEqual(before.requests);

    // The behandlingshistorik keeps every row, and gets one entry for each, in the consent's company, by the system user through nothing.
    const history = await rowsOf(superuser, "audit.history");
    expect(history.slice(0, before.history.length)).toEqual(before.history);
    const written = history.slice(before.history.length);
    expect(written).toHaveLength(10);
    const consentOf = (row: Record<string, unknown>): string => (row["new_values"] as { details: { consentId: string } }).details.consentId;
    expect(new Set(written.map(consentOf))).toEqual(new Set(ended.keys()));
    for (const row of written) {
      const consent = ended.get(consentOf(row));
      expect(row).toMatchObject({
        company_id: consent?.company,
        table_name: "access.events",
        operation: "INSERT",
        actor_id: system,
        actor_kind: "system",
        channel: null,
        via_kind: null,
        via_id: null,
        new_values: { heading: "client-consent-revoked", program: "users", subject_id: consent?.person, details: { kind: "user", clientId: consent?.client, clientName: "Lönesystemet" } },
      });
    }
    expect((await rowsOf(superuser, "access.events")).length).toBe(before.events.length + 10);
    // Each person's Kontoaktivitet says that it ended, and never, afterwards, that it was given.
    const earlier = new Set(before.account.map((row) => row["id"]));
    const account_ = (await rowsOf(superuser, "access.account_events")).filter((row) => !earlier.has(row["id"]));
    expect(account_.map((row) => [row["identity_id"], row["kind"], (row["details"] as { consentId: string }).consentId]).sort()).toEqual(
      [...ended].map(([id, consent]) => [consent.person, "consent-revoked", id]).sort(),
    );
    // The code that waited is redeemed after the upgrade.
    expect(await compatibleCodeGrant(app, program.id, waiting.code, T0)).toMatchObject([{ identity_id: alfa.owner, used: false }]);
  });

  it("changes nothing on an install where no consent is left over", async () => {
    const { app, superuser, upgrade, added } = await anInstall();
    const company = await aCompany(app, "Testbolaget Alfa AB");
    const program = (await addCompatibleClient(app, company.id, company.asOwner, {}, T0)).row;
    await addCompatibleConsent(app, company.id, company.membership, company.asOwner, { clientRowId: program.id });
    const before = [await rowsOf(superuser, "audit.history"), await rowsOf(superuser, "access.events"), await rowsOf(superuser, "access.account_events")];
    expect(await upgrade()).toEqual(added);
    expect([await rowsOf(superuser, "audit.history"), await rowsOf(superuser, "access.events"), await rowsOf(superuser, "access.account_events")]).toEqual(before);
  });
});

describe("the migration of the service accounts on an install in use", () => {
  /** The tables that the migration leaves as they are. */
  const KEPT = [
    "access.compatible_clients",
    "access.compatible_requests",
    "access.compatible_consents",
    "access.compatible_codes",
    "access.compatible_access_tokens",
    "access.compatible_refresh_tokens",
    "access.events",
    "access.account_events",
    "audit.history",
  ] as const;

  it("gives each account the number of its own company, changes no other row and no history, and keeps the consents, the codes and the tokens at work", async () => {
    const { owner, app, superuser, upgrade, added } = await anInstallBefore("_service_accounts.sql");
    const alfa = await aCompany(app, "Testbolaget Alfa AB");
    const beta = await aCompany(app, "Testbolaget Beta AB");
    const gamma = await aCompany(app, "Testbolaget Gamma AB");
    const program = (await addCompatibleClient(app, alfa.id, alfa.asOwner, { name: "Lönesystemet" }, T0)).row;
    const other = (await addCompatibleClient(app, beta.id, beta.asOwner, { name: "Kassasystemet" }, T0)).row;
    const numbers = new Map<string, number>();
    const inBeta = await addServiceAccount(owner, beta.id, program.id);
    numbers.set(inBeta.id, beta.row.database_number);
    numbers.set((await addServiceAccount(owner, alfa.id, program.id)).id, alfa.row.database_number);
    numbers.set((await addServiceAccount(owner, beta.id, other.id)).id, beta.row.database_number);
    // Alfa's owner logged the program in, and Beta's activated its service account there, whose code waits.
    const person = await logInCompatible(app, program.id, { company: alfa.id, membership: alfa.membership, who: alfa.asOwner });
    const service = await approveCompatible(app, program.id, { company: beta.id, membership: beta.membership, who: beta.asOwner, serviceAccount: inBeta.id });
    expect(await compatibleCodeGrant(app, program.id, service.code)).toEqual([]);

    const accounts = await rowsOf(superuser, "access.service_accounts");
    expect(accounts).toHaveLength(3);
    const kept = async (): Promise<Record<string, unknown>[][]> => {
      const found: Record<string, unknown>[][] = [];
      for (const table of KEPT) {
        found.push(await rowsOf(superuser, table));
      }
      return found;
    };
    const before = await kept();
    expect(before.map((rows) => rows.length > 0)).toEqual(KEPT.map(() => true));

    expect(await upgrade()).toEqual(added);
    expect(await tableGuardProblems(owner)).toEqual([]);
    expect(await rowsOf(superuser, "access.service_accounts")).toEqual(accounts.map((row) => ({ ...row, database_number: numbers.get(String(row["id"])) })));
    expect(await kept()).toEqual(before);

    // The person's tokens go on, and the service account's code gives tokens now.
    expect(await compatibleAccessOf(app, person.pair.access)).toMatchObject([{ kind: "user", identity_id: alfa.owner, service_account_id: null }]);
    expect(await redeemCompatibleRefresh(app, program.id, person.pair.refresh)).toBe(true);
    expect(await compatibleCodeGrant(app, program.id, service.code)).toMatchObject([
      { kind: "serviceAccount", identity_id: null, user_number: inBeta.number, database_number: beta.row.database_number, used: false },
    ]);
    const pair = somePair();
    expect(await redeemCompatibleCode(app, program.id, service.code, pair)).toBe("issued");
    expect(await compatibleAccessOf(app, pair.access)).toMatchObject([{ kind: "serviceAccount", service_account_id: inBeta.id, consent_id: service.consent }]);
    // An activation after the upgrade finds the account that is there, and makes one where there is none.
    expect(await activateServiceAccount(app, program.id, { company: beta.id, membership: beta.membership, who: beta.asOwner })).toBe(inBeta.id);
    const made = await activateServiceAccount(app, program.id, { company: gamma.id, membership: gamma.membership, who: gamma.asOwner });
    expect((await owner.query("SELECT database_number FROM access.service_accounts WHERE id = $1", [made])).rows).toEqual([{ database_number: gamma.row.database_number }]);
  });

  it("changes nothing on an install that has none, and leaves no company set on the connection", async () => {
    const { owner, app, superuser, upgrade, added } = await anInstallBefore("_service_accounts.sql");
    await aCompany(app, "Testbolaget Alfa AB");
    const history = await rowsOf(superuser, "audit.history");
    expect(await upgrade()).toEqual(added);
    expect(await rowsOf(superuser, "audit.history")).toEqual(history);
    expect(await rowsOf(superuser, "access.service_accounts")).toEqual([]);
    expect((await owner.query("SELECT COALESCE(pg_catalog.current_setting('nortfox.company_id', true), '') AS company")).rows).toEqual([{ company: "" }]);
  });
});
