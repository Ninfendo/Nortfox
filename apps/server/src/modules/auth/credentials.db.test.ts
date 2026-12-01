// SPDX-License-Identifier: AGPL-3.0-only

// F2 (issue 12, "Done when", from the plan; decision 8). Session tokens, API
// tokens and the OAuth tokens of the MCP login are random and opaque: each
// is nf, its kind's letter, an underscore and the base64url of 32 random
// bytes, and holds nothing of its person, its company or its time. Each is
// stored only as the SHA-256 of the whole token, and each can be revoked: a
// session by logout, an API token by revokeApiToken, an MCP access token and
// a refresh token by the client at /v1/oauth/revoke, and all of an MCP
// client's tokens by revokeConsent. Each is refused on the next request
// once revoked, and a code once used. No table holds a token in clear. Every
// cookie the server sets is HttpOnly, Secure and SameSite, with the __Host-
// prefix and the path /. The people, the company and the clients are made
// up.

import { createHash } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, bearer, postMcp, type AppPool } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import {
  authorizeOverHttp,
  exchangeCode,
  expectNoTokensButIssuedFromSignInApps,
  getAuthorize,
  authorizationQuery,
  mcpLogin,
  oauthErrorOf,
  postForm,
  refresh,
  registerOverHttp,
  someVerifier,
  approveThroughStep,
} from "../../../test/oauth.ts";
import { expectNoSecretsAtRest } from "../../../test/secrets.ts";
import {
  MINUTE,
  challengeOf,
  codeOf,
  expectNoSecretsAtRestFromSignInApps,
  getAs,
  passwordStep,
  setCookiesOf,
  signIn,
  signInApp,
  testClock,
  totpStep,
  writeAs,
  type SignInApp,
} from "../../../test/sign-in.ts";
import { asToken, makeApiToken } from "../../../test/tokens.ts";
import { apiCompany, sessionIn, type ApiCompany } from "../../../test/users.ts";
import { tokenHash } from "../../auth/tokens.ts";

/** A token of a kind: nf, its letter, an underscore and 43 characters of base64url. */
function formOf(letter: string): RegExp {
  return new RegExp(`^nf${letter}_[A-Za-z0-9_-]{43}$`);
}

/** The 32 random bytes of a token, from its 43 characters of base64url. */
function bytesOf(token: string): Buffer {
  return Buffer.from(token.slice(4), "base64url");
}

describe("the credentials", () => {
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
    // The database stamps an invitation's time with its own clock, so the server's starts at the same time.
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    company = await apiCompany(server, { app, owner });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** Whether `table` holds exactly one row whose token_hash is the SHA-256 of `token`. */
  async function storedAsHash(table: string, token: string): Promise<boolean> {
    const found = await superuser.query<{ token_hash: Buffer }>(`SELECT token_hash FROM ${table} WHERE token_hash = $1`, [createHash("sha256").update(token, "utf8").digest()]);
    return found.rows.length === 1 && found.rows[0]?.token_hash.equals(tokenHash(token)) === true;
  }

  /** Whether an MCP access token names an actor on /mcp. */
  async function mcpWorks(token: string): Promise<boolean> {
    return (await postMcp(server.app, "tools/list", bearer(token))).status === 200;
  }

  it("every kind of token is random and opaque, stored only as its hash, and refused once revoked", async () => {
    // Two of each kind, made through the API.
    const sessions = [await sessionIn(server, company.creator, company.id), await sessionIn(server, company.creator, company.id)];
    const apiTokens = [(await makeApiToken(server, sessions[0] ?? "")).token, (await makeApiToken(server, sessions[0] ?? "")).token];
    const logins = [await mcpLogin(server, sessions[0] ?? "", company.id), await mcpLogin(server, sessions[0] ?? "", company.id)];
    const kinds: readonly [string, string, readonly string[]][] = [
      ["s", "access.sessions", sessions],
      ["t", "access.api_tokens", apiTokens],
      ["o", "access.oauth_access_tokens", logins.map((login) => login.tokens.access_token)],
      ["r", "access.oauth_refresh_tokens", logins.map((login) => login.tokens.refresh_token ?? "")],
      ["a", "access.oauth_codes", logins.map((login) => login.code)],
      ["q", "access.oauth_requests", logins.map((login) => login.opened.request)],
    ];
    const facts = [company.id, company.creator.id, company.membership, company.creator.email];
    for (const [letter, table, tokens] of kinds) {
      for (const token of tokens) {
        expect(token, table).toMatch(formOf(letter));
        expect(bytesOf(token), table).toHaveLength(32);
        for (const fact of facts) {
          expect(token.toLowerCase(), table).not.toContain(fact.toLowerCase());
        }
        expect(await storedAsHash(table, token), table).toBe(true);
      }
      expect(tokens, table).toHaveLength(2);
      expect(tokens[0], table).not.toBe(tokens[1]);
    }
    // The login binding's cookie is stored as its hash beside its request.
    for (const login of logins) {
      expect(login.opened.binding).toMatch(formOf("l"));
      const bound = await superuser.query("SELECT 1 FROM access.oauth_requests WHERE binding_hash = $1", [tokenHash(login.opened.binding)]);
      expect(bound.rows).toHaveLength(1);
    }

    // Each works now.
    const [session, otherSession] = sessions as [string, string];
    const [apiToken] = apiTokens as [string];
    const [first, second] = logins as [(typeof logins)[0], (typeof logins)[0]];
    expect((await getAs(server, session, "/v1/me")).status).toBe(200);
    expect((await asToken(server, apiToken, "GET", "/v1/me")).status).toBe(200);
    expect(await mcpWorks(first.tokens.access_token)).toBe(true);

    // A session is revoked by logout.
    expect((await writeAs(server, otherSession, "POST", "/v1/auth/logout", undefined)).status).toBe(204);
    expect((await getAs(server, otherSession, "/v1/me")).status).toBe(401);
    // An API token by revokeApiToken.
    const [listed] = (await superuser.query<{ id: string }>("SELECT id FROM access.api_tokens WHERE token_hash = $1", [tokenHash(apiToken)])).rows;
    expect((await writeAs(server, session, "DELETE", `/v1/api-tokens/${listed?.id ?? ""}`, undefined)).status).toBe(204);
    expect((await asToken(server, apiToken, "GET", "/v1/me")).status).toBe(401);
    // An MCP access token by the client.
    expect((await postForm(server, "/v1/oauth/revoke", { token: first.tokens.access_token, client_id: first.clientId })).status).toBe(200);
    expect(await mcpWorks(first.tokens.access_token)).toBe(false);
    // An MCP refresh token by the client, with its family.
    expect((await postForm(server, "/v1/oauth/revoke", { token: first.tokens.refresh_token ?? "", client_id: first.clientId })).status).toBe(200);
    expect((await oauthErrorOf(await refresh(server, first.clientId, first.tokens.refresh_token ?? ""))).error).toBe("invalid_grant");
    // Every token of a consent by revokeConsent.
    expect(await mcpWorks(second.tokens.access_token)).toBe(true);
    const [consent] = (await superuser.query<{ id: string }>(
      "SELECT k.id FROM access.consents AS k JOIN access.oauth_clients AS c ON c.id = k.oauth_client_id WHERE c.client_id = $1",
      [second.clientId],
    )).rows;
    expect((await writeAs(server, session, "DELETE", `/v1/consents/${consent?.id ?? ""}`, undefined)).status).toBe(204);
    expect(await mcpWorks(second.tokens.access_token)).toBe(false);
    expect((await oauthErrorOf(await refresh(server, second.clientId, second.tokens.refresh_token ?? ""))).error).toBe("invalid_grant");
    // A code works once.
    expect((await oauthErrorOf(await exchangeCode(server, second.clientId, second.code, second.verifier))).error).toBe("invalid_grant");
    // The others still work.
    expect((await getAs(server, session, "/v1/me")).status).toBe(200);
  });

  it("no table holds a token in clear", async () => {
    // A request that is open, and a code that is not exchanged yet.
    await authorizeOverHttp(server, await registerOverHttp(server), someVerifier());
    await approveThroughStep(server, company.session, company.id);
    await expectNoSecretsAtRestFromSignInApps(db);
    await expectNoSecretsAtRest(db);
  });

  it("every cookie the server sets is HttpOnly, Secure and SameSite", async () => {
    const set: { name: string; attributes: readonly string[] }[] = [];
    const keep = (response: Response): Response => {
      for (const [name, cookie] of Object.entries(setCookiesOf(response))) {
        set.push({ name, attributes: cookie.attributes });
      }
      return response;
    };
    // The login cookie of an authorization request, the device and session cookies of a sign-in, and logout's.
    keep(await getAuthorize(server, authorizationQuery(await registerOverHttp(server), someVerifier())));
    server.clock.advance(MINUTE);
    const challenge = await challengeOf(keep(await passwordStep(server, company.creator.email, company.creator.password)));
    const signedIn = keep(await totpStep(server, challenge, codeOf(company.creator, server.clock.now())));
    const session = setCookiesOf(signedIn)["__Host-nortfox-session"]?.value ?? "";
    keep(await writeAs(server, session, "POST", "/v1/auth/logout", undefined));
    // A known device inside its 90 days signs in with the password alone, and sets the session cookie.
    server.clock.advance(MINUTE);
    const known = await signIn(server, company.creator);
    keep(await passwordStep(server, company.creator.email, company.creator.password, { cookies: { device: known.device } }));
    expect(new Set(set.map((cookie) => cookie.name))).toEqual(new Set(["__Host-nortfox-login", "__Host-nortfox-device", "__Host-nortfox-session"]));
    for (const { name, attributes } of set) {
      expect(name).toMatch(/^__Host-nortfox-/);
      expect(attributes, name).toContain("HttpOnly");
      expect(attributes, name).toContain("Secure");
      expect(attributes, name).toContain("Path=/");
      expect(attributes.filter((attribute) => /^SameSite=(Strict|Lax)$/.test(attribute)), name).toHaveLength(1);
      expect(attributes.some((attribute) => attribute.startsWith("Domain=")), name).toBe(false);
    }
    // The session's and the device's are Strict; the login binding's is Lax, since an identity provider brings the browser back with a top-level GET.
    for (const { name, attributes } of set) {
      expect(attributes, name).toContain(name === "__Host-nortfox-login" ? "SameSite=Lax" : "SameSite=Strict");
    }
  });

  it("leaves no token in an answer but those the MCP login gave, and no secret at rest", async () => {
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
