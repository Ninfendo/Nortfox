// SPDX-License-Identifier: AGPL-3.0-only

// GET /oauth-v1/auth: where a program written for the established system
// sends a person's browser to log in (slice 2e, Authorization; plan 2.13;
// RFC 6749, 4.1.1). The query names the client, the response type code, a
// state that goes back to the program as it came, and the scopes asked, each
// one that the client is registered for. It may name the client's redirect
// URI, which must be the registered one character for character,
// access_type=offline, account_type=service, which asks for the company's
// service account of a client that allows them, and a PKCE challenge, which
// must have the method S256 and which a client that requires PKCE must send
// (RFC 7636).
//
// The step checks a request in a fixed order, and its first fault is the
// answer: 400 with a fixed text in the browser, which goes nowhere, since
// anyone who registers a client could otherwise make the install's own link
// send a browser to any address before anyone signed in (RFC 9700, 4.11.2;
// D20). A text is the established one where that is known, and NortFox's own
// otherwise (refusals.ts). It repeats nothing of the request, so a link to
// the install shows no words of whoever wrote it. A redirect URI that
// differs gets the established JSON.
//
// - A code sent here, and not to the token step, gets a bare 403 before any
//   other check, and so does any POST (mount.ts).
// - A parameter sent twice is refused before any value is read, so no value
//   is checked while another is used (RFC 6749, 3.1). Only state may come
//   more than once, and its last value counts, as a name of /3's query does
//   (D22).
// - A parameter with no value counts as one that was not sent (RFC 6749,
//   3.1).
// - account_type=service is refused for a client that does not allow
//   service accounts (D53). Who may activate one is judged at the approval,
//   in the company that the person picks (modules/oauth/
//   authorization-step.ts).
//
// A good request is stored for 10 minutes as a request token's hash (nfw_),
// bound to a new login cookie (nfl_, auth/cookies.ts), and the browser goes
// to the web app's page /oauth/authorize?request=<token>, as for an MCP
// client (modules/oauth/authorize.ts). One login cookie serves a browser, so
// a later request there takes the place of an earlier one. The request keeps
// the scopes in the order asked, each once, whether it is for a service
// account, and whether the program named its redirect URI, which the token
// step then wants again (RFC 6749, 4.1.3).
// Nothing is stored for a request that is refused.

import { setCookieHeader } from "../../../auth/cookies.ts";
import { newToken, tokenHash } from "../../../auth/tokens.ts";
import { commit, rollBack, type Database } from "../../../db/database.ts";
import { isChallenge } from "../../oauth/pkce.ts";
import { LIFETIMES } from "../../oauth/protocol.ts";
import { sentParameters, type SentParameters, type SentValue } from "./query.ts";
import { REDIRECT_URI_MISMATCH, REFUSALS, type RefusalText } from "./refusals.ts";

/** The path of the authorization step, as the established system has it. */
export const AUTHORIZATION_PATH = "/oauth-v1/auth";

/** What the step needs: the database, the server's clock, and the install's public origin, whose page the browser goes to. */
export interface AuthorizationDeps {
  readonly database: Database;
  readonly now: () => Date;
  readonly publicOrigin: string;
}

/** A client id in its form: nfg_ and 8 letters and digits (auth/client-credentials.ts). */
const CLIENT_ID = /^nfg_[A-Za-z0-9]{8}$/;

/** A live client, as access.compatible_client_by_id gives it. */
interface LiveClient {
  readonly id: string;
  readonly redirect_uri: string;
  readonly scopes: readonly string[];
  readonly pkce_required: boolean;
  readonly service_accounts_allowed: boolean;
}

/** The one account type that a request may name: the client's service account in a company. */
const SERVICE = "service";

/** What a good request asks for, past its client. */
interface Asked {
  /** The redirect URI that the program sent, or null when it sent none. */
  readonly redirectUri: string | null;
  readonly state: string;
  readonly scopes: readonly string[];
  /** The account that the program asks for, or null for the person's own login. */
  readonly accountType: typeof SERVICE | null;
  readonly challenge: string | null;
}

/** A value that a check gives, or the answer to the request's fault. */
type Checked<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly refusal: Response };

function passes<T>(value: T): Checked<T> {
  return { ok: true, value };
}

/** 400 with a fixed text, which the browser shows. */
function shown(text: RefusalText): Response {
  return new Response(text, { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

function refuses(text: RefusalText): { readonly ok: false; readonly refusal: Response } {
  return { ok: false, refusal: shown(text) };
}

/** The answer to a client id that names no live client. */
function unknownClient(): Response {
  return shown(REFUSALS.unknownClient);
}

/** 403 with no body: a code sent to this step, and any POST to it. */
export function bareForbidden(): Response {
  return new Response(null, { status: 403 });
}

/** The value that counts, its last: undefined when the parameter was not sent, or was sent with no value. */
function valueOf(sent: SentParameters, name: string): SentValue | undefined {
  const value = sent.get(name)?.at(-1);
  return value === "" ? undefined : value;
}

/** The redirect URI that the program sent, which must be the registered one, or null when it sent none. */
function redirectUriOf(sent: SentParameters, client: LiveClient): Checked<string | null> {
  const asked = valueOf(sent, "redirect_uri");
  if (asked === undefined) {
    return passes(null);
  }
  if (asked !== client.redirect_uri) {
    return { ok: false, refusal: new Response(REDIRECT_URI_MISMATCH, { status: 400, headers: { "Content-Type": "application/json" } }) };
  }
  return passes(asked);
}

/** The state, after the response type, which must be code. */
function stateOf(sent: SentParameters): Checked<string> {
  const responseType = valueOf(sent, "response_type");
  if (responseType === undefined) {
    return refuses(REFUSALS.responseTypeMissing);
  }
  if (responseType === "token") {
    return refuses(REFUSALS.implicitGrant);
  }
  if (responseType !== "code") {
    return refuses(REFUSALS.responseTypeOther);
  }
  const state = valueOf(sent, "state");
  if (state === undefined) {
    return refuses(REFUSALS.stateMissing);
  }
  return state === null ? refuses(REFUSALS.stateNoText) : passes(state);
}

/** The scopes asked, in their order and each once: every one must be registered for the client. */
function scopesOf(sent: SentParameters, client: LiveClient): Checked<readonly string[]> {
  const scope = valueOf(sent, "scope");
  if (scope === null) {
    return refuses(REFUSALS.scopeUnsupported);
  }
  const scopes = [...new Set(scope?.split(" ").filter((name) => name !== ""))];
  if (scopes.length === 0) {
    return refuses(REFUSALS.scopeMissing);
  }
  return scopes.every((name) => client.scopes.includes(name)) ? passes(scopes) : refuses(REFUSALS.scopeUnsupported);
}

/** The account type, after the access type, which must be offline when it is sent: null when none was sent, and service only for a client that allows it. */
function accountTypeOf(sent: SentParameters, client: LiveClient): Checked<typeof SERVICE | null> {
  const accessType = valueOf(sent, "access_type");
  if (accessType !== undefined && accessType !== "offline") {
    return refuses(REFUSALS.accessTypeOther);
  }
  const accountType = valueOf(sent, "account_type");
  if (accountType === undefined) {
    return passes(null);
  }
  if (accountType !== SERVICE) {
    return refuses(REFUSALS.accountTypeOther);
  }
  return client.service_accounts_allowed ? passes(SERVICE) : refuses(REFUSALS.serviceAccountNotAllowed);
}

/** The PKCE challenge, or null when the program sent none and its client requires none. */
function challengeOf(sent: SentParameters, client: LiveClient): Checked<string | null> {
  const challenge = valueOf(sent, "code_challenge");
  const method = valueOf(sent, "code_challenge_method");
  if (challenge === undefined) {
    return client.pkce_required || method !== undefined ? refuses(REFUSALS.challengeMissing) : passes(null);
  }
  if (method !== "S256") {
    return refuses(REFUSALS.challengeMethod);
  }
  if (challenge === null || !isChallenge(challenge)) {
    return refuses(REFUSALS.challengeForm);
  }
  return passes(challenge);
}

/** What the request asks of a live client, or the answer to its first fault, in the step's order. */
function askedOf(sent: SentParameters, client: LiveClient): Checked<Asked> {
  const redirectUri = redirectUriOf(sent, client);
  if (!redirectUri.ok) {
    return redirectUri;
  }
  const state = stateOf(sent);
  if (!state.ok) {
    return state;
  }
  const scopes = scopesOf(sent, client);
  if (!scopes.ok) {
    return scopes;
  }
  const accountType = accountTypeOf(sent, client);
  if (!accountType.ok) {
    return accountType;
  }
  const challenge = challengeOf(sent, client);
  if (!challenge.ok) {
    return challenge;
  }
  return passes({ redirectUri: redirectUri.value, state: state.value, scopes: scopes.value, accountType: accountType.value, challenge: challenge.value });
}

/** Takes a browser's authorization request, and answers where the browser goes next, or what it shows. */
export async function authorizeCompatible(deps: AuthorizationDeps, url: URL): Promise<Response> {
  const sent = sentParameters(url);
  if (sent.has("code")) {
    return bareForbidden();
  }
  if ([...sent].some(([name, values]) => name !== "state" && values.length > 1)) {
    return shown(REFUSALS.repeatedParameter);
  }
  const clientId = valueOf(sent, "client_id") ?? "";
  if (!CLIENT_ID.test(clientId)) {
    return unknownClient();
  }
  return deps.database.write({ channel: "compatible" }, async (tx) => {
    const found = await tx.query<LiveClient>("SELECT id, redirect_uri, scopes, pkce_required, service_accounts_allowed FROM access.compatible_client_by_id($1)", [clientId]);
    const [client] = found.rows;
    if (client === undefined) {
      return rollBack(unknownClient());
    }
    const asked = askedOf(sent, client);
    if (!asked.ok) {
      return rollBack(asked.refusal);
    }
    const { redirectUri, state, scopes, accountType, challenge } = asked.value;
    const request = newToken("compatibleRequest");
    const binding = newToken("login");
    const at = deps.now();
    const opened = await tx.query<{ id: string | null }>("SELECT access.open_compatible_request($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) AS id", [
      tokenHash(request),
      client.id,
      redirectUri,
      scopes,
      state,
      challenge,
      accountType,
      tokenHash(binding),
      at,
      new Date(at.getTime() + LIFETIMES.requestMinutes * 60_000),
    ]);
    // The client may have been deleted, or changed so that it may not make this request, since it was read: then the database opens none.
    if (opened.rows[0]?.id === null) {
      return rollBack(unknownClient());
    }
    const headers = { Location: `${deps.publicOrigin}/oauth/authorize?request=${request}`, "Set-Cookie": setCookieHeader({ kind: "set-login", token: binding }) };
    return commit(new Response(null, { status: 303, headers }));
  });
}
