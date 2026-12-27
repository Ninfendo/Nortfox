// SPDX-License-Identifier: AGPL-3.0-only

// Client credentials at the token step of the compatible API (issue #14,
// Tokens 4; plan 2.14, D24, D26, D36, D52; L2, L3; P8's and P9's halves). A
// program whose client has a service account in a company gets an access
// token for it with its client id and its secret alone, and the company's
// tenant id in the TenantId header. It never gets a refresh token, since it
// can ask again at any time. A scope narrows the token and never widens it.
// Every tenant id that gives nothing gets one answer, so the step never
// tells whether a company exists. The account lives until its consent is
// revoked or its client deleted, whoever activated it. The companies, the
// people and the programs are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, appPoolHolding, appPoolRewriting, untilAtGate, type AppPool } from "../../../../test/api.ts";
import { someCompatibleSecret, type MadeClient } from "../../../../test/clients.ts";
import {
  COMPATIBLE_LIFETIMES,
  PROGRAM_PLAIN,
  PROGRAM_REFUSALS,
  TOKEN_PATH,
  accountTokensOf,
  approveServiceAccount,
  askForAccount,
  claimsOf,
  exchangeProgramCode,
  expectNamesNobody,
  expectProgramRefused,
  expectReads,
  logInProgram,
  logInServiceAccount,
  makeProgram,
  postAsProgram,
  programTokensOf,
  readAsProgram,
  refreshProgram,
  type AccountTokens,
  type ProgramRefusal,
} from "../../../../test/compatible-login.ts";
import { freshDatabase, type TestDatabase } from "../../../../test/database.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../../test/oauth.ts";
import { MINUTE, expectNoSecretsAtRestFromSignInApps, signIn, signInApp, testClock, writeAs, type SignInApp } from "../../../../test/sign-in.ts";
import { apiCompany, calls, newMember, sessionIn, type ApiCompany } from "../../../../test/users.ts";
import { tokenHash } from "../../../auth/tokens.ts";

const { client: INVALID_CLIENT, tenant: NO_TENANT } = PROGRAM_REFUSALS;

/** The answer to a scope that the service account does not have: the text of the authorization step, in plain text. */
const NO_SCOPE: ProgramRefusal = { type: PROGRAM_PLAIN, body: '{"error":"invalid_scope","error_description":"An unsupported scope was requested"}' };

/** /3's answer to a token without the endpoint's scope. */
const SCOPE_MISSING = '{"ErrorInformation":{"error":1,"message":"Har inte beh\\u00f6righet f\\u00f6r scope.","code":2000663}}';

describe("client credentials at the token step of the compatible API", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let alfa: ApiCompany;
  /** A company whose owner has their own login of the program, and where it has no service account. */
  let beta: ApiCompany;
  /** A program with a service account in Alfa, for three of its four scopes. NortFox has no module of warehouse. */
  let program: MadeClient;
  let tenantId: number;
  let number: number;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    // The database's clock ends an invitation, so the server's starts there.
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    alfa = await apiCompany(server, { app, owner });
    beta = await apiCompany(server, { app, owner }, "Testbolaget Beta AB");
    tenantId = alfa.row.database_number;
    program = await makeProgram(server, alfa.session, { scopes: ["companyinformation", "profile", "warehouse", "bookkeeping"] });
    ({ number } = await approveServiceAccount(server, superuser, program, alfa, ["warehouse", "profile", "companyinformation"]));
    await logInProgram(server, program, beta);
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** How many access tokens and refresh tokens the install holds. */
  async function tokenCounts(): Promise<{ readonly access: number; readonly refresh: number }> {
    const found = await superuser.query<{ access: number; refresh: number }>(
      "SELECT (SELECT count(*)::integer FROM access.compatible_access_tokens) AS access, (SELECT count(*)::integer FROM access.compatible_refresh_tokens) AS refresh",
    );
    return found.rows[0] ?? { access: 0, refresh: 0 };
  }

  /** A new program with a service account in Alfa, and the consent of it. */
  async function activated(name: string): Promise<{ readonly client: MadeClient; readonly consent: string; readonly number: number }> {
    const client = await makeProgram(server, alfa.session, { name });
    const { consent, number: own } = await approveServiceAccount(server, superuser, client, alfa);
    return { client, consent, number: own };
  }

  const revoke = async (consent: string): Promise<void> => {
    expect((await writeAs(server, alfa.session, "DELETE", `/v1/consents/${consent}`, undefined)).status).toBe(204);
  };

  describe("the good answer", () => {
    it("has the established head and its four keys in the established order, and no refresh token, in the answer or in the database (L2)", async () => {
      const before = await tokenCounts();
      const response = await askForAccount(server, program, tenantId);
      expect(response.status).toBe(200);
      expect([...response.headers]).toEqual([
        ["cache-control", "no-store"],
        ["content-type", "application/json"],
        ["pragma", "no-cache"],
      ]);
      const text = await response.text();
      const { access_token: accessToken } = JSON.parse(text) as { access_token: string };
      expect(accessToken).toMatch(/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{342}$/);
      expect(text).toBe(`{"access_token":"${accessToken}","expires_in":3600,"token_type":"bearer","scope":"warehouse profile companyinformation"}`);
      expect(await tokenCounts()).toEqual({ access: before.access + 1, refresh: before.refresh });
    });

    it("gives a token that names the account by its number and the company by the tenant id asked for, and reads that company (P9)", async () => {
      const { access_token: token } = await accountTokensOf(server, program, tenantId);
      expect(claimsOf(token)).toEqual({ userId: number, tenantId, clientId: program.clientId, scope: "warehouse profile companyinformation" });
      const read = (await (await readAsProgram(server, token)).json()) as { CompanyInformation: { DatabaseNumber: number } };
      expect(read.CompanyInformation.DatabaseNumber).toBe(tenantId);
      // The database keeps its hash, and of no code.
      const kept = await superuser.query("SELECT grant_id, scopes FROM access.compatible_access_tokens WHERE token_hash = $1", [tokenHash(token)]);
      expect(kept.rows).toEqual([{ grant_id: null, scopes: ["warehouse", "profile", "companyinformation"] }]);
    });

    it("gives a new token each time, and each works for an hour and not after", async () => {
      const first = await accountTokensOf(server, program, tenantId);
      server.clock.advance(MINUTE);
      const second = await accountTokensOf(server, program, tenantId);
      expect(second.access_token).not.toBe(first.access_token);
      server.clock.advance((COMPATIBLE_LIFETIMES.access - 1) * MINUTE - 1);
      await expectReads(server, first.access_token);
      server.clock.advance(1);
      await expectNamesNobody(server, first.access_token);
      await expectReads(server, second.access_token);
    });

    it("needs no code before it, and no activation when the client allows service accounts no longer: the account that is there goes on", async () => {
      const { client } = await activated("Lönesystemet");
      const { access_token: token } = await accountTokensOf(server, client, tenantId);
      expect((await writeAs(server, alfa.session, "PATCH", `/v1/clients/${client.clientId}`, { serviceAccountsAllowed: false })).status).toBe(200);
      await expectReads(server, token);
      await expectReads(server, (await accountTokensOf(server, client, tenantId)).access_token);
    });
  });

  describe("the scope (L3)", () => {
    it.each([
      ["one", "profile", "profile"],
      ["two, in the order of the consent and not of the request", "companyinformation warehouse", "warehouse companyinformation"],
      ["one twice, with more than one space", " profile  profile ", "profile"],
      ["one of a module that NortFox does not have", "warehouse", "warehouse"],
      ["every one", "companyinformation profile warehouse", "warehouse profile companyinformation"],
      ["none, with no value", "", "warehouse profile companyinformation"],
      ["none, with spaces alone", "  ", "warehouse profile companyinformation"],
    ])("narrows the token to %s, and the answer says which", async (_what, scope, given) => {
      const tokens = await accountTokensOf(server, program, tenantId, { scope });
      expect(tokens.scope).toBe(given);
      expect(claimsOf(tokens.access_token).scope).toBe(given);
    });

    it("that leaves out the endpoint's is refused there, and the next token with no scope has them all", async () => {
      const { access_token: narrow } = await accountTokensOf(server, program, tenantId, { scope: "profile" });
      const refused = await readAsProgram(server, narrow);
      expect({ status: refused.status, text: await refused.text() }).toEqual({ status: 400, text: SCOPE_MISSING });
      await expectReads(server, (await accountTokensOf(server, program, tenantId)).access_token);
    });

    it.each([
      ["that the client is registered for, and the account does not have", "bookkeeping"],
      ["beside one that it has", "profile bookkeeping"],
      ["that no client has", "everything"],
      ["of the MCP login alone", "users"],
      ["in other letters", "Profile"],
      ["with a comma between two that it has", "profile,warehouse"],
    ])("never widens it: one %s gets invalid_scope, and no token", async (_what, scope) => {
      const before = await tokenCounts();
      await expectProgramRefused(await askForAccount(server, program, tenantId, { scope }), NO_SCOPE);
      expect(await tokenCounts()).toEqual(before);
    });
  });

  describe("the tenant id", () => {
    it("of no company, of one where the client has no service account, of one where a person alone uses it, and of another client's account get the same 403 (L3)", async () => {
      const gamma = await apiCompany(server, { app, owner }, "Testbolaget Gamma AB");
      const other = await makeProgram(server, alfa.session, { name: "Kassasystemet" });
      const before = await tokenCounts();
      for (const [client, tenant] of [
        [program, 2147483647],
        [program, gamma.row.database_number],
        [program, beta.row.database_number],
        [other, tenantId],
      ] as const) {
        await expectProgramRefused(await askForAccount(server, client, tenant), NO_TENANT);
      }
      expect(await tokenCounts()).toEqual(before);
    });

    it.each([
      ["no header", undefined],
      ["an empty one", ""],
      ["letters", "abc"],
      ["a number below 0", "-1"],
      ["0", "0"],
      ["one past a 32-bit integer", "2147483648"],
      ["30 digits", "9".repeat(30)],
      ["a sign", "+1"],
      ["a decimal point", "1.0"],
      ["an exponent", "1e3"],
      ["another base", "0x10"],
      ["a digit that is not 0 to 9", "²"],
    ])("that is no positive 32-bit integer gets the same, and is no fault of the server (D52): %s", async (_what, value) => {
      await expectProgramRefused(await askForAccount(server, program, value), NO_TENANT);
    });

    it("sent twice is no number, and one with spaces around it or zeros before it is the number", async () => {
      const headers = new Headers({ "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${Buffer.from(`${program.clientId}:${program.clientSecret}`).toString("base64")}` });
      headers.append("TenantId", String(tenantId));
      headers.append("TenantId", String(tenantId));
      await expectProgramRefused(await server.send(TOKEN_PATH, { method: "POST", headers, body: "grant_type=client_credentials" }), NO_TENANT);
      for (const value of [` ${String(tenantId)} `, `000${String(tenantId)}`]) {
        expect(claimsOf((await accountTokensOf(server, program, value)).access_token).tenantId).toBe(tenantId);
      }
    });

    it("counts for nothing in the form, and nothing with another grant", async () => {
      await expectProgramRefused(await askForAccount(server, program, undefined, { TenantId: String(tenantId), tenant_id: String(tenantId) }), NO_TENANT);
      const { refresh_token: refreshToken } = await logInProgram(server, program, beta);
      const refreshed = await programTokensOf(await postAsProgram(server, TOKEN_PATH, program, { grant_type: "refresh_token", refresh_token: refreshToken }, { TenantId: String(tenantId) }));
      expect(claimsOf(refreshed.access_token).tenantId).toBe(beta.row.database_number);
    });
  });

  it("tells the first fault, in the order that docs/api.md gives them: the client, the form, the tenant id, the scope", async () => {
    const wrong = { clientId: program.clientId, clientSecret: someCompatibleSecret() };
    await expectProgramRefused(await askForAccount(server, wrong, "abc", { scope: "everything" }), INVALID_CLIENT);
    const twice = await postAsProgram(server, TOKEN_PATH, program, "grant_type=client_credentials&scope=everything&scope=everything", { TenantId: "abc" });
    await expectProgramRefused(twice, { type: PROGRAM_PLAIN, body: '{"error":"invalid_request","error_description":"A parameter is given more than once."}' });
    await expectProgramRefused(await askForAccount(server, program, beta.row.database_number, { scope: "everything" }), NO_TENANT);
    await expectProgramRefused(await askForAccount(server, program, tenantId, { scope: "everything" }), NO_SCOPE);
  });

  it("repeats nothing of the request in a refusal", async () => {
    const marker = "marker-3c90";
    for (const response of [await askForAccount(server, program, marker), await askForAccount(server, program, tenantId, { scope: marker })]) {
      expect([await response.text(), ...[...response.headers].flat()].join("\n")).not.toContain(marker);
    }
  });

  it("gets the same 403 once the account's consent is revoked, and the token that it gave is refused at once; a second activation gives its own scopes (D24)", async () => {
    const { client, consent, number: own } = await activated("Orderprogrammet");
    const { access_token: token } = await accountTokensOf(server, client, tenantId);
    await revoke(consent);
    await expectProgramRefused(await askForAccount(server, client, tenantId), NO_TENANT);
    await expectNamesNobody(server, token);
    await approveServiceAccount(server, superuser, client, alfa, ["profile"]);
    const next = await accountTokensOf(server, client, tenantId);
    expect(claimsOf(next.access_token)).toMatchObject({ userId: own, scope: "profile" });
    await expectNamesNobody(server, token);
  });

  it("keeps its tokens to the end of their hour when a second activation takes the consent's place, and gives new ones with the new scopes alone, until the new consent is revoked (L4, D24)", async () => {
    const { client } = await activated("Tidsystemet");
    const { access_token: old } = await accountTokensOf(server, client, tenantId);
    const second = await approveServiceAccount(server, superuser, client, alfa, ["companyinformation"]);
    await expectReads(server, old);
    const { access_token: current, scope } = await accountTokensOf(server, client, tenantId);
    expect(scope).toBe("companyinformation");
    await expectProgramRefused(await askForAccount(server, client, tenantId, { scope: "profile" }), NO_SCOPE);
    await revoke(second.consent);
    for (const token of [old, current]) {
      await expectNamesNobody(server, token);
    }
  });

  it("is no code's: a code that comes back stops its own tokens, and leaves those of the credentials", async () => {
    const client = await makeProgram(server, alfa.session, { name: "Kvittoprogrammet" });
    const { code } = await approveServiceAccount(server, superuser, client, alfa);
    const exchanged = await programTokensOf(await exchangeProgramCode(server, client, code));
    const { access_token: token } = await accountTokensOf(server, client, tenantId);
    await expectProgramRefused(await exchangeProgramCode(server, client, code), PROGRAM_REFUSALS.usedCode);
    await expectNamesNobody(server, exchanged.access_token);
    await expectReads(server, token);
  });

  it("stands beside a person's login of the same client in the same company, each with its own tokens (L12)", async () => {
    const client = await makeProgram(server, alfa.session, { name: "Fakturaprogrammet" });
    const person = await logInProgram(server, client, alfa);
    await expectProgramRefused(await askForAccount(server, client, tenantId), NO_TENANT);
    const account = await logInServiceAccount(server, superuser, client, alfa);
    const { access_token: token } = await accountTokensOf(server, client, tenantId);
    await revoke(account.consent);
    await expectNamesNobody(server, token);
    await expectReads(server, (await programTokensOf(await refreshProgram(server, client, person.refresh_token))).access_token);
  });

  it("goes on when the system administrator who activated the account is removed and deletes their NortFox ID (D26)", async () => {
    const member = await newMember(server, { app, owner }, alfa);
    expect((await calls.updateUser(server, alfa.session, member.id, { adminLevel: "admin" })).status).toBe(200);
    const session = await sessionIn(server, member.person, alfa.id);
    const client = await makeProgram(server, alfa.session, { name: "Butiksprogrammet" });
    await approveServiceAccount(server, superuser, client, { session, id: alfa.id });
    const { access_token: token } = await accountTokensOf(server, client, tenantId);
    expect((await calls.removeUser(server, alfa.session, member.id)).status).toBe(204);
    server.clock.advance(MINUTE);
    const { session: after } = await signIn(server, member.person);
    expect((await writeAs(server, after, "DELETE", "/v1/me", { confirmation: true, verification: { password: member.person.password } })).status).toBe(204);
    await expectReads(server, token);
    await expectReads(server, (await accountTokensOf(server, client, tenantId)).access_token);
  });

  it("ends with its client: the credentials prove nothing, and the token is refused at once", async () => {
    const { client } = await activated("Det gamla programmet");
    const { access_token: token } = await accountTokensOf(server, client, tenantId);
    expect((await writeAs(server, alfa.session, "DELETE", `/v1/clients/${client.clientId}`, undefined)).status).toBe(204);
    await expectProgramRefused(await askForAccount(server, client, tenantId), INVALID_CLIENT);
    await expectNamesNobody(server, token);
  });

  describe("while its token is made", () => {
    /** The answer to a program that asks for its service account's token in Alfa, when `meanwhile` happens after the step has read the consent and before the database keeps the token. */
    async function askedWhile(client: MadeClient, meanwhile: () => Promise<unknown>, form: Readonly<Record<string, string>> = {}): Promise<Response> {
      const held = appPoolHolding(db, 2, /access\.issue_compatible_service_account_token/);
      try {
        const racer = signInApp(held.database, { clock: testClock(server.clock.now()), mail: "none" });
        const answer = askForAccount(racer, client, tenantId, form);
        await untilAtGate(held.gate, answer);
        await meanwhile();
        held.gate.open();
        return await answer;
      } finally {
        await held.pool.end();
      }
    }

    it("gets the 403, and no token, when the consent is revoked", async () => {
      const { client, consent } = await activated("Programmet i kapplöpningen");
      const before = await tokenCounts();
      await expectProgramRefused(await askedWhile(client, () => revoke(consent)), NO_TENANT);
      expect(await tokenCounts()).toEqual(before);
    });

    it("gets one token, of the new consent and with its scopes, when a second activation takes the consent's place, since the account was there all the time (D24)", async () => {
      const { client, number: own } = await activated("Programmet med nytt samtycke");
      const before = await tokenCounts();
      let consent = "";
      const answer = await askedWhile(client, async () => {
        ({ consent } = await approveServiceAccount(server, superuser, client, alfa, ["companyinformation"]));
      });
      expect(answer.status).toBe(200);
      const { access_token: token, scope } = (await answer.json()) as AccountTokens;
      expect(scope).toBe("companyinformation");
      expect(claimsOf(token)).toMatchObject({ userId: own, tenantId, scope: "companyinformation" });
      const kept = await superuser.query("SELECT consent_id, scopes FROM access.compatible_access_tokens WHERE token_hash = $1", [tokenHash(token)]);
      expect(kept.rows).toEqual([{ consent_id: consent, scopes: ["companyinformation"] }]);
      expect(await tokenCounts()).toEqual({ access: before.access + 1, refresh: before.refresh });
      await expectReads(server, token);
    });

    it("gets invalid_scope, and no token, when the new consent does not hold the scope that the program named", async () => {
      const { client } = await activated("Programmet med färre behörigheter");
      const before = await tokenCounts();
      const answer = await askedWhile(client, () => approveServiceAccount(server, superuser, client, alfa, ["companyinformation"]), { scope: "profile" });
      await expectProgramRefused(answer, NO_SCOPE);
      expect(await tokenCounts()).toEqual(before);
    });

    it("tries twice and no more, and gets the 403 when neither try gives a token", async () => {
      const { client } = await activated("Programmet utan tur");
      let tries = 0;
      const refusing = appPoolRewriting(db, 2, (text) => {
        if (!text.includes("access.issue_compatible_service_account_token")) {
          return text;
        }
        tries += 1;
        return "SELECT false AS issued";
      });
      try {
        const unlucky = signInApp(refusing.database, { clock: testClock(server.clock.now()), mail: "none" });
        await expectProgramRefused(await askForAccount(unlucky, client, tenantId), NO_TENANT);
        expect(tries).toBe(2);
      } finally {
        await refusing.pool.end();
      }
    });
  });

  it("writes nothing in the behandlingshistorik or the Kontoaktivitet, since a token is no change of the company's (D46)", async () => {
    const counts = async (): Promise<unknown> =>
      (await superuser.query("SELECT (SELECT count(*) FROM access.events)::integer AS events, (SELECT count(*) FROM access.account_events)::integer AS account, (SELECT count(*) FROM audit.history)::integer AS history")).rows;
    const before = await counts();
    const { access_token: token } = await accountTokensOf(server, program, tenantId);
    await expectReads(server, token);
    await expectProgramRefused(await askForAccount(server, program, 2147483647), NO_TENANT);
    expect(await counts()).toEqual(before);
  });

  it("leaves no token in an answer that does not give it or in a report, and none in clear in the database", async () => {
    await server.app.afterAnswer.idle();
    expect(server.reports).toEqual([]);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
