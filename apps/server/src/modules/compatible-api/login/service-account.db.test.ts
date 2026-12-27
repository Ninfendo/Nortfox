// SPDX-License-Identifier: AGPL-3.0-only

// The tokens of a service account of a compatible client (issue #14, A
// request through the compatible API, and Tokens; plan 2.13 to 2.17, D26).
// The token step trades its code, and each refresh token, for tokens that
// name the account and its company by their numbers. The account belongs to
// the company, not to the person who activated it: that person's
// membership, their identity and their permissions decide nothing, and its
// tokens go on when the person goes. The company's end of the consent, and
// the client's, stop them at the next request. A call on /3 is the
// account's, through its client, in its one company, with the permissions
// that the operations under its scopes need, and nobody's person. The
// companies, the people and the programs are made up.

import { defineOperation } from "@nortfox/contract";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { ALL_PERMISSIONS, TEST_REGISTRY, appPool, testHandlers, type AppPool } from "../../../../test/api.ts";
import type { MadeClient } from "../../../../test/clients.ts";
import {
  COMPATIBLE_LIFETIMES,
  PROGRAM_REFUSALS,
  approveServiceAccount,
  exchangeProgramCode,
  expectNamesNobody,
  expectProgramRefused,
  expectReads,
  logInProgram,
  logInServiceAccount,
  makeProgram,
  programTokensOf,
  readAsProgram,
  refreshProgram,
  type CompatibleApprover,
  type ServiceAccountLogin,
} from "../../../../test/compatible-login.ts";
import { freshDatabase, type TestDatabase } from "../../../../test/database.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../../test/oauth.ts";
import { MINUTE, expectNoSecretsAtRestFromSignInApps, getAs, jsonOf, signInApp, testClock, writeAs, type SignInApp } from "../../../../test/sign-in.ts";
import { apiCompany, calls, newMember, sessionIn, type ApiCompany, type TestMember } from "../../../../test/users.ts";
import { handleData, ok } from "../../../api/operation.ts";
import { credentialResolver } from "../../../auth/resolver.ts";
import { compatibleRoute } from "../route.ts";
import { COMPATIBLE_ROUTES } from "../routes.ts";

/** A test-only read of the vouchers' scope, which says whom the database takes for the caller. */
const testReadActor = defineOperation({
  id: "testReadActor",
  method: "get",
  path: "/v1/test-actor",
  tags: ["test"],
  summary: "Read the actor",
  description: "Tells whom the transaction acts as. Only the tests serve it.",
  output: z.strictObject({
    actor: z.string().meta({ description: "The actor's id." }),
    kind: z.string().meta({ description: "The actor's kind." }),
    person: z.string().nullable().meta({ description: "The person it acts for, or null." }),
  }),
  permission: "vouchers.view",
  scope: "bookkeeping",
  tool: "Tells whom the transaction acts as. Only the tests serve it.",
  writes: false,
});

const testReadActorHandler = handleData(testReadActor, async ({ tx }) => {
  const found = await tx.query<{ actor: string; kind: string; person: string | null }>(
    "SELECT pg_catalog.current_setting('nortfox.actor_id') AS actor, pg_catalog.current_setting('nortfox.actor_kind') AS kind, access.current_person_id()::text AS person",
  );
  return ok(found.rows[0] as { actor: string; kind: string; person: string | null });
});

const ACTOR_PATH = "/3/testactor";
const testReadActorRoute = compatibleRoute({
  method: "GET",
  path: ACTOR_PATH,
  operation: testReadActor,
  query: { names: [], others: "refuse" },
  input: () => ({ query: {}, body: undefined }),
  output: (actor) => ({ TestActor: actor }),
});

const { code: CODE_REFUSED, usedCode: CODE_USED, refreshToken: REFRESH_REFUSED } = PROGRAM_REFUSALS;

describe("a service account of a compatible client", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let alfa: ApiCompany;
  let program: MadeClient;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    server = signInApp(pool.database, {
      clock: testClock(new Date()),
      options: {
        registry: [...TEST_REGISTRY, testReadActor],
        handlers: [...testHandlers(), testReadActorHandler],
        permissions: [...ALL_PERMISSIONS, "vouchers.view"],
        compatibleRoutes: [...COMPATIBLE_ROUTES, testReadActorRoute],
      },
    });
    alfa = await apiCompany(server, { app, owner });
    program = await makeProgram(server, alfa.session, { scopes: ["companyinformation", "profile", "bookkeeping"] });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** The company's owner, or `member`, as the one who activates the account. */
  function approverIn(company: ApiCompany, member?: TestMember): CompatibleApprover {
    return member === undefined
      ? { company: company.id, membership: company.membership, who: company.asOwner }
      : { company: company.id, membership: member.id, who: { actor: member.person.id, kind: "user" } };
  }

  /** The login of a new program's service account in Alfa, with a member who activated it and has their own login of the same program. */
  async function activatedByMember(): Promise<{ readonly program: MadeClient; readonly member: TestMember; readonly account: ServiceAccountLogin; readonly theirs: string }> {
    const own = await makeProgram(server, alfa.session, { name: "Orderprogrammet" });
    const member = await newMember(server, { app, owner }, alfa);
    const session = await sessionIn(server, member.person, alfa.id);
    const { access_token: theirs } = await logInProgram(server, own, { session, id: alfa.id });
    return { program: own, member, account: await logInServiceAccount(server, { app, superuser }, own, approverIn(alfa, member)), theirs };
  }

  /** The claims of an access token that name its subject, its company, its client and its scopes. */
  function claimsOf(accessToken: string): Record<string, unknown> {
    const { userId, tenantId, clientId, scope } = JSON.parse(Buffer.from(accessToken.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
    return { userId, tenantId, clientId, scope };
  }

  it("gets tokens for its code, and a new pair for a refresh token, which name the account's number and its company's", async () => {
    const { tokens, number } = await logInServiceAccount(server, { app, superuser }, program, approverIn(alfa), ["profile", "companyinformation"]);
    const claims = { userId: number, tenantId: alfa.row.database_number, clientId: program.clientId, scope: "profile companyinformation" };
    expect([tokens.scope, claimsOf(tokens.access_token)]).toEqual(["profile companyinformation", claims]);
    const next = await programTokensOf(await refreshProgram(server, program, tokens.refresh_token));
    expect([next.scope, claimsOf(next.access_token)]).toEqual(["profile companyinformation", claims]);
    for (const { access_token: token } of [tokens, next]) {
      const read = await jsonOf<{ CompanyInformation: { DatabaseNumber: number } }>(await readAsProgram(server, token));
      expect(read.CompanyInformation.DatabaseNumber).toBe(alfa.row.database_number);
    }
  });

  it("is a principal of its own: the account through its client's row, in its company, with the permissions that the operations under its scopes need", async () => {
    const { tokens, id, number, consent } = await logInServiceAccount(server, { app, superuser }, program, approverIn(alfa), ["bookkeeping", "profile", "companyinformation"]);
    const [row] = (await superuser.query<{ id: string }>("SELECT id FROM access.compatible_clients WHERE client_id = $1", [program.clientId])).rows;
    const request = new Request("https://nortfox.example/3/me", { headers: { authorization: `Bearer ${tokens.access_token}` } });
    const principal = (registry?: typeof TEST_REGISTRY): Promise<unknown> =>
      credentialResolver({ database: pool.database, now: server.clock.now, ...(registry === undefined ? {} : { registry }) })(request, "compatible");
    const expected = {
      serviceAccountId: id,
      serviceAccountNumber: number,
      actorKind: "integration",
      via: { kind: "service-account", id: row?.id },
      credential: {
        kind: "compatible-token",
        tokenId: expect.any(String) as unknown,
        clientId: program.clientId,
        clientName: "Orderprogrammet",
        consentId: consent,
        scopes: new Set(["bookkeeping", "profile", "companyinformation"]),
      },
      company: { companyId: alfa.id, serviceAccountId: id, compatibleClientId: row?.id, permissions: ["company:read"] },
      language: "sv",
    };
    const today = await principal();
    expect(today).toMatchObject({ ...expected, credential: { ...expected.credential, clientName: expect.any(String) as unknown } });
    expect(Object.keys(today as object).sort()).toEqual(Object.keys(expected).sort());
    // The registry that the server serves decides, so a scope gives more once its operations come.
    expect(await principal([...TEST_REGISTRY, testReadActor])).toMatchObject({ company: { permissions: ["company:read", "test:read", "test:write", "vouchers.view"] } });
  });

  it("acts as itself on /3, and as nobody's person, while its approver's own token acts as that person", async () => {
    const { tokens, id } = await logInServiceAccount(server, { app, superuser }, program, approverIn(alfa), ["bookkeeping"]);
    expect(await jsonOf(await readAsProgram(server, tokens.access_token, ACTOR_PATH))).toEqual({ TestActor: { actor: id, kind: "integration", person: null } });
    // No role gave the account that permission, and its approver has none for it yet.
    await jsonOf(await calls.assignProgram(server, alfa.session, alfa.membership, "bookkeeping", { permissions: ["vouchers.view"] }));
    const own = await logInProgram(server, program, alfa, { scope: "bookkeeping" });
    expect(await jsonOf(await readAsProgram(server, own.access_token, ACTOR_PATH))).toEqual({ TestActor: { actor: alfa.creator.id, kind: "integration", person: alfa.creator.id } });
    // The account's scopes limit it: without companyinformation it reads no company.
    const refused = await readAsProgram(server, tokens.access_token);
    expect({ status: refused.status, text: await refused.text() }).toEqual({
      status: 400,
      text: '{"ErrorInformation":{"error":1,"message":"Har inte beh\\u00f6righet f\\u00f6r scope.","code":2000663}}',
    });
  });

  it("goes on when the member who activated it is deactivated, removed or has deleted their NortFox ID, and their own login of the program ends", async () => {
    const endings: ((member: TestMember) => Promise<unknown>)[] = [
      async (member) => jsonOf(await calls.updateUser(server, alfa.session, member.id, { active: false })),
      async (member) => {
        expect((await calls.removeUser(server, alfa.session, member.id)).status).toBe(204);
      },
      async (member) => {
        expect((await calls.removeUser(server, alfa.session, member.id)).status).toBe(204);
        await owner.query("UPDATE access.identities SET status = 'deleted', email = NULL, personal_identity_number = NULL, mobile = NULL WHERE id = $1", [member.person.id]);
      },
    ];
    for (const end of endings) {
      const { program: own, member, account, theirs } = await activatedByMember();
      await expectReads(server, theirs);
      const waiting = await approveServiceAccount(server, { app, superuser }, own, approverIn(alfa, member));
      await end(member);
      await expectNamesNobody(server, theirs);
      await expectReads(server, account.tokens.access_token);
      // The second activation replaced the first consent: its code works, and the token given before goes on.
      const { refresh_token: refreshToken } = await programTokensOf(await exchangeProgramCode(server, own, waiting.code));
      await expectReads(server, (await programTokensOf(await refreshProgram(server, own, refreshToken))).access_token);
      expect(waiting.id).toBe(account.id);
    }
  });

  it("is stopped at the next request when a system administrator revokes its consent, or when its client is deleted", async () => {
    const revoked = await activatedByMember();
    expect((await writeAs(server, alfa.session, "DELETE", `/v1/consents/${revoked.account.consent}`, undefined)).status).toBe(204);
    const deleted = await activatedByMember();
    expect((await writeAs(server, alfa.session, "DELETE", `/v1/clients/${deleted.program.clientId}`, undefined)).status).toBe(204);
    for (const { account } of [revoked, deleted]) {
      await expectNamesNobody(server, account.tokens.access_token);
    }
    await expectProgramRefused(await refreshProgram(server, revoked.program, revoked.account.tokens.refresh_token), REFRESH_REFUSED);
    // The member's own login of the revoked account's program is another consent, and goes on.
    await expectReads(server, revoked.theirs);
  });

  it("is the program's own: another client's use of its code and its refresh token gets nothing, and a code that comes back stops its tokens", async () => {
    const other = await makeProgram(server, alfa.session, { name: "Lönesystemet" });
    const { code } = await approveServiceAccount(server, { app, superuser }, program, approverIn(alfa));
    await expectProgramRefused(await exchangeProgramCode(server, other, code), CODE_REFUSED);
    const tokens = await programTokensOf(await exchangeProgramCode(server, program, code));
    await expectProgramRefused(await refreshProgram(server, other, tokens.refresh_token), REFRESH_REFUSED);
    await expectReads(server, tokens.access_token);
    await expectProgramRefused(await exchangeProgramCode(server, program, code), CODE_USED);
    await expectNamesNobody(server, tokens.access_token);
    await expectProgramRefused(await refreshProgram(server, program, tokens.refresh_token), REFRESH_REFUSED);
  });

  it("has an access token for an hour, as a person's", async () => {
    const { tokens } = await logInServiceAccount(server, { app, superuser }, program, approverIn(alfa));
    server.clock.advance(COMPATIBLE_LIFETIMES.access * MINUTE - 1);
    await expectReads(server, tokens.access_token);
    server.clock.advance(1);
    await expectNamesNobody(server, tokens.access_token);
  });

  it("is one account in each company, and its token works in its own alone", async () => {
    const beta = await apiCompany(server, { app, owner }, "Testbolaget Beta AB");
    const inAlfa = await logInServiceAccount(server, { app, superuser }, program, approverIn(alfa));
    const inBeta = await logInServiceAccount(server, { app, superuser }, program, approverIn(beta));
    expect(inBeta.id).not.toBe(inAlfa.id);
    const numbers: number[] = [];
    for (const { tokens } of [inAlfa, inBeta]) {
      numbers.push((await jsonOf<{ CompanyInformation: { DatabaseNumber: number } }>(await readAsProgram(server, tokens.access_token))).CompanyInformation.DatabaseNumber);
    }
    expect(numbers).toEqual([alfa.row.database_number, beta.row.database_number]);
    // The list of consents names each company's own.
    const listed = await jsonOf<{ items: { id: string; kind: string }[] }>(await getAs(server, beta.session, "/v1/consents?limit=500"));
    expect(listed.items.map((item) => [item.id, item.kind])).toEqual([[inBeta.consent, "serviceAccount"]]);
  });

  it("leaves no token in an answer that does not give it or in a report, and none in clear in the database", async () => {
    await server.app.afterAnswer.idle();
    expect(server.reports).toEqual([]);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
