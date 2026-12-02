// SPDX-License-Identifier: AGPL-3.0-only

// The install's OIDC providers as the server names them (plan 2.17): each
// preset with its name and kind, a provider of the install's own with its
// own name and the kind oidc, and the addresses a provider brings the
// browser back to. Two entries of one id are refused, and a provider that
// the install does not set up gives no address and no account: the handlers
// refuse it with oidc-not-configured before they ask. The client ids, the
// secrets and the key are made up.

import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { OIDC_PRESETS, OidcProviders, redirectUriOf, type OidcProviderEntry } from "./oidc.ts";

const ENTRIES: readonly OidcProviderEntry[] = [
  { kind: "oidc", id: "login-example", name: "Login Example", issuer: "https://login.example", clientId: "own-client", clientSecret: "made-up-own-secret" },
  { kind: "google", clientId: "google-client", clientSecret: "made-up-google-secret" },
  { kind: "microsoft", clientId: "microsoft-client", clientSecret: "made-up-microsoft-secret", tenants: ["0f1e2d3c-4b5a-4697-8a8b-9c0d1e2f3a4b"] },
  { kind: "apple", clientId: "example.nortfox.signin", key: generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey, keyId: "TESTKEY123", teamId: "TESTTEAM12" },
];

describe("the install's OIDC providers", () => {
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

  it("refuses two entries of one id", () => {
    expect(() => new OidcProviders([...ENTRIES, { kind: "google", clientId: "another-client", clientSecret: "another-made-up-secret" }])).toThrow("Two OIDC providers have the same id.");
  });

  it("gives a provider that the install does not set up no address and no account, and asks nothing", async () => {
    // A fetch that fails the test if any provider is asked.
    const providers = new OidcProviders(ENTRIES, { fetch: () => Promise.reject(new Error("No provider is asked.")) });
    await expect(providers.authorizationUrl("nowhere", "login", { redirectUri: "https://nortfox.example/x", state: "s", nonce: "n", codeChallenge: "c" })).rejects.toThrow(
      "The OIDC provider nowhere is not set up.",
    );
    await expect(providers.exchange("nowhere", "https://nortfox.example/x", { state: "s" }, { state: "s", nonce: "n", codeVerifier: "v" })).rejects.toThrow(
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
