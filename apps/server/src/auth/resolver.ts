// SPDX-License-Identifier: AGPL-3.0-only

// The server's resolver (docs/decisions/0008-authentication.md): it reads the
// request's credential from its headers, never its body, and gives the
// principal, or nothing when the request names no actor.
//
// - On /v1, a request with a bearer token is a program's, and it ignores the
//   cookie: the token must be an API token, which names its person, an
//   integration, in its one company (auth/api-token.ts). Any other bearer
//   token names no actor. Without one, the session cookie: exactly one
//   __Host-nortfox-session in the form NortFox writes, holding a session's
//   token.
// - On /mcp, never the cookie and never an API token (open point 7): only a
//   bearer token that is an MCP client's access token, which names its
//   consent's person, an integration through the client, in the consent's
//   company (auth/mcp-token.ts). Any other value names no actor there.
// - On the compatible API, /3, never the cookie either: only a bearer token
//   that is a compatible access token, which names its consent's person, or
//   its consent's service account, an integration through the client, in
//   the consent's company (auth/compatible-token.ts). Any other value names
//   no actor there, an API token's and an MCP token's too.
//
// The session is looked up on every request, by its token's hash, in one
// lookup transaction before the request's own (Database.lookup). An ended
// session, or one whose identity is not active, gives nothing. A session
// ends 12 hours after it began. A session that chose a company works in it
// with the membership it chose it with: the lookup acts as the person and
// asks the one membership function (modules/memberships/resolve.ts). When
// the function gives no active membership there, or another one than the
// session's, the session ends with the reason membership. The database
// already ends it when the membership stops being active, so a deactivated,
// removed or departed member's session stays ended. The idle time is the
// membership's, "Utloggning efter inaktivitet", and 120 minutes while the
// session works in no company. A session from a BankID login counts the
// lower of that and 120 minutes, BankID's own limit (the owner's choice E).
// The session holds the idle time it was last
// seen under, and the lower of that and the idle time in force now counts.
// The database lowers it with the membership's, so a lower one holds at
// once; a higher one holds from the session's next request. So a session
// past its idle time never comes back when the idle time is raised. Past it
// the session ends with the reason idle. An ended session gives nothing from
// then on. The permissions are the session's snapshot of when it chose the
// company, less a permission whose grant has ended, and so are the programs
// that a program administrator reaches. A request moves the
// session's last sight on when it is a minute old or more, so a session is
// not written on every request, and also when the idle time in force is not
// the one the session was last seen under, so a raise made elsewhere holds
// from the session's next request.
//
// The lookup reads the session without a lock. When it would write, to end
// the session or to note the request, it locks the session's row and reads
// it again (access.lock_session), asks the one function again, and decides
// again from those. So the requests of one session that write take turns,
// and each writes from what the one before it wrote: of a burst past the
// idle time, one ends the session and every other finds it ended and gives
// nothing; a request that another request moved on, or moved to another
// company, is judged as it is now. A session runs as its user (decision 2).
// The lookup functions give the identity's language with the session
// (migration 0015, issue #126), the language of the request's texts, so the
// lookup runs no query of its own for it, and a session in no company never
// sets its person in the lookup.

import { PROGRAMS, type Operation, type Program, type Session } from "@nortfox/contract";
import type { ContextResolver, PersonPrincipal, SecondStep, SessionCredential, SignInMethod } from "../api/context.ts";
import { operationRightsOf } from "../api/operation.ts";
import { commit, type Database, type LookupQueryable, type Queryable } from "../db/database.ts";
import { apiTokenPrincipal, bearerToken, lookedUpLanguage } from "./api-token.ts";
import { resolveActive, type CompanyAccess } from "../modules/memberships/resolve.ts";
import { compatibleTokenPrincipal } from "./compatible-token.ts";
import { SESSION_COOKIE, readCookie } from "./cookies.ts";
import { mcpTokenPrincipal } from "./mcp-token.ts";
import { carriesBearer } from "./origin.ts";
import { tokenHash, tokenKind } from "./tokens.ts";

/** A session ends this long after it began (ASVS 4.0.3 3.3.2; choice 12). */
export const SESSION_LIFETIME_MS = 12 * 60 * 60 * 1000;

/** An idle time as the contract gives it: one of the five values of "Utloggning efter inaktivitet". */
type IdleTimeout = Session["idleTimeout"];

/** A session with no company ends after this many minutes without a request (choice 2). */
export const NO_COMPANY_IDLE_MINUTES = 120;

/**
 * A session from a BankID login ends after the lower of its membership's idle
 * time and this many minutes without a request: BankID's own limit of two
 * hours (the owner's choice E of 2026-12-01).
 */
export const BANKID_IDLE_MINUTES = 120;

/** The lower of two idle times. */
function lowerIdle(one: IdleTimeout, other: IdleTimeout): IdleTimeout {
  return one < other ? one : other;
}

/** The idle time in force for a session that signed in with `method`, where its membership, or no company, gives `minutes`. */
export function idleInForce(method: SignInMethod, minutes: IdleTimeout): IdleTimeout {
  return method === "bankid" ? lowerIdle(minutes, BANKID_IDLE_MINUTES) : minutes;
}

const MINUTE_MS = 60 * 1000;

/** A request moves the session's last sight on once it is this old. */
export const TOUCH_AFTER_MS = 60 * 1000;

export interface SessionResolverOptions {
  readonly database: Database;
  /** The server's clock. */
  readonly now: () => Date;
}

/**
 * The session's snapshot of the permissions it chose the company with: each
 * permission, and the end of the grant that gives it, or null; and, for a
 * program administrator, each program they administered then, as
 * administers:<program>, with null.
 */
export type PermissionSnapshot = Readonly<Record<string, string | null>>;

/** The start of a snapshot's key that names a program the member administers, not a permission. */
export const ADMINISTERS = "administers:";

/** A live session as access.session_by_token and access.lock_session give it: its company, membership and permissions all three, or none (sessions_company_whole). */
type SessionRow = {
  readonly session_id: string;
  readonly identity_id: string;
  readonly status: string;
  readonly method: SignInMethod;
  readonly second_step: SecondStep | null;
  readonly started_at: Date;
  readonly last_seen_at: Date;
  /** The idle time the session was last seen under. */
  readonly idle_timeout_minutes: IdleTimeout;
  /** The identity's language, which the lookup function gives with the session. */
  readonly language: string;
} & (
  | { readonly current_company_id: null; readonly current_membership_id: null; readonly permissions: null }
  | { readonly current_company_id: string; readonly current_membership_id: string; readonly permissions: PermissionSnapshot }
);

/** The session's token in the request's cookie, or undefined when the request names none. A request with a bearer token never comes here (credentialResolver). */
function sessionToken(request: Request): string | undefined {
  const token = readCookie(request.headers, SESSION_COOKIE);
  return token !== undefined && tokenKind(token) === "session" ? token : undefined;
}

/**
 * The snapshot a session stores of a member's effective permissions when it
 * chooses the company: each permission with the end of what gives it, as an
 * ISO time, or null for no end.
 */
export function permissionSnapshot(effective: ReadonlyMap<string, Date | null>, administered: readonly Program[] = []): PermissionSnapshot {
  return Object.fromEntries([
    ...[...effective].map(([permission, end]) => [permission, end === null ? null : end.toISOString()] as const),
    ...administered.map((program) => [`${ADMINISTERS}${program}`, null] as const),
  ]);
}

/** The permissions of a snapshot that still hold at `at`: each one with no end, or an end after `at`. */
export function livePermissions(snapshot: PermissionSnapshot, at: Date): string[] {
  return Object.entries(snapshot)
    .filter(([permission, end]) => !permission.startsWith(ADMINISTERS) && (end === null || at.getTime() < Date.parse(end)))
    .map(([permission]) => permission);
}

/** The programs a snapshot's member administered when the session chose the company. */
export function administeredPrograms(snapshot: PermissionSnapshot): Program[] {
  const keys = new Set(Object.keys(snapshot));
  return PROGRAMS.filter((program) => keys.has(`${ADMINISTERS}${program}`));
}

/**
 * Notes a request of the session at `at`, under the idle time in force,
 * `idleMinutes`, while the session works with `membershipId`, or in no
 * company when it is null: its last sight moves on, never back, and a
 * session that has chosen another company meanwhile keeps its own.
 */
async function seeSession(tx: Queryable, sessionId: string, at: Date, idleMinutes: number, membershipId: string | null): Promise<void> {
  await tx.query("SELECT access.touch_session($1, $2, $3, $4)", [sessionId, at, idleMinutes, membershipId]);
}

/**
 * Notes the request's own session again, after the request changed the idle
 * time of `membershipId`, so the new idle time, `idleMinutes`, holds from
 * the session's next request: while the session still works with that
 * membership, and so a session that chose another company meanwhile keeps
 * its own. It locks the session's row (access.lock_session) after the
 * membership's, in the order of the trigger that lowers the idle times, and
 * moves the last sight to the later of `at` and the one it reads after the
 * lock. So another request of the session that noted it under the old idle
 * time, at a later time than `at`, before this request's note, does not
 * keep the old idle time: the later sight stays, under the new idle time.
 */
export async function seeOwnSession(tx: Queryable, session: SessionCredential, at: Date, idleMinutes: number, membershipId: string): Promise<void> {
  await tx.query("SELECT access.touch_session(s.session_id, GREATEST(s.last_seen_at, $2), $3, $4) FROM access.lock_session($1) AS s", [
    session.tokenHash,
    at,
    idleMinutes,
    membershipId,
  ]);
}

/** The columns of a session, from either lookup function. */
const SESSION_COLUMNS =
  "session_id, identity_id, status, method, second_step, started_at, last_seen_at, idle_timeout_minutes, current_company_id, current_membership_id, permissions, language";

/** A session read as it is, and one locked until the lookup ends. */
const READ_SESSION = {
  "as-is": `SELECT ${SESSION_COLUMNS} FROM access.session_by_token($1)`,
  locked: `SELECT ${SESSION_COLUMNS} FROM access.lock_session($1)`,
} as const;

/** The live session of the token's hash, read as it is or locked; nothing when it has ended or its identity is not active. */
async function liveSession(tx: Queryable, hash: Buffer, read: keyof typeof READ_SESSION): Promise<SessionRow | undefined> {
  const found = await tx.query<SessionRow>(READ_SESSION[read], [hash]);
  const [session] = found.rows;
  return session?.status === "active" ? session : undefined;
}

/** What the company of a session gives: the company access and the idle time in force, or the end of the session. */
type SessionCompany = { readonly company: CompanyAccess | undefined; readonly idleMinutes: IdleTimeout } | { readonly end: "membership" };

/**
 * The company the session works in, from the one membership function in
 * the lookup, as the session's person; none while it chose none. `actAs`
 * sets the lookup's person, once.
 */
async function sessionCompany(tx: LookupQueryable, session: SessionRow, at: Date, actAs: (personId: string) => Promise<void>): Promise<SessionCompany> {
  if (session.current_company_id === null) {
    return { company: undefined, idleMinutes: NO_COMPANY_IDLE_MINUTES };
  }
  // The function reads the person from the lookup's actor: it gives only the session's person's membership.
  await actAs(session.identity_id);
  const membership = await resolveActive(tx, session.current_company_id);
  if (membership?.membershipId !== session.current_membership_id) {
    return { end: "membership" };
  }
  return { company: membership.access(livePermissions(session.permissions, at), administeredPrograms(session.permissions)), idleMinutes: membership.idleTimeoutMinutes };
}

/**
 * What a request makes of its session: the session's end with its reason, or
 * its company and the idle time in force, whether the request is noted, and
 * the idle time that counts from the request on.
 */
type Verdict =
  | { readonly end: "absolute" | "membership" | "idle" }
  | { readonly company: CompanyAccess | undefined; readonly idleMinutes: IdleTimeout; readonly note: boolean; readonly counted: IdleTimeout };

/** What a request at `at` makes of the session as `session` holds it. */
async function judge(tx: LookupQueryable, session: SessionRow, at: Date, actAs: (personId: string) => Promise<void>): Promise<Verdict> {
  if (at.getTime() >= session.started_at.getTime() + SESSION_LIFETIME_MS) {
    return { end: "absolute" };
  }
  const chosen = await sessionCompany(tx, session, at, actAs);
  if ("end" in chosen) {
    return chosen;
  }
  // The lower of the idle time the session was last seen under and the one in force now.
  const idleMinutes = idleInForce(session.method, chosen.idleMinutes);
  const lower = lowerIdle(session.idle_timeout_minutes, idleMinutes);
  if (at.getTime() >= session.last_seen_at.getTime() + lower * MINUTE_MS) {
    return { end: "idle" };
  }
  // Noted once a minute, and at once when the idle time in force is not the one the session was last seen under, so a raise holds from now.
  const note = at.getTime() - session.last_seen_at.getTime() >= TOUCH_AFTER_MS || idleMinutes !== session.idle_timeout_minutes;
  // The note puts the session under the one in force. A session seen later than this request keeps the one it was seen under (access.touch_session).
  return { ...chosen, idleMinutes, note, counted: at.getTime() < session.last_seen_at.getTime() ? lower : idleMinutes };
}

/** The resolver of the browser's sessions on /v1, for a request without a bearer token. */
function sessionResolver(options: SessionResolverOptions): (request: Request) => Promise<PersonPrincipal | undefined> {
  const { database, now } = options;
  return async (request) => {
    const token = sessionToken(request);
    if (token === undefined) {
      return undefined;
    }
    const at = now();
    const hash = tokenHash(token);
    return database.lookup("rest", async (tx) => {
      let acting = false;
      const actAs = async (personId: string): Promise<void> => {
        if (!acting) {
          acting = true;
          await tx.actAs(personId, "user");
        }
      };
      let session = await liveSession(tx, hash, "as-is");
      if (session === undefined) {
        return commit(undefined);
      }
      let verdict = await judge(tx, session, at, actAs);
      if ("end" in verdict || verdict.note) {
        // A write: on the session's row, locked and read again, and judged again, so another request's write that came first counts.
        session = await liveSession(tx, hash, "locked");
        if (session === undefined) {
          return commit(undefined);
        }
        verdict = await judge(tx, session, at, actAs);
        if ("end" in verdict) {
          await tx.query("SELECT access.end_session($1, $2, $3)", [session.session_id, verdict.end, at]);
          return commit(undefined);
        }
        if (verdict.note) {
          await seeSession(tx, session.session_id, at, verdict.idleMinutes, verdict.company?.membershipId ?? null);
        }
      }
      const principal: PersonPrincipal = {
        personId: session.identity_id,
        actorKind: "user",
        credential: {
          kind: "session",
          sessionId: session.session_id,
          tokenHash: hash,
          method: session.method,
          ...(session.second_step === null ? {} : { secondStep: session.second_step }),
          identifiedAt: session.started_at,
          idleTimeout: verdict.counted,
        },
        ...(verdict.company === undefined ? {} : { company: verdict.company }),
        language: lookedUpLanguage(session.language),
      };
      return commit(principal);
    });
  };
}

export interface CredentialResolverOptions extends SessionResolverOptions {
  /** The operations that the server serves, by which a service account's scopes give its permissions: the contract's registry when it is left out. */
  readonly registry?: readonly Operation[];
}

/**
 * The server's resolver: on /v1, an API token for a request with a bearer
 * token, whose cookie it never reads, and the browser's session for any
 * other; on /mcp, an MCP client's access token, and nothing else; on /3, a
 * compatible access token, and nothing else.
 */
export function credentialResolver(options: CredentialResolverOptions): ContextResolver {
  const sessions = sessionResolver(options);
  const rights = options.registry === undefined ? undefined : operationRightsOf(options.registry);
  return (request, surface) => {
    if (!carriesBearer(request.headers)) {
      // /mcp and /3 never read the cookie: a request there without a bearer token names no actor.
      return surface === "rest" ? sessions(request) : Promise.resolve(undefined);
    }
    const token = bearerToken(request.headers);
    if (token === undefined) {
      return Promise.resolve(undefined);
    }
    switch (surface) {
      case "rest":
        return apiTokenPrincipal(options.database, token, options.now());
      case "mcp":
        return mcpTokenPrincipal(options.database, token, options.now());
      case "compatible":
        return compatibleTokenPrincipal(options.database, token, options.now(), rights);
    }
  };
}
