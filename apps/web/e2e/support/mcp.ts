// SPDX-License-Identifier: AGPL-3.0-only

// An MCP client of the browser suite (slice 2d, part 6; plan 2.17): the MCP
// SDK's client finds the login from /mcp, registers itself and gives the
// authorization endpoint's address to its provider. The fixture fails a
// document navigation to a path of the server that is no operation, and the
// OAuth endpoints are none, so the address is opened outside the page: a
// Jar asks the endpoint for it, as the person's browser would, and keeps the
// 303's Location, the consent page's address, and its login cookie, which a
// spec puts into the browser context. The client's redirect goes to this
// machine, where nothing listens: a spec answers it with page.route and
// hands its query to finishAuth. The server limits the login's requests, so
// each step waits for its room (pace.ts). Everything is made up.

import { randomUUID } from "node:crypto";
import {
  Client as McpClient,
  StreamableHTTPClientTransport,
  type OAuthClientMetadata,
  type OAuthClientProvider,
  type StoredOAuthClientInformation,
  type StoredOAuthTokens,
} from "@modelcontextprotocol/client";
import { expect, type BrowserContext } from "@playwright/test";
import { roomFor } from "./pace.ts";
import { Jar, origin } from "./stack.ts";

/** Where the client says the browser comes back: this machine, where a spec answers it. */
export const CLIENT_ORIGIN = "http://127.0.0.1:33419";
const REDIRECT_URI = `${CLIENT_ORIGIN}/callback`;

/** The login cookie of an authorization request (slice 2c). */
export const LOGIN_COOKIE = "__Host-nortfox-login";

/** The MCP client's side of the login, kept in memory. */
class SuiteClientProvider implements OAuthClientProvider {
  readonly redirectUrl = REDIRECT_URI;
  readonly clientMetadata: OAuthClientMetadata;
  readonly sentState = randomUUID();
  registered: StoredOAuthClientInformation | undefined;
  saved: StoredOAuthTokens | undefined;
  verifier: string | undefined;
  authorizationUrl: URL | undefined;

  constructor(clientName: string) {
    this.clientMetadata = {
      redirect_uris: [REDIRECT_URI],
      client_name: clientName,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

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
    if (this.verifier === undefined) {
      throw new Error("The MCP client saved no code verifier.");
    }
    return this.verifier;
  }
}

/** A new MCP client, on the protocol version the server speaks. */
function mcpClient(): McpClient {
  return new McpClient({ name: "nortfox-browser-suite", version: "0.0.0" }, { versionNegotiation: { mode: { pin: "2026-07-28" } } });
}

/** An authorization request that an MCP client started, and the way to finish it. */
export interface Authorization {
  /** The consent page's address of the request, with its query. */
  readonly address: string;
  readonly requestId: string;
  /** Puts the request's login cookie into the browser context, as the endpoint's 303 would have set it. */
  readonly giveTo: (context: BrowserContext) => Promise<void>;
  /** Hands the redirect's query to the client, which takes its tokens, and calls its tool getCompany: the company's id. */
  readonly finish: (back: URL) => Promise<unknown>;
}

/** Starts an MCP client's login against the stack, as `clientName`. */
export async function startAuthorization(clientName: string): Promise<Authorization> {
  const mcp = new URL(`${origin()}/mcp`);
  const provider = new SuiteClientProvider(clientName);
  const transport = new StreamableHTTPClientTransport(mcp, { authProvider: provider });
  // The SDK's client reads two metadata documents and registers itself, and then the authorization endpoint is asked.
  await roomFor(4);
  const connected = await mcpClient()
    .connect(transport)
    .then(
      () => true,
      () => false,
    );
  expect(connected, "the MCP client connected without a token").toBe(false);
  const authorization = provider.authorizationUrl;
  if (authorization === undefined) {
    throw new Error("The MCP client sent the person's browser nowhere.");
  }
  const jar = new Jar();
  const opened = await jar.fetch(authorization.href, { method: "GET" });
  expect(opened.status, "the authorization endpoint's answer").toBe(303);
  const location = new URL(opened.headers.get("location") ?? "", origin());
  const requestId = location.searchParams.get("request") ?? "";
  const loginCookie = jar.cookies.get(LOGIN_COOKIE);
  if (loginCookie === undefined) {
    throw new Error("The authorization endpoint set no login cookie.");
  }
  return {
    address: `${location.pathname}${location.search}`,
    requestId,
    giveTo: async (context) => {
      await context.addCookies([{ name: LOGIN_COOKIE, value: loginCookie, url: origin(), secure: true, httpOnly: true, sameSite: "Lax" }]);
    },
    finish: async (back) => {
      // The two metadata documents again, and the token.
      await roomFor(3);
      await transport.finishAuth(back.searchParams);
      const client = mcpClient();
      await client.connect(new StreamableHTTPClientTransport(mcp, { authProvider: provider }));
      try {
        const result = (await client.callTool({ name: "getCompany", arguments: {} })) as { readonly structuredContent?: { readonly id?: unknown } };
        return result.structuredContent?.id;
      } finally {
        await client.close();
      }
    },
  };
}
