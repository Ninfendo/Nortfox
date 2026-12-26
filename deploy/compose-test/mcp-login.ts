// SPDX-License-Identifier: AGPL-3.0-only

// F5 and T9 (issue 12, "Done when"), through the compose stack. run.sh starts
// the install's compose file, with Caddy in front of the server, and runs
// this script against Caddy's HTTPS port, with Caddy's own root certificate
// in NODE_EXTRA_CA_CERTS. It checks, in order:
//
// 1. Each well-known path of the OAuth discovery answers the server's JSON
//    through Caddy, never the web app's page, and so do the API's other
//    paths. A path that is not the server's answers the page, the server's
//    paths in other letters or with escaped parts too. Every answer carries
//    the five browser headers, Caddy's own 405 too. Caddy's HTTP port
//    redirects to HTTPS, with none of them (run.sh checks it).
// 2. A person completes the setup link that run.sh made, logs in with the
//    password and a TOTP code of the secret that the setup gave, and makes a
//    company, through the client.
// 3. The MCP SDK's client finds the login from /mcp, registers itself, and
//    sends the person's browser to the authorization endpoint with PKCE. The
//    script plays the browser: it follows the URL with the session's cookie,
//    reads the request from the redirect, approves it for the company, and
//    hands the code back to the client, which takes its tokens. A tool call
//    then gives the company.
// 4. The MCP access token is refused on /v1.
// 5. A client cannot choose the address that the server's limit counts:
//    with a made-up X-Forwarded-For on each request, the limit of its own
//    address still answers 429, since Caddy writes that header itself.
//
// The person, the company and the client are made up. It prints a line for
// each check that passed, and stops at the first that fails.

import { createHmac, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import {
  Client as McpClient,
  StreamableHTTPClientTransport,
  type OAuthClientMetadata,
  type OAuthClientProvider,
  type StoredOAuthClientInformation,
  type StoredOAuthTokens,
} from "@modelcontextprotocol/client";
import { ApiError, createClient, type Company, type FetchFunction, type Operations } from "@nortfox/client";

/** A setting that run.sh gives the script. */
function setting(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") {
    throw new Error(`${name} is not set. run.sh sets it.`);
  }
  return value;
}

/** The install's origin, Caddy's HTTPS port on localhost. */
const ORIGIN = setting("NORTFOX_COMPOSE_ORIGIN");
/** The link that the setup command printed in the stack. */
const SETUP_LINK = setting("NORTFOX_SETUP_LINK");

/** The headers that Caddy sets on every answer over HTTPS (deploy/caddy/Caddyfile; scripts/guards/deploy.ts). */
const BROWSER_HEADERS: readonly (readonly [string, string])[] = [
  ["Strict-Transport-Security", "max-age=31536000"],
  [
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  ],
  ["X-Frame-Options", "DENY"],
  ["Referrer-Policy", "no-referrer"],
  ["X-Content-Type-Options", "nosniff"],
];

/** The made-up person and company. */
const PERSON = { firstName: "Elsa", lastName: "Lind", email: "elsa.lind@example.org", password: "compose-testets-lösenord" } as const;
const COMPANY = { name: "Testbolaget Alfa AB", organizationNumber: "556000-0167" } as const;

/** Where the MCP client says the browser comes back. Nothing listens there: the script takes the redirect itself. */
const REDIRECT_URI = "http://127.0.0.1:33418/callback";

function check(ok: boolean, problem: string): asserts ok {
  if (!ok) {
    throw new Error(`compose-test: ${problem}`);
  }
}

function passed(what: string): void {
  console.log(`compose-test: ok, ${what}`);
}

/** The media type of an answer, without its parameters. */
function mediaTypeOf(answer: Response): string {
  return (answer.headers.get("content-type") ?? "").replace(/;.*$/s, "").trim().toLowerCase();
}

/** Fails unless the answer to `path` carries each of the five headers once, with its value. */
function expectBrowserHeaders(answer: Response, path: string): void {
  for (const [name, value] of BROWSER_HEADERS) {
    const found = answer.headers.get(name);
    check(found === value, `${path} answers ${name}: ${found ?? "nothing"}, not ${value}.`);
  }
}

/**
 * The person's browser, on a page of the install: it keeps the cookies that
 * the install sets and sends them back, sends the page's origin with every
 * request that is not a GET, as a browser does, and follows no redirect by
 * itself.
 */
class Browser {
  readonly cookies = new Map<string, string>();

  readonly fetch: FetchFunction = async (input, init) => {
    const headers = new Headers(init.headers);
    if (this.cookies.size > 0) {
      headers.set("cookie", [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "));
    }
    if (init.method !== undefined && init.method !== "GET" && init.method !== "HEAD") {
      headers.set("origin", ORIGIN);
    }
    const answer = await fetch(input, { ...init, headers, redirect: "manual" });
    for (const line of answer.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const name = pair.slice(0, pair.indexOf("=")).trim();
      const value = pair.slice(pair.indexOf("=") + 1).trim();
      if (value === "" || /;\s*max-age=0(?:;|$)/i.test(line)) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
    return answer;
  };
}

/** The bytes of a base32 text (RFC 4648), as the otpauth URI holds the TOTP secret. */
function base32Bytes(text: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of text.replace(/=+$/, "").toUpperCase()) {
    const digit = alphabet.indexOf(char);
    check(digit >= 0, `the TOTP secret holds ${char}, which is no base32 digit.`);
    value = (value << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 0xff);
      value &= (1 << bits) - 1;
    }
  }
  return Buffer.from(bytes);
}

/** The six digits of a TOTP secret at a time (RFC 6238): HMAC-SHA1 over the 30-second step. */
function totpCode(secret: Buffer, at: number): string {
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac("sha1", secret).update(step).digest();
  const offset = mac.readUInt8(mac.length - 1) & 0x0f;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** The MCP client's side of the login, as a native client keeps it. The script opens its authorization URL in place of a browser. */
class ScriptClientProvider implements OAuthClientProvider {
  readonly redirectUrl = REDIRECT_URI;
  readonly clientMetadata: OAuthClientMetadata = {
    redirect_uris: [REDIRECT_URI],
    client_name: "Testklienten i compose-testet",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
  readonly sentState = randomUUID();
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
  saveCodeVerifier(codeVerifier: string): void {
    this.verifier = codeVerifier;
  }
  codeVerifier(): string {
    check(this.verifier !== undefined, "the MCP client saved no code verifier.");
    return this.verifier;
  }
}

/** A new MCP client, on the protocol version the server speaks. */
function mcpClient(): McpClient {
  return new McpClient({ name: "nortfox-compose-test", version: "0.0.0" }, { versionNegotiation: { mode: { pin: "2026-07-28" } } });
}

/** 1. The server's paths and the web app's page, through Caddy. */
async function serverPathsAndThePage(): Promise<void> {
  const discovery: readonly (readonly [path: string, member: string, wanted: string])[] = [
    ["/.well-known/oauth-protected-resource/mcp", "resource", `${ORIGIN}/mcp`],
    ["/.well-known/oauth-protected-resource", "resource", `${ORIGIN}/mcp`],
    ["/.well-known/oauth-authorization-server", "issuer", ORIGIN],
    ["/.well-known/openid-configuration", "issuer", ORIGIN],
  ];
  for (const [path, member, wanted] of discovery) {
    const answer = await fetch(`${ORIGIN}${path}`);
    check(answer.status === 200, `${path} answers ${String(answer.status)}, not 200.`);
    check(mediaTypeOf(answer) === "application/json", `${path} answers ${mediaTypeOf(answer)}, not the server's JSON.`);
    const metadata = (await answer.json()) as Readonly<Record<string, unknown>>;
    check(metadata[member] === wanted, `${path} names ${member} ${JSON.stringify(metadata[member])}, not ${wanted}.`);
    expectBrowserHeaders(answer, path);
  }
  passed("each well-known path answers the server's JSON through Caddy, never the web page, with the five headers.");

  const server: readonly (readonly [path: string, status: number, mediaType: string])[] = [
    ["/v1/health", 200, "application/json"],
    ["/openapi.json", 200, "application/json"],
    ["/mcp", 401, "application/problem+json"],
    ["/v1/no-such-path", 404, "application/problem+json"],
    ["/.well-known/oauth-authorization-server/v1", 404, "application/problem+json"],
  ];
  for (const [path, status, mediaType] of server) {
    const answer = await fetch(`${ORIGIN}${path}`);
    await answer.body?.cancel();
    check(
      answer.status === status && mediaTypeOf(answer) === mediaType,
      `${path} answers ${String(answer.status)} ${mediaTypeOf(answer)}, not the server's ${String(status)} ${mediaType}.`,
    );
    expectBrowserHeaders(answer, path);
  }
  passed("the API, its description and MCP answer from the server through Caddy, with the five headers.");

  // The server's paths in other letters, with doubled or escaped slashes,
  // and with an escaped letter are other paths: they get the page too. The
  // paths with a dot segment are run.sh's, since fetch resolves them.
  const others = ["/", "/oauth/authorize?request=made-up", "/invitations/made-up", "/v1x", "/mcp/more", "/.well-known/security.txt"];
  const variants = ["/V1/health", "/V1", "/MCP", "/Mcp", "/OPENAPI.JSON", "/.WELL-KNOWN/openid-configuration", "/.well-known/OPENID-CONFIGURATION"];
  for (const path of [...others, ...variants, "//v1/health", "/%2fv1/health", "/v1%2fhealth", "/%6Dcp"]) {
    const answer = await fetch(`${ORIGIN}${path}`);
    const page = await answer.text();
    check(answer.status === 200 && mediaTypeOf(answer) === "text/html", `${path} answers ${String(answer.status)} ${mediaTypeOf(answer)}, not the web app's page.`);
    check(page.includes("<title>NortFox</title>"), `${path} answers a page that is not the web app's.`);
    expectBrowserHeaders(answer, path);
  }
  passed("every other path answers the web app's page, with the five headers: the server's paths in other letters and with escaped parts too.");

  // An error that Caddy writes itself carries the headers too.
  for (const method of ["POST", "DELETE"]) {
    const answer = await fetch(`${ORIGIN}/`, { method });
    await answer.body?.cancel();
    check(answer.status === 405, `${method} / answers ${String(answer.status)}, not Caddy's 405.`);
    expectBrowserHeaders(answer, `${method} /`);
  }
  passed("Caddy's own 405 carries the five headers.");
}

/** 2. The first person, a login with password and TOTP, and a company, in the browser. */
async function firstSteps(browser: Browser, client: Operations): Promise<Company> {
  check(SETUP_LINK.startsWith(`${ORIGIN}/v1/setup/nfu_`), "the setup command printed no link to the install's origin.");
  const setup = await client.completeSetup({ token: SETUP_LINK.slice(`${ORIGIN}/v1/setup/`.length), ...PERSON });
  check(setup.user.name === `${PERSON.firstName} ${PERSON.lastName}`, "the first person's whole name is not the first and the last name.");
  const secret = new URL(setup.totpEnrolment.otpauthUri).searchParams.get("secret");
  check(secret !== null, "the setup's otpauth URI holds no secret.");
  const signIn = await client.loginWithPassword({ identifier: PERSON.email, password: PERSON.password });
  check(signIn.outcome === "totp-required" && signIn.challenge !== undefined, `the password login answered ${signIn.outcome}, not the TOTP step.`);
  const signedInAt = Date.now();
  await client.verifyTotp({ challenge: signIn.challenge, code: totpCode(base32Bytes(secret), signedInAt) });
  check(browser.cookies.has("__Host-nortfox-session"), "the TOTP step set no session cookie.");
  // The browser suite signs the same made-up person in on the login page, after this test (run.sh). The
  // server takes each step of a secret once, so the file names the step used here, and the suite takes a later one.
  const personFile = process.env["NORTFOX_E2E_PERSON"];
  if (personFile !== undefined && personFile !== "") {
    writeFileSync(personFile, JSON.stringify({ email: PERSON.email, password: PERSON.password, totpSecret: secret, totpStepUsed: Math.floor(signedInAt / 30_000) }), { mode: 0o600 });
  }
  const company = await client.createCompany(COMPANY, { idempotencyKey: randomUUID() });
  check(company.name === COMPANY.name, `createCompany made ${company.name}.`);
  passed("the setup link, a login with password and TOTP, and a new company, through Caddy.");
  return company;
}

/** 3. The MCP client's discovery and login, with the person's browser played by the script, and a tool call. Gives the access token. */
async function mcpLogin(browser: Browser, client: Operations, company: Company): Promise<string> {
  const url = new URL(`${ORIGIN}/mcp`);
  const provider = new ScriptClientProvider();
  const first = new StreamableHTTPClientTransport(url, { authProvider: provider });
  let connected = true;
  try {
    await mcpClient().connect(first);
  } catch {
    connected = false;
  }
  check(!connected, "the MCP client connected to /mcp without a token.");
  check(/^nfk_[A-Za-z0-9_-]{22}$/.test(provider.registered?.client_id ?? ""), "the MCP client did not register itself.");
  const authorization = provider.authorizationUrl;
  check(authorization !== undefined, "the MCP client sent the person's browser nowhere.");
  check(`${authorization.origin}${authorization.pathname}` === `${ORIGIN}/v1/oauth/authorize`, `the MCP client sent the browser to ${authorization.href}.`);
  check(authorization.searchParams.get("code_challenge_method") === "S256", "the MCP client asked no S256 challenge.");
  check(authorization.searchParams.get("resource") === url.href, "the MCP client asked no token for /mcp.");
  passed("the MCP client found the login from /mcp through Caddy and registered itself.");

  // The person's browser: the authorization endpoint, the request, the approval.
  const opened = await browser.fetch(authorization.href, { method: "GET" });
  expectBrowserHeaders(opened, "/v1/oauth/authorize");
  const page = new URL(opened.headers.get("location") ?? "", ORIGIN);
  const requestId = page.searchParams.get("request") ?? "";
  check(
    opened.status === 303 && `${page.origin}${page.pathname}` === `${ORIGIN}/oauth/authorize`,
    `the authorization endpoint answered ${String(opened.status)} to ${page.href}.`,
  );
  check(/^nfq_[A-Za-z0-9_-]{43}$/.test(requestId) && browser.cookies.has("__Host-nortfox-login"), "the authorization endpoint gave no request with a login cookie.");
  const request = await client.getAuthorizationRequest({ requestId });
  check(request.clientName === provider.clientMetadata.client_name, `the request names the client ${request.clientName}.`);
  check(request.companies.some((found) => found.id === company.id), "the request does not offer the person's company.");
  const approved = await client.approveAuthorizationRequest({ requestId, companyId: company.id, scopes: request.scopes }, { idempotencyKey: randomUUID() });
  const back = new URL(approved.redirectTo);
  check(`${back.origin}${back.pathname}` === REDIRECT_URI, `the approval sends the browser to ${back.origin}${back.pathname}.`);
  check(back.searchParams.get("iss") === ORIGIN && back.searchParams.get("state") === provider.sentState, "the approval's redirect lacks the issuer or the client's state.");

  // The client finishes with the redirect's code; it checks the issuer itself.
  await first.finishAuth(back.searchParams);
  const accessToken = provider.saved?.access_token ?? "";
  check(/^nfo_[A-Za-z0-9_-]{43}$/.test(accessToken), "the MCP client got no access token.");
  check(/^nfr_[A-Za-z0-9_-]{43}$/.test(provider.saved?.refresh_token ?? ""), "the MCP client got no refresh token.");
  const mcp = mcpClient();
  await mcp.connect(new StreamableHTTPClientTransport(url, { authProvider: provider }));
  try {
    const result = (await mcp.callTool({ name: "getCompany", arguments: {} })) as { readonly isError?: boolean; readonly structuredContent?: { readonly id?: unknown } };
    check(result.isError !== true && result.structuredContent?.id === company.id, `the tool getCompany answered ${JSON.stringify(result)}.`);
  } finally {
    await mcp.close();
  }
  passed("discovery, login and a tool call through Caddy: the MCP client's getCompany gives the person's company.");
  return accessToken;
}

/** 4. The MCP token works on /mcp alone. */
async function mcpTokenOnV1(accessToken: string): Promise<void> {
  let status = 0;
  try {
    await createClient({ baseUrl: ORIGIN, token: accessToken }).getCompany();
  } catch (error) {
    status = error instanceof ApiError ? error.status : -1;
  }
  check(status === 401, `the MCP token on /v1/company got ${String(status)}, not 401.`);
  passed("the MCP access token gets 401 on /v1.");
}

/** 5. The limit counts the client's own address, whatever X-Forwarded-For it sends. run.sh goes on from the 429. */
async function limitOfOwnAddress(): Promise<void> {
  let limited: Response | undefined;
  for (let attempt = 1; attempt <= 60 && limited === undefined; attempt += 1) {
    const answer = await fetch(`${ORIGIN}/.well-known/oauth-authorization-server`, { headers: { "x-forwarded-for": `203.0.113.${String(attempt)}` } });
    await answer.body?.cancel();
    limited = answer.status === 429 ? answer : undefined;
  }
  check(limited !== undefined, "60 requests, each with another X-Forwarded-For, were never limited: the client chose the address that the server counts.");
  expectBrowserHeaders(limited, "a limited request");
  passed("a client cannot choose the address that the limit counts: Caddy writes X-Forwarded-For.");
}

async function main(): Promise<void> {
  await serverPathsAndThePage();
  const browser = new Browser();
  const client = createClient({ baseUrl: ORIGIN, fetch: browser.fetch });
  const company = await firstSteps(browser, client);
  await mcpTokenOnV1(await mcpLogin(browser, client, company));
  await limitOfOwnAddress();
}

// A failure sets the exit code and lets the process end by itself: an
// uncaught error that ends it with a connection still open makes Node on
// Windows abort.
try {
  await main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
