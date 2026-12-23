// SPDX-License-Identifier: AGPL-3.0-only

// getLoginMethods (issue #13, L1 and L2, the API's halves; plan D15): the
// login page learns from it which methods the install has beside the
// password. BankID shows only with a provider, which an install has once its
// three BankID settings set one up; each OIDC provider of the providers file
// comes in the file's order with its id, its name and its kind, google,
// microsoft or apple for a preset and oidc for a provider of the install's
// own, and nothing secret.
// Anyone may call it, also before sign-in. The client ids, the secrets and the
// key are made up.

import { generateKeyPairSync } from "node:crypto";
import type { BrandLogo } from "@nortfox/contract";
import { describe, expect, it } from "vitest";
import { buildTestApp, untouchedDatabase } from "../../../test/api.ts";
import { FakeBankId } from "../../../test/bankid.ts";
import { resolveNoActor } from "../../api/context.ts";
import { OidcProviders, type OidcProviderEntry } from "./oidc.ts";

const OWN: OidcProviderEntry = { kind: "oidc", id: "login-example", name: "Login Example", issuer: "https://login.example", clientId: "own-client", clientSecret: "made-up-own-secret" };
const GOOGLE: OidcProviderEntry = { kind: "google", clientId: "google-client", clientSecret: "made-up-google-secret" };
const MICROSOFT: OidcProviderEntry = { kind: "microsoft", clientId: "microsoft-client", clientSecret: "made-up-microsoft-secret", tenants: ["0f1e2d3c-4b5a-4697-8a8b-9c0d1e2f3a4b"] };
const APPLE: OidcProviderEntry = { kind: "apple", clientId: "example.nortfox.signin", key: generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey, keyId: "TESTKEY123", teamId: "TESTTEAM12" };

/** getLoginMethods' answer on an install with these providers, asked with no credential. */
async function methodsOf(options: { readonly bankId?: FakeBankId; readonly oidc?: OidcProviders; readonly brandLogos?: readonly BrandLogo[] } = {}): Promise<{ status: number; body: unknown; asked: readonly string[] }> {
  const database = untouchedDatabase();
  const app = buildTestApp({ database, resolve: resolveNoActor, ...options });
  const response = await app.hono.request("/v1/auth/methods");
  return { status: response.status, body: await response.json(), asked: database.asked };
}

describe("getLoginMethods", () => {
  it("gives no BankID and no OIDC provider on an install with neither, and asks no database", async () => {
    expect(await methodsOf()).toEqual({ status: 200, body: { bankId: false, oidcProviders: [], logos: [] }, asked: [] });
  });

  it("gives BankID with a BankID provider, and a provider of the install's own by its id and name, with the kind oidc and nothing secret", async () => {
    const { body } = await methodsOf({ bankId: new FakeBankId(), oidc: new OidcProviders([OWN]) });
    expect(body).toEqual({ bankId: true, oidcProviders: [{ id: "login-example", name: "Login Example", kind: "oidc" }], logos: [] });
    for (const secret of ["https://login.example", "own-client", "made-up-own-secret"]) {
      expect(JSON.stringify(body)).not.toContain(secret);
    }
  });

  it("gives each preset its kind, in the providers file's order, and none its client, its secret, its key or Microsoft's tenants (L2)", async () => {
    const { body } = await methodsOf({ oidc: new OidcProviders([APPLE, OWN, MICROSOFT, GOOGLE]) });
    expect(body).toEqual({
      bankId: false,
      oidcProviders: [
        { id: "apple", name: "Apple", kind: "apple" },
        { id: "login-example", name: "Login Example", kind: "oidc" },
        { id: "microsoft", name: "Microsoft", kind: "microsoft" },
        { id: "google", name: "Google", kind: "google" },
      ],
      logos: [],
    });
    for (const row of (body as { oidcProviders: object[] }).oidcProviders) {
      expect(Object.keys(row)).toEqual(["id", "name", "kind"]);
    }
    for (const secret of ["google-client", "made-up-google-secret", "microsoft-client", "0f1e2d3c-4b5a-4697-8a8b-9c0d1e2f3a4b", "example.nortfox.signin", "TESTKEY123", "TESTTEAM12", "issuer", "tenants"]) {
      expect(JSON.stringify(body)).not.toContain(secret);
    }
  });

  it("gives the brands whose logo file passed the check at start, as the server's options hold them (L2, D51)", async () => {
    const { body } = await methodsOf({ oidc: new OidcProviders([GOOGLE, APPLE]), brandLogos: ["bankid", "google", "apple"] });
    expect(body).toMatchObject({ logos: ["bankid", "google", "apple"] });
  });
});
