// SPDX-License-Identifier: AGPL-3.0-only

// getOperatorLinks (issue 245): the addresses of the privacy notice and the
// terms of the operator, whoever runs the install. Each is left out when the
// operator has not set it, and nothing else is in the answer.

import { describe, expect, it } from "vitest";
import { jsonSchemaOf } from "../json-schema.ts";
import { outputSchema } from "../operation.ts";
import { OperatorLinks, getOperatorLinks } from "./status.ts";

const PRIVACY_NOTICE = "https://operator.example/integritet";
const TERMS = "https://operator.example/villkor";

describe("getOperatorLinks", () => {
  it("gives neither address, each alone, or both, and nothing else", () => {
    expect(outputSchema(getOperatorLinks)).toBe(OperatorLinks);
    for (const answer of [{}, { privacyNotice: PRIVACY_NOTICE }, { terms: TERMS }, { privacyNotice: PRIVACY_NOTICE, terms: TERMS }]) {
      expect(OperatorLinks.parse(answer)).toEqual(answer);
    }
    for (const answer of [{ privacyNotice: null }, { terms: null }, { privacyNotice: PRIVACY_NOTICE, name: "Testbolaget Alfa AB" }]) {
      expect(OperatorLinks.safeParse(answer).success, JSON.stringify(answer)).toBe(false);
    }
  });

  it("gives an https address in visible ASCII, of at most 2000 characters, and says so in the description", () => {
    const longest = `https://operator.example/${"a".repeat(2000 - "https://operator.example/".length)}`;
    expect(OperatorLinks.safeParse({ privacyNotice: longest }).success).toBe(true);
    for (const wrong of [`${longest}a`, "http://operator.example/integritet", "/integritet", "javascript:alert(1)", "https://operator.example/en sida", "https://operatör.example/", ""]) {
      expect(OperatorLinks.safeParse({ privacyNotice: wrong }).success, wrong.slice(0, 60)).toBe(false);
      expect(OperatorLinks.safeParse({ terms: wrong }).success, wrong.slice(0, 60)).toBe(false);
    }
    const schema = jsonSchemaOf(OperatorLinks, "output") as { properties: Record<string, { type: string; pattern: string; maxLength: number }>; required?: string[] };
    expect(schema.required ?? []).toEqual([]);
    for (const field of ["privacyNotice", "terms"]) {
      expect(schema.properties[field], field).toMatchObject({ type: "string", pattern: "^https:\\/\\/[\\x21-\\x7e]+$", maxLength: 2000 });
    }
  });
});
