// SPDX-License-Identifier: AGPL-3.0-only

// The bearer path of the server's resolver on the compatible API, /3
// (issue #14, Tokens; plan 2.15). /3 takes Authorization: Bearer alone, and
// never reads the session cookie (auth/resolver.ts). Only a compatible
// access token names an actor there: an API token of /v1, an MCP client's
// token and a session's token name none, and get the 401 of a token that
// names nothing (plan D57).
//
// The token is a JWT, but the server reads nothing of what it says and
// checks no signature: it looks the whole token up by its hash, on every
// request, in one lookup transaction before the request's own
// (Database.lookup), as auth/mcp-token.ts does for an MCP client's token:
//
// 1. access.compatible_access_token_by_token gives the token, if it is not
//    revoked, before its end at the server's clock, of a client that is not
//    deleted and of a consent that is not revoked, or that a live one has
//    replaced; with the consent, its company, the client, and the token's
//    scopes; and for a person's consent the person, the identity's status
//    and language, and the membership. A token whose identity is not active
//    names no actor.
// 2. The lookup acts as the consent's person, an integration through the
//    client (decision 2), and the token names an actor only while the one
//    membership function gives the consent's membership as the person's
//    active one in the consent's company. So a deactivated member's token
//    works again once the member is active again, while it lasts.
// 3. The lookup enters the company, and the token's permissions are its
//    person's there now, read on every request.
//
// A service account's token (plan 2.17, D26) comes from the same function,
// with the account and its number, and with nothing of the person who
// approved it: the account is the company's, so no person's membership or
// identity decides anything for it. The token is its way into its company:
// the lookup enters there as the account, through its client, and acts as
// no person. No role gives it a permission: it holds those that the
// operations under its scopes need, of the registry that the server serves,
// so a scope whose operations come with a later slice gives more then.
//
// A value that has not the token's form asks the database nothing.

import { REGISTRY } from "@nortfox/contract";
import type { CompatibleTokenCredential, Principal, ServicePrincipal } from "../api/context.ts";
import { operationRightsOf, permissionsUnder, type OperationRights } from "../api/operation.ts";
import { commit, type Database, type LookupQueryable } from "../db/database.ts";
import { isAccessTokenForm } from "../modules/compatible-api/login/jwt.ts";
import { serviceAccountEntry } from "../modules/memberships/resolve.ts";
import { boundPrincipal, knownScopes, lookedUpLanguage } from "./api-token.ts";
import { tokenHash } from "./tokens.ts";

/** What access.compatible_access_token_by_token gives of every live access token. */
interface AccessTokenRow {
  readonly token_id: string;
  readonly consent_id: string;
  readonly consent_company_id: string;
  readonly compatible_client_id: string;
  readonly client_id: string;
  readonly client_name: string;
  readonly scopes: readonly string[];
}

/** A person's: the person, their identity's status and language, and the consent's membership. */
interface PersonTokenRow extends AccessTokenRow {
  readonly kind: "user";
  readonly identity_id: string;
  readonly status: string;
  readonly membership_id: string;
  readonly language: string;
}

/** A service account's: the account and its number. */
interface AccountTokenRow extends AccessTokenRow {
  readonly kind: "serviceAccount";
  readonly service_account_id: string;
  readonly account_number: number;
}

/** The rights of the operations of the server's own registry. */
const SERVED_RIGHTS = operationRightsOf(REGISTRY);

/** The principal of a service account's token in its lookup, which enters the account's company, as the account. */
async function serviceAccountPrincipal(tx: LookupQueryable, row: AccountTokenRow, credential: CompatibleTokenCredential, rights: readonly OperationRights[]): Promise<ServicePrincipal> {
  const entry = serviceAccountEntry(tx, row);
  await tx.enter(entry);
  return {
    serviceAccountId: entry.serviceAccountId,
    serviceAccountNumber: entry.number,
    actorKind: "integration",
    via: { kind: "service-account", id: entry.compatibleClientId },
    credential,
    company: entry.access(permissionsUnder(rights, credential.scopes)),
    language: "sv",
  };
}

/**
 * The principal of a compatible access token at `at`, or undefined when
 * `token` names no actor: a value that has not its form, an unknown, an
 * ended or a revoked token, one of a revoked consent or a deleted client;
 * and of a person's, a token whose identity is not active, or one whose
 * consent's membership is not its person's active one in its company.
 * `rights` are of the operations that the server serves, by which a service
 * account's scopes give its permissions.
 */
export async function compatibleTokenPrincipal(
  database: Database,
  token: string,
  at: Date,
  rights: readonly OperationRights[] = SERVED_RIGHTS,
): Promise<Principal | undefined> {
  if (!isAccessTokenForm(token)) {
    return undefined;
  }
  const hash = tokenHash(token);
  return database.lookup<Principal | undefined>("compatible", async (tx) => {
    const found = await tx.query<PersonTokenRow | AccountTokenRow>(
      `SELECT token_id, kind, identity_id, status, consent_id, consent_company_id, membership_id, service_account_id, account_number,
         compatible_client_id, client_id, client_name, scopes, language
       FROM access.compatible_access_token_by_token($1, $2)`,
      [hash, at],
    );
    const [row] = found.rows;
    if (row === undefined) {
      return commit(undefined);
    }
    const credential: CompatibleTokenCredential = {
      kind: "compatible-token",
      tokenId: row.token_id,
      clientId: row.client_id,
      clientName: row.client_name,
      consentId: row.consent_id,
      scopes: knownScopes(row.scopes),
    };
    if (row.kind === "serviceAccount") {
      return commit(await serviceAccountPrincipal(tx, row, credential, rights));
    }
    if (row.status !== "active") {
      return commit(undefined);
    }
    const principal = await boundPrincipal(
      tx,
      {
        personId: row.identity_id,
        language: lookedUpLanguage(row.language),
        companyId: row.consent_company_id,
        membershipId: row.membership_id,
        via: { kind: "compatible-client", id: row.compatible_client_id },
        credential,
      },
      at,
    );
    return commit(principal);
  });
}
