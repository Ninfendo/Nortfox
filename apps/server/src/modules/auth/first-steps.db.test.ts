// SPDX-License-Identifier: AGPL-3.0-only

// F1 (issue 12, "Done when", from the plan): through the API and through
// MCP, a person can create a company, log in with password plus TOTP, and
// invite a second user with a role.
//
// - By REST, on an empty install: the first person completes the setup
//   link, logs in with the password and the TOTP code of the secret that
//   the setup gave, creates a company, chooses it, invites a second user and
//   gives them a role, the program Bokföring with Full behörighet, which
//   makes them a bookkeeper.
// - By MCP: a person with a company, which came by REST since an MCP client
//   needs a company to log in to, logs in through OAuth: at the
//   authorization step the browser signs in with the password and the TOTP
//   code, and approves the client for the company. The client creates a
//   second company as a tool, logs in again through OAuth choosing it, and
//   invites a second user and assigns the program as tools.
//
// The people, the companies and the clients are made up.

import type { Client } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { appPool, callTool, mcpClient, type AppPool } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import {
  approveRequest,
  authorizeOverHttp,
  exchangeCode,
  expectNoTokensButIssuedFromSignInApps,
  redirectParams,
  registerOverHttp,
  someVerifier,
  tokensOf,
  type TokenAnswer,
} from "../../../test/oauth.ts";
import {
  MINUTE,
  TEST_ORIGIN,
  addSignInIdentity,
  challengeOf,
  chooseCompany,
  codeOf,
  expectNoSecretsAtRestFromSignInApps,
  getAs,
  jsonOf,
  passwordStep,
  postAsBrowser,
  setCookiesOf,
  signInApp,
  testClock,
  totpStep,
  writeAs,
  type SignInApp,
} from "../../../test/sign-in.ts";
import { apiCompany } from "../../../test/users.ts";
import { createSetupLink } from "../../setup.ts";
import { base32Decode, totpCode } from "../../auth/totp.ts";

/** Each database the tests made, closed at the end. */
const made: { readonly db: TestDatabase; readonly pool: AppPool }[] = [];

afterAll(async () => {
  for (const { db, pool } of made) {
    await pool.pool.end();
    await db.close();
  }
});

/** A member as getUser gives one: its id, its status and its roles. */
interface UserAnswer {
  readonly id: string;
  readonly status: string;
  readonly roles: readonly string[];
}

describe("the first steps by REST", () => {
  it("by REST, a person completes setup, logs in with password and TOTP, creates a company and invites a second user with a role", async () => {
    const db = await freshDatabase();
    const pool = appPool(db, 4);
    made.push({ db, pool });
    // The database stamps an invitation's time with its own clock, so the server's starts at the same time.
    const server = signInApp(pool.database, { clock: testClock(new Date()) });
    const password = "signes-första-lösenord";

    // The setup link makes the first identity, with its TOTP secret in the answer's otpauth URI.
    const link = await createSetupLink(pool.database, TEST_ORIGIN, server.clock.now());
    const token = new URL(link.url).pathname.split("/").at(-1) ?? "";
    const setup = await jsonOf<{ user: { id: string }; totpEnrolment: { otpauthUri: string } }>(
      await postAsBrowser(server, `/v1/setup/${token}`, { firstName: "Signe", lastName: "Ek", email: "signe.ek@example.com", password }),
      201,
    );
    const secret = base32Decode(new URL(setup.totpEnrolment.otpauthUri).searchParams.get("secret") ?? "");
    if (secret === undefined) {
      throw new Error("The setup gave no TOTP secret.");
    }

    // The password, then the TOTP code, give the session.
    const challenge = await challengeOf(await passwordStep(server, "signe.ek@example.com", password));
    const signedIn = await totpStep(server, challenge, totpCode(secret, server.clock.now()));
    expect(signedIn.status).toBe(204);
    const session = setCookiesOf(signedIn)["__Host-nortfox-session"]?.value ?? "";
    expect(await jsonOf<{ user: { id: string } }>(await getAs(server, session, "/v1/me"))).toMatchObject({ user: { id: setup.user.id } });

    // The company, which makes the person its owner, and its choice.
    const company = await jsonOf<{ id: string; name: string }>(await writeAs(server, session, "POST", "/v1/companies", { name: "Testbolaget Alfa AB", organizationNumber: "556000-0167" }), 201);
    expect((await chooseCompany(server, session, company.id)).status).toBe(200);
    expect(await jsonOf<{ membership: { roles: string[] } }>(await getAs(server, session, "/v1/me"))).toMatchObject({ membership: { roles: ["owner"] } });

    // A second user, invited and given the role of a bookkeeper.
    const invited = await jsonOf<UserAnswer>(await writeAs(server, session, "POST", "/v1/users", { firstName: "Klara", lastName: "Ny", email: "klara.ny@example.com" }), 201);
    expect(invited.status).toBe("invited");
    expect(server.mail.lastTo("klara.ny@example.com").subject).toBe("Inbjudan till Testbolaget Alfa AB i NortFox");
    await jsonOf(await writeAs(server, session, "PUT", `/v1/users/${invited.id}/programs/bookkeeping`, { full: true }));
    expect(await jsonOf<UserAnswer>(await getAs(server, session, `/v1/users/${invited.id}`))).toMatchObject({ id: invited.id, status: "invited", roles: ["bookkeeper"] });

    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db, { passwords: [password], totpSecrets: [secret] });
  });
});

describe("the first steps by MCP", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let server: SignInApp;

  /**
   * An MCP client's login through the browser's authorization step: the
   * browser has the session `session`, or signs in at the step with the
   * person's password and TOTP code, and approves the client for
   * `companyId`. Gives the client's tokens and the browser's session.
   */
  async function logInThroughOAuth(person: Awaited<ReturnType<typeof addSignInIdentity>>, companyId: string, session?: string): Promise<{ tokens: TokenAnswer; session: string }> {
    const clientId = await registerOverHttp(server);
    const verifier = someVerifier();
    const opened = await authorizeOverHttp(server, clientId, verifier, { scope: "companyinformation companies users" });
    let browser = session;
    if (browser === undefined) {
      // A minute after the last sign-in, so a new TOTP code comes.
      server.clock.advance(MINUTE);
      const challenge = await challengeOf(await passwordStep(server, person.email, person.password, { cookies: { login: opened.binding } }));
      const signedIn = await totpStep(server, challenge, codeOf(person, server.clock.now()), { cookies: { login: opened.binding } });
      expect(signedIn.status).toBe(204);
      browser = setCookiesOf(signedIn)["__Host-nortfox-session"]?.value ?? "";
    }
    const approved = await jsonOf<{ redirectTo: string }>(
      await approveRequest(server, browser, opened.request, { companyId, scopes: ["companyinformation", "companies", "users"] }, { login: opened.binding }),
    );
    const { code } = redirectParams(approved.redirectTo);
    return { tokens: await tokensOf(await exchangeCode(server, clientId, code ?? "", verifier)), session: browser };
  }

  it("by MCP, a person with a company logs in through OAuth with password and TOTP, creates a second company as a tool, logs in again through OAuth choosing it, and invites a second user and assigns a program as tools", async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    const pool = appPool(db, 4);
    made.push({ db, pool });
    // The database stamps an invitation's time with its own clock, so the server's starts at the same time.
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    const person = await addSignInIdentity(owner, { twoStep: "every_login" });
    const first = await apiCompany(server, { app, owner }, "Testbolaget Alfa AB", person);

    // The first login, with the password and the TOTP code at the step.
    const login = await logInThroughOAuth(person, first.id);
    const client = await mcpClient(server.app, { token: login.tokens.access_token });
    const second = await callTool(client, "createCompany", { name: "Testbolaget Beta AB", organizationNumber: "556000-0167", idempotencyKey: "make-beta" });
    await client.close();
    expect(second).toMatchObject({ isError: false, structured: { name: "Testbolaget Beta AB" } });
    const beta = (second.structured as { id: string }).id;

    // The second login, by the same browser, choosing the new company.
    const again = await logInThroughOAuth(person, beta, login.session);
    const inBeta = await mcpClient(server.app, { token: again.tokens.access_token });
    try {
      expect(await callTool(inBeta, "getCompany")).toMatchObject({ isError: false, structured: { id: beta } });
      const invited = await callTool(inBeta, "inviteUser", { firstName: "Klara", lastName: "Ny", email: "klara.ny@example.com", idempotencyKey: "invite-klara" });
      expect(invited).toMatchObject({ isError: false, structured: { status: "invited" } });
      const memberId = (invited.structured as { id: string }).id;
      expect(await callTool(inBeta, "assignProgram", { memberId, program: "bookkeeping", full: true, idempotencyKey: "klara-books" })).toMatchObject({ isError: false });
      expect(await callTool(inBeta, "getUser", { memberId })).toMatchObject({ isError: false, structured: { id: memberId, roles: ["bookkeeper"] } });
    } finally {
      await inBeta.close();
    }
    expect(server.mail.lastTo("klara.ny@example.com").subject).toBe("Inbjudan till Testbolaget Beta AB i NortFox");

    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
