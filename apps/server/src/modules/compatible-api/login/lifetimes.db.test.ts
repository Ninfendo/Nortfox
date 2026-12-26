// SPDX-License-Identifier: AGPL-3.0-only

// How long the tokens of the compatible API live (slice 2e, Tokens; plan
// 2.14, D23; L1's and L2's halves): an access token for one hour, which no
// use makes longer, and a refresh token for 45 days from its own issue. A
// refresh gives a new pair and leaves the pairs before it working. A used
// refresh token is taken again for 60 seconds after its first use, so a
// program whose answer was lost can ask again, and never after, so an old
// one that is stolen is worth nothing (the owner's choice of 2026-12-05).
// Within that minute it is refused as after it once its consent is revoked
// or replaced, or its member is not active. The 60 seconds stand in one
// place, LIFETIMES. The tests move the server's clock forwards only.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool } from "../../../../test/api.ts";
import type { MadeClient } from "../../../../test/clients.ts";
import { logInProgram, makeProgram, programTokensOf, readAsProgram, refreshProgram, type ProgramTokens } from "../../../../test/compatible-login.ts";
import { freshDatabase, type TestDatabase } from "../../../../test/database.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../../test/oauth.ts";
import { DAY, HOUR, MINUTE, SECOND, expectNoSecretsAtRestFromSignInApps, getAs, jsonOf, signInApp, testClock, writeAs, type SignInApp } from "../../../../test/sign-in.ts";
import { apiCompany, calls, newMember, sessionIn, type ApiCompany, type TestMember } from "../../../../test/users.ts";
import { LIFETIMES } from "../../oauth/protocol.ts";

describe("the lifetimes of a compatible client's tokens", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let pool: AppPool;
  let server: SignInApp;
  let alfa: ApiCompany;
  let program: MadeClient;
  let member: TestMember;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    pool = appPool(db, 4);
    // The database's clock ends an invitation, so the server's starts there, and the member joins before a test moves it on by days.
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    alfa = await apiCompany(server, { app, owner }, "Testbolaget Alfa AB");
    program = await makeProgram(server, alfa.session);
    member = await newMember(server, { app, owner }, alfa);
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** A new session of the company's owner: one ends after twelve hours, and a test moves the clock on by days. */
  async function approver(): Promise<{ readonly session: string; readonly id: string }> {
    return { session: await sessionIn(server, alfa.creator, alfa.id), id: alfa.id };
  }

  async function login(): Promise<ProgramTokens> {
    return logInProgram(server, program, await approver());
  }

  async function works(tokens: ProgramTokens): Promise<boolean> {
    const { status } = await readAsProgram(server, tokens.access_token);
    expect([200, 401]).toContain(status);
    return status === 200;
  }

  function refresh(tokens: ProgramTokens): Promise<Response> {
    return refreshProgram(server, program, tokens.refresh_token);
  }

  /** Expects the refusal of a refresh token. */
  async function expectRefused(tokens: ProgramTokens): Promise<void> {
    const response = await refresh(tokens);
    expect(response.status).toBe(400);
    expect(response.headers.get("content-type")).toBe("text/html; charset=UTF-8");
    expect(await response.text()).toBe('{"error":"invalid_grant","error_description":"Invalid refresh token"}');
  }

  it("ends an access token an hour after its issue, also one that is used all the time", async () => {
    const tokens = await login();
    for (let minutes = 0; minutes < 60; minutes += 10) {
      expect(await works(tokens), `${String(minutes)} minutes`).toBe(true);
      server.clock.advance(10 * MINUTE - (minutes === 50 ? SECOND : 0));
    }
    expect(await works(tokens)).toBe(true);
    server.clock.advance(SECOND);
    expect(await works(tokens)).toBe(false);
  });

  it("ends a refresh token 45 days after its own issue, and gives each new one 45 days of its own", async () => {
    const first = await login();
    const unused = await login();
    // The second login replaced the consent of the first, so its refresh token stopped (D24).
    await expectRefused(first);
    server.clock.advance(45 * DAY - SECOND);
    const second = await programTokensOf(await refresh(unused));
    server.clock.advance(45 * DAY - SECOND);
    const third = await programTokensOf(await refresh(second));
    server.clock.advance(45 * DAY);
    await expectRefused(third);
  });

  it("leaves the access token before a refresh working to the end of its hour", async () => {
    const first = await login();
    server.clock.advance(30 * MINUTE);
    const second = await programTokensOf(await refresh(first));
    expect(await works(first)).toBe(true);
    expect(await works(second)).toBe(true);
    server.clock.advance(30 * MINUTE);
    expect(await works(first)).toBe(false);
    expect(await works(second)).toBe(true);
    server.clock.advance(30 * MINUTE);
    expect(await works(second)).toBe(false);
  });

  it("takes a used refresh token again for 60 seconds after its first use, which no later use moves, and never after", async () => {
    const first = await login();
    const pairs = [first, await programTokensOf(await refresh(first))];
    server.clock.advance(30 * SECOND);
    pairs.push(await programTokensOf(await refresh(first)));
    server.clock.advance(29 * SECOND);
    pairs.push(await programTokensOf(await refresh(first)));
    // 59 seconds after the first use every pair works, and each gives its own next pair.
    expect(new Set(pairs.map((pair) => pair.refresh_token)).size).toBe(4);
    for (const pair of pairs) {
      expect(await works(pair)).toBe(true);
    }
    server.clock.advance(2 * SECOND);
    await expectRefused(first);
    // The refusal changes nothing else: every pair still works, and those not used give a new one.
    for (const pair of pairs) {
      expect(await works(pair)).toBe(true);
    }
    for (const pair of pairs.slice(1)) {
      await programTokensOf(await refresh(pair));
    }
    server.clock.advance(HOUR);
    await expectRefused(first);
    server.clock.advance(DAY);
    await expectRefused(first);
  });

  it("counts the 60 seconds from the one place that names them", async () => {
    expect(LIFETIMES.refreshReuseSeconds).toBe(60);
    const first = await login();
    await programTokensOf(await refresh(first));
    server.clock.advance(LIFETIMES.refreshReuseSeconds * SECOND - 1);
    await programTokensOf(await refresh(first));
    server.clock.advance(1);
    await expectRefused(first);
  });

  it("refuses a used refresh token within its 60 seconds once its consent is revoked, and its access tokens on the next request", async () => {
    const by = await approver();
    const first = await logInProgram(server, program, by);
    const second = await programTokensOf(await refresh(first));
    const { items } = await jsonOf<{ items: { id: string; client: { clientId: string } }[] }>(await getAs(server, by.session, "/v1/consents"));
    const consent = items.find((item) => item.client.clientId === program.clientId);
    expect((await writeAs(server, by.session, "DELETE", `/v1/consents/${String(consent?.id)}`, undefined)).status).toBe(204);
    for (const tokens of [first, second]) {
      await expectRefused(tokens);
      expect(await works(tokens)).toBe(false);
    }
  });

  it("refuses a used refresh token within its 60 seconds once a new consent has replaced its own, and leaves the access tokens to the end of their hour (D24)", async () => {
    const by = await approver();
    const first = await logInProgram(server, program, by);
    const second = await programTokensOf(await refresh(first));
    const replacing = await logInProgram(server, program, by);
    for (const tokens of [first, second]) {
      await expectRefused(tokens);
      expect(await works(tokens)).toBe(true);
    }
    await programTokensOf(await refresh(replacing));
  });

  it("refuses a used refresh token within its 60 seconds while its member is not active, and takes it again once the member is, within them", async () => {
    const by = { session: await sessionIn(server, member.person, alfa.id), id: alfa.id };
    const admin = await approver();
    const first = await logInProgram(server, program, by);
    const second = await programTokensOf(await refresh(first));
    server.clock.advance(20 * SECOND);
    await jsonOf(await calls.updateUser(server, admin.session, member.id, { active: false }));
    await expectRefused(first);
    await expectRefused(second);
    expect(await works(first)).toBe(false);
    server.clock.advance(20 * SECOND);
    await jsonOf(await calls.updateUser(server, admin.session, member.id, { active: true }));
    await programTokensOf(await refresh(first));
    expect(await works(first)).toBe(true);
    server.clock.advance(20 * SECOND);
    await expectRefused(first);
  });

  it("leaves no token in an answer that does not give it or in a report, and none in clear in the database", async () => {
    await server.app.afterAnswer.idle();
    expect(server.reports).toEqual([]);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
