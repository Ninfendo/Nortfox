// SPDX-License-Identifier: MIT

// Generated from openapi.json by scripts/generate.ts. Do not edit it by hand:
// change the API, then run `pnpm openapi`.
//
// Each operation that answers 303, by its id: its path, with each path
// parameter as {name}. A browser goes to such an operation itself, since it
// cannot read the answer through fetch. The list is a file of its own, so a
// page that needs no more loads no operation map.

export const REDIRECTS = {
  completeOidcLogin: "/v1/auth/oidc/{provider}/callback",
  startOidcLogin: "/v1/auth/oidc/{provider}/start",
} as const satisfies Readonly<Record<string, string>>;

/** The id of an operation that answers 303. */
export type RedirectId = keyof typeof REDIRECTS;
