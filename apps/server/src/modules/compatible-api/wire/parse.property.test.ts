// SPDX-License-Identifier: AGPL-3.0-only

// The JSON reader of NortFox's own and JSON.parse agree (#150; issue #14,
// The body 1). On generated JSON texts, with JSON's whitespace, every
// escape, lone surrogates, numbers in every form of JSON's grammar, and keys
// such as __proto__ and constructor, given twice or more, they give the
// same values, and each number's text is its slice of the source. On
// generated texts near JSON, most of which are no JSON, they take and refuse
// the same ones, and the reader refuses with a SyntaxError.
//
// Node's JSON.parse has a fault of its own, which this test found (Node
// 24.19, V8 13.6): once it has made an object whose key holds a backslash,
// such as "\\", it may give a later object of the same keys before that
// place that key, where the later key is written with an escape and is as
// long once read, such as "\n" (wire/parse.test.ts shows it). Each object
// that it made before in the realm counts. So the generated keys hold no
// backslash, and a text near JSON that may hold one is read by a JSON.parse
// of a new realm, so that this realm's JSON.parse never makes such a key.
// parse.test.ts reads such keys case by case.

import { createContext, runInContext } from "node:vm";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { JsonNumber, parseJson } from "./parse.ts";

/** A JSON.parse, and the prototypes of the objects and arrays it makes. */
interface Realm {
  readonly parse: (text: string, reviver?: (key: string, value: unknown, context: { readonly source?: string }) => unknown) => unknown;
  readonly object: unknown;
  readonly array: unknown;
}

/** This realm's JSON.parse, whose reviver gets each primitive's source text (ES2026), which TypeScript's es2024 lib does not declare. */
const HERE: Realm = { parse: JSON.parse as Realm["parse"], object: Object.prototype, array: Array.prototype };

/** A JSON.parse of a realm of its own, which no other text has met. */
function newRealm(): Realm {
  return runInContext("({ parse: JSON.parse, object: Object.prototype, array: Array.prototype })", createContext()) as Realm;
}

/** JSON.parse's value of `text`, with each number as its source text: Node's own word on each number's slice. */
function withSource(text: string, realm: Realm): unknown {
  return realm.parse(text, (_key, value, context) => (typeof value === "number" ? new JsonNumber(String(context.source)) : value));
}

/** A value as a tree of plain parts, so that toEqual sees each kind, prototype and key in its order, how each key is defined, and each number as its text, or as a float when `floats` says so. */
function shape(value: unknown, realm: Realm, floats = false): unknown {
  if (value instanceof JsonNumber) {
    return floats ? ["float", Number(value.text)] : ["number", value.text];
  }
  if (Array.isArray(value)) {
    return ["array", Object.getPrototypeOf(value) === realm.array, value.map((item: unknown) => shape(item, realm, floats))];
  }
  if (typeof value === "object" && value !== null) {
    const keys = Reflect.ownKeys(value).map((key) => {
      const described = Object.getOwnPropertyDescriptor(value, key);
      return [key, described?.writable, described?.enumerable, described?.configurable, shape(described?.value, realm, floats)];
    });
    return ["object", Object.getPrototypeOf(value) === realm.object, keys];
  }
  return [typeof value === "number" ? "float" : typeof value, value];
}

/** What a parser does with a text: its value, or the error it throws. */
type Outcome = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: unknown };

function attempt(parse: (text: string) => unknown, text: string): Outcome {
  try {
    return { ok: true, value: parse(text) };
  } catch (error) {
    return { ok: false, error };
  }
}

/** A backslash, written with an escape in a JSON string: a key or a text that may hold one. */
const ESCAPED_BACKSLASH = /\\\\|\\u005c/i;

/** Whether a value that the reader gave has a key that holds a backslash. */
function holdsBackslashKey(value: unknown): boolean {
  if (typeof value !== "object" || value === null || value instanceof JsonNumber) {
    return false;
  }
  if (Array.isArray(value)) {
    return value.some(holdsBackslashKey);
  }
  return Object.entries(value).some(([key, item]) => key.includes("\\") || holdsBackslashKey(item));
}

/** JSON's whitespace, often none. */
const space = fc.array(fc.constantFrom(" ", "\t", "\n", "\r"), { maxLength: 2 }).map((units) => units.join(""));

/** A number by JSON's grammar, in each of its forms: a sign, a fraction, an exponent with a sign and zeros, and more digits than a float keeps. */
const number = fc.stringMatching(/^-?(0|[1-9][0-9]{0,24})(\.[0-9]{1,24})?([eE][+-]?[0-9]{1,10})?$/);

/** Four hex digits, each in either case. */
function hex(unit: number, upper: number): string {
  return unit
    .toString(16)
    .padStart(4, "0")
    .replace(/[a-f]/g, (digit: string, index: number) => ((upper >> index) & 1 ? digit.toUpperCase() : digit));
}

/** A piece of a string's text: a unit as it stands, lone surrogates included; an escape; or a surrogate, a pair or a key's name, escaped. */
const piece = fc.oneof(
  fc.integer({ min: 0x20, max: 0xffff }).filter((unit) => unit !== 0x22 && unit !== 0x5c).map((unit) => String.fromCharCode(unit)),
  fc.constantFrom("a", " ", "é", "😀", " ", "\u007f"),
  fc.constantFrom('\\"', "\\\\", "\\/", "\\b", "\\f", "\\n", "\\r", "\\t"),
  fc.tuple(fc.integer({ min: 0, max: 0xffff }), fc.nat(15)).map(([unit, upper]) => `\\u${hex(unit, upper)}`),
  fc.tuple(fc.integer({ min: 0xd800, max: 0xdfff }), fc.nat(15)).map(([unit, upper]) => `\\u${hex(unit, upper)}`),
  fc.tuple(fc.integer({ min: 0xd800, max: 0xdbff }), fc.integer({ min: 0xdc00, max: 0xdfff })).map(([high, low]) => `\\u${hex(high, 0)}\\u${hex(low, 15)}`),
);

/** A JSON string. */
const string = fc.array(piece, { maxLength: 8 }).map((pieces) => `"${pieces.join("")}"`);

/** A key that holds no backslash: often one of a few, so that keys come twice, and the names of Object.prototype, plainly and escaped. */
const key = fc.oneof(
  string.filter((text) => !ESCAPED_BACKSLASH.test(text)),
  fc.constantFrom('"a"', '"b"', '"0"', '"1"', '"__proto__"', '"\\u005f_proto__"', '"constructor"', '"toString"', '"hasOwnProperty"', '"valueOf"', '"length"', '""'),
);

/** How many items an array and an object of the texts hold: up to four at any depth. With another size than max, fast-check leaves more of them empty the deeper they lie. */
const FEW = { maxLength: 4, size: "max" } as const;

/** A JSON value, as text: a scalar, or an array or an object of such values, with whitespace around each token. */
const { value } = fc.letrec<{ value: string; array: string; object: string }>((tie) => ({
  value: fc.oneof({ depthSize: "small" }, number, string, fc.constantFrom("true", "false", "null"), tie("array"), tie("object")),
  array: fc
    .tuple(space, fc.array(fc.tuple(space, tie("value"), space), FEW))
    .map(([inside, items]) => (items.length === 0 ? `[${inside}]` : `[${items.map((parts) => parts.join("")).join(",")}]`)),
  object: fc
    .tuple(space, fc.array(fc.tuple(space, key, space, space, tie("value"), space), FEW))
    .map(([inside, members]) => (members.length === 0 ? `{${inside}}` : `{${members.map(([before, name, after, colon, item, end]) => `${before}${name}${after}:${colon}${item}${end}`).join(",")}}`)),
}));

/** A JSON text: a value with whitespace around it. */
const document = fc.tuple(space, value, space).map((parts) => parts.join(""));

/** What may be put into a text: tokens, a piece of one, and units that JSON does not take where they land. */
const stray = fc.constantFrom(
  ",",
  ":",
  "[",
  "]",
  "{",
  "}",
  '"',
  "\\",
  "0",
  "1",
  "-",
  "+",
  ".",
  "e",
  "E",
  " ",
  "\v",
  "\f",
  " ",
  "﻿",
  " ",
  "\u0000",
  "\u001f",
  "\n",
  "\ud800",
  "x",
  "u",
  "\\u",
  "\\x",
  "n",
  "t",
  "NaN",
  "Infinity",
  "//",
  "/*",
  "'",
  "true",
  "null",
);

/** A change to a text: a stray put in, a unit taken out or put in another's place, or the text cut off. */
const change = fc.record({ at: fc.nat(), kind: fc.constantFrom("insert", "delete", "replace", "cut"), stray });

type Change = typeof change extends fc.Arbitrary<infer T> ? T : never;

function changed(text: string, { at, kind, stray: put }: Change): string {
  const index = at % (text.length + 1);
  switch (kind) {
    case "insert":
      return `${text.slice(0, index)}${put}${text.slice(index)}`;
    case "delete":
      return `${text.slice(0, index)}${text.slice(index + 1)}`;
    case "replace":
      return `${text.slice(0, index)}${put}${text.slice(index + 1)}`;
    case "cut":
      return text.slice(0, index);
  }
}

/** A text near JSON: a JSON text with one to three changes. */
const nearJson = fc.tuple(document, fc.array(change, { minLength: 1, maxLength: 3 })).map(([text, changes]) => changes.reduce(changed, text));

// The coverage run makes the reader about thirty times slower
// (wire/parse.test.ts), so these get more time than the default.
describe("parseJson and JSON.parse", { timeout: 60_000 }, () => {
  it("give the same value of every JSON text, each number as its slice of the source", async () => {
    await fc.assert(
      fc.property(document, (text) => {
        const read = parseJson(text);
        expect(shape(read, HERE)).toEqual(shape(withSource(text, HERE), HERE));
        expect(shape(read, HERE, true)).toEqual(shape(HERE.parse(text), HERE));
      }),
      { numRuns: 3000 },
    );
  });

  it("keep each number's text exactly as it was written, between any whitespace", async () => {
    await fc.assert(
      fc.property(fc.array(fc.tuple(space, number, space), { minLength: 1, maxLength: 20 }), (items) => {
        const text = `[${items.map((parts) => parts.join("")).join(",")}]`;
        const read = parseJson(text) as JsonNumber[];
        expect(read.map((item) => item.text)).toEqual(items.map(([, written]) => written));
        expect(read.every((item) => item instanceof JsonNumber)).toBe(true);
      }),
      { numRuns: 1000 },
    );
  });

  it("take and refuse the same texts near JSON, and the reader refuses with a SyntaxError", async () => {
    let runs = 0;
    let refusals = 0;
    await fc.assert(
      fc.property(nearJson, (text) => {
        const read = attempt(parseJson, text);
        // A text that may hold a key with a backslash goes to a realm of its own.
        const realm = (read.ok ? holdsBackslashKey(read.value) : ESCAPED_BACKSLASH.test(text)) ? newRealm() : HERE;
        const plain = attempt(realm.parse, text);
        runs += 1;
        expect(read.ok).toBe(plain.ok);
        if (read.ok && plain.ok) {
          expect(shape(read.value, HERE, true)).toEqual(shape(plain.value, realm));
          expect(shape(read.value, HERE)).toEqual(shape(withSource(text, realm), realm));
        }
        if (!read.ok) {
          refusals += 1;
          expect(read.error).toBeInstanceOf(SyntaxError);
        }
      }),
      { numRuns: 5000 },
    );
    // Most texts near JSON are no JSON, so the refusals are well tested.
    expect(refusals / runs).toBeGreaterThan(0.6);
  });
});
