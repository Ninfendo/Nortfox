// SPDX-License-Identifier: AGPL-3.0-only

// T4 and the person's step of the MCP login (issue 12, OAuth for MCP clients
// 3; "Done when", Tokens and MCP clients). An MCP client sends its person's
// browser to the authorization endpoint, which opens a request and binds it
// to a new login cookie. In that browser the person signs in with a password
// and the same second step as any password login, and then reads the request
// (getAuthorizationRequest), approves it in a company with some or all of
// the scopes asked (approveAuthorizationRequest), or denies it
// (denyAuthorizationRequest). Each of the three works only with the login
// cookie of the browser that started the request, and a request is
// approved or denied once. Every redirect back to the client names the
// issuer (RFC 9207), on success and on error. A session from a BankID login
// approves no request (T16, the owner's choice G of 2026-12-01). A sign-in
// names the client as its application only when it passes the id of a live
// request that the same browser started (H4, the owner's choice B): an MCP
// client's or, since slice 2e, a compatible client's, whose own step is
// compatible-step.db.test.ts's. The people, the companies and the clients
// are made up.

import { randomUUID } from "node:crypto";
import { SCOPES } from "@nortfox/contract";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, appPoolHolding, appPoolRewriting, untilAtGate, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { BANKID_PACE_MS, bankIdSignIn, collectLogin, confirmLogin, freeNumber, startedLogin, turnOnBankId } from "../../../test/bankid.ts";
import { CLIENT_KINDS } from "../../../test/client-kinds.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { deleteIdentity } from "../../../test/identities.ts";
import { addCompanyWithOwner } from "../../../test/ledger.ts";
import { aCompany, addMembership, changeMembership } from "../../../test/memberships.ts";
import {
  REDIRECT_URI,
  approveRequest,
  approveThroughStep,
  authorizationQuery,
  authorizeOverHttp,
  denyRequest,
  exchangeCode,
  expectNoTokensButIssuedFromSignInApps,
  getAuthorize,
  getRequest,
  redirectParams,
  registerOverHttp,
  someVerifier,
  tokensOf,
  type AuthorizationRequestAnswer,
  type OpenedOverHttp,
} from "../../../test/oauth.ts";
import {
  MINUTE,
  TEST_ORIGIN,
  addSignInIdentity,
  challengeOf,
  codeOf,
  expectNoSecretsAtRestFromSignInApps,
  jsonOf,
  passwordStep,
  postAsBrowser,
  setCookiesOf,
  signIn,
  signInApp,
  testClock,
  totpStep,
  wrongCodeOf,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { asToken, makeApiToken } from "../../../test/tokens.ts";
import { apiCompany } from "../../../test/users.ts";
import { tokenHash } from "../../auth/tokens.ts";

/** The one answer of a request that does not work, whatever the reason. */
const REQUEST_INVALID: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Auktoriseringsbegäran fungerar inte: den är okänd, redan godkänd eller nekad, äldre än 10 minuter eller startades i en annan webbläsare.",
  code: "authorization-request-invalid",
};

/** A login cookie that no request is bound to. */
const STRANGE_LOGIN = `nfl_${"A".repeat(43)}`;

describe("the person's step of the MCP login", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    server = signInApp(pool.database, { clock: testClock() });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** A company that `person` owns. */
  async function companyOf(person: TestIdentity, name = "Testbolaget Alfa AB"): Promise<string> {
    return (await addCompanyWithOwner(app, { actor: person.id, kind: "user" }, { name })).row.company_id;
  }

  /** A person who can sign in, with a company of their own and a session, a minute after the last sign-in. */
  async function signedIn(): Promise<{ readonly person: TestIdentity; readonly company: string; readonly session: string }> {
    const person = await addSignInIdentity(owner);
    const company = await companyOf(person);
    server.clock.advance(MINUTE);
    return { person, company, session: (await signIn(server, person)).session };
  }

  /** A new request of a new client, opened through the authorization endpoint: what the browser got. */
  async function opened(extra: Readonly<Record<string, string>> = {}): Promise<OpenedOverHttp & { readonly clientId: string; readonly verifier: string }> {
    const clientId = await registerOverHttp(server);
    const verifier = someVerifier();
    return { ...(await authorizeOverHttp(server, clientId, verifier, extra)), clientId, verifier };
  }

  /** How many codes the database holds of the client `clientId`. */
  async function codesOf(clientId: string): Promise<number> {
    const found = await superuser.query<{ count: string }>(
      `SELECT count(*) AS count FROM access.oauth_codes AS c JOIN access.consents AS k ON k.id = c.consent_id
       JOIN access.oauth_clients AS l ON l.id = k.oauth_client_id WHERE l.client_id = $1`,
      [clientId],
    );
    return Number(found.rows[0]?.count ?? 0);
  }

  /** The consents of the client `clientId`, live and revoked, in the order they were given. */
  async function consentsOf(clientId: string): Promise<{ consent_company_id: string; identity_id: string; scopes: string[]; revoked: boolean }[]> {
    const found = await superuser.query<{ consent_company_id: string; identity_id: string; scopes: string[]; revoked: boolean }>(
      `SELECT k.consent_company_id, k.identity_id, k.scopes, k.revoked_at IS NOT NULL AS revoked FROM access.consents AS k
       JOIN access.oauth_clients AS l ON l.id = k.oauth_client_id WHERE l.client_id = $1 ORDER BY k.approved_at, k.id`,
      [clientId],
    );
    return found.rows;
  }

  it("a password login at the authorization step follows the TOTP rule and gives no code without it", async () => {
    const person = await addSignInIdentity(owner, { twoStep: "every_login" });
    const company = await companyOf(person);
    const request = await opened();
    const browser = { cookies: { login: request.binding } };
    const body = { companyId: company, scopes: ["companyinformation"] };
    const approveWithout = (): Promise<Response> => postAsBrowser(server, `/v1/oauth/requests/${request.request}/approve`, body, browser, { "idempotency-key": randomUUID() });
    // Without a session the step reads, approves and denies nothing.
    expect(await jsonOf<ProblemBody>(await getRequest(server, undefined, request.request, request.binding), 401)).toMatchObject({ code: "authentication-required" });
    expect(await jsonOf<ProblemBody>(await approveWithout(), 401)).toMatchObject({ code: "authentication-required" });
    // The right password asks for the TOTP step, and gives no session.
    const password = await passwordStep(server, person.email, person.password, browser);
    expect(setCookiesOf(password.clone())["__Host-nortfox-session"]).toBeUndefined();
    const challenge = await challengeOf(password);
    expect((await approveWithout()).status).toBe(401);
    // A wrong code gives none either.
    const wrong = await totpStep(server, challenge, wrongCodeOf(person, server.clock.now()), browser);
    expect(wrong.status).toBe(422);
    expect(setCookiesOf(wrong)["__Host-nortfox-session"]).toBeUndefined();
    expect((await approveWithout()).status).toBe(401);
    expect(await codesOf(request.clientId)).toBe(0);
    // The right code gives the session, and with it the code.
    const right = await totpStep(server, challenge, codeOf(person, server.clock.now()), browser);
    expect(right.status).toBe(204);
    const session = setCookiesOf(right)["__Host-nortfox-session"]?.value ?? "";
    const approved = await jsonOf<{ redirectTo: string }>(await approveRequest(server, session, request.request, body, { login: request.binding }));
    const { code } = redirectParams(approved.redirectTo);
    expect(code).toMatch(/^nfa_[A-Za-z0-9_-]{43}$/);
    const tokens = await tokensOf(await exchangeCode(server, request.clientId, code ?? "", request.verifier));
    expect(tokens.scope).toBe("companyinformation");
  });

  it("with new_device_90_days, a new device needs the code at the authorization step, and a device the person knows inside its 90 days does not", async () => {
    const person = await addSignInIdentity(owner, { twoStep: "new_device_90_days" });
    const company = await companyOf(person);
    // A new device: the TOTP step, as at any sign-in.
    const first = await opened();
    const onNew = await passwordStep(server, person.email, person.password, { cookies: { login: first.binding } });
    const challenge = await challengeOf(onNew);
    const signedInFirst = await totpStep(server, challenge, codeOf(person, server.clock.now()), { cookies: { login: first.binding } });
    expect(signedInFirst.status).toBe(204);
    const device = setCookiesOf(signedInFirst)["__Host-nortfox-device"]?.value ?? "";
    // The same device a minute later: the password gives the session at once, and the approval its code.
    server.clock.advance(MINUTE);
    const second = await opened();
    const onKnown = await passwordStep(server, person.email, person.password, { cookies: { device, login: second.binding } });
    expect(await jsonOf(onKnown.clone())).toEqual({ outcome: "signed-in" });
    const session = setCookiesOf(onKnown)["__Host-nortfox-session"]?.value ?? "";
    const approved = await jsonOf<{ redirectTo: string }>(
      await approveRequest(server, session, second.request, { companyId: company, scopes: ["profile"] }, { login: second.binding }),
    );
    expect(redirectParams(approved.redirectTo)["code"]).toMatch(/^nfa_/);
  });

  it("uses a request once: a second approve, and an approve or a deny after a deny, are refused", async () => {
    const { company, session } = await signedIn();
    const body = { companyId: company, scopes: ["companyinformation"] };
    // Approved once, then nothing more.
    const approved = await opened();
    expect((await approveRequest(server, session, approved.request, body, { login: approved.binding })).status).toBe(200);
    expect(await jsonOf<ProblemBody>(await approveRequest(server, session, approved.request, body, { login: approved.binding }), 422)).toEqual(REQUEST_INVALID);
    expect(await jsonOf<ProblemBody>(await denyRequest(server, session, approved.request, { login: approved.binding }), 422)).toEqual(REQUEST_INVALID);
    expect(await jsonOf<ProblemBody>(await getRequest(server, session, approved.request, approved.binding), 422)).toEqual(REQUEST_INVALID);
    expect(await codesOf(approved.clientId)).toBe(1);
    // Denied once, then no approval and no second denial.
    const denied = await opened();
    expect((await denyRequest(server, session, denied.request, { login: denied.binding })).status).toBe(200);
    expect(await jsonOf<ProblemBody>(await approveRequest(server, session, denied.request, body, { login: denied.binding }), 422)).toEqual(REQUEST_INVALID);
    expect(await jsonOf<ProblemBody>(await denyRequest(server, session, denied.request, { login: denied.binding }), 422)).toEqual(REQUEST_INVALID);
    expect(await consentsOf(denied.clientId)).toEqual([]);
    expect(await codesOf(denied.clientId)).toBe(0);
    // Of two approvals at once, one gives the code.
    const raced = await opened();
    const answers = await Promise.all([
      approveRequest(server, session, raced.request, body, { login: raced.binding }),
      approveRequest(server, session, raced.request, body, { login: raced.binding }),
    ]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 422]);
    expect(await consentsOf(raced.clientId)).toHaveLength(1);
    expect(await codesOf(raced.clientId)).toBe(1);
  });

  it("each of get, approve and deny needs the login cookie of the browser that started the request, and a refusal uses nothing", async () => {
    const { company, session } = await signedIn();
    const body = { companyId: company, scopes: ["companyinformation"] };
    const request = await opened();
    // Another browser's request: its login cookie binds that request alone.
    const other = await opened();
    for (const login of [undefined, other.binding, STRANGE_LOGIN]) {
      expect(await jsonOf<ProblemBody>(await getRequest(server, session, request.request, login), 422), String(login)).toEqual(REQUEST_INVALID);
      expect(await jsonOf<ProblemBody>(await approveRequest(server, session, request.request, body, login === undefined ? {} : { login }), 422)).toEqual(REQUEST_INVALID);
      expect(await jsonOf<ProblemBody>(await denyRequest(server, session, request.request, login === undefined ? {} : { login }), 422)).toEqual(REQUEST_INVALID);
    }
    // This browser's cookie with the other request, and an id that names no request, are refused too.
    expect(await jsonOf<ProblemBody>(await getRequest(server, session, other.request, request.binding), 422)).toEqual(REQUEST_INVALID);
    expect(await jsonOf<ProblemBody>(await getRequest(server, session, `nfq_${"B".repeat(43)}`, request.binding), 422)).toEqual(REQUEST_INVALID);
    expect(await jsonOf<ProblemBody>(await approveRequest(server, session, other.request, body, { login: request.binding }), 422)).toEqual(REQUEST_INVALID);
    expect(await jsonOf<ProblemBody>(await denyRequest(server, session, other.request, { login: request.binding }), 422)).toEqual(REQUEST_INVALID);
    // An id that is not a request's form is a field problem.
    expect(await jsonOf<ProblemBody>(await getRequest(server, session, "not-a-request", request.binding), 400)).toMatchObject({
      code: "invalid-request",
      errors: [expect.objectContaining({ pointer: "/requestId" }) as unknown],
    });
    // Nothing was used: each browser still takes its own request.
    expect((await getRequest(server, session, request.request, request.binding)).status).toBe(200);
    expect((await approveRequest(server, session, request.request, body, { login: request.binding })).status).toBe(200);
    expect((await denyRequest(server, session, other.request, { login: other.binding })).status).toBe(200);
    // A request past its 10 minutes works no more.
    const late = await opened();
    server.clock.advance(10 * MINUTE);
    expect(await jsonOf<ProblemBody>(await getRequest(server, session, late.request, late.binding), 422)).toEqual(REQUEST_INVALID);
    expect(await jsonOf<ProblemBody>(await approveRequest(server, session, late.request, body, { login: late.binding }), 422)).toEqual(REQUEST_INVALID);
  });

  it("names the issuer in every redirect back to the client, on success and on error, and keeps the redirect URI's own query", async () => {
    const { company, session } = await signedIn();
    const body = { companyId: company, scopes: ["companyinformation"] };
    const approved = await opened();
    const approval = await jsonOf<{ redirectTo: string }>(await approveRequest(server, session, approved.request, body, { login: approved.binding }));
    expect(redirectParams(approval.redirectTo)).toEqual({ code: expect.stringMatching(/^nfa_[A-Za-z0-9_-]{43}$/) as unknown, state: "made-up-state", iss: TEST_ORIGIN });
    const denied = await opened();
    const denial = await jsonOf<{ redirectTo: string }>(await denyRequest(server, session, denied.request, { login: denied.binding }));
    expect(redirectParams(denial.redirectTo)).toEqual({ error: "access_denied", state: "made-up-state", iss: TEST_ORIGIN });
    // Without a state, none goes back.
    const stateless = await opened({ state: "" });
    const bare = await jsonOf<{ redirectTo: string }>(await approveRequest(server, session, stateless.request, body, { login: stateless.binding }));
    expect(Object.keys(redirectParams(bare.redirectTo)).sort()).toEqual(["code", "iss"]);
    const deniedStateless = await opened({ state: "" });
    const bareDenial = await jsonOf<{ redirectTo: string }>(await denyRequest(server, session, deniedStateless.request, { login: deniedStateless.binding }));
    expect(redirectParams(bareDenial.redirectTo)).toEqual({ error: "access_denied", iss: TEST_ORIGIN });
    // The authorization endpoint's own errors go back to nobody: no person has signed in there (RFC 9700, 4.11.2).
    const clientId = await registerOverHttp(server);
    for (const [extra, error] of [
      [{ scope: "allt" }, "invalid_scope"],
      [{ response_type: "token" }, "unsupported_response_type"],
      [{ code_challenge_method: "plain" }, "invalid_request"],
    ] as const) {
      const answer = await getAuthorize(server, authorizationQuery(clientId, someVerifier(), extra));
      expect(answer.headers.get("location")).toBeNull();
      expect(await jsonOf<{ error: string }>(answer, 400)).toMatchObject({ error });
    }
    // A redirect URI with a query of its own keeps it, and the answer's parameters follow it.
    const queried = `${REDIRECT_URI}?app=nortfox`;
    const withQuery = await registerOverHttp(server, { redirect_uris: [queried] });
    const request = await authorizeOverHttp(server, withQuery, someVerifier(), { redirect_uri: queried });
    const kept = await jsonOf<{ redirectTo: string }>(await approveRequest(server, session, request.request, body, { login: request.binding }));
    expect(kept.redirectTo.startsWith(`${queried}&code=nfa_`)).toBe(true);
    expect(redirectParams(kept.redirectTo)).toMatchObject({ app: "nortfox", state: "made-up-state", iss: TEST_ORIGIN });
  });

  it("gives the client's name, its redirect URI's host, the scopes asked, and the companies where the person is an active member", async () => {
    const { person, company, session } = await signedIn();
    const beta = await aCompany(app, "Testbolaget Beta AB");
    await addMembership(app, owner, beta, { user: person.id });
    const gamma = await aCompany(app, "Testbolaget Gamma AB");
    await changeMembership(app, gamma, await addMembership(app, owner, gamma, { user: person.id }), "status = 'inactive'");
    const clientId = await registerOverHttp(server, { client_name: "Kodassistenten", redirect_uris: ["https://klient.example:8443/cb"] });
    const request = await authorizeOverHttp(server, clientId, someVerifier(), { redirect_uri: "https://klient.example:8443/cb", scope: "profile companyinformation" });
    const read = await jsonOf<AuthorizationRequestAnswer>(await getRequest(server, session, request.request, request.binding));
    const summary = async (id: string): Promise<AuthorizationRequestAnswer["companies"][number]> => {
      const row = (await superuser.query<{ name: string; organization_number: string; database_number: number }>(
        "SELECT name, organization_number, database_number FROM ledger.companies WHERE company_id = $1",
        [id],
      )).rows[0];
      return { id, name: row?.name ?? "", organizationNumber: row?.organization_number ?? "", databaseNumber: row?.database_number ?? 0 };
    };
    expect(read).toEqual({
      kind: "mcp",
      clientName: "Kodassistenten",
      redirectHost: "klient.example",
      scopes: ["companyinformation", "profile"],
      serviceAccount: false,
      companies: [await summary(company), await summary(beta.id)],
    });
    // Reading uses nothing.
    expect((await getRequest(server, session, request.request, request.binding)).status).toBe(200);
    // A request that names no scope asks for every one.
    const every = await authorizeOverHttp(server, await registerOverHttp(server), someVerifier(), { scope: "" });
    expect((await jsonOf<AuthorizationRequestAnswer>(await getRequest(server, session, every.request, every.binding))).scopes).toEqual([...SCOPES]);
  });

  it("approves only scopes asked, in a company where the person is an active member, and a refusal uses nothing", async () => {
    const { person, company, session } = await signedIn();
    const gamma = await aCompany(app, "Testbolaget Gamma AB");
    await changeMembership(app, gamma, await addMembership(app, owner, gamma, { user: person.id }), "status = 'inactive'");
    const request = await opened();
    const approve = (companyId: string, scopes: readonly string[]): Promise<Response> =>
      approveRequest(server, session, request.request, { companyId, scopes }, { login: request.binding });
    expect(await jsonOf<ProblemBody>(await approve(company, ["companyinformation", "tokens"]), 422)).toEqual({
      type: "about:blank",
      title: "Unprocessable Content",
      status: 422,
      detail: "Klienten bad inte om omfånget som /scopes/1 anger: godkänn bara omfång som begäran ber om.",
      code: "scope-not-requested",
      pointer: "/scopes/1",
      data: { scope: "tokens" },
    });
    for (const elsewhere of [gamma.id, "0b1c2d3e-4f50-4617-8899-aabbccddeeff"]) {
      expect(await jsonOf<ProblemBody>(await approve(elsewhere, ["companyinformation"]), 422)).toMatchObject({ code: "company-not-available", pointer: "/companyId" });
    }
    expect(await jsonOf<ProblemBody>(await approve(company, []), 400)).toMatchObject({ code: "invalid-request" });
    expect(await consentsOf(request.clientId)).toEqual([]);
    // The request still works: the consent keeps the scopes once each, in the order of the list of scopes.
    expect((await approve(company, ["profile", "companyinformation", "profile"])).status).toBe(200);
    expect(await consentsOf(request.clientId)).toEqual([{ consent_company_id: company, identity_id: person.id, scopes: ["companyinformation", "profile"], revoked: false }]);
    // A new approval of the same client in the same company replaces the person's live consent.
    await approveThroughStep(server, session, company, { clientId: request.clientId, scopes: ["profile"] });
    expect(await consentsOf(request.clientId)).toEqual([
      { consent_company_id: company, identity_id: person.id, scopes: ["companyinformation", "profile"], revoked: true },
      { consent_company_id: company, identity_id: person.id, scopes: ["profile"], revoked: false },
    ]);
  });

  it("refuses a token the three operations with session-required, and a write from another site with origin-not-allowed", async () => {
    const made = await apiCompany(server, { app, owner });
    const { token } = await makeApiToken(server, made.session, { scopes: [...SCOPES] });
    const request = await opened();
    const sessionRequired = { status: 403, code: "session-required" };
    expect(await jsonOf<ProblemBody>(await asToken(server, token, "GET", `/v1/oauth/requests/${request.request}`), 403)).toMatchObject(sessionRequired);
    const body = { companyId: made.id, scopes: ["companyinformation"] };
    expect(await jsonOf<ProblemBody>(await asToken(server, token, "POST", `/v1/oauth/requests/${request.request}/approve`, { body }), 403)).toMatchObject(sessionRequired);
    expect(await jsonOf<ProblemBody>(await asToken(server, token, "POST", `/v1/oauth/requests/${request.request}/deny`), 403)).toMatchObject(sessionRequired);
    const fromElsewhere = await server.send(`/v1/oauth/requests/${request.request}/approve`, {
      method: "POST",
      headers: {
        origin: "https://annan.example",
        "content-type": "application/json",
        "idempotency-key": randomUUID(),
        cookie: `__Host-nortfox-session=${made.session}; __Host-nortfox-login=${request.binding}`,
      },
      body: JSON.stringify(body),
    });
    expect(await jsonOf<ProblemBody>(fromElsewhere, 403)).toMatchObject({ code: "origin-not-allowed" });
    expect(await consentsOf(request.clientId)).toEqual([]);
  });

  it("gives no consent for a membership that stops being active while the approval runs, and uses nothing", async () => {
    const person = await addSignInIdentity(owner);
    const beta = await aCompany(app, "Testbolaget Beta AB");
    const membership = await addMembership(app, owner, beta, { user: person.id });
    server.clock.advance(MINUTE);
    const { session } = await signIn(server, person);
    const request = await opened();
    const body = { companyId: beta.id, scopes: ["profile"] };
    // The approval has found the membership, and waits before it holds it; a deactivation commits meanwhile.
    const held = appPoolHolding(db, 2, /live_user_id = \$2 FOR SHARE/);
    try {
      const racing = signInApp(held.database, { clock: server.clock });
      const approving = approveRequest(racing, session, request.request, body, { login: request.binding });
      await untilAtGate(held.gate, approving);
      await changeMembership(app, beta, membership, "status = 'inactive'");
      held.gate.open();
      expect(await jsonOf<ProblemBody>(await approving, 422)).toMatchObject({ code: "company-not-available", pointer: "/companyId" });
      expect(await consentsOf(request.clientId)).toEqual([]);
      expect(await codesOf(request.clientId)).toBe(0);
    } finally {
      await held.pool.end();
    }
    // The request was not used: once the member is active again, it is approved.
    await changeMembership(app, beta, membership, "status = 'active'");
    expect((await approveRequest(server, session, request.request, body, { login: request.binding })).status).toBe(200);
  });

  it("fails an approval whose code the database does not issue, and commits nothing of it", async () => {
    const failing = appPoolRewriting(db, 2, (text) => (text.includes("access.issue_oauth_code(") ? "SELECT NULL::uuid AS id" : text));
    try {
      const broken = signInApp(failing.database, { clock: server.clock });
      const person = await addSignInIdentity(owner);
      const company = await companyOf(person);
      const { session } = await signIn(broken, person);
      const request = await opened();
      const body = { companyId: company, scopes: ["profile"] };
      expect(await jsonOf<ProblemBody>(await approveRequest(broken, session, request.request, body, { login: request.binding }), 500)).toMatchObject({ code: "internal-error" });
      expect(broken.reports).toEqual([expect.objectContaining({ message: expect.stringContaining("was not issued") as unknown })]);
      expect(await consentsOf(request.clientId)).toEqual([]);
      // The request was not used: a server whose database issues the code approves it.
      expect((await approveRequest(server, session, request.request, body, { login: request.binding })).status).toBe(200);
    } finally {
      await failing.pool.end();
    }
  });

  // H4 (the owner's choice B of 2026-12-01): a sign-in names an MCP client as
  // its application only when it passes the id of a live request of that
  // client that the same browser started. The login cookie alone names none.
  // For each kind of client: the clients of the compatible API came with slice 2e, part 4a.
  describe.each(CLIENT_KINDS)("the application of a sign-in at the authorization step of $named", ({ application, requests, column, register, open }) => {
    /** The details of the person's sign-in events in Kontoaktivitet, oldest first. */
    async function signInsOf(person: TestIdentity): Promise<Record<string, unknown>[]> {
      const found = await superuser.query<{ details: Record<string, unknown> }>(
        "SELECT details FROM access.account_events WHERE identity_id = $1 AND kind = 'sign-in' ORDER BY at, id",
        [person.id],
      );
      return found.rows.map((row) => row.details);
    }

    /** The application facts of an event. */
    function applicationOf(details: Record<string, unknown>): Record<string, unknown> {
      return Object.fromEntries(Object.entries(details).filter(([name]) => ["application", "clientId", "clientName"].includes(name)));
    }

    /** A password sign-in with the TOTP step, in a browser with `login`, passing `requestId` when given. */
    async function passwordSignIn(person: TestIdentity, login: string | undefined, requestId?: string): Promise<void> {
      server.clock.advance(MINUTE);
      const browser = login === undefined ? {} : { cookies: { login } };
      const challenge = await challengeOf(await passwordStep(server, person.email, person.password, browser, requestId));
      expect((await totpStep(server, challenge, codeOf(person, server.clock.now()), browser)).status).toBe(204);
    }

    it("a password sign-in names the client only with the id of a live request of the same browser", async () => {
      const person = await addSignInIdentity(owner, { twoStep: "every_login" });
      const clientId = await register(server, app, "Kodassistenten");
      const request = await open(server, clientId);
      const client = { application, clientId, clientName: "Kodassistenten" };
      await passwordSignIn(person, request.binding, request.request);
      // The login cookie alone, with no id, names no client.
      await passwordSignIn(person, request.binding);
      // Another browser's request: its id, with this browser's cookie.
      const other = await open(server, clientId);
      await passwordSignIn(person, request.binding, other.request);
      // The id with no login cookie.
      await passwordSignIn(person, undefined, request.request);
      // A request that is used, and one past its 10 minutes.
      const company = await companyOf(person);
      server.clock.advance(MINUTE);
      const { session } = await signIn(server, person);
      const used = await open(server, clientId);
      expect((await approveRequest(server, session, used.request, { companyId: company, scopes: ["profile"] }, { login: used.binding })).status).toBe(200);
      await passwordSignIn(person, used.binding, used.request);
      const late = await open(server, clientId);
      server.clock.advance(10 * MINUTE);
      await passwordSignIn(person, late.binding, late.request);
      expect((await signInsOf(person)).map(applicationOf)).toEqual([client, { application: "web" }, { application: "web" }, { application: "web" }, { application: "web" }, { application: "web" }, { application: "web" }]);
    });

    it("the TOTP step names the client only in the browser of the request, though the login challenge keeps it", async () => {
      const person = await addSignInIdentity(owner, { twoStep: "every_login" });
      const clientId = await register(server, app, "Kodassistenten");
      const request = await open(server, clientId);
      const other = await open(server, clientId);
      const steps = [request.binding, other.binding, undefined];
      for (const login of steps) {
        server.clock.advance(MINUTE);
        const challenge = await challengeOf(await passwordStep(server, person.email, person.password, { cookies: { login: request.binding } }, request.request));
        expect((await totpStep(server, challenge, codeOf(person, server.clock.now()), login === undefined ? {} : { cookies: { login } })).status).toBe(204);
      }
      expect((await signInsOf(person)).map(applicationOf)).toEqual([{ application, clientId, clientName: "Kodassistenten" }, { application: "web" }, { application: "web" }]);
    });

    it("the login challenge and the BankID order keep the request's row id, each in its kind's column alone, and only for the browser of the request", async () => {
      const person = await addSignInIdentity(owner, { twoStep: "every_login" });
      const clientId = await register(server, app);
      const request = await open(server, clientId);
      const live = (await superuser.query<{ id: string }>(`SELECT id FROM ${requests} WHERE token_hash = $1`, [tokenHash(request.request)])).rows[0]?.id;
      const none = { oauth_request_id: null, compatible_request_id: null };
      const kept = async (table: "access.login_challenges" | "access.bankid_orders", token: string) =>
        (await superuser.query<typeof none>(`SELECT oauth_request_id, compatible_request_id FROM ${table} WHERE token_hash = $1`, [tokenHash(token)])).rows[0];
      const challengeWith = async (login: string | undefined) => {
        server.clock.advance(MINUTE);
        return challengeOf(await passwordStep(server, person.email, person.password, login === undefined ? {} : { cookies: { login } }, request.request));
      };
      expect(await kept("access.login_challenges", await challengeWith(request.binding))).toEqual({ ...none, [column]: live });
      expect(await kept("access.login_challenges", await challengeWith(undefined))).toEqual(none);
      const order = await startedLogin(server, { authorizationRequestId: request.request }, { cookies: { login: request.binding } });
      expect(await kept("access.bankid_orders", order.orderId)).toEqual({ ...none, [column]: live });
      const elsewhere = await startedLogin(server, { authorizationRequestId: request.request });
      expect(await kept("access.bankid_orders", elsewhere.orderId)).toEqual(none);
    });

    it("a failed password step names the client the same way, and an unknown identifier counts as a known one", async () => {
      const person = await addSignInIdentity(owner, { twoStep: "every_login" });
      const clientId = await register(server, app, "Felsökaren");
      const request = await open(server, clientId);
      const browser = { cookies: { login: request.binding } };
      expect((await passwordStep(server, person.email, "fel-lösenord-i-steget", browser, request.request)).status).toBe(422);
      expect((await passwordStep(server, person.email, "fel-lösenord-utan-id", browser)).status).toBe(422);
      // An identifier that names no identity gets the same answer, with the id.
      expect((await passwordStep(server, "ingen.alls@example.com", "fel-lösenord", browser, request.request)).status).toBe(422);
      await server.app.afterAnswer.idle();
      expect((await signInsOf(person)).map(applicationOf)).toEqual([{ application, clientId, clientName: "Felsökaren" }, { application: "web" }]);
    });

    it("a BankID sign-in names the client with the id of a live request of the same browser, at the collect and at the first login's password step", async () => {
      const clientId = await register(server, app, "Bankassistenten");
      const request = await open(server, clientId);
      const client = { application, clientId, clientName: "Bankassistenten" };
      const browser = { cookies: { login: request.binding } };
      // A person whose BankID is on: the session at the collect.
      const number = await freeNumber(owner);
      const person = await addSignInIdentity(owner, { personalIdentityNumber: number });
      await turnOnBankId(owner, person.id);
      const order = await startedLogin(server, { authorizationRequestId: request.request }, browser);
      expect(order.login).toBe(request.binding);
      server.bankId.complete(order, number);
      server.clock.advance(BANKID_PACE_MS);
      expect((await collectLogin(server, order.orderId, order.login)).status).toBe(200);
      // A person at the first BankID login: the session at the password step.
      const firstNumber = await freeNumber(owner);
      const first = await addSignInIdentity(owner, { personalIdentityNumber: firstNumber });
      const firstOrder = await startedLogin(server, { authorizationRequestId: request.request }, browser);
      server.bankId.complete(firstOrder, firstNumber);
      server.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectLogin(server, firstOrder.orderId, firstOrder.login))).toEqual({ status: "password-step" });
      expect((await confirmLogin(server, firstOrder.orderId, "fel-lösenord-vid-steget", firstOrder.login)).status).toBe(422);
      expect((await confirmLogin(server, firstOrder.orderId, first.password, firstOrder.login)).status).toBe(204);
      // No id, or a browser with no cookie of the request: the web app.
      const plain = await startedLogin(server, {}, browser);
      server.bankId.complete(plain, number);
      server.clock.advance(BANKID_PACE_MS);
      expect((await collectLogin(server, plain.orderId, plain.login)).status).toBe(200);
      const elsewhere = await startedLogin(server, { authorizationRequestId: request.request });
      expect(elsewhere.login).not.toBe(request.binding);
      server.bankId.complete(elsewhere, number);
      server.clock.advance(BANKID_PACE_MS);
      expect((await collectLogin(server, elsewhere.orderId, elsewhere.login)).status).toBe(200);
      await server.app.afterAnswer.idle();
      expect((await signInsOf(person)).map(applicationOf)).toEqual([client, { application: "web" }, { application: "web" }]);
      expect((await signInsOf(first)).map((details) => [details["outcome"], applicationOf(details)])).toEqual([
        ["failed", client],
        ["succeeded", client],
      ]);
      await deleteIdentity(app, person.id);
      await deleteIdentity(app, first.id);
    });
  });

  // T16 (the owner's choice G of 2026-12-01): a session from a BankID login
  // approves no authorization request, so it gives no MCP client a consent.
  it("approveAuthorizationRequest refuses a session from a BankID login with bankid-session-not-allowed, writes nothing and leaves the request unused; get and deny still work", async () => {
    const number = await freeNumber(owner);
    const person = await addSignInIdentity(owner, { personalIdentityNumber: number });
    await turnOnBankId(owner, person.id);
    const company = await companyOf(person);
    const request = await opened();
    const session = await bankIdSignIn(server, server.bankId, { ...person, personalIdentityNumber: number }, { cookies: { login: request.binding } });
    const before = await superuser.query<{ rows: string }>(
      `SELECT pg_catalog.jsonb_build_array(
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.consents AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.oauth_codes AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.oauth_requests AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.events AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.idempotency_keys AS t)
       )::text AS rows`,
    );
    const body = { companyId: company, scopes: ["profile"] };
    expect(await jsonOf<ProblemBody>(await approveRequest(server, session, request.request, body, { login: request.binding }), 422)).toEqual({
      type: "about:blank",
      title: "Unprocessable Content",
      status: 422,
      detail: "En session från en inloggning med BankID skapar ingen API-token, registrerar ingen klient, ger ingen klient en ny hemlighet och godkänner ingen klient. Logga in med lösenordet för att göra det.",
      code: "bankid-session-not-allowed",
    });
    const after = await superuser.query<{ rows: string }>(
      `SELECT pg_catalog.jsonb_build_array(
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.consents AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.oauth_codes AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.oauth_requests AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.events AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.idempotency_keys AS t)
       )::text AS rows`,
    );
    expect(after.rows).toEqual(before.rows);
    // The session reads the request.
    expect((await getRequest(server, session, request.request, request.binding)).status).toBe(200);
    // A password sign-in in the same browser approves it: the request is unused.
    server.clock.advance(MINUTE);
    const byPassword = (await signIn(server, person, { cookies: { login: request.binding } })).session;
    expect((await approveRequest(server, byPassword, request.request, body, { login: request.binding })).status).toBe(200);
    // A deny in a session from a BankID login works.
    const denied = await opened();
    const bankIdAgain = await bankIdSignIn(server, server.bankId, { ...person, personalIdentityNumber: number }, { cookies: { login: denied.binding } });
    expect((await denyRequest(server, bankIdAgain, denied.request, { login: denied.binding })).status).toBe(200);
  });

  it("leaves no token in an answer but the codes it gave, and no secret at rest", async () => {
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
