// SPDX-License-Identifier: AGPL-3.0-only

// The compatible reader of a request's body (issue #14, The body 1; plan
// 2.10; decision 5). A plain JSON parser turns every number into a float,
// which would change an amount or a rate, so this reader keeps each number
// as its own text, a JsonNumber, for a field's reader to read exactly
// (wire/decimal.ts). Strings, booleans and null stay as they are. JSON.parse
// makes a key __proto__ a plain key of its object, and the readers that
// follow read objects with Object.hasOwn and never spread them.
//
// The body is parsed twice. A reviver that keeps each number's text is
// called once for each value, and costs about fifty plain parses: about
// half a second of the one Node process for 1 MiB of numbers, on Node 24.19.
// So a plain parse comes first, and refuses text that is not JSON. The
// checks of the wrapper and of the fields' names read no number, so they
// run on its value (body/read.ts). Only a body that passes them is parsed
// again with the reviver (exactValue). The reviver recurses on the stack, so
// a value nested too deep in a field that the body may set fails there, and
// gets 2002115, as text that it cannot read. The bound is Node's stack: a
// value nested more than about 1,700 levels deep fails on Node 24.19 on
// Windows, and one more than about 2,000 to 2,300 levels deep on Node 24.22
// on Linux. wire/read.test.ts pins a wide band.
//
// The body is read as bytes up to /v1's limit, 1 MiB, and decoded as UTF-8.
// A body past the limit gets 413 Content Too Large with no body, by the HTTP
// standard (RFC 9110, 15.5.14), as the owner chose on 2026-12-05 (#152): a
// Content-Length past the limit before a byte is read, and a body without
// one as it comes, and the reader stops there. The established answer was
// not seen. /v1 answers 413 too, but with problem details, which never reach
// /3. Bytes that are not UTF-8, and text that is not JSON, get 2002115. A
// body that ends early, as when its client closes the connection, is the
// client's failure and gets 2002115 too, never a reported fault of the
// server (#89). A body of no bytes, or of JSON's whitespace alone, is empty,
// and the wrapper's check refuses it (body/wrapper.ts).

import { BODY_LIMIT } from "../../../api/v1.ts";
import { CATALOGUE } from "../errors/catalogue.ts";
import { fails, passes, type Step } from "../step.ts";
import { NO_BODY } from "./json.ts";

/** A JSON number of a body, as its own text. */
export class JsonNumber {
  readonly text: string;

  constructor(text: string) {
    this.text = text;
  }
}

/** The context that JSON.parse gives a reviver on Node 24 (ES2026), which TypeScript's es2024 lib does not declare: a primitive's source text. */
interface ReviverContext {
  readonly source?: string;
}

/** Node's JSON.parse with a reviver that gets each primitive's source text. */
const parseWithSource = JSON.parse as (text: string, reviver: (key: string, value: unknown, context: ReviverContext) => unknown) => unknown;

/** The reviver: each number as its own text. */
function numbersAsText(_key: string, value: unknown, context: ReviverContext): unknown {
  return typeof value === "number" ? new JsonNumber(String(context.source)) : value;
}

/** UTF-8, refusing bytes that are not; a byte order mark before the text is dropped. */
const UTF8 = new TextDecoder("utf-8", { fatal: true });

/** Text of JSON's whitespace alone. */
const BLANK = /^[ \t\r\n]*$/;

/** The body's bytes, or undefined for a body past the limit. A read that fails throws. */
async function bodyBytes(request: Request): Promise<Uint8Array | undefined> {
  if (Number(request.headers.get("content-length")) > BODY_LIMIT) {
    return undefined;
  }
  if (request.body === null) {
    return new Uint8Array();
  }
  // undici types a body as a stream of any; its chunks are bytes.
  const reader: ReadableStreamDefaultReader<Uint8Array> = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    size += read.value.byteLength;
    if (size > BODY_LIMIT) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(read.value);
  }
  return Buffer.concat(chunks);
}

/** A body that is JSON: its text, and its value by a plain parse, in which each number is a float. */
export interface JsonBody {
  readonly text: string;
  /** The value for the checks that read no number; undefined for an empty body. */
  readonly plain: unknown;
}

/** A body past the limit: 413 Content Too Large, with no body. */
const TOO_LARGE: Step<never> = { ok: false, answer: { status: 413, body: NO_BODY } };

/** The body as JSON by a plain parse, with its text, or 413 for a body past the limit, or 2002115. */
export async function readJsonBody(request: Request): Promise<Step<JsonBody>> {
  let text: string;
  try {
    const bytes = await bodyBytes(request);
    if (bytes === undefined) {
      return TOO_LARGE;
    }
    text = UTF8.decode(bytes);
  } catch {
    return fails(CATALOGUE.notJson);
  }
  if (BLANK.test(text)) {
    return passes({ text, plain: undefined });
  }
  try {
    return passes({ text, plain: JSON.parse(text) as unknown });
  } catch {
    return fails(CATALOGUE.notJson);
  }
}

/** The value of a body that passed its checks, with each number as its own text, or 2002115 for one nested too deep for the reviver. */
export function exactValue(body: JsonBody): Step<unknown> {
  try {
    return passes(parseWithSource(body.text, numbersAsText));
  } catch {
    return fails(CATALOGUE.notJson);
  }
}
