// SPDX-License-Identifier: AGPL-3.0-only

// The install's OIDC providers (issue 12, The login identity 2; plan 2.17;
// the owner's choice S of 2026-12-01). The providers file
// (NORTFOX_OIDC_PROVIDERS_FILE, config.ts) names each one: a provider of the
// install's own, with {id, name, issuer, clientId, clientSecretFile}, or one
// of the presets, whose name, issuer and rules NortFox knows, so that an
// entry of one takes no name and no issuer: google with {id, clientId,
// clientSecretFile}; microsoft with {id, clientId, clientSecretFile,
// tenants}, the tenants whose accounts may sign in; and apple with {id,
// clientId, keyFile, keyId, teamId}, the .p8 key that signs its client
// secret, and no secret file. Only the providers in the file are set up: any
// other id in a path gets oidc-not-configured, which a link answers with
// 422 and a sign-in on the login page (oidc-login.ts), and an install
// without the file has none.
//
// The client is openid-client, an OpenID Certified relying party: discovery,
// the authorization code flow with PKCE (S256), a state and a nonce, and the
// ID token's checks of its issuer, audience, authorized party, algorithm,
// times and nonce. The ID token comes only from the provider's token
// endpoint, in its answer over TLS, which stands in for the token's
// signature (OIDC Core 3.1.3.7 (6)): openid-client checks the signature only
// for non-repudiation, which NortFox does not turn on, and no ID token from
// the browser, such as the one Apple's form POST carries, is read. Each
// provider's metadata is discovered once, at its first use, and kept for the
// process; a discovery that fails is tried again at the next use.
//
// - A sign-in asks only the scope openid: it reads nothing but the subject.
//   A link asks the scopes that give its label (2g's need 1): Google
//   "openid email", Microsoft "openid profile email", Apple "openid email",
//   and a provider of the install's own "openid email profile". The label is
//   the ID token's email claim, or else its preferred_username; when the
//   token holds neither, the same two claims of the provider's UserInfo,
//   since in the code flow a provider may give them from UserInfo alone
//   (OIDC Core 5.4); or else the subject. A claim counts only as a text of 1
//   to 320 characters with no control or direction character, which the
//   database takes. A UserInfo that fails gives no label, and the link goes
//   on. A subject outside printable ASCII or over 255 characters is no
//   account NortFox knows.
// - A link asks the person to pick the account, prompt=select_account
//   (2g's need 2), at Google and Microsoft, which honour it, and at a
//   provider of the install's own whose discovery document lists
//   select_account in prompt_values_supported: a provider may refuse a
//   prompt it does not offer. Apple ignores the prompt, so the apple preset
//   sends none. A sign-in sends no prompt.
// - Microsoft is its multi-tenant endpoint, common, whose metadata names the
//   issuer https://login.microsoftonline.com/{tenantid}/v2.0. openid-client
//   checks one fixed issuer, but it knows this form: at
//   login.microsoftonline.com it takes an ID token only when its iss is the
//   form with the token's own tid in place of {tenantid}. NortFox then takes
//   the token only when that tid is on the entry's tenants list, and keeps
//   the tid with the subject: a subject is unique only within its issuer
//   (OIDC Core 5.7).
// - Apple answers by form POST (response_mode=form_post), and takes as its
//   client secret a JWT that the server signs (oidc-apple-secret.ts).
// - At its token endpoint the client authenticates with its secret. A
//   provider of the install's own gets it by HTTP Basic
//   (client_secret_basic): the method of a client that names none (OIDC
//   Core 9), which every provider takes (RFC 6749 2.3.1), and which a
//   discovery document that names no method means. Only a provider whose
//   discovery document lists client_secret_post and not client_secret_basic
//   gets it in the form. Google and Microsoft get it in the form, as both
//   list, and Apple its JWT there.
//
// A code that the provider refuses (invalid_grant), its error in place of a
// code, and an ID token that fails a check give no account: the sign-in or
// the link is refused. Any other failure, such as a provider that is down or
// that refuses the client's own credentials, is the install's: it throws an
// error that names only the provider, the step and the kind of failure,
// never a code, a state, a nonce, a verifier or a secret, and the answer is
// 500.
//
// One setting exists for the tests alone, and no setting of an install
// reaches it: the fetch that openid-client sends its requests with, which
// the tests point at their identity provider in the test's process. Every
// issuer is https, the tests' too: openid-client refuses a request over http,
// and NortFox gives it no way to allow one.

import type { KeyObject } from "node:crypto";
import { NOT_IN_A_NAME, type OidcKind } from "@nortfox/contract";
import {
  AuthorizationResponseError,
  ClientError,
  ClientSecretBasic,
  ClientSecretPost,
  ResponseBodyError,
  WWWAuthenticateChallengeError,
  authorizationCodeGrant,
  buildAuthorizationUrl,
  customFetch,
  discovery,
  fetchUserInfo,
  type ClientAuth,
  type Configuration,
  type CustomFetch,
  type DiscoveryRequestOptions,
  type ServerMetadata,
} from "openid-client";
import { AppleSecret } from "./oidc-apple-secret.ts";

/** A provider of the install's own, by its issuer. */
export interface OwnProviderEntry {
  readonly kind: "oidc";
  readonly id: string;
  readonly name: string;
  readonly issuer: string;
  readonly clientId: string;
  readonly clientSecret: string;
}

/** The google preset. */
export interface GoogleEntry {
  readonly kind: "google";
  readonly clientId: string;
  readonly clientSecret: string;
}

/** The microsoft preset, with the tenants whose accounts it takes. */
export interface MicrosoftEntry {
  readonly kind: "microsoft";
  readonly clientId: string;
  readonly clientSecret: string;
  /** The tenant ids, each a uuid in lower case: at least one. */
  readonly tenants: readonly string[];
}

/** The apple preset, with the key that signs its client secret. */
export interface AppleEntry {
  readonly kind: "apple";
  readonly clientId: string;
  readonly key: KeyObject;
  readonly keyId: string;
  readonly teamId: string;
}

/** An entry of the providers file. */
export type OidcProviderEntry = OwnProviderEntry | GoogleEntry | MicrosoftEntry | AppleEntry;

/** What NortFox knows of a preset: its name, its issuer, the scopes of a link, and whether a link asks the person to pick the account. */
interface Preset {
  readonly name: string;
  readonly issuer: string;
  readonly linkScope: string;
  readonly selectAccount: boolean;
}

/** The presets, by their id (plan 2.17). */
export const OIDC_PRESETS: Readonly<Record<"google" | "microsoft" | "apple", Preset>> = {
  google: { name: "Google", issuer: "https://accounts.google.com", linkScope: "openid email", selectAccount: true },
  microsoft: { name: "Microsoft", issuer: "https://login.microsoftonline.com/common/v2.0", linkScope: "openid profile email", selectAccount: true },
  apple: { name: "Apple", issuer: "https://appleid.apple.com", linkScope: "openid email", selectAccount: false },
};

/** The scopes of a link at a provider of the install's own. */
const OWN_LINK_SCOPE = "openid email profile";

/** The scope of a sign-in at every provider: the subject alone. */
const LOGIN_SCOPE = "openid";

/** What a request to a provider is for. */
export type OidcPurpose = "login" | "link";

/** A provider as the server names it: its id, its name and its kind. */
export interface OidcProviderInfo {
  readonly id: string;
  readonly name: string;
  readonly kind: OidcKind;
}

/** The account that a provider's ID token names: its subject, its tenant for microsoft, and its label. */
export interface OidcAccount {
  readonly subject: string;
  /** The token's tid for microsoft, a uuid; null for any other provider. */
  readonly tid: string | null;
  readonly accountLabel: string;
}

/** What the browser brings back from the provider, as the callback's query or Apple's form gives it. */
export interface OidcCallback {
  readonly code?: string | undefined;
  readonly state: string;
  readonly iss?: string | undefined;
  readonly error?: string | undefined;
}

/** What a request to a provider holds: its state, its nonce, and its PKCE verifier. */
export interface OidcChecks {
  readonly state: string;
  readonly nonce: string;
  readonly codeVerifier: string;
}

/** The setting of the tests alone (above). */
export interface OidcTestSettings {
  /** The fetch that openid-client sends its requests with. */
  readonly fetch?: CustomFetch;
}

/** A provider's failure that is the install's, not the person's: it names only the provider, the step and the kind of failure. */
export class OidcProviderError extends Error {
  constructor(provider: string, step: "discovery" | "token", kind: string) {
    super(`The OIDC provider ${provider} failed at its ${step}: ${kind}.`);
    this.name = "OidcProviderError";
  }
}

/** An error code as a message may name it: only its lower-case letters and underscores, at most 64, so it can carry nothing else of the provider's. */
function errorCodeOf(code: unknown): string {
  return String(code).toLowerCase().replace(/[^a-z_]/g, "").slice(0, 64);
}

/** The kinds of openid-client failure that a response or an ID token that fails its checks gives: the person's, not the install's. */
const REFUSED_CHECKS: ReadonlySet<string> = new Set([
  "OAUTH_INVALID_RESPONSE",
  "OAUTH_JWT_CLAIM_COMPARISON_FAILED",
  "OAUTH_JWT_TIMESTAMP_CHECK_FAILED",
  "OAUTH_JSON_ATTRIBUTE_COMPARISON_FAILED",
  "OAUTH_KEY_SELECTION_FAILED",
]);

/** The kind of a failure, as OidcProviderError names it: the OAuth error code, openid-client's code, or the class of what was thrown. */
function kindOf(error: unknown): string {
  if (error instanceof ResponseBodyError) {
    return `the provider answered ${errorCodeOf(error.error)}`;
  }
  // A 401 with a challenge, as a provider answers a client that authenticated by HTTP Basic with a wrong secret (RFC 6749 5.2).
  if (error instanceof WWWAuthenticateChallengeError) {
    const code = error.cause.map((challenge) => challenge.parameters.error).find((each) => each !== undefined);
    return `the provider answered ${code === undefined ? "with a challenge" : errorCodeOf(code)}`;
  }
  if (error instanceof ClientError) {
    return `openid-client's ${errorCodeOf(error.code)}`;
  }
  // openid-client throws an Error of its own kind, such as a TypeError for a request that got no answer.
  return `a ${errorCodeOf((error as Error).name)}`;
}

/** Whether a failure of the exchange is the person's: an error in place of a code, a code that the provider refuses, or an ID token that fails a check. */
function refusedByProvider(error: unknown): boolean {
  if (error instanceof AuthorizationResponseError) {
    return true;
  }
  if (error instanceof ResponseBodyError) {
    return error.error === "invalid_grant";
  }
  return error instanceof ClientError && REFUSED_CHECKS.has(String(error.code));
}

/** A subject that the database takes: 1 to 255 characters of printable ASCII. */
const SUBJECT = /^[\x20-\x7e]{1,255}$/;

/** Whether a claim can be a label: a text of 1 to 320 characters with no control or direction character, which a name may not hold either (NOT_IN_A_NAME). */
function labelOf(claim: unknown): string | undefined {
  if (typeof claim !== "string") {
    return undefined;
  }
  // As the database counts a text: in code points.
  const length = Array.from(claim).length;
  return length >= 1 && length <= 320 && !NOT_IN_A_NAME.test(claim) ? claim : undefined;
}

/** The address the provider brings the browser back to: completeOidcLogin's for a sign-in, and the web app's page for a link, or Apple's form POST to the server's link callback. */
export function redirectUriOf(publicOrigin: string, provider: string, purpose: OidcPurpose): string {
  if (purpose === "login") {
    return `${publicOrigin}/v1/auth/oidc/${provider}/callback`;
  }
  return provider === "apple" ? `${publicOrigin}/v1/me/oidc/apple/callback` : `${publicOrigin}/me/oidc/${provider}/callback`;
}

/** How a provider of the install's own takes the client's secret at its token endpoint, by its discovery document: client_secret_basic, unless it lists client_secret_post and not client_secret_basic. */
function ownClientAuthMethod(metadata: Pick<ServerMetadata, "token_endpoint_auth_methods_supported">): "client_secret_basic" | "client_secret_post" {
  // A list, or nothing, which means client_secret_basic (OIDC Discovery 1.0, 3).
  const listed: unknown[] = [metadata.token_endpoint_auth_methods_supported ?? []].flat();
  return listed.includes("client_secret_post") && !listed.includes("client_secret_basic") ? "client_secret_post" : "client_secret_basic";
}

/** The id of a preset's entry is its kind; an entry of the install's own names its id. */
function idOf(entry: OidcProviderEntry): string {
  return entry.kind === "oidc" ? entry.id : entry.kind;
}

/** An entry as the server names its provider: a preset by NortFox's name and its kind, a provider of the install's own by its own name and the kind oidc. */
function infoOf(id: string, entry: OidcProviderEntry): OidcProviderInfo {
  return entry.kind === "oidc" ? { id, name: entry.name, kind: "oidc" } : { id, name: OIDC_PRESETS[entry.kind].name, kind: entry.kind };
}

/** The install's OIDC providers. */
export class OidcProviders {
  readonly #entries: ReadonlyMap<string, OidcProviderEntry>;
  readonly #settings: OidcTestSettings;
  readonly #now: () => Date;
  readonly #configs = new Map<string, Promise<Configuration>>();
  readonly #apple = new Map<string, AppleSecret>();

  constructor(entries: readonly OidcProviderEntry[], settings: OidcTestSettings = {}, now: () => Date = () => new Date()) {
    this.#entries = new Map(entries.map((entry) => [idOf(entry), entry]));
    if (this.#entries.size !== entries.length) {
      throw new Error("Two OIDC providers have the same id.");
    }
    this.#settings = settings;
    this.#now = now;
  }

  /** Every provider as info names it, in the order of the providers file: what getLoginMethods gives, with nothing secret. */
  list(): OidcProviderInfo[] {
    return [...this.#entries].map(([id, entry]) => infoOf(id, entry));
  }

  /** The provider of `id` as the server names it, or undefined when the install does not set it up. */
  info(id: string): OidcProviderInfo | undefined {
    const entry = this.#entries.get(id);
    return entry === undefined ? undefined : infoOf(id, entry);
  }

  /** The client's authentication at the provider's token endpoint: at a provider of the install's own as its discovery document lists, the secret in the form at Google and Microsoft, and for Apple the JWT of the moment there. */
  #clientAuth(entry: OidcProviderEntry): ClientAuth {
    if (entry.kind === "oidc") {
      const basic = ClientSecretBasic(entry.clientSecret);
      const post = ClientSecretPost(entry.clientSecret);
      return (as, client, body, headers) => {
        (ownClientAuthMethod(as) === "client_secret_post" ? post : basic)(as, client, body, headers);
      };
    }
    if (entry.kind !== "apple") {
      return ClientSecretPost(entry.clientSecret);
    }
    const secret = new AppleSecret(entry, this.#now);
    this.#apple.set(entry.clientId, secret);
    return (_as, client, body) => {
      body.set("client_id", client.client_id);
      body.set("client_secret", secret.current());
    };
  }

  /** The provider's configuration: discovered at its first use, and again after a discovery that failed. */
  #config(id: string, entry: OidcProviderEntry): Promise<Configuration> {
    const known = this.#configs.get(id);
    if (known !== undefined) {
      return known;
    }
    const issuer = entry.kind === "oidc" ? entry.issuer : OIDC_PRESETS[entry.kind].issuer;
    const { fetch } = this.#settings;
    const options: DiscoveryRequestOptions = fetch === undefined ? {} : { [customFetch]: fetch };
    const found = discovery(new URL(issuer), entry.clientId, undefined, this.#clientAuth(entry), options).catch((error: unknown) => {
      this.#configs.delete(id);
      throw new OidcProviderError(id, "discovery", kindOf(error));
    });
    this.#configs.set(id, found);
    return found;
  }

  /** The entry of a provider that the install sets up; a throw for any other, which the handlers refuse first. */
  #entry(id: string): OidcProviderEntry {
    const entry = this.#entries.get(id);
    if (entry === undefined) {
      throw new Error(`The OIDC provider ${id} is not set up.`);
    }
    return entry;
  }

  /**
   * The provider's address that the browser goes to, for a sign-in or a
   * link: the authorization code flow, with the request's state, nonce and
   * PKCE challenge, and for a link the scopes of its label and, where the
   * provider offers it, the account picker.
   */
  async authorizationUrl(id: string, purpose: OidcPurpose, request: { readonly redirectUri: string; readonly state: string; readonly nonce: string; readonly codeChallenge: string }): Promise<string> {
    const entry = this.#entry(id);
    const config = await this.#config(id, entry);
    const preset = entry.kind === "oidc" ? undefined : OIDC_PRESETS[entry.kind];
    // A list, or nothing, which offers nothing.
    const offered = [config.serverMetadata()["prompt_values_supported"]].flat();
    const selectAccount = preset?.selectAccount ?? offered.includes("select_account");
    const parameters: Record<string, string> = {
      redirect_uri: request.redirectUri,
      scope: purpose === "login" ? LOGIN_SCOPE : (preset?.linkScope ?? OWN_LINK_SCOPE),
      state: request.state,
      nonce: request.nonce,
      code_challenge: request.codeChallenge,
      code_challenge_method: "S256",
      ...(entry.kind === "apple" ? { response_mode: "form_post" } : {}),
      ...(purpose === "link" && selectAccount ? { prompt: "select_account" } : {}),
    };
    return buildAuthorizationUrl(config, parameters).href;
  }

  /**
   * The account of what the browser brought back: the code exchanged at the
   * provider's token endpoint, with the request's verifier, and its ID token
   * checked, with the request's state and nonce. Undefined when the provider
   * or a check refuses it, or when its account is none NortFox can know. A
   * link's label comes from the ID token, or from UserInfo when the token
   * holds none (userInfoLabel).
   */
  async exchange(id: string, purpose: OidcPurpose, redirectUri: string, callback: OidcCallback, checks: OidcChecks): Promise<OidcAccount | undefined> {
    const entry = this.#entry(id);
    const config = await this.#config(id, entry);
    const url = new URL(redirectUri);
    for (const name of ["code", "state", "iss", "error"] as const) {
      const value = callback[name];
      if (value !== undefined) {
        url.searchParams.set(name, value);
      }
    }
    let claims: Readonly<Record<string, unknown>>;
    let accessToken: string;
    try {
      const tokens = await authorizationCodeGrant(config, url, {
        pkceCodeVerifier: checks.codeVerifier,
        expectedState: checks.state,
        expectedNonce: checks.nonce,
        idTokenExpected: true,
      });
      // idTokenExpected: the answer holds an ID token, checked, whose claims these are.
      claims = { ...tokens.claims() };
      accessToken = tokens.access_token;
    } catch (error) {
      if (refusedByProvider(error)) {
        return undefined;
      }
      throw new OidcProviderError(id, "token", kindOf(error));
    }
    const account = accountOf(entry, claims);
    if (account === undefined) {
      return undefined;
    }
    // A sign-in asks only the scope openid, and needs no label.
    const label = labelIn(claims) ?? (purpose === "link" ? await userInfoLabel(config, accessToken, account.subject) : undefined);
    return { ...account, accountLabel: label ?? account.subject };
  }
}

/**
 * A link's label from the provider's UserInfo endpoint, for an ID token that
 * holds no label: in the code flow a provider may give the email and profile
 * scopes' claims from UserInfo alone (OIDC Core 5.4), as oidc-provider does
 * by default. UserInfo is asked with the token answer's access token, and
 * its answer is taken only when its sub is the ID token's (OIDC Core 5.3.4,
 * which openid-client checks). Its email claim, or else its
 * preferred_username, is the label. A UserInfo that fails, or that gives
 * neither, gives none: the link goes on, with the subject as its label.
 */
async function userInfoLabel(config: Configuration, accessToken: string, subject: string): Promise<string | undefined> {
  try {
    return labelIn(await fetchUserInfo(config, accessToken, subject));
  } catch {
    // No label: the link goes on with the subject.
    return undefined;
  }
}

/** The label that claims give: the email claim, or else preferred_username, each only as a label the database takes. */
function labelIn(claims: Readonly<Record<string, unknown>>): string | undefined {
  return labelOf(claims["email"]) ?? labelOf(claims["preferred_username"]);
}

/** The account of an ID token's claims, or undefined for one NortFox cannot know: a subject outside its form, or a Microsoft tenant off the entry's list. */
function accountOf(entry: OidcProviderEntry, claims: Readonly<Record<string, unknown>>): Omit<OidcAccount, "accountLabel"> | undefined {
  // openid-client takes only an ID token whose sub is a text.
  const subject = String(claims["sub"]);
  if (!SUBJECT.test(subject)) {
    return undefined;
  }
  let tid: string | null = null;
  if (entry.kind === "microsoft") {
    // The entry's tenants are uuids in lower case (config.ts): a claim of any other form is on no list.
    const claimed = String(claims["tid"]);
    if (!entry.tenants.includes(claimed)) {
      return undefined;
    }
    tid = claimed;
  }
  return { subject, tid };
}
