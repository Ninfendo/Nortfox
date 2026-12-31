// SPDX-License-Identifier: AGPL-3.0-only

// H1's web and MCP halves, and a compatible client's (issue 12,
// Behandlingshistorik 1; slice 2e, part 4a): a sign-in
// writes an entry in the company it signs in to, when the web app chooses
// the company (selectCompany, at each choice, also when switching: choice
// 8), and when the person of an MCP login or a compatible client's login
// approves its request in a company (approveAuthorizationRequest): Program "Användare", Rubrik "Inloggning",
// and in Händelse the method, the second step and the time of the
// identification (when the session began, after its last step), the
// personnummer when the method gives one, the application, "Webb" for the
// web app and the client's name for a client's login, and the IP address.
// The time of the identification tells a switch of company from a new
// sign-in. The entry is one row of access.events, written by the person,
// and its history row is the behandlingshistorik's entry. The server's table
// of screen words gives the program's and the heading's words. A BankID
// sign-in writes the method bankid with its personnummer and no second step,
// and Kontoaktivitet gets it too, after the first BankID login's password
// step as at the collect. An OIDC sign-in writes the method oidc, with no
// personnummer and no label of the account, which only the person's own
// Kontoaktivitet names.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool } from "../../../test/api.ts";
import { bankIdSignIn, freeNumber } from "../../../test/bankid.ts";
import { TestIdentityProvider } from "../../../test/identity-provider.ts";
import { linkAccount, oidcSession } from "../../../test/oidc.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { PERSONAL_IDENTITY_NUMBERS } from "../../../test/identities.ts";
import { addCompanyWithOwner } from "../../../test/ledger.ts";
import { aCompany, addMembership } from "../../../test/memberships.ts";
import { addCompatibleClient } from "../../../test/clients.ts";
import { openStep } from "../../../test/compatible-login.ts";
import { approveRequest, approveThroughStep, authorizeOverHttp, denyRequest, expectNoTokensButIssuedFromSignInApps, registerOverHttp, someVerifier } from "../../../test/oauth.ts";
import {
  MINUTE,
  NEW_DEVICE,
  TEST_ORIGIN,
  addSignInIdentity,
  challengeOf,
  chooseCompany,
  codeOf,
  expectNoSecretsAtRestFromSignInApps,
  passwordStep,
  setCookiesOf,
  signIn,
  signInApp,
  testClock,
  totpStep,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { ENTRY_WORDS } from "./entries.ts";

/** Addresses of the documentation range (RFC 5737), as a browser's requests come from them. */
const SIGN_IN_ADDRESS = "192.0.2.40";
const CHOICE_ADDRESS = "198.51.100.7";

interface Entry {
  readonly company_id: string;
  readonly program: string;
  readonly heading: string;
  readonly subject_id: string | null;
  readonly details: Record<string, unknown>;
  readonly at: Date;
}

describe("the behandlingshistorik of a sign-in", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads the company tables past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  /** The test identity provider of the OIDC sign-in. */
  let idp: TestIdentityProvider;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    idp = await TestIdentityProvider.start(TEST_ORIGIN);
    server = signInApp(pool.database, { clock: testClock(), options: { oidc: idp.providers() } });
  });

  afterAll(async () => {
    await idp.close();
    await pool.pool.end();
    await db.close();
  });

  async function companyOf(person: TestIdentity, name = "Testbolaget Alfa AB"): Promise<string> {
    return (await addCompanyWithOwner(app, { actor: person.id, kind: "user" }, { name })).row.company_id;
  }

  async function entriesIn(company: string, person: TestIdentity): Promise<Entry[]> {
    return (await superuser.query<Entry>(
      "SELECT company_id, program, heading, subject_id, details, at FROM access.events WHERE company_id = $1 AND subject_id = $2 ORDER BY at, id",
      [company, person.id],
    )).rows;
  }

  it("a web sign-in with the e-mail writes Användare, Inloggning, the method, the application and the IP address", async () => {
    const person = await addSignInIdentity(owner);
    const company = await companyOf(person);
    const { session } = await signIn(server, person, { ipAddress: SIGN_IN_ADDRESS });
    const signedInAt = server.clock.now().toISOString();
    expect((await chooseCompany(server, session, company, { ipAddress: CHOICE_ADDRESS })).status).toBe(200);
    expect(await entriesIn(company, person)).toEqual([
      {
        company_id: company,
        program: "users",
        heading: "sign-in",
        subject_id: person.id,
        details: { method: "password-email", secondStep: "totp", identifiedAt: signedInAt, application: "web", ipAddress: CHOICE_ADDRESS, outcome: "succeeded" },
        at: server.clock.now(),
      },
    ]);
    // The entry's history row is the behandlingshistorik's entry, by the person.
    const history = await superuser.query<{ operation: string; actor_id: string; actor_kind: string; new_values: { details: unknown } }>(
      "SELECT operation, actor_id, actor_kind, new_values FROM audit.history WHERE company_id = $1 AND table_name = 'access.events'",
      [company],
    );
    expect(history.rows.map(({ operation, actor_id, actor_kind, new_values }) => ({ operation, actor_id, actor_kind, details: new_values.details }))).toEqual([
      {
        operation: "INSERT",
        actor_id: person.id,
        actor_kind: "user",
        details: { method: "password-email", secondStep: "totp", identifiedAt: signedInAt, application: "web", ipAddress: CHOICE_ADDRESS, outcome: "succeeded" },
      },
    ]);
    // The server's screen words of the entry.
    expect(ENTRY_WORDS.programs.users).toBe("Användare");
    expect(ENTRY_WORDS.headings["sign-in"]).toBe("Inloggning");
    // The method and the time of the identification share the line Identifiering, as in "Identifiering: <method>, <date and time>".
    expect(ENTRY_WORDS.details).toEqual({
      method: "Identifiering",
      identifiedAt: "Identifiering",
      personalIdentityNumber: "Personnummer",
      application: "Applikation",
      clientName: "Applikation",
      ipAddress: "IP-adress",
    });
    expect(ENTRY_WORDS.applications).toEqual({ web: "Webb", "mcp-client": "MCP-klient", "compatible-client": "Integration" });
  });

  it("writes an IPv4 client's address as IPv4, also when the socket gives it in the IPv4-mapped IPv6 form", async () => {
    const person = await addSignInIdentity(owner);
    const company = await companyOf(person);
    const { session } = await signIn(server, person);
    // A server that listens on both IPv4 and IPv6 sees an IPv4 client as ::ffff:a.b.c.d.
    expect((await chooseCompany(server, session, company, { ipAddress: `::ffff:${CHOICE_ADDRESS}` })).status).toBe(200);
    server.clock.advance(MINUTE);
    // An IPv6 client's address stays as it is (RFC 3849's documentation range).
    expect((await chooseCompany(server, session, company, { ipAddress: "2001:db8::7" })).status).toBe(200);
    expect((await entriesIn(company, person)).map((entry) => entry.details["ipAddress"])).toEqual([CHOICE_ADDRESS, "2001:db8::7"]);
  });

  it("a sign-in with the personnummer and the password also writes the personnummer", async () => {
    const number = PERSONAL_IDENTITY_NUMBERS[0];
    const person = await addSignInIdentity(owner, { personalIdentityNumber: number });
    const company = await companyOf(person);
    const challenge = await challengeOf(await passwordStep(server, number, person.password));
    const signedIn = await totpStep(server, challenge, codeOf(person, server.clock.now()));
    const session = setCookiesOf(signedIn)["__Host-nortfox-session"]?.value ?? "";
    expect((await chooseCompany(server, session, company, { ipAddress: CHOICE_ADDRESS })).status).toBe(200);
    expect((await entriesIn(company, person)).map((entry) => entry.details)).toEqual([
      {
        method: "password-personnummer",
        secondStep: "totp",
        identifiedAt: server.clock.now().toISOString(),
        personalIdentityNumber: number,
        application: "web",
        ipAddress: CHOICE_ADDRESS,
        outcome: "succeeded",
      },
    ]);
    // A sign-in with the e-mail of the same person writes no personnummer.
    server.clock.advance(MINUTE);
    const byEmail = (await signIn(server, person)).session;
    expect((await chooseCompany(server, byEmail, company, { ipAddress: CHOICE_ADDRESS })).status).toBe(200);
    expect((await entriesIn(company, person)).at(-1)?.details).toEqual({
      method: "password-email",
      secondStep: "totp",
      identifiedAt: server.clock.now().toISOString(),
      application: "web",
      ipAddress: CHOICE_ADDRESS,
      outcome: "succeeded",
    });
  });

  it("a BankID sign-in also writes the personnummer: the method bankid with the time of the identification, no second step, the application and the IP address", async () => {
    const number = PERSONAL_IDENTITY_NUMBERS[2];
    const person = await addSignInIdentity(owner, { personalIdentityNumber: number });
    const company = await companyOf(person);
    // The first BankID login: the session comes at its password step.
    server.clock.advance(MINUTE);
    const first = await bankIdSignIn(server, server.bankId, { ...person, personalIdentityNumber: number }, { ipAddress: SIGN_IN_ADDRESS });
    const firstAt = server.clock.now().toISOString();
    expect((await chooseCompany(server, first, company, { ipAddress: CHOICE_ADDRESS })).status).toBe(200);
    // A later one: the session comes at the collect.
    server.clock.advance(MINUTE);
    const later = await bankIdSignIn(server, server.bankId, { ...person, personalIdentityNumber: number }, { ipAddress: SIGN_IN_ADDRESS });
    const laterAt = server.clock.now().toISOString();
    expect((await chooseCompany(server, later, company, { ipAddress: CHOICE_ADDRESS })).status).toBe(200);
    const bankId = (identifiedAt: string): Record<string, unknown> => ({
      method: "bankid",
      identifiedAt,
      personalIdentityNumber: number,
      application: "web",
      ipAddress: CHOICE_ADDRESS,
      outcome: "succeeded",
    });
    expect((await entriesIn(company, person)).map((entry) => entry.details)).toEqual([bankId(firstAt), bankId(laterAt)]);
    // Kontoaktivitet has each sign-in, the one after the password step too. Each was in a browser that held no device cookie, so it says that its device is new.
    const account = await superuser.query<{ details: Record<string, unknown> }>("SELECT details FROM access.account_events WHERE identity_id = $1 AND kind = 'sign-in' ORDER BY at, id", [
      person.id,
    ]);
    expect(account.rows.map((row) => row.details)).toEqual([
      { method: "bankid", application: "web", ipAddress: SIGN_IN_ADDRESS, outcome: "succeeded", ...NEW_DEVICE },
      { method: "bankid", application: "web", ipAddress: SIGN_IN_ADDRESS, outcome: "succeeded", ...NEW_DEVICE },
    ]);
  });

  it("writes the known device as the second step of a sign-in on it", async () => {
    const person = await addSignInIdentity(owner);
    const company = await companyOf(person);
    const { device } = await signIn(server, person);
    server.clock.advance(MINUTE);
    const known = setCookiesOf(await passwordStep(server, person.email, person.password, { cookies: { device } }));
    const session = known["__Host-nortfox-session"]?.value ?? "";
    expect((await chooseCompany(server, session, company)).status).toBe(200);
    expect((await entriesIn(company, person)).map((entry) => entry.details)).toEqual([
      { method: "password-email", secondStep: "known-device", identifiedAt: server.clock.now().toISOString(), application: "web", outcome: "succeeded" },
    ]);
  });

  it("writes one at each choice, also when switching, in the company chosen", async () => {
    const person = await addSignInIdentity(owner);
    const alfa = await companyOf(person, "Testbolaget Alfa AB");
    const beta = await aCompany(app, "Testbolaget Beta AB");
    await addMembership(app, owner, beta, { user: person.id });
    const { session } = await signIn(server, person);
    const signedInAt = server.clock.now();
    for (const company of [alfa, beta.id, alfa]) {
      server.clock.advance(MINUTE);
      expect((await chooseCompany(server, session, company)).status).toBe(200);
    }
    expect(await entriesIn(alfa, person)).toHaveLength(2);
    expect(await entriesIn(beta.id, person)).toHaveLength(1);
    // Each names when the person identified, apart from when it was written: a switch is told from a new sign-in.
    const entries = [...(await entriesIn(alfa, person)), ...(await entriesIn(beta.id, person))].sort((a, b) => a.at.getTime() - b.at.getTime());
    expect(entries.map((entry) => [entry.details["identifiedAt"], entry.at.getTime() - signedInAt.getTime()])).toEqual([
      [signedInAt.toISOString(), MINUTE],
      [signedInAt.toISOString(), 2 * MINUTE],
      [signedInAt.toISOString(), 3 * MINUTE],
    ]);
    // A refused choice writes nothing.
    const gamma = await aCompany(app, "Testbolaget Gamma AB");
    expect((await chooseCompany(server, session, gamma.id)).status).toBe(422);
    expect((await superuser.query("SELECT 1 FROM access.events WHERE company_id = $1", [gamma.id])).rows).toEqual([]);
  });

  it("an MCP login writes the application mcp-client with the client's id and name, in the company the person approves it in", async () => {
    const person = await addSignInIdentity(owner);
    const alfa = await companyOf(person, "Testbolaget Alfa AB");
    const beta = await aCompany(app, "Testbolaget Beta AB");
    await addMembership(app, owner, beta, { user: person.id });
    server.clock.advance(MINUTE);
    const { session } = await signIn(server, person, { ipAddress: SIGN_IN_ADDRESS });
    const signedInAt = server.clock.now().toISOString();
    const clientId = await registerOverHttp(server, { client_name: "Kodassistenten" });
    server.clock.advance(MINUTE);
    await approveThroughStep(server, session, beta.id, { clientId, ipAddress: CHOICE_ADDRESS });
    const details = {
      method: "password-email",
      secondStep: "totp",
      identifiedAt: signedInAt,
      application: "mcp-client",
      clientId,
      clientName: "Kodassistenten",
      ipAddress: CHOICE_ADDRESS,
      outcome: "succeeded",
    };
    const signIns = async (company: string): Promise<Entry[]> => (await entriesIn(company, person)).filter((entry) => entry.heading === "sign-in");
    expect(await signIns(beta.id)).toEqual([{ company_id: beta.id, program: "users", heading: "sign-in", subject_id: person.id, details, at: server.clock.now() }]);
    expect(await signIns(alfa)).toEqual([]);
    // The entry's history row is by the person, a user, beside the consent's own entry.
    const history = await superuser.query<{ actor_id: string; actor_kind: string; heading: string; details: unknown }>(
      `SELECT actor_id, actor_kind, new_values ->> 'heading' AS heading, new_values -> 'details' AS details FROM audit.history
       WHERE company_id = $1 AND table_name = 'access.events' ORDER BY id`,
      [beta.id],
    );
    expect(history.rows.filter((row) => row.heading === "sign-in")).toEqual([{ actor_id: person.id, actor_kind: "user", heading: "sign-in", details }]);
    expect(history.rows.map((row) => row.heading)).toContain("consent-given");
    expect(ENTRY_WORDS.headings["consent-given"]).toBe("MCP-samtycke givet");
    expect(ENTRY_WORDS.headings["consent-revoked"]).toBe("MCP-samtycke återkallat");
    // A denial writes no sign-in.
    const denied = await authorizeOverHttp(server, clientId, someVerifier());
    expect((await denyRequest(server, session, denied.request, { login: denied.binding })).status).toBe(200);
    expect(await signIns(beta.id)).toHaveLength(1);
  });

  it("an MCP login after a sign-in with the personnummer and the password writes the personnummer too", async () => {
    const number = PERSONAL_IDENTITY_NUMBERS[1];
    const person = await addSignInIdentity(owner, { personalIdentityNumber: number });
    const company = await companyOf(person);
    server.clock.advance(MINUTE);
    const challenge = await challengeOf(await passwordStep(server, number, person.password));
    const signedIn = await totpStep(server, challenge, codeOf(person, server.clock.now()));
    const session = setCookiesOf(signedIn)["__Host-nortfox-session"]?.value ?? "";
    const clientId = await registerOverHttp(server, { client_name: "Rapportroboten" });
    await approveThroughStep(server, session, company, { clientId });
    expect((await entriesIn(company, person)).filter((entry) => entry.heading === "sign-in").map((entry) => entry.details)).toEqual([
      {
        method: "password-personnummer",
        secondStep: "totp",
        identifiedAt: server.clock.now().toISOString(),
        personalIdentityNumber: number,
        application: "mcp-client",
        clientId,
        clientName: "Rapportroboten",
        outcome: "succeeded",
      },
    ]);
  });

  it("a compatible client's login writes the application compatible-client with the client's id and name, in the company the person approves it in", async () => {
    const maker = await addSignInIdentity(owner);
    const makers = await companyOf(maker, "Programbolaget Delta AB");
    const { row: client } = await addCompatibleClient(app, makers, { actor: maker.id, kind: "user" }, { name: "Orderprogrammet", scopes: ["profile", "customer"] });
    const person = await addSignInIdentity(owner);
    const company = await companyOf(person);
    server.clock.advance(MINUTE);
    const { session } = await signIn(server, person, { ipAddress: SIGN_IN_ADDRESS });
    const signedInAt = server.clock.now().toISOString();
    server.clock.advance(MINUTE);
    const request = await openStep(server, client.client_id, { scope: "customer profile" });
    const answer = await approveRequest(server, session, request.request, { companyId: company, scopes: ["customer", "profile"] }, { login: request.binding, ipAddress: CHOICE_ADDRESS });
    expect(answer.status).toBe(200);
    const details = {
      method: "password-email",
      secondStep: "totp",
      identifiedAt: signedInAt,
      application: "compatible-client",
      clientId: client.client_id,
      clientName: "Orderprogrammet",
      ipAddress: CHOICE_ADDRESS,
      outcome: "succeeded",
    };
    expect((await entriesIn(company, person)).filter((entry) => entry.heading === "sign-in")).toEqual([
      { company_id: company, program: "users", heading: "sign-in", subject_id: person.id, details, at: server.clock.now() },
    ]);
    // The entry's history row is by the person, a user, beside the consent's own entry; the registering company gets neither.
    const history = await superuser.query<{ actor_id: string; actor_kind: string; heading: string }>(
      `SELECT actor_id, actor_kind, new_values ->> 'heading' AS heading FROM audit.history
       WHERE company_id = $1 AND table_name = 'access.events' ORDER BY id`,
      [company],
    );
    expect(history.rows.filter((row) => row.heading === "sign-in")).toEqual([{ actor_id: person.id, actor_kind: "user", heading: "sign-in" }]);
    expect(history.rows.map((row) => row.heading)).toContain("client-consent-given");
    expect(await entriesIn(makers, person)).toEqual([]);
    // A denial writes no sign-in.
    const denied = await openStep(server, client.client_id, { scope: "profile" });
    expect((await denyRequest(server, session, denied.request, { login: denied.binding })).status).toBe(200);
    expect((await entriesIn(company, person)).filter((entry) => entry.heading === "sign-in")).toHaveLength(1);
  });

  // A client names itself at its registration, so its name never takes the
  // place of the web app's code: the kind and the name are apart.
  it("an MCP client that calls itself web or Webb still writes an MCP login, never the web app's application", async () => {
    const person = await addSignInIdentity(owner);
    const company = await companyOf(person);
    server.clock.advance(MINUTE);
    const { session } = await signIn(server, person);
    const clients: string[] = [];
    for (const name of ["web", "Webb"]) {
      const clientId = await registerOverHttp(server, { client_name: name });
      clients.push(clientId);
      // A minute apart, so the entries come in this order.
      server.clock.advance(MINUTE);
      await approveThroughStep(server, session, company, { clientId });
    }
    const signIns = (await entriesIn(company, person)).filter((entry) => entry.heading === "sign-in");
    expect(signIns.map((entry) => [entry.details["application"], entry.details["clientId"], entry.details["clientName"]])).toEqual([
      ["mcp-client", clients[0], "web"],
      ["mcp-client", clients[1], "Webb"],
    ]);
  });

  it("an OIDC sign-in's entry holds no label: the method oidc with the time of the identification, no personnummer, the application and the IP address", async () => {
    // A person with a personnummer, which an OIDC sign-in gives no entry: a free one, since the tests above hold theirs.
    const number = await freeNumber(owner);
    const person = await addSignInIdentity(owner, { personalIdentityNumber: number });
    const company = await companyOf(person);
    server.clock.advance(MINUTE);
    const account = idp.addAccount("test-idp", { id: "account-of-the-entry", email: "elin.entry@example.org" }).id;
    await linkAccount(server, idp, (await signIn(server, person)).session, "test-idp", account, person.password);
    server.clock.advance(MINUTE);
    const session = await oidcSession(server, idp, "test-idp", account);
    const at = server.clock.now().toISOString();
    expect((await chooseCompany(server, session, company, { ipAddress: CHOICE_ADDRESS })).status).toBe(200);
    const [entry] = (await entriesIn(company, person)).slice(-1);
    expect(entry?.details).toEqual({ method: "oidc", identifiedAt: at, application: "web", ipAddress: CHOICE_ADDRESS, outcome: "succeeded" });
    expect(JSON.stringify(entry)).not.toContain("elin.entry@example.org");
    expect(JSON.stringify(entry)).not.toContain(number);
    // Kontoaktivitet names the provider and the label, which the person's own history may show.
    const events = await superuser.query<{ details: Record<string, unknown> }>("SELECT details FROM access.account_events WHERE identity_id = $1 AND kind = 'sign-in' ORDER BY at, id", [person.id]);
    expect(events.rows.at(-1)?.details).toEqual({ method: "oidc", application: "web", outcome: "succeeded", ...NEW_DEVICE, provider: "test-idp", accountLabel: "elin.entry@example.org" });
  });

  it("leaves no token in an answer but the codes the approvals gave, and no secret at rest", async () => {
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
