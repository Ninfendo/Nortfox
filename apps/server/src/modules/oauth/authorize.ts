// SPDX-License-Identifier: AGPL-3.0-only

// GET /v1/oauth/authorize: where an MCP client sends its person's browser
// (RFC 6749, 4.1.1; OAuth 2.1; issue 12, OAuth for MCP clients 3). The
// query names the client, its redirect URI, the response type code, the
// PKCE challenge with the method S256, both required, a state that goes
// back to the client, the scopes asked, and the resource, which must be the
// install's /mcp when it is given (RFC 8707).
//
// The redirect URI must be one of the client's: the same, character for
// character, or for a loopback redirect URI the same but for the port, which
// may be any or none (RFC 8252, 7.3; OAuth 2.1). The request keeps the URI
// it asked for, port and all, and its code is bound to that URI. It may be
// left out when the client registered one.
//
// The endpoint answers every fault with 400 itself, OAuth's JSON, and sends
// the browser nowhere. Anyone may register a client with any redirect URI,
// so a faulty request on purpose would otherwise make a link to the
// install's own endpoint send a browser to any site, before anyone signed
// in (RFC 9700, 4.11.2; OAuth 2.1, 7.12.2). Only the person's step, after
// sign-in, sends the browser back to the client. The faults:
// invalid_request for an unknown client_id (whose description tells the
// person to remove the client's saved login and connect again, since the
// client never sees it), a redirect URI that is not the client's, none when
// the client registered more than one, a missing or malformed parameter, a
// parameter sent twice, no challenge, or a method other than S256;
// unsupported_response_type; invalid_scope for a scope that NortFox does
// not have; invalid_target for another resource.
//
// A good request is stored for 10 minutes as a request token's hash (nfq_),
// and stamps its client's last request, so the purge keeps the client for
// 30 days after it (access.open_oauth_request). It is bound to a new login
// cookie (nfl_, auth/cookies.ts), and the browser goes
// to the web app's page /oauth/authorize?request=<token>, which takes the
// person's step through the three operations of the authorization step.
// Only the browser that started the request carries its cookie. A request
// that names no scope asks for every scope (choice 15). The scopes keep
// SCOPES's order, each once. Nothing is stored for a request that is
// refused.

import { SCOPES, type Scope } from "@nortfox/contract";
import { newToken, tokenHash } from "../../auth/tokens.ts";
import { commit, rollBack, type Database } from "../../db/database.ts";
import { resourceOf } from "./metadata.ts";
import { isChallenge } from "./pkce.ts";
import { LIFETIMES, isClientId, isRedirectUri, isState, oauthError, redirect, redirectUriMatches, scopesOf, type OAuthAnswer, type Params } from "./protocol.ts";

/** What the authorization endpoint needs: the database, the server's clock, and the issuer, the install's public origin. */
export interface AuthorizeDeps {
  readonly database: Database;
  readonly now: () => Date;
  readonly issuer: string;
}

/** The parameters that name the client and where its browser goes back. */
const OWN = ["client_id", "redirect_uri"] as const;

/** The other parameters of a request. */
const OTHERS = ["response_type", "code_challenge", "code_challenge_method", "scope", "state", "resource"] as const;

/** A request as the endpoint stores it. */
interface AuthorizationRequest {
  readonly scopes: readonly Scope[];
  readonly challenge: string;
  readonly state: string | undefined;
  readonly resource: string | undefined;
}

type Checked = { readonly ok: true; readonly request: AuthorizationRequest } | { readonly ok: false; readonly fault: OAuthAnswer };

function fault(error: string, description: string): Checked {
  return { ok: false, fault: oauthError(error, description) };
}

/**
 * The answer to a client that the endpoint does not know. It goes to the
 * person's browser, never to the client, so it tells the person how to go
 * on: a client keeps its registration, and registers again only when its
 * saved login is gone.
 */
function unknownClient(): OAuthAnswer {
  return oauthError(
    "invalid_request",
    "client_id names no registered client. Remove the MCP client's saved login for this server, and connect again: the client then registers again.",
  );
}

/** The request's parameters past the client and its redirect URI, or the answer to its fault. */
function requestOf(params: Params, issuer: string): Checked {
  const repeated = params.repeated(OTHERS);
  if (repeated !== undefined) {
    return fault("invalid_request", `${repeated} is given more than once.`);
  }
  const responseType = params.get("response_type");
  if (responseType === undefined) {
    return fault("invalid_request", "response_type is required, and is code.");
  }
  if (responseType !== "code") {
    return fault("unsupported_response_type", "NortFox gives a code only: response_type must be code.");
  }
  const challenge = params.get("code_challenge");
  if (challenge === undefined) {
    return fault("invalid_request", "code_challenge is required: PKCE with the method S256.");
  }
  if (params.get("code_challenge_method") !== "S256") {
    return fault("invalid_request", "code_challenge_method is required, and is S256.");
  }
  if (!isChallenge(challenge)) {
    return fault("invalid_request", "code_challenge must be BASE64URL(SHA256(code_verifier)) without padding: 43 characters.");
  }
  const state = params.get("state");
  if (state !== undefined && !isState(state)) {
    return fault("invalid_request", "state must be 1 to 1000 visible ASCII characters or spaces.");
  }
  const scope = params.get("scope");
  const scopes = scope === undefined ? [...SCOPES] : scopesOf(scope);
  if (scopes === undefined) {
    return fault("invalid_scope", "scope must name scopes that NortFox has, in their exact letters, separated by spaces.");
  }
  const resource = params.get("resource");
  if (resource !== undefined && resource !== resourceOf(issuer)) {
    return fault("invalid_target", `resource must be ${resourceOf(issuer)}, the one resource of this install.`);
  }
  return { ok: true, request: { scopes, challenge, state, resource } };
}

/** Takes a browser's authorization request, and answers where the browser goes next. */
export async function authorize(deps: AuthorizeDeps, params: Params): Promise<OAuthAnswer> {
  const repeated = params.repeated(OWN);
  if (repeated !== undefined) {
    return oauthError("invalid_request", `${repeated} is given more than once.`);
  }
  const clientId = params.get("client_id");
  if (clientId === undefined || !isClientId(clientId)) {
    return unknownClient();
  }
  return deps.database.write({ channel: "rest" }, async (tx) => {
    const found = await tx.query<{ id: string; redirect_uris: string[] }>("SELECT id, redirect_uris FROM access.oauth_clients WHERE client_id = $1", [clientId]);
    const [client] = found.rows;
    if (client === undefined) {
      return rollBack(unknownClient());
    }
    const asked = params.get("redirect_uri");
    const [only, ...more] = client.redirect_uris;
    const redirectUri = asked ?? (more.length === 0 ? only : undefined);
    if (redirectUri === undefined) {
      return rollBack(oauthError("invalid_request", "redirect_uri is required, since the client registered more than one."));
    }
    if (!isRedirectUri(redirectUri) || !client.redirect_uris.some((registered) => redirectUriMatches(registered, redirectUri))) {
      return rollBack(oauthError("invalid_request", "redirect_uri is not one of the redirect URIs that the client registered."));
    }
    const checked = requestOf(params, deps.issuer);
    if (!checked.ok) {
      return rollBack(checked.fault);
    }
    const { scopes, challenge, state, resource } = checked.request;
    const request = newToken("oauthRequest");
    const binding = newToken("login");
    const at = deps.now();
    const opened = await tx.query<{ id: string | null }>("SELECT access.open_oauth_request($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) AS id", [
      tokenHash(request),
      client.id,
      redirectUri,
      scopes,
      challenge,
      state ?? null,
      resource ?? null,
      tokenHash(binding),
      at,
      new Date(at.getTime() + LIFETIMES.requestMinutes * 60_000),
    ]);
    // The purge may have deleted the client since it was read: then the database finds no client and opens no request.
    if (opened.rows[0]?.id === null) {
      return rollBack(unknownClient());
    }
    return commit(redirect(`${deps.issuer}/oauth/authorize?request=${request}`, [{ kind: "set-login", token: binding }]));
  });
}
