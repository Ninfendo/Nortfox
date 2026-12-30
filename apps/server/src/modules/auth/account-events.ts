// SPDX-License-Identifier: AGPL-3.0-only

// Kontoaktivitet (access.account_events): the person's own events across
// companies, which the person reads with listMyActivity: the 100 latest of
// every kind, or the 100 latest of those that the page Kontoaktivitet lists
// (modules/users/activity.ts). The page lists every event but a logout and a
// sign-in that neither failed nor was on a new device, and the database has
// that rule, access.is_listed_event. The purge keeps both hundreds, and past
// them the failed sign-ins of the last hour, since a failed sign-in's entry
// in the behandlingshistorik counts them. A person table: the app adds an event
// only in a transaction whose actor is that person. A failed sign-in's actor
// is the identity whose identifier was tried (choice 7), so its entry is
// found under that person.
//
// The kinds the server writes, each with its details in camelCase:
//
// - sign-in: method (password-email, password-personnummer, bankid or oidc),
//   secondStep (totp or known-device, when a password sign-in got that far),
//   application (web for a sign-in through /v1, and mcp-client or
//   compatible-client with the client's clientId and clientName for one at
//   the authorization step of its request, whose id the sign-in passed:
//   signInApplication), ipAddress
//   when the server knows it, outcome (succeeded or failed), and for an OIDC
//   sign-in provider, the provider's id, and accountLabel, the link's label.
//   One that made its device says device, new, with the device's browser and
//   platform, two codes from the contract's lists (addSignIn). One on a
//   device that the person had says nothing of it. Neither does a failed
//   one, which is on no device.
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
// - language-changed: language, the new value of Språk (sv or en), and
//   ipAddress when the server knows it. updateMe writes it when the stored
//   value changes (modules/users/profile.ts).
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
import { tokenHash, tokenKind } from "../../auth/tokens.ts";
import { commit, type Channel, type Database, type Queryable } from "../../db/database.ts";
import { WEB, addFailedSignInEntries, applicationDetails, type SignInApplication } from "../audit/entries.ts";
import type { OpenedSession } from "./sign-in.ts";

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

/**
 * Adds the event of a sign-in that passed: `details`, as signInDetails gives
 * them, and what tells of its device when the sign-in made it. The device
 * stands in the person's own event alone, and not in signInDetails: those go
 * to the behandlingshistorik too when a sign-in fails, and a person's devices
 * say nothing of how the bookkeeping was handled (issue 247, point 31).
 */
export async function addSignIn(tx: Queryable, identityId: string, { newDevice }: OpenedSession, details: AccountEventDetails): Promise<void> {
  await addAccountEvent(tx, identityId, { kind: "sign-in", details: { ...details, ...(newDevice === undefined ? {} : { device: "new", ...newDevice }) } });
}

/** The lookups of a client by its live authorization request, by the request's own id and by its row id, for each kind of client. */
const CLIENT_LOOKUPS = {
  "mcp-client": {
    byToken: "SELECT request_id, client_id, client_name FROM access.oauth_request_by_token($1, $2, $3)",
    byRow: "SELECT client_id, client_name FROM access.oauth_client_of_request($1, $2, $3)",
  },
  "compatible-client": {
    byToken: "SELECT request_id, client_id, client_name FROM access.compatible_request_by_token($1, $2, $3)",
    byRow: "SELECT client_id, client_name FROM access.compatible_client_of_request($1, $2, $3)",
  },
} as const;

/** The authorization request that a sign-in serves, by its row id: an MCP client's or a compatible client's, each in its own column of the login challenge, the BankID order or the OIDC request that keeps it, and never both. */
export interface ServedRow {
  readonly oauth_request_id: string | null;
  readonly compatible_request_id: string | null;
}

/** The authorization request that a sign-in's first step serves, and the application the sign-in names. */
export interface ServedRequest extends ServedRow {
  readonly application: SignInApplication;
}

/** A sign-in that serves no authorization request: the web app's own. */
export const NONE_SERVED: ServedRequest = { oauth_request_id: null, compatible_request_id: null, application: WEB };

/**
 * The authorization request whose id a sign-in's first step passed (the
 * owner's choice B of 2026-12-01; slice 2e, part 4a): its row id, which the
 * login challenge, the BankID order or the OIDC request keeps for the steps
 * after, and its client as the application, while it lives and the browser's
 * login cookie is bound to it. The id's prefix tells whose it is: nfq_ is an
 * MCP client's, and nfw_ a compatible client's. Without the id or the cookie,
 * or for any other request, none, and the web app. One lookup whenever both
 * are given, for a known and an unknown identifier alike.
 */
export async function servedRequest(tx: Queryable, request: RequestFacts, authorizationRequestId: string | undefined, at: Date): Promise<ServedRequest> {
  if (request.login === undefined || authorizationRequestId === undefined) {
    return NONE_SERVED;
  }
  const kind = tokenKind(authorizationRequestId) === "compatibleRequest" ? "compatible-client" : "mcp-client";
  const found = await tx.query<{ request_id: string; client_id: string; client_name: string }>(CLIENT_LOOKUPS[kind].byToken, [
    tokenHash(authorizationRequestId),
    tokenHash(request.login),
    at,
  ]);
  const [served] = found.rows;
  if (served === undefined) {
    return NONE_SERVED;
  }
  const application: SignInApplication = { kind, clientId: served.client_id, clientName: served.client_name };
  return kind === "mcp-client"
    ? { oauth_request_id: served.request_id, compatible_request_id: null, application }
    : { oauth_request_id: null, compatible_request_id: served.request_id, application };
}

/**
 * The application of a sign-in's later step (plan 2.10; the owner's choice
 * B): the client of the authorization request that its login challenge, its
 * BankID order or its OIDC request keeps, `served`, while that request lives
 * and the browser's login cookie is bound to it; the web app otherwise. The
 * login cookie alone names no client.
 */
export async function signInApplication(tx: Queryable, request: RequestFacts, served: ServedRow, at: Date): Promise<SignInApplication> {
  const [kind, row] = served.compatible_request_id === null ? (["mcp-client", served.oauth_request_id] as const) : (["compatible-client", served.compatible_request_id] as const);
  if (request.login === undefined || row === null) {
    return WEB;
  }
  const found = await tx.query<{ client_id: string; client_name: string }>(CLIENT_LOOKUPS[kind].byRow, [row, tokenHash(request.login), at]);
  const [client] = found.rows;
  return client === undefined ? WEB : { kind, clientId: client.client_id, clientName: client.client_name };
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
