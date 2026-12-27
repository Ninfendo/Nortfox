// SPDX-License-Identifier: AGPL-3.0-only

// What resolve.ts makes of the one membership function's answer, with a
// transaction that answers its query (resolve.db.test.ts asks PostgreSQL).
// Only this module makes a membership or a company access: their
// constructors refuse every caller without its token. A company access holds
// its own copy of the permissions, and neither object nor that copy changes. An answer
// that breaks the function's promise is a fault of the server.

import type { QueryResult, QueryResultRow } from "pg";
import { describe, expect, it } from "vitest";
import type { Program } from "@nortfox/contract";
import type { Queryable } from "../../db/database.ts";
import {
  CompanyAccess,
  InvitationEntry,
  LiveMembership,
  ResolvedMembership,
  ServiceAccess,
  ServiceAccountEntry,
  activeMemberships,
  invitationEntry,
  liveForDeletion,
  resolveActive,
  serviceAccountEntry,
  type MembershipRow,
  type ServiceAccountRow,
} from "./resolve.ts";

const COMPANY = "0b7c9d2e-4f61-4a8b-9c3d-2e1f0a9b8c7d";
const PERSON = "6c5b4a39-2817-4f6e-8d5c-4b3a29180f7e";

const ROW: MembershipRow = {
  membership_id: "9e8d7c6b-5a49-4382-a716-05f4e3d2c1b0",
  company_id: COMPANY,
  status: "active",
  admin_level: null,
  idle_timeout_minutes: 60,
  company_name: "Testbolaget Alfa AB",
  organization_number: "556000-0167",
  database_number: 12,
  person_id: PERSON,
};

/** A transaction that answers every query with `rows`, and records what it was asked. */
function answering(rows: readonly MembershipRow[]): Queryable & { readonly asked: { text: string; values: readonly unknown[] | undefined }[] } {
  const asked: { text: string; values: readonly unknown[] | undefined }[] = [];
  return {
    asked,
    query: <Row extends QueryResultRow>(text: string, values?: readonly unknown[]) => {
      asked.push({ text, values });
      return Promise.resolve({ rows } as unknown as QueryResult<Row>);
    },
  };
}

/** An object's own fields, as a plain object. */
function fieldsOf(value: object | undefined): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value ?? {}));
}

/** The membership that resolve.ts makes of `row`. */
async function membershipOf(row: MembershipRow = ROW): Promise<ResolvedMembership> {
  const found = await resolveActive(answering([row]), COMPANY);
  if (found === undefined) {
    throw new Error("The transaction answered a row.");
  }
  return found;
}

describe("resolveActive", () => {
  it("asks the one function about the company, and makes the membership of its row", async () => {
    const tx = answering([ROW]);
    const found = await resolveActive(tx, COMPANY);
    expect(tx.asked).toEqual([
      {
        text: `SELECT m.membership_id, m.company_id, m.status, m.admin_level, m.idle_timeout_minutes, m.company_name, m.organization_number,
  m.database_number, access.current_person_id() AS person_id FROM access.active_membership($1) AS m`,
        values: [COMPANY],
      },
    ]);
    expect(found).toBeInstanceOf(ResolvedMembership);
    expect(fieldsOf(found)).toEqual({
      personId: PERSON,
      membershipId: ROW.membership_id,
      companyId: COMPANY,
      adminLevel: null,
      idleTimeoutMinutes: 60,
      company: { name: "Testbolaget Alfa AB", organizationNumber: "556000-0167", databaseNumber: 12 },
    });
    expect(found?.resolvedIn(tx)).toBe(true);
    expect(found?.resolvedIn(answering([ROW]))).toBe(false);
  });

  it("gives nothing when the function gives no row", async () => {
    expect(await resolveActive(answering([]), COMPANY)).toBeUndefined();
  });

  it.each(["owner", "admin"] as const)("keeps the admin level %s", async (level) => {
    expect((await membershipOf({ ...ROW, admin_level: level })).adminLevel).toBe(level);
  });

  it.each([
    ["two rows for one company", [ROW, ROW], "The one membership function gave 2 memberships in one company."],
    ["an inactive membership", [{ ...ROW, status: "inactive" }], "The one membership function gave a membership that is inactive, not active."],
    ["an unknown admin level", [{ ...ROW, admin_level: "boss" }], "The one membership function gave the unknown admin level boss."],
    ["no person", [{ ...ROW, person_id: null }], "The one membership function gave a membership with no person."],
  ])("throws on %s, which breaks the function's promise", async (_case, rows, message) => {
    await expect(resolveActive(answering(rows), COMPANY)).rejects.toThrow(new Error(message));
  });
});

describe("activeMemberships", () => {
  it("asks the one function about every company, and makes a membership of each row, in its order", async () => {
    const other = { ...ROW, membership_id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", company_id: "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e", company_name: "Testbolaget Beta AB" };
    const tx = answering([ROW, other]);
    const found = await activeMemberships(tx);
    expect(tx.asked.map((asked) => [asked.text.endsWith("FROM access.active_membership() AS m"), asked.values])).toEqual([[true, undefined]]);
    expect(found.map((membership) => [membership.membershipId, membership.company.name, membership.resolvedIn(tx)])).toEqual([
      [ROW.membership_id, "Testbolaget Alfa AB", true],
      [other.membership_id, "Testbolaget Beta AB", true],
    ]);
  });

  it("throws on a row that breaks the function's promise", async () => {
    await expect(activeMemberships(answering([ROW, { ...ROW, status: "invited" }]))).rejects.toThrow(
      new Error("The one membership function gave a membership that is invited, not active."),
    );
  });
});

describe("a company access", () => {
  it("is made from a membership, with the membership's company and admin level and its own copy of the permissions and the programs administered", async () => {
    const membership = await membershipOf({ ...ROW, admin_level: "admin" });
    const given = new Set(["company:read"]);
    const programs = new Set<Program>(["read"]);
    const access = membership.access(given, programs);
    expect(access).toBeInstanceOf(CompanyAccess);
    expect(fieldsOf(access)).toEqual({
      companyId: COMPANY,
      membershipId: ROW.membership_id,
      personId: PERSON,
      adminLevel: "admin",
      permissions: ["company:read"],
      programsAdministered: ["read"],
    });
    given.add("test:write");
    programs.add("auditor");
    expect(access.permissions).toEqual(["company:read"]);
    expect(access.programsAdministered).toEqual(["read"]);
    // Each permission once, in order, and each program once, in the catalogue's order; none by default.
    expect(membership.access(["test:write", "company:read", "test:write"]).permissions).toEqual(["company:read", "test:write"]);
    expect(membership.access([], ["auditor", "bookkeeping", "auditor"]).programsAdministered).toEqual(["bookkeeping", "auditor"]);
    expect(membership.access([]).programsAdministered).toEqual([]);
  });

  it("and the membership never change", async () => {
    const membership = await membershipOf();
    const access = membership.access(["company:read"]);
    expect(Object.isFrozen(membership)).toBe(true);
    expect(Object.isFrozen(membership.company)).toBe(true);
    expect(Object.isFrozen(access)).toBe(true);
    expect(() => {
      (access as { companyId: string }).companyId = "another company";
    }).toThrow(TypeError);
    // Its permissions neither: no cast adds one, so authorize never grants what the session did not get.
    expect(Object.isFrozen(access.permissions)).toBe(true);
    expect(() => {
      (access.permissions as string[]).push("test:write");
    }).toThrow(TypeError);
    expect(access.permissions).toEqual(["company:read"]);
    expect(Object.isFrozen(access.programsAdministered)).toBe(true);
  });
});

describe("the constructors", () => {
  it("refuse every caller but resolve.ts", async () => {
    const membership = await membershipOf();
    expect(() => new ResolvedMembership(Symbol("made by resolve.ts"), ROW, answering([]))).toThrow(
      new Error("Only modules/memberships/resolve.ts makes a ResolvedMembership, from the one membership function's answer."),
    );
    expect(() => new CompanyAccess(Symbol("made by resolve.ts"), membership, ["company:read"], [])).toThrow(
      new Error("Only modules/memberships/resolve.ts makes a CompanyAccess, from a membership that the one membership function gave."),
    );
    expect(() => {
      Reflect.construct(CompanyAccess, [undefined, membership, []]);
    }).toThrow(Error);
  });
});

describe("an invitation's entry", () => {
  const LINK = {
    invited_company_id: COMPANY,
    invitation_id: "3a2b1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d",
    email: "karin.lund@example.com",
    person_id: PERSON,
  };

  /** A transaction that answers every query with `rows`. */
  function links(rows: readonly unknown[]): Queryable {
    return { query: <Row extends QueryResultRow>() => Promise.resolve({ rows } as unknown as QueryResult<Row>) };
  }

  it("is made from a live link, for the transaction's person, and knows the transaction it was read in", async () => {
    const tx = links([LINK]);
    const entry = await invitationEntry(tx, Buffer.alloc(32), new Date("2090-03-15T10:00:00.000Z"));
    expect(entry).toBeInstanceOf(InvitationEntry);
    expect([entry?.personId, entry?.companyId, entry?.invitationId, entry?.email]).toEqual([PERSON, COMPANY, LINK.invitation_id, LINK.email]);
    expect(entry?.resolvedIn(tx)).toBe(true);
    expect(entry?.resolvedIn(links([LINK]))).toBe(false);
    expect(Object.isFrozen(entry)).toBe(true);
  });

  it("is nothing for a link that is not live", async () => {
    expect(await invitationEntry(links([]), Buffer.alloc(32), new Date("2090-03-15T10:00:00.000Z"))).toBeUndefined();
  });

  it("is refused to every caller but resolve.ts, and with no person", async () => {
    expect(() => new InvitationEntry(Symbol("made by resolve.ts"), LINK, links([]))).toThrow(
      new Error("Only modules/memberships/resolve.ts makes an InvitationEntry, from a live invitation link that the database gave."),
    );
    await expect(invitationEntry(links([{ ...LINK, person_id: null }]), Buffer.alloc(32), new Date("2090-03-15T10:00:00.000Z"))).rejects.toThrow(
      "An invitation link is accepted by a person, and the transaction acts as none.",
    );
  });
});

// Issue #14, plan 2.17: a service account of a compatible client has no
// membership. A live access token of it is its way into its one company.
describe("a service account's entry", () => {
  const TOKEN: ServiceAccountRow = {
    kind: "serviceAccount",
    consent_company_id: COMPANY,
    service_account_id: "2c1b0a9f-8e7d-4c6b-9a5f-4e3d2c1b0a9f",
    account_number: 41,
    compatible_client_id: "7f6e5d4c-3b2a-4190-8f7e-6d5c4b3a2918",
  };

  it("is made from the row of its live access token, asks nothing, and knows the transaction it was read in", () => {
    const tx = answering([]);
    const entry = serviceAccountEntry(tx, TOKEN);
    expect(entry).toBeInstanceOf(ServiceAccountEntry);
    expect(fieldsOf(entry)).toEqual({ serviceAccountId: TOKEN.service_account_id, number: 41, companyId: COMPANY, compatibleClientId: TOKEN.compatible_client_id });
    expect([entry.resolvedIn(tx), entry.resolvedIn(answering([]))]).toEqual([true, false]);
    expect(Object.isFrozen(entry)).toBe(true);
    expect(tx.asked).toEqual([]);
  });

  it("gives the account's access: its company, its client and its own copy of the permissions, and no person, no membership and no admin level", () => {
    const given = new Set(["test:write", "company:read"]);
    const access = serviceAccountEntry(answering([]), TOKEN).access(given);
    given.add("users:admin");
    expect(access).toBeInstanceOf(ServiceAccess);
    expect(access).not.toBeInstanceOf(CompanyAccess);
    expect(fieldsOf(access)).toEqual({
      companyId: COMPANY,
      serviceAccountId: TOKEN.service_account_id,
      compatibleClientId: TOKEN.compatible_client_id,
      permissions: ["company:read", "test:write"],
    });
    expect([Object.isFrozen(access), Object.isFrozen(access.permissions)]).toEqual([true, true]);
  });

  it.each([
    ["a person's token", { ...TOKEN, kind: "user", service_account_id: null, account_number: null }],
    ["a person's token that names an account", { ...TOKEN, kind: "user" }],
    ["a row with no account", { ...TOKEN, service_account_id: null }],
    ["a row with no number", { ...TOKEN, account_number: null }],
  ])("throws on %s", (_case, row) => {
    expect(() => serviceAccountEntry(answering([]), row)).toThrow(new Error("The access token is no service account's."));
  });

  it("and its access are refused to every caller but resolve.ts", () => {
    const entry = serviceAccountEntry(answering([]), TOKEN);
    expect(() => new ServiceAccountEntry(Symbol("made by resolve.ts"), TOKEN, answering([]))).toThrow(
      new Error("Only modules/memberships/resolve.ts makes a ServiceAccountEntry, from a live access token of a service account that the database gave."),
    );
    expect(() => new ServiceAccess(Symbol("made by resolve.ts"), entry, ["company:read"])).toThrow(
      new Error("Only modules/memberships/resolve.ts makes a ServiceAccess, from a service account's entry."),
    );
  });
});

describe("a live membership, for the deletion of an identity", () => {
  it("asks the one function for the active and the inactive memberships of every company, or of one, and makes one of each row", async () => {
    const inactive = { ...ROW, status: "inactive", admin_level: "admin", membership_id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d" };
    const tx = answering([ROW, inactive]);
    const found = await liveForDeletion(tx);
    const one = await liveForDeletion(tx, COMPANY);
    expect(tx.asked.map((asked) => [asked.text.slice(asked.text.indexOf("FROM")), asked.values])).toEqual([
      ["FROM access.active_membership(NULL, true) AS m", undefined],
      ["FROM access.active_membership($1::uuid, true) AS m", [COMPANY]],
    ]);
    expect(found.map((live) => [live instanceof LiveMembership, live.membershipId, live.status, live.adminLevel, live.resolvedIn(tx)])).toEqual([
      [true, ROW.membership_id, "active", null, true],
      [true, inactive.membership_id, "inactive", "admin", true],
    ]);
    expect(fieldsOf(one[0])).toEqual({
      personId: PERSON,
      membershipId: ROW.membership_id,
      companyId: COMPANY,
      status: "active",
      adminLevel: null,
      company: { name: "Testbolaget Alfa AB", organizationNumber: "556000-0167", databaseNumber: 12 },
    });
    expect(one[0]?.resolvedIn(answering([ROW]))).toBe(false);
    expect(Object.isFrozen(one[0])).toBe(true);
    expect(Object.isFrozen(one[0]?.company)).toBe(true);
    // It gives no company access: nothing makes a principal of it.
    expect("access" in (one[0] ?? {})).toBe(false);
  });

  it.each([
    ["an invited membership", { ...ROW, status: "invited" }, "The one membership function gave a membership that is invited, neither active nor inactive."],
    ["an unknown admin level", { ...ROW, admin_level: "boss" }, "The one membership function gave the unknown admin level boss."],
    ["no person", { ...ROW, person_id: null }, "The one membership function gave a membership with no person."],
  ])("throws on %s, which breaks the function's promise", async (_case, row, message) => {
    await expect(liveForDeletion(answering([row]))).rejects.toThrow(new Error(message));
  });

  it("is refused to every caller but resolve.ts", () => {
    expect(() => new LiveMembership(Symbol("made by resolve.ts"), ROW, answering([]))).toThrow(
      new Error("Only modules/memberships/resolve.ts makes a LiveMembership, from the one membership function's answer."),
    );
  });
});
