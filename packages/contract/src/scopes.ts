// SPDX-License-Identifier: AGPL-3.0-only

/**
 * The scopes of an API token and of an MCP client's consent (issue 12,
 * "Scopes"; open point 14). Each operation that a token may call names one
 * in the registry, beside its permission, and a token whose scopes lack it
 * is refused with 403 scope-missing. What a token may do is its scopes
 * intersected with its person's current permissions in its company. A
 * browser session is not limited by scopes. Each scope reads and writes.
 *
 * The list holds the established API's names that the plan's modules use,
 * also those that no operation names yet, since slice 2e takes them in its
 * login flow, and NortFox's own scope of each module that the established
 * API has none for: companies, users, tokens, and integrations for the
 * clients of the compatible API (slice 2e, open point 9). A name is
 * case-sensitive, and is small letters a to z alone, the form that
 * access.api_tokens takes.
 */
export const SCOPES = [
  "companyinformation",
  "profile",
  "companies",
  "users",
  "tokens",
  "bookkeeping",
  "settings",
  "costcenter",
  "project",
  "currency",
  "supplier",
  "supplierinvoice",
  "payment",
  "connectfile",
  "inbox",
  "archive",
  "deletevoucher",
  "integrations",
] as const;

export type Scope = (typeof SCOPES)[number];

/**
 * The scopes that a client of the compatible API may register and ask for
 * (slice 2e, Scopes; open point 3): every scope name of the established API
 * but its brand name, 27 in all, in the order of the alphabet. A name for a
 * module that NortFox does not have yet grants nothing until the module
 * comes, so a program that also asks for one can still be activated.
 * NortFox's own scopes are not on it. Each name is case-sensitive, and is
 * small letters a to z alone, as in SCOPES.
 */
export const CLIENT_SCOPES = [
  "archive",
  "article",
  "assets",
  "bookkeeping",
  "companyinformation",
  "connectfile",
  "costcenter",
  "currency",
  "customer",
  "deletevoucher",
  "developerapi",
  "inbox",
  "invoice",
  "offer",
  "order",
  "payment",
  "price",
  "print",
  "profile",
  "project",
  "salary",
  "settings",
  "supplier",
  "supplierinvoice",
  "timereporting",
  "warehouse",
  "warehousecustomdocument",
] as const;

export type ClientScope = (typeof CLIENT_SCOPES)[number];

/**
 * Every scope that a consent may hold: SCOPES for an MCP client's consent,
 * and CLIENT_SCOPES for a compatible client's. SCOPES first, then each name
 * of CLIENT_SCOPES that SCOPES lacks, each once.
 */
export const CONSENT_SCOPES: readonly [Scope | ClientScope, ...(Scope | ClientScope)[]] = [
  ...SCOPES,
  ...CLIENT_SCOPES.filter((scope) => !(SCOPES as readonly string[]).includes(scope)),
];

export type ConsentScope = Scope | ClientScope;
