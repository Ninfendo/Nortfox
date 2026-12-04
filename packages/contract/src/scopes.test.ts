// SPDX-License-Identifier: AGPL-3.0-only

// The scopes (issue 12, "Scopes"; plan 2.11; open point 14). SCOPES holds
// the established API's names that the plan's modules use, also those that
// no operation names yet, since slice 2e takes them in its login flow, and
// NortFox's own scope of each module that the established API has none for,
// integrations among them (slice 2e, open point 9). CLIENT_SCOPES holds the
// scopes a compatible client may register: every established name but the
// brand name, and none of NortFox's own (open point 3). Both lists are
// pinned here, so a new scope or a rename changes this test.

import { describe, expect, it } from "vitest";
import * as contract from "./index.ts";
import { CLIENT_SCOPES, CONSENT_SCOPES, SCOPES } from "./scopes.ts";

describe("SCOPES", () => {
  it("holds the established API's names, NortFox's own per module, in the issue's order", () => {
    expect(SCOPES).toEqual([
      "companyinformation",
      "profile",
      "companies",
      "users",
      "tokens",
      "bookkeeping",
      "settings",
      "costcenter",
      "project",
      "currency",
      "supplier",
      "supplierinvoice",
      "payment",
      "connectfile",
      "inbox",
      "archive",
      "deletevoucher",
      "integrations",
    ]);
  });

  it("holds integrations, NortFox's own scope of the compatible API's clients", () => {
    expect(SCOPES).toContain("integrations");
  });

  it("names each scope once, in the small letters a to z alone, the form that access.api_tokens takes", () => {
    expect(new Set(SCOPES).size).toBe(SCOPES.length);
    for (const scope of SCOPES) {
      expect(scope).toMatch(/^[a-z]+$/);
    }
  });

  it("is case-sensitive: a name that differs only in letter case is no scope", () => {
    const names: readonly string[] = SCOPES;
    expect(names).toContain("profile");
    expect(names).not.toContain("Profile");
    expect(names).not.toContain("PROFILE");
    expect(names).not.toContain("companyInformation");
  });

  it("is what the package exports", () => {
    expect(contract.SCOPES).toBe(SCOPES);
  });
});

describe("CLIENT_SCOPES", () => {
  it("holds the established API's 27 scope names but its brand name, in the order of the alphabet", () => {
    expect(CLIENT_SCOPES).toEqual([
      "archive",
      "article",
      "assets",
      "bookkeeping",
      "companyinformation",
      "connectfile",
      "costcenter",
      "currency",
      "customer",
      "deletevoucher",
      "developerapi",
      "inbox",
      "invoice",
      "offer",
      "order",
      "payment",
      "price",
      "print",
      "profile",
      "project",
      "salary",
      "settings",
      "supplier",
      "supplierinvoice",
      "timereporting",
      "warehouse",
      "warehousecustomdocument",
    ]);
    expect(CLIENT_SCOPES).toHaveLength(27);
    expect([...CLIENT_SCOPES].sort()).toEqual([...CLIENT_SCOPES]);
  });

  it("names each scope once, in the small letters a to z alone, the form that the tables take", () => {
    expect(new Set(CLIENT_SCOPES).size).toBe(CLIENT_SCOPES.length);
    for (const scope of CLIENT_SCOPES) {
      expect(scope).toMatch(/^[a-z]+$/);
    }
  });

  it("holds none of NortFox's own scopes, so a compatible client never reaches /v1's own modules", () => {
    for (const own of ["companies", "users", "tokens", "integrations"]) {
      expect(CLIENT_SCOPES as readonly string[]).not.toContain(own);
    }
  });

  it("holds every established name that SCOPES holds", () => {
    const own = new Set(["companies", "users", "tokens", "integrations"]);
    expect(SCOPES.filter((scope) => !own.has(scope)).filter((scope) => !(CLIENT_SCOPES as readonly string[]).includes(scope))).toEqual([]);
  });

  it("gives a consent every name of both lists, each once, SCOPES first", () => {
    expect(CONSENT_SCOPES.slice(0, SCOPES.length)).toEqual([...SCOPES]);
    expect(new Set(CONSENT_SCOPES)).toEqual(new Set([...SCOPES, ...CLIENT_SCOPES]));
    expect(new Set(CONSENT_SCOPES).size).toBe(CONSENT_SCOPES.length);
  });

  it("is what the package exports", () => {
    expect(contract.CLIENT_SCOPES).toBe(CLIENT_SCOPES);
    expect(contract.CONSENT_SCOPES).toBe(CONSENT_SCOPES);
  });
});
