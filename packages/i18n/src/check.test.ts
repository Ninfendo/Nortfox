// SPDX-License-Identifier: AGPL-3.0-only

// The guard on the catalogues (docs/design/rules.md; issue #13, packages/i18n):
// both languages hold the same keys, each text with the same placeholders
// and the same shape in both, no text is empty, and no text holds a dash
// that the texts never use or a character reference.

import { describe, expect, it } from "vitest";
import { catalogueProblems, DASHES } from "./check.ts";
import { bankidEn } from "./catalogue/bankidEn.ts";
import { bankidSv } from "./catalogue/bankidSv.ts";
import { en } from "./catalogue/en.ts";
import { meEn } from "./catalogue/meEn.ts";
import { meSv } from "./catalogue/meSv.ts";
import { sv } from "./catalogue/sv.ts";

// The words of Hantera NortFox ID stand in catalogues of their own, which
// load with its pages (me.ts): each key there starts with me., and no key
// of the first file's catalogues does, so no text has two places.
describe("the keys of the first file and of Hantera NortFox ID", () => {
  it("stand apart: each key of its catalogues starts with me., and no key of the others does", () => {
    expect(Object.keys(meSv).filter((key) => !key.startsWith("me."))).toEqual([]);
    expect(Object.keys(sv).filter((key) => key.startsWith("me."))).toEqual([]);
  });
});

// So do those of the BankID view, whose keys start with bankid-view.
// (bankid.ts). The first file's keys that start with bankid. are the texts
// that the server sends to BankID's app.
describe("the keys of the first file and of the BankID view", () => {
  it("stand apart: each key of its catalogues starts with bankid-view., and no key of the others does", () => {
    expect(Object.keys(bankidSv).filter((key) => !key.startsWith("bankid-view."))).toEqual([]);
    expect([...Object.keys(sv), ...Object.keys(meSv)].filter((key) => key.startsWith("bankid-view."))).toEqual([]);
  });
});

describe("catalogueProblems", () => {
  it("finds nothing in the real catalogues", () => {
    expect(catalogueProblems(sv, en)).toEqual([]);
    expect(catalogueProblems(meSv, meEn)).toEqual([]);
    expect(catalogueProblems(bankidSv, bankidEn)).toEqual([]);
  });

  it("finds a key that only the source has", () => {
    expect(catalogueProblems({ a: "Ett", b: "Två" }, { a: "One" })).toEqual(['"b" is in sv only.']);
  });

  it("finds a key that only the target has", () => {
    expect(catalogueProblems({ a: "Ett" }, { a: "One", c: "Three" })).toEqual(['"c" is in en only.']);
  });

  it("names the languages it is given, in each problem", () => {
    expect(
      catalogueProblems(
        { a: "Ett", c: "Hej {name}.", d: { one: "{count} rad", other: "{count} rader" }, e: 1 },
        { b: "Two", c: "", d: "{count} rows", e: "Five" },
        { source: "xx", target: "yy" },
      ),
    ).toEqual([
      '"a" is in xx only.',
      '"b" is in yy only.',
      '"c" has the placeholders {name} in xx and none in yy.',
      '"c" in yy is empty.',
      '"d" is a count text in xx and a plain text in yy.',
      '"e" in xx is neither a text nor a count text with exactly one and other.',
    ]);
  });

  it("finds other placeholders", () => {
    expect(catalogueProblems({ a: "Hej {name}, du har {count} rader." }, { a: "Hi {name}, you have {rows} rows." })).toEqual([
      '"a" has the placeholders {count}, {name} in sv and {name}, {rows} in en.',
    ]);
    expect(catalogueProblems({ a: "Hej {name}." }, { a: "Hi." })).toEqual(['"a" has the placeholders {name} in sv and none in en.']);
  });

  it("finds another shape of a text", () => {
    expect(catalogueProblems({ a: { one: "{count} rad", other: "{count} rader" } }, { a: "{count} rows" })).toEqual([
      '"a" is a count text in sv and a plain text in en.',
    ]);
    expect(catalogueProblems({ a: "{count} rader" }, { a: { one: "{count} row", other: "{count} rows" } })).toEqual([
      '"a" is a plain text in sv and a count text in en.',
    ]);
  });

  it("finds a text of no known shape", () => {
    expect(catalogueProblems({ a: 12, b: { one: "En" }, c: { one: "En", other: "Fler", few: "Få" } }, { a: "Twelve", b: "One", c: "One" })).toEqual([
      '"a" in sv is neither a text nor a count text with exactly one and other.',
      '"b" in sv is neither a text nor a count text with exactly one and other.',
      '"c" in sv is neither a text nor a count text with exactly one and other.',
    ]);
  });

  // The third form sorts after one and other, so only the count of forms refuses it.
  it("finds a count text with a third form beside one and other", () => {
    expect(catalogueProblems({ d: { one: "en", other: "fler", zero: "inga" } }, { d: { one: "one", other: "more" } })).toEqual([
      '"d" in sv is neither a text nor a count text with exactly one and other.',
    ]);
    expect(catalogueProblems({ d: { one: "en", other: "fler" } }, { d: { one: "one", other: "more", zero: "none" } })).toEqual([
      '"d" in en is neither a text nor a count text with exactly one and other.',
    ]);
  });

  it("finds an empty text, also one of spaces alone, and an empty count form", () => {
    expect(catalogueProblems({ a: "", b: "Två", c: { one: "en", other: "" } }, { a: "One", b: "  ", c: { one: "one", other: "more" } })).toEqual([
      '"a" in sv is empty.',
      '"b" in en is empty.',
      '"c" in sv is empty.',
    ]);
  });

  it("finds a brace that is no placeholder", () => {
    expect(catalogueProblems({ a: "Värdet {} saknas." }, { a: "The value {name is missing." })).toEqual([
      '"a" in sv holds a brace that is no placeholder.',
      '"a" in en holds a brace that is no placeholder.',
    ]);
  });

  it("lists each dash that the texts never hold", () => {
    expect(DASHES.map((dash) => `U+${dash.codePointAt(0)?.toString(16).toUpperCase() ?? ""}`)).toEqual([
      "U+2012",
      "U+2013",
      "U+2014",
      "U+2015",
      "U+2E3A",
      "U+2E3B",
      "U+FE31",
      "U+FE32",
      "U+FE58",
    ]);
  });

  it.each([
    ["\u2012", "U+2012"],
    ["\u2013", "U+2013"],
    ["\u2014", "U+2014"],
    ["\u2015", "U+2015"],
    ["\u2E3A", "U+2E3A"],
    ["\u2E3B", "U+2E3B"],
    ["\uFE31", "U+FE31"],
    ["\uFE32", "U+FE32"],
    ["\uFE58", "U+FE58"],
  ])("finds the dash %j, written as a JavaScript escape, in either language", (dash, name) => {
    expect(catalogueProblems({ a: `Ett ${dash} två` }, { a: "One, two" })).toEqual([`"a" in sv holds the dash ${name}.`]);
    expect(catalogueProblems({ a: { one: "en", other: "fler" } }, { a: { one: "one", other: `one ${dash} two` } })).toEqual([`"a" in en holds the dash ${name}.`]);
  });

  it("finds a dash written raw in the source text", () => {
    // The two dashes below are the characters themselves, not escapes.
    expect(catalogueProblems({ a: "1–2", b: "Ja — nej" }, { a: "1 to 2", b: "Yes, no" })).toEqual([
      '"a" in sv holds the dash U+2013.',
      '"b" in sv holds the dash U+2014.',
    ]);
  });

  it.each(["&ndash;", "&mdash;", "&#8211;", "&#x2014;", "&#X2013;", "&#08212;", "&horbar;", "&amp;"])(
    "finds the character reference %s",
    (reference) => {
      expect(catalogueProblems({ a: `Ett ${reference} två` }, { a: "One, two" })).toEqual([
        `"a" in sv holds the character reference ${reference}: a text is plain text.`,
      ]);
    },
  );

  it("lets an ampersand that starts no reference through, and the hyphen-minus", () => {
    expect(catalogueProblems({ a: "Bokföring & lön, -1 234,50" }, { a: "Bookkeeping & pay, -1,234.50" })).toEqual([]);
  });
});
