// SPDX-License-Identifier: AGPL-3.0-only

// How the database layer hands a connection back to the pool. pg's pool
// destroys a connection that is released with an error, or with true, and
// drops one that has lost its socket by itself. A connection whose ROLLBACK
// fails while its socket still looks sound is in a state no one knows, so it
// must be released as broken too. Real PostgreSQL gives no such connection on
// demand, so a fake pool stands in here. database.db.test.ts runs the rest
// against PostgreSQL.

import { EventEmitter } from "node:events";
import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import { testMembership } from "../../test/api.ts";
import { serviceAccountEntry, type ResolvedMembership, type ServiceAccess, type ServiceAccountEntry, type ServiceAccountRow } from "../modules/memberships/resolve.ts";
import { commit, databaseOver, type PersonSettings, type Queryable, type TransactionSettings } from "./database.ts";

const SETTINGS: TransactionSettings = { actorId: "an actor", actorKind: "user", channel: "mcp" };

/** A made-up API token's id, as a via. */
const TOKEN = "0c9b8a7f-6e5d-4c3b-9a1f-2e3d4c5b6a79";

/** A fake connection that answers each statement as `answer` says, and notes how it was released. */
class FakeConnection extends EventEmitter {
  readonly sent: string[] = [];
  released: unknown[] | undefined;
  private readonly answer: (text: string) => Promise<unknown>;

  constructor(answer: (text: string) => Promise<unknown>) {
    super();
    this.answer = answer;
  }

  query(text: string): Promise<unknown> {
    this.sent.push(text.split(" ")[0] ?? "");
    return this.answer(text);
  }

  release(...args: unknown[]): void {
    this.released = args;
  }
}

/** A fake pool that gives out `connection`. */
function poolOf(connection: FakeConnection): Pool {
  const pool = new EventEmitter() as EventEmitter & { connect: () => Promise<FakeConnection>; end: () => Promise<void> };
  pool.connect = () => Promise.resolve(connection);
  pool.end = () => Promise.resolve();
  return pool as unknown as Pool;
}

/** A sound answer, as pg gives it: no rows, and the statement's command tag, such as COMMIT. */
const answered = (text: string): Promise<unknown> => Promise.resolve({ rows: [], command: text.split(" ")[0] ?? "" });

/** A fake connection, and the values that each statement got. */
function recording(): { connection: FakeConnection; values: unknown[][] } {
  const values: unknown[][] = [];
  const connection = new FakeConnection(answered);
  const query = connection.query.bind(connection);
  connection.query = (text: string, sent?: unknown[]) => {
    values.push(sent ?? []);
    return query(text);
  };
  return { connection, values };
}

/** What a promise throws, or undefined when it does not. */
function failureOf(work: Promise<unknown>): Promise<unknown> {
  return work.then(
    () => undefined,
    (error: unknown) => error,
  );
}

const failing = (statement: string, error: Error) => (text: string) => (text.startsWith(statement) ? Promise.reject(error) : answered(text));

describe("handing a connection back", () => {
  it("releases a connection whose rollback failed as broken, so the pool destroys it, and throws the work's error", async () => {
    const connection = new FakeConnection(failing("ROLLBACK", new Error("the rollback failed")));
    const madeUp = new Error("a made-up fault of the handler");
    const database = databaseOver(poolOf(connection), () => undefined);
    await expect(database.write(SETTINGS, () => Promise.reject(madeUp))).rejects.toBe(madeUp);
    expect(connection.sent).toEqual(["BEGIN", "SELECT", "ROLLBACK"]);
    expect(connection.released).toEqual([true]);
  });

  it("releases a connection whose COMMIT failed, and whose rollback did not, as sound, and throws the COMMIT's error", async () => {
    const refused = new Error("the commit failed");
    const connection = new FakeConnection(failing("COMMIT", refused));
    const database = databaseOver(poolOf(connection), () => undefined);
    await expect(database.write(SETTINGS, () => Promise.resolve(commit("never")))).rejects.toBe(refused);
    expect(connection.sent).toEqual(["BEGIN", "SELECT", "COMMIT", "ROLLBACK"]);
    expect(connection.released).toEqual([false]);
  });

  it("releases a connection that failed while the request held it as broken, and tells of the error", async () => {
    const connection = new FakeConnection(answered);
    const told: Error[] = [];
    const lost = new Error("the connection was lost");
    const database = databaseOver(poolOf(connection), (error) => told.push(error));
    expect(
      await database.read(SETTINGS, () => {
        connection.emit("error", lost);
        return Promise.resolve(commit("answered"));
      }),
    ).toBe("answered");
    expect(told).toEqual([lost]);
    expect(connection.released).toEqual([true]);
    // Once handed back, its errors are the pool's.
    expect(connection.listenerCount("error")).toBe(0);
  });

  it("releases a sound connection as sound", async () => {
    const connection = new FakeConnection(answered);
    const database = databaseOver(poolOf(connection), () => undefined);
    expect(await database.read(SETTINGS, () => Promise.resolve(commit(1)))).toBe(1);
    expect(connection.sent).toEqual(["BEGIN", "SELECT", "COMMIT"]);
    expect(connection.released).toEqual([false]);
  });
});

// A lookup enters a company only with a membership that the one membership
// function gave in that lookup (modules/memberships/resolve.ts). Anything
// else is refused before any statement; resolve.db.test.ts shows the rest on
// PostgreSQL.
describe("entering a company in a lookup", () => {
  it("refuses a plain object with a membership's fields, and sends no statement for it", async () => {
    const connection = new FakeConnection(answered);
    const database = databaseOver(poolOf(connection), () => undefined);
    const plain = { personId: "an actor", membershipId: "a membership", companyId: "a company", adminLevel: null, idleTimeoutMinutes: 120 };
    const refused = await database.lookup("rest", async (tx) => {
      await tx.actAs("an actor", "user");
      return commit(await tx.enter(plain as unknown as ResolvedMembership).then(() => undefined, (error: unknown) => error));
    });
    expect(refused).toEqual(new Error("tx.enter takes only a membership that the one membership function gave in this transaction (modules/memberships/resolve.ts)."));
    expect(connection.sent).toEqual(["BEGIN", "SELECT", "SELECT", "COMMIT"]);
  });
});

// A read or a write in a company takes the company only as a company access
// that the one membership function gave (modules/memberships/resolve.ts),
// for the transaction's actor. A company id by itself, a plain object and
// another person's access are refused before any statement, so no file sets
// a company that the function did not give.
describe("a transaction in a company", () => {
  const COMPANY = "5d1e7c3a-9b2f-4e8d-a6c4-1f0e2d3c4b5a";
  const ACTOR = "4f3e2d1c-0b9a-4876-9543-210fedcba987";
  const NOT_AN_ACCESS = new Error("A transaction in a company takes a company access that the one membership function gave (modules/memberships/resolve.ts).");

  it("refuses a company id, or a plain object with an access's fields, and sends no statement", async () => {
    for (const company of [COMPANY, { companyId: COMPANY, membershipId: "a membership", personId: ACTOR, adminLevel: null, permissions: new Set<string>() }]) {
      const connection = new FakeConnection(answered);
      const database = databaseOver(poolOf(connection), () => undefined);
      const settings = { company, actorId: ACTOR, actorKind: "user", channel: "rest" } as unknown as TransactionSettings;
      await expect(database.read(settings, () => Promise.resolve(commit(1)))).rejects.toEqual(NOT_AN_ACCESS);
      await expect(database.write(settings, () => Promise.resolve(commit(1)))).rejects.toEqual(NOT_AN_ACCESS);
      expect(connection.sent).toEqual([]);
    }
  });

  it("refuses an access of another person than the actor, and sends no statement", async () => {
    const connection = new FakeConnection(answered);
    const database = databaseOver(poolOf(connection), () => undefined);
    const access = (await testMembership(COMPANY, ACTOR)).access([]);
    const settings: TransactionSettings = { company: access, actorId: "7a6b5c4d-3e2f-4a1b-8c9d-0e1f2a3b4c5d", actorKind: "user", channel: "rest" };
    await expect(database.write(settings, () => Promise.resolve(commit(1)))).rejects.toEqual(new Error("A transaction in a company acts as the person of its company access."));
    expect(connection.sent).toEqual([]);
  });

  it("sets the company of an access of its actor", async () => {
    const { connection, values } = recording();
    const database = databaseOver(poolOf(connection), () => undefined);
    const access = (await testMembership(COMPANY, ACTOR)).access([]);
    expect(await database.read({ company: access, actorId: ACTOR, actorKind: "integration", via: { kind: "mcp-client", id: TOKEN }, channel: "mcp" }, () => Promise.resolve(commit(1)))).toBe(1);
    expect(values[1]).toEqual([COMPANY, ACTOR, "integration", "mcp", "mcp-client", TOKEN]);
  });
});

// An integration acts through an API token, an MCP client or a compatible
// client, and names it in its transaction: the via (decision 2). A user and
// the system user name none. The database refuses a write otherwise
// (modules/audit/via.db.test.ts), and the layer refuses the transaction
// before any statement, a read too.
describe("the via of a transaction", () => {
  const ACTOR = "4f3e2d1c-0b9a-4876-9543-210fedcba987";
  const VIA_MISSING = new Error("An integration acts through an API token, an MCP client or a compatible client: its transaction names the via.");
  const VIA_NOT_ITS = new Error("Only an integration acts through a token or a client: a transaction of a user or of the system user names no via.");

  it("sets the via of an integration, and none for a user or the system user", async () => {
    const { connection, values } = recording();
    const database = databaseOver(poolOf(connection), () => undefined);
    await database.write({ actorId: ACTOR, actorKind: "integration", via: { kind: "api-token", id: TOKEN }, channel: "rest" }, () => Promise.resolve(commit(1)));
    await database.write({ actorId: ACTOR, actorKind: "integration", via: { kind: "compatible-client", id: TOKEN }, channel: "compatible" }, () => Promise.resolve(commit(1)));
    await database.read({ actorId: ACTOR, actorKind: "user", channel: "rest" }, () => Promise.resolve(commit(1)));
    await database.person("write", { actorId: ACTOR, actorKind: "system", channel: "mcp" }, () => Promise.resolve(commit(1)));
    await database.read({ channel: "mcp" }, () => Promise.resolve(commit(1)));
    expect(values.filter((sent) => sent.length > 0)).toEqual([
      ["", ACTOR, "integration", "rest", "api-token", TOKEN],
      ["", ACTOR, "integration", "compatible", "compatible-client", TOKEN],
      ["", ACTOR, "user", "rest", "", ""],
      ["", ACTOR, "system", "mcp", "", ""],
      ["", "", "", "mcp", "", ""],
    ]);
  });

  it("refuses an integration without a via, and a user or the system user with one, and sends no statement", async () => {
    const via = { kind: "api-token", id: TOKEN } as const;
    for (const [settings, refusal] of [
      [{ actorId: ACTOR, actorKind: "integration", channel: "rest" }, VIA_MISSING],
      [{ actorId: ACTOR, actorKind: "user", via, channel: "rest" }, VIA_NOT_ITS],
      [{ actorId: ACTOR, actorKind: "system", via, channel: "mcp" }, VIA_NOT_ITS],
      [{ channel: "rest", via }, VIA_NOT_ITS],
    ] as const) {
      const connection = new FakeConnection(answered);
      const database = databaseOver(poolOf(connection), () => undefined);
      const given = settings as unknown as TransactionSettings & PersonSettings;
      await expect(database.read(given, () => Promise.resolve(commit(1)))).rejects.toEqual(refusal);
      await expect(database.write(given, () => Promise.resolve(commit(1)))).rejects.toEqual(refusal);
      await expect(database.person("write", given, () => Promise.resolve(commit(1)))).rejects.toEqual(refusal);
      expect(connection.sent).toEqual([]);
    }
  });

  it("lets a lookup act as an integration only with its via, and as a user only without one, before any statement", async () => {
    const { connection, values } = recording();
    const database = databaseOver(poolOf(connection), () => undefined);
    const refused = await database.lookup("rest", async (tx) => {
      const missing = await tx.actAs(ACTOR, "integration").then(() => undefined, (error: unknown) => error);
      const notIts = await tx.actAs(ACTOR, "user", { kind: "api-token", id: TOKEN }).then(() => undefined, (error: unknown) => error);
      await tx.actAs(ACTOR, "integration", { kind: "mcp-client", id: TOKEN });
      return commit([missing, notIts]);
    });
    expect(refused).toEqual([VIA_MISSING, VIA_NOT_ITS]);
    // BEGIN, the settings, the one actAs that passed, and COMMIT.
    expect(connection.sent).toEqual(["BEGIN", "SELECT", "SELECT", "COMMIT"]);
    expect(values[2]).toEqual([ACTOR, "integration", "mcp-client", TOKEN]);
  });
});

// A service account of a compatible client is nobody's person (issue #14,
// plan 2.17). It acts in its one company as itself, an integration through
// its client. A lookup enters that company with the account's entry, which
// sets the company, the actor and the via in one statement; every later
// transaction takes the account's access. The via service-account goes with
// those two and with nothing else, so no person ever acts under it.
describe("a service account", () => {
  const COMPANY = "5d1e7c3a-9b2f-4e8d-a6c4-1f0e2d3c4b5a";
  const ACCOUNT = "2c1b0a9f-8e7d-4c6b-9a5f-4e3d2c1b0a9f";
  const CLIENT = "7f6e5d4c-3b2a-4190-8f7e-6d5c4b3a2918";
  const PERSON = "4f3e2d1c-0b9a-4876-9543-210fedcba987";
  const ROW: ServiceAccountRow = { kind: "serviceAccount", consent_company_id: COMPANY, service_account_id: ACCOUNT, account_number: 41, compatible_client_id: CLIENT };
  const NOT_ITS_OWN = new Error("A service account's transaction names the account's access, the account as its actor, and its client as the via service-account. No other transaction names that via.");
  const NOT_HERE = new Error("tx.enter takes only a membership that the one membership function gave in this transaction (modules/memberships/resolve.ts).");

  /** The account's access, from an entry of no real transaction. */
  function access(): ServiceAccess {
    const none: Queryable = { query: () => Promise.reject(new Error("The entry asks nothing.")) };
    return serviceAccountEntry(none, ROW).access(["company:read"]);
  }

  it("enters its company in the lookup that found its token, as itself and through its client, in one statement", async () => {
    const { connection, values } = recording();
    const database = databaseOver(poolOf(connection), () => undefined);
    await database.lookup("compatible", async (tx) => {
      await tx.enter(serviceAccountEntry(tx, ROW));
      return commit(undefined);
    });
    // BEGIN, the settings, the entry, and COMMIT.
    expect(connection.sent).toEqual(["BEGIN", "SELECT", "SELECT", "COMMIT"]);
    expect(values[2]).toEqual([COMPANY, ACCOUNT, "integration", "service-account", CLIENT]);
  });

  it("enters once, never after the lookup set a person, and lets the lookup set none after it", async () => {
    const { connection, values } = recording();
    const database = databaseOver(poolOf(connection), () => undefined);
    const after = await database.lookup("compatible", async (tx) => {
      const entry = serviceAccountEntry(tx, ROW);
      await tx.enter(entry);
      return commit([await failureOf(tx.enter(entry)), await failureOf(tx.actAs(PERSON, "integration", { kind: "compatible-client", id: CLIENT }))]);
    });
    expect(after).toEqual([
      new Error("The lookup has entered its company already. A lookup enters one company."),
      new Error("The lookup acts as a service account, which is nobody's person."),
    ]);
    expect(values).toHaveLength(4);
    const before = await database.lookup("compatible", async (tx) => {
      await tx.actAs(PERSON, "integration", { kind: "compatible-client", id: CLIENT });
      return commit(await failureOf(tx.enter(serviceAccountEntry(tx, ROW))));
    });
    expect(before).toEqual(new Error("The lookup acts as a person, so it enters no company as a service account."));
  });

  it("enters with no entry of another transaction, with no plain object, and in no person's transaction", async () => {
    const { connection } = recording();
    const database = databaseOver(poolOf(connection), () => undefined);
    let earlier: ServiceAccountEntry | undefined;
    await database.lookup("compatible", (tx) => {
      earlier = serviceAccountEntry(tx, ROW);
      return Promise.resolve(commit(undefined));
    });
    const refused = await database.lookup("compatible", async (tx) => {
      const plain = Object.fromEntries(Object.entries(serviceAccountEntry(tx, ROW)));
      return commit([await failureOf(tx.enter(earlier as unknown as ResolvedMembership)), await failureOf(tx.enter(plain as unknown as ResolvedMembership))]);
    });
    expect(refused).toEqual([NOT_HERE, NOT_HERE]);
    const person = await database.person("write", { actorId: PERSON, actorKind: "user", channel: "rest" }, async (tx) =>
      commit(await failureOf(tx.enter(serviceAccountEntry(tx, ROW) as unknown as ResolvedMembership))),
    );
    expect(person).toEqual(NOT_HERE);
    expect(connection.sent.filter((sent) => sent === "SELECT")).toHaveLength(3);
  });

  it("works in its company with its own access, as itself and through its client", async () => {
    const { connection, values } = recording();
    const database = databaseOver(poolOf(connection), () => undefined);
    const settings: TransactionSettings = { company: access(), actorId: ACCOUNT, actorKind: "integration", via: { kind: "service-account", id: CLIENT }, channel: "compatible" };
    expect(await database.write(settings, () => Promise.resolve(commit(1)))).toBe(1);
    expect(values[1]).toEqual([COMPANY, ACCOUNT, "integration", "compatible", "service-account", CLIENT]);
  });

  it("is refused before any statement as another actor, kind or via, with a person's access, and in no company", async () => {
    const via = { kind: "service-account", id: CLIENT } as const;
    const own = { company: access(), actorId: ACCOUNT, actorKind: "integration", via, channel: "compatible" } as const;
    const person = (await testMembership(COMPANY, ACCOUNT)).access([]);
    const inNoCompany = { actorId: ACCOUNT, actorKind: "integration", via, channel: "compatible" } as const;
    const { connection } = recording();
    const database = databaseOver(poolOf(connection), () => undefined);
    for (const settings of [
      { ...own, actorId: PERSON },
      { ...own, actorKind: "user" },
      { ...own, via: undefined },
      { ...own, via: { kind: "compatible-client", id: CLIENT } },
      { ...own, via: { kind: "service-account", id: PERSON } },
      { ...own, company: person },
      inNoCompany,
    ]) {
      const given = settings as unknown as TransactionSettings & PersonSettings;
      expect(await failureOf(database.read(given, () => Promise.resolve(commit(1))))).toEqual(NOT_ITS_OWN);
      expect(await failureOf(database.write(given, () => Promise.resolve(commit(1))))).toEqual(NOT_ITS_OWN);
    }
    expect(await failureOf(database.person("read", inNoCompany, () => Promise.resolve(commit(1))))).toEqual(NOT_ITS_OWN);
    expect(connection.sent).toEqual([]);
    // Nor does a lookup act as a person through a service account.
    const acting = await database.lookup("compatible", async (tx) => commit(await failureOf(tx.actAs(PERSON, "integration", via))));
    expect(acting).toEqual(NOT_ITS_OWN);
  });
});
