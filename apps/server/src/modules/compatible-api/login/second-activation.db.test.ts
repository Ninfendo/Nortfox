// SPDX-License-Identifier: AGPL-3.0-only

// A person who activates a client a second time in the same company, while
// the first consent lives (slice 2e, L4's half; plan D24). The company ends
// with one live consent. The new one takes the old one's place, as every
// later activation does: the old refresh token and a code that was not used
// yet are refused at once, and the old access token works to the end of its
// hour, so no call that is already on its way fails. When access itself
// ends, by a revoke of the new consent, the client's deletion or the end of
// the membership, the old access token stops on the next request too, along
// the whole chain of replaced consents. A replacement reaches the same
// person in the same company alone. The people, the companies and the
// programs are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool } from "../../../../test/api.ts";
import type { MadeClient } from "../../../../test/clients.ts";
import {
  COMPATIBLE_LIFETIMES,
  PROGRAM_REFUSALS,
  approveProgram,
  exchangeProgramCode,
  expectNamesNobody,
  expectProgramRefused,
  expectReads,
  logInProgram,
  makeProgram,
  programTokensOf,
  refreshProgram,
  type ApprovingSession,
} from "../../../../test/compatible-login.ts";
import { freshDatabase, type TestDatabase } from "../../../../test/database.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../../test/oauth.ts";
import { MINUTE, expectNoSecretsAtRestFromSignInApps, signInApp, testClock, writeAs, type SignInApp } from "../../../../test/sign-in.ts";
import { apiCompany, calls, newMember, sessionIn, type ApiCompany, type TestMember } from "../../../../test/users.ts";

const { code: CODE_REFUSED, refreshToken: REFRESH_REFUSED } = PROGRAM_REFUSALS;

describe("a second activation of a client by the same person in the same company", () => {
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

  /** A consent as the database keeps it, with the one that took its place. */
  interface KeptConsent {
    readonly id: string;
    readonly scopes: string[];
    readonly live: boolean;
    readonly replaced_by: string | null;
  }

  /** The consents of `client`, the oldest first. */
  async function consentsOf(client: MadeClient): Promise<KeptConsent[]> {
    const found = await superuser.query<KeptConsent>(
      `SELECT k.id, k.scopes, k.revoked_at IS NULL AS live, k.replaced_by FROM access.compatible_consents AS k
       JOIN access.compatible_clients AS c ON c.id = k.compatible_client_id WHERE c.client_id = $1 ORDER BY k.approved_at`,
      [client.clientId],
    );
    return found.rows;
  }

  /** A new member of Alfa, in a browser of their own. */
  async function newApprover(): Promise<ApprovingSession & { readonly member: TestMember }> {
    const member = await newMember(server, { app, owner }, alfa);
    return { session: await sessionIn(server, member.person, alfa.id), id: alfa.id, member };
  }

  it.each([
    ["the same scopes", "companyinformation profile"],
    ["other scopes", "companyinformation"],
  ])("with %s leaves one live consent, and stops the old refresh token and a code that waits at once, while the old access token works to the end of its hour (L4)", async (_scopes, scope) => {
    const program = await makeProgram(server, alfa.session);
    const by = await newApprover();
    const first = await logInProgram(server, program, by);
    const last = await programTokensOf(await refreshProgram(server, program, first.refresh_token));
    const code = await approveProgram(server, program, by, { scope });
    const [old, current] = await consentsOf(program);
    expect([old, current]).toEqual([
      { id: old?.id, scopes: ["companyinformation", "profile"], live: false, replaced_by: current?.id },
      { id: current?.id, scopes: scope.split(" "), live: true, replaced_by: null },
    ]);
    expect(await consentsOf(program)).toHaveLength(2);
    // The used one too, within the time that it is otherwise taken again.
    for (const tokens of [first, last]) {
      await expectProgramRefused(await refreshProgram(server, program, tokens.refresh_token), REFRESH_REFUSED);
      await expectReads(server, tokens.access_token);
    }
    const next = await programTokensOf(await exchangeProgramCode(server, program, code));
    expect(next.scope).toBe(scope);
    // Not a second more than the hour, and the new one goes on while the old one ends.
    server.clock.advance((COMPATIBLE_LIFETIMES.access - 1) * MINUTE);
    await expectReads(server, last.access_token);
    const renewed = await programTokensOf(await refreshProgram(server, program, next.refresh_token));
    server.clock.advance(MINUTE);
    await expectNamesNobody(server, last.access_token);
    await expectReads(server, renewed.access_token);
  });

  it("refuses the old consent's code that was not used yet at once", async () => {
    const program = await makeProgram(server, alfa.session);
    const by = await newApprover();
    const waiting = await approveProgram(server, program, by);
    const code = await approveProgram(server, program, by);
    await expectProgramRefused(await exchangeProgramCode(server, program, waiting), CODE_REFUSED);
    await programTokensOf(await exchangeProgramCode(server, program, code));
  });

  /** How access itself ends, after the last activation, and whether it ends another person's too. */
  const ENDINGS: readonly (readonly [string, (ends: { readonly program: MadeClient; readonly member: TestMember; readonly consent: string }) => Promise<Response>, boolean])[] = [
    ["a revoke of the last consent", ({ consent }) => writeAs(server, alfa.session, "DELETE", `/v1/consents/${consent}`, undefined), false],
    ["the client's deletion", ({ program }) => writeAs(server, alfa.session, "DELETE", `/v1/clients/${program.clientId}`, undefined), true],
    ["the person's removal", ({ member }) => calls.removeUser(server, alfa.session, member.id), false],
  ];

  it.each(ENDINGS)("%s stops the access tokens of every consent that was replaced before it, on the next request (P10, P11)", async (_how, end, endsOthers) => {
    const program = await makeProgram(server, alfa.session);
    const by = await newApprover();
    const other = await newApprover();
    const others = await logInProgram(server, program, other);
    const chain = [await logInProgram(server, program, by), await logInProgram(server, program, by), await logInProgram(server, program, by)];
    for (const tokens of chain) {
      await expectReads(server, tokens.access_token);
    }
    // Three of the person's own, each naming the next, and the other person's one, which none replaced.
    const consents = await consentsOf(program);
    const own = consents.filter((consent) => consent.replaced_by !== null || consents.some((one) => one.replaced_by === consent.id));
    expect(own).toHaveLength(3);
    expect(consents.filter((consent) => consent.live)).toHaveLength(2);
    const last = own.find((consent) => consent.live);
    expect((await end({ program, member: by.member, consent: last?.id ?? "" })).status).toBe(204);
    for (const tokens of chain) {
      await expectNamesNobody(server, tokens.access_token);
    }
    await (endsOthers ? expectNamesNobody : expectReads)(server, others.access_token);
  });

  it("leaves a revoked consent's tokens stopped: a new activation after a revoke replaces nothing", async () => {
    const program = await makeProgram(server, alfa.session);
    const by = await newApprover();
    const first = await logInProgram(server, program, by);
    const [old] = await consentsOf(program);
    expect((await writeAs(server, by.session, "DELETE", `/v1/consents/${old?.id ?? ""}`, undefined)).status).toBe(204);
    const next = await logInProgram(server, program, by);
    await expectReads(server, next.access_token);
    await expectNamesNobody(server, first.access_token);
    expect((await consentsOf(program)).map((consent) => [consent.live, consent.replaced_by])).toEqual([
      [false, null],
      [true, null],
    ]);
  });

  it("replaces neither another person's consent in the company nor the same person's in another", async () => {
    const program = await makeProgram(server, alfa.session);
    const by = await newApprover();
    const beta = await apiCompany(server, { app, owner }, "Testbolaget Beta AB", by.member.person);
    const kept = [await logInProgram(server, program, alfa), await logInProgram(server, program, beta)];
    const first = await logInProgram(server, program, { session: await sessionIn(server, by.member.person, alfa.id), id: alfa.id });
    const again = await logInProgram(server, program, { session: await sessionIn(server, by.member.person, alfa.id), id: alfa.id });
    await expectProgramRefused(await refreshProgram(server, program, first.refresh_token), REFRESH_REFUSED);
    for (const tokens of [...kept, again]) {
      await expectReads(server, tokens.access_token);
      await programTokensOf(await refreshProgram(server, program, tokens.refresh_token));
    }
    expect((await consentsOf(program)).filter((consent) => consent.live)).toHaveLength(3);
  });

  it("leaves no token in an answer that does not give it or in a report, and none in clear in the database", async () => {
    await server.app.afterAnswer.idle();
    expect(server.reports).toEqual([]);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
