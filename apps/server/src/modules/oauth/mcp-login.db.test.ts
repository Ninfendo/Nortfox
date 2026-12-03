// SPDX-License-Identifier: AGPL-3.0-only

// F4 (issue 12, "Done when", from the plan; OAuth for MCP clients). An MCP
// client finds the login from /mcp: the 401 names the protected resource
// metadata (RFC 9728), which names the authorization server, whose metadata
// (RFC 8414) names the endpoints. The client registers itself, sends the
// person's browser to the authorization endpoint with a PKCE challenge, and
// exchanges the code that the person's approval gives. Its token then calls
// tools with the person's rights in the company, within the approved scopes,
// and nothing more. Its tokens work on /mcp and nowhere else, and it cannot
// make an API token. The client is the MCP SDK's own, with its own OAuth
// flow: the test only plays the person's browser. A member's approval that
// waits for a disconnect of the member keeps no other company's login with
// the client waiting (issue 88). The people, the companies and the clients
// are made up.

import { SCOPES } from "@nortfox/contract";
import {
  Client as McpClient,
  StreamableHTTPClientTransport,
  type OAuthClientMetadata,
  type OAuthClientProvider,
  type StoredOAuthClientInformation,
  type StoredOAuthTokens,
} from "@modelcontextprotocol/client";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_PUBLIC_ORIGIN, appPool, bearer, callTool, mcpClient, postMcp, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { anonymously } from "../../../test/identities.ts";
import {
  REDIRECT_URI,
  approveRequest,
  authorizationQuery,
  authorizeOverHttp,
  expectNoTokensButIssuedFromSignInApps,
  getAuthorize,
  mcpLogin,
  openedOf,
  redirectParams,
  registerOverHttp,
  someVerifier,
} from "../../../test/oauth.ts";
import {
  HOUR,
  MINUTE,
  answeredWithin,
  answeredWithoutWaiting,
  cookieHeader,
  expectNoSecretsAtRestFromSignInApps,
  holdingWrites,
  jsonOf,
  signIn,
  signInApp,
  testClock,
  type SignInApp,
} from "../../../test/sign-in.ts";
import { asToken } from "../../../test/tokens.ts";
import { apiCompany, calls, newMember, sessionIn, type ApiCompany } from "../../../test/users.ts";
import { WELL_KNOWN } from "./metadata.ts";

/** Where the client finds the install's MCP server: the resource that the metadata names. */
const MCP_URL = `${TEST_PUBLIC_ORIGIN}/mcp`;

/** The challenge of /mcp to a request without a token: where the protected resource metadata is. */
const NO_TOKEN = `Bearer resource_metadata="${TEST_PUBLIC_ORIGIN}${WELL_KNOWN.protectedResourceMcp}"`;

/** The challenge of /mcp to a bearer token that is no live MCP access token. */
const INVALID_TOKEN = `${NO_TOKEN}, error="invalid_token"`;

/**
 * The client's side of the login, as a native MCP client keeps it: its
 * registration, its verifier, its tokens, and the authorization URL it would
 * open in the person's browser, which the test opens instead.
 */
class TestClientProvider implements OAuthClientProvider {
  readonly redirectUrl = REDIRECT_URI;
  readonly clientMetadata: OAuthClientMetadata = {
    redirect_uris: [REDIRECT_URI],
    client_name: "Testklienten",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
  readonly sentState = "made-up-state-of-the-client";
  registered: StoredOAuthClientInformation | undefined;
  saved: StoredOAuthTokens | undefined;
  verifier: string | undefined;
  authorizationUrl: URL | undefined;

  state(): string {
    return this.sentState;
  }
  clientInformation(): StoredOAuthClientInformation | undefined {
    return this.registered;
  }
  saveClientInformation(information: StoredOAuthClientInformation): void {
    this.registered = information;
  }
  tokens(): StoredOAuthTokens | undefined {
    return this.saved;
  }
  saveTokens(tokens: StoredOAuthTokens): void {
    this.saved = tokens;
  }
  redirectToAuthorization(authorizationUrl: URL): void {
    this.authorizationUrl = authorizationUrl;
  }
  /** The authorization URL that the client asked the browser to open last, which the provider then forgets, so a later try must ask again. */
  takeAuthorizationUrl(): URL {
    const url = this.authorizationUrl;
    this.authorizationUrl = undefined;
    if (url === undefined) {
      throw new Error("The client asked the person's browser to go nowhere.");
    }
    return url;
  }
  saveCodeVerifier(codeVerifier: string): void {
    this.verifier = codeVerifier;
  }
  codeVerifier(): string {
    if (this.verifier === undefined) {
      throw new Error("The client saved no code verifier.");
    }
    return this.verifier;
  }
}

describe("an MCP client's login", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let company: ApiCompany;
  /** A plain member of the company, who holds a member's own permissions only, with a session that chose it. */
  let member: { readonly id: string; readonly session: string };

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    // The database stamps an invitation's time with its own clock, so the server's starts at the same time.
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    company = await apiCompany(server, { app, owner });
    const invited = await newMember(server, { app, owner }, company);
    member = { id: invited.person.id, session: await sessionIn(server, invited.person, company.id) };
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** The app as the client's fetch, which records each request's method and path. */
  function fetchOf(seen: string[]): (url: string | URL, init?: RequestInit) => Promise<Response> {
    return (url, init) => {
      const target = new URL(String(url));
      seen.push(`${init?.method ?? "GET"} ${target.pathname}`);
      return server.send(`${target.pathname}${target.search}`, init ?? {});
    };
  }

  it("answers every request without a token with 401 and the protected resource metadata, the first request and tools/list too", async () => {
    for (const message of ["initialize", "tools/list"] as const) {
      const answer = await postMcp(server.app, message);
      expect(answer.status).toBe(401);
      expect(answer.headers.get("www-authenticate")).toBe(NO_TOKEN);
      expect(await jsonOf<ProblemBody>(answer, 401)).toMatchObject({ status: 401, code: "authentication-required" });
    }
    // The metadata names the resource and its authorization server, the install itself.
    const metadata = await jsonOf<{ resource: string; authorization_servers: string[] }>(await server.send(WELL_KNOWN.protectedResourceMcp, { method: "GET" }));
    expect(metadata).toMatchObject({ resource: MCP_URL, authorization_servers: [TEST_PUBLIC_ORIGIN] });
  });

  it("an MCP client discovers the login from /mcp, logs in with the code and PKCE, and calls a tool with the person's rights only", async () => {
    const seen: string[] = [];
    const provider = new TestClientProvider();
    const first = new StreamableHTTPClientTransport(new URL(MCP_URL), { authProvider: provider, fetch: fetchOf(seen) });
    const refused = new McpClient({ name: "nortfox-tests", version: "0.0.0" }, { versionNegotiation: { mode: { pin: "2026-07-28" } } });
    await expect(refused.connect(first)).rejects.toThrow();
    // Discovery from the 401, then registration, and no token yet.
    expect(seen).toEqual(["POST /mcp", `GET ${WELL_KNOWN.protectedResourceMcp}`, `GET ${WELL_KNOWN.authorizationServer}`, "POST /v1/oauth/register"]);
    expect(provider.registered?.client_id).toMatch(/^nfk_[A-Za-z0-9_-]{22}$/);
    expect(provider.saved).toBeUndefined();

    // The authorization URL asks a code for the registered client, with a PKCE challenge of S256 and the resource /mcp.
    const url = provider.authorizationUrl;
    if (url === undefined) {
      throw new Error("The client asked the person's browser to go nowhere.");
    }
    expect(`${url.origin}${url.pathname}`).toBe(`${TEST_PUBLIC_ORIGIN}/v1/oauth/authorize`);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: provider.registered?.client_id,
      response_type: "code",
      redirect_uri: REDIRECT_URI,
      code_challenge_method: "S256",
      state: provider.sentState,
      resource: MCP_URL,
    });
    expect(url.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);

    // The person's browser: the authorization endpoint, then the approval with the session, for three of the scopes asked.
    const opened = openedOf(await server.send(`${url.pathname}${url.search}`, { method: "GET", headers: cookieHeader({ session: member.session }) }));
    const approved = await jsonOf<{ redirectTo: string }>(
      await approveRequest(server, member.session, opened.request, { companyId: company.id, scopes: ["companyinformation", "profile", "users"] }, { login: opened.binding }),
    );
    const back = redirectParams(approved.redirectTo);
    expect(back).toMatchObject({ state: provider.sentState, iss: TEST_PUBLIC_ORIGIN });

    // The client finishes with the redirect's code and iss, and holds its tokens.
    await first.finishAuth(new URL(approved.redirectTo).searchParams);
    expect(provider.saved).toMatchObject({
      access_token: expect.stringMatching(/^nfo_[A-Za-z0-9_-]{43}$/) as unknown,
      refresh_token: expect.stringMatching(/^nfr_[A-Za-z0-9_-]{43}$/) as unknown,
      token_type: "Bearer",
      expires_in: 3600,
      scope: "companyinformation profile users",
    });

    // It connects again, and its tools act as the person in the company, within the scopes approved.
    const client = new McpClient({ name: "nortfox-tests", version: "0.0.0" }, { versionNegotiation: { mode: { pin: "2026-07-28" } } });
    await client.connect(new StreamableHTTPClientTransport(new URL(MCP_URL), { authProvider: provider, fetch: fetchOf(seen) }));
    try {
      expect(await callTool(client, "getCompany")).toMatchObject({ isError: false, structured: { id: company.id, name: "Testbolaget Alfa AB" } });
      expect(await callTool(client, "getMe")).toMatchObject({ isError: false, structured: { user: { id: member.id }, company: { id: company.id } } });
      // The person holds no right to the users, though the client has the scope users.
      expect(await callTool(client, "listUsers")).toMatchObject({ isError: true, structured: { status: 403, code: "permission-missing", permission: "users:read" } });
      // The person holds tokens:own, but the client lacks the scope tokens.
      expect(await callTool(client, "listApiTokens")).toMatchObject({ isError: true, structured: { status: 403, code: "scope-missing", scope: "tokens" } });
    } finally {
      await client.close();
    }
  });

  it("its tokens work on /mcp and nowhere else", async () => {
    const { tokens } = await mcpLogin(server, member.session, company.id);
    const client = await mcpClient(server.app, { token: tokens.access_token });
    expect(await callTool(client, "getCompany")).toMatchObject({ isError: false, structured: { id: company.id } });
    await client.close();
    // On /v1 the access token names no actor, as a bearer token and as a cookie.
    const asBearer = await asToken(server, tokens.access_token, "GET", "/v1/company");
    expect(asBearer.headers.get("www-authenticate")).toContain('Bearer realm="NortFox", error="invalid_token"');
    expect(await jsonOf<ProblemBody>(asBearer, 401)).toMatchObject({ code: "authentication-required" });
    expect((await server.send("/v1/me", { method: "GET", headers: cookieHeader({ session: tokens.access_token }) })).status).toBe(401);
    // On /mcp the refresh token names no actor.
    const refreshing = await postMcp(server.app, "initialize", bearer(tokens.refresh_token ?? ""));
    expect(refreshing.status).toBe(401);
    expect(refreshing.headers.get("www-authenticate")).toBe(INVALID_TOKEN);
  });

  it("it cannot make an API token", async () => {
    const { tokens } = await mcpLogin(server, company.session, company.id, SCOPES);
    const before = await superuser.query("SELECT count(*) AS tokens FROM access.api_tokens");
    const client = await mcpClient(server.app, { token: tokens.access_token });
    expect(await callTool(client, "createApiToken", { name: "Genom MCP", scopes: ["bookkeeping"], idempotencyKey: "make-through-mcp" })).toEqual({
      isError: true,
      structured: {
        type: "about:blank",
        title: "Forbidden",
        status: 403,
        detail: "Åtgärden kräver en webbläsarsession, och begäran kom med en token. Logga in med en webbläsare för att anropa den.",
        code: "session-required",
      },
    });
    // The same token lists the tokens, with the scope tokens and the owner's permission.
    expect(await callTool(client, "listApiTokens")).toMatchObject({ isError: false, structured: { items: [], total: 0 } });
    await client.close();
    expect((await superuser.query("SELECT count(*) AS tokens FROM access.api_tokens")).rows).toEqual(before.rows);
  });

  // The client keeps its registration, and registers again only when the
  // token endpoint refuses it. One whose person stopped before approving it
  // holds no code and no refresh token, so it never reaches the token
  // endpoint: it sends the next browser to the authorization endpoint with
  // the same client id. Its person may come back days later, for example
  // after making their first company, which an MCP client cannot make: the
  // approval needs a company where the person is an active member.
  it("a client whose person stopped before approving it logs in more than a day later with its stored registration", async () => {
    const seen: string[] = [];
    const provider = new TestClientProvider();
    /** The client's try to connect: refused, it registers when it has no registration, and asks the person's browser to go to the authorization URL. */
    async function startLogin(): Promise<{ readonly transport: StreamableHTTPClientTransport; readonly url: URL }> {
      const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), { authProvider: provider, fetch: fetchOf(seen) });
      const refused = new McpClient({ name: "nortfox-tests", version: "0.0.0" }, { versionNegotiation: { mode: { pin: "2026-07-28" } } });
      await expect(refused.connect(transport)).rejects.toThrow();
      return { transport, url: provider.takeAuthorizationUrl() };
    }

    // The first day: the client registers, and the person's browser opens the request, but the person goes no further.
    const first = await startLogin();
    expect(seen).toContain("POST /v1/oauth/register");
    const clientId = provider.registered?.client_id;
    openedOf(await server.send(`${first.url.pathname}${first.url.search}`, { method: "GET" }));

    // More than a day later, after the server's purge.
    server.clock.advance(25 * HOUR);
    await anonymously(app, "SELECT access.purge_expired($1)", [server.clock.now()]);

    // The client comes back with its stored registration: it does not register, and asks for the same client.
    seen.length = 0;
    const second = await startLogin();
    expect(seen).not.toContain("POST /v1/oauth/register");
    expect(second.url.searchParams.get("client_id")).toBe(clientId);

    // The person signs in again, the browser opens the request, and the person approves it.
    const session = await sessionIn(server, company.creator, company.id);
    const authorized = await server.send(`${second.url.pathname}${second.url.search}`, { method: "GET", headers: cookieHeader({ session }) });
    expect(authorized.status, await authorized.clone().text()).toBe(303);
    const opened = openedOf(authorized);
    const approved = await jsonOf<{ redirectTo: string }>(
      await approveRequest(server, session, opened.request, { companyId: company.id, scopes: ["companyinformation"] }, { login: opened.binding }),
    );
    await second.transport.finishAuth(new URL(approved.redirectTo).searchParams);
    const client = new McpClient({ name: "nortfox-tests", version: "0.0.0" }, { versionNegotiation: { mode: { pin: "2026-07-28" } } });
    await client.connect(new StreamableHTTPClientTransport(new URL(MCP_URL), { authProvider: provider, fetch: fetchOf(seen) }));
    try {
      expect(await callTool(client, "getCompany")).toMatchObject({ isError: false, structured: { id: company.id } });
    } finally {
      await client.close();
    }
  });

  // A member's approval waits for their membership while a system
  // administrator's disconnect of them waits before its commit. It holds no
  // lock of the client meanwhile, so the client's logins in other companies
  // go on: its new requests, and their approvals.
  it("lets another company's login with a client go on while a member's approval of the client waits for a disconnect", async () => {
    const beta = await apiCompany(server, { app, owner }, "Testbolaget Beta AB");
    const leaving = await newMember(server, { app, owner }, beta);
    const alfaSession = await sessionIn(server, company.creator, company.id);
    // The member signs in, and chooses no company: the approval names Beta.
    server.clock.advance(MINUTE);
    const { session } = await signIn(server, leaving.person);
    const clientId = await registerOverHttp(server);
    const inBeta = await authorizeOverHttp(server, clientId, someVerifier());
    const inAlfa = await authorizeOverHttp(server, clientId, someVerifier());
    // Beta's owner disconnects the member, and waits before the commit.
    const holding = holdingWrites(pool.database, () => true, "commit");
    const racer = signInApp(holding.database, { clock: server.clock });
    const disconnecting = calls.disconnectUserIdentity(racer, beta.session, leaving.id);
    await holding.gate.reached;
    // The member approves the client in Beta meanwhile, and the approval waits for the membership.
    const approving = approveRequest(server, session, inBeta.request, { companyId: beta.id, scopes: ["profile"] }, { login: inBeta.binding });
    let waited: Response | "waited";
    let waiting: string[];
    let opened: Response | "no answer";
    let approvedInAlfa: Response | "no answer";
    try {
      waited = await answeredWithoutWaiting(superuser, approving);
      waiting = (
        await superuser.query<{ query: string }>("SELECT query FROM pg_catalog.pg_stat_activity WHERE datname = pg_catalog.current_database() AND wait_event_type = 'Lock'")
      ).rows.map((row) => row.query);
      // A new request of the client answers, and so does the approval of the client in Alfa by Alfa's owner.
      opened = await answeredWithin(getAuthorize(server, authorizationQuery(clientId, someVerifier())), 5_000);
      approvedInAlfa = await answeredWithin(approveRequest(server, alfaSession, inAlfa.request, { companyId: company.id, scopes: ["profile"] }, { login: inAlfa.binding }), 5_000);
    } finally {
      holding.gate.open();
    }
    expect(waited).toBe("waited");
    // It waits where it holds the membership.
    expect(waiting).toEqual([expect.stringContaining("FOR SHARE")]);
    expect(opened === "no answer" ? opened : opened.status).toBe(303);
    expect(approvedInAlfa === "no answer" ? approvedInAlfa : approvedInAlfa.status).toBe(200);
    expect((await disconnecting).status).toBe(200);
    // The disconnect came first: the member's approval gives no consent.
    expect(await jsonOf<ProblemBody>(await approving, 422)).toMatchObject({ code: "company-not-available", pointer: "/companyId" });
    const consents = await superuser.query<{ consent_company_id: string; identity_id: string }>(
      "SELECT k.consent_company_id, k.identity_id FROM access.consents AS k JOIN access.oauth_clients AS c ON c.id = k.oauth_client_id WHERE c.client_id = $1",
      [clientId],
    );
    expect(consents.rows).toEqual([{ consent_company_id: company.id, identity_id: company.creator.id }]);
  });

  it("leaves no token in an answer but those the MCP login gave, and no secret at rest", async () => {
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
