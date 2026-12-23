// SPDX-License-Identifier: AGPL-3.0-only

// The id of an MCP client's authorization request, as the address of the
// consent page holds it: nfq_ and 43 characters of base64url (plan 2.17;
// the contract's getAuthorizationRequest). An id of another form gets the
// page's start-again text at once and goes to no call: the server would
// answer 400 invalid-value, and an OIDC start would leave the browser on
// that answer. Slice 2e's part 4a widens it for the compatible consent's
// nfw_ ids.

/** Whether a value of the address is an authorization request's id. */
export function isRequestId(value: string | null): value is string {
  return value !== null && /^nfq_[A-Za-z0-9_-]{43}$/u.test(value);
}
