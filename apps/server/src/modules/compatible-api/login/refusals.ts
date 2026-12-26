// SPDX-License-Identifier: AGPL-3.0-only

// The fixed texts of the authorization step's refusals (plan 2.13, D20,
// D53). The browser shows them, before anyone has signed in, so each is
// written here in full and repeats nothing of the request. docs/api.md lists
// each one.

/** The texts of the established system, byte for byte. */
const ESTABLISHED = {
  unknownClient: "Invalid client: The client id supplied is invalid",
  implicitGrant: "implicit grant type not supported",
  stateMissing: "The state parameter is required",
  scopeUnsupported: "An unsupported scope was requested",
  serviceAccountNotAllowed: "Client does not allow service account",
} as const;

/** NortFox's own texts, where the established one is not known. The three on the challenge are those of the MCP login (modules/oauth/authorize.ts). */
const OWN = {
  repeatedParameter: "A parameter is given more than once: only state may be.",
  responseTypeMissing: "response_type is required, and is code.",
  responseTypeOther: "response_type must be code.",
  stateNoText: "state must be text in UTF-8, without U+0000.",
  scopeMissing: "scope is required: the names of the scopes, separated by spaces.",
  accessTypeOther: "access_type must be offline, or be left out.",
  accountTypeOther: "account_type must be service, or be left out.",
  challengeMissing: "code_challenge is required: PKCE with the method S256.",
  challengeMethod: "code_challenge_method is required, and is S256.",
  challengeForm: "code_challenge must be BASE64URL(SHA256(code_verifier)) without padding: 43 characters.",
} as const;

/** Every refusal of the step that is a text. */
export const REFUSALS = { ...ESTABLISHED, ...OWN } as const;

/** One of the fixed texts. */
export type RefusalText = (typeof REFUSALS)[keyof typeof REFUSALS];

/** The body of the answer to a redirect URI that differs, byte for byte as the established one: a JSON writer would not write its slashes so. */
export const REDIRECT_URI_MISMATCH = String.raw`{"error":"redirect_uri_mismatch","error_description":"The redirect URI provided is missing or does not match","error_uri":"http:\/\/tools.ietf.org\/html\/rfc6749#section-3.1.2"}`;
