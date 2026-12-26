// SPDX-License-Identifier: AGPL-3.0-only

// The first and the last name of a person and of an invitation (issue 243;
// migration 0023). The whole name stays in the column name, and the two
// stand beside it, both there or both absent:
//
// - A name saved before the migration is never split: the row keeps its
//   whole name, and its two new columns are empty, for a deleted identity
//   too. No row of the behandlingshistorik changes. An invitation that was
//   open then is accepted, stopped by a newer one or stopped by its
//   member's removal, as before.
// - The database holds, for every role, that both are there or none, that
//   each has 1 to 100 characters, and that the whole name is exactly the
//   two with one space between.
// - The functions that make a person take the two, and no whole name.
//
// The people are made up.

import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CHECK_VIOLATION, emptyDatabase, expectError, freshDatabase, inTransaction, type TestDatabase } from "../../../test/database.ts";
import { addIdentity, anonymously, asPerson, deleteIdentity, later, phcString, sealedSecret, someEmail, tokenHash } from "../../../test/identities.ts";
import { aCompany, addMembership, asMember, changeMembership, membershipOf, type Company } from "../../../test/memberships.ts";
import { migrate, readMigrations } from "../../db/migrate.ts";
import { tableGuardProblems } from "../../db/table-guard.ts";

/** PostgreSQL's SQLSTATE for a missing value of a NOT NULL column. */
const NOT_NULL_VIOLATION = "23502";

/** The migration that brings the two names. */
const MIGRATION = "0023_two_names.sql";

/** A whole name of 200 characters, the longest an invitation took before the migration. */
const LONGEST_BEFORE = `${"Måns".padEnd(100, "s")} ${"Ek".padEnd(99, "k")}`;

/** A name as a row holds it. */
interface Names {
  readonly name: string;
  readonly first_name: string | null;
  readonly last_name: string | null;
}

/** An invitation and its link, as the tests make them. */
interface Sent {
  readonly member: string;
  readonly invitation: string;
  readonly hash: Buffer;
}

/** Sends an invitation of a new invited member as the server did before the migration, with a whole name alone, and makes its link. */
async function sendWhole(app: Client, owner: Client, company: Company, name: string, email = someEmail()): Promise<Sent> {
  const member = await addMembership(app, owner, company, { status: "invited" });
  return { member, ...(await inviteWhole(app, company, member, name, email)) };
}

/** A new invitation of `member` with a whole name alone, and its link. */
async function inviteWhole(app: Client, company: Company, member: string, name: string, email = someEmail()): Promise<Pick<Sent, "invitation" | "hash">> {
  const [made] = await asMember<{ id: string }>(
    app,
    company.id,
    company.asOwner,
    "INSERT INTO access.invitations (company_id, membership_id, name, email) VALUES ($1, $2, $3, $4) RETURNING id",
    [company.id, member, name, email],
  );
  const invitation = made?.id ?? "";
  const hash = tokenHash();
  const linked = await asMember<{ made: boolean }>(
    app,
    company.id,
    company.asOwner,
    "SELECT access.issue_invitation_link($1, $2, 'Testbolaget Alfa AB', 'Alva Berg', pg_catalog.clock_timestamp()) AS made",
    [hash, invitation],
  );
  expect(linked).toEqual([{ made: true }]);
  return { invitation, hash };
}

/** Uses the link of `hash` with a new identity of the two names, as the server does: whether the function made it. */
async function acceptAsNew(app: Client, company: Company, person: string, hash: Buffer, first: string | null, last: string | null): Promise<boolean> {
  return inTransaction(app, { company: company.id, actor: person, kind: "user", channel: "rest" }, async () => {
    const made = await app.query<{ made: boolean }>("SELECT access.accept_invitation_as_new($1, pg_catalog.clock_timestamp(), $2, $3, $4, $5, $6) AS made", [
      hash,
      first,
      last,
      phcString(),
      randomUUID(),
      sealedSecret(),
    ]);
    return made.rows[0]?.made === true;
  });
}

/** What the page of a link shows, or undefined when the link is not live. */
async function linkPage(app: Client, hash: Buffer): Promise<Names | undefined> {
  const found = await anonymously<Names>(app, "SELECT name, first_name, last_name FROM access.invitation_by_token($1, pg_catalog.clock_timestamp())", [hash]);
  return found[0];
}

describe("an install made before the two names", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let superuser: Client;
  let alfa: Company;
  let active: string;
  let deleted: string;
  let long: Sent;
  let replaced: Sent;
  let removed: Sent;
  let accepted: Sent;
  /** Every row of the tables that hold a name, and of the history, as text, before the migration and after it. */
  let before: Readonly<Record<string, readonly unknown[]>>;
  let after: Readonly<Record<string, readonly unknown[]>>;

  /** Every row of the four tables. The two names are left out: no row had them before. */
  async function everyRow(): Promise<Record<string, readonly unknown[]>> {
    const rows: Record<string, readonly unknown[]> = {};
    for (const table of ["access.identities", "access.invitations", "access.invitation_links"]) {
      rows[table] = (await superuser.query(`SELECT to_jsonb(t) - 'first_name' - 'last_name' AS row FROM ${table} AS t ORDER BY t.id`)).rows;
    }
    rows["audit.history"] = (await superuser.query("SELECT to_jsonb(h) AS row FROM audit.history AS h ORDER BY h.id")).rows;
    return rows;
  }

  beforeAll(async () => {
    db = await emptyDatabase();
    owner = await db.connect("owner");
    const earlier = readMigrations().filter((migration) => migration.name < MIGRATION);
    expect(earlier.length).toBeLessThan(readMigrations().length);
    await migrate(owner, earlier);
    app = await db.connect("app");
    superuser = await db.admin();
    alfa = await aCompany(app, "Testbolaget Alfa AB");
    active = await addIdentity(owner, { name: "Elin Sten Kilvant" });
    deleted = await addIdentity(owner, { name: "Hedda Sjö" });
    await deleteIdentity(app, deleted);
    long = await sendWhole(app, owner, alfa, LONGEST_BEFORE);
    replaced = await sendWhole(app, owner, alfa, "Karin Lund");
    removed = await sendWhole(app, owner, alfa, "Nils Ny");
    accepted = await sendWhole(app, owner, alfa, "Ivar Lund");
    await asMember(app, alfa.id, alfa.asOwner, "UPDATE access.invitations SET accepted_at = pg_catalog.clock_timestamp() WHERE id = $1", [accepted.invitation]);
    before = await everyRow();
    expect(await migrate(owner, readMigrations().filter((migration) => migration.name <= MIGRATION))).toEqual([MIGRATION]);
    after = await everyRow();
  });

  afterAll(async () => {
    await db.close();
  });

  it("keeps every name as it was, also a deleted person's and one of 200 characters, and leaves the two names empty", async () => {
    expect(after["access.identities"]).toEqual(before["access.identities"]);
    expect(after["access.invitations"]).toEqual(before["access.invitations"]);
    expect(after["access.invitation_links"]).toEqual(before["access.invitation_links"]);
    expect(LONGEST_BEFORE).toHaveLength(200);
    const names = await superuser.query<Names & { id: string }>("SELECT id, name, first_name, last_name FROM access.identities WHERE id = ANY ($1) ORDER BY name", [[active, deleted]]);
    expect(names.rows).toEqual([
      { id: active, name: "Elin Sten Kilvant", first_name: null, last_name: null },
      { id: deleted, name: "Hedda Sjö", first_name: null, last_name: null },
    ]);
    const long200 = await superuser.query<Names>("SELECT name, first_name, last_name FROM access.invitations WHERE id = $1", [long.invitation]);
    expect(long200.rows).toEqual([{ name: LONGEST_BEFORE, first_name: null, last_name: null }]);
    for (const table of ["access.identities", "access.invitations", "access.invitation_links"]) {
      const filled = await superuser.query<{ count: number }>(`SELECT count(*)::integer AS count FROM ${table} WHERE first_name IS NOT NULL OR last_name IS NOT NULL`);
      expect(filled.rows, table).toEqual([{ count: 0 }]);
    }
  });

  it("keeps the behandlingshistorik as it was: as many rows, each with the same content", () => {
    expect(before["audit.history"]?.length).toBeGreaterThan(8);
    expect(after["audit.history"]).toEqual(before["audit.history"]);
  });

  it("passes the table guard, with the app's UPDATE on the two names", async () => {
    expect(await tableGuardProblems(owner)).toEqual([]);
  });

  it("accepts an open invitation from before with a first and a last name", async () => {
    expect(await linkPage(app, long.hash)).toEqual({ name: LONGEST_BEFORE, first_name: null, last_name: null });
    const person = randomUUID();
    expect(await acceptAsNew(app, alfa, person, long.hash, "Måns", "Ek Fjällsta")).toBe(true);
    const made = await superuser.query<Names>("SELECT name, first_name, last_name FROM access.identities WHERE id = $1", [person]);
    expect(made.rows).toEqual([{ name: "Måns Ek Fjällsta", first_name: "Måns", last_name: "Ek Fjällsta" }]);
    expect(await linkPage(app, long.hash)).toBeUndefined();
  });

  it("stops one with a newer invitation, which keeps the whole name when nobody has split it", async () => {
    expect(await linkPage(app, replaced.hash)).toBeDefined();
    const again = await inviteWhole(app, alfa, replaced.member, "Karin Lund");
    expect(await linkPage(app, replaced.hash)).toBeUndefined();
    expect(await linkPage(app, again.hash)).toEqual({ name: "Karin Lund", first_name: null, last_name: null });
    const old = await superuser.query<{ stopped: boolean }>("SELECT superseded_at IS NOT NULL AS stopped FROM access.invitations WHERE id = $1", [replaced.invitation]);
    expect(old.rows).toEqual([{ stopped: true }]);
  });

  it("stops one with its member's removal", async () => {
    expect(await linkPage(app, removed.hash)).toBeDefined();
    await changeMembership(app, alfa, removed.member, "status = 'removed'");
    expect((await membershipOf(app, alfa.id, removed.member))?.status).toBe("removed");
    expect(await linkPage(app, removed.hash)).toBeUndefined();
  });

  it("lets the person fill the two in, which makes the whole name of them", async () => {
    await asPerson(app, active, () => app.query("UPDATE access.identities SET name = 'Elin Sten Kilvant', first_name = 'Elin', last_name = 'Sten Kilvant' WHERE id = $1", [active]));
    const filled = await superuser.query<Names>("SELECT name, first_name, last_name FROM access.identities WHERE id = $1", [active]);
    expect(filled.rows).toEqual([{ name: "Elin Sten Kilvant", first_name: "Elin", last_name: "Sten Kilvant" }]);
  });
});

describe("the first and the last name in the database", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let superuser: Client;
  let alfa: Company;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    alfa = await aCompany(app, "Testbolaget Alfa AB");
  });

  afterAll(async () => {
    await db.close();
  });

  const HUNDRED = "a".repeat(100);

  /** Names that the database refuses, with the end of the constraint's name that refuses each. */
  const REFUSED: readonly (readonly [string, readonly [string, string | null, string | null], string])[] = [
    ["a first name without a last name", ["Elin", "Elin", null], "name_of_both"],
    ["a last name without a first name", ["Kilvant", null, "Kilvant"], "name_of_both"],
    ["a whole name that is not the two", ["Elin Kilvant", "Elin", "Sten"], "name_of_both"],
    ["a whole name with two spaces between them", ["Elin  Sten", "Elin", "Sten"], "name_of_both"],
    ["a whole name with no space between them", ["ElinSten", "Elin", "Sten"], "name_of_both"],
    ["a whole name with the two in the other order", ["Sten Elin", "Elin", "Sten"], "name_of_both"],
    ["a first name of 101 characters", [`${HUNDRED}a Sten`, `${HUNDRED}a`, "Sten"], "first_name_length"],
    ["a last name of 101 characters", [`Elin ${HUNDRED}a`, "Elin", `${HUNDRED}a`], "last_name_length"],
    ["an empty first name", [" Sten", "", "Sten"], "first_name_length"],
    ["an empty last name", ["Elin ", "Elin", ""], "last_name_length"],
  ];

  it.each(REFUSED)("refuses %s of a person, for the owner and for the app", async (_case, names, constraint) => {
    const refusal = new RegExp(`identities_${constraint}`);
    await expectError(
      owner.query("INSERT INTO access.identities (name, first_name, last_name, email) VALUES ($1, $2, $3, $4)", [...names, someEmail()]),
      CHECK_VIOLATION,
      refusal,
    );
    const person = await addIdentity(owner, { name: "Alva Berg" });
    const update = "UPDATE access.identities SET name = $2, first_name = $3, last_name = $4 WHERE id = $1";
    await expectError(owner.query(update, [person, ...names]), CHECK_VIOLATION, refusal);
    await expectError(
      asPerson(app, person, () => app.query(update, [person, ...names])),
      CHECK_VIOLATION,
      refusal,
    );
    expect((await superuser.query<Names>("SELECT name, first_name, last_name FROM access.identities WHERE id = $1", [person])).rows).toEqual([
      { name: "Alva Berg", first_name: null, last_name: null },
    ]);
  });

  it.each(REFUSED)("refuses %s of an invitation, for the owner and for the app", async (_case, names, constraint) => {
    const refusal = new RegExp(`invitations_${constraint}`);
    const member = await addMembership(app, owner, alfa, { status: "invited" });
    const insert = "INSERT INTO access.invitations (company_id, membership_id, name, first_name, last_name, email) VALUES ($1, $2, $3, $4, $5, 'karin.lund@example.com')";
    await expectError(asMember(app, alfa.id, alfa.asOwner, insert, [alfa.id, member, ...names]), CHECK_VIOLATION, refusal);
    await expectError(
      inTransaction(owner, { company: alfa.id, ...alfa.asOwner, channel: "rest" }, () => owner.query(insert, [alfa.id, member, ...names])),
      CHECK_VIOLATION,
      refusal,
    );
  });

  it("takes 100 characters in each, and a whole name of 201", async () => {
    const whole = `${HUNDRED} ${HUNDRED}`;
    const person = await addIdentity(owner, { name: "Alva Berg" });
    await asPerson(app, person, () => app.query("UPDATE access.identities SET name = $2, first_name = $3, last_name = $3 WHERE id = $1", [person, whole, HUNDRED]));
    const member = await addMembership(app, owner, alfa, { status: "invited" });
    await asMember(
      app,
      alfa.id,
      alfa.asOwner,
      "INSERT INTO access.invitations (company_id, membership_id, name, first_name, last_name, email) VALUES ($1, $2, $3, $4, $4, 'karin.lund@example.com')",
      [alfa.id, member, whole, HUNDRED],
    );
    expect(whole).toHaveLength(201);
  });

  it("lets the app change the two on the person's own row only", async () => {
    const [own, other] = [await addIdentity(owner, { name: "Alva Berg" }), await addIdentity(owner, { name: "Gunnar Holm" })];
    const changed = await asPerson(app, own, () => app.query("UPDATE access.identities SET name = 'Elin Sten', first_name = 'Elin', last_name = 'Sten' WHERE id = ANY ($1)", [[own, other]]));
    expect(changed.rowCount).toBe(1);
    const names = await superuser.query<Names>("SELECT name, first_name, last_name FROM access.identities WHERE id = ANY ($1) ORDER BY name", [[own, other]]);
    expect(names.rows).toEqual([
      { name: "Elin Sten", first_name: "Elin", last_name: "Sten" },
      { name: "Gunnar Holm", first_name: null, last_name: null },
    ]);
  });

  it("keeps the two with the whole name when the identity is deleted", async () => {
    const person = await addIdentity(owner, { name: "Hedda Sjö" });
    await asPerson(app, person, () => app.query("UPDATE access.identities SET first_name = 'Hedda', last_name = 'Sjö' WHERE id = $1", [person]));
    await deleteIdentity(app, person);
    const kept = await superuser.query<Names & { status: string }>("SELECT status, name, first_name, last_name FROM access.identities WHERE id = $1", [person]);
    expect(kept.rows).toEqual([{ status: "deleted", name: "Hedda Sjö", first_name: "Hedda", last_name: "Sjö" }]);
  });

  it("gives an invitation's two names to its link, and keeps them beside the whole name in the behandlingshistorik", async () => {
    const member = await addMembership(app, owner, alfa, { status: "invited" });
    const [made] = await asMember<{ id: string }>(
      app,
      alfa.id,
      alfa.asOwner,
      "INSERT INTO access.invitations (company_id, membership_id, name, first_name, last_name, email) VALUES ($1, $2, 'Elin Sten Kilvant', 'Elin', 'Sten Kilvant', 'elin@example.com') RETURNING id",
      [alfa.id, member],
    );
    const hash = tokenHash();
    await asMember(app, alfa.id, alfa.asOwner, "SELECT access.issue_invitation_link($1, $2, 'Testbolaget Alfa AB', 'Alva Berg', pg_catalog.clock_timestamp())", [hash, made?.id]);
    expect(await linkPage(app, hash)).toEqual({ name: "Elin Sten Kilvant", first_name: "Elin", last_name: "Sten Kilvant" });
    const history = await superuser.query<{ operation: string; new_values: Record<string, unknown> }>(
      "SELECT operation, new_values FROM audit.history WHERE table_name = 'access.invitations' AND row_id = $1",
      [made?.id],
    );
    expect(history.rows).toEqual([
      { operation: "INSERT", new_values: expect.objectContaining({ name: "Elin Sten Kilvant", first_name: "Elin", last_name: "Sten Kilvant" }) as unknown },
    ]);
  });

  it("gives the two of a member of the company beside the whole name, for the new invitation of a disconnect", async () => {
    const both = await addIdentity(owner, { name: "Elin Sten Kilvant" });
    await asPerson(app, both, () => app.query("UPDATE access.identities SET first_name = 'Elin', last_name = 'Sten Kilvant' WHERE id = $1", [both]));
    const whole = await addIdentity(owner, { name: "Gunnar Holm" });
    await addMembership(app, owner, alfa, { user: both });
    await addMembership(app, owner, alfa, { user: whole });
    const people = await asMember<Names>(app, alfa.id, alfa.asOwner, "SELECT name, first_name, last_name FROM access.company_people($1) ORDER BY name", [[both, whole]]);
    expect(people).toEqual([
      { name: "Elin Sten Kilvant", first_name: "Elin", last_name: "Sten Kilvant" },
      { name: "Gunnar Holm", first_name: null, last_name: null },
    ]);
  });

  it("makes no person with an invitation without both names, and the link still works", async () => {
    const { hash } = await sendWhole(app, owner, alfa, "Nils Ny");
    for (const [first, last] of [
      ["Nils", null],
      [null, "Ny"],
      [null, null],
    ] as const) {
      const person = randomUUID();
      await expectError(acceptAsNew(app, alfa, person, hash, first, last), NOT_NULL_VIOLATION, /"name"/);
      expect((await superuser.query("SELECT 1 FROM access.identities WHERE id = $1", [person])).rows).toEqual([]);
    }
    expect(await acceptAsNew(app, alfa, randomUUID(), hash, "Nils", "Ny")).toBe(true);
  });

  it("makes no first person without both names, and the setup link still works", async () => {
    const install = await freshDatabase();
    try {
      const installApp = await install.connect("app");
      const installOwner = await install.connect("owner");
      const at = new Date("2090-03-15T10:00:00.000Z");
      const link = tokenHash();
      await anonymously(installApp, "SELECT access.create_setup_token($1, $2, $3)", [link, at, later(at, 28 * 24 * 60)]);
      const complete = (first: string | null, last: string | null): Promise<{ done: boolean }[]> =>
        anonymously<{ done: boolean }>(installApp, "SELECT access.complete_setup($1, $2, $3, $4, $5, $6, $7, $8, $9) AS done", [
          link,
          later(at, 1),
          randomUUID(),
          first,
          last,
          "elin.sten@example.com",
          phcString(),
          randomUUID(),
          sealedSecret(),
        ]);
      for (const [first, last] of [
        ["Elin", null],
        [null, "Sten"],
        [null, null],
      ] as const) {
        await expectError(complete(first, last), NOT_NULL_VIOLATION, /"name"/);
      }
      expect((await installOwner.query("SELECT 1 FROM access.identities")).rows).toEqual([]);
      expect(await complete("Elin", "Sten Kilvant")).toEqual([{ done: true }]);
      expect((await installOwner.query<Names>("SELECT name, first_name, last_name FROM access.identities")).rows).toEqual([
        { name: "Elin Sten Kilvant", first_name: "Elin", last_name: "Sten Kilvant" },
      ]);
    } finally {
      await install.close();
    }
  });

  it("has each function that takes or gives a name once: none of the old forms is left beside the new one", async () => {
    const found = await owner.query<{ routine: string; result: string }>(
      `SELECT p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')' AS routine, pg_catalog.pg_get_function_result(p.oid) AS result
       FROM pg_catalog.pg_proc AS p JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
       WHERE n.nspname = 'access' AND p.proname IN ('complete_setup', 'accept_invitation_as_new', 'invitation_by_token', 'company_people', 'issue_invitation_link')
       ORDER BY 1`,
    );
    expect(found.rows).toEqual([
      {
        routine: "accept_invitation_as_new(token_hash bytea, at timestamp with time zone, first_name text, last_name text, password_hash text, totp_secret_id uuid, totp_secret bytea)",
        result: "boolean",
      },
      { routine: "company_people(ids uuid[])", result: "TABLE(id uuid, name text, first_name text, last_name text, email text)" },
      {
        routine:
          "complete_setup(token_hash bytea, at timestamp with time zone, person uuid, first_name text, last_name text, email text, password_hash text, totp_secret_id uuid, totp_secret bytea)",
        result: "boolean",
      },
      {
        routine: "invitation_by_token(token_hash bytea, at timestamp with time zone)",
        result:
          "TABLE(invited_company_id uuid, invitation_id uuid, name text, first_name text, last_name text, email text, company_name text, inviter_name text, expires_at timestamp with time zone)",
      },
      { routine: "issue_invitation_link(token_hash bytea, invitation uuid, company_name text, inviter_name text, at timestamp with time zone)", result: "boolean" },
    ]);
  });
});
