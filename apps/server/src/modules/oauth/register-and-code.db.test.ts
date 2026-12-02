// SPDX-License-Identifier: AGPL-3.0-only

// T3 (issue 12, "Done when", Tokens and MCP clients): an MCP client
// registers itself (RFC 7591, open point 8), and its code works once and not
// after 10 minutes. An authorization request without a code challenge is
// refused, so is a code_challenge_method other than S256, and so is a wrong
// code_verifier. A code sent with another client's client_id gets
// invalid_grant too (plan 2.12), and changes nothing. The registration takes
// public clients only, with redirect URIs over https, or over http to the
// host's own loopback address (RFC 8252), where any port is taken at the
// request (7.3). The authorization endpoint never sends a browser back to a
// client before a person has signed in at the step: anyone may register a
// redirect URI, so it answers each fault of a request with 400 itself (RFC
// 9700, 4.11.2). A good request goes to the web app's page, bound to a new
// login cookie. Each code comes from the person's step,
// approveAuthorizationRequest, as the web app's page takes it, so its 10
// minutes are those that the server's approval gives it. The tests move the
// server's clock forwards only. Every client, name and address is made up.

import { SCOPES } from "@nortfox/contract";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, appPoolHolding, untilAtGate, type AppPool } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { anonymously } from "../../../test/identities.ts";
import {
  CLIENT_METADATA,
  REDIRECT_URI,
  approveThroughStep,
  authorizationQuery,
  authorizeOverHttp,
  challengeOf,
  exchangeCode,
  expectNoTokensButIssuedFromSignInApps,
  getAuthorize,
  liveAccessToken,
  logInThroughStep,
  oauthErrorOf,
  openedOf,
  postForm,
  postRegistration,
  refresh,
  registerOverHttp,
  someVerifier,
  tokensOf,
} from "../../../test/oauth.ts";
import { expectNoTokens } from "../../../test/secrets.ts";
import { HOUR, MINUTE, TEST_ORIGIN, expectNoSecretsAtRestFromSignInApps, signInApp, testClock, type SignInApp } from "../../../test/sign-in.ts";
import { apiCompany, type ApiCompany } from "../../../test/users.ts";
import { tokenHash } from "../../auth/tokens.ts";

/** The answer of the registration endpoint: the client's id, when it was issued, and its metadata. */
interface Registered {
  readonly client_id: string;
  readonly client_id_issued_at: number;
  readonly client_name: string;
  readonly redirect_uris: string[];
  readonly grant_types: string[];
  readonly response_types: string[];
  readonly token_endpoint_auth_method: string;
}

/** A stored authorization request, as the superuser reads it. */
interface StoredRequest {
  readonly token_hash: Buffer;
  readonly binding_hash: Buffer;
  readonly client_id: string;
  readonly redirect_uri: string;
  readonly scopes: string[];
  readonly code_challenge: string;
  readonly state: string | null;
  readonly resource: string | null;
  readonly created_at: Date;
  readonly expires_at: Date;
  readonly used_at: Date | null;
}

describe("the MCP client's registration and its code", () => {
  let db: TestDatabase;
  let app: Client;
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let owner: Client;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    server = signInApp(pool.database, { clock: testClock(), mail: "none" });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  async function clientCount(): Promise<number> {
    return Number((await superuser.query<{ count: string }>("SELECT count(*) AS count FROM access.oauth_clients")).rows[0]?.count);
  }

  async function requestCount(): Promise<number> {
    return Number((await superuser.query<{ count: string }>("SELECT count(*) AS count FROM access.oauth_requests")).rows[0]?.count);
  }

  async function storedRequest(token: string): Promise<StoredRequest | undefined> {
    const found = await superuser.query<StoredRequest>(
      `SELECT r.token_hash, r.binding_hash, c.client_id, r.redirect_uri, r.scopes, r.code_challenge, r.state, r.resource, r.created_at, r.expires_at, r.used_at
       FROM access.oauth_requests AS r JOIN access.oauth_clients AS c ON c.id = r.oauth_client_id WHERE r.token_hash = $1`,
      [tokenHash(token)],
    );
    return found.rows[0];
  }

  describe("a client registers itself", () => {
    it("with its redirect URIs, its name and its grant types, and gets a client id of its own", async () => {
      const before = await clientCount();
      const response = await postRegistration(server, {
        ...CLIENT_METADATA,
        redirect_uris: [REDIRECT_URI, "https://klient.example/callback?tenant=alfa"],
        scope: "profile",
        client_uri: "https://klient.example",
        software_id: "made-up-software",
      });
      expect(response.status).toBe(201);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
      const registered = (await response.json()) as Registered;
      expect(registered).toEqual({
        client_id: expect.stringMatching(/^nfk_[A-Za-z0-9_-]{22}$/) as unknown,
        client_id_issued_at: Math.floor(server.clock.now().getTime() / 1000),
        client_name: "Testklienten",
        redirect_uris: [REDIRECT_URI, "https://klient.example/callback?tenant=alfa"],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      });
      expect(await clientCount()).toBe(before + 1);
      const stored = await app.query<{ client_name: string; redirect_uris: string[]; grant_types: string[]; created_at: Date; first_consent_at: Date | null }>(
        "SELECT client_name, redirect_uris, grant_types, created_at, first_consent_at FROM access.oauth_clients WHERE client_id = $1",
        [registered.client_id],
      );
      expect(stored.rows).toEqual([
        {
          client_name: "Testklienten",
          redirect_uris: [REDIRECT_URI, "https://klient.example/callback?tenant=alfa"],
          grant_types: ["authorization_code", "refresh_token"],
          created_at: server.clock.now(),
          first_consent_at: null,
        },
      ]);
    });

    it("gets a new client id at each registration", async () => {
      expect(await registerOverHttp(server)).not.toBe(await registerOverHttp(server));
    });

    it("takes RFC 7591's defaults for the grant types and the response types, and names itself a public client", async () => {
      const response = await postRegistration(server, { redirect_uris: [REDIRECT_URI], client_name: "Testklienten" });
      expect(response.status).toBe(201);
      expect(await response.json()).toMatchObject({ grant_types: ["authorization_code"], response_types: ["code"], token_endpoint_auth_method: "none" });
    });

    it("keeps each grant type once, in the order authorization_code, refresh_token", async () => {
      const response = await postRegistration(server, { ...CLIENT_METADATA, grant_types: ["refresh_token", "authorization_code", "refresh_token"] });
      expect(await response.json()).toMatchObject({ grant_types: ["authorization_code", "refresh_token"] });
    });

    it.each([
      ["a loopback address with a port", ["http://127.0.0.1:33418/callback"]],
      ["the IPv6 loopback address", ["http://[::1]:8080/callback"]],
      ["localhost, which MCP clients use", ["http://localhost:6274/oauth/callback"]],
      ["https with a query", ["https://klient.example/cb?x=1"]],
      ["https to an address", ["https://[2001:db8::1]/cb", "https://192.0.2.7:8443/cb"]],
      ["five URIs", ["https://a.example/cb", "https://b.example/cb", "https://c.example/cb", "https://d.example/cb", "https://e.example/cb"]],
      ["a URI of 2000 characters", [`https://klient.example/${"a".repeat(2000 - 23)}`]],
    ])("takes %s", async (_name, uris) => {
      const response = await postRegistration(server, { ...CLIENT_METADATA, redirect_uris: uris });
      expect(response.status).toBe(201);
      expect(await response.json()).toMatchObject({ redirect_uris: uris });
    });

    it.each([
      ["a name of 100 characters", "Ö".repeat(100)],
      ["a name of 100 characters outside the basic plane", "\u{1F4D2}".repeat(100)],
      ["a name of one character", "K"],
    ])("takes %s", async (_name, name) => {
      const response = await postRegistration(server, { ...CLIENT_METADATA, client_name: name });
      expect(response.status).toBe(201);
      expect(await response.json()).toMatchObject({ client_name: name });
    });

    it.each([
      ["no redirect URIs", { redirect_uris: undefined }],
      ["an empty list", { redirect_uris: [] }],
      ["six URIs", { redirect_uris: ["https://a.example/1", "https://a.example/2", "https://a.example/3", "https://a.example/4", "https://a.example/5", "https://a.example/6"] }],
      ["a list that is a text", { redirect_uris: REDIRECT_URI }],
      ["a URI that is no text", { redirect_uris: [42] }],
      ["http to a host that is not this one", { redirect_uris: ["http://klient.example/callback"] }],
      ["http to an address that is not a loopback", { redirect_uris: ["http://192.0.2.7/callback"] }],
      ["a fragment", { redirect_uris: ["https://klient.example/callback#here"] }],
      ["a user", { redirect_uris: ["https://anna@klient.example/callback"] }],
      ["another scheme", { redirect_uris: ["com.example.klient:/callback"] }],
      ["a scheme in capitals", { redirect_uris: ["HTTPS://klient.example/callback"] }],
      ["no scheme", { redirect_uris: ["klient.example/callback"] }],
      ["a space", { redirect_uris: ["https://klient.example/call back"] }],
      ["a port past 65535", { redirect_uris: ["http://127.0.0.1:99999/callback"] }],
      ["a host that is no host", { redirect_uris: ["https://[::::]/callback"] }],
      ["2001 characters", { redirect_uris: [`https://klient.example/${"a".repeat(2001 - 23)}`] }],
      ["a letter outside ASCII", { redirect_uris: ["https://klient.example/kväll"] }],
      ["a NUL", { redirect_uris: ["https://klient.example/\u0000"] }],
      ["one good and one bad", { redirect_uris: [REDIRECT_URI, "http://klient.example/callback"] }],
    ])("refuses %s with invalid_redirect_uri, and stores nothing", async (_name, metadata) => {
      const before = await clientCount();
      const response = await postRegistration(server, { ...CLIENT_METADATA, ...metadata });
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
      expect(await oauthErrorOf(response)).toEqual({ error: "invalid_redirect_uri", error_description: expect.any(String) as unknown });
      expect(await clientCount()).toBe(before);
    });

    it.each([
      ["no name", { client_name: undefined }],
      ["an empty name", { client_name: "" }],
      ["a name of 101 characters", { client_name: "Ö".repeat(101) }],
      ["a name that is no text", { client_name: 7 }],
      ["a name with a line feed", { client_name: "Test\nklienten" }],
      ["a name with a carriage return", { client_name: "Test\rklienten" }],
      ["a name with a NUL", { client_name: "Test\u0000klienten" }],
      ["a name that turns its text around", { client_name: `Test${String.fromCodePoint(0x202e)}klienten` }],
      ["a name with a line separator", { client_name: `Test${String.fromCodePoint(0x2028)}klienten` }],
      ["a name with a lone surrogate", { client_name: "Test\uD800klienten" }],
      ["the implicit grant", { grant_types: ["implicit"] }],
      ["the refresh grant alone", { grant_types: ["refresh_token"] }],
      ["no grant", { grant_types: [] }],
      ["a grant type list that is a text", { grant_types: "authorization_code" }],
      ["the client credentials grant", { grant_types: ["authorization_code", "client_credentials"] }],
      ["the token response type", { response_types: ["token"] }],
      ["two response types", { response_types: ["code", "token"] }],
      ["no response type", { response_types: [] }],
      ["a response type list that is a text", { response_types: "code" }],
      ["a client secret over Basic", { token_endpoint_auth_method: "client_secret_basic" }],
      ["a client secret in the body", { token_endpoint_auth_method: "client_secret_post" }],
      ["a private key", { token_endpoint_auth_method: "private_key_jwt" }],
      ["an auth method that is no text", { token_endpoint_auth_method: null }],
    ])("refuses %s with invalid_client_metadata, and stores nothing", async (_name, metadata) => {
      const before = await clientCount();
      const response = await postRegistration(server, { ...CLIENT_METADATA, ...metadata });
      expect(await oauthErrorOf(response)).toEqual({ error: "invalid_client_metadata", error_description: expect.any(String) as unknown });
      expect(await clientCount()).toBe(before);
    });

    it.each([
      ["a list", "[]"],
      ["null", "null"],
      ["a text", '"klient"'],
      ["JSON that does not end", "{"],
    ])("refuses a body that is %s, with invalid_client_metadata", async (_name, body) => {
      const response = await server.send("/v1/oauth/register", { method: "POST", headers: { "content-type": "application/json" }, body });
      expect(await oauthErrorOf(response)).toEqual({ error: "invalid_client_metadata", error_description: expect.any(String) as unknown });
    });

    it("refuses a body that is not JSON, with invalid_client_metadata", async () => {
      const response = await server.send("/v1/oauth/register", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "client_name=Testklienten",
      });
      expect(await oauthErrorOf(response)).toEqual({ error: "invalid_client_metadata", error_description: expect.any(String) as unknown });
    });
  });

  describe("an authorization request", () => {
    let clientId: string;

    beforeAll(async () => {
      clientId = await registerOverHttp(server);
    });

    it("is stored for 10 minutes, bound to a new login cookie, and sends the browser to the web app's page", async () => {
      const verifier = someVerifier();
      const response = await getAuthorize(server, authorizationQuery(clientId, verifier));
      expect(response.status).toBe(303);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const opened = openedOf(response);
      expect(response.headers.get("location")).toBe(`${TEST_ORIGIN}/oauth/authorize?request=${opened.request}`);
      expect(response.headers.getSetCookie()).toEqual([`__Host-nortfox-login=${opened.binding}; Path=/; Max-Age=600; Secure; HttpOnly; SameSite=Lax`]);
      expect(await response.text()).toBe("");
      const now = server.clock.now();
      expect(await storedRequest(opened.request)).toEqual({
        token_hash: tokenHash(opened.request),
        binding_hash: tokenHash(opened.binding),
        client_id: clientId,
        redirect_uri: REDIRECT_URI,
        scopes: ["companyinformation", "profile"],
        code_challenge: challengeOf(verifier),
        state: "made-up-state",
        resource: `${TEST_ORIGIN}/mcp`,
        created_at: now,
        expires_at: new Date(now.getTime() + 10 * MINUTE),
        used_at: null,
      });
    });

    it("asks every scope when it names none, and each scope once, in SCOPES's order", async () => {
      const none = await authorizeOverHttp(server, clientId, someVerifier(), { scope: "" });
      expect((await storedRequest(none.request))?.scopes).toEqual([...SCOPES]);
      const some = await authorizeOverHttp(server, clientId, someVerifier(), { scope: "users profile  companyinformation profile" });
      expect((await storedRequest(some.request))?.scopes).toEqual(["companyinformation", "profile", "users"]);
    });

    it("takes no state and no resource, and stores none", async () => {
      const opened = await authorizeOverHttp(server, clientId, someVerifier(), { state: "", resource: "" });
      expect(await storedRequest(opened.request)).toMatchObject({ state: null, resource: null });
    });

    it("may leave out the redirect URI when the client has one", async () => {
      const opened = await authorizeOverHttp(server, clientId, someVerifier(), { redirect_uri: "" });
      expect((await storedRequest(opened.request))?.redirect_uri).toBe(REDIRECT_URI);
    });

    it("opens a new request with a new login cookie each time", async () => {
      const verifier = someVerifier();
      const first = await authorizeOverHttp(server, clientId, verifier);
      const second = await authorizeOverHttp(server, clientId, verifier);
      expect(second.request).not.toBe(first.request);
      expect(second.binding).not.toBe(first.binding);
    });

    it.each([
      ["no client_id", { client_id: "" }],
      ["an unknown client_id", { client_id: "nfk_AAAAAAAAAAAAAAAAAAAAAA" }],
      ["a client_id that is not one", { client_id: "Testklienten" }],
      ["a redirect URI that is not the client's", { redirect_uri: "http://127.0.0.1:33418/other" }],
      ["a redirect URI that only begins as the client's", { redirect_uri: `${REDIRECT_URI}/more` }],
      ["a redirect URI in other letters", { redirect_uri: REDIRECT_URI.toUpperCase() }],
      ["the client's loopback redirect URI on another host", { redirect_uri: "http://localhost:33418/callback" }],
      ["the client's loopback redirect URI over https", { redirect_uri: "https://127.0.0.1:33418/callback" }],
      ["the client's loopback redirect URI with a query", { redirect_uri: "http://127.0.0.1:50123/callback?x=1" }],
      ["the client's loopback redirect URI with an empty port", { redirect_uri: "http://127.0.0.1:/callback" }],
      ["the client's loopback redirect URI with a port of six digits", { redirect_uri: "http://127.0.0.1:123456/callback" }],
      ["the client's loopback redirect URI with a port past 65535", { redirect_uri: "http://127.0.0.1:99999/callback" }],
      ["the client's loopback redirect URI on a host that begins as the loopback address", { redirect_uri: "http://127.0.0.1.example:33418/callback" }],
    ])("answers %s with 400 itself, and sends nobody back", async (_name, extra) => {
      const before = await requestCount();
      const response = await getAuthorize(server, authorizationQuery(clientId, someVerifier(), extra));
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("set-cookie")).toBeNull();
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await oauthErrorOf(response)).toEqual({ error: "invalid_request", error_description: expect.any(String) as unknown });
      expect(await requestCount()).toBe(before);
    });

    it("answers a client_id or a redirect URI given twice with 400 itself", async () => {
      for (const name of ["client_id", "redirect_uri"]) {
        const query = authorizationQuery(clientId, someVerifier());
        const twice = `${query}&${name}=${encodeURIComponent(name === "client_id" ? clientId : REDIRECT_URI)}`;
        const response = await getAuthorize(server, twice);
        expect(response.headers.get("location"), name).toBeNull();
        expect(await oauthErrorOf(response)).toMatchObject({ error: "invalid_request" });
      }
    });

    it("answers a request without a redirect URI with 400 itself, when the client has more than one", async () => {
      const two = await registerOverHttp(server, { redirect_uris: [REDIRECT_URI, "https://klient.example/callback"] });
      const response = await getAuthorize(server, authorizationQuery(two, someVerifier(), { redirect_uri: "" }));
      expect(response.headers.get("location")).toBeNull();
      expect(await oauthErrorOf(response)).toMatchObject({ error: "invalid_request" });
    });

    it.each([
      ["no code challenge", { code_challenge: "" }, "invalid_request"],
      ["no code_challenge_method", { code_challenge_method: "" }, "invalid_request"],
      ["the method plain", { code_challenge_method: "plain" }, "invalid_request"],
      ["the method s256 in small letters", { code_challenge_method: "s256" }, "invalid_request"],
      ["a challenge of 42 characters", { code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-c" }, "invalid_request"],
      ["a challenge with padding", { code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM=" }, "invalid_request"],
      ["a challenge that is a verifier of 64 characters", { code_challenge: "a".repeat(64) }, "invalid_request"],
      ["no response_type", { response_type: "" }, "invalid_request"],
      ["the response type token", { response_type: "token" }, "unsupported_response_type"],
      ["the response type code id_token", { response_type: "code id_token" }, "unsupported_response_type"],
      ["a scope that NortFox does not have", { scope: "companyinformation offline_access" }, "invalid_scope"],
      ["a scope in other letters", { scope: "Profile" }, "invalid_scope"],
      ["a scope of spaces alone", { scope: "   " }, "invalid_scope"],
      ["another resource", { resource: "https://nortfox.example/v1" }, "invalid_target"],
      ["the resource of another origin", { resource: "https://elsewhere.example/mcp" }, "invalid_target"],
      ["a state of 1001 characters", { state: "s".repeat(1001) }, "invalid_request"],
      ["a state with a line feed", { state: "made-up\nstate" }, "invalid_request"],
      ["a state outside ASCII", { state: "tillstånd" }, "invalid_request"],
    ])("answers %s with 400 and its error itself, sends nobody back, and stores nothing", async (_name, extra, error) => {
      const before = await requestCount();
      const response = await getAuthorize(server, authorizationQuery(clientId, someVerifier(), extra));
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("set-cookie")).toBeNull();
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await oauthErrorOf(response)).toEqual({ error, error_description: expect.any(String) as unknown });
      expect(await requestCount()).toBe(before);
    });

    it("refuses a parameter given twice with 400 invalid_request itself", async () => {
      for (const name of ["response_type", "code_challenge", "code_challenge_method", "scope", "state", "resource"]) {
        const query = authorizationQuery(clientId, someVerifier());
        const response = await getAuthorize(server, `${query}&${name}=${encodeURIComponent(new URLSearchParams(query).get(name) ?? "")}`);
        expect(response.headers.get("location"), name).toBeNull();
        expect(await oauthErrorOf(response), name).toMatchObject({ error: "invalid_request" });
      }
    });

    // RFC 9700 4.11.2: anyone may register a client with any https redirect
    // URI, and a faulty request on purpose would make the install's own link
    // send a browser there. So nothing goes back before a person signed in.
    it("never sends a browser to a redirect URI that anyone registered before a person signed in at the step, for any fault", async () => {
      const landing = "https://klient.example/landing";
      const stranger = await registerOverHttp(server, { redirect_uris: [landing] });
      for (const extra of [{ response_type: "x" }, { response_type: "" }, { scope: "allt" }, { code_challenge: "" }, { resource: "https://elsewhere.example/mcp" }]) {
        for (const method of ["GET", "HEAD"]) {
          const response = await server.send(`/v1/oauth/authorize?${authorizationQuery(stranger, someVerifier(), { redirect_uri: landing, ...extra })}`, { method });
          expect(response.status, JSON.stringify(extra)).toBe(400);
          expect(response.headers.get("location")).toBeNull();
          expect(response.headers.get("set-cookie")).toBeNull();
        }
      }
    });

    it("keeps a redirect URI's own query as it is", async () => {
      const uri = "https://klient.example/callback?tenant=alfa/beta&x=a~b";
      const own = await registerOverHttp(server, { redirect_uris: [uri] });
      const opened = await authorizeOverHttp(server, own, someVerifier(), { redirect_uri: uri });
      expect((await storedRequest(opened.request))?.redirect_uri).toBe(uri);
    });

    // RFC 8252 7.3 and OAuth 2.1: a native client listens on a port that the
    // system gives it, so a loopback redirect URI matches with any port. The
    // request keeps the URI it asked for, port and all, and its code is bound
    // to that URI.
    it("takes the client's loopback redirect URI with another port, or none, and keeps the one asked", async () => {
      const loopback = await registerOverHttp(server, { redirect_uris: [REDIRECT_URI, "http://localhost/cb", "http://[::1]:8080/cb?app=x"] });
      for (const asked of ["http://127.0.0.1:50123/callback", "http://127.0.0.1/callback", "http://localhost:4711/cb", "http://[::1]/cb?app=x", "http://[::1]:65535/cb?app=x"]) {
        const opened = await authorizeOverHttp(server, loopback, someVerifier(), { redirect_uri: asked });
        expect((await storedRequest(opened.request))?.redirect_uri, asked).toBe(asked);
      }
    });

    // The loopback exception is http's alone: https to a loopback host stays exact too.
    it("matches an https redirect URI exactly, port and all, to a loopback host too", async () => {
      const remote = await registerOverHttp(server, { redirect_uris: ["https://klient.example/callback", "https://127.0.0.1:8443/callback", "https://localhost/callback"] });
      for (const asked of [
        "https://klient.example:8443/callback",
        "https://klient.example:443/callback",
        "https://127.0.0.1:9443/callback",
        "https://127.0.0.1/callback",
        "https://localhost:8443/callback",
      ]) {
        const response = await getAuthorize(server, authorizationQuery(remote, someVerifier(), { redirect_uri: asked }));
        expect(response.headers.get("location"), asked).toBeNull();
        expect(await oauthErrorOf(response), asked).toEqual({
          error: "invalid_request",
          error_description: "redirect_uri is not one of the redirect URIs that the client registered.",
        });
      }
      for (const asked of ["https://127.0.0.1:8443/callback", "https://localhost/callback"]) {
        const opened = await authorizeOverHttp(server, remote, someVerifier(), { redirect_uri: asked });
        expect((await storedRequest(opened.request))?.redirect_uri, asked).toBe(asked);
      }
    });

    it("ignores a parameter it does not know", async () => {
      const opened = await authorizeOverHttp(server, clientId, someVerifier(), { prompt: "consent", nonce: "n-0S6_WzA2Mj" });
      expect(await storedRequest(opened.request)).toBeDefined();
    });

    // A client that has opened no request and has no consent is purged 24 hours after it registered.
    // Last in its block: the purge deletes the block's other clients that opened no request too.
    it("answers a client that the purge deletes while its request opens as one it does not know, and stores nothing", async () => {
      const clock = testClock(server.clock.now());
      const held = appPoolHolding(db, 2, /access\.open_oauth_request/);
      const racer = signInApp(held.database, { clock, mail: "none" });
      try {
        const gone = await registerOverHttp(racer);
        clock.advance(25 * HOUR);
        const answer = getAuthorize(racer, authorizationQuery(gone, someVerifier()));
        await untilAtGate(held.gate, answer);
        await anonymously(app, "SELECT access.purge_expired($1)", [clock.now()]);
        held.gate.open();
        const response = await answer;
        expect(response.headers.get("location")).toBeNull();
        expect(response.headers.get("set-cookie")).toBeNull();
        // The answer goes to the person's browser, never to the client, so it tells the person how to go on.
        expect(await oauthErrorOf(response)).toEqual({
          error: "invalid_request",
          error_description: "client_id names no registered client. Remove the MCP client's saved login for this server, and connect again: the client then registers again.",
        });
        expect((await superuser.query("SELECT 1 FROM access.oauth_requests WHERE created_at = $1", [clock.now()])).rows).toEqual([]);
        expect((await superuser.query("SELECT 1 FROM access.oauth_clients WHERE client_id = $1", [gone])).rows).toEqual([]);
        expectNoTokens(racer.bodies);
      } finally {
        await held.pool.end();
      }
    });
  });

  describe("the code", () => {
    let clientId: string;
    /** The person who approves, signed in, and the company they own. */
    let person: ApiCompany;

    beforeAll(async () => {
      clientId = await registerOverHttp(server);
      person = await apiCompany(server, { app, owner });
    });

    /**
     * Opens a request and approves it through the person's step, at the
     * server's time, as the web app's page does, and gives the code and the
     * verifier. So each code ends where the server's approval puts its end.
     */
    async function aCode(client = clientId, extra: Readonly<Record<string, string>> = {}): Promise<{ readonly code: string; readonly verifier: string }> {
      const { code, verifier } = await approveThroughStep(server, person.session, person.id, { clientId: client, extra });
      return { code, verifier };
    }

    it("gives an access token for an hour, a refresh token, and the consent's scopes, which no cache keeps", async () => {
      const { code, verifier } = await aCode();
      const response = await exchangeCode(server, clientId, code, verifier);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
      const tokens = await tokensOf(response);
      expect(tokens).toEqual({
        access_token: expect.stringMatching(/^nfo_[A-Za-z0-9_-]{43}$/) as unknown,
        token_type: "Bearer",
        expires_in: 3600,
        refresh_token: expect.stringMatching(/^nfr_[A-Za-z0-9_-]{43}$/) as unknown,
        scope: "companyinformation profile",
      });
      expect(await liveAccessToken(app, tokens.access_token, server.clock.now())).toMatchObject({
        identity_id: person.owner,
        client_id: clientId,
        scopes: ["companyinformation", "profile"],
      });
    });

    it("keeps each token only as its hash", async () => {
      const { code, verifier } = await aCode();
      const tokens = await tokensOf(await exchangeCode(server, clientId, code, verifier));
      const access = await superuser.query("SELECT 1 FROM access.oauth_access_tokens WHERE token_hash = $1", [tokenHash(tokens.access_token)]);
      const refreshes = await superuser.query("SELECT 1 FROM access.oauth_refresh_tokens WHERE token_hash = $1", [tokenHash(tokens.refresh_token ?? "")]);
      const codes = await superuser.query("SELECT 1 FROM access.oauth_codes WHERE token_hash = $1", [tokenHash(code)]);
      expect([access.rows.length, refreshes.rows.length, codes.rows.length]).toEqual([1, 1, 1]);
    });

    it("works once: a second exchange gets invalid_grant, and revokes every token the first one gave", async () => {
      const { code, verifier } = await aCode();
      const first = await tokensOf(await exchangeCode(server, clientId, code, verifier));
      expect(await oauthErrorOf(await exchangeCode(server, clientId, code, verifier))).toEqual({
        error: "invalid_grant",
        error_description: expect.any(String) as unknown,
      });
      expect(await liveAccessToken(app, first.access_token, server.clock.now())).toBeUndefined();
      expect(await oauthErrorOf(await refresh(server, clientId, first.refresh_token ?? ""))).toMatchObject({ error: "invalid_grant" });
    });

    it("works until its 10 minutes have passed, and not after them", async () => {
      const before = await aCode();
      server.clock.advance(10 * MINUTE - 1);
      expect((await exchangeCode(server, clientId, before.code, before.verifier)).status).toBe(200);
      const after = await aCode();
      server.clock.advance(10 * MINUTE);
      expect(await oauthErrorOf(await exchangeCode(server, clientId, after.code, after.verifier))).toMatchObject({ error: "invalid_grant" });
    });

    it("does not work for another client, and that changes nothing", async () => {
      const other = await registerOverHttp(server);
      const { code, verifier } = await aCode();
      expect(await oauthErrorOf(await exchangeCode(server, other, code, verifier))).toMatchObject({ error: "invalid_grant" });
      expect((await exchangeCode(server, clientId, code, verifier)).status).toBe(200);
    });

    it("refuses a wrong code_verifier with invalid_grant, and that changes nothing", async () => {
      const { code, verifier } = await aCode();
      expect(await oauthErrorOf(await exchangeCode(server, clientId, code, someVerifier()))).toMatchObject({ error: "invalid_grant" });
      expect((await exchangeCode(server, clientId, code, verifier)).status).toBe(200);
    });

    it("refuses another redirect URI with invalid_grant, and that changes nothing", async () => {
      const { code, verifier } = await aCode();
      for (const uri of ["http://127.0.0.1:33419/callback", "https://klient.example/kväll", "no uri"]) {
        expect(await oauthErrorOf(await exchangeCode(server, clientId, code, verifier, { redirect_uri: uri })), uri).toMatchObject({ error: "invalid_grant" });
      }
      expect((await exchangeCode(server, clientId, code, verifier)).status).toBe(200);
    });

    it("binds a code to the loopback redirect URI with the port that its request asked for, and to no other port", async () => {
      const asked = "http://127.0.0.1:50123/callback";
      const { code, verifier } = await aCode(clientId, { redirect_uri: asked });
      for (const uri of [REDIRECT_URI, "http://127.0.0.1/callback", ""]) {
        expect(await oauthErrorOf(await exchangeCode(server, clientId, code, verifier, { redirect_uri: uri })), uri).toMatchObject({ error: "invalid_grant" });
      }
      expect((await exchangeCode(server, clientId, code, verifier, { redirect_uri: asked })).status).toBe(200);
    });

    it("may leave out the redirect URI when the client has one, and must name it when the client has more", async () => {
      const left = await aCode();
      expect((await exchangeCode(server, clientId, left.code, left.verifier, { redirect_uri: "" })).status).toBe(200);
      const two = await registerOverHttp(server, { redirect_uris: [REDIRECT_URI, "https://klient.example/callback"] });
      const named = await aCode(two);
      expect(await oauthErrorOf(await exchangeCode(server, two, named.code, named.verifier, { redirect_uri: "" }))).toMatchObject({ error: "invalid_request" });
      expect((await exchangeCode(server, two, named.code, named.verifier)).status).toBe(200);
    });

    it("refuses a code that is not one, with invalid_grant", async () => {
      for (const code of ["nfa_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "nfr_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "kod", "nfa_\u0000"]) {
        expect(await oauthErrorOf(await exchangeCode(server, clientId, code, someVerifier())), code).toMatchObject({ error: "invalid_grant" });
      }
    });

    it.each([
      ["no verifier", { code_verifier: "" }],
      ["a verifier of 42 characters", { code_verifier: "a".repeat(42) }],
      ["a verifier of 129 characters", { code_verifier: "a".repeat(129) }],
      ["a verifier with a plus", { code_verifier: `${"a".repeat(42)}+` }],
      ["no code", { code: "" }],
      ["no grant_type", { grant_type: "" }],
    ])("refuses %s with invalid_request, and that changes nothing", async (_name, extra) => {
      const { code, verifier } = await aCode();
      expect(await oauthErrorOf(await exchangeCode(server, clientId, code, verifier, extra))).toMatchObject({ error: "invalid_request" });
      expect((await exchangeCode(server, clientId, code, verifier)).status).toBe(200);
    });

    it("refuses a parameter given twice with invalid_request", async () => {
      const { code, verifier } = await aCode();
      for (const name of ["code", "code_verifier", "client_id", "redirect_uri", "grant_type", "resource"]) {
        const form = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI, client_id: clientId, code_verifier: verifier, resource: `${TEST_ORIGIN}/mcp` });
        form.append(name, form.get(name) ?? "");
        const response = await server.send("/v1/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form.toString() });
        expect(await oauthErrorOf(response), name).toMatchObject({ error: "invalid_request" });
      }
      expect((await exchangeCode(server, clientId, code, verifier)).status).toBe(200);
    });

    it("refuses another grant type with unsupported_grant_type", async () => {
      for (const grant of ["client_credentials", "password", "urn:ietf:params:oauth:grant-type:device_code"]) {
        expect(await oauthErrorOf(await postForm(server, "/v1/oauth/token", { grant_type: grant, client_id: clientId })), grant).toMatchObject({
          error: "unsupported_grant_type",
        });
      }
    });

    // RFC 6749 5.2 allows 401 only to name an HTTP scheme of the client's
    // authentication, and a 401 must carry one (RFC 9110, 15.5.2). A public
    // client authenticates with none, so the answer is 400.
    it("refuses a client_id that names no client with 400 invalid_client and no challenge, and one left out with invalid_request", async () => {
      const { code, verifier } = await aCode();
      for (const id of ["nfk_AAAAAAAAAAAAAAAAAAAAAA", "Testklienten"]) {
        const answer = await exchangeCode(server, id, code, verifier);
        expect(answer.headers.get("www-authenticate"), id).toBeNull();
        expect(await oauthErrorOf(answer), id).toMatchObject({ error: "invalid_client" });
      }
      expect(await oauthErrorOf(await exchangeCode(server, clientId, code, verifier, { client_id: "" }))).toMatchObject({ error: "invalid_request" });
      expect((await exchangeCode(server, clientId, code, verifier)).status).toBe(200);
    });

    it("takes the resource of /mcp, and refuses another with invalid_target", async () => {
      const { code, verifier } = await aCode();
      expect(await oauthErrorOf(await exchangeCode(server, clientId, code, verifier, { resource: "https://elsewhere.example/mcp" }))).toMatchObject({
        error: "invalid_target",
      });
      expect((await exchangeCode(server, clientId, code, verifier, { resource: `${TEST_ORIGIN}/mcp` })).status).toBe(200);
    });

    it("refuses a body that is not a form, with invalid_request", async () => {
      const { code, verifier } = await aCode();
      const body = JSON.stringify({ grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI, client_id: clientId, code_verifier: verifier });
      const response = await server.send("/v1/oauth/token", { method: "POST", headers: { "content-type": "application/json" }, body });
      expect(await oauthErrorOf(response)).toMatchObject({ error: "invalid_request" });
      const latin = await server.send("/v1/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new Uint8Array([0x63, 0x6f, 0x64, 0x65, 0x3d, 0xe5]),
      });
      expect(await oauthErrorOf(latin)).toMatchObject({ error: "invalid_request" });
    });

    it("refuses a body with no content type with invalid_request, and a body over 1 MiB with 413", async () => {
      // Bytes get no content type of their own, as a text body would (text/plain).
      const bare = await server.send("/v1/oauth/token", { method: "POST", body: new TextEncoder().encode("grant_type=authorization_code") });
      expect(bare.status).toBe(400);
      expect(await oauthErrorOf(bare)).toMatchObject({ error: "invalid_request" });
      for (const path of ["/v1/oauth/token", "/v1/oauth/revoke", "/v1/oauth/register"]) {
        const large = await server.send(path, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: `grant_type=${"a".repeat(1024 * 1024)}`,
        });
        expect(large.status, path).toBe(413);
        expect(large.headers.get("access-control-allow-origin"), path).toBe("*");
        expect(large.headers.get("cache-control"), path).toBe("no-store");
      }
    });

    it("gives no refresh token to a client that did not register the refresh grant", async () => {
      const single = await registerOverHttp(server, { grant_types: ["authorization_code"] });
      const { code, verifier } = await aCode(single);
      const tokens = await tokensOf(await exchangeCode(server, single, code, verifier));
      expect(Object.keys(tokens).sort()).toEqual(["access_token", "expires_in", "scope", "token_type"]);
    });

    it("gives the scopes that the consent holds", async () => {
      const login = await logInThroughStep(server, person.session, person.id, { clientId, scopes: ["profile"], extra: { scope: "profile" } });
      expect(login.tokens.scope).toBe("profile");
    });

    it("answers each endpoint's other methods with 405 and Allow, and a preflight from any site", async () => {
      const methods = await server.send("/v1/oauth/token", { method: "GET" });
      expect(methods.status).toBe(405);
      expect(methods.headers.get("allow")).toBe("POST");
      const preflight = await server.send("/v1/oauth/register", {
        method: "OPTIONS",
        headers: { origin: "https://klient.example", "access-control-request-method": "POST", "access-control-request-headers": "content-type" },
      });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
      expect(preflight.headers.get("access-control-allow-methods")).toBe("POST");
      expect(preflight.headers.get("access-control-allow-headers")).toBe("*");
      const authorize = await server.send("/v1/oauth/authorize", { method: "POST" });
      expect(authorize.status).toBe(405);
      expect(authorize.headers.get("allow")).toBe("GET, HEAD");
    });
  });

  it("leaves no token and no secret where it does not belong", async () => {
    expectNoTokensButIssuedFromSignInApps();
    expect(server.reports).toEqual([]);
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
