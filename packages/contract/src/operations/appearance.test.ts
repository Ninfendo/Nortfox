// SPDX-License-Identifier: AGPL-3.0-only

// The appearance's shapes (issue #13, I7's contract half; plan D11): each
// setting's value is an id of the engine's catalogue, so a value outside
// it, CSS text among them, is refused with 400 invalid-value at its field's
// pointer, in each field, Talformat's among them. The one-key shortcuts
// switch is a boolean: another value is invalid-type. An extra field is
// unknown-field. A setting left out is invalid-value, as for every enum of
// the contract, and the switch left out is missing-field: a save names
// every value. The shapes use no anyOf and no nullable field, which the
// client's generator refuses.

import { APPEARANCE_SETTINGS, DEFAULT_APPEARANCE, LOCKS } from "@nortfox/engine";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { bodySchema, outputSchema } from "../operation.ts";
import { fieldIssues } from "../problem.ts";
import { jsonSchemaOf } from "../tool-schema.ts";
import { AppearanceCatalogue, AppearanceValues, MyAppearance, getAppearanceCatalogue, getMyAppearance, resetMyAppearance, updateMyAppearance } from "./appearance.ts";
import { BRAND_LOGOS, LoginMethods, getLoginMethods } from "./auth.ts";

/** The field problems of a save's body, as /v1 and MCP answer them, without their texts. */
function problemsOf(body: unknown): { code: string; pointer: string }[] {
  const parsed = (bodySchema(updateMyAppearance) ?? z.never()).safeParse(body, { reportInput: true });
  return parsed.success ? [] : fieldIssues(parsed.error.issues).map(({ code, pointer }) => ({ code, pointer }));
}

const SETTINGS = Object.keys(APPEARANCE_SETTINGS) as (keyof typeof APPEARANCE_SETTINGS)[];

/** Every key of a JSON Schema, at any depth. */
function keysOf(schema: unknown): string[] {
  if (typeof schema !== "object" || schema === null) {
    return [];
  }
  return Object.entries(schema).flatMap(([key, value]) => [key, ...keysOf(value)]);
}

describe("the values of updateMyAppearance", () => {
  it("are the body, and take the default look and every value of each setting", () => {
    expect(Object.keys(bodySchema(updateMyAppearance)?.shape ?? {})).toEqual(Object.keys(AppearanceValues.shape));
    expect(jsonSchemaOf(bodySchema(updateMyAppearance) ?? z.never(), "input")).toEqual({ ...(jsonSchemaOf(AppearanceValues, "input") as object), description: undefined });
    expect(problemsOf(DEFAULT_APPEARANCE)).toEqual([]);
    for (const setting of SETTINGS) {
      for (const value of APPEARANCE_SETTINGS[setting]) {
        expect(problemsOf({ ...DEFAULT_APPEARANCE, [setting]: value }), `${setting}: ${value}`).toEqual([]);
      }
    }
  });

  it.each(SETTINGS)("refuse in %s an id outside the catalogue and CSS text, with invalid-value at its pointer", (setting) => {
    for (const bad of ["gray", "custom", "red;}", "url(x)", "oklch(0.5 0.1 200)", "var(--primary)", "Nova", "", "a".repeat(41)]) {
      expect(problemsOf({ ...DEFAULT_APPEARANCE, [setting]: bad }), `${setting}: ${bad}`).toEqual([{ code: "invalid-value", pointer: `/${setting}` }]);
    }
  });

  it("refuse a value of the wrong type, a missing value and an extra field, each at its pointer", () => {
    expect(problemsOf({ ...DEFAULT_APPEARANCE, mode: 1 })).toEqual([{ code: "invalid-value", pointer: "/mode" }]);
    // A missing value is none of the allowed ones, as for every enum of the contract.
    const withoutTalformat = Object.fromEntries(Object.entries(DEFAULT_APPEARANCE).filter(([setting]) => setting !== "numberFormat"));
    expect(problemsOf(withoutTalformat)).toEqual([{ code: "invalid-value", pointer: "/numberFormat" }]);
    expect(problemsOf({ ...DEFAULT_APPEARANCE, custom: { h: 250, l: 0.55 } })).toEqual([{ code: "unknown-field", pointer: "/custom" }]);
  });

  it("take the one-key shortcuts switch as a boolean only, which a save names too (plan 2.10, I32)", () => {
    expect(problemsOf({ ...DEFAULT_APPEARANCE, singleKeyShortcuts: false })).toEqual([]);
    expect(problemsOf({ ...DEFAULT_APPEARANCE, singleKeyShortcuts: true })).toEqual([]);
    for (const bad of ["true", "false", 1, 0, null, "on"]) {
      expect(problemsOf({ ...DEFAULT_APPEARANCE, singleKeyShortcuts: bad }), String(bad)).toEqual([{ code: "invalid-type", pointer: "/singleKeyShortcuts" }]);
    }
    const withoutSwitch = Object.fromEntries(Object.entries(DEFAULT_APPEARANCE).filter(([setting]) => setting !== "singleKeyShortcuts"));
    expect(problemsOf(withoutSwitch)).toEqual([{ code: "missing-field", pointer: "/singleKeyShortcuts" }]);
    const schema = jsonSchemaOf(AppearanceValues, "input") as { properties: Record<string, { type?: string }>; required: string[] };
    expect(schema.properties["singleKeyShortcuts"]?.type).toBe("boolean");
    expect(schema.required).toContain("singleKeyShortcuts");
    // The operation's description, which openapi.json and the client carry, names the switch's own code.
    expect(updateMyAppearance.description).toContain("singleKeyShortcuts is a boolean, and any other value gets 400 invalid-type");
    expect(updateMyAppearance.description).not.toContain("Each value is an id of the catalogue");
  });

  it("list every allowed value in the schema that openapi.json and the MCP tool carry", () => {
    const schema = jsonSchemaOf(AppearanceValues, "input") as { properties: Record<string, { enum?: unknown[] }>; required: string[]; additionalProperties: boolean };
    for (const setting of SETTINGS) {
      expect(schema.properties[setting]?.enum, setting).toEqual([...APPEARANCE_SETTINGS[setting]]);
    }
    expect(schema.required.toSorted()).toEqual([...SETTINGS, "singleKeyShortcuts"].toSorted());
    expect(schema.additionalProperties).toBe(false);
  });
});

describe("the shapes of the appearance and the login methods", () => {
  it("use no anyOf and no nullable field", () => {
    for (const schema of [AppearanceValues, MyAppearance, AppearanceCatalogue, LoginMethods]) {
      for (const way of ["input", "output"] as const) {
        const keys = keysOf(jsonSchemaOf(schema, way));
        expect(keys).not.toContain("anyOf");
        expect(keys).not.toContain("oneOf");
        expect(JSON.stringify(jsonSchemaOf(schema, way))).not.toContain('"null"');
      }
    }
  });

  it("answer what each operation gives", () => {
    expect(outputSchema(getMyAppearance)).toBe(MyAppearance);
    expect(outputSchema(updateMyAppearance)).toBe(MyAppearance);
    expect(outputSchema(getAppearanceCatalogue)).toBe(AppearanceCatalogue);
    expect(outputSchema(getLoginMethods)).toBe(LoginMethods);
    expect(resetMyAppearance.responses).toHaveProperty("204");
  });

  it("give the source company or own", () => {
    expect(MyAppearance.safeParse({ source: "own", values: DEFAULT_APPEARANCE }).success).toBe(true);
    expect(MyAppearance.safeParse({ source: "company", values: DEFAULT_APPEARANCE }).success).toBe(true);
    expect(MyAppearance.safeParse({ source: "person", values: DEFAULT_APPEARANCE }).success).toBe(false);
  });

  it("give each lock of the engine's catalogue by its id, with the setting it holds", () => {
    const lock = jsonSchemaOf(AppearanceCatalogue, "output") as { properties: { locks: { items: { properties: { id: { enum: string[] }; setting: { enum: string[] } } } } } };
    expect(lock.properties.locks.items.properties.id.enum).toEqual(LOCKS.map((each) => each.id));
    expect(lock.properties.locks.items.properties.setting.enum).toEqual(SETTINGS);
  });

  it("give each OIDC provider exactly its id, its name and its kind, and nothing secret", () => {
    const provider = { id: "google", name: "Google", kind: "google" };
    expect(LoginMethods.safeParse({ bankId: false, oidcProviders: [provider], logos: [] }).success).toBe(true);
    for (const extra of [{ issuer: "https://accounts.google.com" }, { clientId: "abc" }, { tenants: [] }, { keyId: "K" }]) {
      expect(LoginMethods.safeParse({ bankId: false, oidcProviders: [{ ...provider, ...extra }], logos: [] }).success, JSON.stringify(extra)).toBe(false);
    }
    expect(LoginMethods.safeParse({ bankId: false, oidcProviders: [{ ...provider, kind: "github" }], logos: [] }).success).toBe(false);
  });

  it("give the brands whose logo file the install serves, by the four brands' names only (D51)", () => {
    expect(BRAND_LOGOS).toEqual(["bankid", "google", "microsoft", "apple"]);
    expect(LoginMethods.safeParse({ bankId: true, oidcProviders: [], logos: ["bankid", "google", "microsoft", "apple"] }).success).toBe(true);
    expect(LoginMethods.safeParse({ bankId: false, oidcProviders: [], logos: ["github"] }).success).toBe(false);
    expect(LoginMethods.safeParse({ bankId: false, oidcProviders: [], logos: ["/brand-logos/google.svg"] }).success).toBe(false);
    expect(LoginMethods.safeParse({ bankId: false, oidcProviders: [] }).success).toBe(false);
    const schema = jsonSchemaOf(LoginMethods, "output") as { properties: { logos: { items: { enum: string[] } } }; required: string[] };
    expect(schema.properties.logos.items.enum).toEqual([...BRAND_LOGOS]);
    expect(schema.required).toContain("logos");
  });
});
