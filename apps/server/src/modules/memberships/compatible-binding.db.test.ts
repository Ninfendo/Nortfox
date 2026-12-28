// SPDX-License-Identifier: AGPL-3.0-only

// A person's consent of a compatible client is bound to the membership that
// gave it (slice 2e, A request through the compatible API 3; plan 2.21, D25,
// D26; L9, P10's half). While the person is not active in the company, every
// token under it is refused, and it works again once they are. A removal, a
// leave and a disconnect revoke the consent, as they revoke an API token and
// an MCP client's consent, so nothing of it comes back with the person: the
// row names who revoked it, one entry in the behandlingshistorik names the
// same actor, and it leaves the list of consents. A service account's
// consent is the company's and stays, and so does a consent of a deleted
// client, which ended with the client and gets no entry of its own. Within
// a live membership a token follows its person's permissions as they are
// now: a call that the role may not make gets check point 15's answer. The
// people, the companies and the programs are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ALL_PERMISSIONS, TEST_REGISTRY, appPool, appPoolHolding, testHandlers, untilAtGate, type AppPool } from "../../../test/api.ts";
import { addCompatibleConsent, addServiceAccount, clientRowIdOf, type MadeClient } from "../../../test/clients.ts";
import {
  PROGRAM_REFUSALS,
  approveProgram,
  exchangeProgramCode,
  expectNamesNobody,
  expectProgramRefused,
  expectReads,
  logInProgram,
  makeProgram,
  programTokensOf,
  readAsProgram,
  refreshProgram,
  type ApprovingSession,
  type ProgramTokens,
} from "../../../test/compatible-login.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { asMember } from "../../../test/memberships.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../test/oauth.ts";
import { rightCheck } from "../../../test/rights.ts";
import { MINUTE, SECOND, expectNoSecretsAtRestFromSignInApps, getAs, jsonOf, signInApp, testClock, writeAs, type SignInApp } from "../../../test/sign-in.ts";
import { apiCompany, calls, invite, joinWith, newMember, sessionIn, type ApiCompany, type TestMember } from "../../../test/users.ts";
import { tokenHash } from "../../auth/tokens.ts";
import { compatibleRoute } from "../compatible-api/route.ts";
import { COMPATIBLE_ROUTES } from "../compatible-api/routes.ts";

const { code: CODE_REFUSED, refreshToken: REFRESH_REFUSED } = PROGRAM_REFUSALS;

/** A test-only read that needs vouchers.view, served on /3 too. */
const VIEW = "vouchers.view";
const view = rightCheck(VIEW);
const VIEW_PATH = "/3/testvouchersview";
const viewRoute = compatibleRoute({
  method: "GET",
  path: VIEW_PATH,
  operation: view.operation,
  query: { names: [], others: "refuse" },
  input: () => ({ query: {}, body: undefined }),
  output: () => ({ TestView: {} }),
});

describe("a compatible client's consent and its membership", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let alfa: ApiCompany;
  /** The program that a test logs in, and one whose code waits. */
  let program: MadeClient;
  let waiting: MadeClient;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    // The database stamps an invitation's time with its own clock, so the server's starts at the same time.
    server = signInApp(pool.database, {
      clock: testClock(new Date()),
      options: {
        registry: [...TEST_REGISTRY, view.operation],
        handlers: [...testHandlers(), view.handler],
        permissions: [...ALL_PERMISSIONS, VIEW],
        compatibleRoutes: [...COMPATIBLE_ROUTES, viewRoute],
      },
    });
    alfa = await apiCompany(server, { app, owner });
    program = await makeProgram(server, alfa.session, { name: "Orderprogrammet", scopes: ["companyinformation", "profile", "bookkeeping"] });
    waiting = await makeProgram(server, alfa.session, { name: "Lönesystemet" });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** A member with a program logged in, whose access token works, and with a code of another program that waits. */
  interface LoggedIn {
    readonly member: TestMember;
    readonly by: ApprovingSession;
    readonly tokens: ProgramTokens;
    readonly code: string;
  }

  async function loggedIn(member?: TestMember): Promise<LoggedIn> {
    const who = member ?? (await newMember(server, { app, owner }, alfa));
    const by = { session: await sessionIn(server, who.person, alfa.id), id: alfa.id };
    const tokens = await logInProgram(server, program, by);
    await expectReads(server, tokens.access_token);
    return { member: who, by, tokens, code: await approveProgram(server, waiting, by) };
  }

  /** Expects every credential of the login refused: the access token on /3, and the refresh token and the code that waits at the token step. */
  async function expectAllRefused({ tokens, code }: Pick<LoggedIn, "tokens" | "code">): Promise<void> {
    await expectNamesNobody(server, tokens.access_token);
    await expectProgramRefused(await refreshProgram(server, program, tokens.refresh_token), REFRESH_REFUSED);
    await expectProgramRefused(await exchangeProgramCode(server, waiting, code), CODE_REFUSED);
  }

  /** A consent as the database keeps it, by its client and its membership. */
  interface KeptConsent {
    readonly id: string;
    readonly client_id: string;
    readonly revoked: boolean;
    readonly revoked_by: string | null;
  }

  async function consentsOf(membership: string): Promise<KeptConsent[]> {
    const found = await superuser.query<KeptConsent>(
      `SELECT k.id, c.client_id, k.revoked_at IS NOT NULL AS revoked, k.revoked_by FROM access.compatible_consents AS k
       JOIN access.compatible_clients AS c ON c.id = k.compatible_client_id WHERE k.membership_id = $1 ORDER BY k.approved_at, k.id`,
      [membership],
    );
    return found.rows;
  }

  /** The entries of revoked consents about `person` in Alfa, each with its consent and its history row's actor. */
  async function revokedEntriesOf(person: string): Promise<{ consent: string; actor_id: string }[]> {
    const found = await superuser.query<{ consent: string; actor_id: string }>(
      `SELECT e.details ->> 'consentId' AS consent, h.actor_id FROM access.events AS e
       JOIN audit.history AS h ON h.table_name = 'access.events' AND h.row_id = e.id AND h.operation = 'INSERT'
       WHERE e.company_id = $1 AND e.subject_id = $2 AND e.heading = 'client-consent-revoked' ORDER BY h.id`,
      [alfa.id, person],
    );
    return found.rows;
  }

  /** The ids of the live consents that the system administrator lists in Alfa. */
  async function listed(): Promise<string[]> {
    return (await jsonOf<{ items: { id: string }[] }>(await getAs(server, alfa.session, "/v1/consents?limit=500"))).items.map((item) => item.id);
  }

  /** How a membership ends, and who ends it. */
  const ENDINGS: readonly (readonly [string, "the system administrator" | "the person", (login: LoggedIn) => Promise<Response>, number])[] = [
    ["a removal", "the system administrator", ({ member }) => calls.removeUser(server, alfa.session, member.id), 204],
    ["a leave", "the person", ({ by }) => calls.leaveCompany(server, by.session, alfa.id), 204],
    ["a disconnect", "the system administrator", ({ member }) => calls.disconnectUserIdentity(server, alfa.session, member.id), 200],
  ];

  /** Invites the person of an ended membership to Alfa again, unless a disconnect did, and accepts as the same person. */
  async function comesBack({ member }: LoggedIn, how: string): Promise<string> {
    if (how === "a disconnect") {
      // It invites the same membership again, by a mail after the answer.
      await server.app.afterAnswer.idle();
      return joinWith(server, member.person, server.mail.invitationTokenTo(member.person.email));
    }
    return joinWith(server, member.person, (await invite(server, alfa.session, member.person.email)).token);
  }

  it.each(ENDINGS)("%s, by %s, revokes the member's consents, so nothing of them works again when the same person comes back", async (how, who, end, status) => {
    const login = await loggedIn();
    const { member } = login;
    expect((await consentsOf(member.id)).map((consent) => consent.revoked)).toEqual([false, false]);
    expect((await end(login)).status).toBe(status);
    await expectAllRefused(login);
    const actor = who === "the person" ? member.person.id : alfa.creator.id;
    const ended = await consentsOf(member.id);
    expect(ended).toEqual([program, waiting].map((client) => ({ id: expect.any(String) as unknown, client_id: client.clientId, revoked: true, revoked_by: actor })));
    // One entry for each, about the person, by whoever ended the membership.
    const entries = await revokedEntriesOf(member.person.id);
    expect(new Set(entries.map((entry) => entry.consent))).toEqual(new Set(ended.map((consent) => consent.id)));
    expect(entries.map((entry) => entry.actor_id)).toEqual([actor, actor]);
    const live = await listed();
    for (const consent of ended) {
      expect(live).not.toContain(consent.id);
    }

    const membership = await comesBack(login, how);
    // A disconnect keeps the membership's row, and the other two end it.
    expect(membership === member.id).toBe(how === "a disconnect");
    await expectAllRefused(login);
    expect((await consentsOf(member.id)).every((consent) => consent.revoked)).toBe(true);
    // The person lets the program in again, with a consent of its own.
    await loggedIn({ person: member.person, id: membership });
    await expectAllRefused(login);
  });

  it.each(ENDINGS)("%s revokes no consent but the member's own in that company", async (_how, _who, end, status) => {
    const other = await loggedIn();
    const login = await loggedIn();
    const { member } = login;
    // The same person's consent in a company of their own.
    const beta = await apiCompany(server, { app, owner }, "Testbolaget Beta AB", member.person);
    const inBeta = await logInProgram(server, program, beta);
    // The company's service account, which this member activated.
    const clientRowId = await clientRowIdOf(superuser, program.clientId);
    const [kept] = (await superuser.query<{ id: string }>("SELECT id FROM access.service_accounts WHERE account_company_id = $1 AND compatible_client_id = $2", [alfa.id, clientRowId])).rows;
    const account = kept ?? (await addServiceAccount(owner, alfa.id, clientRowId));
    const service = await addCompatibleConsent(app, alfa.id, member.id, { actor: member.person.id, kind: "user" }, { clientRowId, kind: "serviceAccount", serviceAccountId: account.id });
    const before = await revokedEntriesOf(member.person.id);
    expect((await end(login)).status).toBe(status);
    await expectAllRefused(login);
    await expectReads(server, other.tokens.access_token);
    await programTokensOf(await refreshProgram(server, program, other.tokens.refresh_token));
    await programTokensOf(await exchangeProgramCode(server, waiting, other.code));
    await expectReads(server, inBeta.access_token);
    await programTokensOf(await refreshProgram(server, program, inBeta.refresh_token));
    expect(await listed()).toContain(service.id);
    expect((await revokedEntriesOf(member.person.id)).slice(before.length).map((entry) => entry.consent)).not.toContain(service.id);
  });

  it.each(ENDINGS)("%s leaves a consent of a deleted client as it is, with no entry: only the live client's gets one", async (_how, _who, end, status) => {
    const gone = await makeProgram(server, alfa.session, { name: "Det gamla programmet" });
    const member = await newMember(server, { app, owner }, alfa);
    const by = { session: await sessionIn(server, member.person, alfa.id), id: alfa.id };
    await logInProgram(server, gone, by);
    const login = await loggedIn(member);
    expect((await writeAs(server, alfa.session, "DELETE", `/v1/clients/${gone.clientId}`, undefined)).status).toBe(204);
    expect((await end(login)).status).toBe(status);
    const consents = await consentsOf(member.id);
    expect(consents.map((consent) => [consent.client_id, consent.revoked])).toEqual([
      [gone.clientId, false],
      [program.clientId, true],
      [waiting.clientId, true],
    ]);
    expect((await revokedEntriesOf(member.person.id)).map((entry) => entry.consent).sort()).toEqual(consents.slice(1).map((consent) => consent.id).sort());
    const account = await superuser.query<{ consent: string }>("SELECT details ->> 'consentId' AS consent FROM access.account_events WHERE identity_id = $1 AND kind = 'consent-revoked'", [member.person.id]);
    expect(account.rows.map((event) => event.consent).sort()).toEqual(consents.slice(1).map((consent) => consent.id).sort());
  });

  it("a deactivation refuses the tokens until the member is active again, and revokes nothing", async () => {
    const login = await loggedIn();
    const { member } = login;
    const before = await consentsOf(member.id);
    await jsonOf(await calls.updateUser(server, alfa.session, member.id, { active: false }));
    await expectAllRefused(login);
    expect(await consentsOf(member.id)).toEqual(before);
    expect(await listed()).toContain(before[0]?.id);
    // A used refresh token is taken again for 60 seconds. After them, only one that the refusal left unused works.
    server.clock.advance(MINUTE + SECOND);
    await jsonOf(await calls.updateUser(server, alfa.session, member.id, { active: true }));
    await expectReads(server, login.tokens.access_token);
    await programTokensOf(await refreshProgram(server, program, login.tokens.refresh_token));
    await programTokensOf(await exchangeProgramCode(server, waiting, login.code));
    expect(await revokedEntriesOf(member.person.id)).toEqual([]);
  });

  it("a removal of a member who is not active revokes their consents too", async () => {
    const login = await loggedIn();
    await jsonOf(await calls.updateUser(server, alfa.session, login.member.id, { active: false }));
    expect((await calls.removeUser(server, alfa.session, login.member.id)).status).toBe(204);
    expect((await consentsOf(login.member.id)).map((consent) => consent.revoked)).toEqual([true, true]);
    await expectAllRefused(login);
  });

  it("is refused by its binding alone when the membership ends without a revoke, also once the same person joins again", async () => {
    const login = await loggedIn();
    const { member } = login;
    // The membership ends past the server, so no revoke runs and the consent's row stays live.
    await asMember(app, alfa.id, alfa.asOwner, "UPDATE access.memberships SET status = 'removed' WHERE id = $1", [member.id]);
    await expectAllRefused(login);
    const renewed = await joinWith(server, member.person, (await invite(server, alfa.session, member.person.email)).token);
    expect(renewed).not.toBe(member.id);
    expect((await consentsOf(member.id)).map((consent) => consent.revoked)).toEqual([false, false]);
    await expectAllRefused(login);
  });

  it("a removal that commits while the token step runs leaves no token that works: a code and a refresh token read before it give nothing after it", async () => {
    for (const statement of [/access\.redeem_compatible_code\(/, /access\.redeem_compatible_refresh_token\(/]) {
      const holding = appPoolHolding(db, 2, statement);
      try {
        const login = await loggedIn();
        const slow = signInApp(holding.database, { clock: testClock(server.clock.now()) });
        const byCode = statement.source.includes("code");
        const late = byCode ? exchangeProgramCode(slow, waiting, login.code) : refreshProgram(slow, program, login.tokens.refresh_token);
        await untilAtGate(holding.gate, late);
        expect((await calls.removeUser(server, alfa.session, login.member.id)).status).toBe(204);
        holding.gate.open();
        await expectProgramRefused(await late, byCode ? CODE_REFUSED : REFRESH_REFUSED);
        await expectAllRefused(login);
        // The code and the refresh token stay unused, and the consents hold the one login's tokens alone.
        const kept = await superuser.query<{ code: boolean; refresh: boolean; tokens: number }>(
          `SELECT (SELECT used_at IS NULL FROM access.compatible_codes WHERE token_hash = $1) AS code,
             (SELECT used_at IS NULL FROM access.compatible_refresh_tokens WHERE token_hash = $2) AS refresh,
             (SELECT count(*)::integer FROM access.compatible_access_tokens AS t JOIN access.compatible_consents AS k ON k.id = t.consent_id WHERE k.membership_id = $3) AS tokens`,
          [tokenHash(login.code), tokenHash(login.tokens.refresh_token), login.member.id],
        );
        expect(kept.rows).toEqual([{ code: true, refresh: true, tokens: 1 }]);
      } finally {
        await holding.pool.end();
      }
    }
  });

  it("follows the person's permissions as they are now: a call that the role may not make gets check point 15's answer, and works once the role allows it", async () => {
    const member = await newMember(server, { app, owner }, alfa);
    const assign = async (): Promise<void> => {
      await jsonOf(await calls.assignProgram(server, alfa.session, member.id, "bookkeeping", { permissions: [VIEW] }));
    };
    const answer = async (token: string): Promise<{ status: number; text: string }> => {
      const response = await readAsProgram(server, token, VIEW_PATH);
      return { status: response.status, text: await response.text() };
    };
    const may = { status: 200, text: '{"TestView":{}}' };
    const mayNot = { status: 400, text: '{"ErrorInformation":{"error":1,"message":"Har inte beh\\u00f6righet f\\u00f6r scope.","code":2000663}}' };
    await assign();
    const session = await sessionIn(server, member.person, alfa.id);
    const { access_token: token, refresh_token: refreshToken } = await logInProgram(server, program, { session, id: alfa.id }, { scope: "bookkeeping companyinformation" });
    expect(await answer(token)).toEqual(may);
    expect((await calls.removeProgram(server, alfa.session, member.id, "bookkeeping")).status).toBe(204);
    expect(await answer(token)).toEqual(mayNot);
    // What every member may do goes on, and the login itself.
    await expectReads(server, token);
    const next = await programTokensOf(await refreshProgram(server, program, refreshToken));
    expect(next.scope).toBe("bookkeeping companyinformation");
    expect(await answer(next.access_token)).toEqual(mayNot);
    await assign();
    expect(await answer(token)).toEqual(may);
  });

  it("leaves no token in an answer that does not give it or in a report, and none in clear in the database", async () => {
    await server.app.afterAnswer.idle();
    expect(server.reports).toEqual([]);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
