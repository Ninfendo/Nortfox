// SPDX-License-Identifier: AGPL-3.0-only

// The id of an authorization request, as the address of the consent page
// holds it: 43 characters of base64url after a prefix, nfq_ for an MCP
// client's request (plan 2.17) and nfw_ for a request of a client of the
// compatible API (issue #14), as the contract's getAuthorizationRequest
// takes them. An id of another form gets the page's start-again text at
// once and goes to no call: the server would answer 400 invalid-value, and
// an OIDC start would leave the browser on that answer.

import type { RequestKind } from "./parts.tsx";

/** Whether a value of the address is an authorization request's id. */
export function isRequestId(value: string | null): value is string {
  return value !== null && /^nf[qw]_[A-Za-z0-9_-]{43}$/u.test(value);
}

/** The kind of the request that a value of the address names by its prefix, whatever its form: an MCP client's when it has neither. */
export function kindOf(value: string | null): RequestKind {
  return value?.startsWith("nfw_") === true ? "compatible" : "mcp";
}
