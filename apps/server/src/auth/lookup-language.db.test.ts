// SPDX-License-Identifier: AGPL-3.0-only

// The five lookup functions give the identity's language with the rest
// (migration 0015, issue #126; slice 2e for a compatible client's access
// token), so the resolver reads a person's language with the session or the
// token, and runs no query of its own for it: a session in no company sets
// no person in its lookup, and no lookup reads access.identities. The people
// and the companies are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPoolRewriting, callTool, mcpClient, type AppPool } from "../../test/api.ts";
import { logInProgram, makeProgram, readAsProgram } from "../../test/compatible-login.ts";
import { freshDatabase, type TestDatabase } from "../../test/database.ts";
import { anonymously } from "../../test/identities.ts";
import { expectNoTokensButIssuedFromSignInApps, mcpLogin } from "../../test/oauth.ts";
import { profile } from "../../test/profile.ts";
import { addSignInIdentity, getAs, jsonOf, signIn, signInApp, testClock, type SignInApp } from "../../test/sign-in.ts";
import { asToken, makeApiToken } from "../../test/tokens.ts";
import { apiCompany, type ApiCompany } from "../../test/users.ts";
import { tokenHash } from "./tokens.ts";

/** The columns each function gives besides the language, in their order; the language comes after them. */
const SESSION_COLUMNS = [
  "session_id",
  "identity_id",
  "status",
  "method",
  "second_step",
  "device_id",
  "started_at",
  "last_seen_at",
  "idle_timeout_minutes",
  "current_company_id",
  "current_membership_id",
  "permissions",
];
const API_TOKEN_COLUMNS = ["token_id", "identity_id", "status", "token_company_id", "membership_id", "scopes"];
const ACCESS_TOKEN_COLUMNS = ["token_id", "identity_id", "status", "consent_id", "consent_company_id", "membership_id", "oauth_client_id", "client_id", "client_name", "scopes"];
/** A compatible token is a person's or a service account's, so its row says which, and holds the account's columns too. */
const COMPATIBLE_TOKEN_COLUMNS = [
  "token_id",
  "kind",
  "identity_id",
  "status",
  "consent_id",
  "consent_company_id",
  "membership_id",
  "service_account_id",
  "account_number",
  "database_number",
  "compatible_client_id",
  "client_id",
  "client_name",
  "scopes",
];

/** The start of the statement that a lookup's actAs sends: it sets the person, and no company. */
const SET_PERSON = "SELECT pg_catalog.set_config('nortfox.actor_id'";

describe("the language from the lookup functions", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let pool: AppPool;
  let server: SignInApp;
  let company: ApiCompany;
  /** Every statement the server's pool sent, in order. */
  const sent: string[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    pool = appPoolRewriting(db, 4, (text) => {
      sent.push(text);
      return text;
    });
    server = signInApp(pool.database, { clock: testClock() });
    company = await apiCompany(server, { app, owner }, "Testbolaget Uppslag AB");
  });

  afterAll(async () => {
    expectNoTokensButIssuedFromSignInApps();
    await pool.pool.end();
    await db.close();
  });

  async function setLanguage(language: "sv" | "en"): Promise<void> {
    await jsonOf(await profile.updateMe(server, company.session, { language }));
  }

  /** The row each function gives for the token, as the app reads it before any person is set. */
  async function rowsOf(session: string, apiToken: string, accessToken: string, compatibleToken: string): Promise<Record<string, Record<string, unknown> | undefined>> {
    const [bySession] = await anonymously(app, "SELECT * FROM access.session_by_token($1)", [tokenHash(session)]);
    await app.query("BEGIN");
    const [locked] = await anonymously(app, "SELECT * FROM access.lock_session($1)", [tokenHash(session)]);
    await app.query("COMMIT");
    const [byApiToken] = await anonymously(app, "SELECT * FROM access.api_token_by_token($1)", [tokenHash(apiToken)]);
    const [byAccessToken] = await anonymously(app, "SELECT * FROM access.oauth_access_token_by_token($1, $2)", [tokenHash(accessToken), server.clock.now()]);
    const [byCompatibleToken] = await anonymously(app, "SELECT * FROM access.compatible_access_token_by_token($1, $2)", [tokenHash(compatibleToken), server.clock.now()]);
    return { bySession, locked, byApiToken, byAccessToken, byCompatibleToken };
  }

  /** A new compatible access token of the company's creator there. */
  async function compatibleToken(): Promise<string> {
    return (await logInProgram(server, await makeProgram(server, company.session), company)).access_token;
  }

  it("gives the identity's language, sv and en, beside what each gave before", async () => {
    const apiToken = (await makeApiToken(server, company.session, { scopes: ["companyinformation"] })).token;
    const accessToken = (await mcpLogin(server, company.session, company.id)).tokens.access_token;
    const program = await compatibleToken();
    await setLanguage("sv");
    const swedish = await rowsOf(company.session, apiToken, accessToken, program);
    expect(Object.keys(swedish["bySession"] ?? {})).toEqual([...SESSION_COLUMNS, "language"]);
    expect(Object.keys(swedish["locked"] ?? {})).toEqual([...SESSION_COLUMNS, "language"]);
    expect(Object.keys(swedish["byApiToken"] ?? {})).toEqual([...API_TOKEN_COLUMNS, "language"]);
    expect(Object.keys(swedish["byAccessToken"] ?? {})).toEqual([...ACCESS_TOKEN_COLUMNS, "language"]);
    expect(Object.keys(swedish["byCompatibleToken"] ?? {})).toEqual([...COMPATIBLE_TOKEN_COLUMNS, "language"]);
    for (const row of Object.values(swedish)) {
      expect(row?.["identity_id"]).toBe(company.creator.id);
      expect(row?.["language"]).toBe("sv");
    }
    await setLanguage("en");
    for (const row of Object.values(await rowsOf(company.session, apiToken, accessToken, program))) {
      expect(row?.["language"]).toBe("en");
    }
    await setLanguage("sv");
  });

  /** The statements that `request` made the server send. */
  async function statementsOf(request: () => Promise<unknown>): Promise<string[]> {
    const from = sent.length;
    await request();
    return sent.slice(from);
  }

  it("lets a request with a session, an API token, an MCP token or a compatible token read no language of its own, and set no person for it", async () => {
    const person = await addSignInIdentity(owner);
    const alone = (await signIn(server, person)).session;
    const apiToken = (await makeApiToken(server, company.session, { scopes: ["companyinformation"] })).token;
    const accessToken = (await mcpLogin(server, company.session, company.id)).tokens.access_token;
    const mcp = await mcpClient(server.app, { token: accessToken });
    const program = await compatibleToken();
    const requests = {
      // A session in no company: its lookup asks no membership, so it sets no person at all.
      noCompany: () => getAs(server, alone, "/v1/me/companies/recent").then((response) => jsonOf(response)),
      // A session in a company, an API token, an MCP token and a compatible token: each lookup sets its person once, for the membership.
      company: () => getAs(server, company.session, "/v1/me/companies/recent").then((response) => jsonOf(response)),
      apiToken: () => asToken(server, apiToken, "GET", "/v1/company").then((response) => jsonOf(response)),
      mcp: () => callTool(mcp, "getCompany", {}),
      compatible: () => readAsProgram(server, program).then((response) => jsonOf(response)),
    };
    for (const [name, request] of Object.entries(requests)) {
      const statements = await statementsOf(request);
      const lookups = statements.filter((text) => /access\.(session_by_token|api_token_by_token|oauth_access_token_by_token|compatible_access_token_by_token)\(/u.test(text)).length;
      expect(lookups, name).toBeGreaterThan(0);
      expect(statements.filter((text) => text.includes("access.identities")), name).toEqual([]);
      expect(statements.filter((text) => text.startsWith(SET_PERSON)).length, name).toBe(name === "noCompany" ? 0 : lookups);
    }
    await mcp.close();
  });
});
