// SPDX-License-Identifier: AGPL-3.0-only

// The clients of the compatible API in the registry (slice 2e, Clients; plan
// D17, D21, D30 to D32). A client has a public id, nfg_ and 8 letters and
// digits, and a secret, nfx_ and 28, the established lengths (the owner's
// choice B of 2026-12-03). It registers scopes of CLIENT_SCOPES alone, and
// one redirect URI: https, or http to a loopback host, with no fragment.
// Registering a client and giving it a new secret need a browser session, so
// their answers, which hold the secret, reach no token. The other four acts
// name the scope integrations. Every act needs clients:admin.

import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { bodySchema, outputSchema, paramsSchema } from "../operation.ts";
import { fieldIssues } from "../problem.ts";
import { CLIENT_SCOPES } from "../scopes.ts";
import { Client, NewClient, createClient, deleteClient, getClient, listClients, rotateClientSecret, updateClient } from "./clients.ts";

/** A good body of createClient: a made-up program. */
const GOOD = {
  name: "Testprogrammet",
  redirectUri: "https://program.example.com/callback",
  scopes: ["bookkeeping", "companyinformation"],
  pkceRequired: false,
  serviceAccountsAllowed: true,
} as const;

/** The pointers and codes of a failed parse, or [] when it passes. */
function problemsOf(schema: z.ZodType | undefined, value: unknown): { readonly pointer: string; readonly code: string }[] {
  const parsed = schema?.safeParse(value, { reportInput: true });
  if (parsed === undefined) {
    throw new Error("The operation has no such schema.");
  }
  return parsed.success ? [] : fieldIssues(parsed.error.issues).map((issue) => ({ pointer: issue.pointer, code: issue.code }));
}

/** A client as an answer gives it. */
const ANSWER = {
  clientId: "nfg_Ab3dE5gH",
  name: "Testprogrammet",
  redirectUri: "https://program.example.com/callback",
  scopes: ["bookkeeping"],
  pkceRequired: true,
  serviceAccountsAllowed: false,
  createdAt: "2090-03-15T10:00:00.000Z",
};

describe("the clients' operations", () => {
  it("give a client its facts in the issue's order, and a new client its secret beside them", () => {
    expect(Object.keys(Client.shape)).toEqual(["clientId", "name", "redirectUri", "scopes", "pkceRequired", "serviceAccountsAllowed", "createdAt"]);
    expect(Object.keys(NewClient.shape)).toEqual([...Object.keys(Client.shape), "clientSecret"]);
    expect(outputSchema(createClient)).toBe(NewClient);
    expect(outputSchema(rotateClientSecret)).toBe(NewClient);
    expect(outputSchema(getClient)).toBe(Client);
    expect(outputSchema(updateClient)).toBe(Client);
  });

  it("take a client id of nfg_ and 8 letters and digits, and a secret of nfx_ and 28, and no other form (D17)", () => {
    expect(Client.safeParse(ANSWER).success).toBe(true);
    for (const clientId of ["nfg_12345678", "nfg_ABCDEFGH", "nfg_abcdefgh", "nfg_a1B2c3D4"]) {
      expect(Client.safeParse({ ...ANSWER, clientId }).success, clientId).toBe(true);
      expect(problemsOf(paramsSchema(getClient), { clientId }), clientId).toEqual([]);
    }
    for (const clientId of ["nfg_Ab3dE5g_", "nfg_Ab3dE5g-", "nfg_Ab3dE5g", "nfg_Ab3dE5gHi", "nfk_Ab3dE5gH", "Ab3dE5gH1234", "nfg_Ab3dE5gH\n", ""]) {
      expect(Client.safeParse({ ...ANSWER, clientId }).success, clientId).toBe(false);
      expect(problemsOf(paramsSchema(getClient), { clientId }), clientId).toEqual([{ pointer: "/clientId", code: "bad-format" }]);
    }
    const secret = `nfx_${"aB3".repeat(9)}x`;
    expect(secret).toHaveLength(32);
    expect(NewClient.safeParse({ ...ANSWER, clientSecret: secret }).success).toBe(true);
    for (const clientSecret of [`nfx_${"a".repeat(27)}_`, `nfx_${"a".repeat(27)}-`, `nfx_${"a".repeat(27)}`, `nfx_${"a".repeat(29)}`, `nfx_${"a".repeat(43)}`, `nfg_${"a".repeat(28)}`]) {
      expect(NewClient.safeParse({ ...ANSWER, clientSecret }).success, clientSecret).toBe(false);
    }
  });

  it("take a name of 1 to 100 characters on one line, and the two settings as booleans", () => {
    const body = bodySchema(createClient);
    expect(problemsOf(body, GOOD)).toEqual([]);
    expect(problemsOf(body, { ...GOOD, name: "" })).toEqual([{ pointer: "/name", code: "too-short" }]);
    expect(problemsOf(body, { ...GOOD, name: "a".repeat(101) })).toEqual([{ pointer: "/name", code: "too-long" }]);
    expect(problemsOf(body, { ...GOOD, name: "Två\nrader" })).toEqual([{ pointer: "/name", code: "invalid-value" }]);
    expect(problemsOf(body, { ...GOOD, pkceRequired: "yes" })).toEqual([{ pointer: "/pkceRequired", code: "invalid-type" }]);
    expect(problemsOf(body, { name: GOOD.name, redirectUri: GOOD.redirectUri, scopes: GOOD.scopes })).toEqual([
      { pointer: "/pkceRequired", code: "missing-field" },
      { pointer: "/serviceAccountsAllowed", code: "missing-field" },
    ]);
    expect(problemsOf(body, { ...GOOD, secret: "x" })).toEqual([{ pointer: "/secret", code: "unknown-field" }]);
  });

  it("take scopes of CLIENT_SCOPES alone: one of NortFox's own, a name in another case and an unknown name are invalid-value at their pointer", () => {
    const body = bodySchema(createClient);
    expect(problemsOf(body, { ...GOOD, scopes: [...CLIENT_SCOPES] })).toEqual([]);
    for (const scope of ["integrations", "tokens", "companies", "users", "Bookkeeping", "nosuchscope", ""]) {
      expect(problemsOf(body, { ...GOOD, scopes: ["bookkeeping", scope] }), scope).toEqual([{ pointer: "/scopes/1", code: "invalid-value" }]);
      expect(problemsOf(bodySchema(updateClient), { scopes: [scope] }), scope).toEqual([{ pointer: "/scopes/0", code: "invalid-value" }]);
    }
    expect(problemsOf(body, { ...GOOD, scopes: [] })).toEqual([{ pointer: "/scopes", code: "too-short" }]);
    expect(problemsOf(body, { ...GOOD, scopes: [...CLIENT_SCOPES, "bookkeeping"] })).toEqual([{ pointer: "/scopes", code: "too-long" }]);
  });

  it("take a redirect URI that is https, or http to a loopback host, with no fragment (D21)", () => {
    const body = bodySchema(createClient);
    for (const redirectUri of [
      "https://program.example.com/callback",
      "https://program.example.com:8443/callback?from=nortfox",
      "https://192.0.2.10/callback",
      "http://127.0.0.1:53682/callback",
      "http://[::1]/callback",
      "http://localhost:8080/",
    ]) {
      expect(problemsOf(body, { ...GOOD, redirectUri }), redirectUri).toEqual([]);
      expect(problemsOf(bodySchema(updateClient), { redirectUri }), redirectUri).toEqual([]);
    }
    for (const redirectUri of [
      "http://program.example.com/callback",
      "http://192.0.2.10/callback",
      "https://program.example.com/callback#part",
      "https://program.example.com/#",
      "ftp://program.example.com/",
      "https://user@program.example.com/",
      "https://program.example.com/a b",
      "https://program.example.com/ä",
      "program.example.com/callback",
      `https://program.example.com/${"a".repeat(2000)}`,
      "",
    ]) {
      expect(problemsOf(body, { ...GOOD, redirectUri }), redirectUri).toEqual([{ pointer: "/redirectUri", code: "invalid-value" }]);
      expect(problemsOf(bodySchema(updateClient), { redirectUri }), redirectUri).toEqual([{ pointer: "/redirectUri", code: "invalid-value" }]);
    }
  });

  it("let updateClient change any of the five fields alone, and nothing else", () => {
    const body = bodySchema(updateClient);
    expect(problemsOf(body, {})).toEqual([]);
    for (const [field, value] of Object.entries(GOOD)) {
      expect(problemsOf(body, { [field]: value }), field).toEqual([]);
    }
    expect(problemsOf(body, { clientId: "nfg_Ab3dE5gH" })).toEqual([{ pointer: "/clientId", code: "unknown-field" }]);
    expect(problemsOf(body, { createdAt: "2090-03-15T10:00:00.000Z" })).toEqual([{ pointer: "/createdAt", code: "unknown-field" }]);
  });

  it("mark the secret of the two answers that give one, and need clients:admin for every act", () => {
    for (const operation of [createClient, rotateClientSecret]) {
      expect(operation["x-nortfox"].secretOutput, operation.operationId).toEqual(["/clientSecret"]);
      expect(operation["x-nortfox"].session, operation.operationId).toBe("only");
      expect(operation["x-nortfox"].scope, operation.operationId).toBeNull();
    }
    for (const operation of [listClients, getClient, updateClient, deleteClient]) {
      expect(operation["x-nortfox"].secretOutput, operation.operationId).toEqual([]);
      expect(operation["x-nortfox"].session, operation.operationId).toBeNull();
      expect(operation["x-nortfox"].scope, operation.operationId).toBe("integrations");
    }
    for (const operation of [createClient, listClients, getClient, updateClient, rotateClientSecret, deleteClient]) {
      expect(operation["x-nortfox"].permission, operation.operationId).toBe("clients:admin");
      expect(operation["x-nortfox"].assistant, operation.operationId).toBe(false);
    }
  });

  it("say in their descriptions that a token, an MCP token and a session from a BankID login neither register a client nor give it a new secret", () => {
    for (const operation of [createClient, rotateClientSecret]) {
      expect(operation.description, operation.operationId).toContain("a token is refused it with 403 session-required");
      expect(operation.description, operation.operationId).toContain("A session from a BankID login gets 422 bankid-session-not-allowed, and nothing changes.");
      expect(operation["x-nortfox"].tool, operation.operationId).toContain("this tool refuses a call that comes with a token");
    }
    for (const operation of [getClient, updateClient, rotateClientSecret, deleteClient]) {
      expect(operation.description, operation.operationId).toContain("422 client-not-found");
    }
  });
});
