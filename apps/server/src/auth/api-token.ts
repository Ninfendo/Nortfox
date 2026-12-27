// SPDX-License-Identifier: AGPL-3.0-only

// The bearer path of the server's resolver on /v1: an API token
// (docs/decisions/0008-authentication.md; issue 12, "API tokens"). A
// request with Authorization: Bearer is a program's, and the cookie is not
// read. The token must be one in NortFox's form for an API token, nft_; any
// other value names no actor. It is looked up on every request, by its
// hash, in one lookup transaction before the request's own
// (Database.lookup):
//
// 1. access.api_token_by_token gives the token, if it is not revoked, with
//    its person, the identity's status and language, its company, its
//    membership and its scopes. A token whose identity is not active names
//    no actor. The language is the request's (migration 0015, issue #126).
// 2. The lookup acts as the token's person, an integration through the
//    token (decision 2), and asks the one membership function for the
//    person's active membership in the token's company. A token is bound to
//    its membership: when the function gives none, or another one, it names
//    no actor, and its row stays. So a deactivated member's token works again
//    once the member is active again (choice 11), and a removed, a left or a
//    disconnected member's never does: a new invitation makes another
//    membership, and a disconnect revokes the tokens of the one it invites
//    again (modules/memberships/members.ts).
// 3. The lookup enters the company from that membership (tx.enter), and
//    reads the member's program grants and administered programs there. The
//    token's permissions are its person's there now, read on every request:
//    a token has no snapshot, so a permission that its person loses is
//    refused from the token's next request, and a Revisor grant's end holds
//    at once.
//
// The principal is the person, the kind integration, the token as the via,
// the token's scopes, and the company with those permissions. A token works
// on /v1 only (open point 7): /mcp never reads it. Steps 2 and 3 serve an
// MCP client's access token too (boundPrincipal; auth/mcp-token.ts).

import { SCOPES, effectivePermissions, type Scope } from "@nortfox/contract";
import type { PersonPrincipal, Principal, TokenCredential } from "../api/context.ts";
import { commit, type Database, type LookupQueryable, type Via } from "../db/database.ts";
import { memberAccess, readPrograms } from "../modules/memberships/programs.ts";
import { resolveActive } from "../modules/memberships/resolve.ts";
import { isLanguage, type Language } from "@nortfox/i18n";
import { tokenHash, tokenKind } from "./tokens.ts";

/** A bearer token in Authorization (RFC 6750, 2.1): the scheme in any letter case, one or more spaces, and the token. */
const BEARER = /^bearer +(\S+)$/i;

/** The bearer token that a request's Authorization holds, or undefined when it holds none in that form. */
export function bearerToken(headers: Headers): string | undefined {
  return BEARER.exec(headers.get("authorization") ?? "")?.[1];
}

/** A live API token as access.api_token_by_token gives it. */
interface TokenRow {
  readonly token_id: string;
  readonly identity_id: string;
  readonly status: string;
  readonly token_company_id: string;
  readonly membership_id: string;
  readonly scopes: readonly string[];
  readonly language: string;
}

/**
 * The person's language as a lookup function gives it with the identity,
 * the language of the request's texts (plan D8). The identities hold only a
 * language of NortFox's, so any other is a fault of the server.
 */
export function lookedUpLanguage(language: string): Language {
  if (!isLanguage(language)) {
    throw new Error("A lookup function gave a language that is no language of NortFox's.");
  }
  return language;
}

/** The scopes of SCOPES that a token's row names. The database holds only names in the form of a scope; a name that SCOPES no longer holds gives nothing. */
export function knownScopes(names: readonly string[]): ReadonlySet<Scope> {
  return new Set(SCOPES.filter((scope) => names.includes(scope)));
}

/** What binds a token to its person's membership: the person and their language, the company and the membership it works with, what it acts through, and the credential. */
export interface TokenBinding {
  readonly personId: string;
  readonly language: Language;
  readonly companyId: string;
  readonly membershipId: string;
  readonly via: Via;
  readonly credential: TokenCredential;
}

/**
 * The principal of a token in its lookup at `at`, or undefined when its
 * membership is not its person's active one in its company: the lookup acts
 * as the person, an integration through the via, asks the one membership
 * function, enters the company, and reads the person's permissions there now.
 */
export async function boundPrincipal(tx: LookupQueryable, binding: TokenBinding, at: Date): Promise<PersonPrincipal | undefined> {
  await tx.actAs(binding.personId, "integration", binding.via);
  // The function reads the person from the lookup's actor: it gives only the token's person's membership.
  const membership = await resolveActive(tx, binding.companyId);
  if (membership?.membershipId !== binding.membershipId) {
    return undefined;
  }
  await tx.enter(membership);
  const programs = await readPrograms(tx, membership.membershipId);
  const permissions = effectivePermissions(memberAccess(membership.adminLevel, programs), at);
  return {
    personId: binding.personId,
    actorKind: "integration",
    via: binding.via,
    credential: binding.credential,
    company: membership.access(permissions.keys(), programs.administered),
    language: binding.language,
  };
}

/**
 * The principal of an API token at `at`, or undefined when `token` names no
 * actor: a value that is not an API token's, an unknown or a revoked token, a
 * token whose identity is not active, or one whose membership is not its
 * person's active one in its company.
 */
export async function apiTokenPrincipal(database: Database, token: string, at: Date): Promise<Principal | undefined> {
  if (tokenKind(token) !== "apiToken") {
    return undefined;
  }
  const hash = tokenHash(token);
  return database.lookup("rest", async (tx) => {
    const found = await tx.query<TokenRow>("SELECT token_id, identity_id, status, token_company_id, membership_id, scopes, language FROM access.api_token_by_token($1)", [hash]);
    const [row] = found.rows;
    if (row?.status !== "active") {
      return commit(undefined);
    }
    const principal = await boundPrincipal(
      tx,
      {
        personId: row.identity_id,
        language: lookedUpLanguage(row.language),
        companyId: row.token_company_id,
        membershipId: row.membership_id,
        via: { kind: "api-token", id: row.token_id },
        credential: { kind: "api-token", tokenId: row.token_id, scopes: knownScopes(row.scopes) },
      },
      at,
    );
    return commit(principal);
  });
}
