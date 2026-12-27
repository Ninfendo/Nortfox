// SPDX-License-Identifier: AGPL-3.0-only

// POST /oauth-v1/token: where a program written for the established system
// trades a code, and later each refresh token, for tokens (slice 2e, Tokens;
// plan 2.14; RFC 6749, 3.2). The program proves its client with HTTP Basic
// before anything of its form is read (client.ts), and each answer is the
// established one where that is known (answers.ts). A client whose service
// account a company has activated also gets a token with its own proof alone.
//
// - authorization_code: the code; the redirect URI when the request named
//   one, and then the same; and the PKCE verifier when the request sent a
//   challenge. The code must be the client's own, within its 10 minutes, and
//   its consent live. It works once. One that comes back is refused, and
//   every live token that it gave stops, with those of its rotations, while
//   the consent stays (the owner's choice of 2026-12-05, D50): a code used
//   twice may be stolen. That is judged before the redirect URI, the
//   verifier and the member's state, so a thief's use counts whatever it
//   sent. The purge keeps a used code while a token that it gave is left.
//   A verifier for a request that sent no challenge is refused as a request
//   that is not well formed (RFC 9700, 4.8.2).
// - refresh_token: the refresh token, the client's own, within 45 days of
//   its own issue, and its consent live. It gives a new pair, and the tokens
//   given before keep working. It is taken again for 60 seconds after its
//   first use, so a program whose answer was lost can ask again (D23).
// - client_credentials: the company's tenant id, its number, in the header
//   TenantId. The client must have a service account there with a live
//   consent. Any other value gets one answer, also one that is no positive
//   32-bit integer, which asks the database nothing (D52). It gives an
//   access token and never a refresh token, since the program can ask again
//   at any time. A scope narrows the token to those of the consent's that it
//   names, and one that the consent does not hold is refused, so it never
//   widens it. The names are compared as they are: a consent may hold names
//   of modules that NortFox does not have.
// - Any other grant type is not supported.
//
// All of it runs in one lookup transaction. For a code and a refresh token,
// the step first reads the grant by its hash and its client. Then it acts as
// the grant's person, through the client, and asks the one membership
// function: a member who is not active gets nothing, and the code or the
// refresh token stays unused, so it works once the member is active again,
// while it lasts (D25). The company's number, which the access token says,
// comes from that same answer. A service account's grant names no person, so
// there is no membership to ask for: the account is the company's, not its
// approver's (D26), and the grant gives the company's number, which the
// account's row keeps. Then it signs the access token (jwt.ts), and the
// database uses the grant and keeps the two hashes in one step, under the
// grant's own turn, so two uses at once never cross. A code that another
// request used in between comes back from there as used.
//
// The client's own credentials have no grant. The step reads the account's
// live consent by the client and the company's number, signs the token, and
// the database keeps its hash in one step, only while that consent still
// lives. A new activation at that moment puts its own consent in the place of
// that one, so the step then reads once more, and the token is of the new
// consent. Whether the client still allows service accounts decides new
// activations alone, so it is not asked here.

import { newCompatibleRefreshToken } from "../../../auth/client-credentials.ts";
import { tokenHash } from "../../../auth/tokens.ts";
import { commit, type Database, type Ending, type LookupQueryable } from "../../../db/database.ts";
import { resolveActive } from "../../memberships/resolve.ts";
import { isVerifier, s256Challenge } from "../../oauth/pkce.ts";
import { LIFETIMES } from "../../oauth/protocol.ts";
import { invalidCode, invalidRefreshToken, invalidRequest, invalidScope, tokensAnswer, unknownTenant, unsupportedGrantType, usedCode } from "./answers.ts";
import { answerClient, type ProvenClient } from "./client.ts";
import type { FormParameters } from "./form.ts";
import { signAccessToken, type SigningKey } from "./jwt.ts";

/** The path of the token step, as the established system has it. */
export const TOKEN_PATH = "/oauth-v1/token";

/** What the step needs: the database, the server's clock, and the key that signs the access tokens. */
export interface TokenStepDeps {
  readonly database: Database;
  readonly now: () => Date;
  readonly signingKey: () => SigningKey;
}

/** Whom a grant acts for: its user number, which a service account has too, its scopes in the consent's order, and the person or the service account. */
type Grant = { readonly user_number: number; readonly scopes: readonly string[] } & (PersonGrant | AccountGrant);

/** A person's: the person, and the consent's company and membership. */
interface PersonGrant {
  readonly kind: "user";
  readonly identity_id: string;
  readonly consent_company_id: string;
  readonly membership_id: string;
}

/** A service account's: its company's number. */
interface AccountGrant {
  readonly kind: "serviceAccount";
  readonly database_number: number;
}

/** The grant of a code (access.compatible_code_grant): whether it was used before, and whether its request sent a challenge. */
type CodeGrant = Grant & { readonly used: boolean; readonly challenged: boolean };

/** The live consent of the client's service account in a company, as the client's own credentials find it (access.compatible_service_account_consent): the account's user number, and the consent's scopes in their order. */
interface AccountConsent {
  readonly consent_id: string;
  readonly user_number: number;
  readonly scopes: readonly string[];
}

/** The columns of a grant, from either lookup function. */
const GRANT_COLUMNS = "kind, identity_id, user_number, consent_company_id, membership_id, database_number, scopes";

/** A new pair for a grant: its answer, and what the database keeps of it, the two hashes, the time and the two ends. */
interface NewPair {
  readonly answer: () => Response;
  readonly values: readonly unknown[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

function later(at: Date, ms: number): Date {
  return new Date(at.getTime() + ms);
}

/**
 * The number of the company that the tokens of `grant` work in, or undefined
 * while the consent's membership is not its person's active one there. The
 * step acts as that person from here on, and as nobody for a service
 * account.
 */
async function companyNumberOf(tx: LookupQueryable, client: ProvenClient, grant: Grant): Promise<number | undefined> {
  if (grant.kind === "serviceAccount") {
    return grant.database_number;
  }
  await tx.actAs(grant.identity_id, "integration", { kind: "compatible-client", id: client.id });
  const membership = await resolveActive(tx, grant.consent_company_id);
  return membership?.membershipId === grant.membership_id ? membership.company.databaseNumber : undefined;
}

/** A new pair for `grant` at `at`, or undefined while its person may not have one (companyNumberOf). */
async function newPair(deps: TokenStepDeps, tx: LookupQueryable, client: ProvenClient, grant: Grant, at: Date): Promise<NewPair | undefined> {
  const databaseNumber = await companyNumberOf(tx, client, grant);
  if (databaseNumber === undefined) {
    return undefined;
  }
  const accessToken = signAccessToken(deps.signingKey(), { userNumber: grant.user_number, databaseNumber, clientId: client.client_id, scopes: grant.scopes, at });
  const refreshToken = newCompatibleRefreshToken();
  return {
    answer: () => tokensAnswer({ accessToken, expiresIn: LIFETIMES.accessTokenSeconds, scopes: grant.scopes, refreshToken }),
    values: [
      tokenHash(accessToken),
      tokenHash(refreshToken),
      at,
      later(at, LIFETIMES.accessTokenSeconds * 1000),
      later(at, LIFETIMES.refreshTokenDays * DAY_MS),
    ],
  };
}

/** The S256 challenge of the verifier that the program sent, or null when it sent none in its form. */
function challengeSent(form: FormParameters): string | null {
  const verifier = form.get("code_verifier");
  return verifier !== undefined && isVerifier(verifier) ? s256Challenge(verifier) : null;
}

async function codeGrant(deps: TokenStepDeps, tx: LookupQueryable, client: ProvenClient, form: FormParameters): Promise<Ending<Response>> {
  const code = form.get("code");
  if (code === undefined) {
    return commit(invalidRequest("codeMissing"));
  }
  const at = deps.now();
  const hash = tokenHash(code);
  const found = await tx.query<CodeGrant>(
    `SELECT ${GRANT_COLUMNS}, used, challenged FROM access.compatible_code_grant($1, $2, $3)`,
    [hash, client.id, at],
  );
  const [grant] = found.rows;
  if (grant === undefined) {
    return commit(invalidCode());
  }
  if (grant.used) {
    // The stop of the code's tokens must commit.
    await tx.query("SELECT access.reuse_compatible_code($1, $2, $3)", [hash, client.id, at]);
    return commit(usedCode());
  }
  if (form.has("code_verifier") && !grant.challenged) {
    return commit(invalidRequest("verifierUnasked"));
  }
  const pair = await newPair(deps, tx, client, grant, at);
  if (pair === undefined) {
    return commit(invalidCode());
  }
  const redeemed = await tx.query<{ outcome: "issued" | "reused" | null }>("SELECT access.redeem_compatible_code($1, $2, $3, $4, $5, $6, $7, $8, $9) AS outcome", [
    hash,
    client.id,
    form.get("redirect_uri") ?? null,
    challengeSent(form),
    ...pair.values,
  ]);
  const outcome = redeemed.rows[0]?.outcome;
  if (outcome === "issued") {
    return commit(pair.answer());
  }
  // Another request may have used the code since it was read, and the stop of its tokens must commit.
  return commit(outcome === "reused" ? usedCode() : invalidCode());
}

async function refreshGrant(deps: TokenStepDeps, tx: LookupQueryable, client: ProvenClient, form: FormParameters): Promise<Ending<Response>> {
  const refreshToken = form.get("refresh_token");
  if (refreshToken === undefined) {
    return commit(invalidRequest("refreshTokenMissing"));
  }
  const at = deps.now();
  const hash = tokenHash(refreshToken);
  // A token whose first use came after this is taken again.
  const windowBegan = later(at, -LIFETIMES.refreshReuseSeconds * 1000);
  const found = await tx.query<Grant>(`SELECT ${GRANT_COLUMNS} FROM access.compatible_refresh_grant($1, $2, $3, $4)`, [hash, client.id, windowBegan, at]);
  const [grant] = found.rows;
  if (grant === undefined) {
    return commit(invalidRefreshToken());
  }
  const pair = await newPair(deps, tx, client, grant, at);
  if (pair === undefined) {
    return commit(invalidRefreshToken());
  }
  const redeemed = await tx.query<{ issued: boolean }>("SELECT access.redeem_compatible_refresh_token($1, $2, $3, $4, $5, $6, $7, $8) AS issued", [
    hash,
    client.id,
    windowBegan,
    ...pair.values,
  ]);
  return commit(redeemed.rows[0]?.issued === true ? pair.answer() : invalidRefreshToken());
}

/** The largest company number, PostgreSQL's integer. */
const TENANT_ID_MAX = 2 ** 31 - 1;

/** The company's number that TenantId holds, or undefined when it holds no positive 32-bit integer. Two such headers come joined with a comma, and are none. */
function tenantIdOf(headers: Headers): number | undefined {
  const sent = headers.get("tenantid") ?? "";
  const tenantId = /^[0-9]+$/.test(sent) ? Number(sent) : 0;
  return tenantId >= 1 && tenantId <= TENANT_ID_MAX ? tenantId : undefined;
}

/** The scopes of a service account's token, in the order of its consent's: all of them when the program names none, those it names otherwise, or undefined when it names one that is not among them. */
function narrowedScopes(held: readonly string[], form: FormParameters): readonly string[] | undefined {
  const asked = (form.get("scope") ?? "").split(" ").filter((name) => name !== "");
  if (asked.length === 0) {
    return held;
  }
  return asked.every((name) => held.includes(name)) ? held.filter((name) => asked.includes(name)) : undefined;
}

/** How many times the step tries to give a service account's token: again once, for a new activation that took the place of the consent it had read. */
const ACCOUNT_TOKEN_TRIES = 2;

async function accountToken(deps: TokenStepDeps, tx: LookupQueryable, client: ProvenClient, form: FormParameters, headers: Headers): Promise<Ending<Response>> {
  const databaseNumber = tenantIdOf(headers);
  if (databaseNumber === undefined) {
    return commit(unknownTenant());
  }
  for (let tries = 0; tries < ACCOUNT_TOKEN_TRIES; tries += 1) {
    const found = await tx.query<AccountConsent>("SELECT consent_id, user_number, scopes FROM access.compatible_service_account_consent($1, $2)", [client.id, databaseNumber]);
    const [consent] = found.rows;
    if (consent === undefined) {
      break;
    }
    const scopes = narrowedScopes(consent.scopes, form);
    if (scopes === undefined) {
      return commit(invalidScope());
    }
    const at = deps.now();
    const accessToken = signAccessToken(deps.signingKey(), { userNumber: consent.user_number, databaseNumber, clientId: client.client_id, scopes, at });
    const kept = await tx.query<{ issued: boolean }>("SELECT access.issue_compatible_service_account_token($1, $2, $3, $4, $5, $6) AS issued", [
      tokenHash(accessToken),
      client.id,
      consent.consent_id,
      scopes,
      at,
      later(at, LIFETIMES.accessTokenSeconds * 1000),
    ]);
    if (kept.rows[0]?.issued === true) {
      return commit(tokensAnswer({ accessToken, expiresIn: LIFETIMES.accessTokenSeconds, scopes }));
    }
    // The consent ended since it was read. After a revoke the next read finds none, and after a new activation it finds the new one.
  }
  return commit(unknownTenant());
}

/** Takes a program's request for tokens, and answers its tokens or its refusal. */
export function giveTokens(deps: TokenStepDeps, request: Request): Promise<Response> {
  return answerClient(deps.database, request, (tx, client, form, headers) => {
    const grantType = form.get("grant_type");
    switch (grantType) {
      case undefined:
        return Promise.resolve(commit(invalidRequest("grantTypeMissing")));
      case "authorization_code":
        return codeGrant(deps, tx, client, form);
      case "refresh_token":
        return refreshGrant(deps, tx, client, form);
      case "client_credentials":
        return accountToken(deps, tx, client, form, headers);
      default:
        return Promise.resolve(commit(unsupportedGrantType(grantType)));
    }
  });
}
