// SPDX-License-Identifier: AGPL-3.0-only

// The request context: who acts, with which credential, in which company
// with which permissions, and through which channel. An operation that needs
// a permission acts as one person, or one service account, in one company
// (decision 8). The company comes from the request's credential, never from
// its path or its body. An operation that needs only a signed-in person
// works in the company that its company source says: none, the credential's,
// one its input names where the person is an active member, or one it makes
// (api/operation.ts).
//
// A resolver reads the credential from the request's headers and gives the
// principal: the person, the actor's kind, the credential, the company
// with the permissions held there when the credential names one, and the
// person's language. A service account of a compatible client is nobody's
// person (issue #14, plan 2.17), so its principal is of a kind of its own
// and names no person and no membership. The resolver gives
// nothing when the request names no actor. It never reads the body. The
// surface tells the resolver which surface asks, and adds the channel to the
// principal. The server's resolver (auth/resolver.ts) reads an API token or
// the session cookie on /v1, an MCP client's access token on /mcp, and a
// compatible access token on /3, where it never reads the cookie. The
// tests pass their own resolver. No setting turns on a fixed actor.
//
// A token, an API token, an MCP client's or a compatible client's, is an
// integration in its one company, within its scopes (api/operation.ts,
// authorize). A session is its user, and no scope limits it.
//
// The company in a person's principal comes only from the one membership
// function (modules/memberships/resolve.ts): a CompanyAccess is made from a
// membership that it gave. A service account's comes from the entry of its
// live access token, which the same module makes: a ServiceAccess. authorize
// refuses a principal whose company is anything else.

import type { Scope, Session, SignInMethod } from "@nortfox/contract";
import type { Language } from "@nortfox/i18n";
import type { ActorKind, Channel, Via } from "../db/database.ts";
import type { CompanyAccess, ServiceAccess } from "../modules/memberships/resolve.ts";

/** The kinds of actor a credential can name. A session acts as its user (decision 2); the system user is never a request's actor. */
export type PrincipalKind = Exclude<ActorKind, "system">;

/** How a session signed in: the login methods of slice 2c, as the contract names them (SIGN_IN_METHODS) and access.sessions keeps them. */
export type { SignInMethod };

/** The second step of a password sign-in: a TOTP code, or a device the person knows inside its 90 days. */
export type SecondStep = "totp" | "known-device";

/** A browser session, from the session cookie. */
export interface SessionCredential {
  readonly kind: "session";
  readonly sessionId: string;
  /** The hash of the session's token, by which the server finds and locks its row: never the token itself. */
  readonly tokenHash: Buffer;
  readonly method: SignInMethod;
  /** The second step of its sign-in, for a sign-in with a password. */
  readonly secondStep?: SecondStep;
  /** When the person identified: the session began once the sign-in's last step passed. */
  readonly identifiedAt: Date;
  /** The idle time, in minutes, that the server counts for the session from this request on (auth/resolver.ts). */
  readonly idleTimeout: Session["idleTimeout"];
}

/**
 * An API token, from the Authorization header on /v1 (auth/api-token.ts).
 * It acts as its person, an integration, in its one company, within its
 * scopes.
 */
export interface ApiTokenCredential {
  readonly kind: "api-token";
  readonly tokenId: string;
  readonly scopes: ReadonlySet<Scope>;
}

/**
 * An MCP client's access token, from the Authorization header on /mcp
 * (auth/mcp-token.ts). It acts as its consent's person, an integration
 * through the client, in the consent's company, within the token's scopes.
 */
export interface McpTokenCredential {
  readonly kind: "mcp-token";
  /** The access token's id: never the token itself. */
  readonly tokenId: string;
  /** The client's public id, nfk_. */
  readonly clientId: string;
  readonly clientName: string;
  readonly consentId: string;
  readonly scopes: ReadonlySet<Scope>;
}

/**
 * A compatible client's access token, from the Authorization header on /3
 * (auth/compatible-token.ts). It acts as its consent's person, or as its
 * consent's service account, an integration through the client, in the
 * consent's company, within the token's scopes.
 */
export interface CompatibleTokenCredential {
  readonly kind: "compatible-token";
  /** The access token's id: never the token itself. */
  readonly tokenId: string;
  /** The client's public id, nfg_. */
  readonly clientId: string;
  readonly clientName: string;
  readonly consentId: string;
  readonly scopes: ReadonlySet<Scope>;
}

/** What the request's credential is. */
export type Credential = SessionCredential | ApiTokenCredential | McpTokenCredential | CompatibleTokenCredential;

/** A credential that is not a browser session: a token, which its scopes limit. */
export type TokenCredential = Exclude<Credential, SessionCredential>;

/** Whether the credential is a token, not a browser session. */
export function isToken(credential: Credential): credential is TokenCredential {
  return credential.kind !== "session";
}

/**
 * The browser session of a call of an operation that serves the browser's
 * session, such as logout. authorize refuses a token's call of one with
 * session-required, so a token here is a fault of the server.
 */
export function sessionOf(operationId: string, credential: Credential): SessionCredential {
  if (isToken(credential)) {
    throw new Error(`${operationId} serves the browser's session, and the call came with a token, which authorize refuses.`);
  }
  return credential;
}

/**
 * The company that a token's call is held to, or undefined for a session's
 * call, which is held to no company. A token works in its one company,
 * which the resolver gives it from the one membership function or, for a
 * service account, from its token's own entry, so a token without one is a
 * fault of the server.
 */
export function tokenCompanyOf(principal: Principal): string | undefined {
  if (!isToken(principal.credential)) {
    return undefined;
  }
  if (principal.company === undefined) {
    throw new Error("A token works in its one company, and its principal names none.");
  }
  return principal.company.companyId;
}

/**
 * The company a request works in. For a person: the membership, its admin
 * level and the permissions the person holds there, made only from a
 * membership that the one membership function gave. For a service account:
 * the account, its client and the permissions that its token's scopes give,
 * made only from the entry of its live access token. Both are made in
 * modules/memberships/resolve.ts, and authorize refuses any other.
 */
export type { CompanyAccess, ServiceAccess } from "../modules/memberships/resolve.ts";

/** Who acts, as the request's credential says: a person, or a service account of a compatible client, which is nobody's person. */
export type Principal = PersonPrincipal | ServicePrincipal;

/** A person who acts, by a session or by a token of their own. */
export interface PersonPrincipal {
  /** The person: the identity's id, which is the actor's id. */
  readonly personId: string;
  readonly serviceAccountId?: never;
  readonly actorKind: PrincipalKind;
  /**
   * The API token, the MCP client or the compatible client an integration
   * acts through, which the behandlingshistorik records with the person
   * (decision 2). An integration has one, and a user none: the database
   * layer refuses a transaction otherwise.
   */
  readonly via?: Via;
  readonly credential: Credential;
  /** The company the credential works in, when it names one. */
  readonly company?: CompanyAccess;
  /**
   * The person's Språk, which the resolver reads with the identity: the
   * language of the request's texts, such as a problem's detail (plan D8).
   */
  readonly language: Language;
}

/**
 * A service account of a compatible client, by a live access token of it: an
 * integration through its client, in its one company. It has no person, no
 * membership, no admin level and no program.
 */
export interface ServicePrincipal {
  readonly personId?: never;
  /** The service account's id, which is the actor's id. */
  readonly serviceAccountId: string;
  /** Its number, from the same sequence as the users' numbers. */
  readonly serviceAccountNumber: number;
  readonly actorKind: "integration";
  /** The account's client, by its row: the via service-account. */
  readonly via: Via;
  readonly credential: CompatibleTokenCredential;
  readonly company: ServiceAccess;
  /** The language of the request's texts: Swedish, as the account chose none. */
  readonly language: Language;
}

/** Whether a service account acts, and not a person. */
export function isServiceAccount<Service extends ServicePrincipal>(principal: PersonPrincipal | Service): principal is Service {
  return principal.serviceAccountId !== undefined;
}

/** The actor that a principal's transaction sets: the person or the service account, its kind, and an integration's via. */
export interface PrincipalActor {
  readonly actorId: string;
  readonly actorKind: PrincipalKind;
  readonly via?: Via;
}

/** The actor that `principal`'s transaction sets. */
export function actorOf(principal: Principal): PrincipalActor {
  const actorId = isServiceAccount(principal) ? principal.serviceAccountId : principal.personId;
  return { actorId, actorKind: principal.actorKind, ...(principal.via === undefined ? {} : { via: principal.via }) };
}

/** The principal, and the channel the request came through. */
export type RequestContext = PersonContext | ServiceContext;

/** A person's request. */
export interface PersonContext extends PersonPrincipal {
  readonly channel: Channel;
}

/** A service account's request, in its one company. */
export interface ServiceContext extends ServicePrincipal {
  readonly channel: Channel;
}

/** The context of an operation that works in the credential's company: a person's, or a service account's. */
export type CompanyContext = PersonCompanyContext | ServiceContext;

/** The context of a person's request in the credential's company. */
export interface PersonCompanyContext extends PersonContext {
  readonly company: CompanyAccess;
}

/**
 * The context of an operation in the credential's company that needs a
 * person, such as one that reads who its caller is. No scope of a compatible
 * client reaches such an operation, so a service account here is a fault of
 * the server.
 */
export function contextOfPerson(context: CompanyContext): PersonCompanyContext {
  if (isServiceAccount(context)) {
    throw new Error("A service account is nobody's person, and this needs a person.");
  }
  return context;
}

/**
 * Reads the principal from a request's headers, or gives undefined when the
 * request names no actor. `surface` is the surface that asks: rest for /v1,
 * mcp for /mcp and compatible for /3, which take different credentials.
 */
export type ContextResolver = (request: Request, surface: Channel) => Promise<Principal | undefined>;

/** A resolver that knows no actor, for the tests of a request with none. */
export const resolveNoActor: ContextResolver = () => Promise.resolve(undefined);
