// SPDX-License-Identifier: AGPL-3.0-only

// How an MCP client finds the login (issue 12, OAuth for MCP clients 1;
// decision 8): /mcp's protected resource metadata (RFC 9728) names the
// authorization server, whose metadata (RFC 8414) names its endpoints under
// /v1/oauth. The OpenID path answers the same document, for the clients that
// ask there first. Each document is the install's: its issuer and resource
// come from the install's public origin. Each answers JSON, which no cache
// keeps, and which a page of any site may read, without credentials. None
// asks the database.

import { SCOPES } from "@nortfox/contract";
import { describe, expect, it } from "vitest";
import { TEST_PUBLIC_ORIGIN, buildTestApp, testResolver, untouchedDatabase } from "../../../test/api.ts";
import { WELL_KNOWN, authorizationServerMetadata, protectedResourceMetadata } from "./metadata.ts";

const ORIGIN = "https://nortfox.example";

/** RFC 9728's document, field by field. */
const PROTECTED_RESOURCE = {
  resource: "https://nortfox.example/mcp",
  authorization_servers: ["https://nortfox.example"],
  scopes_supported: [...SCOPES],
  bearer_methods_supported: ["header"],
  resource_name: "NortFox",
};

/** RFC 8414's document, field by field, with RFC 9207's iss mark. */
const AUTHORIZATION_SERVER = {
  issuer: "https://nortfox.example",
  authorization_endpoint: "https://nortfox.example/v1/oauth/authorize",
  token_endpoint: "https://nortfox.example/v1/oauth/token",
  registration_endpoint: "https://nortfox.example/v1/oauth/register",
  revocation_endpoint: "https://nortfox.example/v1/oauth/revoke",
  response_types_supported: ["code"],
  response_modes_supported: ["query"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none"],
  revocation_endpoint_auth_methods_supported: ["none"],
  authorization_response_iss_parameter_supported: true,
  scopes_supported: [...SCOPES],
};

describe("the metadata documents", () => {
  it("give RFC 9728's fields for /mcp, with the install's origin", () => {
    expect(protectedResourceMetadata(ORIGIN)).toEqual(PROTECTED_RESOURCE);
  });

  it("give RFC 8414's fields, authorization_response_iss_parameter_supported among them, with the install's origin", () => {
    expect(authorizationServerMetadata(ORIGIN)).toEqual(AUTHORIZATION_SERVER);
  });

  it("take each origin as it is, with its port", () => {
    expect(protectedResourceMetadata("http://localhost:4100").resource).toBe("http://localhost:4100/mcp");
    expect(authorizationServerMetadata("http://localhost:4100").token_endpoint).toBe("http://localhost:4100/v1/oauth/token");
  });
});

describe("the well-known paths", () => {
  const database = untouchedDatabase();
  const { hono } = buildTestApp({ database, resolve: testResolver({}) });

  it("are the four paths that decision 8 and the MCP specification name", () => {
    expect(WELL_KNOWN).toEqual({
      protectedResourceMcp: "/.well-known/oauth-protected-resource/mcp",
      protectedResource: "/.well-known/oauth-protected-resource",
      authorizationServer: "/.well-known/oauth-authorization-server",
      openidConfiguration: "/.well-known/openid-configuration",
    });
    expect(TEST_PUBLIC_ORIGIN).toBe(ORIGIN);
  });

  it.each([
    ["/.well-known/oauth-protected-resource/mcp", PROTECTED_RESOURCE],
    ["/.well-known/oauth-protected-resource", PROTECTED_RESOURCE],
    ["/.well-known/oauth-authorization-server", AUTHORIZATION_SERVER],
    ["/.well-known/openid-configuration", AUTHORIZATION_SERVER],
  ])("GET %s answers its document as JSON that no cache keeps and any site may read", async (path, document) => {
    const response = await hono.request(path);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-credentials")).toBeNull();
    expect(await response.json()).toEqual(document);
  });

  it("gives the OpenID path the very document of the OAuth path", async () => {
    const oauth = await (await hono.request("/.well-known/oauth-authorization-server")).text();
    expect(await (await hono.request("/.well-known/openid-configuration")).text()).toBe(oauth);
  });

  it.each(["/.well-known/oauth-protected-resource/mcp", "/.well-known/openid-configuration"])("answers a preflight of %s from any site, for a GET with any header", async (path) => {
    const response = await hono.request(path, {
      method: "OPTIONS",
      headers: { origin: "https://client.example", "access-control-request-method": "GET", "access-control-request-headers": "mcp-protocol-version" },
    });
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-methods")).toBe("GET");
    expect(response.headers.get("access-control-allow-headers")).toBe("*");
    expect(response.headers.get("access-control-allow-credentials")).toBeNull();
    expect(await response.text()).toBe("");
  });

  it("answers another method with 405 and Allow", async () => {
    const response = await hono.request("/.well-known/oauth-authorization-server", { method: "POST" });
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET, HEAD");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("answers a path under them that is not one of the four with 404", async () => {
    expect((await hono.request("/.well-known/oauth-authorization-server/v1")).status).toBe(404);
    expect((await hono.request("/.well-known/oauth-protected-resource/v1")).status).toBe(404);
  });

  it("never asks the database", () => {
    expect(database.asked).toEqual([]);
  });

  it("serves another install's origin in its documents", async () => {
    const other = buildTestApp({ database, resolve: testResolver({}), publicOrigin: "https://bokforing.example:8443" });
    const resource = (await (await other.hono.request("/.well-known/oauth-protected-resource/mcp")).json()) as { resource: string; authorization_servers: string[] };
    expect(resource.resource).toBe("https://bokforing.example:8443/mcp");
    expect(resource.authorization_servers).toEqual(["https://bokforing.example:8443"]);
    const server = (await (await other.hono.request("/.well-known/oauth-authorization-server")).json()) as { issuer: string };
    expect(server.issuer).toBe("https://bokforing.example:8443");
  });
});
