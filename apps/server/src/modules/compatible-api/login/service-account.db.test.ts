// SPDX-License-Identifier: AGPL-3.0-only

// A service account of a compatible client (issue #14, Authorization, Tokens
// and A request through the compatible API; plan 2.13 to 2.17, D24, D26,
// D56; L4, L5, L12, L14, L19, L23). A program asks for it with
// account_type=service, and a system administrator of the company activates
// it. No other member may, and no session from a BankID login. There is one
// for a client and a company: a second activation keeps it, with its number,
// and gives it a new consent in the old one's place.
//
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
import { bankIdSignIn, freeNumber, turnOnBankId } from "../../../../test/bankid.ts";
import { PROGRAM_REDIRECT_URI, type MadeClient } from "../../../../test/clients.ts";
import {
  COMPATIBLE_LIFETIMES,
  PROGRAM_REFUSALS,
  approveServiceAccount,
  claimsOf,
  exchangeProgramCode,
  expectNamesNobody,
  expectProgramRefused,
  expectReads,
  logInProgram,
  logInServiceAccount,
  makeProgram,
  openStep,
  programTokensOf,
  readAsProgram,
  refreshProgram,
  serviceAccountOf,
  type ApprovingSession,
  type ServiceAccountLogin,
} from "../../../../test/compatible-login.ts";
import { freshDatabase, type TestDatabase } from "../../../../test/database.ts";
import { approveRequest, denyRequest, expectNoTokensButIssuedFromSignInApps, getRequest, type OpenedOverHttp } from "../../../../test/oauth.ts";
import {
  MINUTE,
  addSignInIdentity,
  expectNoSecretsAtRestFromSignInApps,
  getAs,
  jsonOf,
  signIn,
  signInApp,
  testClock,
  writeAs,
  type SignInApp,
  type TestIdentity,
} from "../../../../test/sign-in.ts";
import { apiCompany, calls, invite, joinWith, newMember, sessionIn, type ApiCompany, type TestMember } from "../../../../test/users.ts";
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

  /** A new member of Alfa, whom its owner gives a role, in a browser of their own. A system administrator by default. */
  async function newApprover(
    giveRole: (member: TestMember) => Promise<Response> | undefined = (member) => calls.updateUser(server, alfa.session, member.id, { adminLevel: "admin" }),
  ): Promise<ApprovingSession & { readonly member: TestMember }> {
    const member = await newMember(server, { app, owner }, alfa);
    const given = giveRole(member);
    if (given !== undefined) {
      await jsonOf(await given);
    }
    return { session: await sessionIn(server, member.person, alfa.id), id: alfa.id, member };
  }

  /** The login of a new program's service account in Alfa, with the system administrator who activated it and has their own login of the same program. */
  async function activatedByMember(): Promise<{
    readonly program: MadeClient;
    readonly by: ApprovingSession;
    readonly member: TestMember;
    readonly account: ServiceAccountLogin;
    readonly theirs: string;
  }> {
    const own = await makeProgram(server, alfa.session, { name: "Orderprogrammet" });
    const by = await newApprover();
    const { access_token: theirs } = await logInProgram(server, own, by);
    return { program: own, by, member: by.member, account: await logInServiceAccount(server, superuser, own, by), theirs };
  }

  /** The service accounts and the consents that the install holds of `client`, the oldest first, with who activated each. */
  async function heldBy(client: MadeClient): Promise<{ readonly accounts: Record<string, unknown>[]; readonly consents: Record<string, unknown>[] }> {
    const accounts = await superuser.query<Record<string, unknown>>(
      `SELECT a.id, a.account_company_id AS company, a.number FROM access.service_accounts AS a
       JOIN access.compatible_clients AS c ON c.id = a.compatible_client_id WHERE c.client_id = $1 ORDER BY a.number`,
      [client.clientId],
    );
    const consents = await superuser.query<Record<string, unknown>>(
      `SELECT k.consent_company_id AS company, k.kind, k.service_account_id AS account, k.identity_id AS by, k.scopes, k.revoked_at IS NULL AS live FROM access.compatible_consents AS k
       JOIN access.compatible_clients AS c ON c.id = k.compatible_client_id WHERE c.client_id = $1 ORDER BY k.approved_at, k.id`,
      [client.clientId],
    );
    return { accounts: accounts.rows, consents: consents.rows };
  }

  describe("its activation", () => {
    /** A state that needs its encoding. */
    const STATE = "a&b=c d/å";

    /** Opens a request for the service account of `client`, with the scopes that a program of these tests asks for by default. */
    function opened(client: MadeClient, scopes = "companyinformation profile"): Promise<OpenedOverHttp> {
      return openStep(server, client.clientId, { account_type: "service", scope: scopes, state: STATE });
    }

    /** Approves a request as asked, in `company` and the session given. */
    function approve(request: OpenedOverHttp, session: string, company: string, scopes = "companyinformation profile"): Promise<Response> {
      return approveRequest(server, session, request.request, { companyId: company, scopes: scopes.split(" ") }, { login: request.binding });
    }

    /** Where an approval that got 200 sends the browser. */
    async function redirectOf(answer: Response): Promise<string> {
      return (await jsonOf<{ redirectTo: string }>(answer)).redirectTo;
    }

    const withCode = new RegExp(`^${PROGRAM_REDIRECT_URI.replaceAll(".", "\\.")}\\?code=nfe_[0-9a-f]{36}&state=${encodeURIComponent(STATE)}$`);

    /** Everything that an activation makes, as one text. */
    async function everyRow(): Promise<string> {
      const tables = ["access.service_accounts", "access.compatible_consents", "access.compatible_codes", "access.events", "access.account_events"];
      const rows: unknown[] = [];
      for (const table of tables) {
        rows.push((await superuser.query(`SELECT pg_catalog.jsonb_agg(t ORDER BY t::text)::text AS rows FROM ${table} AS t`)).rows);
      }
      return JSON.stringify(rows);
    }

    it("by the company's owner, and by its admin, gives the company one service account, its consent and its code (L5, P11)", async () => {
      const client = await makeProgram(server, alfa.session, { name: "Lönesystemet" });
      const admin = await newApprover();
      const byOwner = await redirectOf(await approve(await opened(client), alfa.session, alfa.id));
      expect(byOwner).toMatch(withCode);
      const first = await serviceAccountOf(superuser, client, alfa.id);
      const byAdmin = await redirectOf(await approve(await opened(client, "profile"), admin.session, alfa.id, "profile"));
      expect(byAdmin).toMatch(withCode);
      const { accounts, consents } = await heldBy(client);
      expect(accounts).toEqual([{ id: first?.id, company: alfa.id, number: first?.number }]);
      const consent = { company: alfa.id, kind: "serviceAccount", account: first?.id };
      expect(consents).toEqual([
        { ...consent, by: alfa.creator.id, scopes: ["companyinformation", "profile"], live: false },
        { ...consent, by: admin.member.person.id, scopes: ["profile"], live: true },
      ]);
    });

    const full = (assigned: string) => (member: TestMember) => calls.assignProgram(server, alfa.session, member.id, assigned);

    it.each<[string, (member: TestMember) => Promise<Response> | undefined]>([
      ["with no program", () => undefined],
      ["with Bokföring", full("bookkeeping")],
      ["with Attest och läs", full("approval-read")],
      ["with Läs", full("read")],
      ["with Revisor", full("auditor")],
      ["who administers a program", (member) => calls.updateUser(server, alfa.session, member.id, { programsAdministered: [{ program: "bookkeeping" }] })],
    ])("is refused at the redirect to a member %s, and makes nothing (L5, L19, P11)", async (_role, giveRole) => {
      const by = await newApprover(giveRole);
      const request = await opened(program);
      const before = await everyRow();
      expect(await redirectOf(await approve(request, by.session, alfa.id))).toBe(
        `${PROGRAM_REDIRECT_URI}?error=access_denied&error_description=Missing%20system%20administrator&state=${encodeURIComponent(STATE)}`,
      );
      expect(await everyRow()).toBe(before);
      // The request is used, as a denial uses it, so the member's own browser cannot try again with another role.
      expect(await jsonOf(await approve(request, alfa.session, alfa.id), 422)).toMatchObject({ code: "authorization-request-invalid" });
    });

    it("goes by what the member holds now in the company picked, whatever the session's company is", async () => {
      const client = await makeProgram(server, alfa.session, { name: "Kassasystemet" });
      const by = await newApprover();
      const mine = await apiCompany(server, { app, owner }, "Testbolaget Gamma AB", by.member.person);
      // They are a system administrator of both, and then of their own alone.
      const early = await opened(client);
      await jsonOf(await calls.updateUser(server, alfa.session, by.member.id, { adminLevel: null }));
      expect(await redirectOf(await approve(early, by.session, alfa.id))).toContain("error_description=Missing%20system%20administrator");
      expect(await redirectOf(await approve(await opened(client), mine.session, alfa.id))).toContain("error=access_denied");
      // The session works in Alfa, and the company picked is their own.
      expect(await redirectOf(await approve(await opened(client), by.session, mine.id))).toMatch(withCode);
      expect((await heldBy(client)).consents).toEqual([
        expect.objectContaining({ company: mine.id, kind: "serviceAccount", by: by.member.person.id, live: true }) as unknown,
      ]);
    });

    it("passes for a scope that gives the system administrator nothing, whose own login of the program is refused for it (L14)", async () => {
      const gamma = await apiCompany(server, { app, owner }, "Testbolaget Gamma AB");
      const asked = { scope: "bookkeeping", state: STATE };
      const own = await openStep(server, program.clientId, asked);
      expect(await redirectOf(await approve(own, gamma.session, gamma.id, "bookkeeping"))).toContain("error_description=Not%20licensed%20for%20requested%20scope");
      expect(await redirectOf(await approve(await opened(program, "bookkeeping"), gamma.session, gamma.id, "bookkeeping"))).toMatch(withCode);
      const account = await serviceAccountOf(superuser, program, gamma.id);
      expect((await heldBy(program)).consents).toContainEqual({ company: gamma.id, kind: "serviceAccount", account: account?.id, by: gamma.creator.id, scopes: ["bookkeeping"], live: true });
    });

    it("takes the scopes as asked, and a denial gives nothing, as for a person's login", async () => {
      const client = await makeProgram(server, alfa.session, { name: "Tidsystemet" });
      const request = await opened(client);
      expect(await jsonOf(await approve(request, alfa.session, alfa.id, "profile"), 422)).toMatchObject({ code: "scopes-as-asked" });
      expect(await redirectOf(await denyRequest(server, alfa.session, request.request, { login: request.binding }))).toBe(
        `${PROGRAM_REDIRECT_URI}?error=access_denied&state=${encodeURIComponent(STATE)}`,
      );
      expect(await heldBy(client)).toEqual({ accounts: [], consents: [] });
    });

    // The owner's choices G and N of 2026-12-01 (D56).
    it("is refused to a session from a BankID login before every other check, writes nothing, and leaves the request open for the password (L23)", async () => {
      const number = await freeNumber(owner);
      const person: TestIdentity = await addSignInIdentity(owner, { personalIdentityNumber: number });
      await turnOnBankId(owner, person.id);
      const mine = await apiCompany(server, { app, owner }, "Testbolaget Epsilon AB", person);
      // In Alfa they are a member with no role.
      await joinWith(server, person, (await invite(server, alfa.session, person.email)).token);
      const client = await makeProgram(server, alfa.session, { name: "Butiksprogrammet" });
      const request = await opened(client);
      const session = await bankIdSignIn(server, server.bankId, { ...person, personalIdentityNumber: number }, { cookies: { login: request.binding } });
      const before = await everyRow();
      for (const company of [mine.id, alfa.id]) {
        expect(await jsonOf(await approve(request, session, company), 422)).toMatchObject({ code: "bankid-session-not-allowed" });
      }
      expect(await everyRow()).toBe(before);
      expect(await heldBy(client)).toEqual({ accounts: [], consents: [] });
      expect(await jsonOf(await getRequest(server, session, request.request, request.binding))).toMatchObject({ serviceAccount: true });
      server.clock.advance(MINUTE);
      const byPassword = (await signIn(server, person, { cookies: { login: request.binding } })).session;
      expect(await redirectOf(await approve(request, byPassword, mine.id))).toMatch(withCode);
      expect((await heldBy(client)).accounts).toHaveLength(1);
    });

    it("is refused once the client allows service accounts no longer, and the account that is there goes on", async () => {
      const client = await makeProgram(server, alfa.session, { name: "Lagersystemet" });
      const { tokens } = await logInServiceAccount(server, superuser, client, alfa);
      const request = await opened(client);
      expect((await writeAs(server, alfa.session, "PATCH", `/v1/clients/${client.clientId}`, { serviceAccountsAllowed: false })).status).toBe(200);
      expect(await jsonOf(await approve(request, alfa.session, alfa.id), 422)).toMatchObject({ code: "authorization-request-invalid" });
      await expectReads(server, tokens.access_token);
      await expectReads(server, (await programTokensOf(await refreshProgram(server, client, tokens.refresh_token))).access_token);
    });

    it("a second time keeps the account and its number, stops the old refresh token and a code that waits, and lets the old access tokens last out their hour (L4, D24)", async () => {
      const client = await makeProgram(server, alfa.session, { name: "Fakturaprogrammet" });
      const first = await logInServiceAccount(server, superuser, client, alfa);
      const last = await programTokensOf(await refreshProgram(server, client, first.tokens.refresh_token));
      const waiting = await approveServiceAccount(server, superuser, client, alfa);
      const second = await approveServiceAccount(server, superuser, client, await newApprover(), ["companyinformation"]);
      expect([waiting, second].map(({ id, number }) => [id, number])).toEqual([
        [first.id, first.number],
        [first.id, first.number],
      ]);
      expect(new Set([first.consent, waiting.consent, second.consent]).size).toBe(3);
      await expectProgramRefused(await exchangeProgramCode(server, client, waiting.code), CODE_REFUSED);
      for (const tokens of [first.tokens, last]) {
        await expectProgramRefused(await refreshProgram(server, client, tokens.refresh_token), REFRESH_REFUSED);
        await expectReads(server, tokens.access_token);
      }
      const next = await programTokensOf(await exchangeProgramCode(server, client, second.code));
      expect(claimsOf(next.access_token)).toMatchObject({ userId: first.number, scope: "companyinformation" });
      // A revoke of the newest consent stops them all, along the chain of the replaced ones.
      expect((await writeAs(server, alfa.session, "DELETE", `/v1/consents/${second.consent}`, undefined)).status).toBe(204);
      for (const tokens of [first.tokens, last, next]) {
        await expectNamesNobody(server, tokens.access_token);
      }
      // After a revoke, a new activation finds the same account.
      expect(await logInServiceAccount(server, superuser, client, alfa)).toMatchObject({ id: first.id, number: first.number });
    });

    it("lives beside a person's login of the same client in the same company, and neither takes the other's place (L12)", async () => {
      const client = await makeProgram(server, alfa.session, { name: "Kvittoprogrammet" });
      const person = await logInProgram(server, client, alfa);
      const account = await logInServiceAccount(server, superuser, client, alfa);
      const again = await logInProgram(server, client, alfa);
      const accountAgain = await logInServiceAccount(server, superuser, client, alfa);
      // Each replaced its own kind alone.
      for (const old of [person, account.tokens]) {
        await expectProgramRefused(await refreshProgram(server, client, old.refresh_token), REFRESH_REFUSED);
      }
      expect((await heldBy(client)).consents.map((consent) => [consent["kind"], consent["live"]])).toEqual([
        ["user", false],
        ["serviceAccount", false],
        ["user", true],
        ["serviceAccount", true],
      ]);
      const [owners] = (await superuser.query<{ number: number }>("SELECT number FROM access.identities WHERE id = $1", [alfa.creator.id])).rows;
      const personNow = await programTokensOf(await refreshProgram(server, client, again.refresh_token));
      const accountNow = await programTokensOf(await refreshProgram(server, client, accountAgain.tokens.refresh_token));
      expect([claimsOf(personNow.access_token).userId, claimsOf(accountNow.access_token).userId]).toEqual([owners?.number, account.number]);
      // The service account's end leaves the person's login, and the client's list shows both kinds before it.
      expect((await writeAs(server, alfa.session, "DELETE", `/v1/consents/${accountAgain.consent}`, undefined)).status).toBe(204);
      await expectNamesNobody(server, accountNow.access_token);
      await expectReads(server, personNow.access_token);
    });
  });

  it("gets tokens for its code, and a new pair for a refresh token, which name the account's number and its company's", async () => {
    const { tokens, number } = await logInServiceAccount(server, superuser, program, alfa, ["profile", "companyinformation"]);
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
    const { tokens, id, number, consent } = await logInServiceAccount(server, superuser, program, alfa, ["bookkeeping", "profile", "companyinformation"]);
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
    const { tokens, id } = await logInServiceAccount(server, superuser, program, alfa, ["bookkeeping"]);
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

  it("goes on when the member who activated it is a system administrator no longer, is deactivated or removed, or deletes their NortFox ID", async () => {
    type Ending = (member: TestMember, session: string) => Promise<Response>;
    const demoted: Ending = (member) => calls.updateUser(server, alfa.session, member.id, { adminLevel: null });
    const endings: (readonly [end: Ending, status: number])[] = [
      [demoted, 200],
      [(member) => calls.updateUser(server, alfa.session, member.id, { active: false }), 200],
      [(member) => calls.removeUser(server, alfa.session, member.id), 204],
      [(member, session) => writeAs(server, session, "DELETE", "/v1/me", { confirmation: true, verification: { password: member.person.password } }), 204],
    ];
    for (const [end, status] of endings) {
      const { program: own, by, member, account, theirs } = await activatedByMember();
      await expectReads(server, theirs);
      const waiting = await approveServiceAccount(server, superuser, own, by);
      expect((await end(member, by.session)).status).toBe(status);
      if (end === demoted) {
        // Their own login gives a member's rights, and goes on with those.
        await expectReads(server, theirs);
        await calls.removeUser(server, alfa.session, member.id);
      }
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
    const { code } = await approveServiceAccount(server, superuser, program, alfa);
    await expectProgramRefused(await exchangeProgramCode(server, other, code), CODE_REFUSED);
    const tokens = await programTokensOf(await exchangeProgramCode(server, program, code));
    await expectProgramRefused(await refreshProgram(server, other, tokens.refresh_token), REFRESH_REFUSED);
    await expectReads(server, tokens.access_token);
    await expectProgramRefused(await exchangeProgramCode(server, program, code), CODE_USED);
    await expectNamesNobody(server, tokens.access_token);
    await expectProgramRefused(await refreshProgram(server, program, tokens.refresh_token), REFRESH_REFUSED);
  });

  it("has an access token for an hour, as a person's", async () => {
    const { tokens } = await logInServiceAccount(server, superuser, program, alfa);
    server.clock.advance(COMPATIBLE_LIFETIMES.access * MINUTE - 1);
    await expectReads(server, tokens.access_token);
    server.clock.advance(1);
    await expectNamesNobody(server, tokens.access_token);
  });

  it("is one account in each company, and its token works in its own alone", async () => {
    const beta = await apiCompany(server, { app, owner }, "Testbolaget Beta AB");
    const inAlfa = await logInServiceAccount(server, superuser, program, alfa);
    const inBeta = await logInServiceAccount(server, superuser, program, beta);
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
