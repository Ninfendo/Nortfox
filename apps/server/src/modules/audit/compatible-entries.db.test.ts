// SPDX-License-Identifier: AGPL-3.0-only

// The entries of a compatible client's consent in the behandlingshistorik,
// as the acts write them over HTTP (slice 2e, the law's table; plan D45,
// 2.25; L16's half). A person who lets a program in, and everyone who ends
// that access, leaves one entry in the company, Program "Användare"
// (users), headings client-consent-given and client-consent-revoked: about
// the consent's person, by whoever acted, at the consent's own time. So it
// is for the person and a system administrator, in a browser and through a
// token, for a new activation that takes the old one's place, and for a
// removal, a leave and a disconnect. The consent of the program's service
// account in the company leaves the same entries, about the system
// administrator who activated it, but no row in that person's Kontoaktivitet:
// it is the company's. The program's own requests, for tokens and to revoke
// one, leave none. The app changes and deletes none of them.
// modules/clients/history.db.test.ts holds the same rows at the database.
// The people, the company and the programs are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool } from "../../../test/api.ts";
import type { MadeClient } from "../../../test/clients.ts";
import {
  accountTokensOf,
  approveProgram,
  approveServiceAccount,
  exchangeProgramCode,
  expectRevokeAnswer,
  logInProgram,
  logInServiceAccount,
  makeProgram,
  programTokensOf,
  refreshProgram,
  revokeAsProgram,
  serviceAccountOf,
  type ApprovingSession,
} from "../../../test/compatible-login.ts";
import { INSUFFICIENT_PRIVILEGE, expectError, freshDatabase, inTransaction, type TestDatabase } from "../../../test/database.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../test/oauth.ts";
import { expectNoSecretsAtRestFromSignInApps, signInApp, testClock, writeAs, type SignInApp } from "../../../test/sign-in.ts";
import { asToken, makeApiToken } from "../../../test/tokens.ts";
import { apiCompany, calls, newMember, sessionIn, type ApiCompany, type TestMember } from "../../../test/users.ts";

/** An entry of access.events with its history row's actor, kind, via and channel. */
interface Entry {
  readonly company_id: string;
  readonly program: string;
  readonly heading: string;
  readonly subject_id: string;
  readonly details: Record<string, unknown>;
  readonly at_matches: boolean;
  readonly actor_id: string;
  readonly actor_kind: string;
  readonly via_kind: string | null;
  readonly via_id: string | null;
  readonly channel: string;
}

const GIVEN = "client-consent-given";
const REVOKED = "client-consent-revoked";

/** The scopes that a program of these tests is given. */
const SCOPES = ["companyinformation", "profile"];

describe("the entries of a compatible client's consent", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let alfa: ApiCompany;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    // The database's clock ends an invitation, so the server's starts there.
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    alfa = await apiCompany(server, { app, owner });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** The entries of `client`'s consents in every company, in the order they were written, each with its history row and whether its time is the consent's own. */
  async function entriesOf(client: MadeClient): Promise<Entry[]> {
    const found = await superuser.query<Entry>(
      `SELECT e.company_id, e.program, e.heading, e.subject_id, e.details,
         e.at = CASE e.heading WHEN '${GIVEN}' THEN k.approved_at ELSE k.revoked_at END AS at_matches,
         h.actor_id, h.actor_kind, h.via_kind, h.via_id, h.channel
       FROM access.events AS e
       JOIN audit.history AS h ON h.table_name = 'access.events' AND h.row_id = e.id AND h.operation = 'INSERT'
       JOIN access.compatible_consents AS k ON k.id::text = e.details ->> 'consentId'
       WHERE e.details ->> 'clientId' = $1
       ORDER BY h.id`,
      [client.clientId],
    );
    return found.rows;
  }

  /** The id of the live consent of `client`. */
  async function liveConsentOf(client: MadeClient): Promise<string> {
    const found = await superuser.query<{ id: string }>(
      "SELECT k.id FROM access.compatible_consents AS k JOIN access.compatible_clients AS c ON c.id = k.compatible_client_id WHERE c.client_id = $1 AND k.revoked_at IS NULL",
      [client.clientId],
    );
    expect(found.rows).toHaveLength(1);
    return found.rows[0]?.id ?? "";
  }

  /** A new member of Alfa, in a browser of their own. */
  async function newApprover(): Promise<ApprovingSession & { readonly member: TestMember }> {
    const member = await newMember(server, { app, owner }, alfa);
    return { session: await sessionIn(server, member.person, alfa.id), id: alfa.id, member };
  }

  /** An actor of an entry: a person in a browser. */
  const inBrowser = (person: string) => ({ actor_id: person, actor_kind: "user", via_kind: null, via_id: null, channel: "rest" });

  /** What every entry of a consent of `client` that `person` gave holds. */
  const entryOf = (client: MadeClient, person: string, consentId: string) => ({
    company_id: alfa.id,
    program: "users",
    subject_id: person,
    details: { consentId, kind: "user", clientId: client.clientId, clientName: "Orderprogrammet", scopes: SCOPES },
    at_matches: true,
  });

  it("a consent given leaves one, by the person, and the program's own requests leave none (L16)", async () => {
    const program = await makeProgram(server, alfa.session, { name: "Orderprogrammet" });
    const by = await newApprover();
    const code = await approveProgram(server, program, by);
    const consent = await liveConsentOf(program);
    const given = { ...entryOf(program, by.member.person.id, consent), heading: GIVEN, ...inBrowser(by.member.person.id) };
    expect(await entriesOf(program)).toEqual([given]);
    const tokens = await programTokensOf(await exchangeProgramCode(server, program, code));
    const next = await programTokensOf(await refreshProgram(server, program, tokens.refresh_token));
    await expectRevokeAnswer(await revokeAsProgram(server, program, next.refresh_token));
    expect(await entriesOf(program)).toEqual([given]);
  });

  /** What ends a consent: the act, who the entry names, and how. */
  interface Ending {
    readonly program: MadeClient;
    readonly by: ApprovingSession & { readonly member: TestMember };
    readonly consent: string;
  }

  type Actor = Pick<Entry, "actor_id" | "actor_kind" | "via_kind" | "via_id" | "channel">;

  const revoke = (session: string, consent: string): Promise<Response> => writeAs(server, session, "DELETE", `/v1/consents/${consent}`, undefined);

  const ENDINGS: readonly (readonly [string, (ending: Ending) => Promise<Actor>])[] = [
    [
      "a revoke by the person",
      async ({ by, consent }) => {
        expect((await revoke(by.session, consent)).status).toBe(204);
        return inBrowser(by.member.person.id);
      },
    ],
    [
      "a revoke by a system administrator",
      async ({ consent }) => {
        expect((await revoke(alfa.session, consent)).status).toBe(204);
        return inBrowser(alfa.creator.id);
      },
    ],
    [
      "a revoke through the system administrator's API token",
      async ({ consent }) => {
        const made = await makeApiToken(server, alfa.session, { scopes: ["tokens"] });
        expect((await asToken(server, made.token, "DELETE", `/v1/consents/${consent}`)).status).toBe(204);
        return { actor_id: alfa.creator.id, actor_kind: "integration", via_kind: "api-token", via_id: made.id, channel: "rest" };
      },
    ],
    [
      "a removal",
      async ({ by }) => {
        expect((await calls.removeUser(server, alfa.session, by.member.id)).status).toBe(204);
        return inBrowser(alfa.creator.id);
      },
    ],
    [
      "a leave",
      async ({ by }) => {
        expect((await calls.leaveCompany(server, by.session, alfa.id)).status).toBe(204);
        return inBrowser(by.member.person.id);
      },
    ],
    [
      "a disconnect",
      async ({ by }) => {
        expect((await calls.disconnectUserIdentity(server, alfa.session, by.member.id)).status).toBe(200);
        return inBrowser(alfa.creator.id);
      },
    ],
  ];

  it.each(ENDINGS)("%s leaves one about the consent's person, by whoever acted (L16)", async (_how, end) => {
    const program = await makeProgram(server, alfa.session, { name: "Orderprogrammet" });
    const by = await newApprover();
    await logInProgram(server, program, by);
    const consent = await liveConsentOf(program);
    const actor = await end({ program, by, consent });
    const entry = entryOf(program, by.member.person.id, consent);
    expect(await entriesOf(program)).toEqual([
      { ...entry, heading: GIVEN, ...inBrowser(by.member.person.id) },
      { ...entry, heading: REVOKED, ...actor },
    ]);
  });

  it("a new activation leaves two: the old consent revoked, and then the new one given, both by the person", async () => {
    const program = await makeProgram(server, alfa.session, { name: "Orderprogrammet" });
    const by = await newApprover();
    const person = by.member.person.id;
    await logInProgram(server, program, by);
    const first = await liveConsentOf(program);
    await approveProgram(server, program, by, { scope: "profile" });
    const second = await liveConsentOf(program);
    const [old, current] = [entryOf(program, person, first), entryOf(program, person, second)];
    expect(await entriesOf(program)).toEqual([
      { ...old, heading: GIVEN, ...inBrowser(person) },
      { ...old, heading: REVOKED, ...inBrowser(person) },
      { ...current, details: { ...current.details, scopes: ["profile"] }, heading: GIVEN, ...inBrowser(person) },
    ]);
  });

  describe("of its service account", () => {
    /** A new admin of Alfa, in a browser of their own. */
    async function newAdmin(): Promise<ApprovingSession & { readonly member: TestMember }> {
      const member = await newMember(server, { app, owner }, alfa);
      expect((await calls.updateUser(server, alfa.session, member.id, { adminLevel: "admin" })).status).toBe(200);
      return { session: await sessionIn(server, member.person, alfa.id), id: alfa.id, member };
    }

    /** What every entry of the account's consent holds: about the system administrator who activated it. */
    const accountEntry = (client: MadeClient, person: string, consentId: string, scopes: readonly string[] = SCOPES) => {
      const entry = entryOf(client, person, consentId);
      return { ...entry, details: { ...entry.details, kind: "serviceAccount", scopes } };
    };

    /** The rows of `person`'s Kontoaktivitet that are about a consent. */
    async function consentsInActivity(person: string): Promise<unknown[]> {
      return (await superuser.query<Record<string, unknown>>("SELECT kind, details FROM access.account_events WHERE identity_id = $1 AND kind LIKE 'consent-%'", [person])).rows;
    }

    it("an activation leaves one, by the system administrator, beside their sign-in, and the program's own requests leave none (L16)", async () => {
      const program = await makeProgram(server, alfa.session, { name: "Orderprogrammet" });
      const by = await newAdmin();
      const person = by.member.person.id;
      const account = await approveServiceAccount(server, superuser, program, by);
      const given = { ...accountEntry(program, person, account.consent), heading: GIVEN, ...inBrowser(person) };
      expect(await entriesOf(program)).toEqual([given]);
      const signIns = async (): Promise<unknown[]> =>
        (
          await superuser.query<Record<string, unknown>>(
            "SELECT company_id, subject_id, details ->> 'application' AS application, details ->> 'clientName' AS name FROM access.events WHERE heading = 'sign-in' AND details ->> 'clientId' = $1",
            [program.clientId],
          )
        ).rows;
      const signIn = { company_id: alfa.id, subject_id: person, application: "compatible-client", name: "Orderprogrammet" };
      expect(await signIns()).toEqual([signIn]);

      const tokens = await programTokensOf(await exchangeProgramCode(server, program, account.code));
      const next = await programTokensOf(await refreshProgram(server, program, tokens.refresh_token));
      await accountTokensOf(server, program, alfa.row.database_number);
      await expectRevokeAnswer(await revokeAsProgram(server, program, next.refresh_token));
      expect(await entriesOf(program)).toEqual([given]);
      expect(await signIns()).toEqual([signIn]);
      expect(await consentsInActivity(person)).toEqual([]);
    });

    it("a second activation, by another system administrator, leaves two by them: the old consent revoked, about its own activator, and the new one given", async () => {
      const program = await makeProgram(server, alfa.session, { name: "Orderprogrammet" });
      const [first, second] = [await newAdmin(), await newAdmin()];
      const [old, current] = [await logInServiceAccount(server, superuser, program, first), await approveServiceAccount(server, superuser, program, second, ["profile"])];
      const [before, now] = [first.member.person.id, second.member.person.id];
      expect(await entriesOf(program)).toEqual([
        { ...accountEntry(program, before, old.consent), heading: GIVEN, ...inBrowser(before) },
        { ...accountEntry(program, before, old.consent), heading: REVOKED, ...inBrowser(now) },
        { ...accountEntry(program, now, current.consent, ["profile"]), heading: GIVEN, ...inBrowser(now) },
      ]);
      expect([...(await consentsInActivity(before)), ...(await consentsInActivity(now))]).toEqual([]);
    });

    it.each(ENDINGS.filter(([how]) => how.startsWith("a revoke")))("%s leaves one about the activator, by whoever acted (L16)", async (_how, end) => {
      const program = await makeProgram(server, alfa.session, { name: "Orderprogrammet" });
      const by = await newAdmin();
      const person = by.member.person.id;
      const { consent } = await logInServiceAccount(server, superuser, program, by);
      const actor = await end({ program, by, consent });
      const entry = accountEntry(program, person, consent);
      expect(await entriesOf(program)).toEqual([
        { ...entry, heading: GIVEN, ...inBrowser(person) },
        { ...entry, heading: REVOKED, ...actor },
      ]);
      expect(await consentsInActivity(person)).toEqual([]);
    });

    it.each(ENDINGS.filter(([how]) => !how.startsWith("a revoke")))("%s of the activator leaves none, since the account goes on (D26)", async (_how, end) => {
      const program = await makeProgram(server, alfa.session, { name: "Orderprogrammet" });
      const by = await newAdmin();
      const person = by.member.person.id;
      const { consent } = await logInServiceAccount(server, superuser, program, by);
      await end({ program, by, consent });
      expect(await entriesOf(program)).toEqual([{ ...accountEntry(program, person, consent), heading: GIVEN, ...inBrowser(person) }]);
      expect((await serviceAccountOf(superuser, program, alfa.id))?.consent).toBe(consent);
    });
  });

  it("a revoke that finds no live consent leaves none, and the app changes and deletes none", async () => {
    const program = await makeProgram(server, alfa.session, { name: "Orderprogrammet" });
    const by = await newApprover();
    await logInProgram(server, program, by);
    const consent = await liveConsentOf(program);
    expect((await revoke(by.session, consent)).status).toBe(204);
    expect((await revoke(by.session, consent)).status).toBe(422);
    const entries = await entriesOf(program);
    expect(entries.map((entry) => entry.heading)).toEqual([GIVEN, REVOKED]);
    for (const statement of ["UPDATE access.events SET subject_id = NULL WHERE details ->> 'consentId' = $1", "DELETE FROM access.events WHERE details ->> 'consentId' = $1"]) {
      await expectError(
        inTransaction(app, { company: alfa.id, ...alfa.asOwner }, () => app.query(statement, [consent])),
        INSUFFICIENT_PRIVILEGE,
      );
    }
    expect(await entriesOf(program)).toEqual(entries);
  });

  it("leaves no token in an answer that does not give it or in a report, and none in clear in the database", async () => {
    await server.app.afterAnswer.idle();
    expect(server.reports).toEqual([]);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
