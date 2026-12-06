// SPDX-License-Identifier: AGPL-3.0-only

// The JSON reader of NortFox's own (#150; issue #14, The body 1; plan 2.10),
// case by case, each beside JSON.parse: it gives the values that JSON.parse
// gives, with each number as its own text, and refuses what JSON.parse
// refuses, with a SyntaxError. A key __proto__ or constructor is a plain own
// key, and a key given twice keeps its last value. Only JSON's four
// whitespace characters count. A string takes every escape, and a lone
// surrogate as JSON.parse does. A number follows JSON's grammar alone. A
// value nested half a million levels deep is read without a stack. And
// 1 MiB of numbers costs a small multiple of a plain JSON.parse, where the
// reviver that kept each number's text cost fifty or more.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { BODY_LIMIT } from "../../../api/v1.ts";
import { JsonNumber, parseJson } from "./parse.ts";

/** JSON.parse with a reviver that gets each primitive's source text (ES2026), which TypeScript's es2024 lib does not declare. */
const parseWithSource = JSON.parse as (text: string, reviver: (key: string, value: unknown, context: { readonly source?: string }) => unknown) => unknown;

/** JSON.parse's value of `text`, with each number as its source text: Node's own word on each number's slice. */
function withSource(text: string): unknown {
  return parseWithSource(text, (_key, value, context) => (typeof value === "number" ? new JsonNumber(String(context.source)) : value));
}

/** A value as a tree of plain parts, so that toEqual sees each kind, prototype and key in its order, how each key is defined, and each number as its text, or as a float when `floats` says so. */
function shape(value: unknown, floats = false): unknown {
  if (value instanceof JsonNumber) {
    return floats ? ["float", Number(value.text)] : ["number", value.text];
  }
  if (Array.isArray(value)) {
    return ["array", Object.getPrototypeOf(value) === Array.prototype, value.map((item: unknown) => shape(item, floats))];
  }
  if (typeof value === "object" && value !== null) {
    const keys = Reflect.ownKeys(value).map((key) => {
      const described = Object.getOwnPropertyDescriptor(value, key);
      return [key, described?.writable, described?.enumerable, described?.configurable, shape(described?.value, floats)];
    });
    return ["object", Object.getPrototypeOf(value) === Object.prototype, keys];
  }
  return [typeof value === "number" ? "float" : typeof value, value];
}

/** The reader's value of `text`, once it is seen to agree with JSON.parse's, number texts and floats alike. */
function agreed(text: string): unknown {
  const value = parseJson(text);
  expect(shape(value)).toEqual(shape(withSource(text)));
  expect(shape(value, true)).toEqual(shape(JSON.parse(text)));
  return value;
}

/** Checks that JSON.parse and the reader both refuse `text`, with a SyntaxError. */
function refused(text: string): void {
  expect(() => JSON.parse(text) as unknown).toThrow(SyntaxError);
  expect(() => parseJson(text)).toThrow(SyntaxError);
}

describe("parseJson's values", () => {
  it("gives objects, arrays, strings, booleans and null as JSON.parse does, and each number as its own text", () => {
    const value = agreed(' {"a":1.10,"b":[1e999999999,-0,200.50,1E+05],"c":"200.50","d":true,"e":false,"f":null,"g":{},"h":[],"i":[[]]} ');
    expect(value).toStrictEqual({
      a: new JsonNumber("1.10"),
      b: [new JsonNumber("1e999999999"), new JsonNumber("-0"), new JsonNumber("200.50"), new JsonNumber("1E+05")],
      c: "200.50",
      d: true,
      e: false,
      f: null,
      g: {},
      h: [],
      i: [[]],
    });
  });

  it.each(["1", " -0.5e-3 ", '"x"', "true", "false", "null", "[]", "{}", "\t\r\n 7 \n", "[ ]", "{ }", "[\n]"])("reads %j, a value of any kind with JSON's whitespace around it", (text) => {
    agreed(text);
  });

  it("keeps a number of 100,000 digits as its text", () => {
    const digits = "9".repeat(100_000);
    expect(parseJson(`{"a":-${digits}.${digits}e-${digits}}`)).toStrictEqual({ a: new JsonNumber(`-${digits}.${digits}e-${digits}`) });
  });

  it("keeps the order of an object's keys as JSON.parse does, integer keys first", () => {
    expect(Object.keys(agreed('{"b":1,"2":2,"1":3,"a":4,"-1":5,"01":6}') as object)).toEqual(["1", "2", "b", "a", "-1", "01"]);
  });
});

describe("parseJson's keys", () => {
  it("makes __proto__, constructor and the other names of Object.prototype plain own keys, and touches no prototype", () => {
    const text = '{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":2}},"toString":3,"hasOwnProperty":4,"valueOf":[5],"__defineSetter__":6}';
    const value = agreed(text) as Record<string, unknown>;
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
    expect(Object.keys(value)).toEqual(["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf", "__defineSetter__"]);
    for (const key of Object.keys(value)) {
      expect(Object.getOwnPropertyDescriptor(value, key)).toMatchObject({ writable: true, enumerable: true, configurable: true });
    }
    expect(Object.getPrototypeOf(value["__proto__"])).toBe(Object.prototype);
    expect((value as { polluted?: unknown }).polluted).toBeUndefined();
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
    expect(Object.hasOwn(Object.prototype, "polluted")).toBe(false);
    expect(Object.getOwnPropertyDescriptor(value, "toString")?.value).toStrictEqual(new JsonNumber("3"));
  });

  it("makes a key __proto__ written with escapes a plain own key too, and one inside an array's object", () => {
    const value = agreed('[{"\\u005f_proto__":{"polluted":1}},{"__pro\\u0074o__":[]}]') as Record<string, unknown>[];
    for (const item of value) {
      expect(Object.keys(item)).toEqual(["__proto__"]);
      expect(Object.getPrototypeOf(item)).toBe(Object.prototype);
    }
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });

  // Node's JSON.parse has a fault here (Node 24.19, V8 13.6). Once it has
  // made an object whose key holds a backslash, it may give a later object
  // of the same keys before that place the earlier key, where the later key
  // is written with an escape and is as long once read. After
  // {"a":0,"\\":0}, whose second key is one backslash, it gives
  // {"a":0,"\n":0} the key \ too, where JSON says a line feed. After
  // {"\\\"":0}, it gives {"\"b":0} the key \" where JSON says "b. Each
  // object that it made before in the realm counts, so JSON.parse runs in a
  // realm of its own here, and no other case meets its fault. A JSON.parse
  // without the fault gives the right key, which the test takes too. The
  // reader reads each key from its own text.
  it.each([
    ['{"a":0,"\\\\":0}', ["a", "\\"], '{"a":0,"\\n":0}', ["a", "\n"]],
    ['{"\\\\\\"":0}', ['\\"'], '{"\\"b":0}', ['"b']],
  ])("reads %s and then %s, each key from its own text", (before, beforeKeys, after, afterKeys) => {
    const realm = (): ((text: string) => object) => runInContext("JSON.parse", createContext()) as (text: string) => object;
    expect(Object.keys(realm()(after))).toEqual(afterKeys);
    const parse = realm();
    expect(Object.keys(parse(before))).toEqual(beforeKeys);
    // Node 24.19 gives the earlier key here.
    expect([beforeKeys, afterKeys]).toContainEqual(Object.keys(parse(after)));
    expect(Object.keys(parseJson(before) as object)).toEqual(beforeKeys);
    expect(Object.keys(parseJson(after) as object)).toEqual(afterKeys);
  });

  it("reads keys with backslashes and escapes in them", () => {
    expect(Object.keys(parseJson('{"\\\\":1,"\\u005c\\u005C":2,"a\\\\b":3,"\\\\\\"":4}') as object)).toEqual(["\\", "\\\\", "a\\b", '\\"']);
    expect(Object.keys(parseJson('{"\\u0041":1,"\\n":2,"\\"":3}') as object)).toEqual(["A", "\n", '"']);
  });

  it("keeps the last value of a key given twice, in the place of the first, as JSON.parse does", () => {
    expect(Object.entries(agreed('{"a":1,"b":2,"a":3}') as object)).toEqual([
      ["a", new JsonNumber("3")],
      ["b", new JsonNumber("2")],
    ]);
    const proto = agreed('{"__proto__":1,"b":2,"__proto__":{"c":3}}') as Record<string, unknown>;
    expect(Object.keys(proto)).toEqual(["__proto__", "b"]);
    expect(Object.getPrototypeOf(proto)).toBe(Object.prototype);
    expect(proto["__proto__"]).toStrictEqual({ c: new JsonNumber("3") });
    expect(Object.entries(agreed('{"constructor":1,"constructor":"x","constructor":null}') as object)).toEqual([["constructor", null]]);
  });
});

describe("parseJson's whitespace", () => {
  it("takes JSON's four whitespace characters around every token", () => {
    expect(agreed('\t{\n"a"\r:\t[ 1 ,\r\n2 ]\n,\r"b" : { "c" :true } , "d":[ ] }\r\n')).toStrictEqual({
      a: [new JsonNumber("1"), new JsonNumber("2")],
      b: { c: true },
      d: [],
    });
  });

  it.each(["\v", "\f", "\u00a0", "\ufeff", "\u2028", "\u2029", "\u3000", "\u0085", "\u0000", "\u001f"])("refuses %j as whitespace, around every token", (space) => {
    for (const text of [`${space}1`, `1${space}`, `[${space}1]`, `[1${space}]`, `[1,${space}2]`, `{${space}"a":1}`, `{"a"${space}:1}`, `{"a":${space}1}`, `{"a":1${space}}`]) {
      refused(text);
    }
  });
});

describe("parseJson's strings", () => {
  it("reads every escape, \\u in either case and a surrogate pair among them", () => {
    expect(agreed('"\\" \\\\ \\/ \\b \\f \\n \\r \\t \\u0041 \\u00e4 \\u00E4 \\uD83D\\uDE00 \\ud83d\\ude00 \\u0000 \\u001F"')).toBe('" \\ / \b \f \n \r \t A ä ä 😀 😀 \u0000 \u001f');
    expect(agreed('{"\\u0041\\n":"\\u00c5r"}')).toStrictEqual({ "A\n": "År" });
  });

  it("gives an escaped lone surrogate as a lone code unit, as JSON.parse does", () => {
    for (const [text, units] of [
      ['"\\uD800"', [0xd800]],
      ['"\\uDC00"', [0xdc00]],
      ['"\\uDC00\\uD800"', [0xdc00, 0xd800]],
      ['"\\uD800x"', [0xd800, 0x78]],
      ['"a\\udbff"', [0x61, 0xdbff]],
      ['"\\uD800\\u0041"', [0xd800, 0x41]],
    ] as const) {
      const value = agreed(text) as string;
      expect(Array.from({ length: value.length }, (_unit, index) => value.charCodeAt(index))).toEqual(units);
    }
  });

  it("takes a lone surrogate, U+2028, U+2029, DEL and every other unit from U+0020 up as it stands, in a value and in a key", () => {
    const units = "\ud800 \udc00 \udc00\ud800 \u2028\u2029\u007f\u0080€😀 ~";
    expect(agreed(`{"${units}":"${units}"}`)).toStrictEqual({ [units]: units });
  });

  it("refuses each control character from U+0000 to U+001F inside a string, as a value and as a key", () => {
    for (let unit = 0; unit < 0x20; unit += 1) {
      const control = String.fromCharCode(unit);
      refused(`"a${control}b"`);
      refused(`{"a${control}":1}`);
      refused(`"\\n${control}"`);
    }
  });

  it.each([
    '"\\x41"',
    '"\\a"',
    '"\\0"',
    "\"\\'\"",
    '"\\U0041"',
    '"\\u41"',
    '"\\u004"',
    '"\\u004G"',
    '"\\u004g"',
    '"\\u 041"',
    '"\\u-041"',
    '"\\"',
    '"abc',
    '"a\\u00',
    '"\\',
    '"',
    '"a\\n',
    "'a'",
    '"\\ud800',
  ])("refuses %j, a string that JSON does not take", (text) => {
    refused(text);
    refused(`[${text}]`);
    refused(`{${text}:1}`);
  });

  it("reads a long string with escapes and without, whole", () => {
    const plain = "abc ".repeat(50_000);
    expect(agreed(`["${plain}","${plain.replaceAll(" ", "\\n")}"]`)).toStrictEqual([plain, plain.replaceAll(" ", "\n")]);
  });
});

describe("parseJson's numbers", () => {
  it.each(["0", "-0", "1", "-1", "10", "1.5", "-1.5", "0.5", "1e5", "1E5", "1e+5", "1e-5", "1.5e-0005", "0e0", "0.0", "-0.0e-0", "1e999999999", "123456789012345678901234567890.123456789", "9007199254740993"])(
    "keeps %s, by JSON's grammar, as its own text",
    (text) => {
      expect(agreed(text)).toStrictEqual(new JsonNumber(text));
      expect(agreed(` [ ${text} , ${text} ] `)).toStrictEqual([new JsonNumber(text), new JsonNumber(text)]);
      expect(agreed(`{"a":${text}}`)).toStrictEqual({ a: new JsonNumber(text) });
    },
  );

  it.each(["+1", "01", "-01", "00", "-00", "1.", ".5", "-.5", "1.e5", "1e", "1E", "1e+", "1e-", "1e+-1", "-", "--1", "-+1", "+", "NaN", "-NaN", "Infinity", "-Infinity", "0x10", "1_000", "0.5.5", "1e5e5", "1e5.5", "\u0663", "\uff11", "-a", "1 2", "- 1", "1 .5", "1e 5"])(
    "refuses %j, which JSON's grammar does not take",
    (text) => {
      refused(text);
      refused(`[${text}]`);
      refused(`{"a":${text}}`);
    },
  );
});

describe("parseJson's other refusals", () => {
  it.each([
    "",
    " ",
    "\t\r\n",
    "tru",
    "True",
    "nul",
    "nulll",
    "falsee",
    "fals",
    "t",
    "undefined",
    "[1,]",
    "[,1]",
    "[1 2]",
    "[1,,2]",
    "[",
    "]",
    "[[]",
    "[]]",
    "[1",
    "[1,",
    "{",
    "}",
    "{}}",
    '{"a"}',
    '{"a":}',
    '{"a" 1}',
    '{"a":1',
    '{"a":1,',
    '{"a"',
    "{a:1}",
    "{'a':1}",
    '{"a":1,}',
    "{,}",
    '{"a":1 "b":2}',
    "{1:1}",
    "{null:1}",
    '{"a":1}}',
    "{} {}",
    "[] []",
    "1 1",
    "1,5",
    '"a" "b"',
    "/* */1",
    "1 // x",
    '{"a":1,"b"}',
    '{"a":1,"b":}',
    "nul\u0000l",
    "\ud800",
    "[\ud800]",
    "x",
    "@",
  ])("refuses %j, which is no JSON", (text) => {
    refused(text);
  });
});

// The coverage run makes the reader about thirty times slower (parseJson's
// speed, below), so these cases get more time than the default.
describe("parseJson's depth", { timeout: 30_000 }, () => {
  /** The value inside `levels` arrays or objects, walked without a stack. */
  function inside(value: unknown, levels: number, step: (container: unknown) => unknown): unknown {
    let found = value;
    for (let level = 0; level < levels; level += 1) {
      found = step(found);
    }
    return found;
  }

  const firstItem = (container: unknown): unknown => (container as unknown[])[0];
  const keyA = (container: unknown): unknown => (container as Record<string, unknown>)["a"];

  // A body of 1 MiB holds at most about 524,000 arrays, one in the other,
  // or 174,000 objects. Each case is named in words, so that a failing one
  // never prints half a million brackets.
  it("reads arrays nested 500,000 levels deep without a stack, as JSON.parse does, and keeps the number inside", () => {
    const depth = 500_000;
    const text = `${"[".repeat(depth)}1${"]".repeat(depth)}`;
    expect(() => JSON.parse(text) as unknown).not.toThrow();
    expect(inside(parseJson(text), depth, firstItem)).toStrictEqual(new JsonNumber("1"));
  });

  it("reads objects nested 150,000 levels deep, and arrays and objects in turn, and keeps the number inside", () => {
    const depth = 150_000;
    const objects = `${'{"a":'.repeat(depth)}-2.5${"}".repeat(depth)}`;
    expect(() => JSON.parse(objects) as unknown).not.toThrow();
    expect(inside(parseJson(objects), depth, keyA)).toStrictEqual(new JsonNumber("-2.5"));
    const mixed = `${'[{"a":'.repeat(depth)}7${"}]".repeat(depth)}`;
    expect(() => JSON.parse(mixed) as unknown).not.toThrow();
    expect(inside(parseJson(mixed), depth, (container) => keyA(firstItem(container)))).toStrictEqual(new JsonNumber("7"));
  });

  it.each([
    ["500,000 [ never closed", "[".repeat(500_000)],
    ["500,000 [ and a number, never closed", `${"[".repeat(500_000)}1`],
    ["500,000 [ and one ] fewer", `${"[".repeat(500_000)}${"]".repeat(499_999)}`],
    ["500,000 [ closed by } at the last", `${"[".repeat(500_000)}${"]".repeat(499_999)}}`],
    ["500,000 [ and one ] more", `${"[".repeat(500_000)}${"]".repeat(500_001)}`],
    ['150,000 {"a": closed by ] at the last', `${'{"a":'.repeat(150_000)}1${"}".repeat(149_999)}]`],
    ['150,000 {"a": with no value', '{"a":'.repeat(150_000)],
  ])("refuses %s with a SyntaxError", (_case, text) => {
    refused(text);
  });
});

/** How many plain parses of the same text the reader may cost at most. */
const SPEED_BOUND = 10;

/**
 * The measure, which runs in a Node process of its own, with the text of
 * `count` numbers 1 in an array: the best of ten plain parses and of ten
 * reads, taken in turn, after three of each to warm up, and the best of two
 * parses with the reviver that kept each number's text before #150. It
 * prints them as JSON, with how many items the reader gave.
 */
const MEASURE = `
const { parseJson } = await import(process.argv[1]);
const count = Number(process.argv[2]);
const text = "[" + Array.from({ length: count }, () => "1").join(",") + "]";
const timed = (parse) => { const started = performance.now(); parse(text); return performance.now() - started; };
const reviver = (_key, value, context) => (typeof value === "number" ? { text: context.source } : value);
let plain = Infinity;
let exact = Infinity;
for (let run = 0; run < 13; run += 1) {
  const plainTime = timed(JSON.parse);
  const exactTime = timed(parseJson);
  if (run >= 3) { plain = Math.min(plain, plainTime); exact = Math.min(exact, exactTime); }
}
let revived = Infinity;
for (let run = 0; run < 2; run += 1) { revived = Math.min(revived, timed((source) => JSON.parse(source, reviver))); }
console.log(JSON.stringify({ items: parseJson(text).length, plain, exact, revived }));
`;

/** What the measure prints. */
interface Measured {
  readonly items: number;
  readonly plain: number;
  readonly exact: number;
  readonly revived: number;
}

describe("parseJson's speed", () => {
  // The coverage run turns on V8's coverage in the test's process, which
  // keeps JavaScript out of V8's optimising compiler: there the reader runs
  // about thirty times slower than JSON.parse, which is native code, and the
  // measure would say more of the coverage than of the reader. So the
  // measure runs in a Node process of its own, with no coverage and no
  // NODE_OPTIONS, as the server runs, and reads parse.ts as it is.
  //
  // On Node 24.19 on Windows, 1 MiB of numbers takes 9 to 22 ms with a
  // plain JSON.parse, 33 to 88 ms with the reader, and 610 to 1,911 ms with
  // the reviver: 3.2 to 4.1 plain parses for the reader, also beside
  // fourteen busy processes, and 55 to 94 for the reviver. The bound, ten,
  // leaves room for a slower machine, and the reviver's cost in the same
  // process is checked to pass it, so the bound still tells the two apart.
  it("reads 1 MiB of numbers in a small multiple of a plain JSON.parse of the same text, where the reviver took many", async () => {
    const count = BODY_LIMIT / 2 - 1;
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== "NODE_V8_COVERAGE" && name !== "NODE_OPTIONS"));
    const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "--eval", MEASURE, new URL("./parse.ts", import.meta.url).href, String(count)], { env });
    const measured = JSON.parse(stdout) as Measured;
    const report = `plain ${measured.plain.toFixed(1)} ms, the reader ${measured.exact.toFixed(1)} ms, the reviver ${measured.revived.toFixed(1)} ms`;
    expect(measured.items).toBe(count);
    expect(measured.exact / measured.plain, report).toBeLessThan(SPEED_BOUND);
    expect(measured.revived / measured.plain, report).toBeGreaterThan(SPEED_BOUND);
  }, 60_000);
});

/**
 * How many times the memory of JSON.parse's value the reader's value may
 * hold at most, for a body of arrays and for a body of objects.
 */
const MEMORY_BOUND = { arrays: 1.2, objects: 2 } as const;

/**
 * The memory measure, which runs in a Node process of its own with
 * --expose-gc. Its cases are texts of at most 1 MiB, of arrays or of
 * objects. It reads a sixteenth of each case with each parser to warm up,
 * and then the whole case with each, and weighs the heap that the value
 * holds after a full collection. Where the text holds numbers, JSON.parse
 * gets a reviver that makes each number the reader's JsonNumber, so that
 * both make the same value. It prints the cases as JSON.
 */
const MEMORY_MEASURE = `
const { JsonNumber, parseJson } = await import(process.argv[1]);
const limit = Number(process.argv[2]);
const revived = (text) => JSON.parse(text, (_key, value, context) => (typeof value === "number" ? new JsonNumber(context.source) : value));
const cases = (size) => {
  const items = (item) => "[" + Array.from({ length: Math.floor((size - 2) / (item.length + 1)) }, () => item).join(",") + "]";
  const nested = (open, inner, close) => { const depth = Math.floor((size - inner.length) / (open.length + close.length)); return open.repeat(depth) + inner + close.repeat(depth); };
  return [
    ["arrays", "arrays nested as deep as 1 MiB holds", nested("[", "", "]"), JSON.parse],
    ["arrays", "1 MiB of [null] in an array", items("[null]"), JSON.parse],
    ["arrays", '1 MiB of ["a",true,false] in an array', items('["a",true,false]'), JSON.parse],
    ["arrays", "1 MiB of [1] in an array", items("[1]"), revived],
    ["arrays", "1 MiB of numbers in an array", items("1"), revived],
    ["objects", "objects nested as deep as 1 MiB holds", nested('{"a":', "null", "}"), JSON.parse],
    ["objects", '1 MiB of {"a":null} in an array', items('{"a":null}'), JSON.parse],
    ["objects", '1 MiB of {"a":null,"b":null,"c":null,"d":null,"e":null} in an array', items('{"a":null,"b":null,"c":null,"d":null,"e":null}'), JSON.parse],
  ];
};
const held = (parse, text) => {
  globalThis.gc();
  const before = process.memoryUsage().heapUsed;
  const value = parse(text);
  globalThis.gc();
  const after = process.memoryUsage().heapUsed;
  return value === undefined ? 0 : after - before;
};
for (const [, , text, parse] of cases(limit / 16)) {
  parse(text);
  parseJson(text);
}
const measured = cases(limit).map(([kind, name, text, parse]) => ({ kind, name, bytes: text.length, plain: held(parse, text), reader: held(parseJson, text) }));
console.log(JSON.stringify(measured));
`;

/** What the memory measure prints for each case. */
interface MemoryMeasured {
  readonly kind: keyof typeof MEMORY_BOUND;
  readonly name: string;
  readonly bytes: number;
  readonly plain: number;
  readonly reader: number;
}

describe("parseJson's memory", () => {
  // JSON.parse makes each array its own size. An array that grows by push
  // keeps the room it grew into, 17 slots for its first item. So the reader
  // makes each array when it closes, as a slice (wire/parse.ts). With push,
  // a body of nested or many small arrays held about three times the memory
  // of JSON.parse's value: 96 MB for the arrays nested as deep as 1 MiB
  // holds, where JSON.parse's value holds 29 MB. With the slice, each case
  // of arrays holds what JSON.parse's value holds, on Node 24.19 on Windows.
  //
  // An object is another matter. JSON.parse makes it its own size too, but
  // V8 gives an object that JavaScript makes room for four keys, and more
  // keys a store that grows in steps, and JavaScript cannot make it
  // smaller. So the reader's objects hold more than JSON.parse's: 1.4 to
  // 1.75 times in these cases, the most for objects of one key. That is
  // about 24 bytes for each object, which takes five bytes of text at
  // least, so at most about 5 MB for a body of 1 MiB, where the arrays that
  // kept their room held 67 MB more. The bound for objects, two, keeps
  // that, and fails if objects ever hold much more.
  //
  // The measure runs in a Node process of its own, as the speed's measure
  // does, with --expose-gc, so that it can collect the garbage before it
  // weighs a value.
  it("holds the memory of JSON.parse's value for arrays, and less than twice it for objects, nested deep or many in an array", async () => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== "NODE_V8_COVERAGE" && name !== "NODE_OPTIONS"));
    const { stdout } = await promisify(execFile)(process.execPath, ["--expose-gc", "--input-type=module", "--eval", MEMORY_MEASURE, new URL("./parse.ts", import.meta.url).href, String(BODY_LIMIT)], { env });
    const measured = JSON.parse(stdout) as MemoryMeasured[];
    expect(measured.map(({ kind }) => kind)).toEqual(["arrays", "arrays", "arrays", "arrays", "arrays", "objects", "objects", "objects"]);
    for (const { kind, name, bytes, plain, reader } of measured) {
      const report = `${name}: JSON.parse's value ${(plain / 1e6).toFixed(1)} MB, the reader's ${(reader / 1e6).toFixed(1)} MB`;
      expect(bytes, report).toBeLessThanOrEqual(BODY_LIMIT);
      expect(bytes, report).toBeGreaterThan(BODY_LIMIT - 100);
      expect(plain, report).toBeGreaterThan(1e6);
      expect(reader / plain, report).toBeLessThan(MEMORY_BOUND[kind]);
    }
  }, 60_000);
});
