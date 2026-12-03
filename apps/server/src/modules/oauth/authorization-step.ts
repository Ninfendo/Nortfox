// SPDX-License-Identifier: AGPL-3.0-only

// The person's step of the MCP login (issue 12, OAuth for MCP clients 3;
// plan 2.12): the three operations of the registry that the web app's page
// /oauth/authorize calls, in the browser that the authorization endpoint
// (authorize.ts) sent there, with the person's session. A session exists
// only after a sign-in has passed its second step, as at any sign-in, so no
// code comes without it.
//
// Each finds the request by its id, the nfq_ token in the path, together
// with the login cookie of the browser that started it, whose hash binds
// the request. No cookie, another browser's cookie, a request that is
// approved or denied already or past its 10 minutes, and an id that names no
// request get one answer, 422 authorization-request-invalid, so the answer
// tells nothing of which.
//
// - getAuthorizationRequest, in a read as the person in no company: the
//   client's name, the host of its redirect URI, the scopes asked, and the
//   companies where the person is an active member, from the one membership
//   function. Reading uses nothing.
// - approveAuthorizationRequest, in one transaction as the person, in the
//   company that companyId names, which the runner entered from the one
//   membership function (any other company is refused before this runs). A
//   session from a BankID login gets 422 bankid-session-not-allowed before
//   anything, and the request stays unused (the owner's choice G):
//   1. the membership is held until the commit (holdActive), so a
//      deactivation, a removal, a leave or a disconnect that committed first
//      gives no consent, and one that comes later waits for it. It is held
//      before anything of the client is locked: an approval that waits for
//      a change of the membership, such as a disconnect that has not
//      committed yet, holds up no new request of the client and no approval
//      of it in another company;
//   2. the request is used, once: access.use_oauth_request locks it and its
//      client, so of two approvals at once, the second finds it used;
//   3. the scopes must be among those asked, or scope-not-requested; a
//      refusal rolls the use back, so the request still works;
//   4. the consent, with the scopes once each in the order of SCOPES. The
//      database stamps its person and time, revokes the person's live
//      consent for the same client in the same company, and writes the
//      consent's entries in the behandlingshistorik;
//   5. the code, nfa_, for that consent, for 10 minutes (issue_oauth_code);
//   6. the sign-in's entry in the company (H1), with the application
//      mcp-client and the client's clientId and clientName beside it
//      (signInApplication), so its Applikation line shows the client's name;
//   7. the redirect back to the client: its redirect URI with the code, the
//      state when the request gave one, and the issuer (RFC 9207). The
//      runner keeps the answer of the write's key without it, so a repeat
//      with the key gets answer-shown-once.
// - denyAuthorizationRequest, in one transaction as the person in no
//   company: the request is used, once, and the redirect back to the client
//   holds error=access_denied, the state and the issuer.

import { SCOPES, approveAuthorizationRequest, denyAuthorizationRequest, getAuthorizationRequest, jsonPointer, type Scope } from "@nortfox/contract";
import { sessionOf } from "../../api/context.ts";
import { companyNotAvailable, handlePerson, inputMembership, ok, refused, type RuleRefusal } from "../../api/operation.ts";
import { newToken, tokenHash } from "../../auth/tokens.ts";
import type { Queryable } from "../../db/database.ts";
import { addEntry, givesPersonalIdentityNumber, signInEntryDetails } from "../audit/entries.ts";
import { holdActive } from "../memberships/membership.ts";
import { activeMemberships } from "../memberships/resolve.ts";
import { BANKID_SESSION_NOT_ALLOWED, fromBankIdLogin } from "../auth/sign-in.ts";
import { readMe } from "../users/identity.ts";
import { LIFETIMES, withParams } from "./protocol.ts";

/** A live request, as access.oauth_request_by_token and access.use_oauth_request give it. */
interface RequestRow {
  readonly request_id: string;
  readonly oauth_client_id: string;
  readonly client_id: string;
  readonly client_name: string;
  readonly redirect_uri: string;
  readonly scopes: readonly Scope[];
  readonly state: string | null;
}

/** The step's one refusal of a request that does not work, whatever the reason. */
const REQUEST_INVALID: RuleRefusal = {
  code: "authorization-request-invalid",
  detail: "The authorization request does not work: it is unknown, approved or denied already, past its 10 minutes, or started in another browser.",
};

/**
 * The live request `requestId`, bound to the login cookie `login`, at `at`:
 * read (oauth_request_by_token), or used once (use_oauth_request). Nothing
 * without a cookie, or for any request that does not work.
 */
async function requestOf(
  tx: Queryable,
  how: "oauth_request_by_token" | "use_oauth_request",
  requestId: string,
  login: string | undefined,
  at: Date,
): Promise<RequestRow | undefined> {
  if (login === undefined) {
    return undefined;
  }
  const found = await tx.query<RequestRow>(`SELECT request_id, oauth_client_id, client_id, client_name, redirect_uri, scopes, state FROM access.${how}($1, $2, $3)`, [
    tokenHash(requestId),
    tokenHash(login),
    at,
  ]);
  return found.rows[0];
}

/** The redirect back to the client of `request`, with `params`, the state when the request gave one, and the issuer. */
function redirectTo(request: RequestRow, params: Readonly<Record<string, string>>, issuer: string): { readonly redirectTo: string } {
  return { redirectTo: withParams(request.redirect_uri, { ...params, ...(request.state === null ? {} : { state: request.state }), iss: issuer }) };
}

export const getAuthorizationRequestHandler = handlePerson(getAuthorizationRequest, async ({ tx, request, now }, { params }) => {
  const found = await requestOf(tx, "oauth_request_by_token", params.requestId, request.login, now());
  if (found === undefined) {
    return refused(REQUEST_INVALID);
  }
  const companies = (await activeMemberships(tx)).map((membership) => ({
    id: membership.companyId,
    name: membership.company.name,
    organizationNumber: membership.company.organizationNumber,
    databaseNumber: membership.company.databaseNumber,
  }));
  return ok({ clientName: found.client_name, redirectHost: new URL(found.redirect_uri).hostname, scopes: [...found.scopes], companies });
});

export const approveAuthorizationRequestHandler = handlePerson(approveAuthorizationRequest, async ({ context, tx, company, request, now, services }, { params, body }) => {
  // Before the request is used: a session from a BankID login leaves it unused, for a sign-in with the password in the same browser.
  if (fromBankIdLogin(context.credential)) {
    return refused(BANKID_SESSION_NOT_ALLOWED);
  }
  const membership = inputMembership(company);
  const at = now();
  if ((await holdActive(tx, membership.membershipId, membership.personId)) === undefined) {
    return companyNotAvailable(approveAuthorizationRequest);
  }
  const found = await requestOf(tx, "use_oauth_request", params.requestId, request.login, at);
  if (found === undefined) {
    return refused(REQUEST_INVALID);
  }
  const notAsked = body.scopes.find((scope) => !found.scopes.includes(scope));
  if (notAsked !== undefined) {
    const pointer = jsonPointer(["scopes", body.scopes.indexOf(notAsked)]);
    return refused({
      code: "scope-not-requested",
      detail: `The client did not ask for the scope that ${pointer} names: approve only scopes that the request asks for.`,
      pointer,
      data: { scope: notAsked },
    });
  }
  const given = await tx.query<{ id: string }>("INSERT INTO access.consents (consent_company_id, membership_id, oauth_client_id, scopes) VALUES ($1, $2, $3, $4) RETURNING id", [
    membership.companyId,
    membership.membershipId,
    found.oauth_client_id,
    SCOPES.filter((scope) => body.scopes.includes(scope)),
  ]);
  // An insert with RETURNING gives its one row.
  const [consent] = given.rows as [{ readonly id: string }];
  const code = newToken("oauthCode");
  const issued = await tx.query<{ id: string | null }>("SELECT access.issue_oauth_code($1, $2, $3, $4, $5) AS id", [
    tokenHash(code),
    found.request_id,
    consent.id,
    at,
    new Date(at.getTime() + LIFETIMES.codeMinutes * 60_000),
  ]);
  // The request was used in this transaction, for the consent just given, so its code is issued: anything else is a fault of the server.
  if ((issued.rows as [{ readonly id: string | null }])[0].id === null) {
    throw new Error(`The code of the authorization request ${found.request_id} was not issued.`);
  }
  const session = sessionOf(approveAuthorizationRequest.operationId, context.credential);
  const personalIdentityNumber = givesPersonalIdentityNumber(session.method) ? (await readMe(tx, context.personId)).personalIdentityNumber : undefined;
  await addEntry(tx, {
    program: "users",
    heading: "sign-in",
    subjectId: context.personId,
    details: signInEntryDetails({
      method: session.method,
      secondStep: session.secondStep,
      identifiedAt: session.identifiedAt,
      personalIdentityNumber,
      request,
      outcome: "succeeded",
      application: { kind: "mcp-client", clientId: found.client_id, clientName: found.client_name },
    }),
    at,
  });
  return ok(redirectTo(found, { code }, services.publicOrigin));
});

export const denyAuthorizationRequestHandler = handlePerson(denyAuthorizationRequest, async ({ tx, request, now, services }, { params }) => {
  const found = await requestOf(tx, "use_oauth_request", params.requestId, request.login, now());
  if (found === undefined) {
    return refused(REQUEST_INVALID);
  }
  return ok(redirectTo(found, { error: "access_denied" }, services.publicOrigin));
});
