// SPDX-License-Identifier: AGPL-3.0-only

// The test identity provider (plan 2.17): oidc-provider, an OpenID
// Certified provider, run in the test's process on 127.0.0.1 on a free port,
// over http, with made-up accounts, tenants and keys. No test reaches a real
// identity provider.
//
// It acts as five providers at once, each with its own instance of
// oidc-provider and its own client of NortFox's, whose secret it makes up:
//
// - test-idp and plain-idp, two providers of an install's own, with the
//   made-up issuers https://test-idp.example and https://plain-idp.example.
//   The first one's interaction policy names select_account, and its
//   discovery document lists it in prompt_values_supported; the second
//   one's lacks it, so it refuses that prompt with invalid_request, as
//   oidc-provider does. The first one's token endpoint takes the client's
//   secret only by HTTP Basic (client_secret_basic, the default of a client
//   that names no method), and the second one's only in the form
//   (client_secret_post): each discovery document lists only its own. The
//   first one's ID token carries the claims of the scopes asked, email and
//   preferred_username among them; the second one's carries only the
//   openid scope's, and gives the others from its UserInfo endpoint alone,
//   as OIDC Core 5.4 says a provider does in the code flow, and as
//   oidc-provider does by default (conformIdTokenClaims).
// - google, microsoft and apple, set up to act like each, with their
//   presets' fixed issuers (https://accounts.google.com and so on).
//
// Every issuer is https, so NortFox needs no permission for http, and has
// none. The fetch of the tests' configuration (hereFetch, below) sends what
// NortFox asks of each provider's host here, over http on 127.0.0.1, with
// the host in X-Forwarded-Host, and the test's browser does the same; each
// instance trusts that header (Koa's proxy), so the addresses it writes are
// its host's. Google's policy names select_account. Microsoft is its
//   multi-tenant endpoint common: a front of this file serves its metadata,
//   with the issuer https://login.microsoftonline.com/{tenantid}/v2.0, and
//   sends each authorization request to the provider of the account's
//   tenant, whose issuer is that tenant's form and whose ID tokens carry its
//   tid; it sends no iss in its answer, as Microsoft does not. Apple answers
//   by form POST, with a user field that holds the person's name, sends no
//   iss either, and its token endpoint checks the client secret as Apple
//   does: an ES256 JWT that NortFox signs with the .p8 key of the test,
//   whose kid, iss, sub, aud and life it checks, before the request goes on
//   with the client's own secret.
//
// The test's browser (browse) goes to the address that NortFox gave, signs
// in the account the test names, approves what is asked, and follows the
// provider until it leaves for NortFox: a redirect back, or Apple's form.
// Each browse is a browser of its own at the provider, with no session
// there. The provider counts the token requests and the UserInfo requests
// of each provider, so a test tells whether NortFox asked it anything, and
// keeps every nonce and PKCE
// verifier that it saw, every client secret of Apple's, and every
// authorization code, ID token and access token that it gave, for the
// secret scans.

import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign, verify, type JsonWebKey, type KeyObject } from "node:crypto";
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import Provider, { interactionPolicy, type Account } from "oidc-provider";
import type { CustomFetch } from "openid-client";
import { OidcProviders, type OidcProviderEntry } from "../src/modules/auth/oidc.ts";
import { keepNonce, keepProviderSecret, keepVerifier } from "./secrets.ts";

/** The client id of NortFox at every provider of the tests. */
export const TEST_CLIENT_ID = "nortfox-test-client";

/** The hosts of the providers, which the tests' fetch and browser send here: the presets', and two made up. */
export const GOOGLE_HOST = "accounts.google.com";
export const MICROSOFT_HOST = "login.microsoftonline.com";
export const APPLE_HOST = "appleid.apple.com";
export const TEST_IDP_HOST = "test-idp.example";
export const PLAIN_IDP_HOST = "plain-idp.example";

/** Each host, by the provider it serves (Microsoft's tenants share one). */
const HOSTS: Readonly<Record<string, IdpProvider>> = {
  [GOOGLE_HOST]: "google",
  [MICROSOFT_HOST]: "microsoft",
  [APPLE_HOST]: "apple",
  [TEST_IDP_HOST]: "test-idp",
  [PLAIN_IDP_HOST]: "plain-idp",
};

/** What the test's own client sends: a method, headers and a body, as fetch takes them. */
interface Sent {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | URLSearchParams | Uint8Array | null | undefined;
}

/**
 * A request over http on 127.0.0.1, answered as fetch answers, with no
 * redirect followed: the tests' own client, since the server's tests take
 * no network global. A request that gets no answer fails as fetch fails,
 * with a TypeError.
 */
function send(url: string, sent: Sent = {}): Promise<Response> {
  const body = sent.body === undefined || sent.body === null ? undefined : sent.body instanceof URLSearchParams ? sent.body.toString() : sent.body;
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(url, { method: sent.method ?? "GET", headers: { ...sent.headers } }, (incoming) => {
      const chunks: Buffer[] = [];
      incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
      incoming.on("end", () => {
        const headers = new Headers();
        for (const [name, value] of Object.entries(incoming.headers)) {
          for (const each of [value ?? []].flat()) {
            headers.append(name, each);
          }
        }
        const status = incoming.statusCode ?? 500;
        resolve(new Response([204, 304].includes(status) ? null : Buffer.concat(chunks), { status, headers }));
      });
    });
    outgoing.on("error", (cause: unknown) => {
      reject(new TypeError("fetch failed", { cause }));
    });
    outgoing.end(body);
  });
}

/** The made-up tenants of the microsoft preset: two on the install's list, one off it. */
export const TENANTS = {
  first: "0f1e2d3c-4b5a-4697-8a8b-9c0d1e2f3a4b",
  second: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
  off: "7d6c5b4a-3928-4170-9f8e-7d6c5b4a3928",
} as const;

/** The key id and the team id of the apple preset, as Apple gives them: ten capital letters and digits. */
export const APPLE_KEY_ID = "TESTKEY123";
export const APPLE_TEAM_ID = "TESTTEAM12";

/** An ID token as a token answer of the providers here carries it: its header and its claims, read, and its signature, as base64url. */
export interface IdTokenParts {
  readonly header: Readonly<Record<string, unknown>>;
  readonly claims: Readonly<Record<string, unknown>>;
  readonly signature: string;
}

/** A part of a JWS, read from its base64url. */
function readPart(part: string): Readonly<Record<string, unknown>> {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Readonly<Record<string, unknown>>;
}

/** The providers of the tests, by NortFox's id. */
export const IDP_PROVIDERS = ["test-idp", "plain-idp", "google", "microsoft", "apple"] as const;

export type IdpProvider = (typeof IDP_PROVIDERS)[number];

/** A made-up account at a provider of the tests. */
export interface TestAccount {
  /** The account's key, which the test's browser signs in by. */
  readonly id: string;
  /** The account's subject: by default its key. Two accounts of Microsoft's in two tenants may share one. */
  readonly subject?: string;
  readonly email?: string;
  readonly preferredUsername?: string;
  /** The person's name, which Apple's user field holds at the first consent. */
  readonly name?: string;
  /** Microsoft: the tenant whose provider signs it in. */
  readonly tenant?: string;
  /** Microsoft: the tid claim of its ID token, by default its tenant's. */
  readonly tid?: string;
}

/** Where the test's browser left the provider for NortFox: a redirect back, a form that Apple's page posts, or an error page of the provider's own. */
export type Arrival =
  | { readonly kind: "redirect"; readonly url: URL }
  | { readonly kind: "form"; readonly action: string; readonly fields: Readonly<Record<string, string>> }
  | { readonly kind: "error"; readonly status: number };

/** One instance of oidc-provider: its NortFox id, its path under its host, and its accounts. */
interface Instance {
  readonly provider: Provider;
  readonly key: IdpProvider;
  /** The path the instance is mounted at under its host: "" at the root. */
  readonly prefix: string;
}

/** HTML's escapes, as oidc-provider writes the values of a form. */
const HTML_ESCAPES: Readonly<Record<string, string>> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&#x27;": "'" };

function unescapeHtml(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|#39|#x27);/g, (entity) => HTML_ESCAPES[entity] ?? entity);
}

/** The form of a page that posts itself: its action and its hidden fields. */
function formOf(html: string): Arrival | undefined {
  const action = /<form method="post" action="([^"]*)">/.exec(html)?.[1];
  if (action === undefined) {
    return undefined;
  }
  const fields = Object.fromEntries([...html.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)"\/>/g)].map((match) => [match[1] ?? "", unescapeHtml(match[2] ?? "")]));
  return { kind: "form", action: unescapeHtml(action), fields };
}

/** The body of a request, read whole. */
async function bodyOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** A header of a request, as one text. */
function header(request: IncomingMessage, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/** The base64url of the SHA-256 of a text: a PKCE challenge of its verifier. */
function challengeOf(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

/** Whether Apple would take `jwt` as NortFox's client secret: ES256, signed with the key of the test, for the team, the client and Apple, alive now, and living at most 6 months. */
function appleTakes(jwt: string, publicKey: KeyObject, clientId: string): boolean {
  const [head = "", body = "", signature = ""] = jwt.split(".");
  try {
    const parsedHeader = JSON.parse(Buffer.from(head, "base64url").toString("utf8")) as Record<string, unknown>;
    const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<string, unknown>;
    const now = Date.now() / 1000;
    const iat = Number(claims["iat"]);
    const exp = Number(claims["exp"]);
    return (
      parsedHeader["alg"] === "ES256" &&
      parsedHeader["kid"] === APPLE_KEY_ID &&
      claims["iss"] === APPLE_TEAM_ID &&
      claims["sub"] === clientId &&
      claims["aud"] === "https://appleid.apple.com" &&
      iat <= now + 60 &&
      exp > now &&
      exp - iat <= 15_777_000 &&
      verify("sha256", Buffer.from(`${head}.${body}`, "ascii"), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))
    );
  } catch {
    return false;
  }
}

/** The identity provider of a test file. */
export class TestIdentityProvider {
  readonly #server: Server;
  /** The key that every instance of oidc-provider signs its ID tokens with, as a private JWK. */
  #signing: JsonWebKey = {};
  readonly #publicOrigin: string;
  /** The origin it listens at: http://127.0.0.1:<port>. */
  readonly origin: string;
  /** NortFox's client secret at each provider but Apple, made up. */
  readonly clientSecrets: Readonly<Record<Exclude<IdpProvider, "apple">, string>>;
  /** The secret that Apple's front gives the provider in place of the JWT, made up. */
  readonly #appleStaticSecret = `apple-static-${randomBytes(16).toString("hex")}`;
  /** The .p8 key of the apple preset, made for the test, and its PEM. */
  readonly appleKey: KeyObject;
  readonly appleKeyPem: string;
  readonly #applePublic: KeyObject;
  readonly #accounts = new Map<IdpProvider, Map<string, TestAccount>>(IDP_PROVIDERS.map((key) => [key, new Map()]));
  readonly #instances: Instance[] = [];
  readonly #tenantOfChallenge = new Map<string, string>();
  readonly #tokenRequests = new Map<IdpProvider, number>(IDP_PROVIDERS.map((key) => [key, 0]));
  readonly #userInfoRequests = new Map<IdpProvider, number>(IDP_PROVIDERS.map((key) => [key, 0]));
  /** Every client secret that Apple's front took or refused: NortFox's signed JWTs. */
  readonly appleSecrets: string[] = [];
  /** How many token requests Apple's front refused for their client secret. */
  appleRefusals = 0;
  /** Every nonce that an authorization request carried. */
  readonly nonces: string[] = [];
  /** The prompt of each authorization request that reached an interaction, or "" for none, in order. */
  readonly prompts: string[] = [];

  private constructor(server: Server, publicOrigin: string) {
    this.#server = server;
    this.#publicOrigin = publicOrigin;
    this.origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    this.clientSecrets = {
      "test-idp": `test-idp-secret-${randomBytes(16).toString("hex")}`,
      "plain-idp": `plain-idp-secret-${randomBytes(16).toString("hex")}`,
      google: `google-secret-${randomBytes(16).toString("hex")}`,
      microsoft: `microsoft-secret-${randomBytes(16).toString("hex")}`,
    };
    const apple = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.appleKey = apple.privateKey;
    this.appleKeyPem = apple.privateKey.export({ format: "pem", type: "pkcs8" }).toString();
    this.#applePublic = apple.publicKey;
    for (const secret of [...Object.values(this.clientSecrets), this.#appleStaticSecret, this.appleKeyPem]) {
      keepProviderSecret(secret);
    }
  }

  /** Starts the identity provider for NortFox at `publicOrigin`. */
  static async start(publicOrigin: string): Promise<TestIdentityProvider> {
    let handle: (request: IncomingMessage, response: ServerResponse) => void = () => undefined;
    const server = createServer((request, response) => {
      handle(request, response);
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    const idp = new TestIdentityProvider(server, publicOrigin);
    idp.#build();
    handle = (request, response) => {
      idp.#dispatch(request, response).catch((error: unknown) => {
        response.statusCode = 500;
        response.end(String(error));
      });
    };
    return idp;
  }

  /** Stops it. */
  async close(): Promise<void> {
    this.#server.closeAllConnections();
    await new Promise<void>((resolve) => {
      this.#server.close(() => {
        resolve();
      });
    });
  }

  /** The issuer of a provider of an install's own here. */
  issuerOf(key: "test-idp" | "plain-idp"): string {
    return `https://${key === "test-idp" ? TEST_IDP_HOST : PLAIN_IDP_HOST}`;
  }

  /** The entries of the five providers, as an install's providers file gives them. */
  entries(): OidcProviderEntry[] {
    return [
      { kind: "oidc", id: "test-idp", name: "Test Identity", issuer: this.issuerOf("test-idp"), clientId: TEST_CLIENT_ID, clientSecret: this.clientSecrets["test-idp"] },
      { kind: "oidc", id: "plain-idp", name: "Plain Identity", issuer: this.issuerOf("plain-idp"), clientId: TEST_CLIENT_ID, clientSecret: this.clientSecrets["plain-idp"] },
      { kind: "google", clientId: TEST_CLIENT_ID, clientSecret: this.clientSecrets.google },
      { kind: "microsoft", clientId: TEST_CLIENT_ID, clientSecret: this.clientSecrets.microsoft, tenants: [TENANTS.first, TENANTS.second] },
      { kind: "apple", clientId: TEST_CLIENT_ID, key: this.appleKey, keyId: APPLE_KEY_ID, teamId: APPLE_TEAM_ID },
    ];
  }

  /** The tests' configuration of NortFox's providers: these five, with the fetch that sends their hosts here. */
  providers(entries: readonly OidcProviderEntry[] = this.entries()): OidcProviders {
    return new OidcProviders(entries, { fetch: this.hereFetch });
  }

  /**
   * The tests' configuration of NortFox's providers, whose token answers
   * carry an ID token that `rewrite` changed: from its header, its claims and
   * its signature, as base64url, to the token's three parts. `signed` signs
   * a header and claims with the providers' own key, so a token of changed
   * claims is as the provider would sign it.
   */
  providersRewritingIdTokens(rewrite: (token: IdTokenParts, signed: (header: object, claims: object) => string) => string): OidcProviders {
    const fetch: CustomFetch = async (url, options) => {
      const answer = await this.hereFetch(url, options);
      if (!new URL(url).pathname.endsWith("/token") || !answer.ok) {
        return answer;
      }
      const body = (await answer.json()) as Record<string, unknown>;
      const [header = "", claims = "", signature = ""] = String(body["id_token"]).split(".");
      const parts: IdTokenParts = { header: readPart(header), claims: readPart(claims), signature };
      const rewritten = rewrite(parts, (newHeader, newClaims) => this.#signed(newHeader, newClaims));
      keepProviderSecret(rewritten);
      return Response.json({ ...body, id_token: rewritten }, { status: answer.status, headers: { "cache-control": "no-store" } });
    };
    return new OidcProviders(this.entries(), { fetch });
  }

  /**
   * The tests' configuration of NortFox's providers, whose UserInfo answers
   * `rewrite` gives in place of the provider's: from the provider's answer,
   * to another answer, or a throw, as a request that gets no answer.
   */
  providersRewritingUserInfo(rewrite: (answer: Response) => Response | Promise<Response>): OidcProviders {
    const fetch: CustomFetch = async (url, options) => {
      const answer = await this.hereFetch(url, options);
      return new URL(url).pathname === "/me" ? rewrite(answer) : answer;
    };
    return new OidcProviders(this.entries(), { fetch });
  }

  /** A JWS of `header` and `claims`, signed RS256 with the key of the providers here, as base64url parts. */
  #signed(header: object, claims: object): string {
    const input = `${Buffer.from(JSON.stringify(header)).toString("base64url")}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}`;
    return `${input}.${sign("sha256", Buffer.from(input), createPrivateKey({ key: this.#signing, format: "jwk" })).toString("base64url")}`;
  }

  /** The fetch of the tests' configuration: a request to the host of a provider here comes here, with that host in X-Forwarded-Host; any other is refused, as a request that reaches no one. */
  readonly hereFetch: CustomFetch = (url, options) => {
    const target = new URL(url);
    if (HOSTS[target.host] === undefined) {
      return Promise.reject(new TypeError(`fetch failed: the tests reach no host but their identity provider's, and not ${target.host}`));
    }
    return send(`${this.origin}${target.pathname}${target.search}`, {
      method: options.method,
      headers: { ...options.headers, "x-forwarded-host": target.host, "x-forwarded-proto": "https" },
      body: options.body as Sent["body"],
    });
  };

  /** Adds a made-up account to a provider. */
  addAccount(key: IdpProvider, account: TestAccount): TestAccount {
    this.#accounts.get(key)?.set(account.id, account);
    return account;
  }

  /** How many token requests the provider got. */
  tokenRequests(key: IdpProvider): number {
    return this.#tokenRequests.get(key) ?? 0;
  }

  /** Every made-up secret of the provider that no answer, report or row of NortFox's may hold: the client secrets, the .p8 key and Apple's JWTs. */
  secrets(): string[] {
    return [...Object.values(this.clientSecrets), this.#appleStaticSecret, this.appleKeyPem, ...this.appleSecrets];
  }

  /** How many UserInfo requests the provider got. */
  userInfoRequests(key: IdpProvider): number {
    return this.#userInfoRequests.get(key) ?? 0;
  }

  #count(key: IdpProvider): void {
    this.#tokenRequests.set(key, this.tokenRequests(key) + 1);
  }

  /** The claims of an account, as its provider's ID token gives them by the scopes asked. */
  static #claimsOf(account: TestAccount): Record<string, unknown> {
    return {
      sub: account.subject ?? account.id,
      ...(account.email === undefined ? {} : { email: account.email, email_verified: true }),
      ...(account.preferredUsername === undefined ? {} : { preferred_username: account.preferredUsername }),
      ...(account.name === undefined ? {} : { name: account.name }),
      ...(account.tenant === undefined ? {} : { tid: account.tid ?? account.tenant }),
    };
  }

  /** Makes the instances of oidc-provider: each with NortFox's client and the shared signing key. */
  #build(): void {
    this.#signing = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "jwk" });
    const signing = this.#signing as Record<string, unknown>;
    const make = (
      key: IdpProvider,
      issuer: string,
      prefix: string,
      options: {
        readonly selectAccount: boolean;
        readonly secret: string;
        readonly accounts: (id: string) => TestAccount | undefined;
        /** The one client authentication that the token endpoint takes, which its discovery document lists alone; by default it takes oidc-provider's methods, and NortFox's client the secret in the form. */
        readonly clientAuth?: "client_secret_basic" | "client_secret_post";
        /** Whether the ID token of the code flow carries only the openid scope's claims, and the email and profile scopes' come from UserInfo alone, as OIDC Core 5.4 says and oidc-provider does by default. */
        readonly conformIdTokenClaims?: boolean;
      },
    ): Provider => {
      const policy = interactionPolicy.base();
      if (options.selectAccount) {
        policy.unshift(new interactionPolicy.Prompt({ name: "select_account", requestable: true }));
      }
      const loginCallback = `${this.#publicOrigin}/v1/auth/oidc/${key}/callback`;
      const linkCallback = key === "apple" ? `${this.#publicOrigin}/v1/me/oidc/apple/callback` : `${this.#publicOrigin}/me/oidc/${key}/callback`;
      const provider = new Provider(issuer, {
        clients: [
          {
            client_id: TEST_CLIENT_ID,
            client_secret: options.secret,
            redirect_uris: [loginCallback, linkCallback],
            response_types: ["code"],
            grant_types: ["authorization_code"],
            token_endpoint_auth_method: options.clientAuth ?? "client_secret_post",
          },
        ],
        ...(options.clientAuth === undefined ? {} : { clientAuthMethods: [options.clientAuth] }),
        jwks: { keys: [signing] },
        cookies: { keys: [randomBytes(16).toString("hex")] },
        claims: { openid: ["sub", "tid"], email: ["email", "email_verified"], profile: ["preferred_username", "name"] },
        conformIdTokenClaims: options.conformIdTokenClaims ?? false,
        ttl: { Interaction: 600, Session: 600, Grant: 600, AuthorizationCode: 60, IdToken: 600, AccessToken: 600 },
        features: { devInteractions: { enabled: false } },
        responseTypes: ["code"],
        interactions: { policy, url: (_ctx, interaction) => `${prefix}/interaction/${interaction.uid}` },
        discovery: { prompt_values_supported: ["none", "login", "consent", ...(options.selectAccount ? ["select_account"] : [])] },
        findAccount: (_ctx, id): Promise<Account | undefined> => {
          const account = options.accounts(id);
          return Promise.resolve(account === undefined ? undefined : { accountId: id, claims: () => TestIdentityProvider.#claimsOf(account) });
        },
      });
      provider.proxy = true;
      // Each PKCE verifier and code that a token request carried, and each ID token and access token that an answer gave, for the secret scans.
      provider.use(async (ctx, next) => {
        await next();
        const verifier = ctx.oidc?.body?.["code_verifier"];
        if (typeof verifier === "string") {
          keepVerifier(verifier);
        }
        const code = ctx.oidc?.body?.["code"];
        if (typeof code === "string") {
          keepProviderSecret(code);
        }
        const answer: unknown = ctx.body;
        if (typeof answer === "object" && answer !== null) {
          for (const name of ["id_token", "access_token", "refresh_token"]) {
            const token = (answer as Readonly<Record<string, unknown>>)[name];
            if (typeof token === "string") {
              keepProviderSecret(token);
            }
          }
        }
      });
      this.#instances.push({ provider, key, prefix });
      return provider;
    };
    /** The account of a provider whose subject is `sub`, in `tenant` for Microsoft's. */
    const bySubject = (key: IdpProvider, tenant?: string) => (sub: string) =>
      [...(this.#accounts.get(key)?.values() ?? [])].find((each) => (each.subject ?? each.id) === sub && each.tenant === tenant);
    const accountsOf = (key: IdpProvider) => bySubject(key);
    make("test-idp", this.issuerOf("test-idp"), "", { selectAccount: true, secret: this.clientSecrets["test-idp"], accounts: accountsOf("test-idp"), clientAuth: "client_secret_basic" });
    make("plain-idp", this.issuerOf("plain-idp"), "", {
      selectAccount: false,
      secret: this.clientSecrets["plain-idp"],
      accounts: accountsOf("plain-idp"),
      clientAuth: "client_secret_post",
      conformIdTokenClaims: true,
    });
    make("google", `https://${GOOGLE_HOST}`, "", { selectAccount: true, secret: this.clientSecrets.google, accounts: accountsOf("google") });
    for (const tenant of Object.values(TENANTS)) {
      const microsoft = make("microsoft", `https://${MICROSOFT_HOST}/${tenant}/v2.0`, `/${tenant}/v2.0`, {
        selectAccount: true,
        secret: this.clientSecrets.microsoft,
        accounts: bySubject("microsoft", tenant),
      });
      // Microsoft names no issuer in its answer (no RFC 9207).
      microsoft.on("authorization.success", (_ctx, out) => {
        delete out["iss"];
      });
    }
    const apple = make("apple", `https://${APPLE_HOST}`, "", { selectAccount: false, secret: this.#appleStaticSecret, accounts: accountsOf("apple") });
    apple.on("authorization.success", (_ctx, out) => {
      delete out["iss"];
      // Apple's user field, at the first consent: the person's name and address, which NortFox must keep nowhere.
      const named = this.#accounts.get("apple")?.get(this.#lastAppleAccount);
      if (named?.name !== undefined) {
        const [firstName = "", lastName = ""] = named.name.split(" ");
        out["user"] = JSON.stringify({ name: { firstName, lastName }, email: named.email });
      }
    });
    apple.use(async (ctx, next) => {
      await next();
      if (ctx.path === "/.well-known/openid-configuration" && typeof ctx.body === "object" && ctx.body !== null) {
        // Apple's token endpoint, which the front below serves, and no iss in its answers.
        const metadata: Record<string, unknown> = { ...(ctx.body as Record<string, unknown>), token_endpoint: `https://${APPLE_HOST}/auth/token` };
        delete metadata["authorization_response_iss_parameter_supported"];
        ctx.body = metadata;
      }
    });
  }

  /** The account that the last browse at Apple signed in. */
  #lastAppleAccount = "";

  /** The instance that serves a request, by its host and path, and the request's path under the instance. */
  #instanceOf(host: string, path: string): { readonly instance: Instance; readonly rest: string } | undefined {
    const key = HOSTS[host];
    const instance = this.#instances.find((each) => each.key === key && path.startsWith(each.prefix) && (each.prefix === "" || path === each.prefix || path[each.prefix.length] === "/" || path[each.prefix.length] === "?"));
    return instance === undefined ? undefined : { instance, rest: path.slice(instance.prefix.length) || "/" };
  }

  /** Serves one request: Microsoft's and Apple's fronts, the interactions, and each instance. */
  async #dispatch(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const host = header(request, "x-forwarded-host") ?? header(request, "host") ?? "";
    const path = request.url ?? "/";
    if (host === MICROSOFT_HOST && path.startsWith("/common/")) {
      await this.#microsoftFront(request, response, path);
      return;
    }
    if (host === APPLE_HOST && path === "/auth/token" && request.method === "POST") {
      await this.#appleToken(request, response);
      return;
    }
    const served = this.#instanceOf(host, path);
    if (served === undefined) {
      response.statusCode = 404;
      response.end();
      return;
    }
    const { instance, rest } = served;
    if (rest.startsWith("/interaction/")) {
      await this.#interaction(instance, request, response);
      return;
    }
    const url = new URL(rest, "http://here");
    if (url.pathname === "/auth") {
      const nonce = url.searchParams.get("nonce");
      if (nonce !== null) {
        this.nonces.push(nonce);
        keepNonce(nonce);
      }
    }
    if (url.pathname === "/token" && request.method === "POST" && instance.key !== "microsoft" && instance.key !== "apple") {
      this.#count(instance.key);
    }
    // oidc-provider's UserInfo endpoint.
    if (url.pathname === "/me") {
      this.#userInfoRequests.set(instance.key, this.userInfoRequests(instance.key) + 1);
    }
    const raw = request as IncomingMessage & { originalUrl?: string };
    raw.originalUrl = path;
    raw.url = rest;
    instance.provider.callback()(request, response);
  }

  /** An interaction: the account the test's browser names signs in, and approves every scope asked, and picks itself when asked to. */
  async #interaction(instance: Instance, request: IncomingMessage, response: ServerResponse): Promise<void> {
    const details = await instance.provider.interactionDetails(request, response);
    const asked = typeof details.params["prompt"] === "string" ? details.params["prompt"] : "";
    this.prompts.push(asked);
    const key = header(request, "x-test-account") ?? "";
    const known = this.#accounts.get(instance.key)?.get(key);
    const accountId = known?.subject ?? key;
    if (instance.key === "apple") {
      this.#lastAppleAccount = key;
    }
    const grant = new instance.provider.Grant({ accountId, clientId: String(details.params["client_id"]) });
    grant.addOIDCScope(String(details.params["scope"]));
    const grantId = await grant.save();
    await instance.provider.interactionFinished(
      request,
      response,
      { login: { accountId }, consent: { grantId }, ...(asked.split(" ").includes("select_account") ? { select_account: {} } : {}) },
      { mergeWithLastSubmission: false },
    );
  }

  /** Microsoft's common endpoint: its metadata, its authorization endpoint, which goes on to the account's tenant, its token endpoint and its keys. */
  async #microsoftFront(request: IncomingMessage, response: ServerResponse, path: string): Promise<void> {
    const base = `https://${MICROSOFT_HOST}`;
    const url = new URL(path, base);
    const [firstTenant] = Object.values(TENANTS);
    if (url.pathname === "/common/v2.0/.well-known/openid-configuration") {
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          issuer: `${base}/{tenantid}/v2.0`,
          authorization_endpoint: `${base}/common/oauth2/v2.0/authorize`,
          token_endpoint: `${base}/common/oauth2/v2.0/token`,
          jwks_uri: `${base}/common/discovery/v2.0/keys`,
          response_types_supported: ["code", "id_token", "code id_token", "id_token token"],
          response_modes_supported: ["query", "fragment", "form_post"],
          subject_types_supported: ["pairwise"],
          id_token_signing_alg_values_supported: ["RS256"],
          scopes_supported: ["openid", "profile", "email", "offline_access"],
          token_endpoint_auth_methods_supported: ["client_secret_post", "private_key_jwt", "client_secret_basic"],
          claims_supported: ["sub", "iss", "aud", "exp", "iat", "nonce", "preferred_username", "name", "tid", "email"],
        }),
      );
      return;
    }
    if (url.pathname === "/common/oauth2/v2.0/authorize") {
      const account = this.#accounts.get("microsoft")?.get(header(request, "x-test-account") ?? "");
      const tenant = account?.tenant ?? firstTenant;
      this.#tenantOfChallenge.set(url.searchParams.get("code_challenge") ?? "", String(tenant));
      const nonce = url.searchParams.get("nonce");
      if (nonce !== null) {
        this.nonces.push(nonce);
        keepNonce(nonce);
      }
      response.statusCode = 302;
      response.setHeader("location", `${base}/${String(tenant)}/v2.0/auth${url.search}`);
      response.end();
      return;
    }
    if (url.pathname === "/common/oauth2/v2.0/token" && request.method === "POST") {
      this.#count("microsoft");
      const body = await bodyOf(request);
      const verifier = new URLSearchParams(body).get("code_verifier") ?? "";
      keepVerifier(verifier);
      const tenant = this.#tenantOfChallenge.get(challengeOf(verifier)) ?? String(firstTenant);
      await this.#forward(response, `/${tenant}/v2.0/token`, MICROSOFT_HOST, "POST", body);
      return;
    }
    if (url.pathname === "/common/discovery/v2.0/keys") {
      await this.#forward(response, `/${String(firstTenant)}/v2.0/jwks`, MICROSOFT_HOST, "GET");
      return;
    }
    response.statusCode = 404;
    response.end();
  }

  /** Apple's token endpoint: the client secret checked as Apple checks it, and the request then sent on with the client's own secret. */
  async #appleToken(request: IncomingMessage, response: ServerResponse): Promise<void> {
    this.#count("apple");
    const form = new URLSearchParams(await bodyOf(request));
    keepVerifier(form.get("code_verifier") ?? "");
    const secret = form.get("client_secret") ?? "";
    this.appleSecrets.push(secret);
    keepProviderSecret(secret);
    if (!appleTakes(secret, this.#applePublic, form.get("client_id") ?? "")) {
      this.appleRefusals += 1;
      response.statusCode = 400;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ error: "invalid_client" }));
      return;
    }
    form.set("client_secret", this.#appleStaticSecret);
    await this.#forward(response, "/token", APPLE_HOST, "POST", form.toString());
  }

  /** Sends a request on to an instance here, with `host` as its host, and gives its answer back. */
  async #forward(response: ServerResponse, path: string, host: string, method: "GET" | "POST", body?: string): Promise<void> {
    const answer = await send(`${this.origin}${path}`, {
      method,
      headers: { "x-forwarded-host": host, "x-forwarded-proto": "https", ...(body === undefined ? {} : { "content-type": "application/x-www-form-urlencoded" }) },
      ...(body === undefined ? {} : { body }),
    });
    response.statusCode = answer.status;
    response.setHeader("content-type", answer.headers.get("content-type") ?? "application/json");
    response.end(await answer.text());
  }

  /** Whether a URL is the provider's: one of its hosts, over https. */
  #isHere(url: URL): boolean {
    return url.protocol === "https:" && HOSTS[url.host] !== undefined;
  }

  /**
   * The test's browser at the provider: it goes to `location`, which NortFox
   * gave, as `account`, and follows the provider until it leaves for
   * NortFox. It is a browser of its own, with its own cookies there.
   */
  async browse(location: string, account: string): Promise<Arrival> {
    const jar = new Map<string, Map<string, string>>();
    let url = new URL(location);
    for (let hop = 0; hop < 20; hop += 1) {
      if (!this.#isHere(url)) {
        // The code it sends the browser back with, for the secret scans.
        keepProviderSecret(url.searchParams.get("code") ?? "");
        return { kind: "redirect", url };
      }
      const cookies = jar.get(url.host) ?? new Map<string, string>();
      jar.set(url.host, cookies);
      const answer = await send(`${this.origin}${url.pathname}${url.search}`, {
        headers: {
          "x-forwarded-host": url.host,
          "x-forwarded-proto": url.protocol.slice(0, -1),
          "x-test-account": account,
          ...(cookies.size === 0 ? {} : { cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; ") }),
        },
      });
      for (const line of answer.headers.getSetCookie()) {
        const [pair = "", ...attributes] = line.split(";");
        const equals = pair.indexOf("=");
        const name = pair.slice(0, equals).trim();
        const ended = attributes.some((attribute) => /^\s*expires=Thu, 01 Jan 1970/i.test(attribute) || /^\s*max-age=0\s*$/i.test(attribute));
        if (ended) {
          cookies.delete(name);
        } else {
          cookies.set(name, pair.slice(equals + 1).trim());
        }
      }
      const next = answer.headers.get("location");
      if (answer.status >= 300 && answer.status < 400 && next !== null) {
        await answer.body?.cancel();
        url = new URL(next, url);
        continue;
      }
      const page = await answer.text();
      const form = answer.status === 200 ? formOf(page) : undefined;
      if (form?.kind === "form") {
        keepProviderSecret(form.fields["code"] ?? "");
      }
      return form ?? { kind: "error", status: answer.status };
    }
    throw new Error("The test's browser went round at the identity provider.");
  }
}

/** The code and the state of a redirect back, after checking that it goes to `path` at NortFox. */
export function codeAndState(arrival: Arrival, path: string): { readonly code: string; readonly state: string } {
  if (arrival.kind !== "redirect" || arrival.url.pathname !== path) {
    throw new Error(`The provider did not send the browser back to ${path}: ${JSON.stringify(arrival)}`);
  }
  const code = arrival.url.searchParams.get("code");
  const state = arrival.url.searchParams.get("state");
  if (code === null || state === null) {
    throw new Error(`The provider sent the browser back with no code: ${arrival.url.search}`);
  }
  return { code, state };
}
