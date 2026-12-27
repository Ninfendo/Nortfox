// SPDX-License-Identifier: AGPL-3.0-only

// F6 and R1 (issue 12, "Done when"), generated from the registry: every
// operation that needs a permission is called by every member below, by
// REST and by MCP. Each member who lacks the operation's permission is
// refused with 403 permission-missing, which names that permission, and the
// call changes nothing. Each member who holds it passes the check: a read
// answers, and a write, sent with one field too many, gets past the
// permission to the check of its input, which refuses it, so nothing
// changes.
//
// The operations: every operation of the registry whose permission is one
// of the contract's, and one test-only read for each permission of the
// catalogue (test/rights.ts), since no operation of slice 2c needs a
// catalogue permission yet. Each later part's operations come in by
// themselves; the first test pins the list, so a change shows.
//
// The members, each a real member of one company, made through the
// operations, never built by hand:
//
// - the six roles of "Roles, admin levels, programs and permissions": the
//   owner, who made the company with createCompany; the admin, an invited
//   member made system administrator with updateUser; and the bookkeeper,
//   the approver, the viewer and the auditor, invited members given their
//   program with assignProgram and Full behörighet;
// - R1's smallest sets: for each permission of the catalogue, an invited
//   member who holds it alone, or with its group's view permission where the
//   view rule asks for it, granted with assignProgram in the first program
//   whose set holds it; a plain member, who holds a member's own; and a
//   program administrator, appointed with updateUser, who holds a program
//   administrator's. The system administrator's are the owner's and the
//   admin's, above.
//
// What each member holds is written here from the issue's words, and getMe
// must give exactly that before the calls. Each member's session chooses the
// company after its grants, so it holds them.
//
// The MCP calls carry a real MCP token of the member, from an MCP client's
// login through the person's step, with every scope. A token is refused an
// operation that needs a browser session before its permission is read
// (api/operation.ts, authorize), so the tools of createApiToken, createClient
// and rotateClientSecret answer every member 403 session-required.

import {
  CATALOGUE_PERMISSIONS,
  PERMISSIONS,
  PROGRAMS,
  REGISTRY,
  fullPermissions,
  programPermissions,
  viewPermissionOf,
  type CataloguePermissionKey,
  type Me,
  type Operation,
  type Program,
} from "@nortfox/contract";
import type { Client as McpClient } from "@modelcontextprotocol/client";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, callTool, mcpClient, problemIn, type AppPool } from "../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../test/database.ts";
import { OPERATION_ARGUMENTS, restRequestOf, type ArgumentsFixture } from "../../test/operation-arguments.ts";
import { rightCheck, withRightChecks } from "../../test/rights.ts";
import {
  TEST_ORIGIN,
  cookieHeader,
  expectNoSecretsAtRestFromSignInApps,
  getAs,
  jsonOf,
  signInApp,
  testClock,
  type SignInApp,
  type TestIdentity,
} from "../../test/sign-in.ts";
import { approveThroughStep, expectNoTokensButIssuedFromSignInApps, mcpLogin } from "../../test/oauth.ts";
import { makeClient } from "../../test/clients.ts";
import { makeApiToken } from "../../test/tokens.ts";
import { apiCompany, calls, invite, newMember, sessionIn, type ApiCompany, type TestMember } from "../../test/users.ts";

/** Every permission of the catalogue, in its order. */
const CATALOGUE: readonly CataloguePermissionKey[] = CATALOGUE_PERMISSIONS.map((permission) => permission.key);

/** The test-only read of each permission of the catalogue. */
const RIGHT_CHECKS: readonly Operation[] = CATALOGUE.map((permission) => rightCheck(permission).operation);

/** Every operation of the registry that needs a permission in a company, then the test-only reads. */
const OPERATIONS: readonly Operation[] = [
  ...REGISTRY.filter((operation) => Object.hasOwn(PERMISSIONS, operation["x-nortfox"].permission)),
  ...RIGHT_CHECKS,
];

/** What every active member holds (issue 12, "Roles, admin levels, programs and permissions" 2; "API tokens" 3; OAuth for MCP clients 7): they read the company, and run their own API tokens and consents. */
const MEMBER = ["company:read", "tokens:own", "consents:own"];

/** What a system administrator holds, the owner and the admin alike: a member's own, the company's details, its users and their programs, every API token and consent of the company, and its clients of the compatible API. */
const SYSTEM_ADMINISTRATOR = [...MEMBER, "company:update", "users:read", "users:admin", "programs:grant", "tokens:all", "consents:all", "clients:admin"];

/**
 * The permissions that no operation needs: each widens what an operation
 * gives. tokens:all lets listApiTokens and revokeApiToken, which need
 * tokens:own, reach every token of the company, not only the actor's own,
 * and consents:all lets listConsents and revokeConsent, which need
 * consents:own, reach every consent of the company
 * (modules/tokens/own-and-all.db.test.ts).
 */
const WIDENING = ["tokens:all", "consents:all"];

/** What a program administrator holds: a member's own, and the users and the grants of their programs. */
const PROGRAM_ADMINISTRATOR = [...MEMBER, "users:read", "programs:grant"];

/** How a member comes to hold their permissions, through the operations. */
type Making =
  | { readonly kind: "owner" }
  | { readonly kind: "admin" }
  | { readonly kind: "member" }
  | { readonly kind: "program-administrator"; readonly program: Program }
  | { readonly kind: "full"; readonly program: Program }
  | { readonly kind: "rights"; readonly program: Program; readonly permissions: readonly CataloguePermissionKey[] };

/** A member of the test: what it is called, how it is made, and every permission it holds. */
interface Holder {
  readonly name: string;
  readonly making: Making;
  readonly holds: readonly string[];
}

/** The plan's six roles (issue 12, "Roles, admin levels, programs and permissions" 1). */
const SIX_ROLES: readonly Holder[] = [
  { name: "the owner", making: { kind: "owner" }, holds: SYSTEM_ADMINISTRATOR },
  { name: "the admin", making: { kind: "admin" }, holds: SYSTEM_ADMINISTRATOR },
  { name: "the bookkeeper", making: { kind: "full", program: "bookkeeping" }, holds: [...MEMBER, ...fullPermissions("bookkeeping")] },
  { name: "the approver", making: { kind: "full", program: "approval-read" }, holds: [...MEMBER, ...fullPermissions("approval-read")] },
  { name: "the viewer", making: { kind: "full", program: "read" }, holds: [...MEMBER, ...fullPermissions("read")] },
  { name: "the auditor", making: { kind: "full", program: "auditor" }, holds: [...MEMBER, ...fullPermissions("auditor")] },
];

/** The first program whose set holds `permission`. */
function firstProgramOf(permission: CataloguePermissionKey): Program {
  const program = PROGRAMS.find((candidate) => programPermissions(candidate).includes(permission));
  if (program === undefined) {
    throw new Error(`No program holds ${permission}.`);
  }
  return program;
}

/** The smallest set a real member can hold with `permission`: it alone, or with its group's view permission where the view rule asks for it. */
function smallestSet(permission: CataloguePermissionKey): readonly CataloguePermissionKey[] {
  const view = viewPermissionOf(permission);
  return view === null || view === permission ? [permission] : [view, permission];
}

/** R1's members: one for each smallest set of the catalogue, a plain member and a program administrator. */
const SMALLEST_SETS: readonly Holder[] = [
  ...CATALOGUE.map((permission): Holder => {
    const set = smallestSet(permission);
    return {
      name: set.length === 1 ? `a member who holds ${permission} alone` : `a member who holds ${permission} with ${set[0] ?? ""}`,
      making: { kind: "rights", program: firstProgramOf(permission), permissions: set },
      holds: [...MEMBER, ...set],
    };
  }),
  { name: "a plain member", making: { kind: "member" }, holds: MEMBER },
  { name: "a program administrator", making: { kind: "program-administrator", program: "bookkeeping" }, holds: PROGRAM_ADMINISTRATOR },
];

/** The answer of an operation to an actor who lacks its permission. */
function permissionMissing(permission: string): Record<string, unknown> {
  return {
    type: "about:blank",
    title: "Forbidden",
    status: 403,
    detail: `Aktören saknar behörigheten ${permission}, som den här åtgärden kräver.`,
    code: "permission-missing",
    permission,
  };
}

/** The answer of an operation that needs a browser session to a token. */
const SESSION_REQUIRED: Record<string, unknown> = {
  type: "about:blank",
  title: "Forbidden",
  status: 403,
  detail: "Åtgärden kräver en webbläsarsession, och begäran kom med en token. Logga in med en webbläsare för att anropa den.",
  code: "session-required",
};

/**
 * The answer of an operation to a holder whose input has one field too many,
 * /probe: by REST a query parameter the operation does not declare, and by
 * MCP an argument it does not take.
 */
function probeRefused(code: "unknown-parameter" | "unknown-field"): Record<string, unknown> {
  return {
    status: 400,
    code: "invalid-request",
    errors: expect.arrayContaining([expect.objectContaining({ code, pointer: "/probe" })]) as unknown,
  };
}

/**
 * How many operations a case calls at the same time: one for each connection
 * of the server's pool. A call takes 5 to 20 ms of this process's time, and
 * on a loaded machine up to 320 ms in all, nearly all of it waiting for the
 * database. One after the other, a case's 176 calls ran past its 60 seconds
 * (#223).
 */
const AT_ONCE = 4;

describe("every operation and every role", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the check that nothing changed. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let company: ApiCompany;
  /** The members that the operations' arguments name: one with no program, one with Läs, and one invited; and a token of the owner. */
  let target: TestMember;
  let reader: TestMember;
  let invited: string;
  let ownersToken: string;
  let ownersConsent: string;
  let ownersClient: string;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, AT_ONCE);
    // The database stamps an invitation's time with its own clock, so the server's starts at the same time.
    server = signInApp(pool.database, { clock: testClock(new Date()), options: withRightChecks(CATALOGUE) });
    company = await apiCompany(server, { app, owner });
    target = await newMember(server, { app, owner }, company);
    reader = await newMember(server, { app, owner }, company);
    await jsonOf(await calls.assignProgram(server, company.session, reader.id, "read", { full: true }));
    invited = (await invite(server, company.session, "tove.ny@example.com", "Tove Ny")).id;
    ownersToken = (await makeApiToken(server, company.session, { name: "Bokföringsexport", scopes: ["companyinformation"] })).id;
    await approveThroughStep(server, company.session, company.id);
    const [consent] = (await jsonOf<{ items: { id: string }[] }>(await getAs(server, company.session, "/v1/consents"))).items;
    ownersConsent = consent?.id ?? "";
    ownersClient = (await makeClient(server, company.session)).clientId;
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** The arguments' fixture: the members above, in the one company. */
  const fixture: ArgumentsFixture = {
    setupToken: () => Promise.reject(new Error("No operation with a permission takes a setup link.")),
    person: () => Promise.reject(new Error("No operation with a permission takes a new person.")),
    challenge: () => Promise.reject(new Error("No operation with a permission takes a login challenge.")),
    companyOf: () => Promise.resolve(company.id),
    memberOf: (_person, program) => Promise.resolve(program === undefined ? target.id : reader.id),
    invitedOf: () => Promise.resolve(invited),
    invitationToken: () => Promise.reject(new Error("No operation with a permission takes an invitation's link.")),
    joinedCompanyOf: () => Promise.reject(new Error("No operation with a permission takes another company.")),
    tokenOf: () => Promise.resolve(ownersToken),
    authorizationRequest: () => Promise.reject(new Error("No operation with a permission takes an authorization request.")),
    clientOf: () => Promise.resolve(ownersClient),
    consentOf: () => Promise.resolve(ownersConsent),
    emailCodeOf: () => Promise.reject(new Error("No operation with a permission takes the code of a new e-mail address.")),
    totpCodeOf: () => Promise.reject(new Error("No operation with a permission takes a code of a new TOTP secret.")),
    resetToken: () => Promise.reject(new Error("No operation with a permission takes a password reset link.")),
    recoveryCode: () => Promise.reject(new Error("No operation with a permission takes a recovery code.")),
    bankIdLogin: () => Promise.reject(new Error("No operation with a permission takes a BankID login order.")),
    bankIdFirstLogin: () => Promise.reject(new Error("No operation with a permission takes the first BankID login's order.")),
    bankIdSessionOf: () => Promise.reject(new Error("No operation with a permission takes a session from a BankID login.")),
    bankIdVerificationOf: () => Promise.reject(new Error("No operation with a permission takes a BankID verification order.")),
    oidcLogin: () => Promise.reject(new Error("No operation with a permission takes an OIDC sign-in.")),
    oidcLinkOf: () => Promise.reject(new Error("No operation with a permission takes an OIDC link.")),
    oidcLinkedOf: () => Promise.reject(new Error("No operation with a permission takes an OIDC link.")),
  };

  /** Arguments of `operation` that succeed for a holder: the test-only reads take none. */
  async function argumentsOf(operation: Operation, person: TestIdentity): Promise<Readonly<Record<string, unknown>>> {
    const of = OPERATION_ARGUMENTS[operation.operationId];
    return of === undefined ? {} : of(fixture, person);
  }

  /** What the company holds that an operation of the registry writes: a refused call leaves it as it was. */
  async function companyRows(): Promise<string> {
    const found = await superuser.query<{ rows: string }>(
      `SELECT pg_catalog.jsonb_build_array(
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.company_id) FROM ledger.companies AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.memberships AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.contact_company_id, t.membership_id) FROM access.membership_contacts AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.program_grants AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.program_admins AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.invitations AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.invitation_links AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.events AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.api_tokens AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.consents AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.compatible_clients AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.compatible_client_secrets AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.compatible_requests AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.compatible_codes AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.compatible_access_tokens AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.compatible_refresh_tokens AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.idempotency_keys AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM ledger.idempotency_keys AS t),
         (SELECT pg_catalog.count(*) FROM audit.history)
       )::text AS rows`,
    );
    return found.rows[0]?.rows ?? "";
  }

  /** Makes the member of `making` through the operations, with the owner's session, and gives the person. */
  async function make(making: Making): Promise<TestIdentity> {
    if (making.kind === "owner") {
      return company.creator;
    }
    const member = await newMember(server, { app, owner }, company);
    switch (making.kind) {
      case "admin":
        await jsonOf(await calls.updateUser(server, company.session, member.id, { adminLevel: "admin" }));
        break;
      case "program-administrator":
        await jsonOf(await calls.updateUser(server, company.session, member.id, { programsAdministered: [{ program: making.program }] }));
        break;
      case "full":
        await jsonOf(await calls.assignProgram(server, company.session, member.id, making.program, { full: true }));
        break;
      case "rights":
        await jsonOf(await calls.assignProgram(server, company.session, member.id, making.program, { permissions: making.permissions }));
        break;
      case "member":
        break;
    }
    return member.person;
  }

  /** Calls `operation` by REST with the session's cookie, as the web app does, and with ?probe=1 when `probe` says so. */
  function callByRest(operation: Operation, args: Readonly<Record<string, unknown>>, session: string, probe: boolean): Promise<Response> {
    const { path, init } = restRequestOf(operation, args);
    const sent = probe ? `${path}${path.includes("?") ? "&" : "?"}probe=1` : path;
    return server.send(sent, { ...init, headers: { ...(init.headers as Record<string, string>), origin: TEST_ORIGIN, ...cookieHeader({ session }) } });
  }

  /**
   * Makes the holder, checks that getMe gives exactly what it holds, and calls
   * every operation by REST and by MCP: refused where it lacks the
   * permission, past the check where it holds it, and nothing changes. By
   * MCP a token is refused an operation that needs a browser session first.
   */
  async function runFor(holder: Holder): Promise<void> {
    const person = await make(holder.making);
    const session = await sessionIn(server, person, company.id);
    const me = await jsonOf<Me>(await getAs(server, session, "/v1/me"));
    expect(me.permissions, `getMe of ${holder.name}`).toEqual([...new Set(holder.holds)].sort());
    const { tokens } = await mcpLogin(server, session, company.id);
    const before = await companyRows();
    const client: McpClient = await mcpClient(server.app, { token: tokens.access_token });
    /** Calls `operation` by REST and then by MCP, and checks both answers. */
    const callAsHolder = async (operation: Operation): Promise<void> => {
      const id = operation.operationId;
      const { permission, scope, writes } = operation["x-nortfox"];
      const args = await argumentsOf(operation, person);
      if (!holder.holds.includes(permission)) {
        const rest = await callByRest(operation, args, session, false);
        expect(rest.status, `${id} by REST for ${holder.name}`).toBe(403);
        expect(await problemIn(rest), `${id} by REST for ${holder.name}`).toEqual(permissionMissing(permission));
        const refusal = scope === null ? SESSION_REQUIRED : permissionMissing(permission);
        expect(await callTool(client, id, args), `${id} by MCP for ${holder.name}`).toEqual({ isError: true, structured: refusal });
      } else if (writes) {
        const rest = await callByRest(operation, args, session, true);
        expect(await problemIn(rest), `${id} by REST for ${holder.name}`).toMatchObject(probeRefused("unknown-parameter"));
        const tool = await callTool(client, id, { ...args, probe: 1 });
        expect(tool.isError, `${id} by MCP for ${holder.name}`).toBe(true);
        expect(tool.structured, `${id} by MCP for ${holder.name}`).toMatchObject(scope === null ? SESSION_REQUIRED : probeRefused("unknown-field"));
      } else {
        const rest = await callByRest(operation, args, session, false);
        expect(rest.status, `${id} by REST for ${holder.name}: ${await rest.clone().text()}`).toBe(200);
        const tool = await callTool(client, id, args);
        expect(tool.isError, `${id} by MCP for ${holder.name}: ${JSON.stringify(tool.structured)}`).toBe(false);
        if (RIGHT_CHECKS.includes(operation)) {
          expect(await rest.json()).toEqual({ permission });
          expect(tool.structured).toEqual({ permission });
        }
      }
    };
    try {
      // Each of the walks takes the next operation when it is done with one, so together they call each operation once.
      const operations = OPERATIONS.values();
      await Promise.all(
        Array.from({ length: AT_ONCE }, async () => {
          for (const operation of operations) {
            await callAsHolder(operation);
          }
        }),
      );
    } finally {
      await client.close();
    }
    expect(await companyRows(), `the company after the calls of ${holder.name}`).toBe(before);
  }

  it("covers every operation with a permission, and each permission but a member's own is held by some member and lacked by another", () => {
    expect(OPERATIONS.slice(0, OPERATIONS.length - RIGHT_CHECKS.length).map((operation) => operation.operationId)).toEqual([
      "getCompany",
      "updateCompany",
      "listUsers",
      "getUser",
      "updateUser",
      "removeUser",
      "assignProgram",
      "removeProgram",
      "moveProgram",
      "updateUserRights",
      "inviteUser",
      "resendInvitation",
      "disconnectUserIdentity",
      "createApiToken",
      "listApiTokens",
      "revokeApiToken",
      "listConsents",
      "revokeConsent",
      "createClient",
      "listClients",
      "getClient",
      "updateClient",
      "rotateClientSecret",
      "deleteClient",
    ]);
    expect(RIGHT_CHECKS).toHaveLength(64);
    const holders = [...SIX_ROLES, ...SMALLEST_SETS];
    expect(holders).toHaveLength(6 + 64 + 2);
    for (const operation of OPERATIONS) {
      const { permission } = operation["x-nortfox"];
      expect(
        holders.some((holder) => holder.holds.includes(permission)),
        `${permission} is held by a member`,
      ).toBe(true);
      // Every active member reads the company, so no member lacks company:read.
      expect(
        holders.some((holder) => !holder.holds.includes(permission)),
        `${permission} is lacked by a member`,
      ).toBe(!MEMBER.includes(permission));
    }
    expect(holders.every((holder) => MEMBER.every((permission) => holder.holds.includes(permission)))).toBe(true);
    // Every permission of the contract is some operation's, but those that widen one.
    expect(Object.keys(PERMISSIONS).filter((permission) => !OPERATIONS.some((operation) => operation["x-nortfox"].permission === permission))).toEqual(WIDENING);
    // A widening permission is held by a member and lacked by another.
    for (const permission of WIDENING) {
      expect(holders.some((holder) => holder.holds.includes(permission))).toBe(true);
      expect(holders.some((holder) => !holder.holds.includes(permission))).toBe(true);
    }
  });

  it("reads R1's smallest sets from the view rule: alone where it can be, with its group's view permission where it must be", () => {
    expect(smallestSet("vouchers.view")).toEqual(["vouchers.view"]);
    expect(smallestSet("vouchers.book")).toEqual(["vouchers.view", "vouchers.book"]);
    expect(smallestSet("vouchers.approve-own-series")).toEqual(["vouchers.view", "vouchers.approve-own-series"]);
    expect(smallestSet("supplier-invoices.void")).toEqual(["supplier-invoices.view", "supplier-invoices.void"]);
    expect(smallestSet("reports.vat")).toEqual(["reports.vat"]);
    expect(smallestSet("register.anonymise-fiscal-year")).toEqual(["register.anonymise-fiscal-year"]);
    expect(SMALLEST_SETS.filter((holder) => holder.making.kind === "rights").map((holder) => holder.making)).toContainEqual({
      kind: "rights",
      program: "approval-read",
      permissions: ["reports.supplier-ledger"],
    });
  });

  describe("runs for the six roles", () => {
    it.each(SIX_ROLES.map((holder) => [holder.name, holder] as const))(
      "every operation refuses %s where it lacks the permission, by REST and by MCP, naming the permission",
      async (_name, holder) => {
        await runFor(holder);
      },
    );
  });

  describe("runs for each smallest set of one permission: alone where it can be, with its group's view permission where it must be", () => {
    it.each(SMALLEST_SETS.map((holder) => [holder.name, holder] as const))(
      "every operation refuses %s where the member lacks the permission, by REST and by MCP, naming the permission",
      async (_name, holder) => {
        await runFor(holder);
      },
    );
  });

  it("leaves no token in an answer but the code of the owner's consent, and no secret at rest", async () => {
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
