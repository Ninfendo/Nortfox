// SPDX-License-Identifier: AGPL-3.0-only

// The user number (slice 2e, open point 6; plan D38; L22). Every person and
// every service account has a number: a whole number of the install, unique,
// never given out again, which the compatible API gives as the user's Id.
// Migration 0017 numbers the identities that an install already holds in the
// order they were made, and from then the database stamps each new one's
// from one sequence, which the service accounts share: each takes one at its
// first activation, and none later. No role gives or changes a number. getMe
// and getSession give it as user.number, through a session and a token
// alike; endpoints/me.db.test.ts shows both kinds on the compatible API. The
// people and the programs are made up.

import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { addCompatibleClient, addServiceAccount } from "../../../test/clients.ts";
import { activateServiceAccount } from "../../../test/compatible-login.ts";
import { INSUFFICIENT_PRIVILEGE, UNIQUE_VIOLATION, emptyDatabase, expectError, expectRefusal, freshDatabase, inTransaction, type TestDatabase } from "../../../test/database.ts";
import { DELETE_IDENTITY, addIdentity, asPerson } from "../../../test/identities.ts";
import { aCompany } from "../../../test/memberships.ts";
import { appPool, callTool, mcpClient, type AppPool } from "../../../test/api.ts";
import { expectNoTokensButIssuedFromSignInApps, mcpLogin } from "../../../test/oauth.ts";
import { expectNoSecretsAtRestFromSignInApps, getAs, jsonOf, signInApp, testClock, type SignInApp } from "../../../test/sign-in.ts";
import { asToken, makeApiToken } from "../../../test/tokens.ts";
import { apiCompany, type ApiCompany } from "../../../test/users.ts";
import { migrate, readMigrations } from "../../db/migrate.ts";
import { tableGuardProblems } from "../../db/table-guard.ts";

/** The number of an identity, as the owner reads it. */
async function numberOf(owner: Client, id: string): Promise<number | undefined> {
  return (await owner.query<{ number: number }>("SELECT number FROM access.identities WHERE id = $1", [id])).rows[0]?.number;
}

describe("the user number on an install made before migration 0017", () => {
  const databases: TestDatabase[] = [];

  afterEach(async () => {
    await Promise.all(databases.splice(0).map((db) => db.close()));
  });

  it("numbers the identities in the order they were made, from 1, and the next one takes the next number", async () => {
    const db = await emptyDatabase();
    databases.push(db);
    const owner = await db.connect("owner");
    const before = readMigrations().filter((migration) => migration.name < "0017");
    expect(before.at(-1)?.name).not.toBe("0017_compatible_clients.sql");
    await migrate(owner, before);
    // Made in this order; their ids sort in no particular order.
    const made: string[] = [];
    for (const name of ["Alva Berg", "Gunnar Holm", "Hedda Sjö", "Ivar Lund"]) {
      made.push(await addIdentity(owner, { name }));
    }
    expect(await migrate(owner, readMigrations())).toContain("0017_compatible_clients.sql");
    expect(await tableGuardProblems(owner)).toEqual([]);
    const numbered = await owner.query<{ id: string; number: number }>("SELECT id, number FROM access.identities ORDER BY created_at, id");
    expect(numbered.rows).toEqual(made.map((id, index) => ({ id, number: index + 1 })));
    const next = await addIdentity(owner, { name: "Jonna Ek" });
    expect(await numberOf(owner, next)).toBe(5);
  });

  it("starts at 1 on an install with no identity", async () => {
    const db = await emptyDatabase();
    databases.push(db);
    const owner = await db.connect("owner");
    await migrate(owner, readMigrations());
    const first = await addIdentity(owner, { name: "Alva Berg" });
    expect(await numberOf(owner, first)).toBe(1);
  });
});

describe("the user number", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
  });

  afterAll(async () => {
    await db.close();
  });

  it("gives every identity a number, each new one the next, unique in the install", async () => {
    const people: string[] = [];
    for (let count = 0; count < 3; count += 1) {
      people.push(await addIdentity(owner, { name: "Alva Berg" }));
    }
    const numbers = await Promise.all(people.map((id) => numberOf(owner, id)));
    expect(numbers.every((number) => typeof number === "number" && number > 0)).toBe(true);
    expect(numbers).toEqual([...numbers].sort((a = 0, b = 0) => a - b));
    expect(new Set(numbers).size).toBe(3);
    const nulls = await owner.query<{ count: number }>("SELECT count(*)::integer AS count FROM access.identities WHERE number IS NULL");
    expect(nulls.rows).toEqual([{ count: 0 }]);
    await expectError(owner.query("UPDATE access.identities SET number = NULL WHERE id = $1", [people[0]]), "NF020");
  });

  it("takes the service accounts' numbers from the same sequence, so no person and no service account share one", async () => {
    const company = await aCompany(app, "Testbolaget Alfa AB");
    const client = await addCompatibleClient(app, company.id, company.asOwner);
    const before = await addIdentity(owner, { name: "Gunnar Holm" });
    const account = await addServiceAccount(owner, company.id, client.row.id);
    const after = await addIdentity(owner, { name: "Hedda Sjö" });
    const [first, last] = [await numberOf(owner, before), await numberOf(owner, after)];
    expect(first).toBeDefined();
    expect(account.number).toBe((first ?? 0) + 1);
    expect(last).toBe(account.number + 1);
    const shared = await owner.query<{ count: number }>(
      "SELECT count(*)::integer AS count FROM access.identities AS i JOIN access.service_accounts AS s ON s.number = i.number",
    );
    expect(shared.rows).toEqual([{ count: 0 }]);
  });

  it("gives a service account the next number at its first activation, takes none at a later one, and never gives the number out again, also once the client is deleted (L22)", async () => {
    const company = await aCompany(app, "Testbolaget Beta AB");
    const approver = { company: company.id, membership: company.membership, who: company.asOwner };
    const client = await addCompatibleClient(app, company.id, company.asOwner);
    const other = await addCompatibleClient(app, company.id, company.asOwner);
    const accountNumber = async (id: string | null): Promise<number | undefined> =>
      (await owner.query<{ number: number }>("SELECT number FROM access.service_accounts WHERE id = $1", [id])).rows[0]?.number;
    const before = (await numberOf(owner, await addIdentity(owner, { name: "Gunnar Holm" }))) ?? 0;
    const account = await activateServiceAccount(app, client.row.id, approver);
    expect(await accountNumber(account)).toBe(before + 1);
    expect(await activateServiceAccount(app, client.row.id, approver)).toBe(account);
    expect(await numberOf(owner, await addIdentity(owner, { name: "Hedda Sjö" }))).toBe(before + 2);
    await inTransaction(app, { company: company.id, ...company.asOwner, channel: "rest" }, () =>
      app.query("UPDATE access.compatible_clients SET deleted_at = pg_catalog.clock_timestamp() WHERE id = $1", [client.row.id]),
    );
    expect(await accountNumber(await activateServiceAccount(app, other.row.id, approver))).toBe(before + 3);
    expect(await numberOf(owner, await addIdentity(owner, { name: "Ivar Lund" }))).toBe(before + 4);
    expect(await accountNumber(account)).toBe(before + 1);
  });

  it("refuses a number that is given, and a change, for every role", async () => {
    const person = await addIdentity(owner, { name: "Ivar Lund" });
    const number = await numberOf(owner, person);
    await expectRefusal(
      owner.query("INSERT INTO access.identities (name, email, number) VALUES ('Jonna Ek', 'jonna-ek@example.com', 999999)"),
      "immutable_field",
      { field: "number", operation: "create" },
    );
    await expectRefusal(owner.query("UPDATE access.identities SET number = number + 1000 WHERE id = $1", [person]), "immutable_field", { field: "number", operation: "update" });
    // The app changes the person's own row by column, never the number.
    await expectError(
      asPerson(app, person, () => app.query("UPDATE access.identities SET number = 1 WHERE id = $1", [person])),
      INSUFFICIENT_PRIVILEGE,
    );
    expect(await numberOf(owner, person)).toBe(number);
    // The unique key holds it too, below the trigger.
    const other = await addIdentity(owner, { name: "Klara Nord" });
    await owner.query("ALTER TABLE access.identities DISABLE TRIGGER identities_number");
    try {
      await expectError(owner.query("UPDATE access.identities SET number = $2 WHERE id = $1", [other, number]), UNIQUE_VIOLATION);
    } finally {
      await owner.query("ALTER TABLE access.identities ENABLE TRIGGER identities_number");
    }
  });

  it("never gives a number out again: a deleted identity keeps its own, and the next is new", async () => {
    const person = await addIdentity(owner, { name: "Lova Strand" });
    const number = await numberOf(owner, person);
    await asPerson(app, person, () => app.query(DELETE_IDENTITY, [person]));
    expect(await numberOf(owner, person)).toBe(number);
    const next = await addIdentity(owner, { name: "Lova Strand" });
    expect(await numberOf(owner, next)).toBeGreaterThan(number ?? 0);
  });
});

describe("the user number in getMe", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let pool: AppPool;
  let server: SignInApp;
  let alfa: ApiCompany;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    pool = appPool(db, 4);
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    alfa = await apiCompany(server, { app, owner });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  it("gives the person's number as user.number, through a session, an API token and an MCP token alike", async () => {
    const number = await numberOf(owner, alfa.creator.id);
    expect(number).toBeGreaterThan(0);
    expect((await jsonOf<{ user: { number: number } }>(await getAs(server, alfa.session, "/v1/me"))).user.number).toBe(number);
    expect((await jsonOf<{ user: { number: number } }>(await getAs(server, alfa.session, "/v1/session"))).user.number).toBe(number);
    const { token } = await makeApiToken(server, alfa.session, { scopes: ["profile"] });
    expect((await jsonOf<{ user: { number: number } }>(await asToken(server, token, "GET", "/v1/me"))).user.number).toBe(number);
    const { tokens } = await mcpLogin(server, alfa.session, alfa.id, ["profile"]);
    const client = await mcpClient(server.app, { token: tokens.access_token });
    try {
      expect(await callTool(client, "getMe")).toMatchObject({ isError: false, structured: { user: { id: alfa.creator.id, number } } });
    } finally {
      await client.close();
    }
  });

  it("leaves no token in an answer or a report, and no secret in clear in the database", async () => {
    await server.app.afterAnswer.idle();
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
