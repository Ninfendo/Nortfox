// SPDX-License-Identifier: AGPL-3.0-only

// The compatible reader of a request's body (issue #14, The body 1; plan
// 2.10). It reads the body's bytes up to /v1's limit, as UTF-8, and parses
// it as JSON twice: first plainly, for the checks that read no number, and
// then, once they pass, with each number kept as its own text, never a
// float. Bytes that are not UTF-8, and text that is not JSON, get 2002115.
// A body that ends early is the client's failure: 2002115 too, never a
// fault of the server. A body past the limit gets 413 Content Too Large with
// no body, as the owner chose on 2026-12-05 (#152): by its Content-Length
// before a byte is read, or by its bytes once they pass the limit, whatever
// ends it, and the reader stops there. A key __proto__ is a plain key. A body
// of no bytes, or of whitespace alone, is empty, which the wrapper's check
// refuses.

import { describe, expect, it } from "vitest";
import { BODY_LIMIT } from "../../../api/v1.ts";
import type { Step } from "../step.ts";
import { NO_BODY } from "./json.ts";
import { JsonNumber, exactValue, readJsonBody } from "./read.ts";

const NOT_JSON = { ok: false, answer: { status: 400, body: { ErrorInformation: { error: 1, message: "Error deserializing JSON: JSON_ERROR_SYNTAX", code: 2002115 } } } };

/** A body past the limit: 413 Content Too Large, with no body. */
const TOO_LARGE = { ok: false, answer: { status: 413, body: NO_BODY } };

function post(body: string | Uint8Array | ReadableStream<Uint8Array> | null, headers: Record<string, string> = {}): Request {
  return new Request("https://nortfox.example/3/testthings", { method: "POST", body, headers, ...(body instanceof ReadableStream ? { duplex: "half" } : {}) });
}

/** A body stream that sends `chunks` and then fails, as one whose client closed the connection. */
function endingEarly(chunks: readonly Uint8Array[]): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream({
    pull(controller) {
      const chunk = chunks[index];
      index += 1;
      if (chunk === undefined) {
        controller.error(new Error("The client closed the connection."));
      } else {
        controller.enqueue(chunk);
      }
    },
  });
}

/** A body stream that sends `text` and then closes, and counts how often it is asked for more. */
function sending(text: string): { readonly stream: ReadableStream<Uint8Array>; pulls(): number } {
  let pulls = 0;
  let sent = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls += 1;
      if (sent) {
        controller.close();
      } else {
        sent = true;
        controller.enqueue(new TextEncoder().encode(text));
      }
    },
  });
  return { stream, pulls: () => pulls };
}

/** The body's value with each number as its own text, or the answer of its first problem. */
async function exact(request: Request): Promise<Step<unknown>> {
  const read = await readJsonBody(request);
  return read.ok ? exactValue(read.value) : read;
}

/** A chunk of 64 KiB of JSON's whitespace. */
const CHUNK = new Uint8Array(64 * 1024).fill(0x20);

/** How many chunks make /v1's limit. */
const CHUNKS_TO_LIMIT = BODY_LIMIT / CHUNK.length;

/** A body of JSON, a string field, of exactly `size` bytes. */
function json(size: number): string {
  const text = `{"a":"${"x".repeat(size - 8)}"}`;
  expect(new TextEncoder().encode(text).length).toBe(size);
  return text;
}

/** A step in a few words, so that a failing check never prints a body of 1 MiB. */
function outcome(step: { readonly ok: boolean; readonly answer?: { readonly status: number; readonly body: unknown } }): string {
  if (step.ok) {
    return "read";
  }
  return step.answer?.body === NO_BODY ? `${String(step.answer.status)} with no body` : JSON.stringify(step.answer);
}

/** A body stream that sends `count` chunks and then closes, and counts how often it is asked for more. */
function closing(count: number): { readonly stream: ReadableStream<Uint8Array>; pulls(): number; cancelled(): boolean } {
  let pulls = 0;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls += 1;
      if (pulls > count) {
        controller.close();
      } else {
        controller.enqueue(CHUNK);
      }
    },
    cancel() {
      cancelled = true;
    },
  });
  return { stream, pulls: () => pulls, cancelled: () => cancelled };
}

describe("readJsonBody", () => {
  it("keeps each number as its own text, and strings, booleans and null as they are", async () => {
    const read = await exact(post('{"a":1.10,"b":[1e999999999,-0,200.50],"c":"200.50","d":true,"e":null}'));
    expect(read).toEqual({
      ok: true,
      value: { a: new JsonNumber("1.10"), b: [new JsonNumber("1e999999999"), new JsonNumber("-0"), new JsonNumber("200.50")], c: "200.50", d: true, e: null },
    });
  });

  it("parses the body plainly first, and keeps its text, for the checks that read no number", async () => {
    const text = '{"a":1.10,"b":[1e999999999,-0],"c":"200.50","d":true,"e":null}';
    expect(await readJsonBody(post(text))).toEqual({ ok: true, value: { text, plain: { a: 1.1, b: [Number.POSITIVE_INFINITY, -0], c: "200.50", d: true, e: null } } });
  });

  it("keeps a number of 100,000 digits as its text", async () => {
    const digits = "9".repeat(100_000);
    const read = await exact(post(`{"a":${digits}}`));
    expect(read.ok && (read.value as { a: JsonNumber }).a.text).toBe(digits);
  });

  it("takes a body nested 100,000 deep by its plain parse, and refuses it with 2002115 when its numbers are kept, which recurses", async () => {
    const read = await readJsonBody(post(`{"a":${"[".repeat(100_000)}${"]".repeat(100_000)}}`));
    expect(read.ok).toBe(true);
    expect(read.ok && exactValue(read.value)).toEqual(NOT_JSON);
  });

  // The reviver recurses on the stack. The deepest value that it reads is
  // about 1,700 levels on Node 24.19 on Windows, and about 2,000 to 2,300 on
  // Node 24.22 on Linux. The band is wide, so no platform fails it, and a
  // large change in Node's stack, or a reader that does not recurse, shows
  // here.
  it("keeps the numbers of a value nested 1,000 deep, and refuses one nested 4,000 deep with 2002115", async () => {
    const nested = (depth: number): string => `{"a":${"[".repeat(depth)}1${"]".repeat(depth)}}`;
    const shallow = await exact(post(nested(1_000)));
    expect(outcome(shallow)).toBe("read");
    let value = shallow.ok ? (shallow.value as { a: unknown }).a : undefined;
    for (let depth = 0; depth < 1_000; depth += 1) {
      value = (value as unknown[])[0];
    }
    expect(value).toEqual(new JsonNumber("1"));
    expect(await exact(post(nested(4_000)))).toEqual(NOT_JSON);
  });

  it.each(['{"a":', "abc", "{'a':1}", '{"a":1,}', '{"a":01}', '{"a":.5}', '{"a":NaN}', "{} {}", '"\\x"'])("refuses %s, which is no JSON, with 2002115", async (text) => {
    expect(await readJsonBody(post(text))).toEqual(NOT_JSON);
  });

  it("refuses bytes that are not UTF-8 with 2002115", async () => {
    for (const bytes of [[0xff], [0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xc3, 0x22, 0x7d], [0xed, 0xa0, 0x80]]) {
      expect(await readJsonBody(post(new Uint8Array(bytes)))).toEqual(NOT_JSON);
    }
  });

  it("reads UTF-8 text, a byte order mark before it included", async () => {
    expect(await exact(post('{"Name":"Grå"}'))).toEqual({ ok: true, value: { Name: "Grå" } });
    const marked = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('{"a":1}')]);
    expect(await exact(post(marked))).toEqual({ ok: true, value: { a: new JsonNumber("1") } });
  });

  it("gives a body that ends early 2002115, as the client's failure", async () => {
    expect(await readJsonBody(post(endingEarly([new TextEncoder().encode('{"a":')])))).toEqual(NOT_JSON);
    expect(await readJsonBody(post(endingEarly([])))).toEqual(NOT_JSON);
  });

  it("reads __proto__ as a plain key, and gives the object no other prototype", async () => {
    const read = await readJsonBody(post('{"__proto__":{"polluted":1},"a":2}'));
    const kept = read.ok ? exactValue(read.value) : read;
    // The plain parse's value, and the one with the numbers kept.
    for (const value of [read.ok ? read.value.plain : undefined, kept.ok ? kept.value : undefined] as Record<string, unknown>[]) {
      expect(Object.hasOwn(value, "__proto__")).toBe(true);
      expect(Object.keys(value)).toEqual(["__proto__", "a"]);
      expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
      expect((value as { polluted?: unknown }).polluted).toBeUndefined();
    }
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });

  it("gives a body of no bytes, or of whitespace alone, as empty", async () => {
    expect(await readJsonBody(post(null))).toEqual({ ok: true, value: { text: "", plain: undefined } });
    expect(await readJsonBody(post(""))).toEqual({ ok: true, value: { text: "", plain: undefined } });
    expect(await readJsonBody(post(" \t\r\n "))).toEqual({ ok: true, value: { text: " \t\r\n ", plain: undefined } });
  });

  it("refuses a body whose Content-Length is past /v1's limit with 413 and no body, before a byte is read, and reads one at the limit", async () => {
    // A stream that would give a good body: only its Content-Length refuses it, and it is never read.
    const short = sending('{"a":1}');
    const refused = post(short.stream, { "content-length": String(BODY_LIMIT + 1) });
    expect(refused.headers.get("content-length")).toBe(String(BODY_LIMIT + 1));
    expect(await readJsonBody(refused)).toEqual(TOO_LARGE);
    expect(refused.bodyUsed).toBe(false);
    // The same body with no Content-Length is read to its end.
    const control = sending('{"a":1}');
    const sent = post(control.stream);
    expect(await readJsonBody(sent)).toEqual({ ok: true, value: { text: '{"a":1}', plain: { a: 1 } } });
    expect(sent.bodyUsed).toBe(true);
    expect(control.pulls()).toBe(2);
    // A Content-Length of the limit itself is read.
    const atLimit = post(json(BODY_LIMIT), { "content-length": String(BODY_LIMIT) });
    expect(atLimit.headers.get("content-length")).toBe(String(BODY_LIMIT));
    expect(outcome(await readJsonBody(atLimit))).toBe("read");
  });

  it("refuses a body with no Content-Length with 413 and no body once its bytes pass /v1's limit, and stops reading it", async () => {
    // Good JSON one byte past the limit: only its size refuses it.
    const past = post(json(BODY_LIMIT + 1));
    expect(past.headers.get("content-length")).toBeNull();
    expect(outcome(await readJsonBody(past))).toBe("413 with no body");
    expect(outcome(await readJsonBody(post(json(BODY_LIMIT))))).toBe("read");
    // A stream of 2 MiB of JSON's whitespace that closes as it should: it is read up to the limit and cancelled.
    const chunked = closing(2 * CHUNKS_TO_LIMIT);
    expect(outcome(await readJsonBody(post(chunked.stream)))).toBe("413 with no body");
    expect(chunked.cancelled()).toBe(true);
    // It is asked for the chunk that passes the limit, and at most one more, never for the rest.
    expect(chunked.pulls()).toBeLessThanOrEqual(CHUNKS_TO_LIMIT + 2);
    // The same stream of the limit's size is read whole, as an empty body.
    const whole = closing(CHUNKS_TO_LIMIT);
    const read = await readJsonBody(post(whole.stream));
    expect(outcome(read)).toBe("read");
    expect(read.ok && read.value.text.length).toBe(BODY_LIMIT);
    expect(read.ok && read.value.plain).toBeUndefined();
    expect(whole.cancelled()).toBe(false);
  });

  it("gives a body that passes /v1's limit before it ends early 413, and one that ends early at the limit 2002115", async () => {
    // The chunk that passes the limit comes before the failure, so the reader stops there and never meets it.
    const past = Array.from({ length: CHUNKS_TO_LIMIT + 1 }, () => CHUNK);
    expect(await readJsonBody(post(endingEarly(past)))).toEqual(TOO_LARGE);
    // A body of the limit's size that then fails cannot be read: 2002115, as a shorter one.
    const atLimit = Array.from({ length: CHUNKS_TO_LIMIT }, () => CHUNK);
    expect(await readJsonBody(post(endingEarly(atLimit)))).toEqual(NOT_JSON);
  });

  it("keeps 2002115 for a body of exactly the limit's size that it cannot read", async () => {
    // Bytes that are not UTF-8, sent with their Content-Length, and text that is not JSON, 1 MiB of each.
    const notUtf8 = new Uint8Array(BODY_LIMIT).fill(0x20);
    notUtf8[0] = 0xff;
    expect(await readJsonBody(post(notUtf8, { "content-length": String(BODY_LIMIT) }))).toEqual(NOT_JSON);
    const notJson = `{"a":${" ".repeat(BODY_LIMIT - 5)}`;
    expect(notJson.length).toBe(BODY_LIMIT);
    expect(await readJsonBody(post(notJson))).toEqual(NOT_JSON);
  });
});
