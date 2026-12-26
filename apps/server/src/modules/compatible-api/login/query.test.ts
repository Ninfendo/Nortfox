// SPDX-License-Identifier: AGPL-3.0-only

// How the authorization step reads its query (plan 2.13, D22; RFC 6749, 3.1
// and appendix B): each occurrence of each name, as a form in UTF-8, with a
// value that is no text told apart from every text, since URLSearchParams
// would turn a byte that is not UTF-8 into U+FFFD, and a program would get
// another state back than it sent.

import { describe, expect, it } from "vitest";
import { sentParameters } from "./query.ts";

/** What the step reads of a query, as pairs of a name and its values. */
function read(query: string): [string, readonly (string | null)[]][] {
  return [...sentParameters(new URL(`https://nortfox.example/oauth-v1/auth?${query}`))];
}

describe("sentParameters", () => {
  it("reads each name with its values in the order they came, an empty one too", () => {
    expect(read("state=a&scope=b&state=&state=c")).toEqual([
      ["state", ["a", "", "c"]],
      ["scope", ["b"]],
    ]);
  });

  it("reads nothing from no query, and skips an empty part", () => {
    expect([...sentParameters(new URL("https://nortfox.example/oauth-v1/auth"))]).toEqual([]);
    expect(read("")).toEqual([]);
    expect(read("&&state=a&")).toEqual([["state", ["a"]]]);
  });

  it("splits at the first =, and reads a name without one as an empty value", () => {
    expect(read("state=a=b==&scope")).toEqual([
      ["state", ["a=b=="]],
      ["scope", [""]],
    ]);
  });

  it("reads + and %20 as a space, and %2B as +", () => {
    expect(read("scope=a+b%20c%2Bd")).toEqual([["scope", ["a b c+d"]]]);
  });

  it("decodes a name as it decodes a value, so one name written in two ways is one name", () => {
    expect(read("%73cope=a&scope=b")).toEqual([["scope", ["a", "b"]]]);
  });

  it("reads UTF-8 in either case of the hexadecimal digits, and a letter that the browser left as it was", () => {
    expect(read("state=%C3%A5%c3%a4%F0%9F%A6%8Aö")).toEqual([["state", ["åä\u{1F98A}ö"]]]);
  });

  it("keeps a byte order mark, U+FFFD and a % that begins no escape as the text they are", () => {
    expect(read("state=%EF%BB%BFa%EF%BF%BD")).toEqual([["state", ["\uFEFFa\uFFFD"]]]);
    expect(read("state=100%&scope=%zz%4")).toEqual([
      ["state", ["100%"]],
      ["scope", ["%zz%4"]],
    ]);
  });

  it.each([
    ["a byte that begins no character", "%FF"],
    ["a letter in Latin-1", "%E5"],
    ["a character that is cut short", "a%C3"],
    ["a surrogate", "%ED%A0%80"],
    ["an overlong form", "%C0%AF"],
    ["U+0000", "a%00b"],
  ])("reads %s as no text, and keeps its place among the values", (_name, value) => {
    expect(read(`state=${value}&state=b`)).toEqual([["state", [null, "b"]]]);
  });

  it("leaves out a name that is no text: no parameter has it", () => {
    expect(read("%FF=a&%FF=b&%00=c&state=d")).toEqual([["state", ["d"]]]);
  });

  it("takes a name that an object has already, such as __proto__", () => {
    expect(read("__proto__=a&constructor=b")).toEqual([
      ["__proto__", ["a"]],
      ["constructor", ["b"]],
    ]);
  });
});
