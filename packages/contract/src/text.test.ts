// SPDX-License-Identifier: AGPL-3.0-only

// A text that the server stores or looks up refuses U+0000, which
// PostgreSQL's text cannot hold, and a lone surrogate, which is not a
// character, as a field problem at its pointer.

import { describe, expect, it } from "vitest";
import { z } from "zod";
import { bodySchema, querySchema } from "./operation.ts";
import { completeSetup, loginWithPassword } from "./operations/auth.ts";
import { createCompany, listCompanies, updateMyMembership } from "./operations/companies.ts";
import { fieldIssues } from "./problem.ts";
import { accountCharacters, accountDescription, charactersNotAllowed, noNul, noOuterSpace, notBlank, wellFormed } from "./text.ts";

/** The field problems of a body, as code, pointer and text. */
function problemsOf(schema: z.ZodType, body: unknown): string[][] {
  const result = schema.safeParse(body, { reportInput: true });
  return result.success ? [] : fieldIssues(result.error.issues).map((issue) => [issue.code, issue.pointer, issue.text]);
}

/** The lone surrogates at the ends of both halves: a high one with no low one after it, and a low one with no high one before it. */
const LONE = ["\uD800", "\uDBFF", "\uDC00", "\uDFFF"];

/** What a field with a lone surrogate gets. */
function loneSurrogate(pointer: string): string[] {
  return ["invalid-value", pointer, "lone-surrogate"];
}

describe("a stored text", () => {
  it("refuses U+0000 anywhere in it, as invalid-value, and takes every other text", () => {
    const text = z.strictObject({ note: z.string().check(noNul()) });
    for (const note of ["\u0000", "a\u0000", "\u0000b", "ab\u0000cd"]) {
      expect(problemsOf(text, { note })).toEqual([["invalid-value", "/note", "nul"]]);
    }
    expect(problemsOf(text, { note: "Alva Berg \u0001 \uFFFD" })).toEqual([]);
  });

  it("has no space first or last, where a field asks for it: of Unicode's space separators, and no line break, which is another check's", () => {
    const text = z.strictObject({ note: z.string().check(noOuterSpace()) });
    for (const note of [" ", " a", "a ", "\u00A0a", "a\u2003", "\u3000", "a b "]) {
      expect(problemsOf(text, { note }), JSON.stringify(note)).toEqual([["invalid-value", "/note", "outer-space"]]);
    }
    for (const note of ["", "a", "a b", "a  b", "\na", "a\n", "\ta", "a\u2028", "\u200Ba"]) {
      expect(problemsOf(text, { note }), JSON.stringify(note)).toEqual([]);
    }
  });

  it("is the check of the sign-in's identifier and of the first person's names and e-mail address", () => {
    expect(problemsOf(bodySchema(loginWithPassword) ?? z.never(), { identifier: "a\u0000@example.com", password: "lösenord" })).toEqual([
      ["invalid-value", "/identifier", "nul"],
    ]);
    expect(
      problemsOf(bodySchema(completeSetup) ?? z.never(), { firstName: "Alva\u0000", lastName: "\u0000Berg", email: "alva\u0000@example.com", password: "första-lösenordet-20" }).map(
        ([code, pointer]) => [code, pointer],
      ),
    ).toEqual([
      ["invalid-value", "/firstName"],
      ["invalid-value", "/lastName"],
      // A control character is not in an address's form either (address.ts).
      ["bad-format", "/email"],
      ["invalid-value", "/email"],
    ]);
  });

  it("is the check of every stored text of the companies and the memberships", () => {
    /** What a field with U+0000 gets. */
    const nul = (pointer: string): string[] => ["invalid-value", pointer, "nul"];
    expect(problemsOf(bodySchema(createCompany) ?? z.never(), { name: "Testbolaget \u0000 AB", organizationNumber: "556677-1234" })).toEqual([nul("/name")]);
    expect(problemsOf(querySchema(listCompanies) ?? z.never(), { query: "Alfa\u0000" })).toEqual([nul("/query")]);
    expect(problemsOf(bodySchema(updateMyMembership) ?? z.never(), { workPhone: "070-174 06 07\u0000" })).toEqual([nul("/workPhone")]);
    expect(problemsOf(bodySchema(updateMyMembership) ?? z.never(), { workEmail: "a\u0000@example.com" })).toEqual([
      ["bad-format", "/workEmail", "format"],
      nul("/workEmail"),
    ]);
  });

  it("refuses a lone surrogate anywhere in it, as invalid-value, and takes a pair and every other text", () => {
    const text = z.strictObject({ note: z.string().check(wellFormed()) });
    for (const lone of LONE) {
      for (const note of [lone, `a${lone}`, `${lone}b`, `Testbolaget ${lone} AB`]) {
        expect(problemsOf(text, { note })).toEqual([loneSurrogate("/note")]);
      }
    }
    // A low surrogate before a high one is two lone ones.
    expect(problemsOf(text, { note: "\uDC00\uD800" })).toEqual([loneSurrogate("/note")]);
    expect(problemsOf(text, { note: "Alva Berg \uD83D\uDE00 \uFFFD \u0001" })).toEqual([]);
  });

  it("is the check of every stored text of the companies and the memberships, and of the sign-in and the first identity", () => {
    const lone = "\uD800";
    expect(problemsOf(bodySchema(createCompany) ?? z.never(), { name: `Testbolaget ${lone} AB`, organizationNumber: "556677-1234" })).toEqual([loneSurrogate("/name")]);
    expect(problemsOf(querySchema(listCompanies) ?? z.never(), { query: `Alfa${lone}` })).toEqual([loneSurrogate("/query")]);
    expect(problemsOf(bodySchema(updateMyMembership) ?? z.never(), { workPhone: `070 ${lone}` })).toEqual([loneSurrogate("/workPhone")]);
    expect(problemsOf(bodySchema(updateMyMembership) ?? z.never(), { workEmail: `a${lone}@example.com` })).toEqual([loneSurrogate("/workEmail")]);
    expect(problemsOf(bodySchema(loginWithPassword) ?? z.never(), { identifier: `a${lone}@example.com`, password: "lösenord" })).toEqual([loneSurrogate("/identifier")]);
    expect(
      problemsOf(bodySchema(completeSetup) ?? z.never(), { firstName: `Alva${lone}`, lastName: `${lone}Berg`, email: `alva${lone}@example.com`, password: "första-lösenordet-20" }).map(
        ([code, pointer]) => [code, pointer],
      ),
    ).toEqual([
      ["invalid-value", "/firstName"],
      ["invalid-value", "/lastName"],
      ["invalid-value", "/email"],
    ]);
  });
});

// The characters of an account's texts, as issue #294 lists them ("The
// account", item 17). Typed by hand from the issue, not read from the code.
// The letters of any language are the one part that is a property.
const LISTED = [
  "\u0308",
  "\u030A",
  ...Array.from("0123456789"),
  " ",
  "\u00A0",
  "\n",
  "\r",
  "'",
  '"',
  "`",
  "\\",
  ...Array.from("\u2013:.\u00B4\u2019,;^\u00A4#%\u00A7\u00A3$\u20AC\u00A2\u00A5\u00A9\u2122\u00B0&/()=+-*_!?\u00B2\u00B3\u00AE\u00BD@"),
];

describe("an account's text", () => {
  const text = z.strictObject({ note: z.string().check(noNul(), wellFormed(), accountCharacters()) });
  const REFUSED = ["invalid-value", "/note", "characters-not-allowed"];
  const BOTH = ["invalid-value", "/note", "angle-brackets"];

  it("takes each character of the issue's list, and a text of them all", () => {
    expect(new Set(LISTED).size).toBe(LISTED.length);
    for (const character of LISTED) {
      expect(problemsOf(text, { note: character }), JSON.stringify(character)).toEqual([]);
    }
    expect(problemsOf(text, { note: LISTED.join("") })).toEqual([]);
    expect(problemsOf(text, { note: "" })).toEqual([]);
  });

  it("takes every letter of the first plane, and refuses every other character that is not on the list", () => {
    const listed = new Set(LISTED);
    // U+0000 and the surrogates are the two other checks'.
    const characters = Array.from({ length: 0xffff }, (_, index) => String.fromCodePoint(index + 1)).filter((character) => character.isWellFormed());
    const [taken = [], refused = []] = [true, false].map((isTaken) => characters.filter((character) => (listed.has(character) || /\p{L}/u.test(character)) === isTaken));
    expect(taken.length + refused.length).toBe(0xffff - 0x800);
    // Those that are taken stand in one text, and each of the others in one of its own.
    expect(problemsOf(text, { note: taken.join("") })).toEqual([]);
    expect(refused.filter((character) => problemsOf(text, { note: `Kassa${character}` }).length === 0)).toEqual([]);
    // About ten thousand texts, which a busy computer needs seconds for.
  }, 60_000);

  it("takes a letter outside the first plane, and refuses an emoji there", () => {
    expect(problemsOf(text, { note: "\u{10330}\u{20000}" })).toEqual([]);
    for (const note of ["Kassa \u{1F600}", "\u{1F1F8}\u{1F1EA}", "\u{1D7D8}", "\u{10FFFF}"]) {
      expect(problemsOf(text, { note }), JSON.stringify(note)).toEqual([REFUSED]);
    }
  });

  it.each(["\t", "[", "]", "{", "}", "|", "~", "<", ">", "\u2014", "\u2018", "\u201D", "\u0301", "\u00B9", "\u00BC", "\u0660", "\u202F", "\u200B", "\u0085", "\u2028", "\u001B", "\uFEFF"])(
    "refuses %j wherever it stands, once",
    (character) => {
      for (const note of [character, `${character}Kassa`, `Kassa${character}`, `Kassa ${character}${character} Bank`]) {
        expect(problemsOf(text, { note }), JSON.stringify(note)).toEqual([REFUSED]);
      }
    },
  );

  it("refuses a text that holds both < and > with a text of its own, whatever else it holds", () => {
    for (const note of ["<>", "><", "Kassa <b>", "> Kassa <", "<\nKassa\n>", "<[\u{1F600}]>"]) {
      expect(problemsOf(text, { note }), JSON.stringify(note)).toEqual([BOTH]);
    }
  });

  it("leaves U+0000 and a lone surrogate to their own checks, so each gets one problem", () => {
    expect(problemsOf(text, { note: "Kassa\u0000" })).toEqual([["invalid-value", "/note", "nul"]]);
    for (const lone of LONE) {
      expect(problemsOf(text, { note: `Kassa${lone}` })).toEqual([loneSurrogate("/note")]);
    }
    expect(problemsOf(text, { note: "\u0000[" })).toEqual([["invalid-value", "/note", "nul"], REFUSED]);
  });

  it("has its characters that are not allowed listed, each once and in their order, so a surface can say which they are", () => {
    expect(charactersNotAllowed("")).toEqual([]);
    expect(charactersNotAllowed(LISTED.join(""))).toEqual([]);
    expect(charactersNotAllowed("Kassa\u200B [1]\u00AD \u{1F600}[\u{1F600}")).toEqual(["\u200B", "[", "]", "\u00AD", "\u{1F600}"]);
    // The two of the other checks are not among them, and one angle bracket is.
    expect(charactersNotAllowed(`Kassa\u0000${LONE.join("x")}<`)).toEqual(["<"]);
  });

  it("keeps the text it refused beside the problem, as every check does, so another surface can name it", () => {
    for (const [note, id] of [
      ["Kassa [1]", "characters-not-allowed"],
      ["Kassa <1>", "angle-brackets"],
    ] as const) {
      const result = text.safeParse({ note }, { reportInput: true });
      expect(fieldIssues(result.error?.issues ?? [])).toEqual([{ code: "invalid-value", pointer: "/note", text: id, data: { value: note } }]);
    }
  });
});

describe("a text that is not only white space", () => {
  const text = z.strictObject({ note: z.string().check(notBlank()) });

  it("refuses a text of Unicode's white space alone, as the database does", () => {
    for (const note of [" ", "   ", "\u00A0", "\n", "\r\n", "\u00A0\n \r", "\t", "\u0085", "\u1680", "\u2003", "\u2028", "\u2029", "\u202F", "\u205F", "\u3000"]) {
      expect(problemsOf(text, { note }), JSON.stringify(note)).toEqual([["invalid-value", "/note", "blank"]]);
    }
  });

  it("takes a text with one other character, and leaves the empty text to its length", () => {
    for (const note of ["", "a", " a ", "\u00A0.\n", "\uFEFF", "\u200B"]) {
      expect(problemsOf(text, { note }), JSON.stringify(note)).toEqual([]);
    }
  });
});

describe("an account's name", () => {
  const account = z.strictObject({ description: accountDescription() });

  it("is 1 to 200 characters of the set, and not only white space", () => {
    for (const description of ["K", "a".repeat(200), " Kassa ", "\u00C5ngande kittlar\n(se not)", "Bo\u0308cker"]) {
      expect(problemsOf(account, { description }), JSON.stringify(description)).toEqual([]);
    }
    expect(problemsOf(account, { description: "" })).toEqual([["too-short", "/description", "too-short-characters"]]);
    expect(problemsOf(account, { description: "a".repeat(201) })).toEqual([["too-long", "/description", "too-long-characters"]]);
    expect(problemsOf(account, { description: "\u00A0" })).toEqual([["invalid-value", "/description", "blank"]]);
    expect(problemsOf(account, { description: "\r\n" })).toEqual([["invalid-value", "/description", "blank"]]);
    expect(problemsOf(account, { description: "Kassa\t" })).toEqual([["invalid-value", "/description", "characters-not-allowed"]]);
    expect(problemsOf(account, { description: "<Kassa>" })).toEqual([["invalid-value", "/description", "angle-brackets"]]);
    expect(problemsOf(account, { description: "Kassa\u0000" })).toEqual([["invalid-value", "/description", "nul"]]);
    expect(problemsOf(account, { description: "Kassa\uD800" })).toEqual([loneSurrogate("/description")]);
    expect(problemsOf(account, {})).toEqual([["missing-field", "/description", "missing"]]);
  });
});
