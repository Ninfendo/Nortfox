// SPDX-License-Identifier: AGPL-3.0-only

// The OIDC sign-in and the OIDC links as a browser goes through them
// (docs/api.md, OIDC): NortFox's start, the test identity provider
// (test/identity-provider.ts), and NortFox's callback, with the login cookie
// that the start binds; and the link, as the web app's page
// /me/oidc/<provider>/callback sends linkOidc the code and the state, with
// the person's session. An answer by form POST, as Apple's, goes to
// NortFox's form route from Apple's own site, with no cookie, and the
// browser then follows its 303 with the login cookie. Every account is made
// up.

import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { codeAndState, type Arrival, type IdpProvider, type TestIdentityProvider } from "./identity-provider.ts";
import { TEST_ORIGIN, cookieHeader, jsonOf, sendAsBrowser, setCookiesOf, signIn, writeAs, type SignInApp, type TestIdentity } from "./sign-in.ts";

/** The login cookie's name. */
const LOGIN_COOKIE = "__Host-nortfox-login";

/** A sign-in's start, as the browser sees it: the answer, the provider's address, and the login cookie the browser then holds. */
export interface StartedOidc {
  readonly response: Response;
  readonly location: string;
  /** The login cookie that the browser holds after the start: the one the answer set, or the one it held. */
  readonly login: string | undefined;
  /** Whether the answer set a login cookie. */
  readonly set: boolean;
}

/** What a browser sends with a top-level navigation of an OIDC sign-in, besides its login cookie. */
export interface NavigatingBrowser {
  /** The device cookie, when the browser sends it: it is SameSite=Strict, so it does not come with a navigation that another site started. */
  readonly device?: string | undefined;
  /** The User-Agent header, made up. */
  readonly userAgent?: string | undefined;
  /** The Sec-Fetch-Site header: where the navigation started. None from a browser that sends no such header. */
  readonly site?: "same-origin" | "same-site" | "cross-site" | "none" | undefined;
}

/** The headers of a top-level navigation: the login cookie, and what the test names of the browser. */
function navigation(login: string | undefined, { device, userAgent, site }: NavigatingBrowser): Record<string, string> {
  return {
    ...cookieHeader({ ...(login === undefined ? {} : { login }), ...(device === undefined ? {} : { device }) }),
    ...(userAgent === undefined ? {} : { "user-agent": userAgent }),
    ...(site === undefined ? {} : { "sec-fetch-site": site }),
  };
}

/** What a sign-in's start takes besides its provider: the login cookie the browser holds, an authorization request's id, the address, and what the browser sends. */
export interface OidcStart extends NavigatingBrowser {
  readonly login?: string | undefined;
  readonly authorizationRequestId?: string;
  readonly ipAddress?: string;
}

/** startOidcLogin, as the web app sends the browser there: a top-level GET, with the login cookie it holds and an authorization request's id, when given. */
export async function startOidc(server: SignInApp, provider: string, options: OidcStart = {}): Promise<StartedOidc> {
  const query = options.authorizationRequestId === undefined ? "" : `?authorizationRequestId=${options.authorizationRequestId}`;
  const response = await server.send(
    `/v1/auth/oidc/${provider}/start${query}`,
    { method: "GET", headers: navigation(options.login, options) },
    options.ipAddress === undefined ? undefined : { incoming: { socket: { remoteAddress: options.ipAddress } } },
  );
  const set = setCookiesOf(response)[LOGIN_COOKIE]?.value;
  return { response, location: response.headers.get("location") ?? "", login: set ?? options.login, set: set !== undefined };
}

/**
 * completeOidcLogin, as the provider sends the browser back: a top-level GET
 * of the address it came back to, with the login cookie. The provider's site
 * started it, so the device cookie, which is SameSite=Strict, comes only when
 * the test names it, as it does after a provider that asked the person
 * nothing.
 */
export function callbackOidc(
  server: SignInApp,
  provider: string,
  search: string,
  login: string | undefined,
  ipAddress?: string,
  browser: NavigatingBrowser = {},
): Promise<Response> {
  return server.send(
    `/v1/auth/oidc/${provider}/callback${search}`,
    { method: "GET", headers: navigation(login, browser) },
    ipAddress === undefined ? undefined : { incoming: { socket: { remoteAddress: ipAddress } } },
  );
}

/** An answer by form POST, as Apple's page posts it to NortFox: from Apple's own site, with no cookie of NortFox's. */
export function postForm(server: SignInApp, path: string, fields: Readonly<Record<string, string>>): Promise<Response> {
  return server.send(path, {
    method: "POST",
    headers: { origin: "https://appleid.apple.com", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });
}

/** The address at NortFox that a provider sent the browser back to, as its path and query: a redirect's, or, for a form, the 303 of NortFox's form route. */
export async function backAt(server: SignInApp, arrival: Arrival): Promise<URL> {
  if (arrival.kind === "redirect") {
    return arrival.url;
  }
  if (arrival.kind === "form") {
    const posted = await postForm(server, new URL(arrival.action).pathname, arrival.fields);
    const location = posted.headers.get("location");
    if (posted.status !== 303 || location === null) {
      throw new Error(`NortFox's form route answered ${String(posted.status)}: ${await posted.text()}`);
    }
    return new URL(location);
  }
  throw new Error(`The provider answered with an error page, ${String(arrival.status)}.`);
}

/**
 * A whole OIDC sign-in of `account` at `provider`: the start, the provider,
 * and the callback, which the same browser sends with its login cookie and
 * without its device cookie. The callback's answer, and the login cookie of
 * the start.
 */
export async function oidcSignIn(
  server: SignInApp,
  idp: TestIdentityProvider,
  provider: IdpProvider,
  account: string,
  options: OidcStart = {},
): Promise<{ readonly answer: Response; readonly login: string | undefined }> {
  const started = await startOidc(server, provider, options);
  if (started.response.status !== 303) {
    throw new Error(`startOidcLogin answered ${String(started.response.status)}: ${await started.response.text()}`);
  }
  const back = await backAt(server, await idp.browse(started.location, account));
  return { answer: await callbackOidc(server, provider, back.search, started.login, options.ipAddress, { userAgent: options.userAgent }), login: started.login };
}

/**
 * Checks that a refused OIDC sign-in sends the browser on as a page can show
 * it: 303 to the login page, or to the consent page of the authorization
 * request `request`, with the refusal's code alone, in Location and as JSON,
 * with no cookie and no cache. The address is written out here, so the test
 * pins its form, which the web app's pages read (issue 117).
 */
export async function expectRefusedTo(answer: Response, code: string, request?: string): Promise<void> {
  const page = request === undefined ? `${TEST_ORIGIN}/login?error=${code}` : `${TEST_ORIGIN}/oauth/authorize?request=${request}&error=${code}`;
  const seen = {
    status: answer.status,
    location: answer.headers.get("location"),
    contentType: answer.headers.get("content-type"),
    cookies: answer.headers.get("set-cookie"),
    cache: answer.headers.get("cache-control"),
    body: await answer.json(),
  };
  expect(seen).toEqual({ status: 303, location: page, contentType: "application/json", cookies: null, cache: "no-store", body: { location: page } });
}

/**
 * Checks that an OIDC sign-in succeeded: 303 to `location`, the start page
 * unless given, in Location and as JSON, with a session cookie. A refusal
 * answers 303 too, to a page that shows it, so the status alone proves
 * nothing. The session.
 */
export async function expectSignedIn(answer: Response, location = `${TEST_ORIGIN}/`): Promise<string> {
  const session = setCookiesOf(answer)["__Host-nortfox-session"]?.value;
  const seen = { status: answer.status, location: answer.headers.get("location"), body: await answer.json(), session };
  expect(seen).toEqual({ status: 303, location, body: { location }, session: expect.stringMatching(/^nfs_/) as unknown });
  return String(session);
}

/** The session of a whole OIDC sign-in of a linked account, after checking that it gave one. */
export async function oidcSession(server: SignInApp, idp: TestIdentityProvider, provider: IdpProvider, account: string): Promise<string> {
  const { answer } = await oidcSignIn(server, idp, provider, account);
  const session = setCookiesOf(answer)["__Host-nortfox-session"]?.value;
  if (answer.status !== 303 || session === undefined) {
    throw new Error(`The OIDC sign-in answered ${String(answer.status)}: ${await answer.text()}`);
  }
  return session;
}

/** startOidcLink, as the web app sends it with the person's session. */
export function startLink(server: SignInApp, session: string, provider: string, key: string = randomUUID()): Promise<Response> {
  return writeAs(server, session, "POST", `/v1/me/oidc/${provider}/start`, undefined, { key });
}

/** linkOidc, as the web app's page sends it. */
export function linkOidcWith(server: SignInApp, session: string, provider: string, body: unknown, key?: string): Promise<Response> {
  return writeAs(server, session, "POST", `/v1/me/oidc/${provider}`, body, key === undefined ? {} : { key });
}

/** unlinkOidc, as the web app sends it. */
export function unlinkOidcWith(server: SignInApp, session: string, provider: string, body: unknown, key?: string): Promise<Response> {
  return writeAs(server, session, "DELETE", `/v1/me/oidc/${provider}`, body, key === undefined ? {} : { key });
}

/** What the web app's page /me/oidc/<provider>/callback sends linkOidc: the provider's code and state, and its issuer when it named itself. */
export interface LinkCode {
  readonly code: string;
  readonly state: string;
  readonly iss?: string;
}

/** What the web app's page sends linkOidc of a link: its code, its state, and its issuer when it came, without the address that startOidcLink gave. */
export function linkFields(link: LinkCode): LinkCode {
  return { code: link.code, state: link.state, ...(link.iss === undefined ? {} : { iss: link.iss }) };
}

/** The provider's code and state of a link of `account`, started with `session`, as the web app's page sends them on: and the address that startOidcLink gave. */
export async function linkCodeOf(
  server: SignInApp,
  idp: TestIdentityProvider,
  session: string,
  provider: IdpProvider,
  account: string,
): Promise<LinkCode & { readonly location: string }> {
  const { location } = await jsonOf<{ location: string }>(await startLink(server, session, provider), 201);
  const back = await backAt(server, await idp.browse(location, account));
  const iss = back.searchParams.get("iss");
  return { ...codeAndState({ kind: "redirect", url: back }, `/me/oidc/${provider}/callback`), ...(iss === null ? {} : { iss }), location };
}

/** Links `account` of `provider` to the person of `session`, with the person's password, after checking that it linked. */
export async function linkAccount(server: SignInApp, idp: TestIdentityProvider, session: string, provider: IdpProvider, account: string, password: string): Promise<void> {
  const code = linkFields(await linkCodeOf(server, idp, session, provider, account));
  const answer = await linkOidcWith(server, session, provider, { ...code, verification: { password } });
  if (answer.status !== 204) {
    throw new Error(`linkOidc answered ${String(answer.status)}: ${await answer.text()}`);
  }
}

/** Reads `path` with the browser's session cookie, from the install's own site. */
export function readAs(server: SignInApp, session: string, path: string): Promise<Response> {
  return sendAsBrowser(server, "GET", path, { cookies: { session } });
}

/** The install's own origin of the sign-in tests, which every redirect back names. */
export { TEST_ORIGIN };

/** What a sign-in's callback takes from the provider: its code, its state and its issuer when it named itself; and the login cookie of the browser that started it. */
export interface OidcLoginArguments {
  readonly code: string;
  readonly state: string;
  readonly iss?: string;
  readonly login: string;
}

/** A new account of test-idp, made up. */
function newAccount(idp: TestIdentityProvider): string {
  return idp.addAccount("test-idp", { id: `account-${randomUUID()}`, email: `${randomUUID().slice(0, 8)}@example.org` }).id;
}

/** A session of `person`, signed in with the password and a TOTP code of a minute after the last. */
async function sessionOf(server: SignInApp, person: TestIdentity): Promise<string> {
  server.clock.advance(60_000);
  return (await signIn(server, person)).session;
}

/** Links a new account of test-idp to `person`, in a session of theirs, as the app does: the provider's id. */
export async function oidcLinkedOf(server: SignInApp, idp: TestIdentityProvider, person: TestIdentity): Promise<string> {
  await linkAccount(server, idp, await sessionOf(server, person), "test-idp", newAccount(idp), person.password);
  return "test-idp";
}

/** The provider's code and state of a link of a new account of test-idp, started with startOidcLink in `session`, or in a new session of `person`, as the app does. */
export async function oidcLinkOf(server: SignInApp, idp: TestIdentityProvider, person: TestIdentity, session?: string): Promise<LinkCode> {
  const code = linkFields(await linkCodeOf(server, idp, session ?? (await sessionOf(server, person)), "test-idp", newAccount(idp)));
  return code;
}

/** The provider's code and state of a sign-in of `person` with a new account of test-idp, linked first, that startOidcLogin started as the app does, and the login cookie of its browser. */
export async function oidcLoginOf(server: SignInApp, idp: TestIdentityProvider, person: TestIdentity): Promise<OidcLoginArguments> {
  const account = newAccount(idp);
  await linkAccount(server, idp, await sessionOf(server, person), "test-idp", account, person.password);
  const started = await startOidc(server, "test-idp");
  const back = await backAt(server, await idp.browse(started.location, account));
  const { code, state } = codeAndState({ kind: "redirect", url: back }, "/v1/auth/oidc/test-idp/callback");
  const iss = back.searchParams.get("iss");
  return { code, state, ...(iss === null ? {} : { iss }), login: String(started.login) };
}
