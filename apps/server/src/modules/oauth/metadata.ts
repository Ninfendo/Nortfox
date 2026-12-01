// SPDX-License-Identifier: AGPL-3.0-only

// How an MCP client finds the login (issue 12, OAuth for MCP clients 1;
// decision 8; the MCP authorization specification). /mcp is a protected
// resource, and its metadata (RFC 9728) names the authorization server,
// which is the install itself, at its public origin. The authorization
// server's metadata (RFC 8414) names its endpoints under /v1/oauth: the
// authorization endpoint, where the person's browser goes, the token
// endpoint, the registration endpoint (RFC 7591) and the revocation endpoint
// (RFC 7009). It says that the login is the authorization code with PKCE
// S256 only, for public clients only, and that each authorization response
// names the issuer (RFC 9207). NortFox issues no ID token, so the OpenID
// path answers the same document, for the clients that ask there first.
// Each document is the same for everyone and holds nothing of anyone's.

import { SCOPES } from "@nortfox/contract";

/** The paths of the documents. The protected resource's comes in two forms: with the resource's path, as RFC 9728 and MCP ask first, and without it. */
export const WELL_KNOWN = {
  protectedResourceMcp: "/.well-known/oauth-protected-resource/mcp",
  protectedResource: "/.well-known/oauth-protected-resource",
  authorizationServer: "/.well-known/oauth-authorization-server",
  openidConfiguration: "/.well-known/openid-configuration",
} as const;

/** The OAuth endpoints, each under /v1/oauth. They are not operations of the registry: the route guard pins them (api/route-guard.ts). */
export const OAUTH_ENDPOINTS = {
  authorize: "/v1/oauth/authorize",
  token: "/v1/oauth/token",
  register: "/v1/oauth/register",
  revoke: "/v1/oauth/revoke",
} as const;

/** The resource of the MCP login: the install's /mcp (RFC 8707). */
export function resourceOf(origin: string): string {
  return `${origin}/mcp`;
}

/** The protected resource metadata of /mcp, as RFC 9728 (2) names its fields. */
export interface ProtectedResourceMetadata {
  readonly resource: string;
  readonly authorization_servers: readonly string[];
  readonly scopes_supported: readonly string[];
  readonly bearer_methods_supported: readonly string[];
  readonly resource_name: string;
}

/** The authorization server metadata, as RFC 8414 (2) and RFC 9207 name its fields. */
export interface AuthorizationServerMetadata {
  readonly issuer: string;
  readonly authorization_endpoint: string;
  readonly token_endpoint: string;
  readonly registration_endpoint: string;
  readonly revocation_endpoint: string;
  readonly response_types_supported: readonly string[];
  readonly response_modes_supported: readonly string[];
  readonly grant_types_supported: readonly string[];
  readonly code_challenge_methods_supported: readonly string[];
  readonly token_endpoint_auth_methods_supported: readonly string[];
  readonly revocation_endpoint_auth_methods_supported: readonly string[];
  readonly authorization_response_iss_parameter_supported: boolean;
  readonly scopes_supported: readonly string[];
}

/** The protected resource metadata of /mcp (RFC 9728, 2). */
export function protectedResourceMetadata(origin: string): ProtectedResourceMetadata {
  return {
    resource: resourceOf(origin),
    authorization_servers: [origin],
    scopes_supported: [...SCOPES],
    bearer_methods_supported: ["header"],
    resource_name: "NortFox",
  };
}

/** The authorization server metadata (RFC 8414, 2), with RFC 9207's mark that each authorization response names the issuer. */
export function authorizationServerMetadata(origin: string): AuthorizationServerMetadata {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}${OAUTH_ENDPOINTS.authorize}`,
    token_endpoint: `${origin}${OAUTH_ENDPOINTS.token}`,
    registration_endpoint: `${origin}${OAUTH_ENDPOINTS.register}`,
    revocation_endpoint: `${origin}${OAUTH_ENDPOINTS.revoke}`,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    authorization_response_iss_parameter_supported: true,
    scopes_supported: [...SCOPES],
  };
}
