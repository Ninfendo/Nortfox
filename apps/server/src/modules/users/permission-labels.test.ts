// SPDX-License-Identifier: AGPL-3.0-only

// The screens name a permission and a scope by their labels in packages/i18n
// (plan D37), since the web app imports no contract. The Swedish label of a
// right of the catalogue is the catalogue's own word, every permission that
// an operation can need has a label, and the scopes' labels are exactly the
// contract's scopes.

import { CATALOGUE_PERMISSIONS, PERMISSIONS, SCOPES } from "@nortfox/contract";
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
  it("are exactly the contract's scopes, in its order, in both languages", () => {
    expect(namesOf(sv, "scope.")).toEqual([...SCOPES]);
    expect(namesOf(en, "scope.")).toEqual([...SCOPES]);
  });
});
