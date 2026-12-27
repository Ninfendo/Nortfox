// SPDX-License-Identifier: AGPL-3.0-only

// What a compatible access token is worth (slice 2e, Tokens; plan 2.15, D18,
// D57; P9's and L8's halves). The server keeps only its hash, looks it up on
// every request, and reads nothing of what the token says. So one that the
// server's own key signed and that nobody was given, and one whose claims
// were changed and signed again, name no actor. It is bound to the one
// company that its person chose, works on /3 alone, and no token of another
// surface works there. The companies, the people and the programs are made
// up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPoolRewriting, bearer, postMcp, type AppPool } from "../../../../test/api.ts";
import type { MadeClient } from "../../../../test/clients.ts";
import { logInProgram, makeProgram, readAsProgram, type ProgramTokens } from "../../../../test/compatible-login.ts";
import { freshDatabase, type TestDatabase } from "../../../../test/database.ts";
import { expectNoTokensButIssuedFromSignInApps, mcpLogin } from "../../../../test/oauth.ts";
import { MINUTE, cookieHeader, expectNoSecretsAtRestFromSignInApps, jsonOf, signInApp, testClock, writeAs, type SignInApp } from "../../../../test/sign-in.ts";
import { asToken, makeApiToken } from "../../../../test/tokens.ts";
import { apiCompany, calls, newMember, sessionIn, type ApiCompany } from "../../../../test/users.ts";
import { tokenHash } from "../../../auth/tokens.ts";
import { newSigningKey, signAccessToken } from "./jwt.ts";

const UNAUTHORIZED = '{"message":"unauthorized"}';
const NO_TOKEN = '{"ErrorInformation":{"Error":1,"Message":"Kan inte logga in, access-token eller client-secret saknas.","Code":2000311}}';

describe("a compatible access token", () => {
  /** The key of the server's process, which the test holds too, to sign what the server never gave. */
  const key = newSigningKey();
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let alfa: ApiCompany;
  let program: MadeClient;
  /** Every statement the server's pool sent, in order. */
  const sent: string[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPoolRewriting(db, 4, (text) => {
      sent.push(text);
      return text;
    });
    // The database's clock ends an invitation, so the server's starts there.
    server = signInApp(pool.database, { clock: testClock(new Date()), options: { accessTokenKey: key } });
    alfa = await apiCompany(server, { app, owner }, "Testbolaget Alfa AB");
    program = await makeProgram(server, alfa.session);
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** What /3 answers to a bearer token on the company read. */
  async function answerTo(token: string): Promise<{ status: number; text: string }> {
    const response = await readAsProgram(server, token);
    return { status: response.status, text: await response.text() };
  }

  /** The name of the company that a token reads. */
  async function companyRead(token: string): Promise<string> {
    return (await jsonOf<{ CompanyInformation: { CompanyName: string } }>(await readAsProgram(server, token))).CompanyInformation.CompanyName;
  }

  it("is kept as its hash alone, and so is the refresh token", async () => {
    const tokens = await logInProgram(server, program, alfa);
    const hashes = await superuser.query<{ access: number; refresh: number }>(
      `SELECT (SELECT count(*) FROM access.compatible_access_tokens WHERE token_hash = $1)::integer AS access,
         (SELECT count(*) FROM access.compatible_refresh_tokens WHERE token_hash = $2)::integer AS refresh`,
      [tokenHash(tokens.access_token), tokenHash(tokens.refresh_token)],
    );
    expect(hashes.rows).toEqual([{ access: 1, refresh: 1 }]);
    const rows = await superuser.query<{ text: string }>(
      "SELECT pg_catalog.to_jsonb(t)::text AS text FROM access.compatible_access_tokens AS t UNION ALL SELECT pg_catalog.to_jsonb(r)::text FROM access.compatible_refresh_tokens AS r",
    );
    const text = rows.rows.map((row) => row.text).join("\n");
    for (const part of [...tokens.access_token.split("."), tokens.refresh_token, tokens.refresh_token.slice(4)]) {
      expect(text).not.toContain(part);
    }
  });

  it("is looked up on every request, so one that is stopped names no actor on the next", async () => {
    const { access_token: token } = await logInProgram(server, program, alfa);
    const from = sent.length;
    expect((await answerTo(token)).status).toBe(200);
    expect((await answerTo(token)).status).toBe(200);
    expect(sent.slice(from).filter((text) => text.includes("access.compatible_access_token_by_token("))).toHaveLength(2);
    await owner.query("UPDATE access.compatible_access_tokens SET revoked_at = $2 WHERE token_hash = $1", [tokenHash(token), server.clock.now()]);
    expect(await answerTo(token)).toEqual({ status: 401, text: UNAUTHORIZED });
  });

  it("is bound to the company the person chose, also for a person of two companies", async () => {
    const beta = await apiCompany(server, { app, owner }, "Testbolaget Beta AB", alfa.creator);
    const inAlfa = await logInProgram(server, program, { session: beta.session, id: alfa.id });
    const inBeta = await logInProgram(server, program, { session: beta.session, id: beta.id });
    expect(await companyRead(inAlfa.access_token)).toBe("Testbolaget Alfa AB");
    expect(await companyRead(inBeta.access_token)).toBe("Testbolaget Beta AB");
  });

  it("names no actor when the server's own key signed it and nobody was given it", async () => {
    const facts = { userNumber: 1, databaseNumber: alfa.row.database_number, clientId: program.clientId, scopes: ["companyinformation"], at: server.clock.now() };
    const forged = signAccessToken(key, facts);
    expect(await answerTo(forged)).toEqual({ status: 401, text: UNAUTHORIZED });
    expect(await answerTo(signAccessToken(newSigningKey(), facts))).toEqual({ status: 401, text: UNAUTHORIZED });
  });

  it("names no actor when a claim of an issued one is changed, signed again or not", async () => {
    const { access_token: token } = await logInProgram(server, program, alfa);
    const [header = "", claims = "", signature = ""] = token.split(".");
    const said = JSON.parse(Buffer.from(claims, "base64url").toString("utf8")) as Record<string, unknown>;
    const changed = Buffer.from(JSON.stringify({ ...said, tenantId: alfa.row.database_number + 1 }), "utf8").toString("base64url");
    expect(await answerTo(`${header}.${changed}.${signature}`)).toEqual({ status: 401, text: UNAUTHORIZED });
    const again = signAccessToken(key, {
      userNumber: Number(said["userId"]),
      databaseNumber: Number(said["tenantId"]),
      clientId: program.clientId,
      scopes: ["companyinformation", "profile"],
      at: server.clock.now(),
    });
    expect(await answerTo(again)).toEqual({ status: 401, text: UNAUTHORIZED });
    expect((await answerTo(token)).status).toBe(200);
  });

  it("works on after a restart, whose process has another key", async () => {
    const { access_token: token } = await logInProgram(server, program, alfa);
    const restarted = signInApp(pool.database, { clock: testClock(server.clock.now()) });
    expect((await readAsProgram(restarted, token)).status).toBe(200);
    const tokens = await logInProgram(restarted, program, alfa);
    const kidOf = (jwt: string): unknown => (JSON.parse(Buffer.from(jwt.split(".")[0] ?? "", "base64url").toString("utf8")) as { kid: unknown }).kid;
    expect(kidOf(token)).toBe(key.kid);
    expect(kidOf(tokens.access_token)).toMatch(/^[A-Za-z0-9]{43}$/);
    expect(kidOf(tokens.access_token)).not.toBe(key.kid);
    expect((await answerTo(tokens.access_token)).status).toBe(200);
  });

  it("names no actor on /v1 and on /mcp (L8)", async () => {
    const { access_token: token } = await logInProgram(server, program, alfa);
    expect((await asToken(server, token, "GET", "/v1/company")).status).toBe(401);
    expect((await postMcp(server.app, "tools/list", bearer(token))).status).toBe(401);
    // A browser's session beside it does not help: a bearer token counts first.
    expect((await server.send("/v1/company", { method: "GET", headers: { ...bearer(token), ...cookieHeader({ session: alfa.session }) } })).status).toBe(401);
  });

  it("is the only token that works on /3: an API token, an MCP client's, a session's and a refresh token get the 401, and a cookie alone the 403 of no token (L8)", async () => {
    const { token } = await makeApiToken(server, alfa.session, { scopes: ["companyinformation"] });
    const mcp = (await mcpLogin(server, alfa.session, alfa.id)).tokens.access_token;
    const tokens = await logInProgram(server, program, alfa);
    for (const other of [token, mcp, alfa.session, tokens.refresh_token]) {
      expect(await answerTo(other)).toEqual({ status: 401, text: UNAUTHORIZED });
    }
    const cookie = await server.send("/3/companyinformation", { method: "GET", headers: cookieHeader({ session: alfa.session }) });
    expect({ status: cookie.status, text: await cookie.text() }).toEqual({ status: 403, text: NO_TOKEN });
  });

  it("carries the scopes of its consent alone, and its person's permissions as they are now", async () => {
    const narrow = await logInProgram(server, program, alfa, { scope: "profile" });
    expect(await answerTo(narrow.access_token)).toEqual({ status: 400, text: expect.stringContaining('"code":2000663') as unknown });
    const member = await newMember(server, { app, owner }, alfa);
    const session = await sessionIn(server, member.person, alfa.id);
    const tokens: ProgramTokens = await logInProgram(server, program, { session, id: alfa.id });
    expect((await answerTo(tokens.access_token)).status).toBe(200);
    await jsonOf(await calls.updateUser(server, alfa.session, member.id, { active: false }));
    expect(await answerTo(tokens.access_token)).toEqual({ status: 401, text: UNAUTHORIZED });
    await jsonOf(await calls.updateUser(server, alfa.session, member.id, { active: true }));
    expect((await answerTo(tokens.access_token)).status).toBe(200);
  });

  it("stops with its client: the deletion holds from the next request", async () => {
    const gone = await makeProgram(server, alfa.session, { name: "Det gamla programmet" });
    const { access_token: token } = await logInProgram(server, gone, alfa);
    server.clock.advance(MINUTE);
    expect((await answerTo(token)).status).toBe(200);
    expect((await writeAs(server, alfa.session, "DELETE", `/v1/clients/${gone.clientId}`, undefined)).status).toBe(204);
    expect(await answerTo(token)).toEqual({ status: 401, text: UNAUTHORIZED });
  });

  it("leaves no token in an answer that does not give it or in a report, and none in clear in the database", async () => {
    await server.app.afterAnswer.idle();
    expect(server.reports).toEqual([]);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
