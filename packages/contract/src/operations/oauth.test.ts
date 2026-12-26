// SPDX-License-Identifier: AGPL-3.0-only

// The person's step of an authorization request in the registry (issue 12,
// OAuth for MCP clients 3; slice 2e, part 4a, plan 2.12 and D19). Its three
// operations take an MCP client's request, nfq_, and a compatible client's,
// nfw_, and no other token. A compatible client asks for scopes of
// CLIENT_SCOPES, in an order of its own, which the request keeps. The three
// sign-ins that a consent page starts take either id too, so the sign-in
// names the client as its application.

import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { bodySchema, outputSchema, paramsSchema, querySchema } from "../operation.ts";
import { CLIENT_SCOPES, CONSENT_SCOPES, SCOPES } from "../scopes.ts";
import { loginWithPassword, startBankIdLogin, startOidcLogin } from "./auth.ts";
import { AuthorizationRequest, approveAuthorizationRequest, denyAuthorizationRequest, getAuthorizationRequest } from "./oauth.ts";

const KEY = "A".repeat(43);

/** A request as an answer gives it. */
const ANSWER = {
  kind: "compatible",
  clientName: "Testprogrammet",
  redirectHost: "program.example.com",
  scopes: ["companyinformation", "archive"],
  serviceAccount: false,
  companies: [],
};

/** Whether `schema` takes `value`. */
function takes(schema: z.ZodType | undefined, value: unknown): boolean {
  if (schema === undefined) {
    throw new Error("The operation has no such schema.");
  }
  return schema.safeParse(value).success;
}

describe("the person's step of an authorization request", () => {
  it.each([getAuthorizationRequest, approveAuthorizationRequest, denyAuthorizationRequest].map((operation) => [operation.operationId, operation] as const))(
    "%s takes the id of an MCP client's request and of a compatible client's, and no other token",
    (_id, operation) => {
      const params = paramsSchema(operation);
      for (const requestId of [`nfq_${KEY}`, `nfw_${KEY}`]) {
        expect(takes(params, { requestId }), requestId).toBe(true);
      }
      for (const requestId of [`nfa_${KEY}`, `nfl_${KEY}`, `nfe_${"0".repeat(36)}`, "nfg_Ab3dE5gH", `nf[_${KEY}`, `nf_${KEY}`, `nfqw_${KEY}`, `nfw_${KEY}A`, `nfw_${KEY.slice(1)}`, `NFW_${KEY}`, ` nfw_${KEY}`, ""]) {
        expect(takes(params, { requestId }), requestId).toBe(false);
      }
    },
  );

  it.each([
    ["loginWithPassword", bodySchema(loginWithPassword), { identifier: "alva.berg@example.com", password: "mitt-lösenord-här" }],
    ["startBankIdLogin", bodySchema(startBankIdLogin), { kind: "other-device" }],
    ["startOidcLogin", querySchema(startOidcLogin), {}],
  ] as const)("%s takes the id of either kind of request, or none, and no other token", (_id, schema, given) => {
    expect(takes(schema, given)).toBe(true);
    for (const authorizationRequestId of [`nfq_${KEY}`, `nfw_${KEY}`]) {
      expect(takes(schema, { ...given, authorizationRequestId }), authorizationRequestId).toBe(true);
    }
    for (const authorizationRequestId of [`nfa_${KEY}`, `nfl_${KEY}`, `nfqw_${KEY}`, `nfw_${KEY}A`, `NFW_${KEY}`, ""]) {
      expect(takes(schema, { ...given, authorizationRequestId }), authorizationRequestId).toBe(false);
    }
  });

  it("gives a request its kind, and whether it is for the client's service account", () => {
    expect(outputSchema(getAuthorizationRequest)).toBe(AuthorizationRequest);
    expect(Object.keys(AuthorizationRequest.shape)).toEqual(["kind", "clientName", "redirectHost", "scopes", "serviceAccount", "companies"]);
    for (const kind of ["mcp", "compatible"]) {
      expect(takes(AuthorizationRequest, { ...ANSWER, kind }), kind).toBe(true);
    }
    for (const lacking of ["kind", "serviceAccount"] as const) {
      expect(takes(AuthorizationRequest, { ...ANSWER, [lacking]: undefined }), lacking).toBe(false);
    }
    expect(takes(AuthorizationRequest, { ...ANSWER, kind: "user" })).toBe(false);
  });

  it("gives every scope that a client may ask for, in any order, and says that a compatible client's keep the order it asked in", () => {
    expect(takes(AuthorizationRequest, { ...ANSWER, scopes: [...CLIENT_SCOPES].reverse() })).toBe(true);
    expect(takes(AuthorizationRequest, { ...ANSWER, kind: "mcp", scopes: [...SCOPES] })).toBe(true);
    expect(takes(AuthorizationRequest, { ...ANSWER, scopes: ["allt"] })).toBe(false);
    expect(AuthorizationRequest.shape.scopes.meta()?.description).toBe(
      "The scopes the client asks for, each once: an MCP client's in the order of the list of scopes, every scope when it named none; a compatible client's in the order it asked for them.",
    );
  });

  it("approves any scope that a consent may hold, and one at least", () => {
    const approve = bodySchema(approveAuthorizationRequest);
    const companyId = "0b1c2d3e-4f50-4617-8899-aabbccddeeff";
    expect(takes(approve, { companyId, scopes: [...CONSENT_SCOPES] })).toBe(true);
    for (const scope of CONSENT_SCOPES) {
      expect(takes(approve, { companyId, scopes: [scope] }), scope).toBe(true);
    }
    expect(takes(approve, { companyId, scopes: [] })).toBe(false);
    expect(takes(approve, { companyId, scopes: [...CONSENT_SCOPES, "profile"] })).toBe(false);
    expect(takes(approve, { companyId, scopes: ["allt"] })).toBe(false);
  });
});
