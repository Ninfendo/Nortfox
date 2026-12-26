// SPDX-License-Identifier: AGPL-3.0-only

// A person's name is given as a first and a last name (issue 243), in the
// setup, in an invitation, in its acceptance, in updateMe and in the change
// that a BankID order is started for. NortFox makes the whole name of the
// two, so no body takes it: the old field name is an unknown field. Each of
// the two is one line of 1 to 100 characters with no space first or last,
// and each problem stands at its own field. updateMe takes both or none.
// Another suite writes the same problems in Swedish and in English
// (apps/server/src/api/problem-texts.test.ts).

import { describe, expect, it } from "vitest";
import { z } from "zod";
import { bodySchema, type Operation } from "./operation.ts";
import { completeSetup } from "./operations/auth.ts";
import { Invitation, acceptInvitation } from "./operations/invitations.ts";
import { User, VERIFIED_CHANGE_BODIES, startBankIdVerification, updateMe } from "./operations/me.ts";
import { inviteUser } from "./operations/users.ts";
import { fieldIssues } from "./problem.ts";

/** The field problems of a value, as code, pointer and text. */
function problemsIn(schema: z.ZodType, value: unknown): string[][] {
  const result = schema.safeParse(value, { reportInput: true });
  return result.success ? [] : fieldIssues(result.error.issues).map((issue) => [issue.code, issue.pointer, issue.text]);
}

/** A body of an operation that takes a person's name: what stands beside the names, and where the names stand in it. */
interface Taker {
  readonly schema: z.ZodType;
  readonly at: string;
  readonly body: (names: Readonly<Record<string, unknown>>) => unknown;
}

function schemaOf(operation: Operation): z.ZodType {
  return bodySchema(operation) ?? z.never();
}

const PASSWORD = "första-lösenordet-20";

/** The bodies where both names are required. */
const REQUIRED: Readonly<Record<string, Taker>> = {
  completeSetup: { schema: schemaOf(completeSetup), at: "", body: (names) => ({ ...names, email: "elin.sten@example.com", password: PASSWORD }) },
  inviteUser: { schema: schemaOf(inviteUser), at: "", body: (names) => ({ ...names, email: "elin.sten@example.com" }) },
  acceptInvitation: { schema: schemaOf(acceptInvitation), at: "/newIdentity", body: (names) => ({ newIdentity: { ...names, password: PASSWORD } }) },
};

/** The bodies where both are given or none. A BankID order's change is parsed by the second (the server's parsedChange). */
const TOGETHER: Readonly<Record<string, Taker>> = {
  updateMe: { schema: schemaOf(updateMe), at: "", body: (names) => ({ ...names, verification: { password: PASSWORD } }) },
  "the change of updateMe that a BankID order is for": { schema: VERIFIED_CHANGE_BODIES.updateMe, at: "", body: (names) => names },
};

/** startBankIdVerification's own body, which holds the change. That the two come together is the change's own check, above. */
const STARTED: Readonly<Record<string, Taker>> = {
  startBankIdVerification: { schema: schemaOf(startBankIdVerification), at: "/change", body: (names) => ({ operation: "updateMe", kind: "other-device", change: names }) },
};

const TAKERS = Object.entries({ ...REQUIRED, ...TOGETHER, ...STARTED });

/** What a name of a field may not be, with the code and the text of its problem. */
const REFUSED: readonly (readonly [string, unknown, string, string])[] = [
  ["an empty text", "", "too-short", "too-short-characters"],
  ["101 characters", "a".repeat(101), "too-long", "too-long-characters"],
  ["a space first", " Elin", "invalid-value", "outer-space"],
  ["a space last", "Elin ", "invalid-value", "outer-space"],
  ["only spaces", "   ", "invalid-value", "outer-space"],
  ["a no-break space last", "Elin\u00A0", "invalid-value", "outer-space"],
  ["an ideographic space first", "\u3000Elin", "invalid-value", "outer-space"],
  ["a line break inside", "Elin\nSten", "invalid-value", "control-character"],
  // One fault gives one problem: a line break last is no space last.
  ["a line break last", "Elin\n", "invalid-value", "control-character"],
  ["a tab first", "\tElin", "invalid-value", "control-character"],
  ["a control of the text's direction", "Elin\u202E", "invalid-value", "control-character"],
  ["U+0000", "Elin\u0000", "invalid-value", "nul"],
  ["a lone surrogate", "Elin\uD800", "invalid-value", "lone-surrogate"],
  ["a number", 7, "invalid-type", "type"],
];

describe.each(TAKERS)("the first and the last name in %s", (_name, { schema, at, body }) => {
  it("takes both, with spaces inside, of 1 to 100 characters each", () => {
    for (const names of [
      { firstName: "Elin", lastName: "Sten Kilvant" },
      { firstName: "Anna Karin", lastName: "af Ek-Öberg" },
      { firstName: "Å", lastName: "Ö" },
      { firstName: "a".repeat(100), lastName: "b".repeat(100) },
    ]) {
      expect(problemsIn(schema, body(names))).toEqual([]);
    }
  });

  it.each(REFUSED)("refuses %s at the field that holds it, first or last", (_case, value, code, text) => {
    expect(problemsIn(schema, body({ firstName: value, lastName: "Sten" }))).toEqual([[code, `${at}/firstName`, text]]);
    expect(problemsIn(schema, body({ firstName: "Elin", lastName: value }))).toEqual([[code, `${at}/lastName`, text]]);
  });

  it("gives each field its own problem when both are wrong", () => {
    expect(problemsIn(schema, body({ firstName: "", lastName: "Sten " }))).toEqual([
      ["too-short", `${at}/firstName`, "too-short-characters"],
      ["invalid-value", `${at}/lastName`, "outer-space"],
    ]);
  });

  it("refuses the whole name, as a field that is not the operation's", () => {
    const refusal = ["unknown-field", `${at}/name`, "unknown-field"];
    expect(problemsIn(schema, body({ firstName: "Elin", lastName: "Sten", name: "Elin Sten" }))).toEqual([refusal]);
    expect(problemsIn(schema, body({ name: "Elin Sten" }))).toContainEqual(refusal);
  });
});

describe.each(Object.entries(REQUIRED))("%s", (_name, { schema, at, body }) => {
  it("needs both names", () => {
    const missing = (field: string): string[] => ["missing-field", `${at}/${field}`, "missing"];
    expect(problemsIn(schema, body({}))).toEqual([missing("firstName"), missing("lastName")]);
    expect(problemsIn(schema, body({ firstName: "Elin" }))).toEqual([missing("lastName")]);
    expect(problemsIn(schema, body({ lastName: "Sten" }))).toEqual([missing("firstName")]);
  });
});

describe.each(Object.entries(TOGETHER))("%s", (_name, { schema, body }) => {
  it("takes both names or none, and names the one that is missing", () => {
    expect(problemsIn(schema, body({}))).toEqual([]);
    expect(problemsIn(schema, body({ mobile: "070-174 06 07" }))).toEqual([]);
    expect(problemsIn(schema, body({ firstName: "Elin" }))).toEqual([["missing-field", "/lastName", "name-both"]]);
    expect(problemsIn(schema, body({ lastName: "Sten" }))).toEqual([["missing-field", "/firstName", "name-both"]]);
    // The one that is there has its own problem too.
    expect(problemsIn(schema, body({ firstName: "" }))).toEqual([
      ["too-short", "/firstName", "too-short-characters"],
      ["missing-field", "/lastName", "name-both"],
    ]);
  });
});

describe("the names in an answer", () => {
  const user = { id: "5d1e7c3a-9b2f-4e8d-a6c4-1f0e2d3c4b5a", name: "Elin Sten Kilvant", email: "elin.sten@example.com", number: 1, language: "sv" };
  const invitation = { name: "Elin Sten Kilvant", email: "elin.sten@example.com", expiresAt: "2026-12-25T10:00:00.000Z", companyName: "Testbolaget Alfa AB", inviterName: "Alva Berg" };

  it.each([
    ["User", User, user],
    ["Invitation", Invitation, invitation],
  ] as const)("are the whole name in every %s, and the two beside it when they are known", (_name, schema, value) => {
    expect(problemsIn(schema, value)).toEqual([]);
    expect(problemsIn(schema, { ...value, firstName: "Elin", lastName: "Sten Kilvant" })).toEqual([]);
    const { name, ...without } = value;
    expect(name).toBe("Elin Sten Kilvant");
    expect(problemsIn(schema, { ...without, firstName: "Elin", lastName: "Sten Kilvant" })).toEqual([["missing-field", "/name", "missing"]]);
  });
});
