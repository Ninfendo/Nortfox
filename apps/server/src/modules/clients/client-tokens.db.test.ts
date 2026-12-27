// SPDX-License-Identifier: AGPL-3.0-only

// What a change of a client of the compatible API does to the tokens it
// gave (slice 2e, Clients 2 and 3; plan 2.12, 2.14; P11's half, L7). A
// deletion stops every one of them on the next request, in every company
// that activated the client, and the client no longer proves itself. A
// change leaves each consent with the scopes it was given, a person's and a
// service account's: the program gets new scopes with a new activation, and
// what it holds goes on. A new secret ends the old one at once, and no
// token. The companies, the people and the programs are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool } from "../../../test/api.ts";
import { sendSecretWrite, type MadeClient } from "../../../test/clients.ts";
import {
  PROGRAM_PLAIN,
  PROGRAM_REFUSALS,
  accountTokensOf,
  approveProgram,
  approveServiceAccount,
  askForAccount,
  compatibleQuery,
  exchangeProgramCode,
  expectNamesNobody,
  expectProgramRefused,
  expectReads,
  expectRevokeAnswer,
  getAuthorizationStep,
  logInProgram,
  makeProgram,
  programTokensOf,
  readAsProgram,
  refreshProgram,
  revokeAsProgram,
  type ProgramClient,
} from "../../../test/compatible-login.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { challengeOf, expectNoTokensButIssuedFromSignInApps, someVerifier } from "../../../test/oauth.ts";
import { expectNoSecretsAtRestFromSignInApps, getAs, jsonOf, signInApp, testClock, writeAs, type SignInApp } from "../../../test/sign-in.ts";
import { apiCompany, newMember, sessionIn, type ApiCompany } from "../../../test/users.ts";

const { client: INVALID_CLIENT, refreshToken: REFRESH_REFUSED } = PROGRAM_REFUSALS;

describe("a client's tokens and the client", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Finds a service account, past row level security. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  /** Alfa registers the clients; Alfa and Beta activate them. */
  let alfa: ApiCompany;
  let beta: ApiCompany;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    // The database's clock ends an invitation, so the server's starts there.
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    alfa = await apiCompany(server, { app, owner }, "Testbolaget Alfa AB");
    beta = await apiCompany(server, { app, owner }, "Testbolaget Beta AB");
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** Changes a client with updateClient, as Alfa's system administrator. */
  async function change(client: MadeClient, body: Readonly<Record<string, unknown>>): Promise<void> {
    await jsonOf(await writeAs(server, alfa.session, "PATCH", `/v1/clients/${client.clientId}`, body));
  }

  /** The scopes of the live consents of `client` that `session` lists. */
  async function scopesListed(session: string, client: MadeClient): Promise<(readonly string[])[]> {
    const { items } = await jsonOf<{ items: { client: { clientId: string }; scopes: string[] }[] }>(await getAs(server, session, "/v1/consents?limit=500"));
    return items.filter((item) => item.client.clientId === client.clientId).map((item) => item.scopes);
  }

  it("a deletion stops every token that the client gave on the next request, in each company that activated it, and no other client's (P11)", async () => {
    const program = await makeProgram(server, alfa.session, { name: "Orderprogrammet" });
    const other = await makeProgram(server, alfa.session, { name: "Lönesystemet" });
    const member = await newMember(server, { app, owner }, beta);
    const asMember = { session: await sessionIn(server, member.person, beta.id), id: beta.id };
    // Alfa's owner twice, so an access token of a replaced consent lives too; Beta's owner; and a member of Beta, whose code waits.
    const replaced = await logInProgram(server, program, alfa);
    const logins = [await logInProgram(server, program, alfa), await logInProgram(server, program, beta)];
    const code = await approveProgram(server, program, asMember);
    const others = [await logInProgram(server, other, alfa), await logInProgram(server, other, beta)];
    for (const tokens of [replaced, ...logins, ...others]) {
      await expectReads(server, tokens.access_token);
    }

    expect((await writeAs(server, alfa.session, "DELETE", `/v1/clients/${program.clientId}`, undefined)).status).toBe(204);
    for (const tokens of [replaced, ...logins]) {
      await expectNamesNobody(server, tokens.access_token);
      await expectProgramRefused(await refreshProgram(server, program, tokens.refresh_token), INVALID_CLIENT);
      await expectProgramRefused(await revokeAsProgram(server, program, tokens.refresh_token), INVALID_CLIENT);
      // Another client of the same company cannot use them either.
      await expectProgramRefused(await refreshProgram(server, other, tokens.refresh_token), REFRESH_REFUSED);
    }
    await expectProgramRefused(await exchangeProgramCode(server, program, code), INVALID_CLIENT);
    for (const tokens of others) {
      await expectReads(server, tokens.access_token);
      await programTokensOf(await refreshProgram(server, other, tokens.refresh_token));
    }
  });

  it("a change leaves the consents with the scopes they were given, and their tokens go on: a program gets others with a new activation (L7)", async () => {
    const program = await makeProgram(server, alfa.session, { name: "Kassasystemet" });
    const tokens = await logInProgram(server, program, beta);
    const waiting = await approveProgram(server, program, alfa);
    // Fewer scopes, one more, another name, another redirect URI, and PKCE.
    await change(program, { name: "Kassa och lager", scopes: ["profile", "bookkeeping"], redirectUri: "https://kassa.example.org/svar", pkceRequired: true });
    expect(await scopesListed(beta.session, program)).toEqual([["companyinformation", "profile"]]);
    await expectReads(server, tokens.access_token);
    const refreshed = await programTokensOf(await refreshProgram(server, program, tokens.refresh_token));
    expect(refreshed.scope).toBe("companyinformation profile");
    await expectReads(server, refreshed.access_token);
    // A code given before the change is worth what its consent holds.
    expect((await programTokensOf(await exchangeProgramCode(server, program, waiting))).scope).toBe("companyinformation profile");
    // The scope that was taken away is asked for no more, and a new activation gives the ones asked now.
    const asking = await getAuthorizationStep(server, compatibleQuery(program.clientId, { scope: "companyinformation" }));
    expect({ status: asking.status, text: await asking.text() }).toEqual({ status: 400, text: "An unsupported scope was requested" });
    const verifier = someVerifier();
    const code = await approveProgram(server, program, beta, { scope: "profile", code_challenge: challengeOf(verifier), code_challenge_method: "S256" });
    const next = await programTokensOf(await exchangeProgramCode(server, program, code, { code_verifier: verifier }));
    expect(next.scope).toBe("profile");
    expect(await scopesListed(beta.session, program)).toEqual([["profile"]]);
    expect((await readAsProgram(server, next.access_token)).status).toBe(400);
  });

  it("a change leaves a service account's consent with the scopes it was given: its client credentials and a code that waits give those, and no scope that the client got since (L7)", async () => {
    const program = await makeProgram(server, alfa.session, { name: "Lagersystemet" });
    const { code: waiting } = await approveServiceAccount(server, superuser, program, alfa, ["companyinformation", "profile"]);
    await change(program, { scopes: ["profile", "bookkeeping"] });
    const tenantId = alfa.row.database_number;
    const tokens = await accountTokensOf(server, program, tenantId);
    expect(tokens.scope).toBe("companyinformation profile");
    await expectReads(server, tokens.access_token);
    // The scope that the client got since is not the account's.
    await expectProgramRefused(await askForAccount(server, program, tenantId, { scope: "bookkeeping" }), {
      type: PROGRAM_PLAIN,
      body: '{"error":"invalid_scope","error_description":"An unsupported scope was requested"}',
    });
    expect(await scopesListed(alfa.session, program)).toEqual([["companyinformation", "profile"]]);
    const exchanged = await programTokensOf(await exchangeProgramCode(server, program, waiting));
    expect(exchanged.scope).toBe("companyinformation profile");
    await expectReads(server, exchanged.access_token);
  });

  it("a new secret ends the old one at once at both endpoints, and the tokens go on under the new one", async () => {
    const program = await makeProgram(server, alfa.session, { name: "Bokslutsprogrammet" });
    const tokens = await logInProgram(server, program, beta);
    const code = await approveProgram(server, program, alfa);
    const answer = await sendSecretWrite(server, alfa.session, `/v1/clients/${program.clientId}/secret`, undefined);
    const { clientSecret } = answer.body as { readonly clientSecret: string };
    const renewed: ProgramClient = { clientId: program.clientId, clientSecret };
    expect(clientSecret).not.toBe(program.clientSecret);
    await expectProgramRefused(await refreshProgram(server, program, tokens.refresh_token), INVALID_CLIENT);
    await expectProgramRefused(await exchangeProgramCode(server, program, code), INVALID_CLIENT);
    await expectProgramRefused(await revokeAsProgram(server, program, tokens.refresh_token), INVALID_CLIENT);
    await expectReads(server, tokens.access_token);
    await programTokensOf(await exchangeProgramCode(server, renewed, code));
    const { refresh_token: refreshToken } = await programTokensOf(await refreshProgram(server, renewed, tokens.refresh_token));
    await expectRevokeAnswer(await revokeAsProgram(server, renewed, refreshToken));
    await expectProgramRefused(await refreshProgram(server, renewed, refreshToken), REFRESH_REFUSED);
  });

  it("leaves no token in an answer that does not give it or in a report, and none in clear in the database", async () => {
    await server.app.afterAnswer.idle();
    expect(server.reports).toEqual([]);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
