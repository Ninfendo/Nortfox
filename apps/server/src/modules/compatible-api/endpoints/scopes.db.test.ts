// SPDX-License-Identifier: AGPL-3.0-only

// The scope of each compatible endpoint (issue #14, E4; plan 2.19): a token
// without it gets 400 with 2000663, whether a person or a service account is
// behind it, and also when the program itself narrowed the token. A token
// that holds the scope alone reaches the endpoint. With no token the answer
// is the 403 with 2000311 and capitalised keys, and with a wrong one the 401
// that carries no code. The endpoints come from the route table that the
// server serves, so the endpoint of a later slice is asked too. The company,
// the people and the program are made up, and each token comes from a real
// login.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool } from "../../../../test/api.ts";
import type { MadeClient } from "../../../../test/clients.ts";
import { accountTokensOf, logInProgram, logInServiceAccount, makeProgram, readAsProgram } from "../../../../test/compatible-login.ts";
import { freshDatabase, type TestDatabase } from "../../../../test/database.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../../test/oauth.ts";
import { expectNoSecretsAtRestFromSignInApps, signInApp, type SignInApp } from "../../../../test/sign-in.ts";
import { apiCompany, type ApiCompany } from "../../../../test/users.ts";
import { COMPATIBLE_ROUTES } from "../routes.ts";

/** Each endpoint that the server serves, with the scope that its operation names. */
const ENDPOINTS = COMPATIBLE_ROUTES.map((route) => ({ method: route.method, path: route.path, scope: String(route.operation["x-nortfox"].scope) }));

/** The scopes that the program may ask for: those of the endpoints, and one that no endpoint has yet. */
const SCOPES = ["companyinformation", "profile", "settings"];

const HEADERS = [
  ["cache-control", "no-store"],
  ["content-type", "application/json"],
];

const SCOPE_MISSING = { status: 400, headers: HEADERS, text: '{"ErrorInformation":{"error":1,"message":"Har inte beh\\u00f6righet f\\u00f6r scope.","code":2000663}}' };
const NO_TOKEN = { status: 403, headers: HEADERS, text: '{"ErrorInformation":{"Error":1,"Message":"Kan inte logga in, access-token eller client-secret saknas.","Code":2000311}}' };
const WRONG_TOKEN = { status: 401, headers: HEADERS, text: '{"message":"unauthorized"}' };

interface Answer {
  readonly status: number;
  readonly headers: [string, string][];
  readonly text: string;
}

async function answerOf(response: Response): Promise<Answer> {
  return { status: response.status, headers: [...response.headers], text: await response.text() };
}

describe("the scope of a compatible endpoint", () => {
  let db: TestDatabase;
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let alfa: ApiCompany;
  let program: MadeClient;

  beforeAll(async () => {
    db = await freshDatabase();
    superuser = await db.admin();
    pool = appPool(db, 4);
    server = signInApp(pool.database);
    alfa = await apiCompany(server, { app: await db.connect("app"), owner: await db.connect("owner") });
    program = await makeProgram(server, alfa.session, { scopes: SCOPES });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  it("is asked of every endpoint that the server serves", () => {
    expect(ENDPOINTS).toEqual([
      { method: "GET", path: "/3/companyinformation", scope: "companyinformation" },
      { method: "GET", path: "/3/me", scope: "profile" },
    ]);
  });

  it.each(ENDPOINTS)("$method $path takes a token with $scope, and refuses one without it, of a person, of a service account and of its client's credentials (E4)", async ({ path, scope }) => {
    const others = SCOPES.filter((other) => other !== scope);
    const [without, alone] = [others.join(" "), scope];
    const tokens = async (scopes: string): Promise<string[]> => [
      (await logInProgram(server, program, alfa, { scope: scopes })).access_token,
      (await logInServiceAccount(server, superuser, program, alfa, scopes.split(" "))).tokens.access_token,
      (await accountTokensOf(server, program, alfa.row.database_number)).access_token,
    ];
    for (const token of await tokens(alone)) {
      expect((await answerOf(await readAsProgram(server, token, path))).status).toBe(200);
    }
    for (const token of await tokens(without)) {
      expect(await answerOf(await readAsProgram(server, token, path))).toEqual(SCOPE_MISSING);
    }
  });

  it.each(ENDPOINTS)("$method $path refuses a token that the program narrowed to settings, though its account holds $scope", async ({ path }) => {
    await logInServiceAccount(server, superuser, program, alfa, SCOPES);
    const { access_token: narrowed } = await accountTokensOf(server, program, alfa.row.database_number, { scope: "settings" });
    const { access_token: whole } = await accountTokensOf(server, program, alfa.row.database_number);
    expect(await answerOf(await readAsProgram(server, narrowed, path))).toEqual(SCOPE_MISSING);
    expect((await answerOf(await readAsProgram(server, whole, path))).status).toBe(200);
  });

  it.each(ENDPOINTS)("$method $path gives no token the 403, with capitalised keys, and a wrong token the 401", async ({ path }) => {
    expect(await answerOf(await server.send(path, { method: "GET" }))).toEqual(NO_TOKEN);
    expect(await answerOf(await readAsProgram(server, "made-up", path))).toEqual(WRONG_TOKEN);
  });

  it("leaves no token in an answer that does not give it or in a report, and none in clear in the database", async () => {
    await server.app.afterAnswer.idle();
    expect(server.reports).toEqual([]);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
