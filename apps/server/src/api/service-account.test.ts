// SPDX-License-Identifier: AGPL-3.0-only

// A service account of a compatible client at the runner (issue #14, A
// request through the compatible API; plan 2.17, D26). It is nobody's
// person: a principal of its own kind, which acts as itself through its
// client, in its one company, with the permissions that the operations under
// its scopes need. authorize takes its company access only from the
// memberships module, and only for that account. An operation in the
// credential's company serves it as it serves anyone. An operation of a
// signed-in person throws for one, before the database is asked, unless its
// handler says what it answers a service account. The database is a fake
// here; modules/memberships/service-entry.db.test.ts and the tests of the
// compatible API run on PostgreSQL.

import { CLIENT_SCOPES, NoBody, REGISTRY, defineListOperation, defineOperation, getCompany } from "@nortfox/contract";
import { message } from "@nortfox/i18n";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { TEST_NOW, personOf, principalOf, runnerDeps, serviceAccountPrincipalOf, tokenPrincipalOf } from "../../test/api.ts";
import { fakeDatabase, testEndSession, testGetPerson, testGetThing, testRemoveThing, testSignIn } from "../../test/shapes.ts";
import { getCompanyHandler } from "../modules/companies/get-company.ts";
import { listApiTokensHandler, revokeApiTokenHandler } from "../modules/tokens/api-tokens.ts";
import { listConsentsHandler, revokeConsentHandler } from "../modules/tokens/consents.ts";
import { removeProgramHandler } from "../modules/users/program-grants.ts";
import { getUserHandler, listUsersHandler, removeUserHandler, updateUserHandler } from "../modules/users/users.ts";
import { actorOf, contextOfPerson, tokenCompanyOf, type Principal, type RequestContext } from "./context.ts";
import {
  authorize,
  handleData,
  handleNone,
  handlePerson,
  handlePersonList,
  ok,
  operationRightsOf,
  permissionsUnder,
  refused,
  runOperation,
  type DataCall,
  type NoneCall,
  type Handler,
  type OperationCall,
  type ServiceAccountCall,
} from "./operation.ts";

const COMPANY = "5d1e7c3a-9b2f-4e8d-a6c4-1f0e2d3c4b5a";
const THING = "1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e";

const ACCOUNT = serviceAccountPrincipalOf(COMPANY);
const CONTEXT: RequestContext = { ...ACCOUNT, channel: "compatible" };

/** What each transaction of the account sets. */
const SETTINGS = {
  company: ACCOUNT.company,
  actorId: ACCOUNT.serviceAccountId,
  actorKind: "integration",
  via: { kind: "service-account", id: ACCOUNT.company.compatibleClientId },
  channel: "compatible",
};

function call(context: RequestContext, params?: Readonly<Record<string, unknown>>): OperationCall {
  return { context, input: { query: {}, body: undefined, ...(params === undefined ? {} : { params }) }, idempotency: "none" };
}

const MADE_ELSEWHERE = new Error("The principal's company access was not made from the one membership function's answer (modules/memberships/resolve.ts).");

const Who = z.strictObject({ who: z.string().meta({ description: "Who asked." }) });

/** A signed-in person's read in the credential's company, as getMe is one. */
const testReadWho = defineOperation({
  id: "testReadWho",
  method: "get",
  path: "/v1/test-who",
  tags: ["test"],
  summary: "Read who asks",
  description: "Tells who asks. Only the tests serve it.",
  output: Who,
  permission: "signed-in",
  scope: "profile",
  company: "current",
  tool: "Tells who asks. Only the tests serve it.",
  writes: false,
});

describe("a service account's principal", () => {
  it("acts as the account, through its client, in its one company", () => {
    expect(actorOf(ACCOUNT)).toEqual({ actorId: SETTINGS.actorId, actorKind: "integration", via: SETTINGS.via });
    expect(tokenCompanyOf(ACCOUNT)).toBe(COMPANY);
  });

  it("is nobody's person: a handler that needs one throws for it, and gets a person's context as it is", async () => {
    expect(() => contextOfPerson({ ...ACCOUNT, channel: "compatible" })).toThrow(new Error("A service account is nobody's person, and this needs a person."));
    const person = { ...(await principalOf(COMPANY)), channel: "rest" } as const;
    expect(contextOfPerson(person)).toBe(person);
  });

  it("may call what its scopes and permissions allow, and gets a token's refusals otherwise", () => {
    expect(authorize(getCompany, ACCOUNT)).toBeUndefined();
    expect(authorize(testReadWho, ACCOUNT)).toBeUndefined();
    expect(authorize(testSignIn, ACCOUNT)).toBeUndefined();
    expect(authorize(testEndSession, ACCOUNT)).toEqual({ kind: "session-required" });
    expect(authorize(getCompany, serviceAccountPrincipalOf(COMPANY, { scopes: ["profile"] }))).toEqual({ kind: "scope-missing", scope: "companyinformation" });
    expect(authorize(getCompany, serviceAccountPrincipalOf(COMPANY, { permissions: ["test:read"] }))).toEqual({ kind: "permission-missing", permission: "company:read" });
  });

  it("is refused by a throw, for every kind of operation, with any company access but its own, and so is a person with a service account's", async () => {
    const person = await tokenPrincipalOf(COMPANY);
    const principals = [
      { ...ACCOUNT, company: Object.fromEntries(Object.entries(ACCOUNT.company)) },
      { ...ACCOUNT, company: person.company },
      { ...ACCOUNT, company: serviceAccountPrincipalOf(COMPANY).company },
      { ...ACCOUNT, company: undefined },
      { ...person, company: ACCOUNT.company },
    ];
    for (const principal of principals) {
      for (const operation of [testSignIn, testReadWho, getCompany]) {
        expect(() => authorize(operation, principal as unknown as Principal)).toThrow(MADE_ELSEWHERE);
      }
    }
  });
});

describe("runOperation for a service account", () => {
  it("runs an operation in the credential's company as the account, in one transaction there", async () => {
    const database = fakeDatabase();
    const seen: DataCall[] = [];
    const read = handleData(testGetThing, (dataCall, { params }) => {
      seen.push(dataCall);
      return Promise.resolve(ok({ id: params.thingId, view: "short", companyId: dataCall.context.company.companyId }));
    });
    const outcome = await runOperation(read, call(CONTEXT, { thingId: THING }), runnerDeps(database));
    expect(outcome).toEqual({ ok: true, status: 200, output: { id: THING, view: "short", companyId: COMPANY } });
    const write = handleData(testRemoveThing, () => Promise.resolve(ok({})));
    expect(await runOperation(write, call(CONTEXT, { thingId: THING }), runnerDeps(database))).toEqual({ ok: true, status: 204, output: {} });
    expect(database.transactions).toEqual([
      { mode: "read", settings: SETTINGS, ended: "commit" },
      { mode: "write", settings: SETTINGS, ended: "commit" },
    ]);
    expect(seen.map((dataCall) => dataCall.context)).toEqual([CONTEXT]);
  });

  it("holds a write's key in flight for the account", async () => {
    const deps = runnerDeps(fakeDatabase());
    const write = handleData(testRemoveThing, () => Promise.resolve(ok({})));
    const keyed: OperationCall = { ...call(CONTEXT, { thingId: THING }), idempotency: { key: "k-1" } };
    const held = deps.keysInFlight.claim(COMPANY, ACCOUNT.serviceAccountId, "k-1");
    expect(await runOperation(write, keyed, deps)).toEqual({ ok: false, refusal: { kind: "idempotency-key-in-use" } });
    held?.();
    expect(await runOperation(write, keyed, deps)).toMatchObject({ ok: true, status: 204 });
  });

  it("throws at an operation of a signed-in person whose handler does not say it takes one, and at a person's list, and asks no database", async () => {
    const database = fakeDatabase();
    const person = handlePerson(testGetPerson, ({ context }) => Promise.resolve(ok({ personId: context.personId })));
    await expect(runOperation(person, call(CONTEXT), runnerDeps(database))).rejects.toThrow(new Error("testGetPerson needs a signed-in person, and a service account called it."));
    const listMine = defineListOperation({
      id: "testListMine",
      method: "get",
      path: "/v1/test-mine",
      tags: ["test"],
      summary: "List mine",
      description: "Lists mine.",
      item: z.strictObject({ id: z.uuid() }),
      permission: "signed-in",
      scope: "profile",
      tool: "Lists mine.",
    });
    const list = handlePersonList(listMine, () => Promise.resolve(ok({ items: [], total: 0 })));
    await expect(runOperation(list, call(CONTEXT), runnerDeps(database))).rejects.toThrow(new Error("testListMine needs a signed-in person, and a service account called it."));
    expect(database.transactions).toEqual([]);
  });

  it("runs the answer that a person's operation has for a service account, in the account's company, and the person's own for a person", async () => {
    const database = fakeDatabase();
    const seen: ServiceAccountCall[] = [];
    const handler = handlePerson(testReadWho, ({ context }) => Promise.resolve(ok({ who: context.personId })), {
      serviceAccount: (accountCall) => {
        seen.push(accountCall);
        return Promise.resolve(ok({ who: accountCall.context.credential.clientName }));
      },
    });
    expect(await runOperation(handler, call(CONTEXT), runnerDeps(database))).toEqual({ ok: true, status: 200, output: { who: "Testprogrammet" } });
    expect(seen.map((accountCall) => accountCall.context)).toEqual([CONTEXT]);
    const person = { ...personOf(), channel: "rest" } as const;
    expect(await runOperation(handler, call(person), runnerDeps(database))).toEqual({ ok: true, status: 200, output: { who: person.personId } });
    expect(database.transactions).toEqual([
      { mode: "read", settings: SETTINGS, ended: "commit" },
      { mode: "read", settings: { actorId: person.personId, actorKind: "user", channel: "rest" }, ended: "commit" },
    ]);
  });

  it("checks that answer against the operation's schema, and rolls back its refusal", async () => {
    const database = fakeDatabase();
    const run = (): Promise<never> => Promise.reject(new Error("No person asks here."));
    const bad = handlePerson(testReadWho, run, { serviceAccount: () => Promise.resolve(ok({ who: 1 } as unknown as { who: string })) });
    await expect(runOperation(bad, call(CONTEXT), runnerDeps(database))).rejects.toThrow("The output of testReadWho does not fit its schema");
    const refusing = handlePerson(testReadWho, run, { serviceAccount: () => Promise.resolve(refused({ code: "x", detail: message("problem.immutable-field") })) });
    expect(await runOperation(refusing, call(CONTEXT), runnerDeps(database))).toEqual({ ok: false, refusal: { kind: "rule", refusal: { code: "x", detail: message("problem.immutable-field") } } });
    expect(database.transactions.map((transaction) => transaction.ended)).toEqual(["throw", "rollback"]);
  });

  // No scope of a compatible client reaches these: they stand on the scopes tokens, integrations and users, which are NortFox's own.
  it.each<{ readonly handler: Handler; readonly params?: Readonly<Record<string, string>>; readonly body?: unknown }>([
    { handler: listApiTokensHandler },
    { handler: revokeApiTokenHandler, params: { tokenId: THING } },
    { handler: listConsentsHandler },
    { handler: revokeConsentHandler, params: { consentId: THING } },
    { handler: listUsersHandler },
    { handler: getUserHandler, params: { memberId: THING } },
    { handler: updateUserHandler, params: { memberId: THING }, body: { idleTimeout: 60 } },
    { handler: removeUserHandler, params: { memberId: THING } },
    { handler: removeProgramHandler, params: { memberId: THING, program: "read" } },
  ])("throws in a handler that needs a person, before its first query: $handler.operation.operationId", async ({ handler, params, body }) => {
    const input: OperationCall["input"] = { ...(params === undefined ? {} : { params }), query: {}, body };
    const database = fakeDatabase();
    await expect(runOperation(handler, { context: CONTEXT, input, idempotency: "none" }, runnerDeps(database))).rejects.toThrow(new Error("A service account is nobody's person, and this needs a person."));
    expect(database.transactions.map((transaction) => transaction.ended)).toEqual(["throw"]);
    expect(database.queries).toEqual([]);
  });

  it("gives an operation that runs before sign-in no principal, as for any token", async () => {
    const seen: NoneCall["principal"][] = [];
    const handler = handleNone(testSignIn, ({ principal }, { body }) => {
      seen.push(principal);
      return Promise.resolve(ok({ email: body.email, signedIn: principal !== undefined }));
    });
    const sent: OperationCall = { context: CONTEXT, input: { query: {}, body: { email: "anna@example.com" } }, idempotency: "none" };
    expect(await runOperation(handler, sent, runnerDeps(fakeDatabase()))).toMatchObject({ ok: true, output: { signedIn: false } });
    expect(seen).toEqual([undefined]);
  });

  it("is an answer that only a read in the credential's company with no check may have", () => {
    const answer = (): Promise<never> => Promise.reject(new Error("No one asks here."));
    const both = { serviceAccount: answer };
    const refusal = (id: string): Error => new Error(`${id} may answer a service account only as a read in the credential's company, with no check before it.`);
    expect(() => handlePerson(testGetPerson, answer, both)).toThrow(refusal("testGetPerson"));
    const testNoteWho = defineOperation({
      id: "testNoteWho",
      method: "post",
      path: "/v1/test-who",
      tags: ["test"],
      summary: "Note who asks",
      description: "Notes who asks.",
      output: NoBody,
      status: 204,
      permission: "signed-in",
      scope: "profile",
      company: "current",
      tool: "Notes who asks.",
      writes: true,
    });
    expect(() => handlePerson(testNoteWho, answer, both)).toThrow(refusal("testNoteWho"));
    expect(() => handlePerson(testReadWho, answer, { ...both, check: () => Promise.resolve(ok(undefined)) })).toThrow(refusal("testReadWho"));
    expect(handlePerson(testReadWho, answer, both).serviceAccount).toBe(answer);
  });

  it("reads the company with the server's own handler, which needs no person", async () => {
    const row = { id: COMPANY, name: "Testbolaget Alfa AB", organization_number: "556000-0167", database_number: 7 };
    const base = fakeDatabase();
    const database: typeof base = { ...base, read: (settings, work) => base.read(settings, () => work({ query: () => Promise.resolve({ rows: [row] } as never) })) };
    expect(await runOperation(getCompanyHandler, call(CONTEXT), { ...runnerDeps(database), now: () => TEST_NOW })).toMatchObject({ ok: true, output: { id: COMPANY, databaseNumber: 7 } });
  });
});

describe("the permissions that scopes give a service account", () => {
  it("are those of the operations under the scopes, each once and in order, without what every caller may do", () => {
    const rights = [
      { scope: "bookkeeping", permission: "vouchers.view" },
      { scope: "bookkeeping", permission: "vouchers.book" },
      { scope: "bookkeeping", permission: "vouchers.view" },
      { scope: "profile", permission: "signed-in" },
      { scope: "settings", permission: "settings.view" },
      { scope: null, permission: "clients:admin" },
      { scope: null, permission: "public" },
      { scope: null, permission: "none" },
    ];
    expect(permissionsUnder(rights, new Set(["bookkeeping", "profile"]))).toEqual(["vouchers.book", "vouchers.view"]);
    expect(permissionsUnder(rights, new Set(["profile"]))).toEqual([]);
    expect(permissionsUnder(rights, new Set())).toEqual([]);
  });

  it("are of the registry today: the company's own data for companyinformation, and none for any other scope that a client may have", () => {
    const rights = operationRightsOf(REGISTRY);
    expect(CLIENT_SCOPES.map((scope) => [scope, permissionsUnder(rights, new Set([scope]))]).filter(([, permissions]) => permissions?.length !== 0)).toEqual([
      ["companyinformation", ["company:read"]],
    ]);
  });
});
