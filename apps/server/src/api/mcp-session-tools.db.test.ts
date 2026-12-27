// SPDX-License-Identifier: AGPL-3.0-only

// T10's halves for slice 2c's parts so far, generated from the
// registry: through /mcp, every operation that serves the browser's session
// (session "flow"), selectCompany, getInvitation, acceptInvitation, the
// three of the MCP login's authorization step, a signed-out person's
// recovery and password reset, the three of the BankID sign-in and the two
// of the OIDC sign-in among them, keeps its tool,
// which refuses every call with 403 browser-only before it reads an argument
// (open point 18). So an MCP client can never approve its own consent. Each
// tool is called by an MCP client with a real MCP token, with arguments that
// succeed by REST, from test/operation-arguments.ts, and with the browser's
// session cookie, and the login cookie of an authorization request, of a
// BankID login order, which the fake BankID provider completed, or of an OIDC
// sign-in, which the test identity provider sent back: the call changes
// nothing, and the same arguments then succeed by REST, with the operation's
// success status. A refused OIDC sign-in answers 303 too, so the start must
// go to the provider, and the callback to the start page with a session,
// with no error in either address.
// completeSetup's setup link works only on an install with no identity,
// where no MCP token can exist: there /mcp refuses its call with 401 before
// it reads it, and once the setup has made a person, a token's call of the
// tool gets browser-only too. No tool result holds a token of any kind. The
// closing scan also reads every answer, report and mail of the REST calls,
// and the tool results, for the passwords, the codes and the recovery codes
// that the calls sent, confirmBankIdLogin's real password among them (issue
// #105). The test fails when a registry operation has no arguments, so each
// later part's session operations are checked here too.

import { REGISTRY, fullPermissions, successStatus, type Operation, type Program } from "@nortfox/contract";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MCP_ERAS, appPool, callTool, mcpClient, postToolCall, type AppPool } from "../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../test/database.ts";
import { addGrant } from "../../test/grants.ts";
import { addCompanyWithOwner } from "../../test/ledger.ts";
import { addMembership, type Company } from "../../test/memberships.ts";
import { OPERATION_ARGUMENTS, restRequestOf, type ArgumentsFixture } from "../../test/operation-arguments.ts";
import { invitationTokenIn } from "../../test/mail.ts";
import { someEmail } from "../../test/identities.ts";
import { authorizeOverHttp, expectNoTokensButIssuedFromSignInApps, mcpLogin, registerOverHttp, someVerifier } from "../../test/oauth.ts";
import { makeRecoveryCode, resetTokenFor } from "../../test/profile.ts";
import { apiCompany } from "../../test/users.ts";
import { BANKID_PACE_MS, collectLogin, freeNumber, someStartAddress, startedLogin, turnOnBankId } from "../../test/bankid.ts";
import { TestIdentityProvider } from "../../test/identity-provider.ts";
import { expectSignedIn, oidcLoginOf } from "../../test/oidc.ts";
import { expectNoSecretsInAnswers, expectNoTokens } from "../../test/secrets.ts";
import {
  MINUTE,
  TEST_ORIGIN,
  addSignInIdentity,
  challengeOf,
  chooseCompany,
  codeOf,
  cookieHeader,
  expectNoSecretsAtRestFromSignInApps,
  jsonOf,
  passwordStep,
  sentSecrets,
  signIn,
  signInApp,
  testClock,
  writeAs,
  type SignInApp,
  type TestIdentity,
} from "../../test/sign-in.ts";
import { createSetupLink } from "../setup.ts";

const SESSION_OPERATIONS: readonly Operation[] = REGISTRY.filter((operation) => operation["x-nortfox"].session === "flow");

const BROWSER_ONLY = {
  type: "about:blank",
  title: "Forbidden",
  status: 403,
  detail: "Den här åtgärden hör till webbläsarens inloggning. En MCP-klient loggar in genom OAuth.",
  code: "browser-only",
};

/** What the database holds of sign-ins and company choices: a call that changes nothing leaves it as it was. */
async function signInRows(owner: Client): Promise<string> {
  const found = await owner.query<{ rows: string }>(
    `SELECT pg_catalog.jsonb_build_array(
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.identities AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.setup_tokens AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.login_challenges AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.sessions AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.subject, t.kind) FROM access.attempt_counters AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.account_events AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.idempotency_keys AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.identity_id, t.chosen_company_id) FROM access.recent_companies AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.events AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.memberships AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.contact_company_id, t.membership_id) FROM access.membership_contacts AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.invitations AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.invitation_links AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.oauth_requests AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.consents AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.oauth_codes AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.compatible_requests AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.compatible_codes AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.compatible_access_tokens AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.compatible_refresh_tokens AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.identity_id) FROM access.password_credentials AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.known_devices AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.reset_tokens AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.recovery_codes AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.email_changes AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.bankid_orders AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.oidc_requests AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.oidc_links AS t)
     )::text AS rows`,
  );
  return found.rows[0]?.rows ?? "";
}

describe("the session operations on /mcp", () => {
  let db: TestDatabase;
  let owner: Client;
  let app: Client;
  /** Reads every row past row level security, the company tables' too, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  /** The test identity provider of the OIDC sign-in's arguments. */
  let idp: TestIdentityProvider;
  const results: unknown[] = [];
  const people: TestIdentity[] = [];
  /** The MCP token that the calls carry: a client's of a person who owns a company of their own, with every scope, made at the first call that needs it. */
  let mcpToken: string | undefined;

  beforeAll(async () => {
    db = await freshDatabase();
    owner = await db.connect("owner");
    app = await db.connect("app");
    superuser = await db.admin();
    pool = appPool(db, 4);
    idp = await TestIdentityProvider.start(TEST_ORIGIN);
    // The database stamps an invitation's time with its own clock, so the server's starts at the same time.
    server = signInApp(pool.database, { clock: testClock(new Date()), options: { oidc: idp.providers() } });
  });

  /** The MCP token that the calls carry, made at the first call. */
  async function callerToken(): Promise<string> {
    if (mcpToken === undefined) {
      const caller = await apiCompany(server, { app, owner }, "Testbolaget Klient AB");
      mcpToken = (await mcpLogin(server, caller.session, caller.id)).tokens.access_token;
    }
    return mcpToken;
  }

  /** Calls the tool of `operation` with `args` and the browser's `cookie`, by an MCP client of each era with `token`, and expects browser-only. */
  async function expectBrowserOnly(token: string, operation: Operation, args: Readonly<Record<string, unknown>>, cookie: Readonly<Record<string, string>>): Promise<void> {
    for (const era of MCP_ERAS) {
      const client = await mcpClient(server.app, { era, token, ...(cookie["cookie"] === undefined ? {} : { cookie: cookie["cookie"] }) });
      const answer = await callTool(client, operation.operationId, args);
      results.push(answer);
      expect(answer).toEqual({ isError: true, structured: BROWSER_ONLY });
      await client.close();
    }
  }

  afterAll(async () => {
    await idp.close();
    await pool.pool.end();
    await db.close();
  });

  /** The company that companyOf made last for each person. */
  const companies = new Map<string, Company>();
  /** The login cookie of each authorization request, BankID login order and OIDC sign-in that the fixture opened, by the request's or the order's id, or the OIDC request's state. */
  const logins = new Map<string, string>();
  /** The real password of each person whose first BankID login waits at the password step, which confirmBankIdLogin's arguments take. */
  const confirmedPasswords: string[] = [];

  const fixture: ArgumentsFixture = {
    setupToken: async () => {
      const link = await createSetupLink(pool.database, TEST_ORIGIN, server.clock.now());
      return new URL(link.url).pathname.split("/").at(-1) ?? "";
    },
    person: async () => {
      const person = await addSignInIdentity(owner, { twoStep: "every_login" });
      people.push(person);
      return person;
    },
    challenge: async () => {
      const person = await fixture.person();
      const challenge = await challengeOf(await passwordStep(server, person.email, person.password));
      return { challenge, code: codeOf(person, server.clock.now()) };
    },
    companyOf: async (person) => {
      const made = await addCompanyWithOwner(app, { actor: person.id, kind: "user" }, { name: "Testbolaget My AB" });
      companies.set(person.id, { ...made, id: made.row.company_id, asOwner: { actor: person.id, kind: "user" } });
      return made.row.company_id;
    },
    memberOf: async (person, program) => {
      const company = companies.get(person.id);
      if (company === undefined) {
        throw new Error("The fixture made no company for the person.");
      }
      const member = await addMembership(app, owner, company);
      if (program !== undefined) {
        await addGrant(app, company, member, program, fullPermissions(program as Program));
      }
      return member;
    },
    invitedOf: async (person) => {
      const company = companies.get(person.id);
      if (company === undefined) {
        throw new Error("The fixture made no company for the person.");
      }
      server.clock.advance(MINUTE);
      const { session } = await signIn(server, person);
      expect((await chooseCompany(server, session, company.id)).status).toBe(200);
      const invited = await jsonOf<{ id: string }>(await writeAs(server, session, "POST", "/v1/users", { firstName: "Tove", lastName: "Ny", email: someEmail() }), 201);
      return invited.id;
    },
    invitationToken: async () => {
      const inviter = await fixture.person();
      await fixture.companyOf(inviter);
      await fixture.invitedOf(inviter);
      const sent = server.mail.messages.at(-1);
      if (sent === undefined) {
        throw new Error("The invitation sent no mail.");
      }
      return invitationTokenIn(sent);
    },
    joinedCompanyOf: async (person) => {
      const other = await fixture.person();
      const made = await addCompanyWithOwner(app, { actor: other.id, kind: "user" }, { name: "Testbolaget Ny AB" });
      await addMembership(app, owner, { ...made, id: made.row.company_id, asOwner: { actor: other.id, kind: "user" } }, { user: person.id });
      return made.row.company_id;
    },
    tokenOf: () => Promise.reject(new Error("No operation that serves the browser's session takes an API token.")),
    authorizationRequest: async () => {
      const opened = await authorizeOverHttp(server, await registerOverHttp(server), someVerifier());
      logins.set(opened.request, opened.binding);
      return opened.request;
    },
    clientOf: () => Promise.reject(new Error("No operation that serves the browser's session takes a client of the compatible API.")),
    consentOf: () => Promise.reject(new Error("No operation that serves the browser's session takes a consent.")),
    emailCodeOf: () => Promise.reject(new Error("No operation that serves the browser's session takes the code of a new e-mail address.")),
    totpCodeOf: () => Promise.reject(new Error("No operation that serves the browser's session takes a code of a new TOTP secret.")),
    resetToken: async () => resetTokenFor(server, (await fixture.person()).email),
    recoveryCode: async () => {
      const person = await fixture.person();
      const { session } = await signIn(server, person);
      return { identifier: person.email, recoveryCode: await makeRecoveryCode(server, session, person.password) };
    },
    bankIdLogin: async () => {
      const { number } = await bankIdPerson(true);
      const order = await startedLogin(server);
      server.bankId.complete(order, number);
      logins.set(order.orderId, order.login);
      return order.orderId;
    },
    bankIdFirstLogin: async () => {
      const { person, number } = await bankIdPerson(false);
      const order = await startedLogin(server);
      server.bankId.complete(order, number);
      server.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectLogin(server, order.orderId, order.login))).toEqual({ status: "password-step" });
      logins.set(order.orderId, order.login);
      confirmedPasswords.push(person.password);
      return { orderId: order.orderId, password: person.password };
    },
    bankIdSessionOf: () => Promise.reject(new Error("No operation that serves the browser's session takes a session from a BankID login.")),
    bankIdVerificationOf: () => Promise.reject(new Error("No operation that serves the browser's session takes a BankID verification order.")),
    oidcLogin: async () => {
      const { login, ...back } = await oidcLoginOf(server, idp, await fixture.person());
      logins.set(back.state, login);
      return back;
    },
    oidcLinkOf: () => Promise.reject(new Error("No operation that serves the browser's session takes an OIDC link.")),
    oidcLinkedOf: () => Promise.reject(new Error("No operation that serves the browser's session takes an OIDC link.")),
  };

  /** A new person with a free personnummer of the fixture list, with BankID on or not yet. */
  async function bankIdPerson(on: boolean): Promise<{ readonly person: TestIdentity; readonly number: string }> {
    const number = await freeNumber(owner);
    const person = await addSignInIdentity(owner, { twoStep: "every_login", personalIdentityNumber: number });
    people.push(person);
    if (on) {
      await turnOnBankId(owner, person.id);
    }
    return { person, number };
  }

  it("covers every session operation, and every operation of the registry has its arguments", () => {
    expect(SESSION_OPERATIONS.map((operation) => operation.operationId)).toEqual([
      "completeSetup",
      "loginWithPassword",
      "verifyTotp",
      "logout",
      "getSession",
      "selectCompany",
      "getInvitation",
      "acceptInvitation",
      "getAuthorizationRequest",
      "approveAuthorizationRequest",
      "denyAuthorizationRequest",
      "useRecoveryCode",
      "requestPasswordReset",
      "resetPassword",
      "startBankIdLogin",
      "collectBankIdLogin",
      "cancelBankIdLogin",
      "confirmBankIdLogin",
      "startOidcLogin",
      "completeOidcLogin",
    ]);
    expect(Object.keys(OPERATION_ARGUMENTS).sort()).toEqual(REGISTRY.map((operation) => operation.operationId).sort());
  });

  it.each(SESSION_OPERATIONS.map((operation) => [operation.operationId, operation] as const))(
    "%s's tool refuses every call with browser-only, with arguments that succeed by REST, and changes nothing",
    async (_id, operation) => {
      const argumentsOf = OPERATION_ARGUMENTS[operation.operationId];
      if (argumentsOf === undefined) {
        throw new Error(`${operation.operationId} has no arguments in test/operation-arguments.ts.`);
      }
      // The browser's session rides along in the cookie: /mcp never reads it.
      const actor = operation["x-nortfox"].permission === "signed-in" ? await fixture.person() : undefined;
      const signedIn = actor === undefined ? undefined : await signIn(server, actor);
      const args = await argumentsOf(fixture, actor);
      // An authorization request's operations, a BankID login order's and an OIDC sign-in's callback work only with the login cookie of the browser that started it.
      const bound = args["requestId"] ?? args["orderId"] ?? args["state"];
      const login = typeof bound === "string" ? logins.get(bound) : undefined;
      const cookie = cookieHeader({ ...(signedIn === undefined ? {} : { session: signedIn.session }), ...(login === undefined ? {} : { login }) });
      // A setup link works only on an install with no identity, where no MCP token can exist yet: /mcp refuses its call with 401 before it reads it.
      const emptyInstall = operation.operationId === "completeSetup";
      const token = emptyInstall ? undefined : await callerToken();
      const before = await signInRows(superuser);
      if (token === undefined) {
        for (const era of MCP_ERAS) {
          expect((await postToolCall(server.app, era, operation.operationId, args, cookie)).status).toBe(401);
        }
      } else {
        await expectBrowserOnly(token, operation, args, cookie);
      }
      expect(await signInRows(superuser)).toBe(before);
      // The same arguments succeed by REST, from an address of the request's own, as a server on Node always has: a BankID start sends it to BankID.
      const { path, init } = restRequestOf(operation, args);
      const response = await server.send(
        path,
        { ...init, headers: { ...(init.headers as Record<string, string>), ...cookie, origin: TEST_ORIGIN } },
        { incoming: { socket: { remoteAddress: someStartAddress() } } },
      );
      expect(response.status, await response.clone().text()).toBe(successStatus(operation));
      // A refused OIDC sign-in answers 303 too, to a page with its code in error: so a 303 counts only at a success's address.
      if (successStatus(operation) === 303) {
        const location = new URL(String(response.headers.get("location")));
        expect(location.searchParams.get("error"), location.href).toBeNull();
      }
      if (operation.operationId === "startOidcLogin") {
        const location = new URL(String(response.headers.get("location")));
        expect(`${location.origin}${location.pathname}`).toBe(`${idp.issuerOf("test-idp")}/auth`);
      }
      if (operation.operationId === "completeOidcLogin") {
        await expectSignedIn(response);
      }
      if (emptyInstall) {
        // Once the install has a person, an MCP client's token reaches the tool, which refuses the call and changes nothing.
        const later = await callerToken();
        const after = await signInRows(superuser);
        await expectBrowserOnly(later, operation, args, cookie);
        expect(await signInRows(superuser)).toBe(after);
      }
    },
  );

  it("gives no tool result that holds a token, a password or a code, no answer, report or mail that holds a secret it does not carry, and leaves no secret in clear", async () => {
    // A password reset link's work runs after its answer.
    await server.app.afterAnswer.idle();
    expect(results).toHaveLength(2 * SESSION_OPERATIONS.length);
    expectNoTokens(results);
    // The answers, the reports and the mails of the REST calls: the passwords, the codes and the recovery codes that the calls sent, confirmBankIdLogin's real password among them (issue #105).
    const sent = sentSecrets();
    expect(sent.passwords).toEqual(expect.arrayContaining([...confirmedPasswords, "signes-första-lösenord", "sixtens-lösenord"]));
    expect(confirmedPasswords).toHaveLength(1);
    expectNoTokensButIssuedFromSignInApps();
    // The tool results, which /mcp answers past the sign-in app's record: no password or code that a call sent rode back.
    expectNoSecretsInAnswers(
      results.map((result) => JSON.stringify(result)),
      [],
      { passwords: sent.passwords, codes: sent.codes },
    );
    await expectNoSecretsAtRestFromSignInApps(db, { passwords: [...people.map((person) => person.password), "signes-första-lösenord", "sixtens-lösenord"] });
  });
});
