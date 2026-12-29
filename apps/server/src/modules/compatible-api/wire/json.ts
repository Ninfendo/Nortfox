// SPDX-License-Identifier: AGPL-3.0-only

// The compatible surface's writer (issue #14, Answers on the wire; plan 2.5).
// Every answer on /3 but a 204 is application/json, with no charset, and
// every one carries Cache-Control: no-store, as every answer on /v1 does, since it may hold
// the request's own data (plan D11). It sets no other header: no ETag,
// Last-Modified, Retry-After or rate-limit header, and none that names
// another system. Caddy adds its five headers to every answer.
//
// The body is compact JSON from JSON.stringify, with each exact decimal
// written as a number from its own text (JSON.rawJSON), so it keeps every
// digit and never shows an exponent. Then one pass over the text writes /
// as \/ and each UTF-16 code unit above 0x7e as \u and four lower-case hex
// digits, so ä is \u00e4 and an astral character two escapes, as the
// established API writes them. JSON.stringify already writes the control
// characters and a lone surrogate so, in lower case. JSON text has no / and
// no character past ASCII outside a string, so the pass changes no token.
// The text is never HTML-encoded: & stays &.
//
// Two answers have no body. The 413 of a body past 1 MiB (wire/read.ts)
// carries the same two headers, so no answer on /3 is ever problem details.
// The 204 of a deletion names text/html; charset=UTF-8 as its type, as the
// established API's does (issue #294, The answers 6).

import { ExactDecimal } from "./decimal.ts";

/** The body of an answer that has none. */
export const NO_BODY: unique symbol = Symbol("no body");

/** An answer of the compatible surface: its status and the body that the writer writes, or NO_BODY. */
export interface CompatibleAnswer {
  readonly status: number;
  readonly body: unknown;
}

/** The type of every answer on /3 but a 204. */
const JSON_TYPE = "application/json";

/** The type that a 204 names, though it has no body. */
const NO_CONTENT_TYPE = "text/html; charset=UTF-8";

/** Node's JSON.rawJSON (ES2026), which TypeScript's es2024 lib does not declare: a value that JSON.stringify writes as the text it holds. */
const rawJSON = (JSON as unknown as { readonly rawJSON: (text: string) => unknown }).rawJSON;

/** JSON.stringify's replacer: an exact decimal as the number its text says. */
function exactNumbers(_key: string, value: unknown): unknown {
  return value instanceof ExactDecimal ? rawJSON(value.toJSONText()) : value;
}

/** Each code unit that the wire writes as an escape: every one outside printable ASCII, and /. JSON.stringify leaves no control character, so that is / and every code unit above 0x7e, lone surrogates and the halves of a pair alike. */
const ESCAPED = /[^ -.0-~]/g;

function escape(unit: string): string {
  return unit === "/" ? "\\/" : `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`;
}

/** `value` as the established API writes JSON. */
export function wireText(value: unknown): string {
  return JSON.stringify(value, exactNumbers).replace(ESCAPED, escape);
}

/** The HTTP answer: the status, the wire's two headers and the written body, or none. */
export function wireResponse(answer: CompatibleAnswer): Response {
  return new Response(answer.body === NO_BODY ? null : wireText(answer.body), {
    status: answer.status,
    headers: { "Content-Type": answer.status === 204 ? NO_CONTENT_TYPE : JSON_TYPE, "Cache-Control": "no-store" },
  });
}
