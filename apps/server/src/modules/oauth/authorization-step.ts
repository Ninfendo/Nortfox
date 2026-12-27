// SPDX-License-Identifier: AGPL-3.0-only

// The person's step of an authorization request (issue 12, OAuth for MCP
// clients 3, plan 2.12; slice 2e, parts 4a and 5, for the clients of the
// compatible API): the three operations of the registry that the web app's
// page /oauth/authorize calls, in the browser that the authorization
// endpoint of the client's kind sent there (authorize.ts for an MCP client,
// compatible-api/login/authorize.ts for a compatible one), with the person's
// session. A session exists only after a sign-in has passed its second step,
// as at any sign-in, so no code comes without it.
//
// Each finds the request by its id, the token in the path, together with the
// login cookie of the browser that started it, whose hash binds the request.
// The id's prefix tells the kind: nfq_ for an MCP client's request, and nfw_
// for a compatible client's. No cookie, another browser's cookie, a request
// that is approved or denied already or past its 10 minutes, and an id that
// names no request get one answer, 422 authorization-request-invalid, so the
// answer tells nothing of which. So does a compatible request whose client
// was deleted after it was opened, or changed so that a new request like it
// would be refused: another redirect URI, a scope it asks for registered no
// longer, PKCE required and no challenge sent, or service accounts allowed
// no longer when it is for one.
//
// - getAuthorizationRequest, in a read as the person in no company: the
//   kind, the client's name, the host of its redirect URI, the scopes asked,
//   whether it is for the client's service account, and the companies where
//   the person is an active member, from the one membership function. Reading
//   uses nothing.
// - approveAuthorizationRequest, in one transaction as the person, in the
//   company that companyId names, which the runner entered from the one
//   membership function (any other company is refused before this runs). A
//   session from a BankID login gets 422 bankid-session-not-allowed before
//   anything, and the request stays unused (the owner's choices G and N):
//   1. the membership is held until the commit (holdActive), so a
//      deactivation, a removal, a leave or a disconnect that committed first
//      gives no consent, and one that comes later waits for it. It is held
//      before anything of the client is locked: an approval that waits for
//      a change of the membership, such as a disconnect that has not
//      committed yet, holds up no new request of the client and no approval
//      of it in another company;
//   2. the request is used, once: the database's function locks it and its
//      client, so of two approvals at once, the second finds it used;
//   3. the scopes. An MCP client's must be among those asked, or
//      scope-not-requested, and the consent keeps them once each in the
//      order of SCOPES. A compatible client's must be exactly those asked,
//      in any order, or scopes-as-asked, and the consent keeps the order
//      the client asked in. A refusal rolls the use back, so the request
//      still works;
//   4. for a compatible client, what the person holds in the company now. A
//      request for the client's service account needs clients:admin, a
//      system administrator's. One for the person's own login needs a right
//      in each scope that has operations (unlicensed, below); the rights of
//      a service account come from its scopes, so that is not asked of one.
//      Without it the request ends: the redirect back holds
//      error=access_denied and the established description, and there is no
//      service account, no consent, no code and no entry;
//   5. the consent. For a service account it is the account's, which the
//      database makes with the client's first activation in the company, and
//      finds at every later one, so it keeps its user number. The database
//      stamps the consent's person and time, revokes the live consent that it
//      takes the place of, the person's or the account's for the same client
//      in the same company, and writes the consent's entries in the
//      behandlingshistorik;
//   6. the code, for that consent, for 10 minutes: nfa_, or nfe_ and 36
//      hexadecimal digits for a compatible client;
//   7. the sign-in's entry in the company (H1), with the application
//      mcp-client or compatible-client and the client's clientId and
//      clientName beside it, so its Applikation line shows the client's name;
//   8. the redirect back to the client: its redirect URI with the code, and
//      the state when the request gave one. An MCP client's holds the issuer
//      too (RFC 9207); a compatible client's holds nothing more, as in the
//      established API. The runner keeps the answer of the write's key
//      without it, so a repeat with the key gets answer-shown-once.
// - denyAuthorizationRequest, in one transaction as the person in no
//   company: the request is used, once, and the redirect back to the client
//   holds error=access_denied, the state, and for an MCP client the issuer.

import {
  SCOPES,
  SIGNED_IN,
  approveAuthorizationRequest,
  denyAuthorizationRequest,
  effectivePermissions,
  getAuthorizationRequest,
  jsonPointer,
  type ConsentScope,
} from "@nortfox/contract";
import { sessionOf } from "../../api/context.ts";
import { companyNotAvailable, handlePerson, inputMembership, ok, refused, type OperationRights, type RuleRefusal } from "../../api/operation.ts";
import { newCompatibleCode } from "../../auth/client-credentials.ts";
import { newToken, tokenHash, tokenKind } from "../../auth/tokens.ts";
import type { Queryable } from "../../db/database.ts";
import { addEntry, givesPersonalIdentityNumber, signInEntryDetails } from "../audit/entries.ts";
import { holdActive } from "../memberships/membership.ts";
import { memberAccess, readPrograms } from "../memberships/programs.ts";
import { activeMemberships } from "../memberships/resolve.ts";
import { BANKID_SESSION_NOT_ALLOWED, fromBankIdLogin } from "../auth/sign-in.ts";
import { readMe } from "../users/identity.ts";
import { LIFETIMES, withEncodedParams, withParams } from "./protocol.ts";
import { message } from "@nortfox/i18n";

/** What the step does by the kind of a request's client: the database's functions and statements, the code, and the application of the sign-in's entry. */
const KINDS = {
  mcp: {
    read: "SELECT request_id, oauth_client_id AS client_row_id, client_id, client_name, redirect_uri, scopes, state, NULL::text AS account_type FROM access.oauth_request_by_token($1, $2, $3)",
    use: "SELECT request_id, oauth_client_id AS client_row_id, client_id, client_name, redirect_uri, scopes, state, NULL::text AS account_type FROM access.use_oauth_request($1, $2, $3)",
    giveConsent: "INSERT INTO access.consents (consent_company_id, membership_id, oauth_client_id, scopes) VALUES ($1, $2, $3, $4) RETURNING id",
    newCode: () => newToken("oauthCode"),
    issueCode: "SELECT access.issue_oauth_code($1, $2, $3, $4, $5) AS id",
    application: "mcp-client",
  },
  compatible: {
    read: "SELECT request_id, compatible_client_id AS client_row_id, client_id, client_name, redirect_uri, scopes, state, account_type FROM access.compatible_request_by_token($1, $2, $3)",
    use: "SELECT request_id, compatible_client_id AS client_row_id, client_id, client_name, redirect_uri, scopes, state, account_type FROM access.use_compatible_request($1, $2, $3)",
    // A person's consent. The database issues no code of it for a request of a service account, which has a statement of its own (giveConsent, below).
    giveConsent: "INSERT INTO access.compatible_consents (consent_company_id, kind, membership_id, compatible_client_id, scopes) VALUES ($1, 'user', $2, $3, $4) RETURNING id",
    newCode: newCompatibleCode,
    issueCode: "SELECT access.issue_compatible_code($1, $2, $3, $4, $5) AS id",
    application: "compatible-client",
  },
} as const;

/** The account type of a compatible request that is for the client's service account in the company. */
const SERVICE = "service";

/** The consent of a client's service account, which the approval's person gives as a system administrator. */
const GIVE_SERVICE_ACCOUNT_CONSENT =
  "INSERT INTO access.compatible_consents (consent_company_id, kind, membership_id, compatible_client_id, scopes, service_account_id) VALUES ($1, 'serviceAccount', $2, $3, $4, $5) RETURNING id";

/** A live request, as the database's functions of its kind give it. */
interface RequestRow {
  readonly request_id: string;
  readonly client_row_id: string;
  readonly client_id: string;
  readonly client_name: string;
  readonly redirect_uri: string;
  readonly scopes: readonly ConsentScope[];
  readonly state: string | null;
  readonly account_type: string | null;
}

/** A live request, with its kind. */
interface FoundRequest extends RequestRow {
  readonly kind: keyof typeof KINDS;
}

/** The step's one refusal of a request that does not work, whatever the reason. */
const REQUEST_INVALID: RuleRefusal = {
  code: "authorization-request-invalid",
  detail: message("problem.authorization-request-invalid"),
};

/** What the redirect holds when a scope gives the person nothing in the company: the established text (check point 13). */
const NOT_LICENSED = { error: "access_denied", error_description: "Not licensed for requested scope" } as const;

/** What the redirect holds when somebody other than a system administrator of the company would activate a service account: the established text. */
const NO_SYSTEM_ADMINISTRATOR = { error: "access_denied", error_description: "Missing system administrator" } as const;

/**
 * The live request `requestId`, bound to the login cookie `login`, at `at`:
 * read, or used once. Nothing without a cookie, or for any request that does
 * not work.
 */
async function requestOf(tx: Queryable, how: "read" | "use", requestId: string, login: string | undefined, at: Date): Promise<FoundRequest | undefined> {
  if (login === undefined) {
    return undefined;
  }
  const kind = tokenKind(requestId) === "compatibleRequest" ? "compatible" : "mcp";
  const [row] = (await tx.query<RequestRow>(KINDS[kind][how], [tokenHash(requestId), tokenHash(login), at])).rows;
  return row === undefined ? undefined : { ...row, kind };
}

/** The redirect back to the client of `request`, with `params`, the state when the request gave one, and for an MCP client the issuer. */
function redirectTo(request: FoundRequest, params: Readonly<Record<string, string>>, issuer: string): { readonly redirectTo: string } {
  const answer = { ...params, ...(request.state === null ? {} : { state: request.state }) };
  return { redirectTo: request.kind === "mcp" ? withParams(request.redirect_uri, { ...answer, iss: issuer }) : withEncodedParams(request.redirect_uri, answer) };
}

/** The scopes of the consent, in their order, for the `approved` ones of a request; or the refusal. */
function consentScopes(request: FoundRequest, approved: readonly ConsentScope[]): { readonly ok: true; readonly scopes: readonly ConsentScope[] } | { readonly ok: false; readonly refusal: RuleRefusal } {
  if (request.kind === "compatible") {
    const asAsked = approved.length === request.scopes.length && request.scopes.every((scope) => approved.includes(scope));
    return asAsked ? { ok: true, scopes: request.scopes } : { ok: false, refusal: { code: "scopes-as-asked", detail: message("problem.scopes-as-asked"), pointer: "/scopes" } };
  }
  const notAsked = approved.find((scope) => !request.scopes.includes(scope));
  if (notAsked !== undefined) {
    const pointer = jsonPointer(["scopes", approved.indexOf(notAsked)]);
    return { ok: false, refusal: { code: "scope-not-requested", detail: message("problem.scope-not-requested", { pointer }), pointer, data: { scope: notAsked } } };
  }
  return { ok: true, scopes: SCOPES.filter((scope) => approved.includes(scope)) };
}

/**
 * Whether one of `scopes` gives a member with the permissions `held`
 * nothing: the server serves operations of the scope, and the member may
 * call none of them. A scope that no operation has, such as one of a module
 * that NortFox does not have yet, stops nobody, so a program that asks for
 * it can be activated.
 */
function unlicensed(scopes: readonly ConsentScope[], operations: readonly OperationRights[], held: ReadonlyMap<string, unknown>): boolean {
  return scopes.some((scope) => {
    const needed = operations.filter((operation) => operation.scope === scope).map((operation) => operation.permission);
    return needed.length > 0 && !needed.some((permission) => permission === SIGNED_IN || held.has(permission));
  });
}

/** What the redirect holds when the permissions `held` do not let the person give a compatible client what it asks, or undefined when they do. */
function deniedToPerson(
  request: FoundRequest,
  operations: readonly OperationRights[],
  held: ReadonlyMap<string, unknown>,
): typeof NOT_LICENSED | typeof NO_SYSTEM_ADMINISTRATOR | undefined {
  if (request.account_type === SERVICE) {
    return held.has("clients:admin") ? undefined : NO_SYSTEM_ADMINISTRATOR;
  }
  return unlicensed(request.scopes, operations, held) ? NOT_LICENSED : undefined;
}

/** The service account of a compatible client in the transaction's company: the one that is there, or a new one. */
async function serviceAccountOf(tx: Queryable, request: FoundRequest): Promise<string> {
  const activated = await tx.query<{ id: string | null }>("SELECT access.activate_service_account($1) AS id", [request.client_row_id]);
  const [{ id }] = activated.rows as [{ readonly id: string | null }];
  // The request was used in this transaction, which holds its client, live and allowing service accounts: anything else is a fault of the server.
  if (id === null) {
    throw new Error(`The database made no service account for the authorization request ${request.request_id}.`);
  }
  return id;
}

/** Gives the consent of a used request with `scopes`, by the membership, and gives its id: the service account's when the request is for one, and the person's otherwise. */
async function giveConsent(
  tx: Queryable,
  request: FoundRequest,
  membership: { readonly companyId: string; readonly membershipId: string },
  scopes: readonly ConsentScope[],
): Promise<string> {
  const values = [membership.companyId, membership.membershipId, request.client_row_id, scopes];
  const forAccount = request.account_type === SERVICE;
  const statement = forAccount ? GIVE_SERVICE_ACCOUNT_CONSENT : KINDS[request.kind].giveConsent;
  if (forAccount) {
    values.push(await serviceAccountOf(tx, request));
  }
  const given = await tx.query<{ id: string }>(statement, values);
  // An insert with RETURNING gives its one row.
  const [consent] = given.rows as [{ readonly id: string }];
  return consent.id;
}

export const getAuthorizationRequestHandler = handlePerson(getAuthorizationRequest, async ({ tx, request, now }, { params }) => {
  const found = await requestOf(tx, "read", params.requestId, request.login, now());
  if (found === undefined) {
    return refused(REQUEST_INVALID);
  }
  const companies = (await activeMemberships(tx)).map((membership) => ({
    id: membership.companyId,
    name: membership.company.name,
    organizationNumber: membership.company.organizationNumber,
    databaseNumber: membership.company.databaseNumber,
  }));
  return ok({
    kind: found.kind,
    clientName: found.client_name,
    redirectHost: new URL(found.redirect_uri).hostname,
    scopes: [...found.scopes],
    serviceAccount: found.account_type === SERVICE,
    companies,
  });
});

export const approveAuthorizationRequestHandler = handlePerson(approveAuthorizationRequest, async ({ context, tx, company, request, now, services }, { params, body }) => {
  // Before the request is used: a session from a BankID login leaves it unused, for a sign-in with the password in the same browser.
  if (fromBankIdLogin(context.credential)) {
    return refused(BANKID_SESSION_NOT_ALLOWED);
  }
  const membership = inputMembership(company);
  const at = now();
  const member = await holdActive(tx, membership.membershipId, membership.personId);
  if (member === undefined) {
    return companyNotAvailable(approveAuthorizationRequest);
  }
  const found = await requestOf(tx, "use", params.requestId, request.login, at);
  if (found === undefined) {
    return refused(REQUEST_INVALID);
  }
  const approved = consentScopes(found, body.scopes);
  if (!approved.ok) {
    return refused(approved.refusal);
  }
  if (found.kind === "compatible") {
    const held = effectivePermissions(memberAccess(member.adminLevel, await readPrograms(tx, membership.membershipId)), at);
    const denied = deniedToPerson(found, services.operationRights, held);
    if (denied !== undefined) {
      return ok(redirectTo(found, denied, services.publicOrigin));
    }
  }
  const { newCode, issueCode, application } = KINDS[found.kind];
  const consent = await giveConsent(tx, found, membership, approved.scopes);
  const code = newCode();
  const issued = await tx.query<{ id: string | null }>(issueCode, [tokenHash(code), found.request_id, consent, at, new Date(at.getTime() + LIFETIMES.codeMinutes * 60_000)]);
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
      application: { kind: application, clientId: found.client_id, clientName: found.client_name },
    }),
    at,
  });
  return ok(redirectTo(found, { code }, services.publicOrigin));
});

export const denyAuthorizationRequestHandler = handlePerson(denyAuthorizationRequest, async ({ tx, request, now, services }, { params }) => {
  const found = await requestOf(tx, "use", params.requestId, request.login, now());
  if (found === undefined) {
    return refused(REQUEST_INVALID);
  }
  return ok(redirectTo(found, { error: "access_denied" }, services.publicOrigin));
});
