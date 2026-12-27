// SPDX-License-Identifier: AGPL-3.0-only

// A client of one company that another company activates (slice 2e, Clients
// 1; decision 9; L11). A program is registered once and used by every
// company on the install that lets it in. Its tokens reach the company that
// the person chose at the approval, and no other: not the one that
// registered the client, not another that the same person works in, and a
// TenantId header does not change that. The registering company neither
// lists nor revokes the other's consent, and the end of one company's
// consent leaves the others. The companies, the people and the program are
// made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool } from "../../../../test/api.ts";
import type { MadeClient } from "../../../../test/clients.ts";
import {
  expectNamesNobody,
  expectReads,
  logInProgram,
  makeProgram,
  programTokensOf,
  refreshProgram,
  type ApprovingSession,
} from "../../../../test/compatible-login.ts";
import { freshDatabase, type TestDatabase } from "../../../../test/database.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../../test/oauth.ts";
import { expectNoSecretsAtRestFromSignInApps, getAs, jsonOf, signInApp, writeAs, type SignInApp } from "../../../../test/sign-in.ts";
import { apiCompany, sessionIn, type ApiCompany } from "../../../../test/users.ts";

describe("a client of one company, activated in another", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let pool: AppPool;
  let server: SignInApp;
  /** Alfa registers the program. Beta and Gamma, of one person, activate it. */
  let alfa: ApiCompany;
  let beta: ApiCompany;
  let gamma: ApiCompany;
  let program: MadeClient;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    pool = appPool(db, 4);
    server = signInApp(pool.database);
    alfa = await apiCompany(server, { app, owner }, "Testbolaget Alfa AB");
    beta = await apiCompany(server, { app, owner }, "Testbolaget Beta AB");
    gamma = await apiCompany(server, { app, owner }, "Testbolaget Gamma AB", beta.creator);
    program = await makeProgram(server, alfa.session, { name: "Orderprogrammet" });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** `company`, with a browser of its creator that works in it. */
  async function browserIn(company: ApiCompany): Promise<ApprovingSession> {
    return { session: await sessionIn(server, company.creator, company.id), id: company.id };
  }

  /** The number of the company that a token reads, also when a TenantId header names another. */
  async function companyRead(token: string, tenantId?: number): Promise<number> {
    const headers = { authorization: `Bearer ${token}`, ...(tenantId === undefined ? {} : { TenantId: String(tenantId) }) };
    const answer = await server.send("/3/companyinformation", { method: "GET", headers });
    return (await jsonOf<{ CompanyInformation: { DatabaseNumber: number } }>(answer)).CompanyInformation.DatabaseNumber;
  }

  /** The tenant that an access token names in its claims. */
  function tenantOf(token: string): unknown {
    return (JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>)["tenantId"];
  }

  /** The ids of the live consents of the program that `session` lists. */
  async function listedBy(session: string): Promise<string[]> {
    const { items } = await jsonOf<{ items: { id: string; client: { clientId: string } }[] }>(await getAs(server, session, "/v1/consents?limit=500"));
    return items.filter((item) => item.client.clientId === program.clientId).map((item) => item.id);
  }

  it("gives tokens that reach only the company that activated it, whatever company the program names beside them (L11)", async () => {
    const first = await logInProgram(server, program, await browserIn(beta));
    const next = await programTokensOf(await refreshProgram(server, program, first.refresh_token));
    for (const { access_token: token } of [first, next]) {
      expect(tenantOf(token)).toBe(beta.row.database_number);
      expect(await companyRead(token)).toBe(beta.row.database_number);
      for (const other of [alfa, gamma]) {
        expect(await companyRead(token, other.row.database_number)).toBe(beta.row.database_number);
      }
    }
  });

  it("is the activating company's alone: the registering one neither lists the consent nor revokes it", async () => {
    const tokens = await logInProgram(server, program, await browserIn(beta));
    const [consent, ...more] = await listedBy((await browserIn(beta)).session);
    expect(more).toEqual([]);
    const { session } = await browserIn(alfa);
    expect(await listedBy(session)).toEqual([]);
    expect(await jsonOf(await writeAs(server, session, "DELETE", `/v1/consents/${consent ?? ""}`, undefined), 422)).toMatchObject({ code: "consent-not-found" });
    await expectReads(server, tokens.access_token);
    await programTokensOf(await refreshProgram(server, program, tokens.refresh_token));
  });

  it("keeps one person's consents in two companies apart: each token reads its own, and the end of one leaves the other", async () => {
    const inBeta = await logInProgram(server, program, await browserIn(beta));
    const inGamma = await logInProgram(server, program, await browserIn(gamma));
    expect([await companyRead(inBeta.access_token), await companyRead(inGamma.access_token)]).toEqual([beta.row.database_number, gamma.row.database_number]);
    const { session } = await browserIn(gamma);
    const [consent] = await listedBy(session);
    expect((await writeAs(server, session, "DELETE", `/v1/consents/${consent ?? ""}`, undefined)).status).toBe(204);
    await expectNamesNobody(server, inGamma.access_token);
    await expectReads(server, inBeta.access_token);
    expect(await companyRead((await programTokensOf(await refreshProgram(server, program, inBeta.refresh_token))).access_token)).toBe(beta.row.database_number);
  });

  it("leaves no token in an answer that does not give it or in a report, and none in clear in the database", async () => {
    await server.app.afterAnswer.idle();
    expect(server.reports).toEqual([]);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
