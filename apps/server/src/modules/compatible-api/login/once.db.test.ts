// SPDX-License-Identifier: AGPL-3.0-only

// Two uses of one grant at once (slice 2e; plan 2.14, D23, D50; L1's and
// L2's half). Of two exchanges of one code, one gives tokens, and the other
// finds the code used: it gets the refusal of a used code, and the tokens
// that the first gave stop, since the code may be stolen and nobody can tell
// which of the two was the thief's. Two uses of one refresh token both give
// a pair, since a retry after a lost answer looks the same, and the token
// is used once, at the first. Each use takes the turn of its grant in the
// database, so the two never cross. The uses run on connections of their
// own. The company and the program are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, appPoolHolding, untilAtGate, type AppPool } from "../../../../test/api.ts";
import type { MadeClient } from "../../../../test/clients.ts";
import { approveProgram, exchangeProgramCode, logInProgram, makeProgram, programTokensOf, readAsProgram, refreshProgram, type ProgramTokens } from "../../../../test/compatible-login.ts";
import { freshDatabase, type TestDatabase } from "../../../../test/database.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../../test/oauth.ts";
import { SECOND, expectNoSecretsAtRestFromSignInApps, signInApp, testClock, type SignInApp } from "../../../../test/sign-in.ts";
import { apiCompany, type ApiCompany } from "../../../../test/users.ts";
import { tokenHash } from "../../../auth/tokens.ts";

describe("two uses of one grant at once", () => {
  let db: TestDatabase;
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let alfa: ApiCompany;
  let program: MadeClient;

  beforeAll(async () => {
    db = await freshDatabase();
    superuser = await db.admin();
    pool = appPool(db, 6);
    server = signInApp(pool.database, { clock: testClock() });
    alfa = await apiCompany(server, { app: await db.connect("app"), owner: await db.connect("owner") }, "Testbolaget Alfa AB");
    program = await makeProgram(server, alfa.session);
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** Expects the refusal of a used code. */
  async function expectUsed(response: Response): Promise<void> {
    expect(response.status).toBe(400);
    expect(response.headers.get("content-type")).toBe("text/html; charset=UTF-8");
    expect(await response.json()).toEqual({ error: "invalid_grant", error_description: "Authorization code doesn't exist or is invalid for the client" });
  }

  /** Expects that a pair gives nothing: its access token names no actor, and its refresh token is refused. */
  async function expectStopped(tokens: ProgramTokens): Promise<void> {
    expect((await readAsProgram(server, tokens.access_token)).status).toBe(401);
    expect((await refreshProgram(server, program, tokens.refresh_token)).status).toBe(400);
  }

  /** The time of a refresh token's first use, and the tokens of its grant. */
  async function usedAt(refreshToken: string): Promise<{ used_at: Date | null; pairs: number }> {
    const found = await superuser.query<{ used_at: Date | null; pairs: number }>(
      `SELECT r.used_at, (SELECT count(*)::integer FROM access.compatible_refresh_tokens AS o WHERE o.grant_id = r.grant_id) AS pairs
       FROM access.compatible_refresh_tokens AS r WHERE r.token_hash = $1`,
      [tokenHash(refreshToken)],
    );
    const [row] = found.rows;
    if (row === undefined) {
      throw new Error("The refresh token is not in the database.");
    }
    return row;
  }

  it("of two exchanges of one code sent together, one gives tokens, the other is refused, and the tokens stop", async () => {
    for (let round = 0; round < 5; round += 1) {
      const code = await approveProgram(server, program, alfa);
      const answers = await Promise.all([exchangeProgramCode(server, program, code), exchangeProgramCode(server, program, code)]);
      const given = answers.filter((answer) => answer.status === 200);
      const refused = answers.filter((answer) => answer.status !== 200);
      expect([given.length, refused.length]).toEqual([1, 1]);
      await expectUsed(refused[0] as Response);
      await expectStopped(await programTokensOf(given[0] as Response));
    }
  });

  it("an exchange that read the code as unused, and comes to use it after another did, is refused, and stops what the other gave", async () => {
    const holding = appPoolHolding(db, 2, /access\.redeem_compatible_code\(/);
    try {
      const slow = signInApp(holding.database, { clock: testClock(server.clock.now()) });
      const code = await approveProgram(server, program, alfa);
      const late = exchangeProgramCode(slow, program, code);
      await untilAtGate(holding.gate, late);
      const first = await programTokensOf(await exchangeProgramCode(server, program, code));
      expect((await readAsProgram(server, first.access_token)).status).toBe(200);
      holding.gate.open();
      await expectUsed(await late);
      await expectStopped(first);
    } finally {
      await holding.pool.end();
    }
  });

  it("two uses of one refresh token sent together both give a pair, two different ones, and the token is used once", async () => {
    const { refresh_token: refreshToken } = await logInProgram(server, program, alfa);
    server.clock.advance(SECOND);
    const pairs = await Promise.all([refreshProgram(server, program, refreshToken), refreshProgram(server, program, refreshToken)].map(async (answer) => programTokensOf(await answer)));
    expect(new Set(pairs.flatMap((pair) => [pair.access_token, pair.refresh_token])).size).toBe(4);
    for (const pair of pairs) {
      expect((await readAsProgram(server, pair.access_token)).status).toBe(200);
      await programTokensOf(await refreshProgram(server, program, pair.refresh_token));
    }
    // The first pair, the two of the uses, and one of each.
    expect(await usedAt(refreshToken)).toEqual({ used_at: server.clock.now(), pairs: 5 });
  });

  it("a use of a refresh token that waited for another, which began later, leaves the time of the first use", async () => {
    const holding = appPoolHolding(db, 2, /access\.redeem_compatible_refresh_token\(/);
    try {
      const slow = signInApp(holding.database, { clock: testClock(server.clock.now()) });
      const { refresh_token: refreshToken } = await logInProgram(server, program, alfa);
      const waiting = refreshProgram(slow, program, refreshToken);
      await untilAtGate(holding.gate, waiting);
      server.clock.advance(5 * SECOND);
      const first = server.clock.now();
      await programTokensOf(await refreshProgram(server, program, refreshToken));
      holding.gate.open();
      await programTokensOf(await waiting);
      expect(await usedAt(refreshToken)).toEqual({ used_at: first, pairs: 3 });
    } finally {
      await holding.pool.end();
    }
  });

  it("leaves no token in an answer that does not give it or in a report, and none in clear in the database", async () => {
    await server.app.afterAnswer.idle();
    expect(server.reports).toEqual([]);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
