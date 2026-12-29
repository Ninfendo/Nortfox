// SPDX-License-Identifier: AGPL-3.0-only

// Every problem code and every field problem has its text in Swedish and in
// English, in packages/i18n (issue #13, S1; plan D8). A problem's text is
// problem.<code>, and problem.<code>.<cause> where one code has several
// causes; its placeholders are the facts that its refusals give, and the
// type check holds each refusal to them. A field problem's text is
// field.<text>, one for each text of the contract's FIELD_TEXTS, and goes on
// from {field}; its other placeholders are the text's facts. A refused OIDC
// sign-in comes back to a page by its code alone, with no detail, so its
// text is oidc-login-refusal.<code>, one for each code of the contract's
// OIDC_LOGIN_REFUSALS, for that page.

import { FIELD_PROBLEM_CODES, FIELD_TEXTS, OIDC_LOGIN_REFUSALS, PROBLEM_CODES, bodySchema, fieldIssue, fieldIssues, updateMe, type FieldText, type JsonValue } from "@nortfox/contract";
import { LANGUAGES, catalogueProblems, sv } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { describe, expect, it } from "vitest";
import { fieldProblemOf } from "./problem.ts";

const CATALOGUES = { sv, en } as const;
const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9]*)\}/gu;

/** The placeholders of a text, sorted, each once. */
function placeholdersOf(text: unknown): string[] {
  const forms = typeof text === "string" ? [text] : Object.values(text as Readonly<Record<string, string>>);
  return [...new Set(forms.flatMap((form) => [...form.matchAll(PLACEHOLDER)].map((match) => String(match[1]))))].sort();
}

/** The keys of a catalogue that start with `prefix`. */
function keysOf(prefix: string): string[] {
  return Object.keys(sv).filter((key) => key.startsWith(prefix));
}

/** The facts that the refusals of each problem text give, which its placeholders are. */
const PROBLEM_FACTS: Readonly<Record<string, readonly string[]>> = {
  "problem.scope-missing": ["scope"],
  "problem.permission-missing": ["permission"],
  "problem.method-not-allowed": ["methods"],
  "problem.company-not-available": ["field"],
  "problem.user-not-found": ["field"],
  "problem.scope-not-requested": ["pointer"],
  "problem.reset-link-invalid": ["minutes"],
  "problem.account-has-rows": ["count", "number"],
  "problem.account-has-rows.several": ["accounts"],
  "problem.account-used": ["count", "number"],
  "problem.account-used.several": ["accounts"],
};

describe("the texts of the problem codes", () => {
  it("are whole in both catalogues", () => {
    expect(catalogueProblems(sv, en)).toEqual([]);
  });

  it.each(Object.keys(PROBLEM_CODES))("give %s a Swedish and an English text", (code) => {
    for (const catalogue of Object.values(CATALOGUES)) {
      expect(catalogue).toHaveProperty([`problem.${code}`]);
    }
  });

  it("name only problem codes, each with one cause at most", () => {
    for (const key of keysOf("problem.")) {
      const [code = "", ...causes] = key.slice("problem.".length).split(".");
      expect(Object.keys(PROBLEM_CODES), key).toContain(code);
      expect(causes.length, key).toBeLessThanOrEqual(1);
    }
  });

  it("use as placeholders only the facts that their refusals give", () => {
    for (const key of keysOf("problem.")) {
      for (const catalogue of Object.values(CATALOGUES)) {
        expect(placeholdersOf((catalogue as Readonly<Record<string, unknown>>)[key]), key).toEqual(PROBLEM_FACTS[key] ?? []);
      }
    }
    for (const key of Object.keys(PROBLEM_FACTS)) {
      expect(sv).toHaveProperty([key]);
    }
  });
});

describe("the texts of a refused OIDC sign-in", () => {
  // The login page and the consent page get the code alone in error (docs/api.md, Signing in, OIDC): each code's text is here (issue #13, I3).
  it("are exactly the contract's OIDC_LOGIN_REFUSALS, in its order, in both languages, with no placeholder", () => {
    for (const catalogue of Object.values(CATALOGUES)) {
      const keys = Object.keys(catalogue).filter((key) => key.startsWith("oidc-login-refusal."));
      expect(keys.map((key) => key.slice("oidc-login-refusal.".length))).toEqual([...OIDC_LOGIN_REFUSALS]);
      for (const key of keys) {
        expect(placeholdersOf((catalogue as Readonly<Record<string, unknown>>)[key]), key).toEqual([]);
      }
    }
  });

  // The address carries the code alone, so the page cannot know which provider refused (issue #132).
  it("name no brand and no provider, in either language", () => {
    for (const catalogue of Object.values(CATALOGUES)) {
      for (const code of OIDC_LOGIN_REFUSALS) {
        const text = catalogue[`oidc-login-refusal.${code}`];
        expect(text, code).not.toMatch(/google|microsoft|apple|bankid|leverantör|provider|oidc/iu);
      }
    }
  });

  it("are the texts that docs/design/screens/login.md gives in Swedish (issue #132)", () => {
    expect(OIDC_LOGIN_REFUSALS.map((code) => sv[`oidc-login-refusal.${code}`])).toEqual([
      "Den här inloggningen finns inte på den här installationen. Logga in på annat sätt.",
      "Inloggningen misslyckades. Försök igen eller logga in på annat sätt.",
      "Kontot är inte kopplat till något NortFox ID. Logga in på annat sätt och koppla kontot under Hantera NortFox ID.",
    ]);
  });
});

/** A made-up value for each fact that a field text may use. */
const SAMPLE_FACTS: Readonly<Record<string, JsonValue>> = {
  expected: "string",
  minimum: 12,
  maximum: 200,
  exclusiveMinimum: 0,
  exclusiveMaximum: 10,
  allowed: ["short", "long"],
  format: "uuid",
  multipleOf: 5,
};

describe("the texts of the field problems", () => {
  it.each(FIELD_PROBLEM_CODES)("give the code %s a text", (code) => {
    expect(Object.values(FIELD_TEXTS).map((entry) => entry.code)).toContain(code);
  });

  it.each(Object.keys(FIELD_TEXTS) as FieldText[])("give the text %s its words in both languages, with the field and its facts as placeholders", (text) => {
    const { facts } = FIELD_TEXTS[text];
    for (const catalogue of Object.values(CATALOGUES)) {
      const words: unknown = (catalogue as Readonly<Record<string, unknown>>)[`field.${text}`];
      expect(words, text).toBeDefined();
      const allowed = new Set(["field", ...facts, ...(typeof words === "string" ? [] : ["count"])]);
      for (const placeholder of placeholdersOf(words)) {
        expect(allowed.has(placeholder), `${text}: {${placeholder}}`).toBe(true);
      }
      expect(placeholdersOf(words), text).toContain("field");
    }
  });

  it("name only texts of FIELD_TEXTS, and the field\x27s own words", () => {
    for (const key of keysOf("field.")) {
      const text = key.slice("field.".length);
      expect(["subject", "subject-input", ...Object.keys(FIELD_TEXTS)], key).toContain(text);
    }
  });

  it.each(LANGUAGES.flatMap((language) => (Object.keys(FIELD_TEXTS) as FieldText[]).map((text) => [language, text] as const)))(
    "write the %s detail of %s from its facts, with nothing left out",
    (language, text) => {
      const data = Object.fromEntries(FIELD_TEXTS[text].facts.map((fact) => [fact, SAMPLE_FACTS[fact] ?? 1]));
      for (const pointer of ["/x", ""]) {
        const { detail } = fieldProblemOf(fieldIssue(text, pointer, data), language);
        expect(detail.length).toBeGreaterThan(0);
        expect(detail).not.toMatch(/[{}]/u);
        expect(detail).toMatch(pointer === "" ? /^(Indata|The input) /u : /^(Fältet|The field) \/x /u);
      }
    },
  );

  // The contract's names.test.ts holds the codes and the pointers, in every operation that takes the two.
  it("say what is wrong with a person's first or last name, at its own field, in both languages (issue 243)", () => {
    const detailsOf = (body: unknown, language: (typeof LANGUAGES)[number]): string[] => {
      const parsed = bodySchema(updateMe)?.safeParse(body, { reportInput: true });
      return parsed?.success === false ? fieldIssues(parsed.error.issues).map((issue) => fieldProblemOf(issue, language).detail) : [];
    };
    for (const [body, swedish, english] of [
      [{ firstName: "", lastName: "Sten" }, "Fältet /firstName måste vara minst 1 tecken långt.", "The field /firstName must be at least 1 character long."],
      [{ firstName: "Elin", lastName: "a".repeat(101) }, "Fältet /lastName får vara högst 100 tecken långt.", "The field /lastName must be at most 100 characters long."],
      [{ firstName: "Elin ", lastName: "Sten" }, "Fältet /firstName börjar eller slutar med ett mellanslag.", "The field /firstName starts or ends with a space."],
      [{ firstName: "Elin", lastName: "Sten\nEk" }, sv["field.control-character"].replace("{field}", "Fältet /lastName"), en["field.control-character"].replace("{field}", "The field /lastName")],
      [{ firstName: "Elin" }, "Fältet /lastName saknas: ange firstName och lastName tillsammans.", "The field /lastName is missing: give firstName and lastName together."],
      [{ lastName: "Sten" }, "Fältet /firstName saknas: ange firstName och lastName tillsammans.", "The field /firstName is missing: give firstName and lastName together."],
      [{ name: "Elin Sten" }, "Fältet /name hör inte till den här åtgärden.", "The field /name is not part of this operation."],
    ] as const) {
      expect(detailsOf(body, "sv")).toEqual([swedish]);
      expect(detailsOf(body, "en")).toEqual([english]);
    }
  });

  it("name no surface in English, so REST and MCP give the same problem", () => {
    for (const key of keysOf("field.")) {
      expect(JSON.stringify((en as Readonly<Record<string, unknown>>)[key]), key).not.toMatch(
        /query|header|\bbody\b|parameter|argument|\btool\b|\brest\b|\bmcp\b|http/iu,
      );
    }
  });
});
