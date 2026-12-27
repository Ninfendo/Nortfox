// SPDX-License-Identifier: AGPL-3.0-only

// The one membership function in the server (issue 12, "Users in a
// company", behaviour 10; decision 9). Whether a person may work in a
// company is the one question that crosses companies, and one database
// function answers it, access.active_membership (db/README.md, the schema
// access). It reads the person from the transaction's actor, never from a
// parameter. This module is its only caller, and every access check asks
// here: the resolver for a session or a token, the runner for a company that
// the input names, and the company lists. A later slice adds grants through
// an accounting firm inside that function, and nothing here or in row level
// security changes.
//
// It gives ResolvedMembership objects, which only this module can make:
// their constructor takes a token that never leaves the module. So is a
// LiveMembership, an active or an inactive membership, which only the
// deletion of the person's identity asks for, to leave the company.
//
// Two other ways lead into a company, and this module makes the object of
// each, with the same token. An InvitationEntry is a live invitation link,
// which the person who accepts it holds (acceptInvitation). A
// ServiceAccountEntry is a live access token of a compatible client's
// service account (issue #14, plan 2.17), which is nobody's person and has
// no membership: the one function gives nothing for it, and the token is its
// way into its one company.
//
// A person's company access (CompanyAccess) is made only from a membership,
// and a service account's (ServiceAccess) only from its entry. authorize
// refuses a principal whose access this module did not make. A lookup enters
// a company only with a membership, or an entry of a service account, that
// the database gave in that same transaction (tx.enter, db/database.ts), and
// a read or a write in a company takes its company only as an access, for
// its person or its service account. None of the objects, nor an access's
// list of permissions, changes once made. scripts/guards/membership.ts keeps
// every other file of the server from naming the function, the memberships,
// the token or the transaction's settings, and from building one of the
// objects by hand.

import { ADMIN_LEVELS, PROGRAMS, type AdminLevel, type Membership, type Program } from "@nortfox/contract";
import type { Queryable } from "../../db/database.ts";

/** The token that only this module holds. A constructor refuses every caller without it. */
const MEMBERSHIP_TOKEN = Symbol("made by modules/memberships/resolve.ts");

/** A row of the one function, with the person it read from the transaction's actor. */
export interface MembershipRow {
  readonly membership_id: string;
  readonly company_id: string;
  readonly status: string;
  readonly admin_level: string | null;
  readonly idle_timeout_minutes: Membership["idleTimeout"];
  readonly company_name: string;
  readonly organization_number: string;
  readonly database_number: number;
  readonly person_id: string | null;
}

/** The query of the one function: `$1` for one company, nothing for every one. */
function membershipQuery(argument: string): string {
  return `SELECT m.membership_id, m.company_id, m.status, m.admin_level, m.idle_timeout_minutes, m.company_name, m.organization_number,
  m.database_number, access.current_person_id() AS person_id FROM access.active_membership(${argument}) AS m`;
}

/** The company of a membership, as the one function gives it. */
export interface MembershipCompany {
  readonly name: string;
  readonly organizationNumber: string;
  /** The company's tenant id. */
  readonly databaseNumber: number;
}

/**
 * The company a request works in, as a principal holds it: the membership
 * that gives it, its person, its admin level, the permissions the person
 * holds there, each once and in order, and the programs they administer
 * there, in the catalogue's order, in lists that never change. Made
 * only from a ResolvedMembership. A transaction in a company takes its
 * company only as one of these, for its person (db/database.ts).
 */
export class CompanyAccess {
  readonly companyId: string;
  readonly membershipId: string;
  /** The person the one membership function gave the membership to. */
  readonly personId: string;
  readonly adminLevel: AdminLevel | null;
  readonly permissions: readonly string[];
  /** The programs the person administers there, as the credential took them: a session when it chose the company. */
  readonly programsAdministered: readonly Program[];

  constructor(token: symbol, membership: ResolvedMembership, permissions: Iterable<string>, programsAdministered: Iterable<Program>) {
    if (token !== MEMBERSHIP_TOKEN) {
      throw new Error("Only modules/memberships/resolve.ts makes a CompanyAccess, from a membership that the one membership function gave.");
    }
    this.companyId = membership.companyId;
    this.membershipId = membership.membershipId;
    this.personId = membership.personId;
    this.adminLevel = membership.adminLevel;
    this.permissions = Object.freeze([...new Set(permissions)].sort());
    const administered = new Set(programsAdministered);
    this.programsAdministered = Object.freeze(PROGRAMS.filter((program) => administered.has(program)));
    Object.freeze(this);
  }
}

/** The admin level of a row, or a throw: the database knows only these. */
function adminLevelOf(row: MembershipRow): AdminLevel | null {
  const level = row.admin_level;
  if (level !== null && !(ADMIN_LEVELS as readonly string[]).includes(level)) {
    throw new Error(`The one membership function gave the unknown admin level ${level}.`);
  }
  return level as AdminLevel | null;
}

/**
 * A person's active membership in a company, as the one membership function
 * gave it in one transaction: the membership, its company, its admin level,
 * its idle time, and the person.
 */
export class ResolvedMembership {
  /** The person the function read from the transaction's actor. */
  readonly personId: string;
  readonly membershipId: string;
  readonly companyId: string;
  readonly adminLevel: AdminLevel | null;
  /** How long the person's session may go without a request in this company. */
  readonly idleTimeoutMinutes: Membership["idleTimeout"];
  readonly company: MembershipCompany;
  /** The transaction the function answered in. */
  readonly #transaction: Queryable;

  constructor(token: symbol, row: MembershipRow, transaction: Queryable) {
    if (token !== MEMBERSHIP_TOKEN) {
      throw new Error("Only modules/memberships/resolve.ts makes a ResolvedMembership, from the one membership function's answer.");
    }
    if (row.status !== "active") {
      throw new Error(`The one membership function gave a membership that is ${row.status}, not active.`);
    }
    if (row.person_id === null) {
      throw new Error("The one membership function gave a membership with no person.");
    }
    this.personId = row.person_id;
    this.membershipId = row.membership_id;
    this.companyId = row.company_id;
    this.adminLevel = adminLevelOf(row);
    this.idleTimeoutMinutes = row.idle_timeout_minutes;
    this.company = Object.freeze({ name: row.company_name, organizationNumber: row.organization_number, databaseNumber: row.database_number });
    this.#transaction = transaction;
    Object.freeze(this);
  }

  /** The company access this membership gives, with the permissions the person holds there and the programs they administer. */
  access(permissions: Iterable<string>, programsAdministered: Iterable<Program> = []): CompanyAccess {
    return new CompanyAccess(MEMBERSHIP_TOKEN, this, permissions, programsAdministered);
  }

  /** Whether the function gave this membership in `transaction`. */
  resolvedIn(transaction: Queryable): boolean {
    return this.#transaction === transaction;
  }
}

/**
 * A person's live membership in a company, active or inactive, as the one
 * membership function gave it in one transaction, when asked for the
 * inactive ones too: the membership, its company, its status and admin
 * level, and the person. Only the deletion of the person's identity asks for
 * these (modules/users/delete-me.ts, plan 2.22), to leave each company where
 * the person is still a member, also one where they are inactive. A person's
 * transaction may enter the company with one, to leave it; nothing else
 * takes one: it gives no company access, so no principal and no
 * authorization is ever made from it, and a lookup's enter refuses it.
 */
export class LiveMembership {
  /** The person the function read from the transaction's actor. */
  readonly personId: string;
  readonly membershipId: string;
  readonly companyId: string;
  readonly status: "active" | "inactive";
  readonly adminLevel: AdminLevel | null;
  readonly company: MembershipCompany;
  /** The transaction the function answered in. */
  readonly #transaction: Queryable;

  constructor(token: symbol, row: MembershipRow, transaction: Queryable) {
    if (token !== MEMBERSHIP_TOKEN) {
      throw new Error("Only modules/memberships/resolve.ts makes a LiveMembership, from the one membership function's answer.");
    }
    if (row.status !== "active" && row.status !== "inactive") {
      throw new Error(`The one membership function gave a membership that is ${row.status}, neither active nor inactive.`);
    }
    if (row.person_id === null) {
      throw new Error("The one membership function gave a membership with no person.");
    }
    this.personId = row.person_id;
    this.membershipId = row.membership_id;
    this.companyId = row.company_id;
    this.status = row.status;
    this.adminLevel = adminLevelOf(row);
    this.company = Object.freeze({ name: row.company_name, organizationNumber: row.organization_number, databaseNumber: row.database_number });
    this.#transaction = transaction;
    Object.freeze(this);
  }

  /** Whether the function gave this membership in `transaction`. */
  resolvedIn(transaction: Queryable): boolean {
    return this.#transaction === transaction;
  }
}

/**
 * The transaction's person's live memberships, active and inactive: in
 * `companyId` alone, or in every company, by the company's name, as the one
 * function orders them. Only the deletion of the person's identity calls it
 * (modules/users/delete-me.ts; scripts/guards/membership.ts holds that).
 */
export async function liveForDeletion(tx: Queryable, companyId?: string): Promise<readonly LiveMembership[]> {
  const found =
    companyId === undefined ? await tx.query<MembershipRow>(membershipQuery("NULL, true")) : await tx.query<MembershipRow>(membershipQuery("$1::uuid, true"), [companyId]);
  return found.rows.map((row) => new LiveMembership(MEMBERSHIP_TOKEN, row, tx));
}

/** A row of access.invitation_by_token, with the person the transaction acts as. */
interface InvitationRow {
  readonly invited_company_id: string;
  readonly invitation_id: string;
  readonly email: string;
  readonly person_id: string | null;
}

/**
 * A live invitation link, as the database gave it in one transaction, for
 * the person that transaction acts as: the company the invitation is to, and
 * the invitation. The link is the credential of an acceptance (issue 12,
 * "Users in a company" 3): whoever holds a live link may accept it, and a
 * transaction of that person enters the company with it, to accept, and for
 * nothing else (db/database.ts). The acceptance then uses the link once, in
 * the same company, or changes nothing.
 */
export class InvitationEntry {
  /** The person the transaction acts as: the one who accepts. */
  readonly personId: string;
  readonly companyId: string;
  readonly invitationId: string;
  /** The address the invitation was sent to. */
  readonly email: string;
  /** The transaction the link was read in. */
  readonly #transaction: Queryable;

  constructor(token: symbol, row: InvitationRow, transaction: Queryable) {
    if (token !== MEMBERSHIP_TOKEN) {
      throw new Error("Only modules/memberships/resolve.ts makes an InvitationEntry, from a live invitation link that the database gave.");
    }
    if (row.person_id === null) {
      throw new Error("An invitation link is accepted by a person, and the transaction acts as none.");
    }
    this.personId = row.person_id;
    this.companyId = row.invited_company_id;
    this.invitationId = row.invitation_id;
    this.email = row.email;
    this.#transaction = transaction;
    Object.freeze(this);
  }

  /** Whether the database gave this link in `transaction`. */
  resolvedIn(transaction: Queryable): boolean {
    return this.#transaction === transaction;
  }
}

/**
 * The live invitation link whose token hashes to `linkHash`, at `at`, for the
 * person the transaction acts as; or undefined for a link that is unknown,
 * used, stopped or past its end. The transaction may then enter the link's
 * company (tx.enter), to accept the invitation.
 */
export async function invitationEntry(tx: Queryable, linkHash: Buffer, at: Date): Promise<InvitationEntry | undefined> {
  const found = await tx.query<InvitationRow>(
    "SELECT l.invited_company_id, l.invitation_id, l.email, access.current_person_id() AS person_id FROM access.invitation_by_token($1, $2) AS l",
    [linkHash, at],
  );
  const [row] = found.rows;
  return row === undefined ? undefined : new InvitationEntry(MEMBERSHIP_TOKEN, row, tx);
}

/** What the lookup of a compatible access token gives of its service account (access.compatible_access_token_by_token): a person's token names none. */
export interface ServiceAccountRow {
  readonly kind: string;
  readonly consent_company_id: string;
  readonly service_account_id: string | null;
  readonly account_number: number | null;
  readonly compatible_client_id: string;
}

/**
 * The company a service account's request works in, as its principal holds
 * it: the account, its client's row, and the permissions that its token's
 * scopes give, each once and in order, in a list that never changes. It
 * names no person, no membership, no admin level and no program, so a
 * handler that needs one of them never takes it for a CompanyAccess. Made
 * only from a ServiceAccountEntry. A transaction in a company takes it for
 * its account alone, through its client (db/database.ts).
 */
export class ServiceAccess {
  readonly companyId: string;
  /** The service account: the actor of its transactions. */
  readonly serviceAccountId: string;
  /** The row of the account's client: the via of its transactions. */
  readonly compatibleClientId: string;
  readonly permissions: readonly string[];

  constructor(token: symbol, entry: ServiceAccountEntry, permissions: Iterable<string>) {
    if (token !== MEMBERSHIP_TOKEN) {
      throw new Error("Only modules/memberships/resolve.ts makes a ServiceAccess, from a service account's entry.");
    }
    this.companyId = entry.companyId;
    this.serviceAccountId = entry.serviceAccountId;
    this.compatibleClientId = entry.compatibleClientId;
    this.permissions = Object.freeze([...new Set(permissions)].sort());
    Object.freeze(this);
  }
}

/**
 * A service account of a compatible client, as a live access token of it
 * named it in one transaction: the account, its number, its client's row and
 * its one company. The token is the credential, and the lookup that found it
 * enters the company with this, as the account (db/database.ts).
 */
export class ServiceAccountEntry {
  readonly serviceAccountId: string;
  /** The account's number, from the same sequence as the users' numbers. */
  readonly number: number;
  readonly companyId: string;
  /** The row of the account's client. */
  readonly compatibleClientId: string;
  /** The transaction the token was read in. */
  readonly #transaction: Queryable;

  constructor(token: symbol, row: ServiceAccountRow, transaction: Queryable) {
    if (token !== MEMBERSHIP_TOKEN) {
      throw new Error("Only modules/memberships/resolve.ts makes a ServiceAccountEntry, from a live access token of a service account that the database gave.");
    }
    if (row.kind !== "serviceAccount" || row.service_account_id === null || row.account_number === null) {
      throw new Error("The access token is no service account's.");
    }
    this.serviceAccountId = row.service_account_id;
    this.number = row.account_number;
    this.companyId = row.consent_company_id;
    this.compatibleClientId = row.compatible_client_id;
    this.#transaction = transaction;
    Object.freeze(this);
  }

  /** The company access of the account, with the permissions that its token's scopes give. */
  access(permissions: Iterable<string>): ServiceAccess {
    return new ServiceAccess(MEMBERSHIP_TOKEN, this, permissions);
  }

  /** Whether the database gave the token in `transaction`. */
  resolvedIn(transaction: Queryable): boolean {
    return this.#transaction === transaction;
  }
}

/**
 * The entry of a service account, from the row that the database gave in
 * `tx` for a live access token of it. Only the lookup of a compatible access
 * token calls it (auth/compatible-token.ts; scripts/guards/membership.ts
 * holds that), with that row and no other. A person's token throws.
 */
export function serviceAccountEntry(tx: Queryable, row: ServiceAccountRow): ServiceAccountEntry {
  return new ServiceAccountEntry(MEMBERSHIP_TOKEN, row, tx);
}

/**
 * The transaction's person's active membership in `companyId`, or undefined
 * when the person has none there: the same for a company that does not
 * exist, for a person with no active identity, and with no person set.
 */
export async function resolveActive(tx: Queryable, companyId: string): Promise<ResolvedMembership | undefined> {
  const found = await tx.query<MembershipRow>(membershipQuery("$1"), [companyId]);
  if (found.rows.length > 1) {
    throw new Error(`The one membership function gave ${String(found.rows.length)} memberships in one company.`);
  }
  const [row] = found.rows;
  return row === undefined ? undefined : new ResolvedMembership(MEMBERSHIP_TOKEN, row, tx);
}

/** The transaction's person's active memberships in every company, by the company's name: the company lists. */
export async function activeMemberships(tx: Queryable): Promise<readonly ResolvedMembership[]> {
  const found = await tx.query<MembershipRow>(membershipQuery(""));
  return found.rows.map((row) => new ResolvedMembership(MEMBERSHIP_TOKEN, row, tx));
}

/** What a page of the person's companies asks for: a part of the name or the organisation number, where the page starts, and its length. */
export interface MembershipPageRequest {
  /** A part of the company's name, in any letter case, or of its organisation number, with or without the hyphen. */
  readonly query?: string;
  /** This company alone: a token works in its one company, so its list holds that company and no other. */
  readonly only?: string;
  /** The sort key of the last company of the page before: its name and its id. */
  readonly after?: readonly string[];
  readonly limit: number;
}

/** A page of the person's active memberships, the sort key of its last one while more follow, and how many the whole list holds. */
export interface MembershipPage {
  readonly memberships: readonly ResolvedMembership[];
  /** The last company's name and id, while more follow. */
  readonly next?: readonly string[];
  readonly total: number;
}

/**
 * The condition of the companies that a query keeps: $1 is the query, or
 * NULL for every company. A part of the name, in any letter case; or a part
 * of the organisation number, with or without the hyphen: the query's digits
 * in the number's, when the query holds digits and nothing else but hyphens.
 */
const KEPT = `($1::text IS NULL OR strpos(lower(m.company_name), lower($1)) > 0
  OR (translate($1, '-', '') ~ '^[0-9]+$' AND strpos(translate(m.organization_number, '-', ''), translate($1, '-', '')) > 0))`;

/**
 * A page of the transaction's person's active memberships, by the company's
 * name and then its id, as the one function orders them: at most `limit`
 * after the sort key `after`, of the companies that `query` keeps, in every
 * company or in `only` alone. It reads one more to tell whether more follow,
 * and the total in the same transaction.
 */
export async function activeMembershipPage(tx: Queryable, request: MembershipPageRequest): Promise<MembershipPage> {
  const [afterName, afterId] = request.after ?? [];
  const only = request.only ?? null;
  const found = await tx.query<MembershipRow>(
    `${membershipQuery("$5::uuid")} WHERE ${KEPT} AND ($2::text IS NULL OR (m.company_name, m.company_id) > ($2, $3::uuid))
     ORDER BY m.company_name, m.company_id LIMIT $4`,
    [request.query ?? null, afterName ?? null, afterId ?? null, request.limit + 1, only],
  );
  const counted = await tx.query<{ total: string }>(`SELECT count(*) AS total FROM access.active_membership($2::uuid) AS m WHERE ${KEPT}`, [
    request.query ?? null,
    only,
  ]);
  const memberships = found.rows.slice(0, request.limit).map((row) => new ResolvedMembership(MEMBERSHIP_TOKEN, row, tx));
  // While more follow, the page is full, and its last row is the next page's start.
  const last = found.rows.length > request.limit ? found.rows[request.limit - 1] : undefined;
  // A count gives one row.
  const total = Number((counted.rows as [{ readonly total: string }])[0].total);
  return last === undefined ? { memberships, total } : { memberships, next: [last.company_name, last.company_id], total };
}
