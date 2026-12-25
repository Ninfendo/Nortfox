// SPDX-License-Identifier: AGPL-3.0-only

// I34 (issue #13): each operation of slice 2d works through MCP with the same
// result as through REST. getMyAppearance, updateMyAppearance,
// resetMyAppearance and getAppearanceCatalogue take the scope profile, so an
// MCP token that has it calls them, and one without it gets scope-missing;
// getLoginMethods is public, and every token calls it. The person and the
// company are made up.

import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { DEFAULT_APPEARANCE } from "@nortfox/engine";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, callTool, mcpClient, type AppPool } from "../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../test/database.ts";
import { expectNoTokensButIssuedFromSignInApps, mcpLogin } from "../../test/oauth.ts";
import { getAs, jsonOf, signInApp, testClock, writeAs, type SignInApp } from "../../test/sign-in.ts";
import { apiCompany, type ApiCompany } from "../../test/users.ts";

type McpClient = Awaited<ReturnType<typeof mcpClient>>;

describe("the appearance and the login methods through MCP", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let pool: AppPool;
  let server: SignInApp;
  let company: ApiCompany;
  let withProfile: McpClient;
  let withoutProfile: McpClient;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    pool = appPool(db, 4);
    server = signInApp(pool.database, { clock: testClock() });
    company = await apiCompany(server, { app, owner }, "Testbolaget Verktyg AB");
    withProfile = await mcpClient(server.app, { token: (await mcpLogin(server, company.session, company.id, ["profile"])).tokens.access_token });
    withoutProfile = await mcpClient(server.app, { token: (await mcpLogin(server, company.session, company.id, ["companyinformation"])).tokens.access_token });
  });

  afterAll(async () => {
    await withProfile.close();
    await withoutProfile.close();
    expectNoTokensButIssuedFromSignInApps();
    await pool.pool.end();
    await db.close();
  });

  const rest = async (path: string): Promise<unknown> => jsonOf(await getAs(server, company.session, path));

  it("reads, saves and resets the person's appearance as REST does", async () => {
    expect(await callTool(withProfile, "getMyAppearance")).toEqual({ isError: false, structured: await rest("/v1/me/appearance") });
    const values = { ...DEFAULT_APPEARANCE, base: "mauve", accent: "violet", chart: "violet", numberFormat: "space-comma" } as const;
    const saved = await callTool(withProfile, "updateMyAppearance", { ...values, idempotencyKey: randomUUID() });
    expect(saved).toEqual({ isError: false, structured: { source: "own", values } });
    expect(await rest("/v1/me/appearance")).toEqual({ source: "own", values });
    expect(await callTool(withProfile, "getMyAppearance")).toEqual({ isError: false, structured: { source: "own", values } });
    expect(await callTool(withProfile, "resetMyAppearance", { idempotencyKey: randomUUID() })).toEqual({ isError: false, structured: {} });
    expect(await rest("/v1/me/appearance")).toEqual({ source: "company", values: DEFAULT_APPEARANCE });
    // And a save by REST is what the tool reads.
    await jsonOf(await writeAs(server, company.session, "PUT", "/v1/me/appearance", { ...DEFAULT_APPEARANCE, mode: "dark" }));
    expect(await callTool(withProfile, "getMyAppearance")).toEqual({ isError: false, structured: await rest("/v1/me/appearance") });
    expect((await writeAs(server, company.session, "DELETE", "/v1/me/appearance", undefined)).status).toBe(204);
  });

  it("saves the one-key shortcuts switch through the tool as REST does, and refuses a string for it at its pointer (I32)", async () => {
    const values = { ...DEFAULT_APPEARANCE, singleKeyShortcuts: false };
    expect(await callTool(withProfile, "updateMyAppearance", { ...values, idempotencyKey: randomUUID() })).toEqual({ isError: false, structured: { source: "own", values } });
    expect(await rest("/v1/me/appearance")).toEqual({ source: "own", values });
    // A second save changes the saved row: the switch on again.
    const on = { ...DEFAULT_APPEARANCE, singleKeyShortcuts: true };
    expect(await callTool(withProfile, "updateMyAppearance", { ...on, idempotencyKey: randomUUID() })).toEqual({ isError: false, structured: { source: "own", values: on } });
    expect(await rest("/v1/me/appearance")).toEqual({ source: "own", values: on });
    const refused = await callTool(withProfile, "updateMyAppearance", { ...DEFAULT_APPEARANCE, singleKeyShortcuts: "false", idempotencyKey: randomUUID() });
    expect(refused.isError).toBe(true);
    expect(refused.structured).toMatchObject({ status: 400, code: "invalid-request", errors: [{ code: "invalid-type", pointer: "/singleKeyShortcuts" }] });
    expect(await callTool(withProfile, "resetMyAppearance", { idempotencyKey: randomUUID() })).toEqual({ isError: false, structured: {} });
    expect(await callTool(withProfile, "getMyAppearance")).toEqual({ isError: false, structured: { source: "company", values: DEFAULT_APPEARANCE } });
  });

  it("refuses a value outside the catalogue through the tool as REST does, at its pointer", async () => {
    const refused = await callTool(withProfile, "updateMyAppearance", { ...DEFAULT_APPEARANCE, style: "red;}", idempotencyKey: randomUUID() });
    expect(refused.isError).toBe(true);
    expect(refused.structured).toMatchObject({ status: 400, code: "invalid-request", errors: [{ code: "invalid-value", pointer: "/style" }] });
  });

  it("gives the catalogue and the login methods as REST does", async () => {
    expect(await callTool(withProfile, "getAppearanceCatalogue")).toEqual({ isError: false, structured: await rest("/v1/appearance/catalogue") });
    const methods = await jsonOf(await server.send("/v1/auth/methods", { method: "GET" }));
    // The test's sign-in app has the fake BankID provider and no OIDC provider.
    expect(methods).toEqual({ bankId: true, oidcProviders: [], logos: [] });
    expect(await callTool(withProfile, "getLoginMethods")).toEqual({ isError: false, structured: methods });
    expect(await callTool(withoutProfile, "getLoginMethods")).toEqual({ isError: false, structured: methods });
  });

  it("refuses a token without the scope profile each appearance tool with scope-missing", async () => {
    for (const [name, args] of [
      ["getMyAppearance", {}],
      ["updateMyAppearance", { ...DEFAULT_APPEARANCE, idempotencyKey: randomUUID() }],
      ["resetMyAppearance", { idempotencyKey: randomUUID() }],
      ["getAppearanceCatalogue", {}],
    ] as const) {
      const refused = await callTool(withoutProfile, name, args);
      expect(refused.isError, name).toBe(true);
      expect(refused.structured, name).toMatchObject({ status: 403, code: "scope-missing", scope: "profile" });
    }
  });
});
