// SPDX-License-Identifier: AGPL-3.0-only

// The install's OIDC providers as the server names them (plan 2.17): each
// preset with its name and kind, a provider of the install's own with its
// own name and the kind oidc, and the addresses a provider brings the
// browser back to. Two entries of one id are refused, and a provider that
// the install does not set up gives no address and no account: the handlers
// refuse it with oidc-not-configured before they ask. The client
// authenticates at a provider of the install's own as its discovery document
// lists, and at a preset with the secret in the form. The client ids, the
// secrets and the key are made up.

import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import type { CustomFetch } from "openid-client";
import { describe, expect, it } from "vitest";
import { ENTRY_FIELDS } from "../../config.ts";
import { OIDC_PRESETS, OidcProviders, redirectUriOf, type OidcProviderEntry } from "./oidc.ts";

const ENTRIES: readonly OidcProviderEntry[] = [
  { kind: "oidc", id: "login-example", name: "Login Example", issuer: "https://login.example", clientId: "own-client", clientSecret: "made-up-own-secret" },
  { kind: "google", clientId: "google-client", clientSecret: "made-up-google-secret" },
  { kind: "microsoft", clientId: "microsoft-client", clientSecret: "made-up-microsoft-secret", tenants: ["0f1e2d3c-4b5a-4697-8a8b-9c0d1e2f3a4b"] },
  { kind: "apple", clientId: "example.nortfox.signin", key: generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey, keyId: "TESTKEY123", teamId: "TESTTEAM12" },
];

describe("the install's OIDC providers", () => {
  // The header comment of oidc.ts says what an entry of each kind takes, as config.ts reads the providers file (issue 118).
  it("are described in oidc.ts's header comment with each kind's fields, as the providers file takes them", () => {
    const source = readFileSync(new URL("./oidc.ts", import.meta.url), "utf8");
    const header = source
      .slice(0, source.indexOf("\nimport "))
      .split(/\r?\n/)
      .map((line) => line.replace(/^\/\/ ?/, ""))
      .join(" ")
      .replace(/\s+/g, " ");
    for (const kind of ["google", "microsoft", "apple"] as const) {
      expect(header, kind).toContain(`${kind} with {${ENTRY_FIELDS[kind].join(", ")}}`);
    }
    expect(header).toContain(`a provider of the install's own, with {${ENTRY_FIELDS.oidc.join(", ")}}`);
    expect(header).not.toContain("with only the client id and the secret");
  });

  it("name each preset by NortFox's name and kind, and a provider of the install's own by its own name and the kind oidc", () => {
    const providers = new OidcProviders(ENTRIES);
    expect(["login-example", "google", "microsoft", "apple", "nowhere"].map((id) => providers.info(id))).toEqual([
      { id: "login-example", name: "Login Example", kind: "oidc" },
      { id: "google", name: "Google", kind: "google" },
      { id: "microsoft", name: "Microsoft", kind: "microsoft" },
      { id: "apple", name: "Apple", kind: "apple" },
      undefined,
    ]);
    expect(Object.fromEntries(Object.entries(OIDC_PRESETS).map(([id, preset]) => [id, preset.issuer]))).toEqual({
      google: "https://accounts.google.com",
      microsoft: "https://login.microsoftonline.com/common/v2.0",
      apple: "https://appleid.apple.com",
    });
  });

  it("list every provider as info names it, in the providers file's order", () => {
    const providers = new OidcProviders(ENTRIES);
    expect(providers.list()).toEqual(["login-example", "google", "microsoft", "apple"].map((id) => providers.info(id)));
    expect(new OidcProviders([...ENTRIES].reverse()).list().map((provider) => provider.id)).toEqual(["apple", "microsoft", "google", "login-example"]);
    expect(new OidcProviders([]).list()).toEqual([]);
  });

  it("refuses two entries of one id", () => {
    expect(() => new OidcProviders([...ENTRIES, { kind: "google", clientId: "another-client", clientSecret: "another-made-up-secret" }])).toThrow("Two OIDC providers have the same id.");
  });

  it("gives a provider that the install does not set up no address and no account, and asks nothing", async () => {
    // A fetch that fails the test if any provider is asked.
    const providers = new OidcProviders(ENTRIES, { fetch: () => Promise.reject(new Error("No provider is asked.")) });
    await expect(providers.authorizationUrl("nowhere", "login", { redirectUri: "https://nortfox.example/x", state: "s", nonce: "n", codeChallenge: "c" })).rejects.toThrow(
      "The OIDC provider nowhere is not set up.",
    );
    await expect(providers.exchange("nowhere", "login", "https://nortfox.example/x", { state: "s" }, { state: "s", nonce: "n", codeVerifier: "v" })).rejects.toThrow(
      "The OIDC provider nowhere is not set up.",
    );
  });

  it("brings the browser back to completeOidcLogin for a sign-in, and to the web app's page for a link, or Apple's to the server's form route", () => {
    expect(redirectUriOf("https://nortfox.example", "google", "login")).toBe("https://nortfox.example/v1/auth/oidc/google/callback");
    expect(redirectUriOf("https://nortfox.example", "apple", "login")).toBe("https://nortfox.example/v1/auth/oidc/apple/callback");
    expect(redirectUriOf("https://nortfox.example", "google", "link")).toBe("https://nortfox.example/me/oidc/google/callback");
    expect(redirectUriOf("https://nortfox.example", "apple", "link")).toBe("https://nortfox.example/v1/me/oidc/apple/callback");
  });
});

/** How a token request authenticated: the client id and secret of its HTTP Basic header, each form-decoded as RFC 6749 2.3.1 asks, and the client_secret of its form. */
interface Authenticated {
  readonly basic: readonly string[] | null;
  readonly clientSecret: string | null;
}

/** The client id and secret of an Authorization header of the Basic scheme, or null for none. */
function basicOf(header: string | null): readonly string[] | null {
  if (header === null) {
    return null;
  }
  const [scheme, credentials = ""] = header.split(" ");
  expect(scheme).toBe("Basic");
  return Buffer.from(credentials, "base64")
    .toString("utf8")
    .split(":")
    .map((part) => decodeURIComponent(part.replaceAll("+", " ")));
}

/**
 * A provider at `issuer` whose discovery document lists `methods` as the
 * client authentications of its token endpoint, or names none, and whose
 * token endpoint refuses every code with `refusal`, by default invalid_grant:
 * the token requests it got, each as it authenticated.
 */
function providerListing(
  issuer: string,
  methods: readonly string[] | undefined,
  refusal: () => Response = () => Response.json({ error: "invalid_grant" }, { status: 400 }),
): { readonly fetch: CustomFetch; readonly requests: Authenticated[] } {
  const requests: Authenticated[] = [];
  const fetch: CustomFetch = (url, options) => {
    if (new URL(url).pathname === "/.well-known/openid-configuration") {
      return Promise.resolve(
        Response.json({
          issuer,
          authorization_endpoint: `${issuer}/auth`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          response_types_supported: ["code"],
          subject_types_supported: ["public"],
          id_token_signing_alg_values_supported: ["RS256"],
          ...(methods === undefined ? {} : { token_endpoint_auth_methods_supported: methods }),
        }),
      );
    }
    // openid-client sends a token request's form as URLSearchParams.
    const form = options.body instanceof URLSearchParams ? options.body : new URLSearchParams();
    requests.push({ basic: basicOf(new Headers(options.headers).get("authorization")), clientSecret: form.get("client_secret") });
    return Promise.resolve(refusal());
  };
  return { fetch, requests };
}

describe("the client's authentication at a provider's token endpoint", () => {
  const basic = { basic: ["own-client", "made-up-own-secret"], clientSecret: null };
  const post = { basic: null, clientSecret: "made-up-own-secret" };

  // OIDC Core 9 and OIDC Discovery: a client that names no method, and a provider that lists none, mean client_secret_basic, which every provider takes (RFC 6749 2.3.1).
  it.each([
    ["names no method", undefined, basic],
    ["lists client_secret_basic alone", ["client_secret_basic"], basic],
    ["lists both", ["client_secret_post", "client_secret_basic"], basic],
    ["lists neither", ["private_key_jwt"], basic],
    ["lists client_secret_post and not client_secret_basic", ["client_secret_post", "private_key_jwt"], post],
  ] as const)("sends a provider of the install's own whose discovery document %s the secret as it lists", async (_case, methods, expected) => {
    const provider = providerListing("https://login.example", methods);
    const providers = new OidcProviders(ENTRIES.filter((entry) => entry.kind === "oidc"), { fetch: provider.fetch });
    const back = { code: "a-code-of-the-provider", state: "a-state" };
    expect(await providers.exchange("login-example", "login", "https://nortfox.example/v1/auth/oidc/login-example/callback", back, { state: "a-state", nonce: "a-nonce", codeVerifier: "v".repeat(43) })).toBeUndefined();
    expect(provider.requests).toEqual([expected]);
  });

  it("sends the google preset's secret in the form, as Google takes it", async () => {
    const provider = providerListing("https://accounts.google.com", ["client_secret_post", "client_secret_basic"]);
    const providers = new OidcProviders(ENTRIES.filter((entry) => entry.kind === "google"), { fetch: provider.fetch });
    const back = { code: "a-code-of-the-provider", state: "a-state" };
    expect(await providers.exchange("google", "login", "https://nortfox.example/v1/auth/oidc/google/callback", back, { state: "a-state", nonce: "a-nonce", codeVerifier: "v".repeat(43) })).toBeUndefined();
    expect(provider.requests).toEqual([{ basic: null, clientSecret: "made-up-google-secret" }]);
  });

  // RFC 6749 5.2: a provider answers a client that authenticated by HTTP Basic, and that it refuses, with 401 and a challenge, which may name no error.
  it.each([
    ["names its error", 'Basic realm="https://login.example", error="invalid_client"', "the provider answered invalid_client"],
    ["names none", 'Basic realm="https://login.example"', "the provider answered with a challenge"],
  ])("reports a 401 whose challenge %s as the install's failure, by its error alone", async (_case, challenge, kind) => {
    const provider = providerListing("https://login.example", ["client_secret_basic"], () => Response.json({ error: "invalid_client" }, { status: 401, headers: { "www-authenticate": challenge } }));
    const providers = new OidcProviders(ENTRIES.filter((entry) => entry.kind === "oidc"), { fetch: provider.fetch });
    const back = { code: "a-code-of-the-provider", state: "a-state" };
    await expect(providers.exchange("login-example", "login", "https://nortfox.example/v1/auth/oidc/login-example/callback", back, { state: "a-state", nonce: "a-nonce", codeVerifier: "v".repeat(43) })).rejects.toThrow(
      `The OIDC provider login-example failed at its token: ${kind}.`,
    );
  });
});
