// SPDX-License-Identifier: AGPL-3.0-only

// Kontoaktivitet (access.account_events): the person's own events across
// companies, the 100 latest of which the person reads with listMyActivity
// (modules/users/activity.ts). The purge keeps the failed sign-ins of the
// last hour past those 100, since a failed sign-in's entry in the
// behandlingshistorik counts them. A person table: the app adds an event
// only in a transaction whose actor is that person. A failed sign-in's actor
// is the identity whose identifier was tried (choice 7), so its entry is
// found under that person.
//
// The kinds the server writes, each with its details in camelCase:
//
// - sign-in: method (password-email, password-personnummer, bankid or oidc),
//   secondStep (totp or known-device, when a password sign-in got that far),
//   application (web for a sign-in through /v1, and mcp-client with the
//   client's clientId and clientName for one at the authorization step of
//   its request, whose id the sign-in passed: signInApplication), ipAddress
//   when the server knows it, outcome (succeeded or failed), and for an OIDC
//   sign-in provider, the provider's id, and accountLabel, the link's label.
//   A wrong password, a wrong TOTP code and a wrong password at the first
//   BankID login's password step are each a failed sign-in.
// - sign-in-locked: step (password or totp) and until, when the step opens
//   again. The first lock of a window writes it once: of an identifier form,
//   or of the identity's own cap across its two forms.
// - verification-locked: until, when the verification of a change of login
//   data opens again, after 100 wrong passwords or codes in an hour.
// - recovery-locked: until, when the recovery code of the identity's e-mail
//   address opens again, after 100 failures in an hour. It is written after
//   the answer, as a failed sign-in is.
// - recovery-code-made and recovery-code-used, each with ipAddress when the
//   server knows it: a recovery code is used with the change it made, the
//   mobile number or the e-mail address, beside it.
// - password-reset, with ipAddress when the server knows it: a reset link
//   set a new password.
// - password-changed, email-changed, mobile-changed, totp-changed and
//   two-step-changed (with twoStep, the new choice), and
//   personal-identity-number-added: the person changed their login data,
//   each with ipAddress when the server knows it.
// - oidc-linked and oidc-unlinked: provider and accountLabel, the link's
//   label, and ipAddress when the server knows it (modules/users/oidc-link.ts).
// - logout.
// - company-created and company-left: companyId and name, when the person
//   makes a company, and when they leave one, with leaveCompany or with the
//   deletion of their identity.
// - refresh-token-reused: the MCP client's clientId and clientName, and
//   ipAddress when the server knows it. A refresh token came back after its
//   use, and its grant family was revoked (modules/oauth/token.ts).
// - mcp-token-revoked: the MCP client revoked one of its tokens at
//   /v1/oauth/revoke (modules/oauth/revoke.ts): companyId and consentId, the
//   client the typed way (applicationDetails: application mcp-client, with
//   its clientId and clientName), token (access or refresh), and ipAddress
//   when the server knows it; whatever the state of the person's membership.
// - api-token-created and api-token-revoked (companyId, tokenId, name and
//   scopes), and consent-given and consent-revoked (companyId, consentId,
//   scopes, and the client the typed way): the database writes these
//   itself, with the token's and the consent's entries in the company, for
//   the token's or the consent's person, whoever made or revoked it: the
//   person, a system administrator, a removal, or a new consent that
//   replaces it (db/README.md, the API tokens and the MCP login).
//
// The database adds no event to the Kontoaktivitet of a deleted identity,
// such as a client's reuse of a refresh token, or a failed sign-in's entry
// after the answer, that comes after the deletion: the insert adds no row.
//
// The entries of a failure are written after the answer (after-answer.ts),
// so the time of the answer tells nothing of whether the identifier named an
// identity. A failed sign-in goes to the behandlingshistorik of each company
// where the person is an active member too (modules/audit/entries.ts). A
// crash between the answer and the entries loses them: they record a
// failure, not a change.

import type { AccountEventKind } from "@nortfox/contract";
import type { Later, RequestFacts } from "../../api/operation.ts";
import type { SignInMethod } from "../../api/context.ts";
import { tokenHash } from "../../auth/tokens.ts";
import { commit, type Channel, type Database, type Queryable } from "../../db/database.ts";
import { WEB, addFailedSignInEntries, applicationDetails, type SignInApplication } from "../audit/entries.ts";

/** The details of a change of the person's login data: the address it came from, when the server knows it, and the change's own facts. */
export function changeDetails(request: RequestFacts, facts: AccountEventDetails = {}): AccountEventDetails {
  return { ...facts, ...(request.ipAddress === undefined ? {} : { ipAddress: request.ipAddress }) };
}

export type AccountEventDetails = Readonly<Record<string, string>>;

/** One event of a person's Kontoaktivitet. */
export interface AccountEvent {
  readonly kind: AccountEventKind;
  readonly details: AccountEventDetails;
}

/** Adds an event to the Kontoaktivitet of the transaction's person. */
export async function addAccountEvent(tx: Queryable, identityId: string, event: AccountEvent): Promise<void> {
  await tx.query("INSERT INTO access.account_events (identity_id, kind, details) VALUES ($1, $2, $3)", [identityId, event.kind, event.details]);
}

/** The application of a client, as a lookup gives its public id and its name, or the web app when it gives none. */
function applicationOf(client: { readonly client_id: string; readonly client_name: string } | undefined): SignInApplication {
  return client === undefined ? WEB : { kind: "mcp-client", clientId: client.client_id, clientName: client.client_name };
}

/** The authorization request that a sign-in serves, by its row id, and the application the sign-in names. */
export interface ServedRequest {
  readonly id: string | null;
  readonly application: SignInApplication;
}

/**
 * The authorization request whose id, nfq_, a sign-in's first step passed
 * (the owner's choice B of 2026-12-01): its row id, which the login
 * challenge or the BankID order keeps for the steps after, and its client as
 * the application, while it lives and the browser's login cookie is bound to
 * it. Without the id or the cookie, or for any other request, none, and the
 * web app. One lookup whenever both are given, for a known and an unknown
 * identifier alike.
 */
export async function servedRequest(tx: Queryable, request: RequestFacts, authorizationRequestId: string | undefined, at: Date): Promise<ServedRequest> {
  if (request.login === undefined || authorizationRequestId === undefined) {
    return { id: null, application: WEB };
  }
  const found = await tx.query<{ request_id: string; client_id: string; client_name: string }>(
    "SELECT request_id, client_id, client_name FROM access.oauth_request_by_token($1, $2, $3)",
    [tokenHash(authorizationRequestId), tokenHash(request.login), at],
  );
  const [served] = found.rows;
  return { id: served?.request_id ?? null, application: applicationOf(served) };
}

/**
 * The application of a sign-in's later step (plan 2.10; the owner's choice
 * B): the MCP client of the authorization request that its login challenge
 * or BankID order keeps, `oauthRequest`, while that request lives and the
 * browser's login cookie is bound to it; the web app otherwise. The login
 * cookie alone names no client.
 */
export async function signInApplication(tx: Queryable, request: RequestFacts, oauthRequest: string | null, at: Date): Promise<SignInApplication> {
  if (request.login === undefined || oauthRequest === null) {
    return WEB;
  }
  const found = await tx.query<{ client_id: string; client_name: string }>("SELECT client_id, client_name FROM access.oauth_client_of_request($1, $2, $3)", [
    oauthRequest,
    tokenHash(request.login),
    at,
  ]);
  return applicationOf(found.rows[0]);
}

/** The details of a sign-in, or of a failed one, through /v1, at the application that servedRequest or signInApplication gives. */
export function signInDetails(
  method: SignInMethod,
  secondStep: "totp" | "known-device" | undefined,
  request: RequestFacts,
  outcome: "succeeded" | "failed",
  application: SignInApplication,
): AccountEventDetails {
  return {
    method,
    ...(secondStep === undefined ? {} : { secondStep }),
    ...applicationDetails(application),
    ...(request.ipAddress === undefined ? {} : { ipAddress: request.ipAddress }),
    outcome,
  };
}

/** The transaction of a person's own rows: the person as the actor, a user, in no company. */
export function asPerson(identityId: string, channel: Channel): { readonly actorId: string; readonly actorKind: "user"; readonly channel: Channel } {
  return { actorId: identityId, actorKind: "user", channel };
}

/**
 * Writes a failed sign-in after the answer: to the person's Kontoaktivitet,
 * with the lock when the failure locked the step, in a transaction of its own
 * as that person; then to the behandlingshistorik of each company where the
 * person is an active member (modules/audit/entries.ts). An attempt that the
 * identity's cap refused is no failed sign-in (`failed` undefined): it
 * writes only the lock of its identifier form.
 */
export function addFailedSignIn(
  later: Later,
  database: Database,
  channel: Channel,
  identityId: string,
  failed: AccountEventDetails | undefined,
  lock: AccountEvent | undefined,
  at: Date,
): void {
  later(async () => {
    await database.write(asPerson(identityId, channel), async (tx) => {
      if (failed !== undefined) {
        await addAccountEvent(tx, identityId, { kind: "sign-in", details: failed });
      }
      if (lock !== undefined) {
        await addAccountEvent(tx, identityId, lock);
      }
      return commit(undefined);
    });
    if (failed !== undefined) {
      await addFailedSignInEntries(database, channel, identityId, failed, at);
    }
  });
}
