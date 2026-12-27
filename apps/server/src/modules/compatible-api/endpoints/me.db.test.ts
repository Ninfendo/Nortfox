// SPDX-License-Identifier: AGPL-3.0-only

// GET /3/me (issue #14, E2; plan 2.19, D39, D43): the user read of the
// compatible API calls getMe, the operation of GET /v1/me, and answers in
// the established shape: {"Me":{...}} with its five keys in their order. Id
// is the user number as text, Email the address that the person signs in
// with, SysAdmin true exactly for the owner's and the admin's level in the
// token's company, and Locale the person's language at the call. A service
// account is its own user: its own number, its client's name, no e-mail, no
// system administrator and no language, whichever of its two kinds of token
// it comes with. The people, the companies and the programs are made up, and
// each token comes from a real login.

import { getMe } from "@nortfox/contract";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool } from "../../../../test/api.ts";
import type { MadeClient } from "../../../../test/clients.ts";
import { accountTokensOf, claimsOf, logInProgram, logInServiceAccount, makeProgram, readAsProgram } from "../../../../test/compatible-login.ts";
import { freshDatabase, type TestDatabase } from "../../../../test/database.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../../test/oauth.ts";
import { profile, verification } from "../../../../test/profile.ts";
import { expectNoSecretsAtRestFromSignInApps, jsonOf, signInApp, testClock, writeAs, type SignInApp } from "../../../../test/sign-in.ts";
import { asToken, makeApiToken } from "../../../../test/tokens.ts";
import { apiCompany, calls, newMember, sessionIn, type ApiCompany } from "../../../../test/users.ts";
import { compatibleRoute } from "../route.ts";
import { COMPATIBLE_ROUTES } from "../routes.ts";

/** The start of an escape, a backslash and u, so each expected escape below names its code unit in hex. */
const U = "\\u";

/** A test-only route that shows getMe's answer as the operation gives it. */
const OPERATION_PATH = "/3/testme";
const testGetMeRoute = compatibleRoute({
  method: "GET",
  path: OPERATION_PATH,
  operation: getMe,
  query: { names: [], others: "refuse" },
  input: () => ({ query: {}, body: undefined }),
  output: (me) => ({ TestMe: me }),
});

interface MeAnswer {
  readonly Id: string;
  readonly Name: string;
  readonly Email: string;
  readonly SysAdmin: boolean;
  readonly Locale: string | null;
}

describe("GET /3/me", () => {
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
    server = signInApp(pool.database, { clock: testClock(new Date()), options: { compatibleRoutes: [...COMPATIBLE_ROUTES, testGetMeRoute] } });
    alfa = await apiCompany(server, { app, owner });
    program = await makeProgram(server, alfa.session, { name: "Löneprogrammet" });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  async function read(token: string, path = "/3/me"): Promise<{ status: number; headers: [string, string][]; text: string }> {
    const response = await readAsProgram(server, token, path);
    return { status: response.status, headers: [...response.headers], text: await response.text() };
  }

  /** The user that a token reads. */
  async function meOf(token: string): Promise<MeAnswer> {
    return (await jsonOf<{ Me: MeAnswer }>(await readAsProgram(server, token, "/3/me"))).Me;
  }

  /** A person as the database holds them. */
  async function rowOf(id: string): Promise<{ readonly number: number; readonly name: string; readonly email: string }> {
    const found = await superuser.query<{ number: number; name: string; email: string }>("SELECT number, name, email FROM access.identities WHERE id = $1", [id]);
    return found.rows[0] as { number: number; name: string; email: string };
  }

  const HEADERS = [
    ["cache-control", "no-store"],
    ["content-type", "application/json"],
  ];

  it("answers the person behind the token with the five keys in the established order, byte for byte, as application/json with no charset and no-store", async () => {
    await jsonOf(await profile.updateMe(server, alfa.session, { firstName: "Åsa", lastName: "Öberg", ...verification(alfa.creator.password) }));
    const { number, email } = await rowOf(alfa.creator.id);
    const { access_token: token } = await logInProgram(server, program, alfa);
    expect(await read(token)).toEqual({
      status: 200,
      headers: HEADERS,
      text: `{"Me":{"Id":"${String(number)}","Name":"${U}00c5sa ${U}00d6berg","Email":"${email}","SysAdmin":true,"Locale":"sv_SE"}}`,
    });
    expect(email).toBe(alfa.creator.email);
    // The number is the one that the access token names, which holds it as a JSON number.
    expect(claimsOf(token).userId).toBe(number);
    expect(await read(token, "/3/me/")).toEqual(await read(token));
  });

  it("gives what getMe gives on /v1: the same user, and a system administrator by the same membership", async () => {
    const { access_token: token } = await logInProgram(server, program, alfa);
    const { token: apiToken } = await makeApiToken(server, alfa.session, { scopes: ["profile"] });
    const native = await jsonOf<{ user: { number: number; name: string; email: string }; membership: { adminLevel?: string } }>(await asToken(server, apiToken, "GET", "/v1/me"));
    expect(await meOf(token)).toEqual({ Id: String(native.user.number), Name: native.user.name, Email: native.user.email, SysAdmin: true, Locale: "sv_SE" });
    expect(native.membership.adminLevel).toBe("owner");
    expect((await jsonOf<{ TestMe: unknown }>(await readAsProgram(server, token, OPERATION_PATH))).TestMe).toEqual(native);
  });

  it("gives Locale by the person's language at the call: sv_SE for Swedish and en_GB for English, on the same token", async () => {
    const { access_token: token } = await logInProgram(server, program, alfa);
    const seen: (string | null)[] = [(await meOf(token)).Locale];
    for (const language of ["en", "sv"]) {
      await jsonOf(await profile.updateMe(server, alfa.session, { language }));
      seen.push((await meOf(token)).Locale);
    }
    expect(seen).toEqual(["sv_SE", "en_GB", "sv_SE"]);
  });

  it("gives SysAdmin true exactly for the owner's and the admin's level in the token's company, as it is now", async () => {
    const member = await newMember(server, { app, owner }, alfa);
    const { access_token: token } = await logInProgram(server, program, { session: await sessionIn(server, member.person, alfa.id), id: alfa.id });
    const sysAdmin = async (): Promise<boolean> => (await meOf(token)).SysAdmin;
    expect(await sysAdmin()).toBe(false);
    for (const granted of ["bookkeeping", "approval-read", "read", "auditor"]) {
      await jsonOf(await calls.assignProgram(server, alfa.session, member.id, granted));
      expect(await sysAdmin(), granted).toBe(false);
      // An auditor holds no other program, so each goes before the next one comes.
      expect((await calls.removeProgram(server, alfa.session, member.id, granted)).status, granted).toBe(204);
    }
    await jsonOf(await calls.updateUser(server, alfa.session, member.id, { programsAdministered: [{ program: "bookkeeping" }] }));
    expect(await sysAdmin()).toBe(false);
    await jsonOf(await calls.updateUser(server, alfa.session, member.id, { adminLevel: "admin" }));
    expect(await sysAdmin()).toBe(true);
    await jsonOf(await calls.updateUser(server, alfa.session, member.id, { adminLevel: null }));
    expect(await sysAdmin()).toBe(false);
    // In their own company the same person is the owner, and a token of it says so.
    const own = await apiCompany(server, { app, owner }, "Testbolaget Gamma AB", member.person);
    const { access_token: there } = await logInProgram(server, program, own);
    expect([await sysAdmin(), (await meOf(there)).SysAdmin]).toEqual([false, true]);
    expect((await meOf(there)).Id).toBe((await meOf(token)).Id);
  });

  it("answers a service account as its own user, byte for byte and alike for both kinds of its token, also for a client that another company registered", async () => {
    const beta = await apiCompany(server, { app, owner }, "Testbolaget Beta AB");
    for (const company of [alfa, beta]) {
      const account = await logInServiceAccount(server, superuser, program, company);
      const { access_token: byCredentials } = await accountTokensOf(server, program, company.row.database_number);
      expect(byCredentials).not.toBe(account.tokens.access_token);
      const expected = { status: 200, headers: HEADERS, text: `{"Me":{"Id":"${String(account.number)}","Name":"L${U}00f6neprogrammet","Email":"","SysAdmin":false,"Locale":null}}` };
      expect(await read(account.tokens.access_token)).toEqual(expected);
      expect(await read(byCredentials)).toEqual(expected);
      expect(claimsOf(byCredentials).userId).toBe(account.number);
      // Its own number: nobody's, and not the one of the system administrator who activated it.
      expect((await superuser.query("SELECT 1 FROM access.identities WHERE number = $1", [account.number])).rows).toEqual([]);
    }
  });

  it("gives a service account the name that its client has now, and the same Id after a new activation", async () => {
    const client = await makeProgram(server, alfa.session, { name: "Kassaprogrammet" });
    const first = await logInServiceAccount(server, superuser, client, alfa);
    const before = await meOf(first.tokens.access_token);
    expect(before).toMatchObject({ Id: String(first.number), Name: "Kassaprogrammet" });
    await jsonOf(await writeAs(server, alfa.session, "PATCH", `/v1/clients/${client.clientId}`, { name: "Kassan" }));
    expect((await meOf(first.tokens.access_token)).Name).toBe("Kassan");
    const again = await logInServiceAccount(server, superuser, client, alfa);
    expect(await meOf(again.tokens.access_token)).toEqual({ ...before, Name: "Kassan" });
  });

  it("is getMe's answer for a service account: the account as the user, the company and the permissions, and nothing that only a person has", async () => {
    const account = await logInServiceAccount(server, superuser, program, alfa);
    const company = await jsonOf(await asToken(server, (await makeApiToken(server, alfa.session, { scopes: ["companyinformation"] })).token, "GET", "/v1/company"));
    expect((await jsonOf<{ TestMe: unknown }>(await readAsProgram(server, account.tokens.access_token, OPERATION_PATH))).TestMe).toEqual({
      user: { id: account.id, name: "Löneprogrammet", email: "", number: account.number, language: "sv" },
      company,
      permissions: ["company:read"],
    });
    // Without companyinformation the account holds no permission, and getMe still names its company.
    const { access_token: narrowed } = await accountTokensOf(server, program, alfa.row.database_number, { scope: "profile" });
    expect((await jsonOf<{ TestMe: unknown }>(await readAsProgram(server, narrowed, OPERATION_PATH))).TestMe).toMatchObject({ company: { id: alfa.id }, permissions: [] });
  });

  describe("its query (plan D43): it checks limit, page, offset and lastmodified, and ignores every other name, as the company read does", () => {
    let person: string;
    let account: string;

    beforeAll(async () => {
      person = (await logInProgram(server, program, alfa)).access_token;
      account = (await logInServiceAccount(server, superuser, program, alfa)).tokens.access_token;
    });

    it.each([
      ["limit=abc", `V${U}00e4rdet m${U}00e5ste vara ett heltal (abc).`, 2002585],
      ["page=abc", `V${U}00e4rdet m${U}00e5ste vara ett heltal (abc).`, 2002585],
      ["offset=abc", `V${U}00e4rdet m${U}00e5ste vara ett heltal (abc).`, 2002585],
      ["lastmodified=abc", `Ogiltig tidst${U}00e4mpel.`, 2000734],
    ])("refuses %s", async (search, text, code) => {
      for (const token of [person, account]) {
        expect(await read(token, `/3/me?${search}`)).toEqual({ status: 400, headers: HEADERS, text: `{"ErrorInformation":{"error":1,"message":"${text}","code":${String(code)}}}` });
      }
    });

    it.each(["limit=1", "page=-1", "foo=bar", "Limit=abc", "financialyear=abc", "financialyear=99", "financialyeardate=abc", "sortorder=asc"])(
      "gives the normal answer, byte for byte, for %s",
      async (search) => {
        for (const token of [person, account]) {
          const answer = await read(token, `/3/me?${search}`);
          expect(answer.status).toBe(200);
          expect(answer).toEqual(await read(token));
        }
      },
    );
  });

  it("leaves no token in an answer that does not give it or in a report, and none in clear in the database", async () => {
    await server.app.afterAnswer.idle();
    expect(server.reports).toEqual([]);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
