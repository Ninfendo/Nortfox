// SPDX-License-Identifier: AGPL-3.0-only

// The runner's steps, in their order, with a database that records what it
// was asked (operation.db.test.ts runs them on PostgreSQL). A public entry
// reads no data; a call with no actor gets 401 and one without the
// permission 403 before any of its input is read; a bad input gets 400 with
// every field problem before the database is asked; then one transaction,
// the handler, and the output's check inside it. A write with a key holds
// the key while it runs, looks it up, and stores it with the checked answer
// before it commits; a refusal of the ledger is a rule's refusal or a fault.

import { CHALLENGES, NoBody, defineListOperation, defineOperation, getCompany, getHealth, personal, secret, type FieldIssue } from "@nortfox/contract";
import { message } from "@nortfox/i18n";
import type { QueryResult, QueryResultRow } from "pg";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { CURSOR_KEY, FINGERPRINT_KEY, TEST_NOW, personOf, principalOf, runnerDeps, testListAccounts, testListAccountsHandler, testMembership } from "../../test/api.ts";
import { testEndSession, testGetPerson, testGetThing, testSignIn } from "../../test/shapes.ts";
import type { CookieEffect } from "../auth/cookies.ts";
import { ServerBusy } from "../auth/password.ts";
import { commit, type Ending, type PersonSettings, type PersonWork, type Queryable, type TransactionSettings, type Work } from "../db/database.ts";
import { codeOf } from "../db/refusals.ts";
import { getCompanyHandler } from "../modules/companies/get-company.ts";
import { healthHandler } from "../modules/status/health.ts";
import type { AfterAnswerTask } from "./after-answer.ts";
import type { Principal, RequestContext } from "./context.ts";
import { readCursor, signCursor } from "./cursor.ts";
import { requestHash } from "./idempotency.ts";
import {
  authorize,
  companyNotAvailable,
  bankIdFailed,
  bankIdUnavailable,
  credentialEnded,
  handleData,
  handleList,
  handleNone,
  handlePerson,
  handlePersonList,
  handlePublic,
  inputMembership,
  invalidInput,
  newCompanyId,
  ok,
  refused,
  runOperation,
  tooManyAttempts,
  type Answer,
  type CheckCall,
  type Handler,
  type ListCall,
  type NoneCall,
  type OperationCall,
  type PageResult,
  type PersonCall,
  type PersonOptions,
  type RuleRefusal,
} from "./operation.ts";

/** The challenge of an operation that a token may call by its scope: the session cookie's, and the bearer token's beside it. */
const TOKEN_CHALLENGE = `${CHALLENGES.sessionCookie}, ${CHALLENGES.bearer}`;

const COMPANY = "5d1e7c3a-9b2f-4e8d-a6c4-1f0e2d3c4b5a";
const CONTEXT: RequestContext = { ...(await principalOf(COMPANY, { kind: "user" })), channel: "mcp" };
const COMPANY_ROW = { id: COMPANY, name: "Testbolaget Alfa AB", organizationNumber: "556000-0167", databaseNumber: 7 };

/** How the fake transaction answers a query: with rows, or by refusing it. */
type Answering = (text: string, values: readonly unknown[]) => readonly QueryResultRow[];

function answersNothing(): never {
  throw new Error("The fake transaction runs no query.");
}

/**
 * A database that runs the work on a fake transaction, and records each
 * transaction and each query. The transaction answers each query as
 * `answering` says; by default it refuses every one.
 */
function recordingDatabase(answering: Answering = answersNothing) {
  const transactions: { mode: "read" | "write"; settings: TransactionSettings; ended?: "commit" | "rollback" | "throw" }[] = [];
  const queries: { transaction: number; text: string; values: readonly unknown[] }[] = [];
  const run =
    (mode: "read" | "write") =>
    async <T>(settings: TransactionSettings, work: Work<T>): Promise<T> => {
      const transaction: (typeof transactions)[number] = { mode, settings };
      const index = transactions.push(transaction) - 1;
      const tx: Queryable = {
        query: <Row extends QueryResultRow>(text: string, values: readonly unknown[] = []) => {
          queries.push({ transaction: index, text, values });
          // A throw of `answering` rejects the query, as a refused statement does.
          return Promise.resolve().then(() => ({ rows: answering(text, values) }) as QueryResult<Row>);
        },
      };
      let ending: Ending<T>;
      try {
        ending = await work(tx);
      } catch (error) {
        transaction.ended = "throw";
        throw error;
      }
      transaction.ended = ending.commit ? "commit" : "rollback";
      return ending.value;
    };
  /** The companies that a person's transaction entered or made, in order. */
  const companies: string[] = [];
  const person = <T>(mode: "read" | "write", settings: PersonSettings, work: PersonWork<T>): Promise<T> =>
    run(mode)(settings, (tx) =>
      work({
        query: (text, values) => tx.query(text, values),
        enter: (membership) => {
          companies.push(`entered ${membership.companyId}`);
          return Promise.resolve();
        },
        inNewCompany: (made) => {
          companies.push(`made ${NEW_COMPANY}`);
          return made(NEW_COMPANY);
        },
      }),
    );
  return {
    transactions,
    queries,
    companies,
    database: { read: run("read"), write: run("write"), person, lookup: () => Promise.reject(new Error("The runner runs no lookup.")), end: () => Promise.resolve() },
  };
}

/** The id the fake database gives a company that a person's transaction makes. */
const NEW_COMPANY = "0c9b8a7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d";

function call(context: RequestContext | undefined, query: Record<string, unknown> = {}, problems?: readonly FieldIssue[]): OperationCall {
  return { context, input: problems === undefined ? { query, body: undefined } : { query, body: undefined, problems }, idempotency: "none" };
}

/** A list handler that records the page it was asked for, and answers one fixed page. */
function listRecording(result: PageResult<{ id: string; number: number; description: string }>) {
  const pages: ListCall["page"][] = [];
  const handler = handleList(testListAccounts, (listCall) => {
    pages.push(listCall.page);
    return Promise.resolve(ok(result));
  });
  return { pages, handler };
}

/** The text of a rule's refusal in these tests: the runner passes it on as it is. */
const RULE_TEXT = message("problem.immutable-field");

const UNKNOWN: FieldIssue = { code: "unknown-parameter", text: "unknown-field", pointer: "/x", data: { value: "1" } };

describe("authorize", () => {
  it("lets anyone call a public operation", () => {
    expect(authorize(getHealth, undefined)).toBeUndefined();
  });

  it("lets anyone call an operation that runs before sign-in, with a principal or without", () => {
    expect(authorize(testSignIn, undefined)).toBeUndefined();
    expect(authorize(testSignIn, personOf())).toBeUndefined();
  });

  it("lets a signed-in person call a signed-in operation, with a company or without, and refuses no actor", async () => {
    expect(authorize(testGetPerson, undefined)).toEqual({ kind: "authentication-required", challenge: TOKEN_CHALLENGE });
    expect(authorize(testGetPerson, personOf())).toBeUndefined();
    expect(authorize(testGetPerson, await principalOf(COMPANY, { permissions: [] }))).toBeUndefined();
  });

  it("refuses a person whose credential names no company an operation in the credential's company, before its permission", () => {
    expect(authorize(getCompany, personOf())).toEqual({ kind: "company-required" });
  });

  it("refuses no actor, then an actor without the permission", async () => {
    expect(authorize(getCompany, undefined)).toEqual({ kind: "authentication-required", challenge: TOKEN_CHALLENGE });
    expect(authorize(getCompany, await principalOf(COMPANY, { permissions: ["test:read"] }))).toEqual({
      kind: "permission-missing",
      permission: "company:read",
    });
    expect(authorize(getCompany, await principalOf(COMPANY, { permissions: ["company:read"] }))).toBeUndefined();
  });

  // Issue 12, "Companies and members": every access check goes through the
  // one membership function. A principal's company access is made only from
  // a membership that it gave (modules/memberships/resolve.ts). A principal
  // whose access is anything else is a fault of the server, for every kind
  // of operation, before any refusal.
  it("refuses a principal whose company access is a plain object, also a copy of a real one, for every kind of operation", async () => {
    const real = await principalOf(COMPANY, { kind: "user", permissions: ["company:read"] });
    const plain = {
      ...personOf(),
      company: { companyId: COMPANY, membershipId: "3f2e1d0c-9b8a-4c7d-8e6f-5a4b3c2d1e0f", adminLevel: "owner", permissions: new Set(["company:read"]) },
    } as unknown as Principal;
    const copied = { ...real, company: Object.fromEntries(Object.entries(real.company)) } as unknown as Principal;
    const madeElsewhere = new Error("The principal's company access was not made from the one membership function's answer (modules/memberships/resolve.ts).");
    for (const principal of [plain, copied]) {
      for (const operation of [getHealth, testSignIn, testGetPerson, getCompany]) {
        expect(() => authorize(operation, principal)).toThrow(madeElsewhere);
      }
    }
    expect(authorize(getCompany, real)).toBeUndefined();
  });

  it("runs nothing for a principal whose company access is a plain object, and asks no database", async () => {
    const { database, transactions } = recordingDatabase();
    const plain = { ...CONTEXT, company: { companyId: COMPANY, permissions: new Set(["company:read"]) } } as unknown as RequestContext;
    await expect(runOperation(getCompanyHandler, call(plain), runnerDeps(database))).rejects.toThrow(
      "The principal's company access was not made from the one membership function's answer",
    );
    expect(transactions).toEqual([]);
  });
});

describe("the handlers' kinds", () => {
  it("refuses a handler whose kind does not fit its operation", () => {
    const answer = () => Promise.resolve(refused({ code: "x", detail: RULE_TEXT }));
    expect(() => handlePublic(getCompany, answer)).toThrow("getCompany needs a permission, so it takes a data handler.");
    expect(() => handleData(getHealth, answer)).toThrow("getHealth is public, so it takes a public handler.");
    expect(() => handleData(testListAccounts, answer)).toThrow("testListAccounts is a list, so it takes a list handler.");
    expect(() => handleList(getCompany, answer)).toThrow("getCompany needs a permission, so it takes a data handler.");
    expect(() => handleList(getHealth, answer)).toThrow("getHealth is public, so it takes a public handler.");
    expect(() => handleNone(getCompany, answer)).toThrow("getCompany needs a permission, so it takes a data handler.");
    expect(() => handlePerson(getHealth, answer)).toThrow("getHealth is public, so it takes a public handler.");
    expect(() => handleData(testSignIn, answer)).toThrow("testSignIn runs before sign-in, so it takes a none handler.");
    expect(() => handlePublic(testSignIn, answer)).toThrow("testSignIn runs before sign-in, so it takes a none handler.");
    expect(() => handleList(testGetPerson, answer)).toThrow("testGetPerson needs a signed-in person, so it takes a person handler.");
    expect(() => handleNone(testGetPerson, answer)).toThrow("testGetPerson needs a signed-in person, so it takes a person handler.");
    expect(() => handlePersonList(testGetPerson, answer)).toThrow("testGetPerson needs a signed-in person, so it takes a person handler.");
  });

  it("takes a person-list handler for a list of a signed-in person, which works in no company", () => {
    const listMine = (company: "none" | "current") =>
      defineListOperation({
        id: "testListMine",
        method: "get",
        path: "/v1/test-mine",
        tags: ["test"],
        summary: "List mine",
        description: "Lists mine.",
        item: z.strictObject({ id: z.uuid() }),
        permission: "signed-in",
        company,
        tool: "Lists mine.",
      });
    const answer = () => Promise.resolve(refused({ code: "x", detail: RULE_TEXT }));
    expect(handlePersonList(listMine("none"), answer).kind).toBe("person-list");
    expect(() => handlePerson(listMine("none"), answer)).toThrow("testListMine is a list of a signed-in person, so it takes a person-list handler.");
    expect(() => handleList(listMine("none"), answer)).toThrow("testListMine is a list of a signed-in person, so it takes a person-list handler.");
    expect(() => handlePersonList(listMine("current"), answer)).toThrow('testListMine is a list of a signed-in person, which works in no company: its company source is "none".');
  });

  it("gives a handler the company of its source, and refuses to give another", async () => {
    const membership = await testMembership(COMPANY, randomUUID());
    expect(inputMembership({ kind: "input", membership })).toBe(membership);
    expect(newCompanyId({ kind: "new", companyId: COMPANY })).toBe(COMPANY);
    expect(() => inputMembership({ kind: "none" })).toThrow("The operation takes its company from its input, and the runner gave the company none.");
    expect(() => newCompanyId({ kind: "input", membership })).toThrow("The operation makes its company, and the runner gave the company input.");
  });
});

describe("runOperation", () => {
  it("runs a public entry with no context and no database, and checks its output", async () => {
    const { database, transactions } = recordingDatabase();
    const outcome = await runOperation(healthHandler("1.0.0"), call(undefined), runnerDeps(database));
    expect(outcome).toEqual({ ok: true, status: 200, output: { status: "ok", version: "1.0.0" } });
    expect(transactions).toEqual([]);
  });

  it("refuses a public entry's bad input with every problem", async () => {
    const { database } = recordingDatabase();
    const outcome = await runOperation(healthHandler("1.0.0"), call(undefined, { y: 1 }, [UNKNOWN]), runnerDeps(database));
    expect(outcome).toEqual({
      ok: false,
      refusal: {
        kind: "invalid",
        problems: [UNKNOWN, { code: "unknown-field", text: "unknown-field", pointer: "/y", data: {} }],
      },
    });
  });

  it("gives a public handler's refusal as a rule's refusal, and throws on its bad output", async () => {
    const { database } = recordingDatabase();
    const refusing = handlePublic(getHealth, () => Promise.resolve(refused({ code: "down", detail: RULE_TEXT })));
    expect(await runOperation(refusing, call(undefined), runnerDeps(database))).toEqual({
      ok: false,
      refusal: { kind: "rule", refusal: { code: "down", detail: RULE_TEXT } },
    });
    const bad = handlePublic(getHealth, () => Promise.resolve(ok({ status: "ok", version: 1 } as unknown as { status: "ok"; version: string })));
    await expect(runOperation(bad, call(undefined), runnerDeps(database))).rejects.toThrow(
      "The output of getHealth does not fit its schema",
    );
  });

  it("refuses no actor with 401 before it reads any input, and asks no database", async () => {
    const { database, transactions } = recordingDatabase();
    const outcome = await runOperation(getCompanyHandler, call(undefined, { limit: "abc" }, [UNKNOWN]), runnerDeps(database));
    expect(outcome).toEqual({ ok: false, refusal: { kind: "authentication-required", challenge: TOKEN_CHALLENGE } });
    expect(transactions).toEqual([]);
  });

  it("refuses an actor without the permission with 403 before it reads any input, and asks no database", async () => {
    const { database, transactions } = recordingDatabase();
    const context: RequestContext = { ...(await principalOf(COMPANY, { kind: "user", permissions: ["test:read"] })), channel: "mcp" };
    const outcome = await runOperation(getCompanyHandler, call(context, { limit: "abc" }, [UNKNOWN]), runnerDeps(database));
    expect(outcome).toEqual({ ok: false, refusal: { kind: "permission-missing", permission: "company:read" } });
    expect(transactions).toEqual([]);
  });

  it("refuses a bad input with the reader's problems and then the schema's, and asks no database", async () => {
    const { database, transactions } = recordingDatabase();
    const outcome = await runOperation(testListAccountsHandler, call(CONTEXT, { limit: "abc", cursor: 5 }, [UNKNOWN]), runnerDeps(database));
    expect(outcome).toEqual({
      ok: false,
      refusal: {
        kind: "invalid",
        problems: [
          UNKNOWN,
          { code: "invalid-type", text: "type", pointer: "/limit", data: { expected: "number", value: "abc" } },
          { code: "invalid-type", text: "type", pointer: "/cursor", data: { expected: "string", value: 5 } },
        ],
      },
    });
    expect(transactions).toEqual([]);
  });

  it("refuses a limit that is not a whole number with not-an-integer", async () => {
    const { database } = recordingDatabase();
    const outcome = await runOperation(testListAccountsHandler, call(CONTEXT, { limit: 1.5 }), runnerDeps(database));
    expect(outcome).toEqual({
      ok: false,
      refusal: {
        kind: "invalid",
        problems: [{ code: "not-an-integer", text: "whole-number", pointer: "/limit", data: { expected: "integer", value: 1.5 } }],
      },
    });
  });

  it.each([
    [undefined, 100],
    [1, 1],
    [500, 500],
    [0, 100],
    [-1, 100],
    [501, 100],
    [1e20, 100],
    [Infinity, 100],
  ])("gives a list's handler the limit %s as %s", async (limit, expected) => {
    const { database } = recordingDatabase();
    const { pages, handler } = listRecording({ items: [], total: 0 });
    const outcome = await runOperation(handler, call(CONTEXT, limit === undefined ? {} : { limit }), runnerDeps(database));
    expect(outcome).toEqual({ ok: true, status: 200, output: { items: [], total: 0 } });
    expect(pages).toEqual([{ limit: expected }]);
  });

  it("refuses a cursor it did not make with cursor-invalid at /cursor, and asks no database", async () => {
    const { database, transactions } = recordingDatabase();
    const foreign = signCursor(CURSOR_KEY, { operationId: "testListAccounts", companyId: "8a7b6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c5d" }, ["a"]);
    const outcome = await runOperation(testListAccountsHandler, call(CONTEXT, { cursor: foreign }), runnerDeps(database));
    expect(outcome).toEqual({
      ok: false,
      refusal: {
        kind: "invalid",
        problems: [
          {
            code: "cursor-invalid",
            text: "cursor",
            pointer: "/cursor",
            data: { value: foreign },
          },
        ],
      },
    });
    expect(transactions).toEqual([]);
  });

  it("gives a list's handler the sort key in its cursor, and signs the next page's", async () => {
    const { database } = recordingDatabase();
    const item = { id: "1e2d3c4b-5a69-4788-9a0b-1c2d3e4f5a6b", number: 1930, description: "FÃ¶retagskonto" };
    const { pages, handler } = listRecording({ items: [item], total: 3, next: ["k"] });
    const cursor = signCursor(CURSOR_KEY, { operationId: "testListAccounts", companyId: COMPANY }, ["j"]);
    const outcome = await runOperation(handler, call(CONTEXT, { limit: 1, cursor }), runnerDeps(database));
    expect(pages).toEqual([{ limit: 1, after: ["j"] }]);
    const output = (outcome as { output: { nextCursor: string } }).output;
    expect(outcome).toEqual({ ok: true, status: 200, output: { items: [item], total: 3, nextCursor: output.nextCursor } });
    expect(readCursor(CURSOR_KEY, { operationId: "testListAccounts", companyId: COMPANY }, output.nextCursor)).toEqual(["k"]);
  });

  it("runs a data handler in one read transaction with the context's company, actor, kind and channel, and commits", async () => {
    const { database, transactions } = recordingDatabase();
    const seen: unknown[] = [];
    const handler = handleData(getCompany, (dataCall, input) => {
      seen.push(dataCall.context, input);
      return Promise.resolve(ok(COMPANY_ROW));
    });
    const outcome = await runOperation(handler, call(CONTEXT), runnerDeps(database));
    expect(outcome).toEqual({ ok: true, status: 200, output: COMPANY_ROW });
    expect(seen).toEqual([CONTEXT, { params: {}, query: {}, body: undefined }]);
    expect(transactions).toEqual([
      {
        mode: "read",
        settings: { company: CONTEXT.company, actorId: CONTEXT.personId, actorKind: "user", channel: "mcp" },
        ended: "commit",
      },
    ]);
  });

  it("rolls back a handler's refusal and gives it as a rule's refusal", async () => {
    const { database, transactions } = recordingDatabase();
    const refusal = { code: "company-closed", detail: RULE_TEXT, pointer: "/name", data: { name: "x" } };
    const handler = handleData(getCompany, () => Promise.resolve(refused(refusal)));
    expect(await runOperation(handler, call(CONTEXT), runnerDeps(database))).toEqual({ ok: false, refusal: { kind: "rule", refusal } });
    expect(transactions.map((transaction) => transaction.ended)).toEqual(["rollback"]);
  });

  it("checks the output inside the transaction, and throws on one that does not fit, so nothing commits", async () => {
    const { database, transactions } = recordingDatabase();
    const handler = handleData(getCompany, () => Promise.resolve(ok({ ...COMPANY_ROW, organizationNumber: "saknas" })));
    await expect(runOperation(handler, call(CONTEXT), runnerDeps(database))).rejects.toThrow(
      "The output of getCompany does not fit its schema: /organizationNumber",
    );
    expect(transactions.map((transaction) => transaction.ended)).toEqual(["throw"]);
  });

  it("throws a handler's error inside the transaction", async () => {
    const { database, transactions } = recordingDatabase();
    const handler = handleData(getCompany, () => Promise.reject(new Error("The handler failed.")));
    await expect(runOperation(handler, call(CONTEXT), runnerDeps(database))).rejects.toThrow("The handler failed.");
    expect(transactions.map((transaction) => transaction.ended)).toEqual(["throw"]);
  });

  it("rolls back a list handler's refusal and gives it as a rule's refusal", async () => {
    const { database, transactions } = recordingDatabase();
    const refusal = { code: "list-closed", detail: RULE_TEXT };
    const handler = handleList(testListAccounts, () => Promise.resolve(refused(refusal)));
    expect(await runOperation(handler, call(CONTEXT), runnerDeps(database))).toEqual({ ok: false, refusal: { kind: "rule", refusal } });
    expect(transactions.map((transaction) => transaction.ended)).toEqual(["rollback"]);
  });

  describe("a write", () => {
    const write = defineOperation({
      id: "testWrite",
      method: "post",
      path: "/v1/test-writes",
      tags: ["test"],
      summary: "Write",
      description: "Writes.",
      body: z.strictObject({ name: z.string() }),
      output: z.strictObject({ name: z.string() }),
      status: 201,
      permission: "test:write",
      tool: "Writes.",
      writes: true,
    });

    /** A handler that records the name of each call, and answers as `answer` says. */
    function writer(answer: (name: string) => Promise<Answer<{ name: string }>> = (name) => Promise.resolve(ok({ name }))) {
      const calls: string[] = [];
      const handler: Handler = handleData(write, (_call, input) => {
        calls.push(input.body.name);
        return answer(input.body.name);
      });
      return { calls, handler };
    }

    function writing(body: unknown, idempotency: OperationCall["idempotency"] = { key: "k-1" }, query: Record<string, unknown> = {}): OperationCall {
      return { context: CONTEXT, input: { query, body, problems: [] }, idempotency };
    }

    const ACCESS = CONTEXT.company;
    if (ACCESS === undefined) {
      throw new Error("The context works in a company.");
    }
    const SETTINGS: TransactionSettings = { company: ACCESS, actorId: CONTEXT.personId, actorKind: "user", channel: "mcp" };
    const HASH = requestHash(FINGERPRINT_KEY, "testWrite", {}, { name: "Kassa" });
    const OTHER_HASH = requestHash(FINGERPRINT_KEY, "testWrite", {}, { name: "Bank" });
    const KEY_ID = "f0e1d2c3-b4a5-4697-8879-6a5b4c3d2e1f";

    function stored(hash: string): QueryResultRow {
      return { request_hash: hash, response_status: 201, response_body: { name: "Kassa" } };
    }

    /**
     * Answers each lookup of a key in the company's keys with the next of
     * `lookups`, each in the person's keys in the company, the company's other
     * table, with the next of `others`, and the key's insert with a row, or
     * with none when another stored it first.
     */
    function keyAnswers(lookups: readonly (readonly QueryResultRow[])[], inserted = true, others: readonly (readonly QueryResultRow[])[] = []): Answering {
      let lookup = 0;
      let other = 0;
      return (text) => {
        if (/^SELECT\b[\s\S]*\bFROM ledger\.idempotency_keys\b/.test(text)) {
          lookup += 1;
          return lookups[lookup - 1] ?? [];
        }
        if (/^SELECT\b[\s\S]*\bFROM access\.idempotency_keys\b[\s\S]*\bkey_company_id = \$2\b/.test(text)) {
          other += 1;
          return others[other - 1] ?? [];
        }
        if (text.startsWith("INSERT INTO ledger.idempotency_keys")) {
          return inserted ? [{ id: KEY_ID }] : [];
        }
        throw new Error(`The fake transaction does not know the query ${text}`);
      };
    }

    function isLookup(query: { readonly text: string }): boolean {
      return query.text.startsWith("SELECT") && query.text.includes("FROM ledger.idempotency_keys");
    }

    function isOtherLookup(query: { readonly text: string }): boolean {
      return query.text.startsWith("SELECT") && query.text.includes("FROM access.idempotency_keys");
    }

    function isInsert(query: { readonly text: string }): boolean {
      return query.text.startsWith("INSERT INTO ledger.idempotency_keys");
    }

    /** An error as PostgreSQL gives a refusal of the ledger. */
    function ledgerError(reason: "period_locked_manual" | "actor_missing", facts: Record<string, unknown>): Error {
      return Object.assign(new Error(reason), { code: codeOf(reason), detail: JSON.stringify(facts) });
    }

    const MISSING_KEY: FieldIssue = {
      code: "idempotency-key-missing",
      text: "idempotency-key-missing",
      pointer: "/idempotencyKey",
      data: { expected: "string" },
    };

    it("refuses a bad body and a missing key at once: the query's problems, the body's, then the key's", async () => {
      const { database, transactions } = recordingDatabase();
      const { handler, calls } = writer();
      expect(await runOperation(handler, writing({ name: 5, other: true }, { key: undefined }, { x: 1 }), runnerDeps(database))).toEqual({
        ok: false,
        refusal: {
          kind: "invalid",
          problems: [
            { code: "unknown-field", text: "unknown-field", pointer: "/x", data: {} },
            { code: "invalid-type", text: "type", pointer: "/name", data: { expected: "string", value: 5 } },
            { code: "unknown-field", text: "unknown-field", pointer: "/other", data: {} },
            MISSING_KEY,
          ],
        },
      });
      expect(transactions).toEqual([]);
      expect(calls).toEqual([]);
    });

    it("refuses a write with no key and one with a broken key, with the key's own problem", async () => {
      const { database, transactions } = recordingDatabase();
      const { handler } = writer();
      expect(await runOperation(handler, writing({ name: "Kassa" }, { key: undefined }), runnerDeps(database))).toEqual({
        ok: false,
        refusal: { kind: "invalid", problems: [MISSING_KEY] },
      });
      expect(await runOperation(handler, writing({ name: "Kassa" }, { key: "two words" }), runnerDeps(database))).toEqual({
        ok: false,
        refusal: {
          kind: "invalid",
          problems: [
            {
              code: "idempotency-key-invalid",
              text: "idempotency-key-form",
              pointer: "/idempotencyKey",
              data: { expected: "string", value: "two words" },
            },
          ],
        },
      });
      expect(transactions).toEqual([]);
    });

    it("with the key policy none, runs the handler in one write transaction on every call, and neither needs nor stores a key", async () => {
      const { database, transactions, queries } = recordingDatabase();
      const { handler, calls } = writer();
      const none: OperationCall = { context: CONTEXT, input: { query: {}, body: { name: "Kassa" } }, idempotency: "none" };
      const deps = runnerDeps(database);
      expect(await runOperation(handler, none, deps)).toEqual({ ok: true, status: 201, output: { name: "Kassa" } });
      expect(await runOperation(handler, none, deps)).toEqual({ ok: true, status: 201, output: { name: "Kassa" } });
      expect(calls).toEqual(["Kassa", "Kassa"]);
      expect(transactions).toEqual([
        { mode: "write", settings: SETTINGS, ended: "commit" },
        { mode: "write", settings: SETTINGS, ended: "commit" },
      ]);
      expect(queries).toEqual([]);
    });

    it("ignores the key policy of a read", async () => {
      const { database, transactions } = recordingDatabase();
      const handler = handleData(getCompany, () => Promise.resolve(ok(COMPANY_ROW)));
      const outcome = await runOperation(handler, { ...call(CONTEXT), idempotency: { key: undefined } }, runnerDeps(database));
      expect(outcome).toEqual({ ok: true, status: 200, output: COMPANY_ROW });
      expect(transactions.map((transaction) => transaction.mode)).toEqual(["read"]);
    });

    it("looks up the key, runs the handler, then stores the key with the request's fingerprint and the checked answer, and commits", async () => {
      const { database, transactions, queries } = recordingDatabase(keyAnswers([[]]));
      const { handler, calls } = writer();
      expect(await runOperation(handler, writing({ name: "Kassa" }), runnerDeps(database))).toEqual({ ok: true, status: 201, output: { name: "Kassa" } });
      expect(calls).toEqual(["Kassa"]);
      expect(transactions).toEqual([{ mode: "write", settings: SETTINGS, ended: "commit" }]);
      expect(queries.map((query) => [isLookup(query), isOtherLookup(query), isInsert(query), query.transaction])).toEqual([
        [true, false, false, 0],
        [false, true, false, 0],
        [false, false, true, 0],
      ]);
      expect(queries[0]?.values).toEqual([CONTEXT.personId, "k-1"]);
      expect(queries[1]?.values).toEqual([CONTEXT.personId, COMPANY, "k-1"]);
      expect(queries[2]?.values).toEqual([COMPANY, "k-1", "testWrite", HASH, 201, '{"name":"Kassa"}']);
    });

    it("refuses a key that the company's other table of keys holds for another write with idempotency-key-reused, and rolls back without running the handler", async () => {
      const { database, transactions, queries } = recordingDatabase(keyAnswers([[]], true, [[stored(OTHER_HASH)]]));
      const { handler, calls } = writer();
      expect(await runOperation(handler, writing({ name: "Kassa" }), runnerDeps(database))).toEqual({
        ok: false,
        refusal: { kind: "idempotency-key-reused" },
      });
      expect(calls).toEqual([]);
      expect(transactions.map((transaction) => transaction.ended)).toEqual(["rollback"]);
      expect(queries.filter(isInsert)).toEqual([]);
    });

    it("replays the stored answer of the same request, and rolls back without running the handler", async () => {
      const { database, transactions, queries } = recordingDatabase(keyAnswers([[stored(HASH)]]));
      const { handler, calls } = writer();
      expect(await runOperation(handler, writing({ name: "Kassa" }), runnerDeps(database))).toEqual({ ok: true, status: 201, output: { name: "Kassa" } });
      expect(calls).toEqual([]);
      expect(transactions).toEqual([{ mode: "write", settings: SETTINGS, ended: "rollback" }]);
      expect(queries.filter(isInsert)).toEqual([]);
    });

    it("refuses a key whose stored request is another with idempotency-key-reused, and rolls back without running the handler", async () => {
      const { database, transactions } = recordingDatabase(keyAnswers([[stored(OTHER_HASH)]]));
      const { handler, calls } = writer();
      expect(await runOperation(handler, writing({ name: "Kassa" }), runnerDeps(database))).toEqual({
        ok: false,
        refusal: { kind: "idempotency-key-reused" },
      });
      expect(calls).toEqual([]);
      expect(transactions.map((transaction) => transaction.ended)).toEqual(["rollback"]);
    });

    it("stores no key for a handler's refusal, and rolls back", async () => {
      const { database, transactions, queries } = recordingDatabase(keyAnswers([[]]));
      const refusal = { code: "name-taken", detail: RULE_TEXT, pointer: "/name" };
      const { handler } = writer(() => Promise.resolve(refused(refusal)));
      expect(await runOperation(handler, writing({ name: "Kassa" }), runnerDeps(database))).toEqual({ ok: false, refusal: { kind: "rule", refusal } });
      expect(transactions.map((transaction) => transaction.ended)).toEqual(["rollback"]);
      expect(queries.filter(isInsert)).toEqual([]);
    });

    it("checks the output before it stores the key: one that does not fit throws, and nothing is stored or committed", async () => {
      const { database, transactions, queries } = recordingDatabase(keyAnswers([[]]));
      const { handler } = writer(() => Promise.resolve(ok({ name: 5 } as unknown as { name: string })));
      await expect(runOperation(handler, writing({ name: "Kassa" }), runnerDeps(database))).rejects.toThrow("The output of testWrite does not fit its schema: /name");
      expect(transactions.map((transaction) => transaction.ended)).toEqual(["throw"]);
      expect(queries.filter(isInsert)).toEqual([]);
    });

    it("answers a ledger rule that the write meets with 422 and its facts in camelCase, with a key and without", async () => {
      const facts = {
        end_date: "2090-06-30",
        source: "all",
        user_id: null,
        set_by: "8a7b6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c5d",
        set_by_kind: "user",
        set_at: "2090-01-02T10:11:12.123456+00:00",
      };
      const rule = {
        kind: "rule",
        refusal: {
          code: "period-locked-manual",
          detail: message("problem.period-locked-manual"),
          data: {
            endDate: "2090-06-30",
            source: "all",
            userId: null,
            setBy: "8a7b6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c5d",
            setByKind: "user",
            setAt: "2090-01-02T10:11:12.123456+00:00",
          },
        },
      };
      const { database, transactions, queries } = recordingDatabase(keyAnswers([[]]));
      const { handler } = writer(() => Promise.reject(ledgerError("period_locked_manual", facts)));
      expect(await runOperation(handler, writing({ name: "Kassa" }), runnerDeps(database))).toEqual({ ok: false, refusal: rule });
      const none: OperationCall = { context: CONTEXT, input: { query: {}, body: { name: "Kassa" } }, idempotency: "none" };
      expect(await runOperation(handler, none, runnerDeps(database))).toEqual({ ok: false, refusal: rule });
      expect(transactions.map((transaction) => transaction.ended)).toEqual(["throw", "throw"]);
      expect(queries.filter(isInsert)).toEqual([]);
    });

    it("throws a ledger reason that is a fault of the server, and any other error", async () => {
      const fault = ledgerError("actor_missing", { setting: "nortfox.actor_id" });
      const { database } = recordingDatabase(keyAnswers([[]]));
      await expect(runOperation(writer(() => Promise.reject(fault)).handler, writing({ name: "Kassa" }), runnerDeps(database))).rejects.toBe(fault);
      const other = Object.assign(new Error("duplicate key value"), { code: "23505" });
      await expect(runOperation(writer(() => Promise.reject(other)).handler, writing({ name: "Kassa" }), runnerDeps(database))).rejects.toBe(other);
    });

    it("refuses a call whose key a running call of the actor holds with 409, before it asks the database", async () => {
      const { database, transactions } = recordingDatabase(keyAnswers([[]]));
      const { handler, calls } = writer();
      const deps = runnerDeps(database);
      const release = deps.keysInFlight.claim(COMPANY, CONTEXT.personId, "k-1");
      expect(await runOperation(handler, writing({ name: "Kassa" }), deps)).toEqual({ ok: false, refusal: { kind: "idempotency-key-in-use" } });
      expect(transactions).toEqual([]);
      expect(calls).toEqual([]);
      release?.();
      expect(await runOperation(handler, writing({ name: "Kassa" }), deps)).toEqual({ ok: true, status: 201, output: { name: "Kassa" } });
    });

    it("lets a write whose handler takes a turn of its company wait for it before it asks the database, and hold it until its transaction has ended", async () => {
      const { database, transactions } = recordingDatabase(keyAnswers([[]]));
      const turn = { name: "test", alone: true };
      const handler = handleData(write, (_call, input) => Promise.resolve(ok({ name: input.body.name })), { turn: () => turn });
      const deps = runnerDeps(database);
      const release = await deps.turns.take(COMPANY, turn);
      const running = runOperation(handler, writing({ name: "Kassa" }), deps);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(transactions).toEqual([]);
      release();
      expect(await running).toEqual({ ok: true, status: 201, output: { name: "Kassa" } });
      expect(transactions.map((transaction) => transaction.ended)).toEqual(["commit"]);
      expect(deps.turns.size).toBe(0);
    });

    it("lets the key go when the call ends: after its answer, its refusal and its throw", async () => {
      const { database } = recordingDatabase(keyAnswers([]));
      const deps = runnerDeps(database);
      const answers = [
        () => Promise.resolve(ok({ name: "Kassa" })),
        () => Promise.resolve(refused({ code: "name-taken", detail: RULE_TEXT })),
        () => Promise.reject(new Error("The handler failed.")),
      ];
      for (const answer of answers) {
        await runOperation(writer(answer).handler, writing({ name: "Kassa" }), deps).catch(() => undefined);
        const held = deps.keysInFlight.claim(COMPANY, CONTEXT.personId, "k-1");
        expect(held).toBeTypeOf("function");
        held?.();
      }
    });

    it("rolls back its own write when another process stored the key first, and replays that key in a new transaction", async () => {
      const { database, transactions, queries } = recordingDatabase(keyAnswers([[], [stored(HASH)]], false));
      const { handler, calls } = writer();
      expect(await runOperation(handler, writing({ name: "Kassa" }), runnerDeps(database))).toEqual({ ok: true, status: 201, output: { name: "Kassa" } });
      expect(calls).toEqual(["Kassa"]);
      expect(transactions).toEqual([
        { mode: "write", settings: SETTINGS, ended: "rollback" },
        { mode: "read", settings: SETTINGS, ended: "commit" },
      ]);
      expect(queries.map((query) => [isLookup(query), isOtherLookup(query), query.transaction])).toEqual([
        [true, false, 0],
        [false, true, 0],
        [false, false, 0],
        [true, false, 1],
      ]);
    });

    it("refuses with idempotency-key-reused when the key that another process stored first is for another request", async () => {
      const { database } = recordingDatabase(keyAnswers([[], [stored(OTHER_HASH)]], false));
      expect(await runOperation(writer().handler, writing({ name: "Kassa" }), runnerDeps(database))).toEqual({
        ok: false,
        refusal: { kind: "idempotency-key-reused" },
      });
    });

    it("throws when the key it could not store is not there either", async () => {
      const { database } = recordingDatabase(keyAnswers([[], []], false));
      await expect(runOperation(writer().handler, writing({ name: "Kassa" }), runnerDeps(database))).rejects.toThrow(
        "Another transaction stored the idempotency key k-1 first, and it is not there.",
      );
    });

    describe("whose answer holds a secret", () => {
      const makeSecret = defineOperation({
        id: "testMakeSecret",
        method: "post",
        path: "/v1/test-secrets",
        tags: ["test"],
        summary: "Make a secret",
        description: "Makes a secret, shown once.",
        body: z.strictObject({ name: z.string() }),
        output: z.strictObject({
          id: z.uuid(),
          name: z.string(),
          token: secret(z.string()),
          codes: z.array(z.strictObject({ code: secret(z.string()), label: z.string() })),
        }),
        status: 201,
        permission: "test:write",
        session: "only",
        tool: "Makes a secret.",
        writes: true,
      });
      const TOKEN = `nft_${"Q".repeat(43)}`;
      const ANSWER = { id: KEY_ID, name: "Kassa", token: TOKEN, codes: [{ code: "1234-5678", label: "first" }] };
      /** The answer as the key keeps it: without the token and the codes. */
      const KEPT = { id: KEY_ID, name: "Kassa", codes: [{ label: "first" }] };
      const SECRET_HASH = requestHash(FINGERPRINT_KEY, "testMakeSecret", {}, { name: "Kassa" });
      const OTHER_SECRET_HASH = requestHash(FINGERPRINT_KEY, "testMakeSecret", {}, { name: "Bank" });

      function maker() {
        const calls: string[] = [];
        const handler: Handler = handleData(makeSecret, (_call, input) => {
          calls.push(input.body.name);
          return Promise.resolve(ok(ANSWER));
        });
        return { calls, handler };
      }

      function keptRow(hash: string): QueryResultRow {
        return { request_hash: hash, response_status: 201, response_body: KEPT };
      }

      it("answers the secret the first time, and stores the answer without it", async () => {
        const { database, transactions, queries } = recordingDatabase(keyAnswers([[]]));
        expect(await runOperation(maker().handler, writing({ name: "Kassa" }), runnerDeps(database))).toEqual({ ok: true, status: 201, output: ANSWER });
        expect(transactions.map((transaction) => transaction.ended)).toEqual(["commit"]);
        expect(queries.filter(isInsert).map((query) => query.values)).toEqual([[COMPANY, "k-1", "testMakeSecret", SECRET_HASH, 201, JSON.stringify(KEPT)]]);
      });

      it("refuses a repeat of the same request with answer-shown-once and the answer it kept, and rolls back without running the handler", async () => {
        const { database, transactions, queries } = recordingDatabase(keyAnswers([[keptRow(SECRET_HASH)]]));
        const { handler, calls } = maker();
        expect(await runOperation(handler, writing({ name: "Kassa" }), runnerDeps(database))).toEqual({ ok: false, refusal: { kind: "answer-shown-once", answer: KEPT } });
        expect(calls).toEqual([]);
        expect(transactions.map((transaction) => transaction.ended)).toEqual(["rollback"]);
        expect(queries.filter(isInsert)).toEqual([]);
      });

      it("refuses the key with another request with idempotency-key-reused, as for any write", async () => {
        const { database } = recordingDatabase(keyAnswers([[keptRow(OTHER_SECRET_HASH)]]));
        expect(await runOperation(maker().handler, writing({ name: "Kassa" }), runnerDeps(database))).toEqual({ ok: false, refusal: { kind: "idempotency-key-reused" } });
      });

      it("refuses with answer-shown-once when another process stored the key first: that answer's secret went to the other request", async () => {
        const { database, transactions } = recordingDatabase(keyAnswers([[], [keptRow(SECRET_HASH)]], false));
        const { handler, calls } = maker();
        expect(await runOperation(handler, writing({ name: "Kassa" }), runnerDeps(database))).toEqual({ ok: false, refusal: { kind: "answer-shown-once", answer: KEPT } });
        expect(calls).toEqual(["Kassa"]);
        expect(transactions.map((transaction) => transaction.ended)).toEqual(["rollback", "commit"]);
      });
    });
  });
});

/** An error as PostgreSQL gives a refusal of the ledger. */
function ledgerRefusal(facts: Record<string, unknown>): Error {
  return Object.assign(new Error("period_locked_manual"), { code: codeOf("period_locked_manual"), detail: JSON.stringify(facts) });
}

describe("runOperation for an operation that runs before sign-in", () => {
  const FACTS = { origin: "https://nortfox.example", ipAddress: "192.0.2.10" };

  /** A call of testSignIn with the e-mail address, the principal and the queue given. */
  function signingIn(principal: RequestContext | undefined, later?: (task: AfterAnswerTask) => void, idempotency: OperationCall["idempotency"] = { key: undefined }): OperationCall {
    return { context: principal, input: { query: {}, body: { email: "anna@example.com" } }, idempotency, request: FACTS, ...(later === undefined ? {} : { later }) };
  }

  /** A handler of testSignIn that records what it was given, and answers as `answer` says. */
  function recording(answer: () => Promise<Answer<{ email: string; signedIn: boolean }>> = () => Promise.resolve(ok({ email: "anna@example.com", signedIn: false }))) {
    const seen: NoneCall[] = [];
    const handler = handleNone(testSignIn, (noneCall) => {
      seen.push(noneCall);
      return answer();
    });
    return { seen, handler };
  }

  it("runs its handler in no transaction of the runner's, and gives it the database, the request's facts, the clock and the call's queue", async () => {
    const { database, transactions } = recordingDatabase();
    const { seen, handler } = recording();
    const queued: AfterAnswerTask[] = [];
    const later = (task: AfterAnswerTask): void => {
      queued.push(task);
    };
    const deps = runnerDeps(database);
    const outcome = await runOperation(handler, signingIn(undefined, later), deps);
    expect(outcome).toEqual({ ok: true, status: 200, output: { email: "anna@example.com", signedIn: false } });
    expect(transactions).toEqual([]);
    const [call] = seen;
    expect(call?.principal).toBeUndefined();
    expect(call?.database).toBe(database);
    expect(call?.request).toEqual(FACTS);
    expect(call?.now()).toEqual(TEST_NOW);
    expect(call?.later).toBe(later);
  });

  it("gives its handler the services: the password wrapper and the install key", async () => {
    const { database } = recordingDatabase();
    const { seen, handler } = recording();
    const deps = runnerDeps(database);
    await runOperation(handler, signingIn(undefined), deps);
    expect(seen[0]?.services).toBe(deps.services);
    expect(seen[0]?.services.installKey.keyId).toBe(9);
  });

  it("gives its handler's own field problems as one 400, and its refusal of an attempt that comes too soon as 429 with the seconds to wait", async () => {
    const { database } = recordingDatabase();
    const problem: FieldIssue = { code: "too-short", text: "too-short-characters", pointer: "/password", data: { minimum: 12 } };
    expect(await runOperation(recording(() => Promise.resolve(invalidInput([problem]))).handler, signingIn(undefined), runnerDeps(database))).toEqual({
      ok: false,
      refusal: { kind: "invalid", problems: [problem] },
    });
    expect(await runOperation(recording(() => Promise.resolve(tooManyAttempts(30))).handler, signingIn(undefined), runnerDeps(database))).toEqual({
      ok: false,
      refusal: { kind: "too-many-attempts", retryAfterSeconds: 30 },
    });
  });

  it("refuses to wait anything but whole seconds, at least one", () => {
    for (const seconds of [0, -1, 1.5, Number.NaN]) {
      expect(() => tooManyAttempts(seconds)).toThrow("The seconds to wait are a whole number of at least 1.");
    }
    expect(tooManyAttempts(1)).toEqual({ ok: false, refusal: { kind: "too-many-attempts", retryAfterSeconds: 1 } });
  });

  it("passes on BankID's failure and BankID's maintenance with its whole seconds to wait, at least one (slice 2f)", async () => {
    const { database } = recordingDatabase();
    expect(await runOperation(recording(() => Promise.resolve(bankIdFailed())).handler, signingIn(undefined), runnerDeps(database))).toEqual({ ok: false, refusal: { kind: "bankid-failed" } });
    expect(await runOperation(recording(() => Promise.resolve(bankIdUnavailable(5))).handler, signingIn(undefined), runnerDeps(database))).toEqual({
      ok: false,
      refusal: { kind: "bankid-unavailable", retryAfterSeconds: 5 },
    });
    for (const seconds of [0, -1, 1.5, Number.NaN]) {
      expect(() => bankIdUnavailable(seconds)).toThrow("The seconds to wait are a whole number of at least 1.");
    }
  });

  it("answers a password wrapper whose queue is full with server-busy and its seconds to wait", async () => {
    const { database } = recordingDatabase();
    expect(await runOperation(recording(() => Promise.reject(new ServerBusy())).handler, signingIn(undefined), runnerDeps(database))).toEqual({
      ok: false,
      refusal: { kind: "server-busy", retryAfterSeconds: 1 },
    });
  });

  it("gives its handler the principal of a session, and empty facts when the surface gives none", async () => {
    const { database } = recordingDatabase();
    const { seen, handler } = recording();
    const context: RequestContext = { ...personOf(), channel: "rest" };
    await runOperation(handler, { context, input: { query: {}, body: { email: "anna@example.com" } }, idempotency: "none" }, runnerDeps(database));
    expect(seen[0]?.principal).toBe(context);
    expect(seen[0]?.request).toEqual({});
  });

  it("takes no idempotency key: a write without one runs, and a key that is not one is not read", async () => {
    const { database } = recordingDatabase();
    const { handler } = recording();
    for (const idempotency of [{ key: undefined }, { key: "two words" }, "none"] as const) {
      expect(await runOperation(handler, signingIn(undefined, undefined, idempotency), runnerDeps(database))).toMatchObject({ ok: true, status: 200 });
    }
  });

  it("refuses its input with every problem before its handler runs", async () => {
    const { database } = recordingDatabase();
    const { seen, handler } = recording();
    const outcome = await runOperation(handler, { context: undefined, input: { query: {}, body: { email: "" }, problems: [UNKNOWN] }, idempotency: { key: undefined } }, runnerDeps(database));
    expect(outcome).toEqual({
      ok: false,
      refusal: {
        kind: "invalid",
        problems: [UNKNOWN, { code: "too-short", text: "too-short-characters", pointer: "/email", data: { minimum: 1, value: "" } }],
      },
    });
    expect(seen).toEqual([]);
  });

  it("gives its handler's refusal, and a refusal of the ledger from a transaction of its own, as a rule's refusal", async () => {
    const { database } = recordingDatabase();
    const refusal = { code: "test-sign-in-refused", detail: RULE_TEXT };
    expect(await runOperation(recording(() => Promise.resolve(refused(refusal))).handler, signingIn(undefined), runnerDeps(database))).toEqual({
      ok: false,
      refusal: { kind: "rule", refusal },
    });
    const ledger = recording(() => Promise.reject(ledgerRefusal({ end_date: "2090-06-30" })));
    expect(await runOperation(ledger.handler, signingIn(undefined), runnerDeps(database))).toMatchObject({
      ok: false,
      refusal: { kind: "rule", refusal: { code: "period-locked-manual", data: { endDate: "2090-06-30" } } },
    });
  });

  it("throws on an output that does not fit, and on any other error of its handler", async () => {
    const { database } = recordingDatabase();
    const bad = recording(() => Promise.resolve(ok({ email: 5 } as unknown as { email: string; signedIn: boolean })));
    await expect(runOperation(bad.handler, signingIn(undefined), runnerDeps(database))).rejects.toThrow("The output of testSignIn does not fit its schema: /email");
    const failure = new Error("The handler failed.");
    await expect(runOperation(recording(() => Promise.reject(failure)).handler, signingIn(undefined), runnerDeps(database))).rejects.toBe(failure);
  });

  it("passes its cookie effects through to the surface", async () => {
    const { database } = recordingDatabase();
    const effects: CookieEffect[] = [
      { kind: "set-session", token: "test-session-token" },
      { kind: "set-device", token: "test-device-token" },
    ];
    const { handler } = recording(() => Promise.resolve(ok({ email: "anna@example.com", signedIn: false }, effects)));
    expect(await runOperation(handler, signingIn(undefined), runnerDeps(database))).toEqual({
      ok: true,
      status: 200,
      output: { email: "anna@example.com", signedIn: false },
      effects,
    });
  });

  it("queues work for after the answer only through the surface's queue: without one, queuing is a fault of the server", async () => {
    const { database } = recordingDatabase();
    const handler = handleNone(testSignIn, ({ later }) => {
      later(() => Promise.resolve());
      return Promise.resolve(ok({ email: "anna@example.com", signedIn: false }));
    });
    await expect(runOperation(handler, signingIn(undefined), runnerDeps(database))).rejects.toThrow(
      "The surface gave this call no queue for work after its answer.",
    );
    const queued: AfterAnswerTask[] = [];
    let ran = false;
    const queuing = handleNone(testSignIn, ({ later }) => {
      later(() => {
        ran = true;
        return Promise.resolve();
      });
      return Promise.resolve(ok({ email: "anna@example.com", signedIn: false }));
    });
    expect(await runOperation(queuing, signingIn(undefined, (task) => queued.push(task)), runnerDeps(database))).toMatchObject({ ok: true });
    expect(queued).toHaveLength(1);
    expect(ran).toBe(false);
  });
});

describe("runOperation for a signed-in person's operation", () => {
  const PERSON: RequestContext = { ...personOf(), channel: "rest" };
  const PERSON_SETTINGS: TransactionSettings = { actorId: PERSON.personId, actorKind: "user", channel: "rest" };

  it("refuses no actor with 401, and asks no database", async () => {
    const { database, transactions } = recordingDatabase();
    const handler = handlePerson(testGetPerson, ({ context }) => Promise.resolve(ok({ personId: context.personId })));
    expect(await runOperation(handler, call(undefined), runnerDeps(database))).toEqual({ ok: false, refusal: { kind: "authentication-required", challenge: TOKEN_CHALLENGE } });
    expect(transactions).toEqual([]);
  });

  it("runs a read in one transaction as the person, in no company, also when the credential names one", async () => {
    const { database, transactions } = recordingDatabase();
    const seen: PersonCall[] = [];
    const handler = handlePerson(testGetPerson, (personCall) => {
      seen.push(personCall);
      return Promise.resolve(ok({ personId: personCall.context.personId }));
    });
    const inCompany: RequestContext = { ...(await principalOf(COMPANY, { kind: "user" })), channel: "mcp" };
    for (const context of [PERSON, inCompany]) {
      expect(await runOperation(handler, { ...call(context), later: () => undefined }, runnerDeps(database))).toEqual({
        ok: true,
        status: 200,
        output: { personId: context.personId },
      });
    }
    expect(transactions).toEqual([
      { mode: "read", settings: PERSON_SETTINGS, ended: "commit" },
      { mode: "read", settings: { actorId: inCompany.personId, actorKind: "user", channel: "mcp" }, ended: "commit" },
    ]);
    expect(seen[1]?.context).toBe(inCompany);
    expect(seen[0]?.now()).toEqual(TEST_NOW);
    expect(seen[0]?.later).toBeTypeOf("function");
  });

  // A compatible client's request carries no idempotency key: /3 has none.
  // So a person's operation called there asks nothing of a key, and a key
  // that comes with such a credential all the same is a fault of the server.
  it("runs an operation called through a compatible client, which sends no key, and takes a key there for a fault", async () => {
    const compatible: RequestContext = {
      ...(await principalOf(COMPANY, { via: { kind: "compatible-client", id: "8b7a6c5d-4e3f-4210-9fed-cba987654321" } })),
      credential: {
        kind: "compatible-token",
        tokenId: "1f2e3d4c-5b6a-4798-8a9b-0c1d2e3f4a5b",
        clientId: "nfg_AbCd1234",
        clientName: "Testprogrammet",
        consentId: "2a3b4c5d-6e7f-4801-92a3-b4c5d6e7f809",
        scopes: new Set(["profile"]),
      },
      channel: "compatible",
    };
    const settings = { actorId: compatible.personId, actorKind: "integration", via: compatible.via, channel: "compatible" };
    const { database, transactions } = recordingDatabase();
    const read = handlePerson(testGetPerson, ({ context }) => Promise.resolve(ok({ personId: context.personId })));
    expect(await runOperation(read, call(compatible), runnerDeps(database))).toEqual({ ok: true, status: 200, output: { personId: compatible.personId } });
    const testNoteThing = defineOperation({
      id: "testNoteThing",
      method: "post",
      path: "/v1/test-notes",
      tags: ["test"],
      summary: "Note a thing",
      description: "Notes a thing for the person. Only the tests serve it.",
      output: NoBody,
      status: 204,
      permission: "signed-in",
      scope: "profile",
      tool: "Notes a thing for the person. Only the tests serve it.",
      writes: true,
    });
    const write = handlePerson(testNoteThing, () => Promise.resolve(ok({})));
    expect(await runOperation(write, call(compatible), runnerDeps(database))).toMatchObject({ ok: true, status: 204 });
    expect(transactions).toEqual([
      { mode: "read", settings, ended: "commit" },
      { mode: "write", settings, ended: "commit" },
    ]);
    const keyed: OperationCall = { ...call(compatible), idempotency: { key: "k-1" } };
    await expect(Promise.resolve().then(() => runOperation(write, keyed, runnerDeps(database)))).rejects.toThrow("The compatible API takes no idempotency key, and this call has one.");
    expect(transactions).toHaveLength(2);
  });

  /** Answers each lookup of a person's key with the next of `lookups`, and the key's insert with a row. */
  function personKeyAnswers(lookups: readonly (readonly QueryResultRow[])[]): Answering {
    let lookup = 0;
    return (text) => {
      if (/^SELECT\b[\s\S]*\bFROM access\.idempotency_keys\b/.test(text)) {
        lookup += 1;
        return lookups[lookup - 1] ?? [];
      }
      if (text.startsWith("INSERT INTO access.idempotency_keys")) {
        return [{ id: "f0e1d2c3-b4a5-4697-8879-6a5b4c3d2e1f" }];
      }
      throw new Error(`The fake transaction does not know the query ${text}`);
    };
  }

  const ending = (): Promise<Answer<Record<string, never>>> => Promise.resolve(ok({}, [{ kind: "clear-session" }]));

  it("keeps a write's key per person: looks it up and stores it in access.idempotency_keys, in no company, and passes its effects on", async () => {
    const { database, transactions, queries } = recordingDatabase(personKeyAnswers([[]]));
    const handler = handlePerson(testEndSession, ending);
    const outcome = await runOperation(handler, { context: PERSON, input: { query: {}, body: undefined }, idempotency: { key: "k-1" } }, runnerDeps(database));
    expect(outcome).toEqual({ ok: true, status: 204, output: {}, effects: [{ kind: "clear-session" }] });
    expect(transactions).toEqual([{ mode: "write", settings: PERSON_SETTINGS, ended: "commit" }]);
    expect(queries.map((query) => [query.text.split(/\s+/).slice(0, 4).join(" "), query.values])).toEqual([
      ["SELECT request_hash, response_status, response_body", [PERSON.personId, "k-1"]],
      ["INSERT INTO access.idempotency_keys (idempotency_key,", ["k-1", "testEndSession", requestHash(FINGERPRINT_KEY, "testEndSession", {}, undefined), 204, "{}"]],
    ]);
  });

  it("claims a person's key in no company: a running call of the person in another scope does not hold it", async () => {
    const { database } = recordingDatabase(personKeyAnswers([]));
    const deps = runnerDeps(database);
    const handler = handlePerson(testEndSession, ending);
    const sent: OperationCall = { context: PERSON, input: { query: {}, body: undefined }, idempotency: { key: "k-1" } };
    const inCompany = deps.keysInFlight.claim(COMPANY, PERSON.personId, "k-1");
    expect(await runOperation(handler, sent, deps)).toMatchObject({ ok: true, status: 204 });
    inCompany?.();
    const held = deps.keysInFlight.claim("", PERSON.personId, "k-1");
    expect(await runOperation(handler, sent, deps)).toEqual({ ok: false, refusal: { kind: "idempotency-key-in-use" } });
    held?.();
  });

  it("replays a person's stored answer, without running the handler and without its effects", async () => {
    const stored = { request_hash: requestHash(FINGERPRINT_KEY, "testEndSession", {}, undefined), response_status: 204, response_body: {} };
    const { database, transactions } = recordingDatabase(personKeyAnswers([[stored]]));
    let runs = 0;
    const handler = handlePerson(testEndSession, () => {
      runs += 1;
      return ending();
    });
    const outcome = await runOperation(handler, { context: PERSON, input: { query: {}, body: undefined }, idempotency: { key: "k-1" } }, runnerDeps(database));
    expect(outcome).toEqual({ ok: true, status: 204, output: {} });
    expect(runs).toBe(0);
    expect(transactions.map((transaction) => transaction.ended)).toEqual(["rollback"]);
  });

  it("refuses a write with no key, and runs one on every call with the key policy none", async () => {
    const { database, transactions, queries } = recordingDatabase();
    const handler = handlePerson(testEndSession, ending);
    expect(await runOperation(handler, { context: PERSON, input: { query: {}, body: undefined }, idempotency: { key: undefined } }, runnerDeps(database))).toMatchObject({
      ok: false,
      refusal: { kind: "invalid", problems: [{ code: "idempotency-key-missing" }] },
    });
    expect(await runOperation(handler, { context: PERSON, input: { query: {}, body: undefined }, idempotency: "none" }, runnerDeps(database))).toMatchObject({ ok: true, status: 204 });
    expect(transactions).toEqual([{ mode: "write", settings: PERSON_SETTINGS, ended: "commit" }]);
    expect(queries).toEqual([]);
  });

  it("rolls back its handler's refusal", async () => {
    const { database, transactions } = recordingDatabase();
    const handler = handlePerson(testGetPerson, () => Promise.resolve(refused({ code: "person-gone", detail: RULE_TEXT })));
    expect(await runOperation(handler, call(PERSON), runnerDeps(database))).toEqual({ ok: false, refusal: { kind: "rule", refusal: { code: "person-gone", detail: RULE_TEXT } } });
    expect(transactions.map((transaction) => transaction.ended)).toEqual(["rollback"]);
  });

  describe("with a check", () => {
    const keyed = (key: string): OperationCall => ({ context: PERSON, input: { query: {}, body: undefined }, idempotency: { key }, request: { ipAddress: "192.0.2.7" }, later: () => undefined });

    it("runs the check first, with the database and no transaction of the call's, after a read that finds no stored answer, and gives the handler what it gave", async () => {
      const { database, transactions, queries } = recordingDatabase(personKeyAnswers([[], []]));
      const checks: { readonly database: unknown; readonly personId: string; readonly ipAddress: string | undefined; readonly at: Date; readonly open: number }[] = [];
      const seen: unknown[] = [];
      const handler = handlePerson(
        testEndSession,
        ({ checked }) => {
          seen.push(checked);
          return ending();
        },
        {
          check: (checkCall: CheckCall) => {
            checks.push({ database: checkCall.database, personId: checkCall.context.personId, ipAddress: checkCall.request.ipAddress, at: checkCall.now(), open: transactions.filter((each) => each.ended === undefined).length });
            expect(checkCall.services.publicOrigin).toBe("https://nortfox.example");
            expect(checkCall.later).toBeTypeOf("function");
            return Promise.resolve(ok("the password was right"));
          },
        },
      );
      const outcome = await runOperation(handler, keyed("k-1"), runnerDeps(database));
      expect(outcome).toEqual({ ok: true, status: 204, output: {}, effects: [{ kind: "clear-session" }] });
      expect(checks).toEqual([{ database, personId: PERSON.personId, ipAddress: "192.0.2.7", at: TEST_NOW, open: 0 }]);
      expect(seen).toEqual(["the password was right"]);
      expect(transactions).toEqual([
        { mode: "read", settings: PERSON_SETTINGS, ended: "commit" },
        { mode: "write", settings: PERSON_SETTINGS, ended: "commit" },
      ]);
      expect(queries.map((query) => query.text.split(/\s+/)[0])).toEqual(["SELECT", "SELECT", "INSERT"]);
    });

    it("gives the check's refusal, and opens no write for the call", async () => {
      const { database, transactions } = recordingDatabase(personKeyAnswers([[]]));
      let runs = 0;
      const handler = handlePerson(
        testEndSession,
        () => {
          runs += 1;
          return ending();
        },
        { check: () => Promise.resolve(refused({ code: "verification-failed", detail: message("problem.verification-failed"), pointer: "/verification" })) },
      );
      expect(await runOperation(handler, keyed("k-2"), runnerDeps(database))).toEqual({
        ok: false,
        refusal: { kind: "rule", refusal: { code: "verification-failed", detail: message("problem.verification-failed"), pointer: "/verification" } },
      });
      expect(runs).toBe(0);
      expect(transactions).toEqual([{ mode: "read", settings: PERSON_SETTINGS, ended: "commit" }]);
    });

    it("replays a stored answer before the check, and runs neither the check nor the handler", async () => {
      const stored = { request_hash: requestHash(FINGERPRINT_KEY, "testEndSession", {}, undefined), response_status: 204, response_body: {} };
      const { database, transactions } = recordingDatabase(personKeyAnswers([[stored]]));
      let checks = 0;
      const handler = handlePerson(testEndSession, ending, {
        check: () => {
          checks += 1;
          return Promise.resolve(ok(undefined));
        },
      });
      expect(await runOperation(handler, keyed("k-3"), runnerDeps(database))).toEqual({ ok: true, status: 204, output: {} });
      expect(checks).toBe(0);
      expect(transactions).toEqual([{ mode: "read", settings: PERSON_SETTINGS, ended: "commit" }]);
    });

    it("answers a check whose password wrapper is full with server-busy, and opens no write", async () => {
      const { database, transactions } = recordingDatabase(personKeyAnswers([[]]));
      const handler = handlePerson(testEndSession, ending, { check: () => Promise.reject(new ServerBusy()) });
      expect(await runOperation(handler, keyed("k-4"), runnerDeps(database))).toEqual({ ok: false, refusal: { kind: "server-busy", retryAfterSeconds: 1 } });
      expect(transactions.map((transaction) => transaction.mode)).toEqual(["read"]);
    });

    it("runs the check of a write with the key policy none, then its one transaction, and holds no key", async () => {
      const { database, transactions, queries } = recordingDatabase();
      const order: string[] = [];
      const handler = handlePerson(
        testEndSession,
        () => {
          order.push("run");
          return ending();
        },
        {
          check: () => {
            order.push("check");
            return Promise.resolve(ok(undefined));
          },
        },
      );
      expect(await runOperation(handler, { context: PERSON, input: { query: {}, body: undefined }, idempotency: "none", later: () => undefined }, runnerDeps(database))).toMatchObject({
        ok: true,
        status: 204,
      });
      expect(order).toEqual(["check", "run"]);
      expect(transactions).toEqual([{ mode: "write", settings: PERSON_SETTINGS, ended: "commit" }]);
      expect(queries).toEqual([]);
      const refusing = handlePerson(testEndSession, ending, { check: () => Promise.resolve(tooManyAttempts(3)) });
      expect(await runOperation(refusing, { context: PERSON, input: { query: {}, body: undefined }, idempotency: "none", later: () => undefined }, runnerDeps(database))).toEqual({
        ok: false,
        refusal: { kind: "too-many-attempts", retryAfterSeconds: 3 },
      });
      expect(transactions).toHaveLength(1);
    });
  });

  // The hook after a refusal (PersonOptions.afterRefusal): a count that the
  // call's refusal decides, such as a taken personnummer's, is written once
  // the call's transaction has rolled back and let its connection go, in a
  // transaction of its own that commits before the answer.
  describe("with a hook after a refusal", () => {
    const keyed = (key: string): OperationCall => ({ context: PERSON, input: { query: {}, body: undefined }, idempotency: { key }, request: { ipAddress: "192.0.2.7" }, later: () => undefined });
    const TAKEN: RuleRefusal = { code: "personal-identity-number-taken", detail: message("problem.personal-identity-number-taken") };

    /** A hook that writes in a transaction of its own, and notes what it saw and how many transactions were open then. */
    function noting(transactions: readonly { readonly ended?: string }[], seen: unknown[]): NonNullable<PersonOptions<unknown, unknown>["afterRefusal"]> {
      return async (hookCall, _input, refusal) => {
        seen.push({ refusal, personId: hookCall.context.personId, ipAddress: hookCall.request.ipAddress, open: transactions.filter((each) => each.ended === undefined).length });
        await hookCall.database.write(PERSON_SETTINGS, () => Promise.resolve(commit(undefined)));
      };
    }

    it("runs after the call's transaction has rolled back and let its connection go, with the refusal, and its own transaction commits before the answer", async () => {
      const { database, transactions } = recordingDatabase(personKeyAnswers([[]]));
      const seen: unknown[] = [];
      const handler = handlePerson(testEndSession, () => Promise.resolve(refused(TAKEN)), { afterRefusal: noting(transactions, seen) });
      expect(await runOperation(handler, keyed("k-h1"), runnerDeps(database))).toEqual({ ok: false, refusal: { kind: "rule", refusal: TAKEN } });
      expect(seen).toEqual([{ refusal: { kind: "rule", refusal: TAKEN }, personId: PERSON.personId, ipAddress: "192.0.2.7", open: 0 }]);
      expect(transactions).toEqual([
        { mode: "write", settings: PERSON_SETTINGS, ended: "rollback" },
        { mode: "write", settings: PERSON_SETTINGS, ended: "commit" },
      ]);
    });

    it("runs for a refusal of the database that the runner maps from the call's transaction, such as a unique violation", async () => {
      const { database, transactions } = recordingDatabase(personKeyAnswers([[]]));
      const seen: unknown[] = [];
      const violation = Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505", constraint: "identities_personal_identity_number_key" });
      const handler = handlePerson(testEndSession, () => Promise.reject(violation), { afterRefusal: noting(transactions, seen) });
      const outcome = await runOperation(handler, keyed("k-h2"), runnerDeps(database));
      expect(outcome).toMatchObject({ ok: false, refusal: { kind: "rule", refusal: { code: "personal-identity-number-taken" } } });
      expect(seen).toEqual([{ refusal: (outcome as { refusal: unknown }).refusal, personId: PERSON.personId, ipAddress: "192.0.2.7", open: 0 }]);
      expect(transactions.map((each) => each.ended)).toEqual(["throw", "commit"]);
    });

    it("runs for a write with the key policy none and for a read too, and never for a success, a refusal of the check or a replay", async () => {
      const { database, transactions } = recordingDatabase(personKeyAnswers([[], []]));
      const seen: unknown[] = [];
      const refusing = handlePerson(testEndSession, () => Promise.resolve(refused(TAKEN)), { afterRefusal: noting(transactions, seen) });
      await runOperation(refusing, { ...keyed("k-h3"), idempotency: "none" }, runnerDeps(database));
      expect(seen).toHaveLength(1);
      const reading = handlePerson(testGetPerson, () => Promise.resolve(refused(TAKEN)), { afterRefusal: noting(transactions, seen) });
      await runOperation(reading, { ...call(PERSON), request: { ipAddress: "192.0.2.7" }, later: () => undefined }, runnerDeps(database));
      expect(seen).toHaveLength(2);
      const succeeding = handlePerson(testEndSession, ending, { afterRefusal: noting(transactions, seen) });
      expect(await runOperation(succeeding, keyed("k-h4"), runnerDeps(database))).toMatchObject({ ok: true });
      const checked = handlePerson(testEndSession, ending, { check: () => Promise.resolve(refused(TAKEN)), afterRefusal: noting(transactions, seen) });
      expect(await runOperation(checked, keyed("k-h5"), runnerDeps(database))).toMatchObject({ ok: false });
      const stored = { request_hash: requestHash(FINGERPRINT_KEY, "testEndSession", {}, undefined), response_status: 204, response_body: {} };
      const replayed = recordingDatabase(personKeyAnswers([[stored]]));
      expect(await runOperation(handlePerson(testEndSession, ending, { afterRefusal: noting(replayed.transactions, seen) }), keyed("k-h6"), runnerDeps(replayed.database))).toMatchObject({
        ok: true,
      });
      expect(seen).toHaveLength(2);
    });

    it("gives the hook what the check gave, as the run gets it", async () => {
      const { database } = recordingDatabase(personKeyAnswers([[]]));
      const given: unknown[] = [];
      const handler = handlePerson<typeof testEndSession, { readonly count: number }>(
        testEndSession,
        ({ checked }) => {
          given.push(checked);
          return Promise.resolve(refused(TAKEN));
        },
        {
          check: () => Promise.resolve(ok({ count: 7 })),
          afterRefusal: (_hookCall, _input, _refusal, checked) => {
            given.push(checked);
            return Promise.resolve();
          },
        },
      );
      expect(await runOperation(handler, keyed("k-h8"), runnerDeps(database))).toEqual({ ok: false, refusal: { kind: "rule", refusal: TAKEN } });
      expect(given).toEqual([{ count: 7 }, { count: 7 }]);
    });

    it("throws a hook's error on, after the call's transaction has rolled back", async () => {
      const { database, transactions } = recordingDatabase(personKeyAnswers([[]]));
      const handler = handlePerson(testEndSession, () => Promise.resolve(refused(TAKEN)), { afterRefusal: () => Promise.reject(new Error("The count failed.")) });
      await expect(runOperation(handler, keyed("k-h7"), runnerDeps(database))).rejects.toThrow("The count failed.");
      expect(transactions.map((each) => each.ended)).toEqual(["rollback"]);
    });
  });

  it("rolls back a keyed write's refusal of fields or of an attempt, stores no key, and answers server-busy from inside its transaction", async () => {
    const problem: FieldIssue = { code: "too-short", text: "too-short-characters", pointer: "/password", data: { minimum: 12 } };
    const answers: [() => Promise<Answer<Record<string, never>>>, unknown][] = [
      [() => Promise.resolve(invalidInput([problem])), { kind: "invalid", problems: [problem] }],
      [() => Promise.resolve(tooManyAttempts(4)), { kind: "too-many-attempts", retryAfterSeconds: 4 }],
      [() => Promise.reject(new ServerBusy()), { kind: "server-busy", retryAfterSeconds: 1 }],
    ];
    for (const [answer, refusal] of answers) {
      const { database, transactions, queries } = recordingDatabase(personKeyAnswers([[]]));
      const handler = handlePerson(testEndSession, answer);
      const sent: OperationCall = { context: PERSON, input: { query: {}, body: undefined }, idempotency: { key: "k-9" } };
      expect(await runOperation(handler, sent, runnerDeps(database))).toEqual({ ok: false, refusal });
      expect(transactions.map((transaction) => transaction.ended)).toEqual([refusal === answers[2]?.[1] ? "throw" : "rollback"]);
      expect(queries.some((query) => query.text.startsWith("INSERT"))).toBe(false);
    }
  });
});

describe("runOperation and the company sources", () => {
  it("refuses a person whose credential names no company an operation in the credential's company with 403 company-required, and asks no database", async () => {
    const { database, transactions } = recordingDatabase();
    expect(await runOperation(getCompanyHandler, call({ ...personOf(), channel: "rest" }), runnerDeps(database))).toEqual({
      ok: false,
      refusal: { kind: "company-required" },
    });
    expect(transactions).toEqual([]);
  });

  it("throws when a hand-made handler's kind does not fit its operation, before any transaction", async () => {
    const { database, transactions } = recordingDatabase();
    const run = (): Promise<Answer<unknown>> => Promise.resolve(ok({}));
    const asData = { kind: "data", operation: testGetPerson, run } as unknown as Handler;
    await expect(runOperation(asData, call({ ...personOf(), channel: "rest" }), runnerDeps(database))).rejects.toThrow(
      "testGetPerson works in the credential's company, and the call names none.",
    );
    const asList = { kind: "list", operation: testSignIn, run } as unknown as Handler;
    await expect(runOperation(asList, { ...call(undefined), input: { query: {}, body: { email: "anna@example.com" } } }, runnerDeps(database))).rejects.toThrow(
      "testSignIn works in the credential's company, and the call names none.",
    );
    const asPerson = { kind: "person", operation: testSignIn, run } as unknown as Handler;
    await expect(runOperation(asPerson, { ...call(undefined), input: { query: {}, body: { email: "anna@example.com" } } }, runnerDeps(database))).rejects.toThrow(
      "testSignIn needs a signed-in person, and the call names none.",
    );
    expect(transactions).toEqual([]);
  });

  it("throws when a handler gives cookie effects for an operation that does not serve the browser's session, and nothing commits", async () => {
    const effects: CookieEffect[] = [{ kind: "clear-session" }];
    const { database, transactions } = recordingDatabase((text) => (text.startsWith("SELECT") ? [] : [{ id: "f0e1d2c3-b4a5-4697-8879-6a5b4c3d2e1f" }]));
    const reading = handleData(getCompany, () => Promise.resolve(ok(COMPANY_ROW, effects)));
    await expect(runOperation(reading, call(CONTEXT), runnerDeps(database))).rejects.toThrow(
      "getCompany gave cookie effects, which only an operation that serves the browser's session may give.",
    );
    const person = handlePerson(testGetPerson, ({ context }) => Promise.resolve(ok({ personId: context.personId }, effects)));
    await expect(runOperation(person, call({ ...personOf(), channel: "rest" }), runnerDeps(database))).rejects.toThrow(
      "testGetPerson gave cookie effects, which only an operation that serves the browser's session may give.",
    );
    const removing = defineOperation({
      id: "testRemoveAll",
      method: "delete",
      path: "/v1/test-all",
      tags: ["test"],
      summary: "Remove all",
      description: "Removes all.",
      output: NoBody,
      status: 204,
      permission: "test:write",
      tool: "Removes all.",
      writes: true,
    });
    const keyed = handleData(removing, () => Promise.resolve(ok({}, effects)));
    await expect(runOperation(keyed, { context: CONTEXT, input: { query: {}, body: undefined }, idempotency: { key: "k-1" } }, runnerDeps(database))).rejects.toThrow(
      "testRemoveAll gave cookie effects, which only an operation that serves the browser's session may give.",
    );
    expect(transactions.map((transaction) => transaction.ended)).toEqual(["throw", "throw", "throw"]);
  });
});

// The company sources of a signed-in person's operation (plan 2.1 and 2.2):
// the credential's company (current), the one the input names (input), and
// the one the call makes (new), each with its key store. The fake database
// answers the one membership function as the test says; the database tests
// run the same on PostgreSQL (modules/companies, modules/idempotency).
describe("runOperation and a signed-in person's company", () => {
  const PERSON: RequestContext = { ...personOf(), channel: "rest" };
  const PERSON_SETTINGS: TransactionSettings = { actorId: PERSON.personId, actorKind: "user", channel: "rest" };
  const OTHER = "6f1e2d3c-4b5a-4968-8776-5a4b3c2d1e0f";

  const chooseThing = defineOperation({
    id: "testChooseThing",
    method: "post",
    path: "/v1/test-choices",
    tags: ["test"],
    summary: "Choose",
    description: "Chooses the company that the body names.",
    body: z.strictObject({ companyId: z.string() }),
    output: z.strictObject({ companyId: z.uuid(), name: personal(z.string()) }),
    permission: "signed-in",
    company: { input: "companyId" },
    tool: "Chooses.",
    writes: true,
  });

  const touchThing = defineOperation({
    id: "testTouchThing",
    method: "post",
    path: "/v1/test-companies/{companyId}/touches",
    tags: ["test"],
    summary: "Touch",
    description: "Touches the company that the path names.",
    params: z.strictObject({ companyId: z.uuid() }),
    output: z.strictObject({ companyId: z.uuid() }),
    permission: "signed-in",
    company: { input: "companyId" },
    tool: "Touches.",
    writes: true,
  });

  const makeThing = defineOperation({
    id: "testMakeThing",
    method: "post",
    path: "/v1/test-made",
    tags: ["test"],
    summary: "Make",
    description: "Makes a company.",
    output: z.strictObject({ companyId: z.uuid() }),
    status: 201,
    permission: "signed-in",
    company: "new",
    tool: "Makes.",
    writes: true,
  });

  const readCurrent = defineOperation({
    id: "testReadCurrent",
    method: "get",
    path: "/v1/test-current",
    tags: ["test"],
    summary: "Read",
    description: "Reads the current company.",
    output: z.strictObject({ kind: z.string() }),
    permission: "signed-in",
    company: "current",
    tool: "Reads.",
    writes: false,
  });

  /** A row of the one membership function, as the fake transaction gives it. */
  function membershipRow(companyId: string): QueryResultRow {
    return {
      membership_id: "7a6b5c4d-3e2f-4a1b-8c9d-0e1f2a3b4c5d",
      company_id: companyId,
      status: "active",
      admin_level: null,
      idle_timeout_minutes: 120,
      company_name: "Testbolaget Alfa AB",
      organization_number: "556000-0167",
      database_number: 7,
      person_id: PERSON.personId,
    };
  }

  /**
   * Answers the one function with `member`'s company, a key's lookups with
   * the next of `lookups`, and a key's insert with `stored` rows. As
   * PostgreSQL does, the function's uuid parameter refuses a value that is
   * not a uuid.
   */
  /**
   * Answers the one membership function for `member`, each lookup of a key in
   * the write's own table with the next of `lookups`, the first table that is
   * looked up, and in the company's other table with none; and the key's
   * insert with a row, or with none when another stored it first.
   */
  function answers(member: string | undefined, lookups: readonly (readonly QueryResultRow[])[] = [], stored = true): Answering {
    let lookup = 0;
    let own: string | undefined;
    return (text, values) => {
      if (text.includes("access.active_membership")) {
        if (text.includes("access.active_membership($1)") && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(values[0]))) {
          throw new Error(`invalid input syntax for type uuid: "${String(values[0])}"`);
        }
        return member !== undefined && values[0] === member ? [membershipRow(member)] : [];
      }
      const table = /^SELECT\b[\s\S]*\bFROM (\w+\.idempotency_keys)\b/.exec(text)?.[1];
      if (table !== undefined) {
        own ??= table;
        if (table !== own) {
          return [];
        }
        lookup += 1;
        return lookups[lookup - 1] ?? [];
      }
      if (/^INSERT INTO \w+\.idempotency_keys\b/.test(text)) {
        return stored ? [{ id: "f0e1d2c3-b4a5-4697-8879-6a5b4c3d2e1f" }] : [];
      }
      throw new Error(`The fake transaction does not know the query ${text}`);
    };
  }

  /** A write of the person, with the key, or with the key policy none when the key is "none". */
  function write(context: RequestContext, body: unknown, key = "k-1", params?: Record<string, unknown>): OperationCall {
    return { context, input: { ...(params === undefined ? {} : { params }), query: {}, body }, idempotency: key === "none" ? "none" : { key }, later: () => undefined };
  }

  const NOT_AVAILABLE = {
    ok: false,
    refusal: {
      kind: "rule",
      refusal: {
        code: "company-not-available",
        detail: message("problem.company-not-available", { field: "companyId" }),
        pointer: "/companyId",
      },
    },
  };

  it("refuses a company the input names where the person has no active membership, also one of another form, before its key and its handler", async () => {
    let runs = 0;
    const handler = handlePerson(chooseThing, () => {
      runs += 1;
      return Promise.resolve(ok({ companyId: COMPANY, name: "Alva Berg" }));
    });
    for (const companyId of [OTHER, "Testbolaget Alfa AB"]) {
      const { database, transactions, queries, companies } = recordingDatabase(answers(COMPANY));
      expect(await runOperation(handler, write(PERSON, { companyId }), runnerDeps(database))).toEqual(NOT_AVAILABLE);
      expect(transactions).toEqual([{ mode: "write", settings: PERSON_SETTINGS, ended: "rollback" }]);
      expect(queries.filter((query) => query.text.includes("idempotency_keys"))).toEqual([]);
      expect(companies).toEqual([]);
    }
    expect(runs).toBe(0);
  });

  it("enters the company the input names with the membership the one function gave, and keeps a personal answer's key outside the company's tables", async () => {
    const seen: PersonCall[] = [];
    const handler = handlePerson(chooseThing, (personCall) => {
      seen.push(personCall);
      return Promise.resolve(ok({ companyId: COMPANY, name: "Alva Berg" }));
    });
    const { database, transactions, queries, companies } = recordingDatabase(answers(COMPANY, [[]]));
    expect(await runOperation(handler, write(PERSON, { companyId: COMPANY }), runnerDeps(database))).toEqual({ ok: true, status: 200, output: { companyId: COMPANY, name: "Alva Berg" } });
    expect(transactions).toEqual([{ mode: "write", settings: PERSON_SETTINGS, ended: "commit" }]);
    expect(companies).toEqual([`entered ${COMPANY}`]);
    const company = seen[0]?.company;
    expect(company?.kind === "input" ? company.membership.companyId : undefined).toBe(COMPANY);
    expect(queries.filter((query) => query.text.includes("idempotency_keys")).map((query) => query.values)).toEqual([
      [PERSON.personId, COMPANY, "k-1"],
      [PERSON.personId, "k-1"],
      ["k-1", "testChooseThing", requestHash(FINGERPRINT_KEY, "testChooseThing", {}, { companyId: COMPANY }), 200, JSON.stringify({ companyId: COMPANY, name: "Alva Berg" })],
    ]);
    expect(queries.find((query) => query.text.includes("idempotency_keys"))?.text).toContain("FROM access.idempotency_keys WHERE actor_id = $1 AND key_company_id = $2");
  });

  it("keeps the key of an answer with no personal data in the company's keys, and takes the company from a path parameter", async () => {
    const handler = handlePerson(touchThing, () => Promise.resolve(ok({ companyId: COMPANY })));
    const { database, queries } = recordingDatabase(answers(COMPANY, [[]]));
    expect(await runOperation(handler, write(PERSON, undefined, "k-2", { companyId: COMPANY }), runnerDeps(database))).toMatchObject({ ok: true, status: 200 });
    expect(queries.filter((query) => query.text.includes("idempotency_keys")).map((query) => query.text.split(/\s+/).slice(0, 6).join(" "))).toEqual([
      "SELECT request_hash, response_status, response_body FROM ledger.idempotency_keys",
      "SELECT request_hash, response_status, response_body FROM access.idempotency_keys",
      "INSERT INTO ledger.idempotency_keys (company_id, idempotency_key, operation_id,",
    ]);
  });

  it("replays a key that another process stored first, in a read that enters the company again", async () => {
    const stored = { request_hash: requestHash(FINGERPRINT_KEY, "testChooseThing", {}, { companyId: COMPANY }), response_status: 200, response_body: { companyId: COMPANY, name: "Alva Berg" } };
    const handler = handlePerson(chooseThing, () => Promise.resolve(ok({ companyId: COMPANY, name: "Alva Berg" })));
    const { database, transactions, companies } = recordingDatabase(answers(COMPANY, [[], [stored]], false));
    expect(await runOperation(handler, write(PERSON, { companyId: COMPANY }), runnerDeps(database))).toEqual({ ok: true, status: 200, output: stored.response_body });
    expect(transactions.map((transaction) => [transaction.mode, transaction.ended])).toEqual([
      ["write", "rollback"],
      ["read", "commit"],
    ]);
    expect(companies).toEqual([`entered ${COMPANY}`, `entered ${COMPANY}`]);
  });

  it("runs the handler in the company it makes, and keeps its key per person in no company", async () => {
    const seen: PersonCall[] = [];
    const handler = handlePerson(makeThing, (personCall) => {
      seen.push(personCall);
      return Promise.resolve(ok({ companyId: newCompanyId(personCall.company) }));
    });
    const { database, transactions, queries, companies } = recordingDatabase(answers(undefined, [[]]));
    expect(await runOperation(handler, write(PERSON, undefined), runnerDeps(database))).toEqual({ ok: true, status: 201, output: { companyId: NEW_COMPANY } });
    expect(transactions).toEqual([{ mode: "write", settings: PERSON_SETTINGS, ended: "commit" }]);
    expect(companies).toEqual([`made ${NEW_COMPANY}`]);
    expect(queries.find((query) => query.text.includes("idempotency_keys"))?.text).toContain("key_company_id IS NULL");
    // Without a key, it runs on every call.
    const again = recordingDatabase(answers(undefined));
    expect(await runOperation(handler, write(PERSON, undefined, "none"), runnerDeps(again.database))).toMatchObject({ ok: true, status: 201 });
    expect(again.companies).toEqual([`made ${NEW_COMPANY}`]);
  });

  it("works in the credential's company when it names one, and in none when it does not", async () => {
    const handler = handlePerson(readCurrent, ({ company }) => Promise.resolve(ok({ kind: company.kind })));
    const { database, transactions } = recordingDatabase();
    const inCompany: RequestContext = { ...(await principalOf(COMPANY, { kind: "user" })), channel: "rest" };
    expect(await runOperation(handler, call(inCompany), runnerDeps(database))).toEqual({ ok: true, status: 200, output: { kind: "current" } });
    expect(await runOperation(handler, call(PERSON), runnerDeps(database))).toEqual({ ok: true, status: 200, output: { kind: "none" } });
    expect(transactions.map((transaction) => transaction.settings)).toEqual([
      { company: inCompany.company, actorId: inCompany.personId, actorKind: "user", channel: "rest" },
      PERSON_SETTINGS,
    ]);
  });

  it("gives a handler the runner's refusal of a company that the input names, and throws for an operation whose input names none", () => {
    expect(companyNotAvailable(chooseThing)).toEqual({ ok: false, refusal: NOT_AVAILABLE.refusal });
    expect(() => companyNotAvailable(readCurrent)).toThrow("testReadCurrent takes no company from its input.");
  });

  it("answers a handler's ended credential as a call with no actor, with the operation's challenge, and rolls back", async () => {
    const handler = handlePerson(readCurrent, () => Promise.resolve(credentialEnded()));
    const { database, transactions } = recordingDatabase();
    expect(await runOperation(handler, call(PERSON), runnerDeps(database))).toEqual({
      ok: false,
      refusal: { kind: "authentication-required", challenge: CHALLENGES.sessionCookie },
    });
    expect(transactions).toEqual([{ mode: "read", settings: PERSON_SETTINGS, ended: "rollback" }]);
  });

  it("keeps a write in the credential's company per company, or per person and company for a personal answer", async () => {
    const writeCurrent = defineOperation({
      id: "testWriteCurrent",
      method: "post",
      path: "/v1/test-current-writes",
      tags: ["test"],
      summary: "Write",
      description: "Writes in the current company.",
      output: z.strictObject({ email: personal(z.string()) }),
      permission: "signed-in",
      company: "current",
      tool: "Writes.",
      writes: true,
    });
    const handler = handlePerson(writeCurrent, () => Promise.resolve(ok({ email: "alva.berg@example.com" })));
    const inCompany: RequestContext = { ...(await principalOf(COMPANY, { kind: "user" })), channel: "rest" };
    const { database, queries } = recordingDatabase(answers(undefined, [[]]));
    expect(await runOperation(handler, write(inCompany, undefined), runnerDeps(database))).toMatchObject({ ok: true, status: 200 });
    expect(queries.find((query) => query.text.includes("idempotency_keys"))?.values).toEqual([inCompany.personId, COMPANY, "k-1"]);
  });
});

/**
 * The offset form of a list's page (plan 2.6): only the compatible surface
 * sets it, for a list whose handler takes an offset. Its answer is the
 * items and the total, with no cursor. Any other use of an offset is a fault
 * of the surface, which throws before the database is asked.
 */
describe("runOperation with an offset", () => {
  const ITEM = { id: "1e2d3c4b-5a69-4788-9a0b-1c2d3e4f5a6b", number: 1930, description: "Företagskonto" };

  function offsetCall(offset: bigint, query: Record<string, unknown> = { limit: 12 }): OperationCall {
    return { ...call(CONTEXT, query), offset };
  }

  it("gives a list whose handler takes an offset its page by limit and offset, and answers the items and the total with no cursor", async () => {
    const { database, transactions } = recordingDatabase();
    const pages: ListCall["page"][] = [];
    const handler = handleList(
      testListAccounts,
      (listCall) => {
        pages.push(listCall.page);
        return Promise.resolve(ok({ items: [ITEM], total: 25, next: ["k"] }));
      },
      { offset: true },
    );
    expect(handler.offset).toBe(true);
    expect(await runOperation(handler, offsetCall(24n), runnerDeps(database))).toEqual({ ok: true, status: 200, output: { items: [ITEM], total: 25 } });
    expect(await runOperation(handler, offsetCall(9223372036854775807n, {}), runnerDeps(database))).toEqual({ ok: true, status: 200, output: { items: [ITEM], total: 25 } });
    expect(pages).toEqual([
      { limit: 12, offset: 24n },
      { limit: 100, offset: 9223372036854775807n },
    ]);
    expect(transactions.map((transaction) => [transaction.mode, transaction.ended])).toEqual([
      ["read", "commit"],
      ["read", "commit"],
    ]);
  });

  it("gives a list whose handler takes an offset a cursor's page when the call names no offset", async () => {
    const { database } = recordingDatabase();
    const pages: ListCall["page"][] = [];
    const handler = handleList(
      testListAccounts,
      (listCall) => {
        pages.push(listCall.page);
        return Promise.resolve(ok({ items: [ITEM], total: 1 }));
      },
      { offset: true },
    );
    expect(await runOperation(handler, call(CONTEXT, { limit: 5 }), runnerDeps(database))).toEqual({ ok: true, status: 200, output: { items: [ITEM], total: 1 } });
    expect(pages).toEqual([{ limit: 5 }]);
  });

  it("takes no offset by default", () => {
    expect(handleList(testListAccounts, () => Promise.resolve(ok({ items: [], total: 0 }))).offset).toBe(false);
    expect(testListAccountsHandler.offset).toBe(false);
  });

  it("throws for an offset to a list whose handler takes none, to an operation that is not a list, and with a cursor, before it asks the database", async () => {
    const { database, transactions } = recordingDatabase();
    await expect(runOperation(testListAccountsHandler, offsetCall(0n), runnerDeps(database))).rejects.toThrow(
      "The call gives testListAccounts an offset, which only a list whose handler takes one gets.",
    );
    await expect(runOperation(getCompanyHandler, offsetCall(0n, {}), runnerDeps(database))).rejects.toThrow(
      "The call gives getCompany an offset, which only a list whose handler takes one gets.",
    );
    const taking = handleList(testListAccounts, () => Promise.resolve(ok({ items: [], total: 0 })), { offset: true });
    const cursor = signCursor(CURSOR_KEY, { operationId: "testListAccounts", companyId: COMPANY }, ["j"]);
    await expect(runOperation(taking, offsetCall(0n, { cursor }), runnerDeps(database))).rejects.toThrow(
      "The call gives testListAccounts an offset and a cursor; a page has one or the other.",
    );
    expect(transactions).toEqual([]);
  });
});

/** A list of a signed-in person's own: one page in a read as the person, in no company, with cursors of the person's own. */
describe("runOperation for a signed-in person's list", () => {
  const listMine = defineListOperation({
    id: "testListMine",
    method: "get",
    path: "/v1/test-mine",
    tags: ["test"],
    summary: "List mine",
    description: "Lists mine.",
    item: z.strictObject({ id: z.uuid() }),
    permission: "signed-in",
    tool: "Lists mine.",
  });

  it("reads a page as the person, signs its cursor for the person, and refuses another person's", async () => {
    const PERSON: RequestContext = { ...personOf(), channel: "rest" };
    const handler = handlePersonList(listMine, ({ page }) =>
      Promise.resolve(page.after === undefined ? ok({ items: [{ id: COMPANY }], total: 2, next: [COMPANY] }) : ok({ items: [{ id: OTHER_ITEM }], total: 2 })),
    );
    const { database, transactions } = recordingDatabase();
    const first = await runOperation(handler, call(PERSON), runnerDeps(database));
    expect(first).toMatchObject({ ok: true, status: 200, output: { items: [{ id: COMPANY }], total: 2 } });
    const cursor = (first as { readonly output: { readonly nextCursor: string } }).output.nextCursor;
    expect(readCursor(CURSOR_KEY, { operationId: "testListMine", companyId: "", personId: PERSON.personId }, cursor)).toEqual([COMPANY]);
    expect(await runOperation(handler, call(PERSON, { cursor }), runnerDeps(database))).toEqual({ ok: true, status: 200, output: { items: [{ id: OTHER_ITEM }], total: 2 } });
    const someone: RequestContext = { ...personOf(), channel: "rest" };
    expect(await runOperation(handler, call(someone, { cursor }), runnerDeps(database))).toMatchObject({ ok: false, refusal: { kind: "invalid", problems: [{ code: "cursor-invalid" }] } });
    expect(transactions.map((transaction) => [transaction.mode, transaction.settings])).toEqual([
      ["read", { actorId: PERSON.personId, actorKind: "user", channel: "rest" }],
      ["read", { actorId: PERSON.personId, actorKind: "user", channel: "rest" }],
    ]);
  });

  it("rolls back its handler's refusal", async () => {
    const handler = handlePersonList(listMine, () => Promise.resolve(refused({ code: "x", detail: RULE_TEXT })));
    const { database, transactions } = recordingDatabase();
    expect(await runOperation(handler, call({ ...personOf(), channel: "rest" }), runnerDeps(database))).toEqual({ ok: false, refusal: { kind: "rule", refusal: { code: "x", detail: RULE_TEXT } } });
    expect(transactions.map((transaction) => transaction.ended)).toEqual(["rollback"]);
  });
});

const OTHER_ITEM = "8b7a6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c5d";

describe("runOperation with path parameters", () => {
  const THING = "1e2d3c4b-5a69-4788-9a0b-1c2d3e4f5a6b";

  function getting(params: Record<string, unknown>, query: Record<string, unknown> = {}, problems?: readonly FieldIssue[]): OperationCall {
    return { context: CONTEXT, input: { params, query, body: undefined, ...(problems === undefined ? {} : { problems }) }, idempotency: "none" };
  }

  const handler = handleData(testGetThing, ({ context }, { params, query }) => Promise.resolve(ok({ id: params.thingId, view: query.view ?? "short", companyId: context.company.companyId })));

  it("gives the handler its parsed parameters", async () => {
    const { database } = recordingDatabase();
    expect(await runOperation(handler, getting({ thingId: THING }, { view: "long" }), runnerDeps(database))).toEqual({
      ok: true,
      status: 200,
      output: { id: THING, view: "long", companyId: COMPANY },
    });
  });

  it("gives every problem in the flat input's order: the reader's, the path's, the query's", async () => {
    const { database, transactions } = recordingDatabase();
    expect(await runOperation(handler, getting({ thingId: "abc" }, { view: "wide", x: 1 }, [UNKNOWN]), runnerDeps(database))).toEqual({
      ok: false,
      refusal: {
        kind: "invalid",
        problems: [
          UNKNOWN,
          { code: "bad-format", text: "format", pointer: "/thingId", data: { format: "uuid", value: "abc" } },
          {
            code: "invalid-value",
            text: "one-of",
            pointer: "/view",
            data: { allowed: ["short", "long"], value: "wide" },
          },
          { code: "unknown-field", text: "unknown-field", pointer: "/x", data: {} },
        ],
      },
    });
    expect(transactions).toEqual([]);
  });

  it("refuses a parameter that the call leaves out, and one that the operation does not take", async () => {
    const { database } = recordingDatabase();
    expect(await runOperation(handler, getting({}), runnerDeps(database))).toEqual({
      ok: false,
      refusal: { kind: "invalid", problems: [{ code: "missing-field", text: "missing", pointer: "/thingId", data: { expected: "string" } }] },
    });
    expect(await runOperation(getCompanyHandler, getting({ thingId: THING }), runnerDeps(database))).toEqual({
      ok: false,
      refusal: { kind: "invalid", problems: [{ code: "unknown-field", text: "unknown-field", pointer: "/thingId", data: {} }] },
    });
  });
});
