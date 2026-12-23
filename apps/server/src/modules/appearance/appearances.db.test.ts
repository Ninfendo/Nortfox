// SPDX-License-Identifier: AGPL-3.0-only

// access.appearances, a person's own appearance values (migration 0015;
// issue #13, I27; plan 2.11). An install-wide table of the class person: the
// app reads and writes only the row of the transaction's person, under
// forced row level security, and nothing with no person set. Each value is
// a short id, so no CSS text can be stored, even by a bug of the server. It
// keeps no history: a person's look is no company's data. A later
// migration adds the one-key shortcuts switch, single_key_shortcuts, true by
// default, so a row saved before it reads true (I32; plan 2.10 and 2.11).
// The people are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CHECK_VIOLATION, INSUFFICIENT_PRIVILEGE, emptyDatabase, expectError, freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { addIdentity, anonymously, asPerson } from "../../../test/identities.ts";
import { migrate, readMigrations } from "../../db/migrate.ts";

/** The value columns, in the table's order, and each one's value in the default look. */
const VALUES = {
  style: "nova",
  base: "neutral",
  accent: "neutral",
  chart: "neutral",
  mode: "light",
  radius: "default",
  menu: "default",
  menu_accent: "subtle",
  body: "inter",
  heading: "inherit",
  density: "compact",
  row_tint: "action",
  number_format: "browser",
} as const;

const COLUMNS = Object.keys(VALUES);
const AT = new Date("2090-03-15T10:00:00.000Z");
const INSERT = `INSERT INTO access.appearances (identity_id, ${COLUMNS.join(", ")}, updated_at) VALUES ($1, ${COLUMNS.map((_, index) => `$${String(index + 2)}`).join(", ")}, $${String(COLUMNS.length + 2)})`;

describe("access.appearances", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let alva: string;
  let bodil: string;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    alva = await addIdentity(owner, { name: "Alva Berg" });
    bodil = await addIdentity(owner, { name: "Bodil Ek" });
    await owner.query(INSERT, [bodil, ...Object.values(VALUES), AT]);
  });

  afterAll(async () => {
    await db.close();
  });

  const values = (change: Partial<Record<keyof typeof VALUES, string>> = {}): string[] => Object.values({ ...VALUES, ...change });

  it("holds one row per identity: its id, one short id per value, and when it last changed", async () => {
    const found = await owner.query<{ name: string; type: string; nullable: boolean }>(
      `SELECT a.attname::text AS name, pg_catalog.format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable
       FROM pg_catalog.pg_attribute AS a WHERE a.attrelid = 'access.appearances'::pg_catalog.regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`,
    );
    expect(found.rows).toEqual([
      { name: "identity_id", type: "uuid", nullable: false },
      ...COLUMNS.map((name) => ({ name, type: "text", nullable: false })),
      { name: "updated_at", type: "timestamp with time zone", nullable: false },
      { name: "single_key_shortcuts", type: "boolean", nullable: false },
    ]);
    await expectError(owner.query(INSERT, [bodil, ...values(), AT]), "23505");
  });

  it("lets the person add, read, change and delete their own row", async () => {
    await asPerson(app, alva, () => app.query(INSERT, [alva, ...values({ base: "stone" }), AT]));
    expect(await asPerson(app, alva, async () => (await app.query<{ identity_id: string; base: string }>("SELECT identity_id, base FROM access.appearances")).rows)).toEqual([{ identity_id: alva, base: "stone" }]);
    await asPerson(app, alva, () => app.query("UPDATE access.appearances SET base = 'olive', number_format = 'comma-point' WHERE identity_id = $1", [alva]));
    expect(await asPerson(app, alva, async () => (await app.query<{ base: string; number_format: string }>("SELECT base, number_format FROM access.appearances")).rows)).toEqual([{ base: "olive", number_format: "comma-point" }]);
    await asPerson(app, alva, () => app.query("DELETE FROM access.appearances WHERE identity_id = $1", [alva]));
    expect((await owner.query("SELECT 1 FROM access.appearances WHERE identity_id = $1", [alva])).rows).toEqual([]);
  });

  it("never lets a person read, add, change or delete another person's row", async () => {
    await asPerson(app, alva, async () => {
      expect((await app.query("SELECT * FROM access.appearances WHERE identity_id = $1", [bodil])).rows).toEqual([]);
      expect((await app.query("UPDATE access.appearances SET base = 'zinc' WHERE identity_id = $1", [bodil])).rowCount).toBe(0);
      expect((await app.query("DELETE FROM access.appearances WHERE identity_id = $1", [bodil])).rowCount).toBe(0);
    });
    await expectError(
      asPerson(app, alva, () => app.query(INSERT, [bodil, ...values(), AT])),
      INSUFFICIENT_PRIVILEGE,
      /row-level security/u,
    );
    // An update of the person's own row may not hand it to another person.
    await asPerson(app, alva, () => app.query(INSERT, [alva, ...values(), AT]));
    await expectError(
      asPerson(app, alva, () => app.query("UPDATE access.appearances SET identity_id = $2 WHERE identity_id = $1", [alva, bodil])),
      INSUFFICIENT_PRIVILEGE,
      /row-level security/u,
    );
    expect((await owner.query<{ base: string }>("SELECT base FROM access.appearances WHERE identity_id = $1", [bodil])).rows).toEqual([{ base: "neutral" }]);
    await asPerson(app, alva, () => app.query("DELETE FROM access.appearances WHERE identity_id = $1", [alva]));
  });

  it("shows nothing and takes nothing with no person set, and shows a token's person, an integration, their own row", async () => {
    expect(await anonymously(app, "SELECT * FROM access.appearances")).toEqual([]);
    await expectError(anonymously(app, INSERT, [alva, ...values(), AT]), INSUFFICIENT_PRIVILEGE, /row-level security/u);
    expect(await asPerson(app, bodil, async () => (await app.query<{ identity_id: string }>("SELECT identity_id FROM access.appearances")).rows, "integration")).toEqual([{ identity_id: bodil }]);
  });

  it("forces row level security, so the table's owner sees every row only through its own policy", async () => {
    const found = await owner.query<{ rls: boolean; forced: boolean }>(
      "SELECT relrowsecurity AS rls, relforcerowsecurity AS forced FROM pg_catalog.pg_class WHERE oid = 'access.appearances'::pg_catalog.regclass",
    );
    expect(found.rows).toEqual([{ rls: true, forced: true }]);
  });

  it.each(COLUMNS)("refuses CSS text and an id of more than 40 letters in %s", async (column) => {
    for (const bad of ["red;}", "url(x)", "a".repeat(41), "", "Nova", "nova ", "röd"]) {
      await expectError(
        owner.query(INSERT, [alva, ...values({ [column]: bad }), AT]),
        CHECK_VIOLATION,
        new RegExp(`appearances_${column}_form`, "u"),
      );
    }
    await owner.query(INSERT, [alva, ...values({ [column]: "a".repeat(40) }), AT]);
    await owner.query("DELETE FROM access.appearances WHERE identity_id = $1", [alva]);
  });

  it("keeps the one-key shortcuts switch, whose column's default is true, and lets the person turn their own off (I32)", async () => {
    const found = await owner.query<{ fallback: string }>(
      `SELECT pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS fallback FROM pg_catalog.pg_attrdef AS d
       JOIN pg_catalog.pg_attribute AS a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
       WHERE d.adrelid = 'access.appearances'::pg_catalog.regclass AND a.attname = 'single_key_shortcuts'`,
    );
    expect(found.rows).toEqual([{ fallback: "true" }]);
    await asPerson(app, alva, () => app.query(INSERT, [alva, ...values(), AT]));
    const shortcuts = async () => (await owner.query<{ on: boolean }>("SELECT single_key_shortcuts AS on FROM access.appearances WHERE identity_id = $1", [alva])).rows;
    expect(await shortcuts()).toEqual([{ on: true }]);
    await asPerson(app, alva, () => app.query("UPDATE access.appearances SET single_key_shortcuts = false WHERE identity_id = $1", [alva]));
    expect(await shortcuts()).toEqual([{ on: false }]);
    // No other person changes it.
    await asPerson(app, bodil, async () => {
      expect((await app.query("UPDATE access.appearances SET single_key_shortcuts = true WHERE identity_id = $1", [alva])).rowCount).toBe(0);
    });
    expect(await shortcuts()).toEqual([{ on: false }]);
    await owner.query("DELETE FROM access.appearances WHERE identity_id = $1", [alva]);
  });

  it("keeps the person policies of the table as they were, with the owner's", async () => {
    const found = await owner.query<{ name: string; command: string }>(
      "SELECT policyname::text AS name, cmd::text AS command FROM pg_catalog.pg_policies WHERE schemaname = 'access' AND tablename = 'appearances' ORDER BY policyname",
    );
    expect(found.rows.filter((row) => row.name.startsWith("person_"))).toEqual([
      { name: "person_delete", command: "DELETE" },
      { name: "person_insert", command: "INSERT" },
      { name: "person_select", command: "SELECT" },
      { name: "person_update", command: "UPDATE" },
    ]);
    expect(found.rows).toHaveLength(5);
  });

  it("writes no history: a person's look is no company's data", async () => {
    const before = await owner.query<{ count: number }>("SELECT count(*)::int AS count FROM audit.history");
    await asPerson(app, alva, () => app.query(INSERT, [alva, ...values({ mode: "dark" }), AT]));
    await asPerson(app, alva, () => app.query("UPDATE access.appearances SET mode = 'system' WHERE identity_id = $1", [alva]));
    await asPerson(app, alva, () => app.query("DELETE FROM access.appearances WHERE identity_id = $1", [alva]));
    expect((await owner.query<{ count: number }>("SELECT count(*)::int AS count FROM audit.history")).rows).toEqual(before.rows);
  });
});

describe("access.appearances before the switch", () => {
  it("gives a row saved before the migration that adds the one-key shortcuts switch the switch on (I32)", async () => {
    const migrations = readMigrations();
    const at = migrations.findIndex((migration) => migration.name.endsWith("_single_key_shortcuts.sql"));
    expect(at).toBeGreaterThan(0);
    const db = await emptyDatabase();
    try {
      const owner = await db.connect("owner");
      await migrate(owner, migrations.slice(0, at));
      const person = await addIdentity(owner, { name: "Cecilia Holm" });
      await owner.query(INSERT, [person, ...Object.values(VALUES), AT]);
      expect(await migrate(owner, migrations)).toEqual(migrations.slice(at).map((migration) => migration.name));
      const found = await owner.query<{ on: boolean }>("SELECT single_key_shortcuts AS on FROM access.appearances WHERE identity_id = $1", [person]);
      expect(found.rows).toEqual([{ on: true }]);
    } finally {
      await db.close();
    }
  });
});
