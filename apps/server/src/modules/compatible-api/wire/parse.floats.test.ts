// SPDX-License-Identifier: AGPL-3.0-only

// The reader's plain-number mode (parseJsonFloats), by which /v1 and /mcp
// read a body whose text holds a backslash (#164; parseJsonBytes in
// api/v1.ts). It gives what JSON.parse gives, each number the float that
// JSON.parse makes of it, and refuses what JSON.parse refuses, with a
// SyntaxError: each text that api/json-body.test.ts pins, alone and inside
// a body with a backslash in a value only, in a key only and in both; every
// escape, in a key and in a value; and every number of JSON's grammar. It
// reads each key from its own text, the two pairs of #164 too.
//
// Node's JSON.parse has a fault (wire/parse.test.ts): once an object of the
// realm has a key that holds a backslash, JSON.parse may give a later
// object that key, where the later key is written with an escape and is as
// long once read. So JSON.parse runs in a realm of its own for each text
// here, and no text holds such a key before a key that could meet it.

import { createContext, runInContext } from "node:vm";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BODY_LIMIT } from "../../../api/v1.ts";
import { parseJsonFloats } from "./parse.ts";

/** A JSON.parse, and the prototypes of the objects and arrays it makes. */
interface Realm {
  readonly parse: (text: string) => unknown;
  readonly object: unknown;
  readonly array: unknown;
}

/** The test's own realm, where the reader makes its values. */
const HERE: Realm = { parse: JSON.parse, object: Object.prototype, array: Array.prototype };

/** A JSON.parse of a realm of its own, which no other text has met. */
function newRealm(): Realm {
  return runInContext("({ parse: JSON.parse, object: Object.prototype, array: Array.prototype })", createContext()) as Realm;
}

/** A key of an object, how it is defined, in the walk of `shape`. */
class Key {
  readonly parts: readonly unknown[];

  constructor(parts: readonly unknown[]) {
    this.parts = parts;
  }
}

/**
 * A value as a flat list of plain parts: each kind, each prototype, each
 * key in its order and how it is defined, and each number, -0 apart from
 * 0. It walks without a stack, so a value nested half a million levels
 * deep is a long list, not a deep one.
 */
function shape(value: unknown, realm: Realm): unknown[] {
  const parts: unknown[] = [];
  const pending: unknown[] = [value];
  while (pending.length > 0) {
    const next = pending.pop();
    if (next instanceof Key) {
      parts.push(...next.parts);
    } else if (Array.isArray(next)) {
      parts.push("array", Object.getPrototypeOf(next) === realm.array, next.length);
      for (let index = next.length - 1; index >= 0; index -= 1) {
        pending.push((next as unknown[])[index]);
      }
    } else if (typeof next === "object" && next !== null) {
      const keys = Reflect.ownKeys(next);
      parts.push("object", Object.getPrototypeOf(next) === realm.object, keys.length);
      for (const key of keys.toReversed()) {
        const described = Object.getOwnPropertyDescriptor(next, key);
        pending.push(described?.value, new Key(["key", key, described?.writable, described?.enumerable, described?.configurable]));
      }
    } else {
      parts.push(typeof next, Object.is(next, -0) ? "-0" : next);
    }
  }
  return parts;
}

/** The reader's value of `text`, once it is seen to be JSON.parse's, from a realm of its own. */
function agreed(text: string): unknown {
  const realm = newRealm();
  const value = parseJsonFloats(text);
  const read = shape(value, HERE);
  const plain = shape(realm.parse(text), realm);
  // The first part where the two differ, and a few parts from there, so that a failure never prints a whole body of 1 MiB.
  const at = read.findIndex((part, index) => !Object.is(part, plain[index]));
  const around = (parts: unknown[]): unknown[] => parts.slice(Math.max(at, 0), Math.max(at, 0) + 8);
  expect({ length: read.length, at, parts: around(read) }).toEqual({ length: plain.length, at: -1, parts: around(plain) });
  return value;
}

/** Checks that JSON.parse and the reader both refuse `text`, with a SyntaxError. */
function refused(text: string): void {
  expect(() => newRealm().parse(text)).toThrow();
  expect(() => parseJsonFloats(text)).toThrow(SyntaxError);
}

/** Each text in a body with a backslash in a value only, in a key only and in both: a line feed in a value, and the key "note" written with \u. */
function withBackslashes(text: string): readonly string[] {
  return [`{"note":"a\\nb","value":${text}}`, `{"\\u006eote":"ab","value":${text}}`, `{"\\u006eote":"a\\nb","value":${text}}`];
}

/** The numbers that api/json-body.test.ts pins. */
const PINNED_NUMBERS = ["0", "-0", "1", "-1", "1.5", "0.1", "1e2", "1E-2", "2e+3", "9007199254740991", "9007199254740993", "-9007199254740993", "123456789012345678901234567890", "1e400", "-1e400", "1e-400", "-1e-400", "4.9e-324", "1.7976931348623157e308", "0.30000000000000004"];

/** The arrays nested as deep as 1 MiB holds, which api/json-body.test.ts pins. */
const DEPTH = (BODY_LIMIT - 64) / 2;

/** The texts that api/json-body.test.ts pins as taken, each named in words, so that a failing one never prints 1 MiB. */
const TAKEN: [string, string][] = [
  ["an empty object", "{}"],
  ["a key given twice", '{"a":1,"b":2,"a":3}'],
  ["__proto__ given twice", '{"__proto__":1,"__proto__":{"c":3}}'],
  ["__proto__ and constructor given twice and more, with a prototype under them", '{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":2}},"__proto__":2,"constructor":1,"constructor":"x","constructor":null}'],
  ["a call's id and an argument given twice", '{"jsonrpc":"2.0","id":"first","id":"last","method":"tools/call","params":{"name":"getHealth","arguments":{"x":1,"y":2,"x":3}}}'],
  ["escaped lone surrogates and pairs, as keys and as values", '{"\\ud800":"\\udc00","\\uD83D\\uDE00":"\\ud83d\\ude00"}'],
  ["an escaped lone surrogate as a key and as an id", '{"id":"\\ud800","arguments":{"\\udfff":0},"\\ud800":0}'],
  ["the pinned numbers", `[${PINNED_NUMBERS.join(",")}]`],
  ["a call's id past 2^53", '{"jsonrpc":"2.0","id":9007199254740993,"method":"tools/call"}'],
  ["arrays nested as deep as 1 MiB holds", `${"[".repeat(DEPTH)}${"]".repeat(DEPTH)}`],
  ["objects nested 100,000 levels deep", `${'{"a":'.repeat(100_000)}0${"}".repeat(100_000)}`],
  ["a body of exactly 1 MiB, padded with spaces", '{"x":0}'.padEnd(BODY_LIMIT, " ")],
  ["a body of exactly 1 MiB, padded with line feeds", '{"x":0}'.padEnd(BODY_LIMIT, "\n")],
];

/** U+00A0, which JSON does not take as whitespace. */
const NO_BREAK_SPACE = String.fromCharCode(0xa0);

/** U+FEFF, which the UTF-8 decoder drops once at the start of a body, but JSON does not take in its text. */
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);

/** The texts that api/json-body.test.ts pins as refused. */
const REFUSED: [string, string][] = [
  ["no text", ""],
  ["whitespace alone", " \t\r\n"],
  ["an object that does not close", '{"a":1'],
  ["two values", "{} {}"],
  ["a comma at the end", '{"a":1,}'],
  ["single quotes", "{'a':1}"],
  ["a key without quotes", "{a:1}"],
  ["NaN", "NaN"],
  ["a leading zero", "01"],
  ["a plus sign", "+1"],
  ["a bare point", "1."],
  ["a control character in a string", '"a\u0001"'],
  ["an escape that JSON does not have", '"\\x41"'],
  ["a \\u with three digits", '"\\u004"'],
  ["a no-break space as whitespace", `${NO_BREAK_SPACE}{}`],
  ["a byte order mark", `${BYTE_ORDER_MARK}{}`],
  ["a byte order mark twice", `${BYTE_ORDER_MARK}${BYTE_ORDER_MARK}{}`],
];

// The coverage run makes the reader about thirty times slower
// (wire/parse.test.ts), and these cases read bodies of 1 MiB, so they get
// more time than the default.
describe("parseJsonFloats and JSON.parse", { timeout: 60_000 }, () => {
  it.each(TAKEN)("give the same value of %s, alone and with a backslash in a value, in a key and in both", (_name, text) => {
    for (const body of [text, ...withBackslashes(text)]) {
      agreed(body);
    }
  });

  it.each(REFUSED)("refuse %s, alone and with a backslash in a value, in a key and in both", (_name, text) => {
    for (const body of [text, ...withBackslashes(text)]) {
      refused(body);
    }
  });

  it("give each pinned number as the float that JSON.parse makes of it: -0, past 2^53 and past the floats' range", () => {
    const read = agreed(`[${PINNED_NUMBERS.join(",")}]`) as unknown[];
    expect(read.every((number) => typeof number === "number")).toBe(true);
    expect([read[1], read[10], read[13], read[16]]).toEqual([-0, 9007199254740992, Infinity, -0]);
  });

  it("give every number of JSON's grammar as the float that JSON.parse makes of it, integers of 15 to 25 digits among them", async () => {
    // The reader makes an integer of at most 15 digits digit by digit. Past
    // 16 digits that way rounds more than once and can miss JSON.parse's
    // float. So the edges hold integers of 15 to 20 digits, and the ones of
    // 17, 18, 19 and 20 digits each come out wrong digit by digit: a wider
    // bound fails here.
    const edges = [
      "999999999999999",
      "-999999999999999",
      "1000000000000000",
      "-1000000000000000",
      "53190670619405748",
      "-111484835851308735",
      "8831866775599281285",
      "100",
      "-0.0",
      "0e0",
      "-0e5",
      "0.0",
      "1e-7",
      "12345678901234567890",
    ];
    for (const text of edges) {
      expect(Object.is((agreed(`[${text}]`) as unknown[])[0], JSON.parse(text))).toBe(true);
    }
    // At its default size fast-check makes no integer part longer than 11
    // digits; at "max" it makes them up to 25 digits long.
    await fc.assert(
      fc.property(fc.stringMatching(/^-?(0|[1-9][0-9]{0,24})(\.[0-9]{1,24})?([eE][+-]?[0-9]{1,10})?$/, { size: "max" }), (text) => {
        expect(Object.is((parseJsonFloats(`{"a":[${text}]}`) as { readonly a: readonly unknown[] }).a[0], JSON.parse(text))).toBe(true);
      }),
      { numRuns: 3000 },
    );
  });

  it("give every escape as JSON.parse does, \\u in either case, pairs and lone surrogates among them, in a value and in a key", () => {
    const escapes = ['\\"', "\\\\", "\\/", "\\b", "\\f", "\\n", "\\r", "\\t", "\\u0041", "\\u00e4", "\\u00C5", "\\uD83D\\uDE00", "\\ud83d\\ude01", "\\uD800", "\\udfff", "\\u0000", "\\u001F"];
    const meant = ['"', "\\", "/", "\b", "\f", "\n", "\r", "\t", "A", "ä", "Å", "😀", "😁", "\ud800", "\udfff", "\u0000", "\u001f"];
    expect(agreed(`"${escapes.join(" ")}"`)).toBe(meant.join(" "));
    // One object, whose keys are each escape once, so that no key meets an earlier one.
    const keys = agreed(`{${escapes.map((escape, index) => `"${escape}":${String(index)}`).join(",")}}`) as object;
    expect(Object.keys(keys)).toEqual(meant);
    expect(agreed(`{"\\u0041\\n":"\\u00c5r","a\\\\b":"\\t"}`)).toEqual({ "A\n": "År", "a\\b": "\t" });
  });

  it("keep the last value of a key given twice, plainly and written with an escape, in the place of the first, and touch no prototype", () => {
    expect(Object.entries(agreed('{"a":1,"b":2,"\\u0061":3}') as object)).toEqual([
      ["a", 3],
      ["b", 2],
    ]);
    const proto = agreed('{"__proto__":1,"\\u005f_proto__":{"c":3},"constructor":1,"\\u0063onstructor":-0}') as Record<string, unknown>;
    expect(Object.getPrototypeOf(proto)).toBe(Object.prototype);
    expect(Object.keys(proto)).toEqual(["__proto__", "constructor"]);
    expect(Object.getOwnPropertyDescriptor(proto, "__proto__")?.value).toEqual({ c: 3 });
    expect(Object.is(proto.constructor, -0)).toBe(true);
    expect(({} as { c?: unknown }).c).toBeUndefined();
  });

  // The two pairs of #164 (wire/parse.test.ts), read in turn in this realm,
  // and in one text: the reader gives each key from its own text, whatever
  // it read before.
  it.each([
    ['{"a":0,"\\\\":0}', '{"a":0,"\\n":0}', ["a", "\\"], ["a", "\n"]],
    ['{"\\\\\\"":0}', '{"\\"b":0}', ['\\"'], ['"b']],
  ])("read %s and then %s, each key from its own text", (before, after, beforeKeys, afterKeys) => {
    expect(Object.keys(parseJsonFloats(before) as object)).toEqual(beforeKeys);
    expect(Object.keys(parseJsonFloats(after) as object)).toEqual(afterKeys);
    expect((parseJsonFloats(`[${before},${after}]`) as object[]).map((item) => Object.keys(item))).toEqual([beforeKeys, afterKeys]);
  });
});
