// SPDX-License-Identifier: AGPL-3.0-only

// POST /v1/oauth/token (RFC 6749, 3.2; OAuth 2.1; issue 12, OAuth for MCP
// clients 3 and 4), a form, from a public client that names itself with
// client_id and authenticates with nothing else: PKCE binds each code to
// the client that asked for it.
//
// - authorization_code: the code, the redirect URI that the request asked
//   for, port and all, and the PKCE verifier. When the client registered
//   one redirect URI, it may be left out, and stands for that one as
//   registered: a code whose loopback request asked another port is then
//   invalid_grant, as RFC 6749 4.1.3 asks the URI to be the request's. The
//   code must have been issued to that client, for that redirect URI, and
//   for the challenge of that verifier, within its 10 minutes; otherwise
//   invalid_grant, and the code stays as it was. It works once: a used code
//   that comes back with all three while the server keeps it is invalid_grant,
//   and every live token of its family is revoked. The purge deletes a code
//   at its end, used ones too, so one that comes back after that is
//   unknown: invalid_grant, and it revokes nothing.
// - refresh_token: the refresh token, issued to that client. It works once,
//   and gives a new access token and a new refresh token, which lasts 45
//   days from its own issue. scope may narrow the new access token's
//   scopes, never widen them past the refresh token's (invalid_scope). The
//   new refresh token keeps the old one's scopes (RFC 6749, section 6;
//   OAuth 2.1, 4.3.3), so the narrowing holds for that one access token
//   alone. A refresh token that comes back after its
//   use, or after its family was revoked, revokes every live token of its
//   family, answers invalid_grant, and writes the reuse in the person's
//   Kontoaktivitet (OAuth 2.1, 4.3.1; RFC 9700, 4.14.2). Of two refreshes at
//   once with one token, the second waits for the first, and is that reuse.
//
// A good grant answers an access token (nfo_) for one hour, a refresh token
// (nfr_) when the client registered the refresh grant, and the scopes, as
// RFC 6749 5.1 says. The database checks the grant and issues the tokens in
// one step (access.redeem_oauth_code and access.redeem_oauth_refresh_token),
// at READ COMMITTED, which every write runs at, and keeps each token only as
// its hash. The endpoint keeps the tokens only while the consent's membership
// is its person's active one in its company, as the resolver of /mcp asks of
// an access token: in the same transaction it acts as the person, through
// the client, and asks the one membership function. Otherwise it rolls
// back, so a member who is not active (issue 12, "Users in a company" 4) gets
// invalid_grant, and the code or the refresh token stays unused and works
// once the member is active again, while it lasts. A reuse is not rolled
// back: it revokes the family whatever the member's state.
//
// A client_id that names no client is invalid_client, and a client such as
// the MCP SDK's then registers again, after a restore of an older backup,
// say. The purge never sends a client here: it deletes only a client that
// never had a consent, which holds no code and no refresh token, so such a
// client comes back at the authorization endpoint instead, whose answer
// tells its person what to do (authorize.ts). It is 400, as every other
// error: RFC 6749 5.2 allows 401 only to name the HTTP scheme of the client's
// authentication, and a 401 must carry it (RFC 9110, 15.5.2), but a public
// client authenticates with none. The resource, when it is given (RFC 8707),
// must be the install's /mcp. Each error is RFC 6749's JSON (5.2), whose
// description never says which part of a grant was wrong.

import type { Scope } from "@nortfox/contract";
import type { RequestFacts } from "../../api/operation.ts";
import { newToken, tokenHash, tokenKind } from "../../auth/tokens.ts";
import { commit, rollBack, type Database, type Ending, type LookupQueryable, type Queryable } from "../../db/database.ts";
import { addAccountEvent } from "../auth/account-events.ts";
import { resolveActive } from "../memberships/resolve.ts";
import { resourceOf } from "./metadata.ts";
import { isVerifier, s256Challenge } from "./pkce.ts";
import { LIFETIMES, isClientId, isRedirectUri, json, oauthError, scopesOf, type OAuthAnswer, type Params } from "./protocol.ts";

/** What the token endpoint needs: the database, the server's clock, and the issuer, the install's public origin. */
export interface TokenDeps {
  readonly database: Database;
  readonly now: () => Date;
  readonly issuer: string;
}

/** The parameters of the token endpoint, each of which may come once. */
const PARAMETERS = ["grant_type", "code", "redirect_uri", "client_id", "code_verifier", "refresh_token", "scope", "resource"] as const;

/** A registered client, as the token endpoint reads it. */
interface ClientRow {
  readonly id: string;
  readonly client_name: string;
  readonly redirect_uris: string[];
}

/** What a redemption gave (access.redeem_oauth_code, access.redeem_oauth_refresh_token). */
interface Redemption {
  readonly outcome: "issued" | "reused" | "invalid-scope";
  readonly identity_id: string;
  readonly consent_company_id: string;
  readonly membership_id: string;
  readonly scopes: string[];
  readonly refresh_token_id: string | null;
}

const ONE_DAY = 24 * 60 * 60 * 1000;

function invalidGrant(): OAuthAnswer {
  return oauthError(
    "invalid_grant",
    "The grant is not valid: it is unknown, used, past its end or revoked, or it was issued to another client, redirect URI or code_verifier.",
  );
}

function unknownClient(): OAuthAnswer {
  return oauthError("invalid_client", "client_id names no registered client. Register the client again.");
}

/** The answer to a good grant (RFC 6749, 5.1). */
function tokensAnswer(access: string, refresh: string | undefined, scopes: readonly string[]): OAuthAnswer {
  return json(200, {
    access_token: access,
    token_type: "Bearer",
    expires_in: LIFETIMES.accessTokenSeconds,
    ...(refresh === undefined ? {} : { refresh_token: refresh }),
    scope: scopes.join(" "),
  });
}

async function clientOf(tx: Queryable, clientId: string): Promise<ClientRow | undefined> {
  const found = await tx.query<ClientRow>("SELECT id, client_name, redirect_uris FROM access.oauth_clients WHERE client_id = $1", [clientId]);
  return found.rows[0];
}

/** The columns of a redemption that the endpoint reads. */
const REDEMPTION = "outcome, identity_id, consent_company_id, membership_id, scopes, refresh_token_id";

/**
 * Whether the consent of an issued redemption still holds: its membership
 * is its person's active one in its company, by the one membership function,
 * asked as the person through the client.
 */
async function memberIsActive(tx: LookupQueryable, redeemed: Redemption, client: ClientRow): Promise<boolean> {
  await tx.actAs(redeemed.identity_id, "integration", { kind: "mcp-client", id: client.id });
  const membership = await resolveActive(tx, redeemed.consent_company_id);
  return membership?.membershipId === redeemed.membership_id;
}

/** The new tokens of a redemption, with their ends from `at`. */
function newTokens(at: Date): { readonly access: string; readonly refresh: string; readonly values: readonly unknown[] } {
  const access = newToken("mcpAccess");
  const refresh = newToken("mcpRefresh");
  const accessEnd = new Date(at.getTime() + LIFETIMES.accessTokenSeconds * 1000);
  const refreshEnd = new Date(at.getTime() + LIFETIMES.refreshTokenDays * ONE_DAY);
  return { access, refresh, values: [tokenHash(access), tokenHash(refresh), at, accessEnd, refreshEnd] };
}

async function codeGrant(deps: TokenDeps, params: Params, clientId: string): Promise<OAuthAnswer> {
  const code = params.get("code");
  if (code === undefined) {
    return oauthError("invalid_request", "code is required.");
  }
  const verifier = params.get("code_verifier");
  if (verifier === undefined || !isVerifier(verifier)) {
    return oauthError("invalid_request", "code_verifier is required: 43 to 128 unreserved characters (RFC 7636).");
  }
  return deps.database.lookup("rest", async (tx) => {
    const client = await clientOf(tx, clientId);
    if (client === undefined) {
      return commit(unknownClient());
    }
    const [only, ...more] = client.redirect_uris;
    const redirectUri = params.get("redirect_uri") ?? (more.length === 0 ? only : undefined);
    if (redirectUri === undefined) {
      return commit(oauthError("invalid_request", "redirect_uri is required, since the client registered more than one."));
    }
    if (tokenKind(code) !== "oauthCode" || !isRedirectUri(redirectUri)) {
      return commit(invalidGrant());
    }
    const tokens = newTokens(deps.now());
    const found = await tx.query<Redemption>(`SELECT ${REDEMPTION} FROM access.redeem_oauth_code($1, $2, $3, $4, $5, $6, $7, $8, $9)`, [
      tokenHash(code),
      clientId,
      redirectUri,
      s256Challenge(verifier),
      ...tokens.values,
    ]);
    const [redeemed] = found.rows;
    // A used code revoked its family in this transaction, which must commit; any other refusal changed nothing.
    if (redeemed?.outcome !== "issued") {
      return commit(invalidGrant());
    }
    if (!(await memberIsActive(tx, redeemed, client))) {
      return rollBack(invalidGrant());
    }
    return commit(tokensAnswer(tokens.access, redeemed.refresh_token_id === null ? undefined : tokens.refresh, redeemed.scopes));
  });
}

/** What a refresh came to, before the reuse is written in Kontoaktivitet. */
type Refreshed =
  | { readonly kind: "answer"; readonly answer: OAuthAnswer }
  | { readonly kind: "reused"; readonly identityId: string; readonly client: ClientRow; readonly clientId: string };

async function refreshGrant(deps: TokenDeps, params: Params, clientId: string, request: RequestFacts): Promise<OAuthAnswer> {
  const refreshToken = params.get("refresh_token");
  if (refreshToken === undefined) {
    return oauthError("invalid_request", "refresh_token is required.");
  }
  const scope = params.get("scope");
  const wanted: readonly Scope[] | null | undefined = scope === undefined ? null : scopesOf(scope);
  if (wanted === undefined) {
    return oauthError("invalid_scope", "scope must name scopes that NortFox has, in their exact letters, separated by spaces.");
  }
  const refreshed = await deps.database.lookup("rest", async (tx): Promise<Ending<Refreshed>> => {
    const client = await clientOf(tx, clientId);
    if (client === undefined) {
      return commit({ kind: "answer", answer: unknownClient() });
    }
    if (tokenKind(refreshToken) !== "mcpRefresh") {
      return commit({ kind: "answer", answer: invalidGrant() });
    }
    const tokens = newTokens(deps.now());
    const found = await tx.query<Redemption>(
      `SELECT ${REDEMPTION} FROM access.redeem_oauth_refresh_token($1, $2, $3, $4, $5, $6, $7, $8)`,
      [tokenHash(refreshToken), clientId, wanted, ...tokens.values],
    );
    const [redeemed] = found.rows;
    switch (redeemed?.outcome) {
      case "issued":
        if (!(await memberIsActive(tx, redeemed, client))) {
          return rollBack({ kind: "answer", answer: invalidGrant() });
        }
        return commit({ kind: "answer", answer: tokensAnswer(tokens.access, tokens.refresh, redeemed.scopes) });
      case "invalid-scope":
        return commit({ kind: "answer", answer: oauthError("invalid_scope", "scope asks for more than the refresh token holds.") });
      case "reused":
        // The family is revoked in this transaction, which must commit.
        return commit({ kind: "reused", identityId: redeemed.identity_id, client, clientId });
      case undefined:
        return commit({ kind: "answer", answer: invalidGrant() });
    }
  });
  if (refreshed.kind === "answer") {
    return refreshed.answer;
  }
  // The reuse goes to the person's Kontoaktivitet, as the person through the client, as an MCP client acts.
  const { identityId, client } = refreshed;
  await deps.database.write({ actorId: identityId, actorKind: "integration", via: { kind: "mcp-client", id: client.id }, channel: "rest" }, async (tx) => {
    await addAccountEvent(tx, identityId, {
      kind: "refresh-token-reused",
      details: { clientId: refreshed.clientId, clientName: client.client_name, ...(request.ipAddress === undefined ? {} : { ipAddress: request.ipAddress }) },
    });
    return commit(undefined);
  });
  return invalidGrant();
}

/** Takes a client's token request, and answers its tokens or its error. */
export async function token(deps: TokenDeps, params: Params, request: RequestFacts): Promise<OAuthAnswer> {
  const repeated = params.repeated(PARAMETERS);
  if (repeated !== undefined) {
    return oauthError("invalid_request", `${repeated} is given more than once.`);
  }
  const grant = params.get("grant_type");
  if (grant === undefined) {
    return oauthError("invalid_request", "grant_type is required: authorization_code or refresh_token.");
  }
  if (grant !== "authorization_code" && grant !== "refresh_token") {
    return oauthError("unsupported_grant_type", "grant_type must be authorization_code or refresh_token.");
  }
  const clientId = params.get("client_id");
  if (clientId === undefined) {
    return oauthError("invalid_request", "client_id is required: NortFox's MCP clients are public, and name themselves with it.");
  }
  if (!isClientId(clientId)) {
    return unknownClient();
  }
  const resource = params.get("resource");
  if (resource !== undefined && resource !== resourceOf(deps.issuer)) {
    return oauthError("invalid_target", `resource must be ${resourceOf(deps.issuer)}, the one resource of this install.`);
  }
  return grant === "authorization_code" ? codeGrant(deps, params, clientId) : refreshGrant(deps, params, clientId, request);
}
