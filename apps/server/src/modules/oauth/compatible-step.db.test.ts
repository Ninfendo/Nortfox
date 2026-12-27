// SPDX-License-Identifier: AGPL-3.0-only

// The person's step of a compatible client's authorization request (slice
// 2e, part 4a; plan 2.13; L18; P8's, L13's, L14's, L19's and L23's halves).
// A program sends a person's browser to /oauth-v1/auth, which opens a
// request and binds it to a new login cookie. In that browser, signed in,
// the person reads the request and approves or denies it through the same
// three operations as an MCP client's (authorization-step.db.test.ts), with
// four differences: the scopes are approved as asked, the code has the
// established length, the redirect back names nothing but what the
// established API names, and a scope whose operations the person may call
// none of in the company is refused at the redirect (check point 13). The
// people, the companies and the programs are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, appPoolHolding, appPoolRewriting, gate, untilAtGate, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { bankIdSignIn, freeNumber, turnOnBankId } from "../../../test/bankid.ts";
import { PROGRAM_REDIRECT_URI, makeClient, type MadeClient, type WantedClient } from "../../../test/clients.ts";
import { openStep } from "../../../test/compatible-login.ts";
import { freshDatabase, inTransaction, type TestDatabase } from "../../../test/database.ts";
import { addCompanyWithOwner } from "../../../test/ledger.ts";
import { aCompany, addMembership, changeMembership } from "../../../test/memberships.ts";
import {
  approveRequest,
  approveThroughStep,
  denyRequest,
  expectNoTokensButIssuedFromSignInApps,
  getRequest,
  type AuthorizationRequestAnswer,
  type OpenedOverHttp,
} from "../../../test/oauth.ts";
import { withRightChecks } from "../../../test/rights.ts";
import {
  MINUTE,
  addSignInIdentity,
  answeredWithin,
  answeredWithoutWaiting,
  expectNoSecretsAtRestFromSignInApps,
  getAs,
  jsonOf,
  signIn,
  signInApp,
  testClock,
  writeAs,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { apiCompany, calls, newMember, sessionIn, type ApiCompany } from "../../../test/users.ts";
import { newToken, tokenHash } from "../../auth/tokens.ts";

/** The one answer of a request that does not work, whatever the reason. */
const REQUEST_INVALID: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Auktoriseringsbegäran fungerar inte: den är okänd, redan godkänd eller nekad, äldre än 10 minuter eller startades i en annan webbläsare.",
  code: "authorization-request-invalid",
};

/** The answer of an approval with other scopes than those asked. */
const SCOPES_AS_ASKED: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Klienten får de omfång som begäran ber om, varken fler eller färre: godkänn alla, och inga andra.",
  code: "scopes-as-asked",
  pointer: "/scopes",
};

/** The scopes a test's program asks for, in an order that neither the list of scopes nor the alphabet has. Two are of modules that NortFox does not have. */
const ASKED = ["warehouse", "profile", "article", "companyinformation"] as const;

/** A code of a compatible client (D17): the established length with NortFox's prefix. */
const CODE = /^nfe_[0-9a-f]{36}$/;

/** A state that needs every kind of encoding: `&`, `=`, `+`, `#`, `%`, a space, quotes and a parameter of its own. */
const HARD_STATE = "a&code=stulen+b#c%20d e/?\"'<ü>&&error=x";

/** A state of 1001 characters with letters that UTF-8 writes in two bytes. */
const LONG_STATE = "åäö-ÅÄÖ".padEnd(1001, "åx");

/** The redirect URI with `params` in their order, each percent-encoded as UTF-8. */
function sentBack(params: Readonly<Record<string, string>>, uri = `${PROGRAM_REDIRECT_URI}?`): string {
  return `${uri}${Object.entries(params)
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join("&")}`;
}

/** What a program reads in the redirect back to it: its parameters in their order, and not one twice. */
function readBack(redirectTo: string): Readonly<Record<string, string>> {
  const pairs = [...new URL(redirectTo).searchParams];
  expect(new Set(pairs.map(([name]) => name)).size, redirectTo.slice(0, 200)).toBe(pairs.length);
  return Object.fromEntries(pairs);
}

describe("the person's step of a compatible client's request", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  /** The company that registered the programs, whose people approve nothing in it here. */
  let maker: ApiCompany;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    server = signInApp(pool.database, { clock: testClock() });
    maker = await apiCompany(server, { app, owner }, "Programbolaget Delta AB");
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

  /** A new program of another company than the person's. */
  function program(wanted: WantedClient = {}): Promise<MadeClient> {
    return makeClient(server, maker.session, { scopes: ASKED, ...wanted });
  }

  /** A new request of a new program, or of `client`: what the browser got. */
  async function opened(extra: Readonly<Record<string, string | undefined>> = {}, client?: MadeClient): Promise<OpenedOverHttp & { readonly client: MadeClient }> {
    const made = client ?? (await program());
    return { ...(await openStep(server, made.clientId, { scope: ASKED.join(" "), ...extra })), client: made };
  }

  /** Approves a request with the scopes as asked, and gives the redirect back to the program. */
  async function approved(session: string, companyId: string, request: OpenedOverHttp, scopes: readonly string[] = ASKED): Promise<string> {
    const answer = await approveRequest(server, session, request.request, { companyId, scopes }, { login: request.binding });
    return (await jsonOf<{ redirectTo: string }>(answer)).redirectTo;
  }

  /** The consents of the program `clientId`, live and revoked, in the order they were given. */
  async function consentsOf(clientId: string): Promise<{ consent_company_id: string; kind: string; identity_id: string; scopes: string[]; revoked: boolean }[]> {
    const found = await superuser.query<{ consent_company_id: string; kind: string; identity_id: string; scopes: string[]; revoked: boolean }>(
      `SELECT k.consent_company_id, k.kind, k.identity_id, k.scopes, k.revoked_at IS NOT NULL AS revoked FROM access.compatible_consents AS k
       JOIN access.compatible_clients AS l ON l.id = k.compatible_client_id WHERE l.client_id = $1 ORDER BY k.approved_at, k.id`,
      [clientId],
    );
    return found.rows;
  }

  /** The codes of the program `clientId`: each code's hash, its consent's company, its redirect URI, and the minutes it lives. */
  async function codesOf(clientId: string): Promise<{ token_hash: Buffer; company: string; redirect_uri: string; redirect_uri_sent: boolean; minutes: number }[]> {
    const found = await superuser.query<{ token_hash: Buffer; company: string; redirect_uri: string; redirect_uri_sent: boolean; minutes: number }>(
      `SELECT c.token_hash, k.consent_company_id AS company, c.redirect_uri, c.redirect_uri_sent, (extract(epoch FROM c.expires_at - c.created_at) / 60)::integer AS minutes
       FROM access.compatible_codes AS c JOIN access.compatible_consents AS k ON k.id = c.consent_id
       JOIN access.compatible_clients AS l ON l.id = c.compatible_client_id WHERE l.client_id = $1 ORDER BY c.created_at, c.id`,
      [clientId],
    );
    return found.rows;
  }

  /** The entries of a company's behandlingshistorik about `person`: the heading and the details, oldest first. */
  async function entriesOf(company: string, person: TestIdentity): Promise<{ heading: string; details: Record<string, unknown> }[]> {
    const found = await superuser.query<{ heading: string; details: Record<string, unknown> }>(
      "SELECT heading, details FROM access.events WHERE company_id = $1 AND subject_id = $2 ORDER BY at, id",
      [company, person.id],
    );
    return found.rows;
  }

  /** Every row that an approval writes, and the request's own, as one text. */
  async function everyRow(): Promise<string> {
    const tables = ["access.compatible_requests", "access.compatible_consents", "access.compatible_codes", "access.service_accounts", "access.events", "access.account_events", "access.idempotency_keys"];
    const rows = await Promise.all(
      tables.map(async (table) => (await superuser.query<{ rows: string | null }>(`SELECT pg_catalog.jsonb_agg(t ORDER BY t::text)::text AS rows FROM ${table} AS t`)).rows[0]?.rows ?? ""),
    );
    return rows.join("\n");
  }

  it("shows the program's name, its scopes in the order it asked, and the companies where the person is an active member; reading uses nothing", async () => {
    const { person, company, session } = await signedIn();
    const beta = await aCompany(app, "Testbolaget Beta AB");
    await addMembership(app, owner, beta, { user: person.id });
    const client = await program({ name: "Orderprogrammet", redirectUri: "https://program.example.org:8443/svar" });
    const request = await openStep(server, client.clientId, { scope: ASKED.join(" ") });
    const read = await jsonOf<AuthorizationRequestAnswer>(await getRequest(server, session, request.request, request.binding));
    expect(read).toEqual({
      kind: "compatible",
      clientName: "Orderprogrammet",
      redirectHost: "program.example.org",
      scopes: ["warehouse", "profile", "article", "companyinformation"],
      serviceAccount: false,
      companies: [expect.objectContaining({ id: company, name: "Testbolaget Alfa AB" }) as unknown, expect.objectContaining({ id: beta.id, name: "Testbolaget Beta AB" }) as unknown],
    });
    // The company that registered the program is no company of the person's, and the read names nothing of it.
    expect(JSON.stringify(read)).not.toContain("Programbolaget Delta AB");
    expect(await jsonOf(await getRequest(server, session, request.request, request.binding))).toEqual(read);
  });

  it("approves the scopes as asked, in any order, and gives the consent, the code and the redirect with the code and the state alone", async () => {
    const { person, company, session } = await signedIn();
    const request = await opened();
    const redirectTo = await approved(session, company, request, [...ASKED].reverse());
    const { code } = readBack(redirectTo);
    expect(code).toMatch(CODE);
    expect(redirectTo).toBe(sentBack({ code: code ?? "", state: "made-up-state" }));
    // The consent keeps the order the program asked in, whatever the approval's.
    expect(await consentsOf(request.client.clientId)).toEqual([{ consent_company_id: company, kind: "user", identity_id: person.id, scopes: [...ASKED], revoked: false }]);
    // The database holds the code's hash alone, for 10 minutes.
    expect(await codesOf(request.client.clientId)).toEqual([
      { token_hash: tokenHash(code ?? ""), company, redirect_uri: PROGRAM_REDIRECT_URI, redirect_uri_sent: false, minutes: 10 },
    ]);
    // A new approval of the same program in the same company replaces the person's live consent.
    server.clock.advance(MINUTE);
    const again = await opened({ scope: "profile" }, request.client);
    await approved(session, company, again, ["profile"]);
    expect((await consentsOf(request.client.clientId)).map((consent) => [consent.scopes, consent.revoked])).toEqual([
      [[...ASKED], true],
      [["profile"], false],
    ]);
  });

  it("refuses fewer scopes, more, others and one twice with scopes-as-asked, writes nothing, and leaves the request open", async () => {
    const { company, session } = await signedIn();
    const request = await opened();
    const before = await everyRow();
    for (const scopes of [
      ["profile"],
      ASKED.slice(1),
      [...ASKED, "bookkeeping"],
      [...ASKED.slice(1), "bookkeeping"],
      // A scope of NortFox's own, which no compatible client may ask for.
      [...ASKED.slice(1), "users"],
      [...ASKED, "profile"],
      [...ASKED.slice(1), "profile"],
    ]) {
      const answer = await approveRequest(server, session, request.request, { companyId: company, scopes }, { login: request.binding });
      expect(await jsonOf<ProblemBody>(answer, 422), scopes.join(" ")).toEqual(SCOPES_AS_ASKED);
    }
    expect(await everyRow()).toBe(before);
    expect(readBack(await approved(session, company, request))["code"]).toMatch(CODE);
  });

  it("sends a denial back with access_denied and the state alone, and gives nothing", async () => {
    const { person, company, session } = await signedIn();
    const request = await opened();
    const denial = await jsonOf<{ redirectTo: string }>(await denyRequest(server, session, request.request, { login: request.binding }));
    expect(denial.redirectTo).toBe(sentBack({ error: "access_denied", state: "made-up-state" }));
    expect(await consentsOf(request.client.clientId)).toEqual([]);
    expect(await codesOf(request.client.clientId)).toEqual([]);
    expect(await entriesOf(company, person)).toEqual([]);
    // The request is used: neither an approval nor a second denial works.
    expect(await jsonOf(await approveRequest(server, session, request.request, { companyId: company, scopes: ASKED }, { login: request.binding }), 422)).toEqual(REQUEST_INVALID);
    expect(await jsonOf(await denyRequest(server, session, request.request, { login: request.binding }), 422)).toEqual(REQUEST_INVALID);
  });

  it("uses a request once: of two approvals at once one gives the code, and a second approval, a denial and a read after it are refused", async () => {
    const { company, session } = await signedIn();
    const request = await opened();
    const approve = (): Promise<Response> => approveRequest(server, session, request.request, { companyId: company, scopes: ASKED }, { login: request.binding });
    const answers = await Promise.all([approve(), approve()]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 422]);
    expect(await jsonOf(await approve(), 422)).toEqual(REQUEST_INVALID);
    expect(await jsonOf(await denyRequest(server, session, request.request, { login: request.binding }), 422)).toEqual(REQUEST_INVALID);
    expect(await jsonOf(await getRequest(server, session, request.request, request.binding), 422)).toEqual(REQUEST_INVALID);
    expect(await consentsOf(request.client.clientId)).toHaveLength(1);
    expect(await codesOf(request.client.clientId)).toHaveLength(1);
  });

  it("each of get, approve and deny needs the login cookie of the browser that started the request, within its 10 minutes, and a refusal uses nothing", async () => {
    const { company, session } = await signedIn();
    const request = await opened();
    const other = await opened();
    const refusedAt = async (id: string, login: string | undefined): Promise<void> => {
      const options = login === undefined ? {} : { login };
      expect(await jsonOf(await getRequest(server, session, id, login), 422)).toEqual(REQUEST_INVALID);
      expect(await jsonOf(await approveRequest(server, session, id, { companyId: company, scopes: ASKED }, options), 422)).toEqual(REQUEST_INVALID);
      expect(await jsonOf(await denyRequest(server, session, id, options), 422)).toEqual(REQUEST_INVALID);
    };
    await refusedAt(request.request, undefined);
    await refusedAt(request.request, other.binding);
    await refusedAt(request.request, newToken("login"));
    // The same characters with an MCP request's prefix name no request, and an id that names none gets the same answer.
    await refusedAt(request.request.replace("nfw_", "nfq_"), request.binding);
    await refusedAt(newToken("compatibleRequest"), request.binding);
    // Nothing was used: each browser still takes its own request.
    expect(readBack(await approved(session, company, request))["code"]).toMatch(CODE);
    expect((await denyRequest(server, session, other.request, { login: other.binding })).status).toBe(200);
    // At its end a request works no more.
    const late = await opened();
    server.clock.advance(10 * MINUTE);
    await refusedAt(late.request, late.binding);
  });

  it.each([
    ["was deleted", "DELETE", undefined, 204],
    ["got another redirect URI", "PATCH", { redirectUri: "https://program.example.org/annat" }, 200],
    ["lost a scope that the request asks for", "PATCH", { scopes: ASKED.slice(1) }, 200],
    ["began to require PKCE, which the request has no challenge for", "PATCH", { pkceRequired: true }, 200],
  ] as const)("refuses a program that %s after the request was opened: at the read, the approval and the denial", async (_name, method, body, status) => {
    const { company, session } = await signedIn();
    const request = await opened();
    expect((await getRequest(server, session, request.request, request.binding)).status).toBe(200);
    expect((await writeAs(server, maker.session, method, `/v1/clients/${request.client.clientId}`, body)).status).toBe(status);
    expect(await jsonOf(await getRequest(server, session, request.request, request.binding), 422)).toEqual(REQUEST_INVALID);
    expect(await jsonOf(await approveRequest(server, session, request.request, { companyId: company, scopes: ASKED }, { login: request.binding }), 422)).toEqual(REQUEST_INVALID);
    expect(await jsonOf(await denyRequest(server, session, request.request, { login: request.binding }), 422)).toEqual(REQUEST_INVALID);
    expect(await consentsOf(request.client.clientId)).toEqual([]);
    expect(await codesOf(request.client.clientId)).toEqual([]);
  });

  it("gives nothing for a program that is deleted while the approval runs", async () => {
    const { company, session } = await signedIn();
    const request = await opened();
    // The approval holds the membership, and waits before it locks the request and the program; the deletion commits meanwhile.
    const held = appPoolHolding(db, 2, /access\.use_compatible_request\(/);
    try {
      const racing = signInApp(held.database, { clock: server.clock });
      const approving = approveRequest(racing, session, request.request, { companyId: company, scopes: ASKED }, { login: request.binding });
      await untilAtGate(held.gate, approving);
      expect((await writeAs(server, maker.session, "DELETE", `/v1/clients/${request.client.clientId}`, undefined)).status).toBe(204);
      held.gate.open();
      expect(await jsonOf(await approving, 422)).toEqual(REQUEST_INVALID);
      expect(await consentsOf(request.client.clientId)).toEqual([]);
      expect(await codesOf(request.client.clientId)).toEqual([]);
    } finally {
      await held.pool.end();
    }
  });

  it("gives no consent for a membership that stops being active while the approval runs, and uses nothing", async () => {
    const person = await addSignInIdentity(owner);
    const beta = await aCompany(app, "Testbolaget Beta AB");
    const membership = await addMembership(app, owner, beta, { user: person.id });
    server.clock.advance(MINUTE);
    const { session } = await signIn(server, person);
    const request = await opened();
    const body = { companyId: beta.id, scopes: ASKED };
    const held = appPoolHolding(db, 2, /live_user_id = \$2 FOR SHARE/);
    try {
      const racing = signInApp(held.database, { clock: server.clock });
      const approving = approveRequest(racing, session, request.request, body, { login: request.binding });
      await untilAtGate(held.gate, approving);
      await changeMembership(app, beta, membership, "status = 'inactive'");
      held.gate.open();
      expect(await jsonOf(await approving, 422)).toMatchObject({ code: "company-not-available", pointer: "/companyId" });
      expect(await consentsOf(request.client.clientId)).toEqual([]);
    } finally {
      await held.pool.end();
    }
    await changeMembership(app, beta, membership, "status = 'active'");
    expect((await approveRequest(server, session, request.request, body, { login: request.binding })).status).toBe(200);
  });

  // D47: the approval holds the membership before it locks the request and the program, as an MCP client's does.
  it("locks nothing of the program while it waits for a change of the membership, so a login in another company goes on", async () => {
    const waiting = await signedIn();
    const other = await signedIn();
    const beta = await aCompany(app, "Testbolaget Beta AB");
    const membership = await addMembership(app, owner, beta, { user: waiting.person.id });
    const inBeta = await opened();
    const elsewhere = await opened({}, inBeta.client);
    // Beta's owner deactivates the member, and the change waits before its commit.
    const changer = await db.connect("app");
    const changed = gate();
    const changing = inTransaction(changer, { company: beta.id, ...beta.asOwner, channel: "rest" }, async () => {
      await changer.query("UPDATE access.memberships SET status = 'inactive' WHERE id = $1", [membership]);
      await changed.pass();
    });
    await untilAtGate(changed, changing);
    const approving = approveRequest(server, waiting.session, inBeta.request, { companyId: beta.id, scopes: ASKED }, { login: inBeta.binding });
    let waited: Response | "waited";
    let approvedElsewhere: Response | "no answer";
    let changedProgram: Response | "no answer";
    try {
      waited = await answeredWithoutWaiting(superuser, approving);
      approvedElsewhere = await answeredWithin(approveRequest(server, other.session, elsewhere.request, { companyId: other.company, scopes: ASKED }, { login: elsewhere.binding }), 5_000);
      changedProgram = await answeredWithin(writeAs(server, maker.session, "PATCH", `/v1/clients/${inBeta.client.clientId}`, { name: "Programmet två" }), 5_000);
    } finally {
      changed.open();
    }
    await changing;
    expect(waited).toBe("waited");
    expect(approvedElsewhere === "no answer" ? approvedElsewhere : approvedElsewhere.status).toBe(200);
    expect(changedProgram === "no answer" ? changedProgram : changedProgram.status).toBe(200);
    // The deactivation came first: the approval gives no consent, and the request is unused.
    expect(await jsonOf(await approving, 422)).toMatchObject({ code: "company-not-available" });
    expect((await consentsOf(inBeta.client.clientId)).map((consent) => consent.consent_company_id)).toEqual([other.company]);
    expect((await getRequest(server, waiting.session, inBeta.request, inBeta.binding)).status).toBe(200);
  });

  // D19: the page's choice of company carries the company to the approval alone.
  it("in a session whose company is another, gives the consent and the code in the company picked, and writes one sign-in entry there, the program's, and none elsewhere", async () => {
    const alfa = await apiCompany(server, { app, owner });
    const beta = await aCompany(app, "Testbolaget Beta AB");
    await addMembership(app, owner, beta, { user: alfa.creator.id });
    const signInsOf = async (company: string): Promise<Record<string, unknown>[]> =>
      (await entriesOf(company, alfa.creator)).filter((entry) => entry.heading === "sign-in").map((entry) => entry.details);
    // The session's choice of its company wrote the web app's entry there.
    const before = await signInsOf(alfa.id);
    expect(before.map((details) => details["application"])).toEqual(["web"]);
    const client = await program({ name: "Orderprogrammet" });
    const request = await opened({}, client);
    server.clock.advance(MINUTE);
    const answer = await approveRequest(server, alfa.session, request.request, { companyId: beta.id, scopes: ASKED }, { login: request.binding, ipAddress: "198.51.100.7" });
    expect(readBack((await jsonOf<{ redirectTo: string }>(answer)).redirectTo)["code"]).toMatch(CODE);
    expect((await consentsOf(client.clientId)).map((consent) => consent.consent_company_id)).toEqual([beta.id]);
    expect((await codesOf(client.clientId)).map((code) => code.company)).toEqual([beta.id]);
    expect(await signInsOf(beta.id)).toEqual([
      expect.objectContaining({ application: "compatible-client", clientId: client.clientId, clientName: "Orderprogrammet", ipAddress: "198.51.100.7", outcome: "succeeded" }) as unknown,
    ]);
    expect(await signInsOf(alfa.id)).toEqual(before);
    // The consent's own entry stands beside it, and the session still works in its own company.
    expect((await entriesOf(beta.id, alfa.creator)).map((entry) => entry.heading).sort()).toEqual(["client-consent-given", "sign-in"]);
    expect(await jsonOf(await getAs(server, alfa.session, "/v1/company"))).toMatchObject({ id: alfa.id });
  });

  it("sends the browser to the registered redirect URI when the request sent none, and keeps the URI's own query", async () => {
    const { company, session } = await signedIn();
    const sent = await opened({ redirect_uri: PROGRAM_REDIRECT_URI });
    expect((await approved(session, company, sent)).startsWith(`${PROGRAM_REDIRECT_URI}?code=nfe_`)).toBe(true);
    expect((await codesOf(sent.client.clientId)).map((code) => code.redirect_uri_sent)).toEqual([true]);
    // Each registered URI with a query, how the browser goes back to it, and whether the request sends it.
    for (const [registered, start] of [
      ["https://program.example.com/callback?app=a%20b&x", "https://program.example.com/callback?app=a%20b&x&"],
      ["https://program.example.com/callback?", "https://program.example.com/callback?"],
    ] as const) {
      const request = await opened({}, await program({ redirectUri: registered }));
      const redirectTo = await approved(session, company, request);
      expect(redirectTo).toBe(sentBack({ code: new URL(redirectTo).searchParams.get("code") ?? "", state: "made-up-state" }, start));
      const denied = await openStep(server, request.client.clientId, { scope: "profile" });
      const denial = await jsonOf<{ redirectTo: string }>(await denyRequest(server, session, denied.request, { login: denied.binding }));
      expect(denial.redirectTo).toBe(sentBack({ error: "access_denied", state: "made-up-state" }, start));
    }
  });

  it.each([
    ["one with signs that a query gives a meaning", HARD_STATE],
    ["one of 1001 characters with å, ä and ö", LONG_STATE],
  ])("gives the state back as it came, percent-encoded as UTF-8, with the code and at a denial: %s", async (_what, state) => {
    const { company, session } = await signedIn();
    const client = await program();
    const request = await opened({ state }, client);
    const redirectTo = await approved(session, company, request);
    const back = readBack(redirectTo);
    expect(back).toEqual({ code: expect.stringMatching(CODE) as unknown, state });
    expect(redirectTo).toBe(sentBack({ code: back["code"] ?? "", state }));
    const denied = await opened({ state }, client);
    const denial = await jsonOf<{ redirectTo: string }>(await denyRequest(server, session, denied.request, { login: denied.binding }));
    expect(readBack(denial.redirectTo)).toEqual({ error: "access_denied", state });
    expect(denial.redirectTo).toBe(sentBack({ error: "access_denied", state }));
  });

  // Check point 13 (L14's and L19's halves). No operation of the registry has a scope that a member may call nothing
  // of, so test-only reads show it: two of bookkeeping, each with a permission of its own.
  it("refuses a scope whose operations the person may call none of in the company, at the redirect, and passes one that some operation of allows", async () => {
    // The database stamps an invitation's end with its own clock, so this app's clock starts there.
    const checked = signInApp(pool.database, { clock: testClock(new Date()), options: withRightChecks(["vouchers.view", "accounts.view"]) });
    const company = await apiCompany(checked, { app, owner });
    const member = await newMember(checked, { app, owner }, company);
    const session = await sessionIn(checked, member.person, company.id);
    const client = await program({ scopes: ["bookkeeping", "profile"] });
    const body = { companyId: company.id, scopes: ["bookkeeping", "profile"] };
    // A member with no program holds neither permission.
    const lacking = await openStep(checked, client.clientId, { scope: "bookkeeping profile", state: HARD_STATE });
    const refused = await jsonOf<{ redirectTo: string }>(await approveRequest(checked, session, lacking.request, body, { login: lacking.binding }));
    expect(readBack(refused.redirectTo)).toEqual({ error: "access_denied", error_description: "Not licensed for requested scope", state: HARD_STATE });
    expect(refused.redirectTo).toBe(sentBack({ error: "access_denied", error_description: "Not licensed for requested scope", state: HARD_STATE }));
    expect(await consentsOf(client.clientId)).toEqual([]);
    expect(await codesOf(client.clientId)).toEqual([]);
    expect((await entriesOf(company.id, member.person)).filter((entry) => entry.details["application"] !== "web").map((entry) => entry.heading)).not.toContain("client-consent-given");
    expect((await entriesOf(company.id, member.person)).map((entry) => entry.details["application"])).not.toContain("compatible-client");
    // The request is used, as a denial uses it.
    expect(await jsonOf(await approveRequest(checked, session, lacking.request, body, { login: lacking.binding }), 422)).toEqual(REQUEST_INVALID);
    // A session of one company picks another where the person holds one of them: the company picked decides.
    const mine = await apiCompany(checked, { app, owner }, "Testbolaget Beta AB", member.person);
    expect((await calls.assignProgram(checked, mine.session, mine.membership, "bookkeeping", { permissions: ["vouchers.view"] })).status).toBe(200);
    const inMine = await openStep(checked, client.clientId, { scope: "bookkeeping profile" });
    const given = await approveRequest(checked, session, inMine.request, { ...body, companyId: mine.id }, { login: inMine.binding });
    expect(readBack((await jsonOf<{ redirectTo: string }>(given)).redirectTo)["code"]).toMatch(CODE);
    // And in the first company the scope is still refused, also by a session of the other.
    const again = await openStep(checked, client.clientId, { scope: "bookkeeping profile" });
    const still = await approveRequest(checked, mine.session, again.request, body, { login: again.binding });
    expect(readBack((await jsonOf<{ redirectTo: string }>(still)).redirectTo)["error"]).toBe("access_denied");
    expect((await consentsOf(client.clientId)).map((consent) => consent.consent_company_id)).toEqual([mine.id]);
  });

  // L23's half, D56 (the owner's choices G and N of 2026-12-01).
  it("refuses a session from a BankID login with bankid-session-not-allowed, writes nothing and leaves the request open for a sign-in with the password", async () => {
    const number = await freeNumber(owner);
    const person = await addSignInIdentity(owner, { personalIdentityNumber: number });
    await turnOnBankId(owner, person.id);
    const company = await companyOf(person);
    const request = await opened();
    const session = await bankIdSignIn(server, server.bankId, { ...person, personalIdentityNumber: number }, { cookies: { login: request.binding } });
    const before = await everyRow();
    // Before its other checks: other scopes than those asked get the same refusal.
    for (const scopes of [[...ASKED], ["profile"]]) {
      expect(await jsonOf(await approveRequest(server, session, request.request, { companyId: company, scopes }, { login: request.binding }), 422)).toEqual({
        type: "about:blank",
        title: "Unprocessable Content",
        status: 422,
        detail: "En session från en inloggning med BankID skapar ingen API-token, registrerar ingen klient, ger ingen klient en ny hemlighet och godkänner ingen klient. Logga in med lösenordet för att göra det.",
        code: "bankid-session-not-allowed",
      });
    }
    expect(await everyRow()).toBe(before);
    expect((await getRequest(server, session, request.request, request.binding)).status).toBe(200);
    server.clock.advance(MINUTE);
    const byPassword = (await signIn(server, person, { cookies: { login: request.binding } })).session;
    expect(readBack(await approved(byPassword, company, request))["code"]).toMatch(CODE);
    // Such a session may still deny one.
    const denied = await opened();
    const bankIdAgain = await bankIdSignIn(server, server.bankId, { ...person, personalIdentityNumber: number }, { cookies: { login: denied.binding } });
    expect((await denyRequest(server, bankIdAgain, denied.request, { login: denied.binding })).status).toBe(200);
  });

  it("shows the redirect once: a repeat with the key gets answer-shown-once, with nothing of the code or the state", async () => {
    const { company, session } = await signedIn();
    const request = await opened({ state: "hemligt-tillstånd" });
    const body = { companyId: company, scopes: ASKED };
    const first = await approveRequest(server, session, request.request, body, { login: request.binding, key: "approve-once" });
    expect(readBack((await jsonOf<{ redirectTo: string }>(first)).redirectTo)["code"]).toMatch(CODE);
    const again = await approveRequest(server, session, request.request, body, { login: request.binding, key: "approve-once" });
    expect(await jsonOf(again, 409)).toMatchObject({ code: "answer-shown-once", answer: {} });
    expect(await codesOf(request.client.clientId)).toHaveLength(1);
    const kept = await superuser.query<{ kept: string }>("SELECT coalesce(string_agg(t::text, ' '), '') AS kept FROM ledger.idempotency_keys AS t WHERE idempotency_key = 'approve-once'");
    expect(kept.rows[0]?.kept).toContain("approve-once");
    expect(kept.rows[0]?.kept).not.toContain("hemligt");
  });

  it("fails an approval whose code the database does not issue, and commits nothing of it", async () => {
    const failing = appPoolRewriting(db, 2, (text) => (text.includes("access.issue_compatible_code(") ? "SELECT NULL::uuid AS id" : text));
    try {
      const broken = signInApp(failing.database, { clock: server.clock });
      const { company, session } = await signedIn();
      const request = await opened();
      const before = await everyRow();
      const answer = await approveRequest(broken, session, request.request, { companyId: company, scopes: ASKED }, { login: request.binding });
      expect(await jsonOf(answer, 500)).toMatchObject({ code: "internal-error" });
      expect(broken.reports).toEqual([expect.objectContaining({ message: expect.stringContaining("was not issued") as unknown })]);
      expect(await everyRow()).toBe(before);
      expect(readBack(await approved(session, company, request))["code"]).toMatch(CODE);
    } finally {
      await failing.pool.end();
    }
  });

  // Who may, and what becomes of the account, is tested with its tokens (compatible-api/login/service-account.db.test.ts).
  it("tells that a request is for the program's service account, and gives such a request the account's consent, and not the person's, with its code", async () => {
    const { person, company, session } = await signedIn();
    const request = await opened({ account_type: "service", scope: "profile" });
    expect(await jsonOf(await getRequest(server, session, request.request, request.binding))).toMatchObject({ kind: "compatible", serviceAccount: true, scopes: ["profile"] });
    const redirectTo = await approved(session, company, request, ["profile"]);
    const { code } = readBack(redirectTo);
    expect(code).toMatch(CODE);
    expect(redirectTo).toBe(sentBack({ code: code ?? "", state: "made-up-state" }));
    expect(await consentsOf(request.client.clientId)).toEqual([{ consent_company_id: company, kind: "serviceAccount", identity_id: person.id, scopes: ["profile"], revoked: false }]);
    expect(await codesOf(request.client.clientId)).toEqual([{ token_hash: tokenHash(code ?? ""), company, redirect_uri: PROGRAM_REDIRECT_URI, redirect_uri_sent: false, minutes: 10 }]);
  });

  it("fails an activation whose account the database does not make, and commits nothing of it", async () => {
    const failing = appPoolRewriting(db, 2, (text) => (text.includes("access.activate_service_account(") ? "SELECT NULL::uuid AS id" : text));
    try {
      const broken = signInApp(failing.database, { clock: server.clock });
      const { company, session } = await signedIn();
      const request = await opened({ account_type: "service" });
      const before = await everyRow();
      const answer = await approveRequest(broken, session, request.request, { companyId: company, scopes: ASKED }, { login: request.binding });
      expect(await jsonOf(answer, 500)).toMatchObject({ code: "internal-error" });
      expect(broken.reports).toEqual([expect.objectContaining({ message: expect.stringContaining("made no service account") as unknown })]);
      expect(await everyRow()).toBe(before);
      expect(readBack(await approved(session, company, request))["code"]).toMatch(CODE);
    } finally {
      await failing.pool.end();
    }
  });

  it("leaves an MCP client's approval in the same session as it was: its own code, and the issuer in the redirect", async () => {
    const { company, session } = await signedIn();
    const mcp = await approveThroughStep(server, session, company);
    expect(mcp.code).toMatch(/^nfa_[A-Za-z0-9_-]{43}$/);
    expect(new URL(mcp.redirectTo).searchParams.has("iss")).toBe(true);
  });

  it("leaves no token in an answer but the codes it gave, and no secret at rest", async () => {
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
