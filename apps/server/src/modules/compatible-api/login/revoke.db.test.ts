// SPDX-License-Identifier: AGPL-3.0-only

// The revoke endpoint of the compatible API, POST /oauth-v1/revoke (slice
// 2e, Tokens; plan 2.16, D37, D54; P10's half, L10, L20's and L24's
// halves). A program gives back one refresh token: it is refused from then
// on, and the access tokens that it gave work to the end of their hour. The
// answer is the same, byte for byte, whatever the token was, so it tells
// nothing of a token that names nothing, one that was used or is old,
// another client's and an access token, and none of them changes anything.
// A client that does not prove itself gets the token step's refusal. The
// company, the people and the programs are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, appPoolHolding, untilAtGate, type AppPool, type ProblemBody } from "../../../../test/api.ts";
import { basicHeader, someCompatibleSecret, type MadeClient } from "../../../../test/clients.ts";
import {
  PROGRAM_REFUSALS,
  REVOKE_PATH,
  approveProgram,
  expectNamesNobody,
  expectProgramRefused,
  expectReads,
  expectRevokeAnswer,
  invalidProgramRequest,
  logInProgram,
  makeProgram,
  postAsProgram,
  programTokensOf,
  refreshProgram,
  revokeAsProgram,
} from "../../../../test/compatible-login.ts";
import { freshDatabase, type TestDatabase } from "../../../../test/database.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../../test/oauth.ts";
import { DAY, HOUR, SECOND, expectNoSecretsAtRestFromSignInApps, jsonOf, signInApp, testClock, writeAs, type SignInApp } from "../../../../test/sign-in.ts";
import { apiCompany, calls, newMember, sessionIn, type ApiCompany, type TestMember } from "../../../../test/users.ts";
import { newCompatibleRefreshToken } from "../../../auth/client-credentials.ts";

const { client: INVALID_CLIENT, refreshToken: REFRESH_REFUSED } = PROGRAM_REFUSALS;

describe("the revoke endpoint of the compatible API", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let alfa: ApiCompany;
  let program: MadeClient;
  let other: MadeClient;
  let member: TestMember;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    // The database's clock ends an invitation, so the server's starts there, and the member joins before a test moves it on by days.
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    alfa = await apiCompany(server, { app, owner }, "Testbolaget Alfa AB");
    program = await makeProgram(server, alfa.session);
    other = await makeProgram(server, alfa.session, { name: "Lönesystemet" });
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

  /** Every token of the install as the database keeps it, and what a company and a person are told of. */
  async function state(): Promise<unknown> {
    const found = await superuser.query<{ access: unknown; refresh: unknown; consents: unknown; events: number; account: number; history: number }>(
      `SELECT (SELECT jsonb_agg(t ORDER BY t.id) FROM access.compatible_access_tokens AS t) AS access,
         (SELECT jsonb_agg(t ORDER BY t.id) FROM access.compatible_refresh_tokens AS t) AS refresh,
         (SELECT jsonb_agg(k ORDER BY k.id) FROM access.compatible_consents AS k) AS consents,
         (SELECT count(*)::integer FROM access.events) AS events,
         (SELECT count(*)::integer FROM access.account_events) AS account,
         (SELECT count(*)::integer FROM audit.history) AS history`,
    );
    return found.rows[0];
  }

  /** What `state` tells besides the tokens. */
  async function told(): Promise<unknown> {
    const { access, refresh, ...rest } = (await state()) as Record<string, unknown>;
    expect(Array.isArray(access) && Array.isArray(refresh)).toBe(true);
    return rest;
  }

  it("refuses the refresh token from then on, and lets the access token that came with it work to the end of its hour (L10)", async () => {
    const tokens = await logInProgram(server, program, await approver());
    await expectRevokeAnswer(await revokeAsProgram(server, program, tokens.refresh_token));
    await expectProgramRefused(await refreshProgram(server, program, tokens.refresh_token), REFRESH_REFUSED);
    server.clock.advance(HOUR - SECOND);
    await expectReads(server, tokens.access_token);
    server.clock.advance(SECOND);
    await expectNamesNobody(server, tokens.access_token);
  });

  it("revokes that refresh token alone: the others of the same login, and another login, go on", async () => {
    const by = await approver();
    const elsewhere = await logInProgram(server, other, by);
    const first = await logInProgram(server, program, by);
    const [second, third] = [await programTokensOf(await refreshProgram(server, program, first.refresh_token)), await programTokensOf(await refreshProgram(server, program, first.refresh_token))];
    await expectRevokeAnswer(await revokeAsProgram(server, program, second.refresh_token));
    await expectProgramRefused(await refreshProgram(server, program, second.refresh_token), REFRESH_REFUSED);
    await programTokensOf(await refreshProgram(server, program, third.refresh_token));
    await programTokensOf(await refreshProgram(server, other, elsewhere.refresh_token));
    for (const tokens of [first, second, third, elsewhere]) {
      await expectReads(server, tokens.access_token);
    }
  });

  it("answers the same for a token that names nothing, one of another kind, one it revoked, an old one and another client's, and changes nothing", async () => {
    const old = await logInProgram(server, program, await approver());
    server.clock.advance(45 * DAY);
    const by = await approver();
    const mine = await logInProgram(server, program, by);
    const theirs = await logInProgram(server, other, by);
    const revoked = await programTokensOf(await refreshProgram(server, program, mine.refresh_token));
    const code = await approveProgram(server, await makeProgram(server, by.session, { name: "Orderprogrammet" }), by);
    await expectRevokeAnswer(await revokeAsProgram(server, program, revoked.refresh_token));
    const before = await state();
    for (const token of [newCompatibleRefreshToken(), "made-up", revoked.refresh_token, old.refresh_token, theirs.refresh_token, revoked.access_token, code, by.session]) {
      await expectRevokeAnswer(await revokeAsProgram(server, program, token));
    }
    // A form that names no token names nothing to revoke.
    for (const form of [{}, { token: "" }, { token_type_hint: "refresh_token" }]) {
      await expectRevokeAnswer(await postAsProgram(server, REVOKE_PATH, program, form));
    }
    expect(await state()).toEqual(before);
    await expectReads(server, revoked.access_token);
    await programTokensOf(await refreshProgram(server, other, theirs.refresh_token));
  });

  it("leaves a used refresh token as it is: it is taken again for the rest of its 60 seconds, and never after (D23)", async () => {
    const first = await logInProgram(server, program, await approver());
    const second = await programTokensOf(await refreshProgram(server, program, first.refresh_token));
    server.clock.advance(30 * SECOND);
    const before = await state();
    await expectRevokeAnswer(await revokeAsProgram(server, program, first.refresh_token));
    expect(await state()).toEqual(before);
    server.clock.advance(29 * SECOND);
    const third = await programTokensOf(await refreshProgram(server, program, first.refresh_token));
    server.clock.advance(SECOND);
    await expectProgramRefused(await refreshProgram(server, program, first.refresh_token), REFRESH_REFUSED);
    for (const tokens of [second, third]) {
      await programTokensOf(await refreshProgram(server, program, tokens.refresh_token));
    }
  });

  it("finds the refresh token whatever the hint says, and without one", async () => {
    const by = await approver();
    for (const hint of [{}, { token_type_hint: "refresh_token" }, { token_type_hint: "access_token" }, { token_type_hint: "made-up", more: "ignored" }]) {
      const { refresh_token: refreshToken } = await logInProgram(server, program, by);
      await expectRevokeAnswer(await postAsProgram(server, REVOKE_PATH, program, { ...hint, token: refreshToken }));
      await expectProgramRefused(await refreshProgram(server, program, refreshToken), REFRESH_REFUSED);
    }
  });

  it("and a refresh at the same time never cross: the refresh that comes first gives a pair that lives, and one that comes after is refused", async () => {
    const holding = appPoolHolding(db, 2, /access\.revoke_compatible_refresh_token\(/);
    try {
      const slow = signInApp(holding.database, { clock: testClock(server.clock.now()) });
      const first = await logInProgram(server, program, await approver());
      const late = revokeAsProgram(slow, program, first.refresh_token);
      await untilAtGate(holding.gate, late);
      const second = await programTokensOf(await refreshProgram(server, program, first.refresh_token));
      holding.gate.open();
      await expectRevokeAnswer(await late);
      await programTokensOf(await refreshProgram(server, program, second.refresh_token));
    } finally {
      await holding.pool.end();
    }
    const by = await approver();
    for (let round = 0; round < 5; round += 1) {
      const { refresh_token: refreshToken } = await logInProgram(server, program, by);
      const [revoked, refreshed] = await Promise.all([revokeAsProgram(server, program, refreshToken), refreshProgram(server, program, refreshToken)]);
      await expectRevokeAnswer(revoked);
      if (refreshed.status === 200) {
        // The refresh came first, so the token was used, and the revoke changed nothing.
        await programTokensOf(await refreshProgram(server, program, (await programTokensOf(refreshed)).refresh_token));
      } else {
        await expectProgramRefused(refreshed, REFRESH_REFUSED);
        await expectProgramRefused(await refreshProgram(server, program, refreshToken), REFRESH_REFUSED);
      }
    }
  });

  it("takes the refresh token of a member who is not active, so it stays refused once the member is active again", async () => {
    const admin = await approver();
    const { refresh_token: refreshToken } = await logInProgram(server, program, { session: await sessionIn(server, member.person, alfa.id), id: alfa.id });
    await jsonOf(await calls.updateUser(server, admin.session, member.id, { active: false }));
    await expectRevokeAnswer(await revokeAsProgram(server, program, refreshToken));
    await jsonOf(await calls.updateUser(server, admin.session, member.id, { active: true }));
    await expectProgramRefused(await refreshProgram(server, program, refreshToken), REFRESH_REFUSED);
  });

  it("wants the client to prove itself as the token step does, says so with no challenge, and leaves the token as it is (L20, L24)", async () => {
    const by = await approver();
    const { refresh_token: refreshToken } = await logInProgram(server, program, by);
    const gone = await makeProgram(server, by.session, { name: "Det gamla programmet" });
    expect((await writeAs(server, by.session, "DELETE", `/v1/clients/${gone.clientId}`, undefined)).status).toBe(204);
    const form = { token_type_hint: "refresh_token", token: refreshToken };
    const inTheForm = { ...form, client_id: program.clientId, client_secret: program.clientSecret };
    const before = await state();
    for (const client of [undefined, { clientId: program.clientId, clientSecret: someCompatibleSecret() }, { clientId: "nfg_AbCd1234", clientSecret: program.clientSecret }, gone]) {
      await expectProgramRefused(await postAsProgram(server, REVOKE_PATH, client, form), INVALID_CLIENT);
    }
    await expectProgramRefused(await postAsProgram(server, REVOKE_PATH, undefined, inTheForm), INVALID_CLIENT);
    await expectProgramRefused(await postAsProgram(server, REVOKE_PATH, undefined, form, { authorization: `Bearer ${refreshToken}` }), INVALID_CLIENT);
    // The client comes before the form, as at the token step.
    await expectProgramRefused(await postAsProgram(server, REVOKE_PATH, { clientId: program.clientId, clientSecret: someCompatibleSecret() }, "token=a&token=a"), INVALID_CLIENT);
    expect(await state()).toEqual(before);
    await expectRevokeAnswer(await postAsProgram(server, REVOKE_PATH, undefined, form, { authorization: basicHeader(program.clientId, program.clientSecret).replace("Basic", "BASIC") }));
    await expectProgramRefused(await refreshProgram(server, program, refreshToken), REFRESH_REFUSED);
  });

  it("refuses a form that it cannot read as the token step does, rather than say that a token was revoked, and revokes nothing", async () => {
    const { refresh_token: refreshToken } = await logInProgram(server, program, await approver());
    const before = await state();
    for (const [body, headers, text] of [
      [JSON.stringify({ token: refreshToken }), { "content-type": "application/json" }, "The body must be a form, application/x-www-form-urlencoded."],
      [`token=${refreshToken}${"&".repeat(100)}`, {}, "The form holds more than 100 parameters."],
      [`token=${refreshToken}&token=${refreshToken}`, {}, "A parameter is given more than once."],
      [`token=${refreshToken}&token_type_hint=%FF`, {}, "The form must be text in UTF-8, without U+0000."],
      [`token=${refreshToken}&token=${refreshToken}&token_type_hint=%FF`, {}, "The form must be text in UTF-8, without U+0000."],
    ] as const) {
      await expectProgramRefused(await postAsProgram(server, REVOKE_PATH, program, body, headers), invalidProgramRequest(text));
    }
    expect(await state()).toEqual(before);
    await programTokensOf(await refreshProgram(server, program, refreshToken));
  });

  it("takes a body of up to 1 MiB, and gives a larger one 413 with no body, whoever sends it (D54)", async () => {
    const { refresh_token: refreshToken } = await logInProgram(server, program, await approver());
    for (const client of [program, undefined]) {
      const response = await postAsProgram(server, REVOKE_PATH, client, `token=${refreshToken}&x=`.padEnd(1024 * 1024 + 1, "a"));
      expect(response.status).toBe(413);
      expect(await response.text()).toBe("");
      expect([...response.headers]).toEqual([["cache-control", "no-store"]]);
    }
    await expectRevokeAnswer(await postAsProgram(server, REVOKE_PATH, program, `token=${refreshToken}&x=`.padEnd(1024 * 1024, "a")));
    await expectProgramRefused(await refreshProgram(server, program, refreshToken), REFRESH_REFUSED);
  });

  it("writes nothing in the behandlingshistorik or the Kontoaktivitet, and ends no consent: the issue asks for an entry when a consent is revoked", async () => {
    const { refresh_token: refreshToken } = await logInProgram(server, program, await approver());
    const before = await told();
    await expectRevokeAnswer(await revokeAsProgram(server, program, refreshToken));
    expect(await told()).toEqual(before);
  });

  it("answers no other method, no other path and no page of another site: each gets the app's 404", async () => {
    for (const [method, path] of [
      ["GET", REVOKE_PATH],
      ["HEAD", REVOKE_PATH],
      ["DELETE", REVOKE_PATH],
      ["OPTIONS", REVOKE_PATH],
      ["POST", `${REVOKE_PATH}/`],
      ["POST", "/oauth-v1/Revoke"],
    ] as const) {
      const response = await server.send(path, { method, headers: { origin: "https://elsewhere.example", "access-control-request-method": "POST" } });
      expect(response.status, `${method} ${path}`).toBe(404);
      if (method !== "HEAD") {
        expect((await response.json()) as ProblemBody).toMatchObject({ status: 404, code: "not-found" });
      }
      expect([...response.headers.keys()].filter((name) => name.startsWith("access-control-"))).toEqual([]);
    }
  });

  it("counts in no limit of the request's address: a program that serves many companies sends from one (D35)", async () => {
    const limited = signInApp(pool.database, { clock: testClock(server.clock.now()), options: { trustProxy: true } });
    for (let count = 0; count < 40; count += 1) {
      const response = await postAsProgram(limited, REVOKE_PATH, undefined, {}, { "x-forwarded-for": "198.51.100.8" });
      expect(response.status).toBe(400);
    }
    expect((await limited.send("/oauth-v1/auth", { method: "GET", headers: { "x-forwarded-for": "198.51.100.8" } })).status).toBe(400);
  });

  it("answers a fault of the server with the app's 500, once reported, and never with a revoke that did not happen", async () => {
    const fault = new Error("The test's database is gone.");
    const broken = signInApp({ ...pool.database, lookup: () => Promise.reject(fault) }, { clock: testClock() });
    const response = await revokeAsProgram(broken, program, newCompatibleRefreshToken());
    expect(response.status).toBe(500);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect((await response.json()) as ProblemBody).toMatchObject({ status: 500, code: "internal-error" });
    expect(broken.reports).toEqual([fault]);
  });

  it("leaves no token in an answer that does not give it or in a report, and none in clear in the database", async () => {
    await server.app.afterAnswer.idle();
    expect(server.reports).toEqual([]);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
