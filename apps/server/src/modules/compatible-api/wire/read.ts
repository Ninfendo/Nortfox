// SPDX-License-Identifier: AGPL-3.0-only

// The compatible reader of a request's body (issue #14, The body 1; plan
// 2.10; decision 5). A plain JSON parser turns every number into a float,
// which would change an amount or a rate. So the body's text is read once,
// by the JSON reader of NortFox's own (wire/parse.ts), as the owner chose
// on 2026-12-05 (#150): each number as its own text, a JsonNumber, for a
// field's reader to read exactly (wire/decimal.ts), and strings, booleans
// and null as they are. It takes and refuses what JSON.parse does. A key
// __proto__ is a plain key of its object, and the readers that follow read
// objects with Object.hasOwn and never spread them. The reader reads
// without recursion, as JSON.parse does, so a value nested deep is read
// whole, and its field answers it as it answers one that is not nested.
// The reader costs a small multiple of a plain parse, where the reviver of
// JSON.parse that it replaces cost fifty or more, so every body is read in
// one pass, and the checks of the wrapper, the fields' names and their
// values read that one value (body/read.ts).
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
import { parseJson } from "./parse.ts";

/** UTF-8, refusing bytes that are not; a byte order mark before the text is dropped. */
const UTF8 = new TextDecoder("utf-8", { fatal: true });

/** Text of JSON's whitespace alone. */
const BLANK = /^[ \t\r\n]*$/;

/** The body's bytes, or undefined for a body past the limit. A read that fails throws. The login's forms are read with it too (login/form.ts). */
export async function bodyBytes(request: Request): Promise<Uint8Array | undefined> {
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

/** A body past the limit: 413 Content Too Large, with no body. */
const TOO_LARGE: Step<never> = { ok: false, answer: { status: 413, body: NO_BODY } };

/**
 * The body's JSON value, with each number as its own text, or undefined for
 * an empty body; or 413 for a body past the limit, or 2002115 for one that
 * cannot be read.
 */
export async function readJsonBody(request: Request): Promise<Step<unknown>> {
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
    return passes(undefined);
  }
  try {
    return passes(parseJson(text));
  } catch {
    return fails(CATALOGUE.notJson);
  }
}
