// SPDX-License-Identifier: AGPL-3.0-only

// M7 (issue 12, "Users in a company" 4; Sessions 2; "API tokens" 4; OAuth
// for MCP clients 7): "Aktiv användare" off. A deactivated member cannot
// choose the company, and their session, their API token and their MCP
// token for it are refused on the next request. Their rights are kept, and
// reactivating restores the same rights: the session stays ended, and the
// API token and the MCP token work again, with the same permissions (choice
// 11): a deactivation revokes no token and no consent.

import { fullPermissions } from "@nortfox/contract";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MCP_ERAS, appPool, callTool, mcpClient, postMcp, bearer, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { approveThroughStep, exchangeCode, expectNoTokensButIssuedFromSignInApps, mcpLogin, oauthErrorOf, refresh, tokensOf } from "../../../test/oauth.ts";
import {
  MINUTE,
  chooseCompany,
  expectNoSecretsAtRestFromSignInApps,
  getAs,
  jsonOf,
  signIn,
  signInApp,
  testClock,
  type SignInApp,
} from "../../../test/sign-in.ts";
import { asToken, makeApiToken } from "../../../test/tokens.ts";
import { apiCompany, calls, newMember, sessionIn, type ApiCompany } from "../../../test/users.ts";

describe("a deactivated member", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let pool: AppPool;
  let server: SignInApp;
  let company: ApiCompany;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    pool = appPool(db, 4);
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    company = await apiCompany(server, { app, owner });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  it("cannot choose the company", async () => {
    const member = await newMember(server, { app, owner }, company);
    expect((await calls.updateUser(server, company.session, member.id, { active: false })).status).toBe(200);
    server.clock.advance(MINUTE);
    const { session } = await signIn(server, member.person);
    expect(await jsonOf<ProblemBody>(await chooseCompany(server, session, company.id), 422)).toMatchObject({ code: "company-not-available", pointer: "/companyId" });
    const companies = await jsonOf<{ items: unknown[] }>(await getAs(server, session, "/v1/companies"));
    expect(companies.items).toEqual([]);
  });

  it("their session, API token and MCP token are refused on the next request", async () => {
    const member = await newMember(server, { app, owner }, company);
    const session = await sessionIn(server, member.person, company.id);
    const { token } = await makeApiToken(server, session, { scopes: ["companyinformation", "profile"] });
    const { tokens } = await mcpLogin(server, session, company.id, ["companyinformation", "profile"]);
    const mcp = await mcpClient(server.app, { token: tokens.access_token });
    expect((await getAs(server, session, "/v1/company")).status).toBe(200);
    expect((await asToken(server, token, "GET", "/v1/company")).status).toBe(200);
    expect(await callTool(mcp, "getCompany")).toMatchObject({ isError: false, structured: { id: company.id } });
    expect((await calls.updateUser(server, company.session, member.id, { active: false })).status).toBe(200);
    for (const refused of [await getAs(server, session, "/v1/company"), await asToken(server, token, "GET", "/v1/company")]) {
      expect(refused.status).toBe(401);
      expect(((await refused.json()) as ProblemBody).code).toBe("authentication-required");
    }
    // The MCP token names no actor on its next request, by the client already connected and by a new one.
    await expect(callTool(mcp, "getCompany")).rejects.toThrow();
    await mcp.close();
    for (const era of MCP_ERAS) {
      await expect(mcpClient(server.app, { token: tokens.access_token, era })).rejects.toThrow();
    }
    expect((await postMcp(server.app, "tools/list", bearer(tokens.access_token))).status).toBe(401);
    // The session stays ended when the member is active again; the API token and the MCP token work again.
    expect((await calls.updateUser(server, company.session, member.id, { active: true })).status).toBe(200);
    expect((await getAs(server, session, "/v1/me")).status).toBe(401);
    expect((await asToken(server, token, "GET", "/v1/me")).status).toBe(200);
    const again = await mcpClient(server.app, { token: tokens.access_token });
    expect(await callTool(again, "getMe")).toMatchObject({ isError: false, structured: { user: { id: member.person.id } } });
    await again.close();
  });

  it("their MCP client's refresh token and a code approved before are refused while they are inactive, and stay unused, so each works once they are active again", async () => {
    const member = await newMember(server, { app, owner }, company);
    const session = await sessionIn(server, member.person, company.id);
    const login = await mcpLogin(server, session, company.id, ["profile"]);
    const approval = await approveThroughStep(server, session, company.id, { scopes: ["profile"], extra: { scope: "profile" } });
    const refreshToken = login.tokens.refresh_token ?? "";
    expect((await calls.updateUser(server, company.session, member.id, { active: false })).status).toBe(200);
    expect(await oauthErrorOf(await refresh(server, login.clientId, refreshToken))).toMatchObject({ error: "invalid_grant" });
    expect(await oauthErrorOf(await exchangeCode(server, approval.clientId, approval.code, approval.verifier))).toMatchObject({ error: "invalid_grant" });
    expect((await calls.updateUser(server, company.session, member.id, { active: true })).status).toBe(200);
    const refreshed = await tokensOf(await refresh(server, login.clientId, refreshToken));
    const exchanged = await tokensOf(await exchangeCode(server, approval.clientId, approval.code, approval.verifier));
    for (const access of [refreshed.access_token, exchanged.access_token]) {
      const client = await mcpClient(server.app, { token: access });
      expect(await callTool(client, "getMe")).toMatchObject({ isError: false, structured: { user: { id: member.person.id } } });
      await client.close();
    }
  });

  it("reactivating restores the same rights", async () => {
    const member = await newMember(server, { app, owner }, company);
    await calls.assignProgram(server, company.session, member.id, "bookkeeping", { permissions: ["vouchers.view", "vouchers.book", "reports.vat"] });
    await calls.assignProgram(server, company.session, member.id, "auditor");
    await calls.updateUser(server, company.session, member.id, { programsAdministered: [{ program: "read" }], idleTimeout: 60 });
    const session = await sessionIn(server, member.person, company.id);
    const { token } = await makeApiToken(server, session, { scopes: ["profile"] });
    const { tokens } = await mcpLogin(server, session, company.id, ["profile"]);
    const before = await jsonOf<{ permissions: string[]; membership: unknown }>(await getAs(server, session, "/v1/me"));
    expect(before.permissions).toEqual(["company:read", "consents:own", "programs:grant", "tokens:own", "users:read", ...new Set([...fullPermissions("auditor"), "vouchers.book", "reports.vat"])].sort());
    const beforeByToken = await jsonOf<{ permissions: string[] }>(await asToken(server, token, "GET", "/v1/me"));
    expect(beforeByToken.permissions).toEqual(before.permissions);
    const byMcp = async (): Promise<unknown> => {
      const client = await mcpClient(server.app, { token: tokens.access_token });
      try {
        const answer = await callTool(client, "getMe");
        expect(answer.isError).toBe(false);
        return answer.structured;
      } finally {
        await client.close();
      }
    };
    const beforeByMcp = await byMcp();
    expect(beforeByMcp).toEqual(beforeByToken);
    await calls.updateUser(server, company.session, member.id, { active: false });
    const inactive = await jsonOf<{ status: string; programs: unknown[] }>(await calls.getUser(server, company.session, member.id));
    expect(inactive.status).toBe("inactive");
    expect(inactive.programs).toHaveLength(2);
    await calls.updateUser(server, company.session, member.id, { active: true });
    const after = await jsonOf<{ permissions: string[]; membership: unknown }>(await getAs(server, await sessionIn(server, member.person, company.id), "/v1/me"));
    expect(after).toEqual(before);
    expect(await jsonOf(await asToken(server, token, "GET", "/v1/me"))).toEqual(beforeByToken);
    expect(await byMcp()).toEqual(beforeByMcp);
  });

  it("leaves no token in an answer but those the MCP login gave, and no secret at rest", async () => {
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
