// SPDX-License-Identifier: AGPL-3.0-only

// T5 (issue 12, "Done when", Tokens and MCP clients; OAuth for MCP clients
// 7): a token that the client revokes at /v1/oauth/revoke (RFC 7009) is
// refused on the next request. An access token revokes that token. A
// refresh token revokes its whole grant family: every refresh and access
// token that came from the same code. The endpoint answers 200 for an
// unknown token too, so its answer tells nothing; a token issued to another
// client is left as it is, and the answer is still 200.
//
// The access token's refusal is read on /mcp itself, and as the resolver of
// /mcp reads it, with the server's clock. The revocation's entry in the
// consent's company is modules/audit/access-entries.db.test.ts's.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, bearer, postMcp, type AppPool } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { aCompany, type Company } from "../../../test/memberships.ts";
import { issuedTokens, liveAccessToken, logInOverHttp, oauthErrorOf, postForm, refresh, registerOverHttp, tokensOf, type Approver, type HttpLogin } from "../../../test/oauth.ts";
import { expectNoSecretsAtRest, expectNoTokens } from "../../../test/secrets.ts";
import { signInApp, testClock, type SignInApp } from "../../../test/sign-in.ts";

describe("a client's revocation of its token", () => {
  let db: TestDatabase;
  let app: Client;
  let pool: AppPool;
  let server: SignInApp;
  let alfa: Company;
  let approver: Approver;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    pool = appPool(db, 4);
    server = signInApp(pool.database, { clock: testClock(), mail: "none" });
    alfa = await aCompany(app, "Testbolaget Alfa AB");
    approver = { company: alfa.id, membership: alfa.membership, who: alfa.asOwner };
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  function logIn(): Promise<HttpLogin> {
    return logInOverHttp(server, app, approver);
  }

  function revoke(form: Readonly<Record<string, string>>): Promise<Response> {
    return postForm(server, "/v1/oauth/revoke", form);
  }

  async function expectRevokeAnswer(response: Response): Promise<void> {
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(await response.text()).toBe("");
  }

  /** The status of /mcp's answer to a list of the tools with the access token `token`: 200, or 401 when it names no actor. */
  async function onMcp(token: string): Promise<number> {
    return (await postMcp(server.app, "tools/list", bearer(token))).status;
  }

  it("refuses a revoked access token on the next request, and leaves its refresh token live", async () => {
    const { clientId, tokens } = await logIn();
    expect(await onMcp(tokens.access_token)).toBe(200);
    await expectRevokeAnswer(await revoke({ token: tokens.access_token, token_type_hint: "access_token", client_id: clientId }));
    expect(await liveAccessToken(app, tokens.access_token, server.clock.now())).toBeUndefined();
    expect(await onMcp(tokens.access_token)).toBe(401);
    const renewed = await tokensOf(await refresh(server, clientId, tokens.refresh_token ?? ""));
    expect(await liveAccessToken(app, renewed.access_token, server.clock.now())).toBeDefined();
    expect(await onMcp(renewed.access_token)).toBe(200);
  });

  it("refuses a revoked refresh token on the next request, with every token of its family", async () => {
    const { clientId, tokens } = await logIn();
    const second = await tokensOf(await refresh(server, clientId, tokens.refresh_token ?? ""));
    await expectRevokeAnswer(await revoke({ token: second.refresh_token ?? "", token_type_hint: "refresh_token", client_id: clientId }));
    expect(await oauthErrorOf(await refresh(server, clientId, second.refresh_token ?? ""))).toMatchObject({ error: "invalid_grant" });
    expect(await liveAccessToken(app, second.access_token, server.clock.now())).toBeUndefined();
    expect(await liveAccessToken(app, tokens.access_token, server.clock.now())).toBeUndefined();
    expect(await onMcp(second.access_token)).toBe(401);
  });

  it("finds each kind of token whatever the hint says, and without one", async () => {
    const { clientId, tokens } = await logIn();
    await expectRevokeAnswer(await revoke({ token: tokens.access_token, token_type_hint: "refresh_token", client_id: clientId }));
    expect(await liveAccessToken(app, tokens.access_token, server.clock.now())).toBeUndefined();
    await expectRevokeAnswer(await revoke({ token: tokens.refresh_token ?? "", client_id: clientId }));
    expect(await oauthErrorOf(await refresh(server, clientId, tokens.refresh_token ?? ""))).toMatchObject({ error: "invalid_grant" });
  });

  it("leaves another client's token as it is, and still answers 200", async () => {
    const { clientId, tokens } = await logIn();
    const other = await registerOverHttp(server);
    await expectRevokeAnswer(await revoke({ token: tokens.access_token, client_id: other }));
    await expectRevokeAnswer(await revoke({ token: tokens.refresh_token ?? "", client_id: other }));
    expect(await liveAccessToken(app, tokens.access_token, server.clock.now())).toBeDefined();
    expect(await onMcp(tokens.access_token)).toBe(200);
    expect((await refresh(server, clientId, tokens.refresh_token ?? "")).status).toBe(200);
  });

  it("answers 200 for a token that is unknown, of another kind, or no token, and for a client_id that names none", async () => {
    const { clientId, tokens } = await logIn();
    for (const token of ["nfo_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "nfr_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "nft_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "token", "nfo_\u0000"]) {
      await expectRevokeAnswer(await revoke({ token, client_id: clientId }));
    }
    for (const id of ["nfk_AAAAAAAAAAAAAAAAAAAAAA", "Testklienten", "nfk_\u0000"]) {
      await expectRevokeAnswer(await revoke({ token: tokens.access_token, client_id: id }));
    }
    expect(await liveAccessToken(app, tokens.access_token, server.clock.now())).toBeDefined();
  });

  it("answers 200 again for a token it revoked before", async () => {
    const { clientId, tokens } = await logIn();
    await expectRevokeAnswer(await revoke({ token: tokens.refresh_token ?? "", client_id: clientId }));
    await expectRevokeAnswer(await revoke({ token: tokens.refresh_token ?? "", client_id: clientId }));
  });

  it.each([
    ["no token", { token: "" }],
    ["no client_id", { client_id: "" }],
  ])("refuses a request with %s with invalid_request", async (_name, form) => {
    const { clientId, tokens } = await logIn();
    expect(await oauthErrorOf(await revoke({ token: tokens.access_token, client_id: clientId, ...form }))).toMatchObject({ error: "invalid_request" });
    expect(await liveAccessToken(app, tokens.access_token, server.clock.now())).toBeDefined();
  });

  it("refuses a parameter given twice, and a body that is not a form, with invalid_request", async () => {
    const { clientId, tokens } = await logIn();
    for (const name of ["token", "client_id", "token_type_hint"]) {
      const form = new URLSearchParams({ token: tokens.access_token, client_id: clientId, token_type_hint: "access_token" });
      form.append(name, form.get(name) ?? "");
      const response = await server.send("/v1/oauth/revoke", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form.toString() });
      expect(await oauthErrorOf(response), name).toMatchObject({ error: "invalid_request" });
    }
    const json = await server.send("/v1/oauth/revoke", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: tokens.access_token, client_id: clientId }),
    });
    expect(await oauthErrorOf(json)).toMatchObject({ error: "invalid_request" });
    expect(await liveAccessToken(app, tokens.access_token, server.clock.now())).toBeDefined();
  });

  it("leaves no token and no secret where it does not belong", async () => {
    expectNoTokens(server.bodies, issuedTokens(server));
    expectNoTokens(server.reports);
    expect(server.reports).toEqual([]);
    await expectNoSecretsAtRest(db);
  });
});
