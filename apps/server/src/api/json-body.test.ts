// SPDX-License-Identifier: AGPL-3.0-only

// The answers of the JSON reader of /v1 and /mcp, as JSON.parse gives them
// (parseJsonBytes in v1.ts). They are pinned here so that a change of the
// reader, such as one for #164, changes none of them. A body over 1 MiB
// gets 413, by its Content-Length and as it comes. A body that is not JSON
// in UTF-8 gets 400: malformed-json on /v1, and JSON-RPC's parse error on
// /mcp. A key given twice keeps its last value, in the place of the first.
// An escaped lone surrogate is one code unit. A value nested as deep as
// 1 MiB holds is read whole, and refused by its place, not its depth. A
// number is the float that JSON.parse makes of it, past 2^53 too. None of
// these pins reads a key written with an escape after an object whose key
// holds a backslash, where Node's JSON.parse may give the earlier key
// (#164). The cases after them do, and get each key from its own text.

import { CLIENT_CAPABILITIES_META_KEY, CLIENT_INFO_META_KEY, PROTOCOL_VERSION_META_KEY } from "@modelcontextprotocol/client";
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { bearer, buildTestApp, principalOf, problemIn, testResolver, untouchedDatabase, writeHeaders } from "../../test/api.ts";
import { BODY_LIMIT, parseJsonBytes, readBody } from "./v1.ts";

const TOKENS = { writer: await principalOf(randomUUID()) };

/** The test app, with a database that refuses every question: no case here gets as far as one. */
function testApp() {
  const database = untouchedDatabase();
  return { database, app: buildTestApp({ database, resolve: testResolver(TOKENS), report: () => undefined }) };
}

/** Posts `body` as it is to the test-only write on /v1, on `app` or on an app of its own. */
async function postV1(body: string | Uint8Array, headers: Record<string, string> = writeHeaders("writer", randomUUID()), app = testApp().app): Promise<Response> {
  return app.hono.request("/v1/test-vouchers", { method: "POST", headers, body });
}

/** The 2026-07-28 envelope of a tool call. */
const ENVELOPE = JSON.stringify({
  [PROTOCOL_VERSION_META_KEY]: "2026-07-28",
  [CLIENT_INFO_META_KEY]: { name: "nortfox-tests", version: "0.0.0" },
  [CLIENT_CAPABILITIES_META_KEY]: {},
});

/** The headers of a 2026-07-28 call of getHealth, which answers with one JSON body. */
const CALL_HEADERS = {
  ...bearer("writer"),
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
  "mcp-protocol-version": "2026-07-28",
  "mcp-method": "tools/call",
  "mcp-name": "getHealth",
};

/** The text of a call of getHealth, with `id` and `args` as JSON text, as they are. */
function callText(args: string, id = "1"): string {
  return `{"jsonrpc":"2.0","id":${id},"method":"tools/call","params":{"name":"getHealth","arguments":${args},"_meta":${ENVELOPE}}}`;
}

/** Posts `body` as it is to /mcp, on `app` or on an app of its own. */
async function postMcp(body: string | Uint8Array, headers: Record<string, string> = CALL_HEADERS, app = testApp().app): Promise<Response> {
  return app.hono.request("/mcp", { method: "POST", headers, body });
}

/** /v1's reader's value of `body`, which it must take. */
async function readV1(body: string | Uint8Array): Promise<unknown> {
  const read = await readBody(new Request("https://nortfox.example/v1/test-vouchers", { method: "POST", headers: { "content-type": "application/json" }, body }), "sv");
  if (!read.ok) {
    throw new Error(`/v1's reader refused ${String(body)}.`);
  }
  return read.value;
}

/** The pointers of the unknown fields in a refusal, problem details on /v1 or a tool's result on /mcp. */
function unknownPointers(problem: unknown): string[] {
  const { errors } = problem as { readonly errors?: readonly { readonly code: string; readonly pointer: string }[] };
  return (errors ?? []).filter((error) => error.code === "unknown-field").map((error) => error.pointer);
}

/** The structured content of a tool's result in a 2026-07-28 answer. */
async function structuredIn(response: Response): Promise<unknown> {
  expect(response.status).toBe(200);
  const answer = (await response.json()) as { readonly result?: { readonly structuredContent?: unknown } };
  return answer.result?.structuredContent;
}

/** The JSON-RPC error of /mcp to a body that is not JSON in UTF-8. */
const PARSE_ERROR = { jsonrpc: "2.0", error: { code: -32700, message: "Parse error: the body is not valid JSON in UTF-8." }, id: null };

/** U+00A0, which JSON does not take as whitespace. */
const NO_BREAK_SPACE = String.fromCharCode(0xa0);

/** U+FEFF, which the UTF-8 decoder drops once at the start of the text. */
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);

/** The problem of /v1 to a body that is not JSON in UTF-8. */
const MALFORMED = { type: "about:blank", title: "Bad Request", status: 400, detail: "Innehållet är inte giltig JSON i UTF-8.", code: "malformed-json" };

/** /v1's problem for a body over 1 MiB. */
const TOO_LARGE_V1 = { type: "about:blank", title: "Content Too Large", status: 413, detail: "Innehållet är större än 1 MiB.", code: "payload-too-large" };

/** /mcp's JSON-RPC error for a body over 1 MiB. */
const TOO_LARGE_MCP = { jsonrpc: "2.0", error: { code: -32000, message: "Payload Too Large: Request body must not exceed 1048576 bytes" }, id: null };

/** The headers of a body that says it is one byte over 1 MiB. */
const OVER_BY_LENGTH = { "content-length": String(BODY_LIMIT + 1) };

/** A body one byte over 1 MiB, of JSON's whitespace. Sent as text, it has no Content-Length. */
const OVER = " ".repeat(BODY_LIMIT + 1);

/** `text` padded to exactly 1 MiB with `pad`, which is JSON's whitespace. */
function exactlyOneMiB(text: string, pad: string): string {
  const body = text.padEnd(BODY_LIMIT, pad);
  expect(Buffer.byteLength(body, "utf8")).toBe(BODY_LIMIT);
  return body;
}

describe("the answers of /v1's and /mcp's JSON reader", () => {
  // One request a test (#193). Each request builds its own test app, which
  // costs 0.1 to 1.2 seconds on a loaded machine, coverage or not. The
  // request itself costs 2 to 112 ms. Six of them in one test ran past
  // Vitest's 5 seconds under load.
  describe("a body over 1 MiB, and one of exactly 1 MiB", () => {
    it("/v1 refuses a body whose Content-Length is over 1 MiB with 413", async () => {
      const counted = await postV1("{}", { ...writeHeaders("writer", randomUUID()), ...OVER_BY_LENGTH });
      expect([counted.status, await problemIn(counted)]).toEqual([413, TOO_LARGE_V1]);
    });

    it("/v1 refuses a body over 1 MiB with 413 as it comes, when no Content-Length says so", async () => {
      const streamed = await postV1(OVER);
      expect([streamed.status, await problemIn(streamed)]).toEqual([413, TOO_LARGE_V1]);
    });

    it("/v1 reads a body of exactly 1 MiB: an unknown field, padded with JSON's whitespace", async () => {
      expect(unknownPointers(await problemIn(await postV1(exactlyOneMiB('{"x":0}', " "))))).toEqual(["/x"]);
    });

    it("/mcp refuses a body whose Content-Length is over 1 MiB with 413", async () => {
      const countedMcp = await postMcp("{}", { ...CALL_HEADERS, ...OVER_BY_LENGTH });
      expect([countedMcp.status, await countedMcp.json()]).toEqual([413, TOO_LARGE_MCP]);
    });

    it("/mcp refuses a body over 1 MiB with 413 as it comes, when no Content-Length says so", async () => {
      const streamedMcp = await postMcp(OVER);
      expect([streamedMcp.status, await streamedMcp.json()]).toEqual([413, TOO_LARGE_MCP]);
    });

    it("/mcp reads a body of exactly 1 MiB: an unknown argument, padded with JSON's whitespace", async () => {
      expect(unknownPointers(await structuredIn(await postMcp(exactlyOneMiB(callText('{"x":0}'), "\n"))))).toEqual(["/x"]);
    });
  });

  it.each([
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
    ["a byte order mark twice", `${BYTE_ORDER_MARK}${BYTE_ORDER_MARK}{}`],
  ])("refuses %s: 400 malformed-json on /v1, and 400 with JSON-RPC's parse error on /mcp", async (_name, text) => {
    const v1 = await postV1(text);
    expect([v1.status, await problemIn(v1)]).toEqual([400, MALFORMED]);
    const mcp = await postMcp(text);
    expect([mcp.status, await mcp.json()]).toEqual([400, PARSE_ERROR]);
  });

  it.each([
    ["a byte that UTF-8 never has", [0x7b, 0x22, 0x61, 0xff, 0x22, 0x3a, 0x31, 0x7d]],
    ["a lone surrogate in UTF-8's form", [0x22, 0xed, 0xa0, 0x80, 0x22]],
    ["a character cut short", [0x22, 0xc3, 0x22]],
  ])("refuses %s as not UTF-8: 400 malformed-json on /v1, and 400 with JSON-RPC's parse error on /mcp", async (_name, bytes) => {
    const v1 = await postV1(new Uint8Array(bytes));
    expect([v1.status, await problemIn(v1)]).toEqual([400, MALFORMED]);
    const mcp = await postMcp(new Uint8Array(bytes));
    expect([mcp.status, await mcp.json()]).toEqual([400, PARSE_ERROR]);
  });

  it("takes one byte order mark before the text, which the decoder drops", async () => {
    expect(await readV1(`${BYTE_ORDER_MARK}{}`)).toEqual({});
    expect(await structuredIn(await postMcp(`${BYTE_ORDER_MARK}${callText("{}")}`))).toMatchObject({ status: "ok" });
  });

  it("keeps the last value of a key given twice, in the place of the first", async () => {
    expect(Object.entries((await readV1('{"a":1,"b":2,"a":3}')) as object)).toEqual([
      ["a", 3],
      ["b", 2],
    ]);
    const proto = (await readV1('{"__proto__":1,"__proto__":{"c":3}}')) as Record<string, unknown>;
    expect(Object.getPrototypeOf(proto)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(proto, "__proto__")?.value).toEqual({ c: 3 });
    // On /mcp, the answer names the id that the call's message gave last.
    const answer = await postMcp(callText("{}", '"first","id":"last"'));
    expect(((await answer.json()) as { readonly id?: unknown }).id).toBe("last");
    // An argument given twice is read once, with its last value.
    expect(unknownPointers(await structuredIn(await postMcp(callText('{"x":1,"y":2,"x":3}'))))).toEqual(["/x", "/y"]);
  });

  it("reads an escaped lone surrogate as one code unit, and a pair as one character, in a value and in a key", async () => {
    expect(await readV1('{"\\ud800":"\\udc00","\\uD83D\\uDE00":"\\ud83d\\ude00"}')).toEqual({ "\ud800": "\udc00", "\u{1f600}": "\u{1f600}" });
    expect(unknownPointers(await problemIn(await postV1('{"\\ud800":0}')))).toEqual(["/\ud800"]);
    const answer = await postMcp(callText('{"\\udfff":0}', '"\\ud800"'));
    const read = (await answer.json()) as { readonly id?: unknown; readonly result?: { readonly structuredContent?: unknown } };
    expect(read.id).toBe("\ud800");
    expect(unknownPointers(read.result?.structuredContent)).toEqual(["/\udfff"]);
  });

  it("reads a value nested as deep as 1 MiB holds whole, and refuses it by its place, not its depth", async () => {
    const depth = (BODY_LIMIT - 64) / 2;
    const deep = `${"[".repeat(depth)}${"]".repeat(depth)}`;
    let value = await readV1(deep);
    let levels = 0;
    while (Array.isArray(value) && value.length === 1) {
      [value] = value as unknown[];
      levels += 1;
    }
    expect([levels, value]).toEqual([depth - 1, []]);
    const objects = 100_000;
    const nested = `${'{"a":'.repeat(objects)}0${"}".repeat(objects)}`;
    expect(unknownPointers(await problemIn(await postV1(nested)))).toEqual(["/a"]);
    expect(unknownPointers(await structuredIn(await postMcp(callText(nested))))).toEqual(["/a"]);
    const v1 = await postV1(deep);
    expect([v1.status, (await problemIn(v1)).errors]).toEqual([400, [{ code: "invalid-type", detail: "Indata måste vara ett objekt.", pointer: "", data: { expected: "object" } }]]);
  });

  it("reads each number as the float that JSON.parse makes of it, past 2^53 and past the floats' range too", async () => {
    const texts = ["0", "-0", "1", "-1", "1.5", "0.1", "1e2", "1E-2", "2e+3", "9007199254740991", "9007199254740993", "-9007199254740993", "123456789012345678901234567890", "1e400", "-1e400", "1e-400", "-1e-400", "4.9e-324", "1.7976931348623157e308", "0.30000000000000004"];
    const read = (await readV1(`[${texts.join(",")}]`)) as unknown[];
    expect(read.map((number) => [typeof number, Object.is(number, -0) ? "-0" : String(number)])).toEqual(
      texts.map((text) => {
        const number = JSON.parse(text) as number;
        return ["number", Object.is(number, -0) ? "-0" : String(number)];
      }),
    );
    expect([read[10], read[13], read[16]]).toEqual([9007199254740992, Infinity, -0]);
    // On /mcp, the SDK refuses a call whose id is past 2^53, and names the id as the float that it was read as.
    const answer = await postMcp(callText("{}", "9007199254740993"));
    expect([answer.status, await answer.json()]).toEqual([
      400,
      { jsonrpc: "2.0", id: 9007199254740992, error: { code: -32600, message: "Bad Request: the request body is not a valid JSON-RPC message" } },
    ]);
  });
});

// The two pairs of #164, each as the text before, its keys, the text after
// and its keys. On Node 24.19, JSON.parse gives the text after the first
// pair's earlier key, \, in this realm, where JSON says a line feed. The
// second pair shows the fault only in a realm of its own
// (compatible-api/wire/parse.test.ts); here it is read in turn after the
// first, as the issue asks.
const PAIRS = [
  ['{"a":0,"\\\\":0}', ["a", "\\"], '{"a":0,"\\n":0}', ["a", "\n"]],
  ['{"\\\\\\"":0}', ['\\"'], '{"\\"b":0}', ['"b']],
] as const;

describe("the keys of a body on /v1 and /mcp", () => {
  // One test app for the test's eight requests (#198). A build of the test
  // app costs 0.1 to 1 second on a loaded machine, and a request 4 to 107
  // ms. Eight builds in one test ran past Vitest's 5 seconds under load.
  it("reads the two pairs of #164 in that order, in one realm, through /v1's reader and /mcp's, each key from its own text", async () => {
    const { app } = testApp();
    for (const [before, beforeKeys, after, afterKeys] of PAIRS) {
      for (const [text, keys] of [
        [before, beforeKeys],
        [after, afterKeys],
      ] as const) {
        const pointers = keys.map((key) => `/${key}`);
        expect(Object.keys((await readV1(text)) as object), text).toEqual(keys);
        expect(unknownPointers(await problemIn(await postV1(text, writeHeaders("writer", randomUUID()), app))), text).toEqual(pointers);
        expect(unknownPointers(await structuredIn(await postMcp(callText(text), CALL_HEADERS, app))), text).toEqual(pointers);
      }
    }
  });
});

// The fault of #164 needs a key written with an escape, and every escape
// holds a backslash. So /v1 and /mcp read a text with no backslash with
// JSON.parse, which costs least, and one with a backslash with the reader
// of compatible-api/wire/parse.ts, which reads each key from its own text.
describe("the reader that /v1 and /mcp read a body's text with", () => {
  it("is JSON.parse for a text with no backslash, and the reader for one with a backslash in a value, in a key or in both, which give the same value", () => {
    const parse = vi.spyOn(JSON, "parse");
    try {
      const plain = '{"a":[1,-0,1.5,"x"]}';
      expect(parseJsonBytes(new TextEncoder().encode(plain))).toEqual({ a: [1, -0, 1.5, "x"] });
      expect(parse).toHaveBeenCalledWith(plain);
      for (const [text, value] of [
        ['{"a":[1,-0,1.5,"x\\ny"]}', { a: [1, -0, 1.5, "x\ny"] }],
        ['{"\\u0061":[1,-0,1.5,"x"]}', { a: [1, -0, 1.5, "x"] }],
        ['{"\\u0061":[1,-0,1.5,"x\\ny"]}', { a: [1, -0, 1.5, "x\ny"] }],
      ] as const) {
        expect(parseJsonBytes(new TextEncoder().encode(text)), text).toEqual(value);
        expect(parse, text).not.toHaveBeenCalledWith(text);
      }
    } finally {
      parse.mockRestore();
    }
  });
});
