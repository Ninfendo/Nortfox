// SPDX-License-Identifier: AGPL-3.0-only

// T7 (issue 12, "Done when", Tokens and MCP clients; open point 7): each
// token works on its own surface only. An MCP access token is refused on
// /v1, and an API token on /mcp, each with 401 and RFC 6750's invalid_token
// in its Bearer challenge; on /mcp the challenge names the protected
// resource metadata too. A browser's session reaches /mcp neither in its
// cookie nor as a bearer token. An MCP token stays in its company: one that
// names the person's other company in leaveCompany or updateMyMembership is
// refused with company-not-available, the answer for a company that does
// not exist, and changes nothing. The people and the companies are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MCP_ERAS, TEST_PUBLIC_ORIGIN, appPool, bearer, callTool, mcpClient, postMcp, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { expectNoTokensButIssuedFromSignInApps, mcpLogin } from "../../../test/oauth.ts";
import { cookieHeader, expectNoSecretsAtRestFromSignInApps, jsonOf, signInApp, testClock, type SignInApp } from "../../../test/sign-in.ts";
import { asToken, makeApiToken } from "../../../test/tokens.ts";
import { apiCompany, invite, joinWith, type ApiCompany } from "../../../test/users.ts";

/** The challenge of /mcp to a bearer token that is no live MCP access token. */
const MCP_INVALID_TOKEN = `Bearer resource_metadata="${TEST_PUBLIC_ORIGIN}/.well-known/oauth-protected-resource/mcp", error="invalid_token"`;

/** The challenge of /v1 to a bearer token that names no actor. */
const V1_INVALID_TOKEN = 'Bearer realm="NortFox", error="invalid_token"';

/** A company id that no company has. */
const NOWHERE = "0b1c2d3e-4f50-4617-8899-aabbccddeeff";

describe("the surfaces of the tokens", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  /** Alfa, whose creator is an active member of Beta too. */
  let alfa: ApiCompany;
  let beta: ApiCompany;
  /** The creator's membership in Beta. */
  let inBeta: string;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    // The database stamps an invitation's time with its own clock, so the server's starts at the same time.
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    alfa = await apiCompany(server, { app, owner }, "Testbolaget Alfa AB");
    beta = await apiCompany(server, { app, owner }, "Testbolaget Beta AB");
    inBeta = await joinWith(server, alfa.creator, (await invite(server, beta.session, alfa.creator.email, "Alva Berg")).token);
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  it("an MCP token is refused on /v1", async () => {
    const { tokens } = await mcpLogin(server, alfa.session, alfa.id);
    for (const path of ["/v1/company", "/v1/me", "/v1/companies", "/v1/consents"]) {
      const answer = await asToken(server, tokens.access_token, "GET", path);
      expect(answer.headers.get("www-authenticate"), path).toContain(V1_INVALID_TOKEN);
      expect(await jsonOf<ProblemBody>(answer, 401), path).toMatchObject({ code: "authentication-required" });
    }
    const write = await asToken(server, tokens.access_token, "PATCH", "/v1/company", { body: { city: "Lund" } });
    expect(await jsonOf<ProblemBody>(write, 401)).toMatchObject({ code: "authentication-required" });
    // The same token works on /mcp.
    const client = await mcpClient(server.app, { token: tokens.access_token });
    expect(await callTool(client, "getCompany")).toMatchObject({ isError: false, structured: { id: alfa.id } });
    await client.close();
  });

  it("an API token is refused on /mcp", async () => {
    const { token } = await makeApiToken(server, alfa.session);
    expect((await asToken(server, token, "GET", "/v1/company")).status).toBe(200);
    for (const message of ["initialize", "tools/list"] as const) {
      const answer = await postMcp(server.app, message, bearer(token));
      expect(answer.headers.get("www-authenticate"), message).toBe(MCP_INVALID_TOKEN);
      expect(await jsonOf<ProblemBody>(answer, 401), message).toMatchObject({ code: "authentication-required" });
    }
    // The SDK's client gets no connection with it, in either era.
    for (const era of MCP_ERAS) {
      await expect(mcpClient(server.app, { token, era })).rejects.toThrow();
    }
  });

  it("a browser's session is refused on /mcp, in its cookie and as a bearer token", async () => {
    const asCookie = await postMcp(server.app, "tools/list", cookieHeader({ session: alfa.session }));
    expect(asCookie.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${TEST_PUBLIC_ORIGIN}/.well-known/oauth-protected-resource/mcp"`);
    expect(asCookie.status).toBe(401);
    const asBearer = await postMcp(server.app, "tools/list", { ...bearer(alfa.session), ...cookieHeader({ session: alfa.session }) });
    expect(asBearer.headers.get("www-authenticate")).toBe(MCP_INVALID_TOKEN);
    expect(asBearer.status).toBe(401);
    // A credential in another scheme, or an empty one, beside the cookie names no actor either.
    for (const authorization of [`Basic ${Buffer.from("ingen:inget-lösenord").toString("base64")}`, "", "Bearer"]) {
      const other = await postMcp(server.app, "tools/list", { authorization, ...cookieHeader({ session: alfa.session }) });
      expect(other.headers.get("www-authenticate"), authorization).toBe(MCP_INVALID_TOKEN);
      expect(other.status, authorization).toBe(401);
    }
  });

  it("an MCP token that names the person's other company in leaveCompany or updateMyMembership is refused with company-not-available", async () => {
    const { tokens } = await mcpLogin(server, alfa.session, alfa.id, ["companies"]);
    const client = await mcpClient(server.app, { token: tokens.access_token });
    const before = await superuser.query("SELECT status, idle_timeout_minutes FROM access.memberships WHERE id = $1", [inBeta]);
    expect(before.rows).toEqual([{ status: "active", idle_timeout_minutes: 120 }]);
    try {
      for (const [tool, args] of [
        ["leaveCompany", {}],
        ["updateMyMembership", { idleTimeout: 30 }],
      ] as const) {
        const toBeta = await callTool(client, tool, { ...args, companyId: beta.id, idempotencyKey: `${tool}-to-beta` });
        const toNowhere = await callTool(client, tool, { ...args, companyId: NOWHERE, idempotencyKey: `${tool}-to-nowhere` });
        expect(toBeta, tool).toEqual({
          isError: true,
          structured: {
            type: "about:blank",
            title: "Unprocessable Content",
            status: 422,
            detail: "Personen är ingen aktiv användare i företaget som companyId anger, eller så finns det inte.",
            code: "company-not-available",
            pointer: "/companyId",
          },
        });
        expect(toNowhere, tool).toEqual(toBeta);
      }
      // The token's own company takes the change.
      expect(await callTool(client, "updateMyMembership", { companyId: alfa.id, idleTimeout: 30, idempotencyKey: "my-own-idle-time" })).toMatchObject({ isError: false });
    } finally {
      await client.close();
    }
    expect((await superuser.query("SELECT status, idle_timeout_minutes FROM access.memberships WHERE id = $1", [inBeta])).rows).toEqual(before.rows);
  });

  it("leaves no token in an answer but those the MCP login gave, and no secret at rest", async () => {
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
