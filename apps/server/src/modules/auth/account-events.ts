// SPDX-License-Identifier: AGPL-3.0-only

// Kontoaktivitet (access.account_events): the person's own events across
// companies, the 100 latest of which the person can read (a later part). The
// purge keeps the failed sign-ins of the last hour past those 100, since a
// failed sign-in's entry in the behandlingshistorik counts them. A
// person table: the app adds an event only in a transaction whose actor is
// that person. A failed sign-in's actor is the identity whose identifier was
// tried (choice 7), so its entry is found under that person.
//
// The kinds the server writes, each with its details in camelCase:
//
// - sign-in: method (password-email or password-personnummer), secondStep
//   (totp or known-device, when the sign-in got that far), application (web
//   for a sign-in through /v1, and mcp-client with the client's clientId and
//   clientName for one at the authorization step of its request:
//   signInApplication, modules/audit/entries.ts), ipAddress when
//   the server knows it, and outcome (succeeded or failed). A wrong password
//   and a wrong TOTP code are each a failed sign-in.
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
// - logout.
// - company-created: companyId and name, when the person makes a company.
// - refresh-token-reused: the MCP client's clientId and clientName, and
//   ipAddress when the server knows it. A refresh token came back after its
//   use, and its grant family was revoked (modules/oauth/token.ts).
//
// The entries of a failure are written after the answer (after-answer.ts),
// so the time of the answer tells nothing of whether the identifier named an
// identity. A failed sign-in goes to the behandlingshistorik of each company
// where the person is an active member too (modules/audit/entries.ts). A
// crash between the answer and the entries loses them: they record a
// failure, not a change.

import type { Later, RequestFacts } from "../../api/operation.ts";
import type { SignInMethod } from "../../api/context.ts";
import { tokenHash } from "../../auth/tokens.ts";
import { commit, type Channel, type Database, type Queryable } from "../../db/database.ts";
import { WEB, addFailedSignInEntries, applicationDetails, type SignInApplication } from "../audit/entries.ts";

export type AccountEventKind =
  | "sign-in"
  | "sign-in-locked"
  | "verification-locked"
  | "recovery-locked"
  | "recovery-code-made"
  | "recovery-code-used"
  | "password-reset"
  | "password-changed"
  | "email-changed"
  | "mobile-changed"
  | "personal-identity-number-added"
  | "totp-changed"
  | "two-step-changed"
  | "logout"
  | "company-created"
  | "refresh-token-reused";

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
 * The application of a sign-in through /v1 (plan 2.10): the MCP client,
 * by its id and its name, when the browser's login cookie binds a live
 * authorization request of that client, whose authorization step the
 * sign-in then takes; the web app otherwise. One lookup by the cookie's hash, for a known and an
 * unknown identifier alike.
 */
export async function signInApplication(tx: Queryable, request: RequestFacts, at: Date): Promise<SignInApplication> {
  if (request.login === undefined) {
    return WEB;
  }
  const found = await tx.query<{ client_id: string; client_name: string }>("SELECT client_id, client_name FROM access.oauth_client_of_binding($1, $2)", [
    tokenHash(request.login),
    at,
  ]);
  const [client] = found.rows;
  return client === undefined ? WEB : { kind: "mcp-client", clientId: client.client_id, clientName: client.client_name };
}

/** The details of a sign-in, or of a failed one, through /v1, at the application that signInApplication gives. */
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
