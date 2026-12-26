// SPDX-License-Identifier: AGPL-3.0-only

// The screens name a permission and a scope by their labels in packages/i18n
// (plan D37), since the web app imports no contract. The Swedish label of a
// right of the catalogue is the catalogue's own word, every permission that
// an operation can need has a label, and the scopes' labels are exactly the
// scopes that a consent may hold: an MCP client's and a compatible client's
// (slice 2e, plan 2.12), so one label serves both on every screen.

import { CATALOGUE_PERMISSIONS, CLIENT_SCOPES, CONSENT_SCOPES, PERMISSIONS } from "@nortfox/contract";
import { sv } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { describe, expect, it } from "vitest";

/** The keys of a catalogue that start with `prefix`, without it. */
function namesOf(catalogue: object, prefix: string): string[] {
  return Object.keys(catalogue)
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length));
}

describe("the permissions' labels", () => {
  it("give each right of the catalogue its own Swedish word", () => {
    for (const { key, label } of CATALOGUE_PERMISSIONS) {
      expect((sv as Readonly<Record<string, unknown>>)[`permission.${key}`], key).toBe(label);
    }
  });

  it("are exactly the rights of the catalogue and the permissions of the operations, in both languages", () => {
    const expected = [...Object.keys(PERMISSIONS), ...CATALOGUE_PERMISSIONS.map((permission) => permission.key)].sort();
    expect(namesOf(sv, "permission.").sort()).toEqual(expected);
    expect(namesOf(en, "permission.").sort()).toEqual(expected);
  });
});

describe("the scopes' labels", () => {
  it("are exactly the scopes that a consent may hold, in the contract's order, in both languages", () => {
    expect(namesOf(sv, "scope.")).toEqual([...CONSENT_SCOPES]);
    expect(namesOf(en, "scope.")).toEqual([...CONSENT_SCOPES]);
  });

  it("give the 13 scopes that were seen on the established consent page its Swedish words", () => {
    const seen = {
      bookkeeping: "Bokföring",
      companyinformation: "Företagsinformation",
      settings: "Inställningar",
      costcenter: "Kostnadsställe",
      project: "Projekt",
      currency: "Valuta",
      supplier: "Leverantör",
      supplierinvoice: "Leverantörsfaktura",
      payment: "Betalningar",
      archive: "Arkivplats",
      inbox: "Inbox",
      connectfile: "Koppla filer",
      profile: "Profil",
    };
    const swedish: Readonly<Record<string, unknown>> = sv;
    expect(Object.fromEntries(Object.keys(seen).map((scope) => [scope, swedish[`scope.${scope}`]]))).toEqual(seen);
  });

  it("tell each scope that a compatible client may ask for apart from every other, in both languages", () => {
    for (const catalogue of [sv, en] as readonly Readonly<Record<string, unknown>>[]) {
      const labels = CLIENT_SCOPES.map((scope) => catalogue[`scope.${scope}`]);
      expect(labels).not.toContain(undefined);
      expect(new Set(labels).size).toBe(CLIENT_SCOPES.length);
    }
  });
});
