// SPDX-License-Identifier: AGPL-3.0-only

// F7 (issue 12, Behandlingshistorik 1 and 2): logins, failed logins, and
// created and revoked tokens are in the behandlingshistorik, each as one
// entry in the company, Program "Användare" (users), with the actor, kind,
// via and channel of its history row:
//
// - A sign-in, heading sign-in, by the person as a user, where the session
//   chooses the company; a failed one, with the outcome failed, by the tried
//   identity, in each company where it is an active member.
// - An API token made with createApiToken and revoked with revokeApiToken,
//   headings api-token-created and api-token-revoked, about the token's
//   person, with the token's id, name and scopes, at the token's own time.
//   The tokens' trigger in the database writes it (db/README.md, the API
//   tokens): a session's person as a user, or a token's person as an
//   integration through that token.
// - A consent given at the person's step and revoked with revokeConsent,
//   headings consent-given and consent-revoked, with the consent's id, the
//   client's id and name and the scopes. The consents' trigger writes it.
// - An MCP access token and refresh token that the client revokes at
//   /v1/oauth/revoke, heading mcp-token-revoked, with the consent's id, the
//   client's id and name and the kind of token, at the revocation's time:
//   the consent's person as an integration through the client, through
//   REST. Only a revocation that revoked something writes one, and only
//   while the person is an active member of the consent's company.
//
// The people, the company and the clients are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, callTool, mcpClient, type AppPool } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { forceDeleted } from "../../../test/identities.ts";
import { expectNoTokensButIssuedFromSignInApps, mcpLogin, postForm, registerOverHttp } from "../../../test/oauth.ts";
import { MINUTE, expectNoSecretsAtRestFromSignInApps, passwordStep, signInApp, testClock, writeAs, type SignInApp } from "../../../test/sign-in.ts";
import { asToken, makeApiToken } from "../../../test/tokens.ts";
import { apiCompany, calls, newMember, sessionIn, type ApiCompany } from "../../../test/users.ts";
import { tokenHash } from "../../auth/tokens.ts";
import { ENTRY_WORDS } from "./entries.ts";

/** An entry of access.events with its history row's actor, kind, via and channel. */
interface Entry {
  readonly program: string;
  readonly heading: string;
  readonly subject_id: string;
  readonly details: Record<string, unknown>;
  readonly at_matches: boolean;
  readonly actor_id: string;
  readonly actor_kind: string;
  readonly via_kind: string | null;
  readonly via_id: string | null;
  readonly channel: string;
}

describe("the entries of an API token", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let company: ApiCompany;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    company = await apiCompany(server, { app, owner });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** The entries of `tokenId` in the company, in order, each with its history row and whether its time is the token's own `column`. */
  async function entriesOf(tokenId: string): Promise<Entry[]> {
    const found = await superuser.query<Entry>(
      `SELECT e.program, e.heading, e.subject_id, e.details,
         e.at = CASE e.heading WHEN 'api-token-created' THEN t.created_at ELSE t.revoked_at END AS at_matches,
         h.actor_id, h.actor_kind, h.via_kind, h.via_id, h.channel
       FROM access.events AS e
       JOIN audit.history AS h ON h.table_name = 'access.events' AND h.row_id = e.id AND h.operation = 'INSERT'
       JOIN access.api_tokens AS t ON t.id::text = e.details ->> 'tokenId'
       WHERE e.company_id = $1 AND e.details ->> 'tokenId' = $2
       ORDER BY e.at, e.id`,
      [company.id, tokenId],
    );
    return found.rows;
  }

  it("an API token made and revoked each leave an entry, written by the trigger, with the request's actor", async () => {
    // Made by the owner's session, and revoked by the token itself.
    const made = await makeApiToken(server, company.session, { name: "Bokföringsexport", scopes: ["companyinformation", "tokens"] });
    const details = { tokenId: made.id, name: "Bokföringsexport", scopes: ["companyinformation", "tokens"] };
    const asUser = { actor_id: company.creator.id, actor_kind: "user", via_kind: null, via_id: null, channel: "rest" };
    const entry = { program: "users", subject_id: company.creator.id, details, at_matches: true };
    expect(await entriesOf(made.id)).toEqual([{ ...entry, heading: "api-token-created", ...asUser }]);
    expect((await asToken(server, made.token, "DELETE", `/v1/api-tokens/${made.id}`)).status).toBe(204);
    expect(await entriesOf(made.id)).toEqual([
      { ...entry, heading: "api-token-created", ...asUser },
      { ...entry, heading: "api-token-revoked", actor_id: company.creator.id, actor_kind: "integration", via_kind: "api-token", via_id: made.id, channel: "rest" },
    ]);
    // Revoked by the session, the entry names the person as a user.
    const second = await makeApiToken(server, company.session, { name: "Bankimport", scopes: ["bookkeeping"] });
    expect((await writeAs(server, company.session, "DELETE", `/v1/api-tokens/${second.id}`, undefined)).status).toBe(204);
    expect((await entriesOf(second.id)).map((each) => [each.heading, each.actor_kind, each.via_kind])).toEqual([
      ["api-token-created", "user", null],
      ["api-token-revoked", "user", null],
    ]);
    // A second revoke of a revoked token changes nothing, and writes no entry.
    expect((await writeAs(server, company.session, "DELETE", `/v1/api-tokens/${second.id}`, undefined)).status).toBe(422);
    expect(await entriesOf(second.id)).toHaveLength(2);
  });

  it("a member's API token that the system administrator revokes leaves an entry about the member, with the system administrator as its actor", async () => {
    const member = await newMember(server, { app, owner }, company);
    const made = await makeApiToken(server, await sessionIn(server, member.person, company.id), { name: "Kassaregistret", scopes: ["bookkeeping"] });
    // With tokens:all, which the system administrator holds.
    expect((await writeAs(server, company.session, "DELETE", `/v1/api-tokens/${made.id}`, undefined)).status).toBe(204);
    const entry = { program: "users", subject_id: member.person.id, details: { tokenId: made.id, name: "Kassaregistret", scopes: ["bookkeeping"] }, at_matches: true };
    const asUser = { actor_kind: "user", via_kind: null, via_id: null, channel: "rest" };
    expect(await entriesOf(made.id)).toEqual([
      { ...entry, heading: "api-token-created", actor_id: member.person.id, ...asUser },
      { ...entry, heading: "api-token-revoked", actor_id: company.creator.id, ...asUser },
    ]);
  });

  /** An entry of access.events of `heading` with its history row's actor, kind, via and channel, without its time. */
  interface Written {
    readonly subject_id: string;
    readonly details: Record<string, unknown>;
    readonly actor_id: string;
    readonly actor_kind: string;
    readonly via_kind: string | null;
    readonly via_id: string | null;
    readonly channel: string;
  }

  /** The entries of `heading` in the company that are about `subject`, in the order they were written: two may share the server's time. */
  async function written(heading: string, subject: string): Promise<Written[]> {
    const found = await superuser.query<Written>(
      `SELECT e.subject_id, e.details, h.actor_id, h.actor_kind, h.via_kind, h.via_id, h.channel
       FROM access.events AS e
       JOIN audit.history AS h ON h.table_name = 'access.events' AND h.row_id = e.id AND h.operation = 'INSERT'
       WHERE e.company_id = $1 AND e.program = 'users' AND e.heading = $2 AND e.subject_id = $3
       ORDER BY h.id`,
      [company.id, heading, subject],
    );
    return found.rows;
  }

  /** The row id of the MCP client `clientId`, which a via names. */
  async function clientRow(clientId: string): Promise<string> {
    const [row] = (await superuser.query<{ id: string }>("SELECT id FROM access.oauth_clients WHERE client_id = $1", [clientId])).rows;
    if (row === undefined) {
      throw new Error("The client is not registered.");
    }
    return row.id;
  }

  /** The consent that the MCP client `clientId` holds in the company. */
  async function consentOf(clientId: string): Promise<string> {
    const [row] = (await superuser.query<{ id: string }>("SELECT k.id FROM access.consents AS k WHERE k.oauth_client_id = $1", [await clientRow(clientId)])).rows;
    if (row === undefined) {
      throw new Error("The client holds no consent.");
    }
    return row.id;
  }

  it("a login and a failed login each leave an entry", async () => {
    const member = await newMember(server, { app, owner }, company);
    await sessionIn(server, member.person, company.id);
    expect((await written("sign-in", member.person.id)).map((entry) => [entry.details["outcome"], entry.actor_id, entry.actor_kind, entry.via_kind])).toEqual([
      ["succeeded", member.person.id, "user", null],
    ]);
    server.clock.advance(MINUTE);
    expect((await passwordStep(server, member.person.email, "ett-fel-lösenord-här")).status).toBe(422);
    await server.app.afterAnswer.idle();
    expect((await written("sign-in", member.person.id)).map((entry) => [entry.details["outcome"], entry.actor_id, entry.actor_kind, entry.via_kind])).toEqual([
      ["succeeded", member.person.id, "user", null],
      ["failed", member.person.id, "user", null],
    ]);
  });

  it("a consent given and revoked each leave an entry", async () => {
    // Given at the person's step by the owner's session, and revoked by the client's own token.
    const login = await mcpLogin(server, company.session, company.id, ["companyinformation", "tokens"]);
    const consentId = await consentOf(login.clientId);
    const details = { consentId, clientId: login.clientId, clientName: "Testklienten", scopes: ["companyinformation", "tokens"] };
    const asUser = { subject_id: company.creator.id, details, actor_id: company.creator.id, actor_kind: "user", via_kind: null, via_id: null, channel: "rest" };
    expect((await written("consent-given", company.creator.id)).filter((entry) => entry.details["consentId"] === consentId)).toEqual([asUser]);
    const client = await mcpClient(server.app, { token: login.tokens.access_token });
    expect(await callTool(client, "revokeConsent", { consentId, idempotencyKey: "revoke-my-own-consent" })).toEqual({ isError: false, structured: {} });
    await client.close();
    expect((await written("consent-revoked", company.creator.id)).filter((entry) => entry.details["consentId"] === consentId)).toEqual([
      { ...asUser, actor_kind: "integration", via_kind: "mcp-client", via_id: await clientRow(login.clientId), channel: "mcp" },
    ]);
    // Revoked by a session, the entry names the person as a user.
    const second = await mcpLogin(server, company.session, company.id, ["profile"]);
    const secondId = await consentOf(second.clientId);
    expect((await writeAs(server, company.session, "DELETE", `/v1/consents/${secondId}`, undefined)).status).toBe(204);
    expect((await written("consent-revoked", company.creator.id)).filter((entry) => entry.details["consentId"] === secondId).map((entry) => [entry.actor_kind, entry.via_kind])).toEqual([
      ["user", null],
    ]);
  });

  it("an MCP refresh token and access token revoked by the client each leave an entry", async () => {
    const member = await newMember(server, { app, owner }, company);
    const session = await sessionIn(server, member.person, company.id);
    const login = await mcpLogin(server, session, company.id, ["companyinformation"]);
    const consentId = await consentOf(login.clientId);
    const via = await clientRow(login.clientId);
    const revoke = (token: string, clientId = login.clientId): Promise<Response> => postForm(server, "/v1/oauth/revoke", { token, client_id: clientId });
    const entry = (token: "access" | "refresh"): Written => ({
      subject_id: member.person.id,
      details: { consentId, clientId: login.clientId, clientName: "Testklienten", token },
      actor_id: member.person.id,
      actor_kind: "integration",
      via_kind: "mcp-client",
      via_id: via,
      channel: "rest",
    });
    // Another client's revocation of the tokens changes nothing, and writes nothing.
    const other = await registerOverHttp(server);
    expect((await revoke(login.tokens.access_token, other)).status).toBe(200);
    expect(await written("mcp-token-revoked", member.person.id)).toEqual([]);
    expect((await revoke(login.tokens.access_token)).status).toBe(200);
    expect(await written("mcp-token-revoked", member.person.id)).toEqual([entry("access")]);
    expect((await revoke(login.tokens.refresh_token ?? "")).status).toBe(200);
    expect(await written("mcp-token-revoked", member.person.id)).toEqual([entry("access"), entry("refresh")]);
    // A repeat revokes nothing, and writes nothing.
    expect((await revoke(login.tokens.access_token)).status).toBe(200);
    expect((await revoke(login.tokens.refresh_token ?? "")).status).toBe(200);
    expect(await written("mcp-token-revoked", member.person.id)).toHaveLength(2);
    // Each entry's time is its token's revocation, by the server's clock.
    const times = await superuser.query<{ matches: boolean }>(
      `SELECT e.at = COALESCE(a.revoked_at, r.revoked_at) AS matches FROM access.events AS e
       LEFT JOIN access.oauth_access_tokens AS a ON e.details ->> 'token' = 'access' AND a.consent_id = (e.details ->> 'consentId')::uuid
       LEFT JOIN access.oauth_refresh_tokens AS r ON e.details ->> 'token' = 'refresh' AND r.consent_id = (e.details ->> 'consentId')::uuid
       WHERE e.heading = 'mcp-token-revoked' AND e.subject_id = $1`,
      [member.person.id],
    );
    expect(times.rows).toEqual([{ matches: true }, { matches: true }]);
  });

  it("a client's revocation writes no entry while its person is no active member of the consent's company, or its identity is deleted", async () => {
    const member = await newMember(server, { app, owner }, company);
    const login = await mcpLogin(server, await sessionIn(server, member.person, company.id), company.id, ["companyinformation"]);
    expect((await calls.updateUser(server, company.session, member.id, { active: false })).status).toBe(200);
    expect((await postForm(server, "/v1/oauth/revoke", { token: login.tokens.refresh_token ?? "", client_id: login.clientId })).status).toBe(200);
    expect(await written("mcp-token-revoked", member.person.id)).toEqual([]);
    // The tokens are revoked all the same: the access token stays refused once the member is active again.
    expect((await calls.updateUser(server, company.session, member.id, { active: true })).status).toBe(200);
    await expect(mcpClient(server.app, { token: login.tokens.access_token })).rejects.toThrow();
    // Nor while the person's identity is deleted: the revocation still runs, as that person. The database deletes an identity only
    // once it holds no live membership, and then revokes its MCP tokens itself (identity-deletion.db.test.ts), so the superuser makes
    // the state that it refuses, to show the endpoint's own check of the identity, through the one membership function.
    const deleted = await newMember(server, { app, owner }, company);
    const deletedLogin = await mcpLogin(server, await sessionIn(server, deleted.person, company.id), company.id, ["companyinformation"]);
    await forceDeleted(db, deleted.person.id);
    expect((await postForm(server, "/v1/oauth/revoke", { token: deletedLogin.tokens.refresh_token ?? "", client_id: deletedLogin.clientId })).status).toBe(200);
    expect(await written("mcp-token-revoked", deleted.person.id)).toEqual([]);
    const left = await superuser.query("SELECT count(*)::int AS live FROM access.oauth_refresh_tokens WHERE token_hash = $1 AND revoked_at IS NULL", [
      tokenHash(deletedLogin.tokens.refresh_token ?? ""),
    ]);
    expect(left.rows).toEqual([{ live: 0 }]);
  });

  it("has the screen's words for the headings", () => {
    expect(ENTRY_WORDS.programs.users).toBe("Användare");
    expect(ENTRY_WORDS.headings["sign-in"]).toBe("Inloggning");
    expect(ENTRY_WORDS.headings["api-token-created"]).toBe("API-token skapad");
    expect(ENTRY_WORDS.headings["api-token-revoked"]).toBe("API-token återkallad");
    expect(ENTRY_WORDS.headings["consent-given"]).toBe("MCP-samtycke givet");
    expect(ENTRY_WORDS.headings["consent-revoked"]).toBe("MCP-samtycke återkallat");
    expect(ENTRY_WORDS.headings["mcp-token-revoked"]).toBe("MCP-token återkallad");
  });

  it("leaves no token in an answer but those the MCP login gave, and no secret at rest", async () => {
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
