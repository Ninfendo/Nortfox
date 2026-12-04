// SPDX-License-Identifier: AGPL-3.0-only

// The format of a compatible request (issue #14, open point 7; plan D41).
// The compatible API speaks JSON only, as the owner chose on 2026-12-03
// (Q9's A). The established API also answers in XML when a request asks for
// it, and the docs page names the difference.
//
// - An Accept that allows no JSON gets 1000030: one whose most specific
//   range that covers application/json, application/json itself, then
//   application/*, then */*, has a weight of 0, or that has no such range.
//   With no Accept, or a blank one, any type is allowed. A range that names
//   no type is no range of JSON.
// - A body with a Content-Type that is not application/json, with any
//   parameters, gets 1000031, on a GET too, as seen for */* and text/plain.
//   A body with no Content-Type is read as JSON. A request with no body is
//   not refused for its Content-Type. Its headers tell whether it has a
//   body, as RFC 9112 (6.3) says: Transfer-Encoding names one, and so does
//   a Content-Length that is not 0; with neither, it has none. Its stream
//   does not tell: the server's adapter gives every request but a GET and a
//   HEAD a stream, also one with no body, and drops a GET's body.
//
// The Accept comes first. The request's steps check the format after the
// token and the scope (request.ts).

import { CATALOGUE, type CatalogueEntry } from "../errors/catalogue.ts";

/** application/json, with any parameters, in any case (RFC 9110: the type and subtype are case-insensitive). */
const JSON_MEDIA_TYPE = /^application\/json[ \t]*(;|$)/i;

/** The ranges of an Accept that cover application/json, the most specific first. */
const JSON_RANGES = ["application/json", "application/*", "*/*"] as const;

/** A weight's parameter: q=, its value, in any case. */
const WEIGHT = /^q=(.*)$/i;

/** One range of an Accept: its type in lower case and its weight, 1 when it names none. */
function rangeOf(part: string): { readonly type: string; readonly weight: number } {
  const [type, ...parameters] = part.split(";").map((piece) => piece.trim());
  const weight = parameters.map((parameter) => WEIGHT.exec(parameter)?.[1]).find((value) => value !== undefined);
  return { type: String(type).toLowerCase(), weight: weight === undefined ? 1 : Number(weight) };
}

/** Whether an Accept allows JSON: its most specific range that covers application/json has a weight above 0. */
function acceptsJson(accept: string): boolean {
  const ranges = accept.split(",").map(rangeOf);
  for (const covering of JSON_RANGES) {
    const weights = ranges.filter((range) => range.type === covering).map((range) => range.weight);
    if (weights.length > 0) {
      return weights.some((weight) => weight > 0);
    }
  }
  return false;
}

/** A Content-Length of 0, in one or more zeros. */
const ZERO_LENGTH = /^[ \t]*0+[ \t]*$/;

/** Whether a request's headers name a body: Transfer-Encoding, which overrides a Content-Length, or a Content-Length that is not 0. */
function hasBody(headers: Headers): boolean {
  if (headers.has("transfer-encoding")) {
    return true;
  }
  const length = headers.get("content-length");
  return length !== null && !ZERO_LENGTH.test(length);
}

/** The format's problem of a request, or undefined when its Accept allows JSON and its body, if any, is JSON. */
export function formatProblem(request: Request): CatalogueEntry | undefined {
  const accept = request.headers.get("accept") ?? "";
  if (accept.trim() !== "" && !acceptsJson(accept)) {
    return CATALOGUE.invalidResponseType;
  }
  const type = request.headers.get("content-type");
  if (type !== null && hasBody(request.headers) && !JSON_MEDIA_TYPE.test(type)) {
    return CATALOGUE.invalidContentType;
  }
  return undefined;
}
