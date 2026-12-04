// SPDX-License-Identifier: AGPL-3.0-only

// The compatible reader of a request's body (issue #14, The body 1; plan
// 2.10; decision 5). A plain JSON parser turns every number into a float,
// which would change an amount or a rate, so this reader keeps each number
// as its own text, a JsonNumber, for a field's reader to read exactly
// (wire/decimal.ts). Strings, booleans and null stay as they are. JSON.parse
// makes a key __proto__ a plain key of its object, and the readers that
// follow read objects with Object.hasOwn and never spread them.
//
// The body is read as bytes up to /v1's limit, 1 MiB, and decoded as UTF-8:
// a Content-Length past the limit is refused before a byte is read, and a
// body without one as it comes. Bytes that are not UTF-8, and text that is
// not JSON, get 2002115. A body that ends early, as when its client closes
// the connection, is the client's failure and gets 2002115 too, never a
// reported fault of the server (#89). A body past the limit gets 2002115 as
// well: NortFox's default, since the established answer was not seen. A body
// of no bytes, or of JSON's whitespace alone, is empty, and the wrapper's
// check refuses it (body/wrapper.ts).

import { BODY_LIMIT } from "../../../api/v1.ts";
import { CATALOGUE } from "../errors/catalogue.ts";
import { fails, passes, type Step } from "../step.ts";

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

/** The body as JSON with its numbers as text, undefined for an empty body, or 2002115. */
export async function readJsonBody(request: Request): Promise<Step<unknown>> {
  let text: string;
  try {
    const bytes = await bodyBytes(request);
    if (bytes === undefined) {
      return fails(CATALOGUE.notJson);
    }
    text = UTF8.decode(bytes);
  } catch {
    return fails(CATALOGUE.notJson);
  }
  if (BLANK.test(text)) {
    return passes(undefined);
  }
  try {
    return passes(parseWithSource(text, numbersAsText));
  } catch {
    return fails(CATALOGUE.notJson);
  }
}
