// SPDX-License-Identifier: AGPL-3.0-only

// The form of the token step and of the revoke endpoint (plan 2.14, 2.16,
// D54; RFC 6749, 3.2 and appendix B): application/x-www-form-urlencoded in
// UTF-8. The body is read first, before the client is looked up: up to 1 MiB,
// as on /3 (wire/read.ts), and one that ends early, as when its client closes
// the connection, is the client's failure and no fault of the server (#89).
//
// The parameters are read from the bytes as the authorization step reads its
// query (query.ts), so a value that is no text is told apart from every text.
// Each parameter comes at most once, also one that the endpoint does not
// know, so no value is checked while another is used, and one with no value
// counts as one that was not sent.

import { bodyBytes } from "../wire/read.ts";
import { sentPairs } from "./query.ts";

/** A form's media type (RFC 9110, 8.3.1), with any parameters, in any case. */
const FORM_MEDIA_TYPE = /^application\/x-www-form-urlencoded[ \t]*(;|$)/i;

/** What a request's body came to: its bytes, a body past 1 MiB, or one that ended before its end. */
export type FormBody = { readonly kind: "read"; readonly bytes: Uint8Array } | { readonly kind: "too-large" } | { readonly kind: "cut" };

/** Reads a request's body, up to 1 MiB. */
export async function readFormBody(request: Request): Promise<FormBody> {
  try {
    const bytes = await bodyBytes(request);
    return bytes === undefined ? { kind: "too-large" } : { kind: "read", bytes };
  } catch {
    return { kind: "cut" };
  }
}

/** A form's parameters: each name, in its exact letters, with its one value, which is not empty. */
export type FormParameters = ReadonlyMap<string, string>;

/** What is wrong with a form: its media type, bytes that are no text in UTF-8 or hold U+0000, or a parameter that comes more than once. */
export type FormFault = "not-a-form" | "no-text" | "repeated";

/** The parameters of a form, or its first fault: the media type, then any name or value that is no text, then a parameter that comes more than once. */
export function formOf(contentType: string | null, bytes: Uint8Array): FormParameters | FormFault {
  if (!FORM_MEDIA_TYPE.test(contentType ?? "")) {
    return "not-a-form";
  }
  const pairs: (readonly [name: string, value: string])[] = [];
  // Each byte as one character, as a URL's query holds them.
  for (const [name, value] of sentPairs(Buffer.from(bytes).toString("latin1"))) {
    if (name === null || value === null) {
      return "no-text";
    }
    pairs.push([name, value]);
  }
  if (new Set(pairs.map(([name]) => name)).size < pairs.length) {
    return "repeated";
  }
  return new Map(pairs.filter(([, value]) => value !== ""));
}
