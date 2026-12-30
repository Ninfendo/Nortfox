// SPDX-License-Identifier: AGPL-3.0-only

// The OIDC sign-in (issue 12, The login identity 2; plan 2.17; I6, I19 to
// I21), through the install's OIDC providers (oidc.ts). Both operations are
// a browser's top-level navigations, so neither answers a refusal by a rule
// with problem details, which the browser would show as they are (issue
// 117): each such refusal answers 303 to a page of the web app that shows
// it, with the refusal's code alone in the parameter error
// (OIDC_LOGIN_REFUSALS). A field problem of the address, 403, 429, 500 and
// 503 come from no rule, so they stay problem details. The page is the
// consent page of the client's authorization request,
// <origin>/oauth/authorize?request=<id>&error=<code>, when the login
// request that completeOidcLogin used kept such a request, and it still
// lives and is bound to the browser's login cookie; and the login page,
// <origin>/login?error=<code>, otherwise. The server builds the address from
// its public origin: nothing of the query chooses the page, and no detail,
// state, provider's code or account's data goes in it. A refusal sets no
// cookie, and writes what it wrote as a 422: nothing, but the use of a login
// request that completeOidcLogin found. A provider that the install does not
// set up gets oidc-not-configured, on the login page, and nothing is
// written. The established system has no OIDC sign-in, so this is NortFox's
// own.
//
// - startOidcLogin keeps a login request in access.oidc_requests for 10
//   minutes, bound to the browser's login cookie, with its state (nff_,
//   kept as its hash), its nonce, and its PKCE verifier sealed under the
//   install key, and answers 303 to the provider. At a client's
//   authorization step the page passes the id of the request, nfq_ of an
//   MCP client or nfw_ of a compatible one (the owner's choice B of
//   2026-12-01): while that request lives and is bound to the browser's login
//   cookie, the start keeps that cookie instead of making a new one, and the
//   login request keeps the request's row id and that id, sealed as the
//   verifier is. Otherwise a new login cookie binds the request. Either way
//   the answer sets the cookie for 10 minutes, so a kept one lasts as long as
//   the login request too. It also keeps the hash of the browser's device
//   token, for the return (below).
// - completeOidcLogin, where the provider brings the browser back, reads the
//   login cookie and the state, and uses the login request once: the one of
//   this provider, bound to this cookie, before its end. Any other, a link
//   request among them, gets sign-in-failed, as does a browser with no
//   login cookie (RFC 6749 10.12; RFC 9700 4.7). Then, with no transaction
//   open, the code is exchanged at the provider and the ID token checked
//   (oidc.ts): an error of the provider in place of a code, a code it
//   refuses and an ID token that fails a check get sign-in-failed too. In
//   one transaction, the active identity that linked the account, by the
//   provider, the subject and Microsoft's tenant, never by an e-mail address
//   or a label, gets the session with the method oidc and no second step,
//   with its cookie and a sign-in in Kontoaktivitet that names the
//   provider and the link's label. An account that no active identity has
//   linked gets oidc-account-not-linked, and is written nowhere. The
//   answer is 303 to the authorization request's consent page,
//   <origin>/oauth/authorize?request=<id>, an address the server builds
//   itself, while the request whose id the start kept lives and is bound to
//   the login cookie; to <origin>/ otherwise.
//
// The device of the sign-in (issue 247, points 3 to 5). The device cookie is
// SameSite=Strict, so it comes with the start, which a page of the install
// opens, and not with the return, after the person pressed something at the
// provider. So the start keeps the hash of the token, and the return reads it
// there: the sign-in is on that device, whoever its token was given to, in a
// row of the person's own, and sets no cookie. No time of a code moves. When
// the start kept none, the browser held none then, and the sign-in is on:
//
// - the device whose cookie the return itself shows, as after a provider that
//   asked nothing;
// - else the device whose cookie another sign-in in the browser has set since,
//   such as one in another tab. The return does not show that cookie, and
//   would set one over it. So that sign-in kept its hash in this browser's
//   login requests, by the login cookie (openSession, sign-in.ts), and the
//   return reads it once more in the sign-in's own transaction, also when it
//   came during the exchange. The two take turns at the requests' rows;
// - else a new one, whose cookie the return sets.
//
// Two limits:
//
// - Another site's link can open the start too. The browser then holds back
//   its device cookie, and only Sec-Fetch-Site says so. The start keeps the
//   hash of a token that it throws away: the sign-in is on a new device, and
//   the return never sets a cookie over one that the browser may hold. In a
//   browser that really holds none, nobody has that device's token, so the
//   person's next sign-in there is on a new device again.
// - Two requests of one browser that are under way at the same moment can
//   still miss each other: a sign-in in another tab that was sent before the
//   start's answer came, and so has no login cookie to tell by, and one whose
//   answer and the return's reach the browser in another order than the
//   server gave them. Each then sets a cookie, and the last one stays. The
//   cost is one code more.
//
// A sign-in at a client's authorization step names the client as its
// application while the request that the login request keeps lives and the
// login cookie is bound to it (signInApplication, account-events.ts).

import { completeOidcLogin, startOidcLogin, type OidcLoginRefusal } from "@nortfox/contract";
import { calculatePKCECodeChallenge, randomNonce, randomPKCECodeVerifier } from "openid-client";
import { handleNone, ok, type Answer, type NoneCall, type RuleRefusal } from "../../api/operation.ts";
import type { CookieEffect } from "../../auth/cookies.ts";
import type { InstallKey } from "../../auth/install-key.ts";
import { open, seal } from "../../auth/secret-box.ts";
import { newToken, tokenHash, tokenKind } from "../../auth/tokens.ts";
import { commit, rollBack, type Ending, type Queryable } from "../../db/database.ts";
import { NONE_SERVED, addSignIn, servedRequest, signInApplication, signInDetails, type ServedRow } from "./account-events.ts";
import { redirectUriOf } from "./oidc.ts";
import { deviceHashOf, openSession, signedInCookies, type OpenedSession } from "./sign-in.ts";
import { message } from "@nortfox/i18n";

/** A request to a provider works this long: as long as the login cookie (auth/cookies.ts). */
export const OIDC_REQUEST_MS = 10 * 60 * 1000;

/** The refusal of every OIDC link operation for a provider that the install does not set up; a sign-in sends its code to the login page. */
export const OIDC_NOT_CONFIGURED: RuleRefusal = {
  code: "oidc-not-configured",
  detail: message("problem.oidc-not-configured"),
};

/** The web app's login page, which shows a refused sign-in by its code. */
const LOGIN_PAGE = "/login";

/** The web app's consent page of a client's authorization request. */
const CONSENT_PAGE = "/oauth/authorize";

/**
 * A refused sign-in's answer: 303 to the page that shows it, with the code
 * alone. The consent page of `authorizationRequest`, the id that the
 * login request kept, while that request lives and the login cookie is bound
 * to it; the login page otherwise. No cookie is set.
 */
function refusedTo(publicOrigin: string, code: OidcLoginRefusal, authorizationRequest?: string): Answer<{ readonly location: string }> {
  const query = new URLSearchParams(authorizationRequest === undefined ? { error: code } : { request: authorizationRequest, error: code });
  return ok({ location: `${publicOrigin}${authorizationRequest === undefined ? LOGIN_PAGE : CONSENT_PAGE}?${query.toString()}` });
}

/** The context a sealed value of a request is sealed for: the request's state, by its hash, and what it is. */
export function requestContext(stateHash: Buffer, what: "verifier" | "authorization-request"): string[] {
  return ["oidc-request", stateHash.toString("hex"), what];
}

/** Seals a value of a request to a provider under the install key, for that request alone. */
export function sealForRequest(installKey: InstallKey, stateHash: Buffer, what: "verifier" | "authorization-request", value: string): Buffer {
  return seal(installKey, "provider-secret v1", Buffer.from(value, "ascii"), requestContext(stateHash, what));
}

/**
 * Opens a sealed value of a request. One that does not open with the
 * install key is the server's fault, not the person's: the error names the
 * key ids, never the value, and the answer is 500.
 */
export function openForRequest(installKey: InstallKey, stateHash: Buffer, what: "verifier" | "authorization-request", sealed: Buffer): string {
  const opened = open(installKey, "provider-secret v1", sealed, requestContext(stateHash, what));
  if (opened === undefined) {
    throw new Error(
      `A sealed value of an OIDC request does not open with the install secret of key id ${String(installKey.keyId)}. Its sealed form names key id ${String(sealed[1])}.`,
    );
  }
  return opened.toString("ascii");
}

/** A new request's state, nonce and PKCE verifier, with the verifier's challenge. */
export async function newRequestChecks(): Promise<{ readonly state: string; readonly nonce: string; readonly codeVerifier: string; readonly codeChallenge: string }> {
  const codeVerifier = randomPKCECodeVerifier();
  return { state: newToken("oidcState"), nonce: randomNonce(), codeVerifier, codeChallenge: await calculatePKCECodeChallenge(codeVerifier) };
}

export const startOidcLoginHandler = handleNone(startOidcLogin, async (call, { params, query }): Promise<Answer<{ readonly location: string }>> => {
  const { database, channel, request, services } = call;
  const provider = params.provider;
  if (services.oidc.info(provider) === undefined) {
    // No login request is kept, so the server knows no authorization request of this browser: the query's id chooses no page.
    return refusedTo(services.publicOrigin, "oidc-not-configured");
  }
  const checks = await newRequestChecks();
  const location = await services.oidc.authorizationUrl(provider, "login", {
    redirectUri: redirectUriOf(services.publicOrigin, provider, "login"),
    state: checks.state,
    nonce: checks.nonce,
    codeChallenge: checks.codeChallenge,
  });
  const at = call.now();
  const stateHash = tokenHash(checks.state);
  // For the return, which the device cookie does not follow: its hash, or, when another site opened the start, a hash that no browser's token has.
  const deviceHash = deviceHashOf(request.device) ?? (request.crossSite === true ? tokenHash(newToken("device")) : undefined);
  const held = request.login !== undefined && tokenKind(request.login) === "login" ? request.login : undefined;
  const effects: CookieEffect[] = await database.write({ channel }, async (tx) => {
    // The request's own cookie, when the browser holds the one that the authorization request is bound to; a new one otherwise.
    const served = held === undefined ? NONE_SERVED : await servedRequest(tx, { ...request, login: held }, query.authorizationRequestId, at);
    // A request that lives names its client.
    const kept = served.application.kind === "web" ? undefined : query.authorizationRequestId;
    const binding = kept === undefined || held === undefined ? newToken("login") : held;
    await tx.query("SELECT access.open_oidc_login($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)", [
      stateHash,
      checks.nonce,
      sealForRequest(services.installKey, stateHash, "verifier", checks.codeVerifier),
      provider,
      tokenHash(binding),
      served.oauth_request_id,
      kept === undefined ? null : sealForRequest(services.installKey, stateHash, "authorization-request", kept),
      at,
      new Date(at.getTime() + OIDC_REQUEST_MS),
      served.compatible_request_id,
      deviceHash ?? null,
    ]);
    // The cookie, kept or new, is set for the login request's 10 minutes: a kept one may be near the end of the authorization step's.
    return commit([{ kind: "set-login", token: binding }]);
  });
  return ok({ location }, effects);
});

/** A login request that completeOidcLogin used, as access.use_oidc_login gives it. */
interface UsedRequest extends ServedRow {
  readonly request_id: string;
  readonly nonce: string;
  readonly code_verifier: Buffer;
  /** The id of the authorization request that the sign-in serves, an MCP client's or a compatible client's, sealed. */
  readonly oauth_request_token: Buffer | null;
  /** The hash of the device token that the browser held at the start or has got since, or null when it has had none. */
  readonly device_hash: Buffer | null;
}

/** What the transaction of a sign-in gave: the session on its device; an account that no active identity has linked; or no session, as for an identity that a deletion holds. */
type SignedIn = OpenedSession | "not-linked" | "failed";

export const completeOidcLoginHandler = handleNone(completeOidcLogin, async (call, { params, query }): Promise<Answer<{ readonly location: string }>> => {
  const { database, channel, request, services } = call;
  const provider = params.provider;
  if (services.oidc.info(provider) === undefined) {
    return refusedTo(services.publicOrigin, "oidc-not-configured");
  }
  const login = request.login;
  if (login === undefined) {
    return refusedTo(services.publicOrigin, "sign-in-failed");
  }
  const at = call.now();
  const stateHash = tokenHash(query.state);
  const used = await database.write({ channel }, async (tx): Promise<Ending<UsedRequest | undefined>> => {
    const found = await tx.query<UsedRequest>(
      "SELECT request_id, nonce, code_verifier, oauth_request_id, compatible_request_id, oauth_request_token, device_hash FROM access.use_oidc_login($1, $2, $3, $4)",
      [stateHash, tokenHash(login), provider, at],
    );
    return commit(found.rows[0]);
  });
  if (used === undefined) {
    return refusedTo(services.publicOrigin, "sign-in-failed");
  }
  // The request that the start kept, while it lives and this browser's login cookie is bound to it: its consent page shows a refusal too.
  const authorizationRequest =
    used.oauth_request_token === null ? undefined : openForRequest(services.installKey, stateHash, "authorization-request", used.oauth_request_token);
  const account = await services.oidc.exchange(provider, "login", redirectUriOf(services.publicOrigin, provider, "login"), query, {
    state: query.state,
    nonce: used.nonce,
    codeVerifier: openForRequest(services.installKey, stateHash, "verifier", used.code_verifier),
  });
  if (account === undefined) {
    return refusedTo(services.publicOrigin, "sign-in-failed", authorizationRequest);
  }
  const signedIn = await signInAs(call, provider, account, { ...used, login }, at);
  if (signedIn === "not-linked") {
    return refusedTo(services.publicOrigin, "oidc-account-not-linked", authorizationRequest);
  }
  if (signedIn === "failed") {
    return refusedTo(services.publicOrigin, "sign-in-failed", authorizationRequest);
  }
  const location = authorizationRequest === undefined ? `${services.publicOrigin}/` : `${services.publicOrigin}${CONSENT_PAGE}?request=${authorizationRequest}`;
  return ok({ location }, signedInCookies(signedIn));
});

/**
 * The hash of the device cookie that another sign-in in the browser has set
 * since the start, or undefined when none has. The browser's login requests
 * are held until the transaction ends: a sign-in that sets a cookie at the
 * same moment has either kept its hash there, or waits until this one is done.
 */
async function deviceSince(tx: Queryable, used: { readonly request_id: string; readonly login: string }, at: Date): Promise<Buffer | undefined> {
  const found = await tx.query<{ device_hash: Buffer | null }>("SELECT device_hash FROM access.hold_oidc_device($1, $2, $3)", [tokenHash(used.login), used.request_id, at]);
  return found.rows[0]?.device_hash ?? undefined;
}

/**
 * The sign-in of the active identity that linked `account`, in one
 * transaction: the identity, held, opens its session with the method oidc
 * and no second step, on its device (the header, above), and its
 * Kontoaktivitet gets the sign-in, with the provider and the link's label.
 */
function signInAs(
  call: NoneCall,
  provider: string,
  account: { readonly subject: string; readonly tid: string | null },
  used: UsedRequest & { readonly login: string },
  at: Date,
): Promise<SignedIn> {
  const { request } = call;
  return call.database.lookup(call.channel, async (tx): Promise<Ending<SignedIn>> => {
    const found = await tx.query<{ identity_id: string; account_label: string }>("SELECT identity_id, account_label FROM access.oidc_login_identity($1, $2, $3)", [
      provider,
      account.tid,
      account.subject,
    ]);
    const [linked] = found.rows;
    if (linked === undefined) {
      return rollBack("not-linked");
    }
    // The identity is held, active, since the lookup found it.
    await tx.actAs(linked.identity_id, "user");
    const keptDevice = used.device_hash ?? deviceHashOf(request.device) ?? (await deviceSince(tx, used, at));
    const session = await openSession(tx, { identityId: linked.identity_id, method: "oidc", secondStep: null, keptDevice, request }, at);
    if (session === undefined) {
      return rollBack("failed");
    }
    const application = await signInApplication(tx, request, used, at);
    await addSignIn(tx, linked.identity_id, session, { ...signInDetails("oidc", undefined, request, "succeeded", application), provider, accountLabel: linked.account_label });
    return commit(session);
  });
}
