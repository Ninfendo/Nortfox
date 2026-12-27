// SPDX-License-Identifier: AGPL-3.0-only

// A consent of a compatible client that is revoked (slice 2e, Tokens 5;
// decision 8; P10's and P12's halves). revokeConsent stops every token the
// consent gave on the next request: an access token names nobody, and the
// token step refuses its refresh token, also one within the time that a used
// one is taken again, and a code that was not used yet. It does so for the
// person who gave it, and for a system administrator of the company, from a
// browser and through a token. No other consent is touched, and a new
// activation brings nothing of the old one back. The people, the company and
// the programs are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, appPoolHolding, callTool, mcpClient, untilAtGate, type AppPool } from "../../../test/api.ts";
import type { MadeClient } from "../../../test/clients.ts";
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
  refreshProgram,
  type ApprovingSession,
} from "../../../test/compatible-login.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { expectNoTokensButIssuedFromSignInApps, mcpLogin } from "../../../test/oauth.ts";
import { expectNoSecretsAtRestFromSignInApps, getAs, jsonOf, signInApp, testClock, writeAs, type SignInApp } from "../../../test/sign-in.ts";
import { asToken, makeApiToken } from "../../../test/tokens.ts";
import { apiCompany, newMember, sessionIn, type ApiCompany } from "../../../test/users.ts";

const { code: CODE_REFUSED, refreshToken: REFRESH_REFUSED } = PROGRAM_REFUSALS;

describe("a compatible client's consent that is revoked", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let pool: AppPool;
  let server: SignInApp;
  let alfa: ApiCompany;
  /** A member who is no system administrator, in a browser of their own. */
  let member: ApprovingSession;
  let program: MadeClient;
  let other: MadeClient;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    pool = appPool(db, 4);
    // The database's clock ends an invitation, so the server's starts there.
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    alfa = await apiCompany(server, { app, owner }, "Testbolaget Alfa AB");
    const { person } = await newMember(server, { app, owner }, alfa);
    member = { session: await sessionIn(server, person, alfa.id), id: alfa.id };
    program = await makeProgram(server, alfa.session);
    other = await makeProgram(server, alfa.session, { name: "Lönesystemet" });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** The id of the consent of `client` that `session`'s person lists as their own. */
  async function consentOf(session: string, client: MadeClient): Promise<string> {
    const { user } = await jsonOf<{ user: { id: string } }>(await getAs(server, session, "/v1/me"));
    const { items } = await jsonOf<{ items: { id: string; kind: string; userId: string; client: { clientId: string } }[] }>(await getAs(server, session, "/v1/consents?limit=500"));
    const own = items.filter((item) => item.client.clientId === client.clientId && item.kind === "user" && item.userId === user.id);
    expect(own).toHaveLength(1);
    return own[0]?.id ?? "";
  }

  const revoke = (session: string, consent: string): Promise<Response> => writeAs(server, session, "DELETE", `/v1/consents/${consent}`, undefined);

  /** Who revokes the member's consent, and how. */
  const WAYS: readonly (readonly [string, (consent: string) => Promise<void>])[] = [
    [
      "the person, in a browser",
      async (consent) => {
        expect((await revoke(member.session, consent)).status).toBe(204);
      },
    ],
    [
      "a system administrator, in a browser",
      async (consent) => {
        expect((await revoke(alfa.session, consent)).status).toBe(204);
      },
    ],
    [
      "the person, with an API token",
      async (consent) => {
        const { token } = await makeApiToken(server, member.session, { scopes: ["tokens"] });
        expect((await asToken(server, token, "DELETE", `/v1/consents/${consent}`)).status).toBe(204);
      },
    ],
    [
      "a system administrator, through MCP",
      async (consent) => {
        const { tokens } = await mcpLogin(server, alfa.session, alfa.id, ["tokens"]);
        const client = await mcpClient(server.app, { token: tokens.access_token });
        try {
          expect(await callTool(client, "revokeConsent", { consentId: consent, idempotencyKey: `revoke-${consent}` })).toEqual({ isError: false, structured: {} });
        } finally {
          await client.close();
        }
      },
    ],
  ];

  it.each(WAYS)("by %s stops every token it gave on the next request, access tokens included, and no other consent's (P10, P12)", async (_who, revokes) => {
    const first = await logInProgram(server, program, member);
    const second = await programTokensOf(await refreshProgram(server, program, first.refresh_token));
    const [owners, others] = [await logInProgram(server, program, alfa), await logInProgram(server, other, member)];
    await revokes(await consentOf(member.session, program));
    for (const tokens of [first, second]) {
      await expectNamesNobody(server, tokens.access_token);
      await expectProgramRefused(await refreshProgram(server, program, tokens.refresh_token), REFRESH_REFUSED);
    }
    await expectReads(server, owners.access_token);
    await expectReads(server, others.access_token);
    await programTokensOf(await refreshProgram(server, program, owners.refresh_token));
    await programTokensOf(await refreshProgram(server, other, others.refresh_token));
    // A new activation is a new consent: the old tokens stay stopped, unlike those of a replaced one.
    const again = await logInProgram(server, program, member);
    await expectReads(server, again.access_token);
    for (const tokens of [first, second]) {
      await expectNamesNobody(server, tokens.access_token);
      await expectProgramRefused(await refreshProgram(server, program, tokens.refresh_token), REFRESH_REFUSED);
    }
  });

  it("makes a code that was not used yet worth nothing", async () => {
    const code = await approveProgram(server, program, member);
    expect((await revoke(member.session, await consentOf(member.session, program))).status).toBe(204);
    await expectProgramRefused(await exchangeProgramCode(server, program, code), CODE_REFUSED);
  });

  it("is refused to a member for another's consent, whose tokens go on", async () => {
    const owners = await logInProgram(server, program, alfa);
    const refused = await revoke(member.session, await consentOf(alfa.session, program));
    expect(await jsonOf(refused, 422)).toMatchObject({ code: "consent-not-found" });
    await expectReads(server, owners.access_token);
    await programTokensOf(await refreshProgram(server, program, owners.refresh_token));
  });

  it("while the token step runs leaves no token that works: a code and a refresh token read before it give nothing after it", async () => {
    for (const statement of [/access\.redeem_compatible_code\(/, /access\.redeem_compatible_refresh_token\(/]) {
      const holding = appPoolHolding(db, 2, statement);
      try {
        const slow = signInApp(holding.database, { clock: testClock(server.clock.now()) });
        const byCode = statement.source.includes("code");
        const late = byCode
          ? exchangeProgramCode(slow, program, await approveProgram(server, program, member))
          : refreshProgram(slow, program, (await logInProgram(server, program, member)).refresh_token);
        await untilAtGate(holding.gate, late);
        expect((await revoke(member.session, await consentOf(member.session, program))).status).toBe(204);
        holding.gate.open();
        await expectProgramRefused(await late, byCode ? CODE_REFUSED : REFRESH_REFUSED);
      } finally {
        await holding.pool.end();
      }
    }
  });

  it("leaves no token in an answer that does not give it or in a report, and none in clear in the database", async () => {
    await server.app.afterAnswer.idle();
    expect(server.reports).toEqual([]);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
