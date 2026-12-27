// SPDX-License-Identifier: AGPL-3.0-only

// The owner's decided points (issue section 8), through the real provider
// (slice 2f, part 4): each session here is a BankID login that the relying
// party provider made against the stand-in of BankID's relying party API,
// as an install with BankID set up makes one.
//
// - R1's half: such a session ends after the lower of the membership's idle
//   logout and 2 hours, with the test clock (item 1). That getSession gives
//   that idle time, and 2d's warning before it, are part 7's.
// - R2: in such a session a BankID verification approves the name, the
//   mobile number, an unlink and the deletion (item 2), and an order that
//   the person cancelled (cancelBankIdVerification) approves none of them,
//   once BankID's cancel has ended it. Every other change
//   refuses it with the code and at the pointer of item 2, and nothing
//   changes: 422 password-verification-required from startBankIdVerification
//   at /change/email for a new e-mail address, else at /operation, and from
//   updateMe with a new e-mail address and an order at /verification; and 400
//   invalid-request under /verification from enrolTotp, updateTwoStep,
//   createRecoveryCode and linkOidc, which take the password alone.
// - R3's half: such a session gets 422 bankid-session-not-allowed from
//   createApiToken, approveAuthorizationRequest, createClient and
//   rotateClientSecret, the four on main, and nothing changes (item 3). The
//   compatible consent's approval and a service account's activation are 2e's,
//   and part 7's.
//
// The people are made up, each personnummer is one of the fixture guard's
// list, and each address is of the documentation ranges.

import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { cancelVerification, freeNumber, giveNumber, startVerification, turnOnBankId } from "../../../test/bankid.ts";
import { standInApp, standInSignIn, standInVerifiedOrder, type StandInApp } from "../../../test/bankid-stand-in-app.ts";
import { clientBody, makeClient, sendSecretWrite } from "../../../test/clients.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { TestIdentityProvider } from "../../../test/identity-provider.ts";
import { aCompany, addMembership } from "../../../test/memberships.ts";
import { approveRequest, authorizeOverHttp, denyRequest, expectNoTokensButIssuedFromSignInApps, getRequest, registerOverHttp, someVerifier } from "../../../test/oauth.ts";
import { linkAccount, linkOidcWith, unlinkOidcWith } from "../../../test/oidc.ts";
import { profile, verification } from "../../../test/profile.ts";
import { expectNoBankIdTokensInAnswers, expectNoSecretsInAnswers } from "../../../test/secrets.ts";
import {
  MINUTE,
  TEST_ORIGIN,
  addSignInIdentity,
  chooseCompany,
  expectNoSecretsAtRestFromSignInApps,
  getAs,
  jsonOf,
  signIn,
  testClock,
  writeAs,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { makeApiToken } from "../../../test/tokens.ts";
import { apiCompany, sessionIn, type ApiCompany } from "../../../test/users.ts";
import { tokenHash } from "../../auth/tokens.ts";

const BANKID_SESSION_NOT_ALLOWED: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "En session från en inloggning med BankID skapar ingen API-token, registrerar ingen klient, ger ingen klient en ny hemlighet och godkänner ingen klient. Logga in med lösenordet för att göra det.",
  code: "bankid-session-not-allowed",
};

const PASSWORD_VERIFICATION_REQUIRED = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "BankID får inte godkänna den här ändringen: en ändring som ger ut ett annat sätt att logga in kräver lösenordet.",
  code: "password-verification-required",
} as const;

describe("the owner's decided points, through the real provider", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  /** The test identity provider, whose accounts a person links and unlinks. */
  let idp: TestIdentityProvider;
  let bankId: StandInApp;
  /** A company whose creator, its owner, is a system administrator. */
  let alfa: ApiCompany;
  const people: TestIdentity[] = [];
  /** The identities of the test that runs, which give their personnummer back after it. */
  const holders: TestIdentity[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    idp = await TestIdentityProvider.start(TEST_ORIGIN);
    bankId = await standInApp(pool.database, { clock: testClock(), options: { oidc: idp.providers() } });
    alfa = await apiCompany(bankId.server, { app, owner });
    people.push(alfa.creator);
  });

  afterEach(async () => {
    // Each personnummer of the fixture guard's list serves one identity at a time: the person deletes the NortFox ID with the password, which leaves each company first, and frees it.
    for (const person of holders.splice(0)) {
      if ((await superuser.query("SELECT 1 FROM access.identities WHERE id = $1 AND status = 'active'", [person.id])).rowCount === 1) {
        bankId.server.clock.advance(MINUTE);
        const { session } = await signIn(bankId.server, person);
        expect((await profile.deleteMe(bankId.server, session, { confirmation: true, ...verification(person.password) })).status).toBe(204);
      }
    }
  });

  afterAll(async () => {
    await bankId.close();
    await idp.close();
    await pool.pool.end();
    await db.close();
  });

  /** A new person with a free personnummer and BankID on. */
  async function bankIdPerson(): Promise<TestIdentity & { readonly personalIdentityNumber: string }> {
    const personalIdentityNumber = await freeNumber(owner);
    const person = await addSignInIdentity(owner, { personalIdentityNumber });
    await turnOnBankId(owner, person.id);
    people.push(person);
    holders.push(person);
    return { ...person, personalIdentityNumber };
  }

  /** The session of a person in their BankID session: whether it lives, and how it ended. */
  async function endOf(session: string): Promise<{ ended_at: Date | null; end_reason: string | null } | undefined> {
    const found = await superuser.query<{ ended_at: Date | null; end_reason: string | null; method: string }>("SELECT ended_at, end_reason, method FROM access.sessions WHERE token_hash = $1", [
      tokenHash(session),
    ]);
    const [row] = found.rows;
    // Each session here comes from a BankID login.
    expect(row?.method).toBe("bankid");
    return row === undefined ? undefined : { ended_at: row.ended_at, end_reason: row.end_reason };
  }

  describe("a session from a BankID login ends after the lower of the membership's idle logout and 2 hours (R1's half)", () => {
    /** A person signed in with BankID through the stand-in, whose session works in a company with `idle` minutes, or in none. */
    async function bankIdSession(idle: number | undefined): Promise<string> {
      const person = await bankIdPerson();
      const session = await standInSignIn(bankId, person);
      if (idle !== undefined) {
        const company = await aCompany(app, `Testbolaget Tomgång ${String(idle)} AB`);
        await addMembership(app, owner, company, { user: person.id, idle });
        expect((await chooseCompany(bankId.server, session, company.id)).status).toBe(200);
      }
      return session;
    }

    it("under a membership of 480 minutes it lives at 119 idle minutes, and ends at 120 with the reason idle", async () => {
      const session = await bankIdSession(480);
      bankId.server.clock.advance(119 * MINUTE);
      expect((await getAs(bankId.server, session, "/v1/company")).status).toBe(200);
      bankId.server.clock.advance(119 * MINUTE);
      expect((await getAs(bankId.server, session, "/v1/company")).status).toBe(200);
      bankId.server.clock.advance(120 * MINUTE);
      expect((await getAs(bankId.server, session, "/v1/company")).status).toBe(401);
      expect(await endOf(session)).toEqual({ ended_at: bankId.server.clock.now(), end_reason: "idle" });
    });

    it("under a membership of 60 minutes it ends at 60", async () => {
      const session = await bankIdSession(60);
      bankId.server.clock.advance(59 * MINUTE);
      expect((await getAs(bankId.server, session, "/v1/company")).status).toBe(200);
      bankId.server.clock.advance(60 * MINUTE);
      expect((await getAs(bankId.server, session, "/v1/company")).status).toBe(401);
      expect((await endOf(session))?.end_reason).toBe("idle");
    });

    it("with no company it ends at 120 idle minutes", async () => {
      const session = await bankIdSession(undefined);
      bankId.server.clock.advance(119 * MINUTE);
      expect((await getAs(bankId.server, session, "/v1/session")).status).toBe(200);
      bankId.server.clock.advance(120 * MINUTE);
      expect((await getAs(bankId.server, session, "/v1/session")).status).toBe(401);
      expect((await endOf(session))?.end_reason).toBe("idle");
    });
  });

  describe("a BankID verification in such a session (R2)", () => {
    /** Everything that a change of the person's login data could change, but the counters of failed attempts. */
    async function loginRows(person: string): Promise<string> {
      const found = await superuser.query<{ rows: string }>(
        `SELECT pg_catalog.jsonb_build_array(
           (SELECT pg_catalog.to_jsonb(i) FROM access.identities AS i WHERE i.id = $1),
           (SELECT pg_catalog.jsonb_agg(p) FROM access.password_credentials AS p WHERE p.identity_id = $1),
           (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.totp_secrets AS t WHERE t.identity_id = $1),
           (SELECT pg_catalog.jsonb_agg(c ORDER BY c.id) FROM access.email_changes AS c WHERE c.identity_id = $1),
           (SELECT pg_catalog.jsonb_agg(r ORDER BY r.id) FROM access.recovery_codes AS r WHERE r.identity_id = $1),
           (SELECT pg_catalog.jsonb_agg(e ORDER BY e.id) FROM access.account_events AS e WHERE e.identity_id = $1),
           (SELECT pg_catalog.jsonb_agg(b ORDER BY b.id) FROM access.bankid_orders AS b WHERE b.identity_id = $1),
           (SELECT pg_catalog.jsonb_agg(l ORDER BY l.id) FROM access.oidc_links AS l WHERE l.identity_id = $1)
         )::text AS rows`,
        [person],
      );
      return found.rows[0]?.rows ?? "";
    }

    /** A person signed in with BankID through the stand-in: the person and the session. */
    async function bankIdSigned(): Promise<{ readonly person: TestIdentity & { readonly personalIdentityNumber: string }; readonly session: string }> {
      const person = await bankIdPerson();
      bankId.server.clock.advance(MINUTE);
      return { person, session: await standInSignIn(bankId, person) };
    }

    it("approves the name, the mobile number, an unlink and the deletion, each with an order that the stand-in completed", async () => {
      const { person, session } = await bankIdSigned();
      const number = person.personalIdentityNumber;
      const name = await standInVerifiedOrder(bankId, session, number, "updateMe", { firstName: "Alva", lastName: "Godkänd" });
      expect(name.collected).toEqual({ status: "complete" });
      expect(await jsonOf(await profile.updateMe(bankId.server, session, { firstName: "Alva", lastName: "Godkänd", verification: { bankIdOrderId: name.orderId } }))).toMatchObject({
        user: { name: "Alva Godkänd" },
      });
      const mobile = await standInVerifiedOrder(bankId, session, number, "updateMe", { mobile: "070-174 06 28" });
      expect(await jsonOf(await profile.updateMe(bankId.server, session, { mobile: "070-174 06 28", verification: { bankIdOrderId: mobile.orderId } }))).toMatchObject({
        mobile: "070-174 06 28",
      });
      // An account to unlink, linked with the password, which every session may give.
      await linkAccount(bankId.server, idp, session, "test-idp", idp.addAccount("test-idp", { id: `account-${randomUUID()}` }).id, person.password);
      const unlink = await standInVerifiedOrder(bankId, session, number, "unlinkOidc", { provider: "test-idp" });
      expect((await unlinkOidcWith(bankId.server, session, "test-idp", { verification: { bankIdOrderId: unlink.orderId } })).status).toBe(204);
      expect((await superuser.query("SELECT 1 FROM access.oidc_links WHERE identity_id = $1", [person.id])).rowCount).toBe(0);
      const deletion = await standInVerifiedOrder(bankId, session, number, "deleteMe", { confirmation: true });
      expect((await profile.deleteMe(bankId.server, session, { confirmation: true, verification: { bankIdOrderId: deletion.orderId } })).status).toBe(204);
      expect((await superuser.query<{ status: string }>("SELECT status FROM access.identities WHERE id = $1", [person.id])).rows).toEqual([{ status: "deleted" }]);
    });

    it("approves nothing with an order that the person cancelled: the cancel ends it at BankID through the real provider, and the change gets 422 verification-failed", async () => {
      const { person, session } = await bankIdSigned();
      for (const [operation, change, send] of [
        ["updateMe", { firstName: "Alva", lastName: "Avbruten" }, (bankIdOrderId: string) => profile.updateMe(bankId.server, session, { firstName: "Alva", lastName: "Avbruten", verification: { bankIdOrderId } })],
        ["deleteMe", { confirmation: true }, (bankIdOrderId: string) => profile.deleteMe(bankId.server, session, { confirmation: true, verification: { bankIdOrderId } })],
      ] as const) {
        bankId.server.clock.advance(MINUTE);
        const order = await jsonOf<{ orderId: string }>(await startVerification(bankId.server, session, operation, change), 201);
        const orderRef = bankId.lastOrderRef();
        expect((await cancelVerification(bankId.server, session, order.orderId)).status).toBe(204);
        expect(bankId.stand.requests.filter((request) => request.path.endsWith("/cancel") && (request.body as { orderRef?: unknown }).orderRef === orderRef)).toHaveLength(1);
        expect(bankId.stand.orders.get(orderRef)?.state).toEqual({ status: "failed", hintCode: "userCancel" });
        const before = await loginRows(person.id);
        expect(await jsonOf(await send(order.orderId), 422)).toMatchObject({ code: "verification-failed", pointer: "/verification" });
        expect(await loginRows(person.id)).toBe(before);
      }
      expect((await superuser.query<{ status: string }>("SELECT status FROM access.identities WHERE id = $1", [person.id])).rows).toEqual([{ status: "active" }]);
    });

    it.each([
      ["updateMe with the e-mail address", "updateMe", { email: "alva.bankid@example.com" }, "/change/email"],
      ["updateMe with the e-mail address and the name", "updateMe", { email: "alva.bankid@example.com", firstName: "Alva", lastName: "Ny" }, "/change/email"],
      ["updateMe with the e-mail address and the mobile number", "updateMe", { email: "alva.bankid@example.com", mobile: "070-174 06 29" }, "/change/email"],
      ["enrolTotp", "enrolTotp", {}, "/operation"],
      ["updateTwoStep", "updateTwoStep", { twoStep: "every_login" }, "/operation"],
      ["createRecoveryCode", "createRecoveryCode", {}, "/operation"],
      ["linkOidc", "linkOidc", { provider: "test-idp", code: "a-code-of-the-provider", state: `nff_${"S".repeat(43)}` }, "/operation"],
    ] as const)("startBankIdVerification refuses %s with password-verification-required at its pointer, asks BankID nothing, and nothing changes", async (_id, operation, change, pointer) => {
      const { person, session } = await bankIdSigned();
      const before = await loginRows(person.id);
      const starts = bankId.stand.requests.filter((request) => request.path.endsWith("/auth")).length;
      expect(await jsonOf(await startVerification(bankId.server, session, operation, change), 422)).toEqual({ ...PASSWORD_VERIFICATION_REQUIRED, pointer });
      expect(bankId.stand.requests.filter((request) => request.path.endsWith("/auth")).length).toBe(starts);
      expect(await loginRows(person.id)).toBe(before);
    });

    it("updateMe with a new e-mail address refuses a complete order with password-verification-required at /verification, and nothing changes", async () => {
      const { person, session } = await bankIdSigned();
      const right = await standInVerifiedOrder(bankId, session, person.personalIdentityNumber, "updateMe", { firstName: "Alva", lastName: "Ny" });
      const before = await loginRows(person.id);
      const answer = await profile.updateMe(bankId.server, session, { firstName: "Alva", lastName: "Ny", email: "alva.ny.bankid@example.com", verification: { bankIdOrderId: right.orderId } });
      expect(await jsonOf(answer, 422)).toEqual({ ...PASSWORD_VERIFICATION_REQUIRED, pointer: "/verification" });
      expect(await loginRows(person.id)).toBe(before);
    });

    it.each([
      ["enrolTotp", (session: string, body: object) => profile.enrolTotp(bankId.server, session, body)],
      ["updateTwoStep", (session: string, body: object) => profile.updateTwoStep(bankId.server, session, { twoStep: "every_login", ...body })],
      ["createRecoveryCode", (session: string, body: object) => profile.createRecoveryCode(bankId.server, session, body)],
      ["linkOidc", (session: string, body: object) => linkOidcWith(bankId.server, session, "test-idp", { code: "a-code-of-the-provider", state: `nff_${"S".repeat(43)}`, ...body })],
    ] as const)("%s takes the password alone: a complete order gets 400 invalid-request under /verification, and nothing changes", async (_id, call) => {
      const { person, session } = await bankIdSigned();
      const right = await standInVerifiedOrder(bankId, session, person.personalIdentityNumber, "updateMe", { firstName: "Alva", lastName: "Ny" });
      const before = await loginRows(person.id);
      const problem = await jsonOf<{ code: string; errors: readonly { code: string; pointer: string }[] }>(await call(session, { verification: { bankIdOrderId: right.orderId } }), 400);
      expect(problem.code).toBe("invalid-request");
      expect(problem.errors.map((each) => `${each.code} ${each.pointer}`).sort()).toEqual(["missing-field /verification/password", "unknown-field /verification/bankIdOrderId"]);
      expect(await loginRows(person.id)).toBe(before);
      // The order still works for its own change, and the password for these.
      expect((await profile.updateMe(bankId.server, session, { firstName: "Alva", lastName: "Ny", verification: { bankIdOrderId: right.orderId } })).status).toBe(200);
      expect((await profile.updateTwoStep(bankId.server, session, { twoStep: "every_login", ...verification(person.password) })).status).toBe(204);
    });
  });

  describe("such a session gives out no other way to sign in (R3's half)", () => {
    /** What any of the four writes could change. */
    async function written(): Promise<string> {
      const found = await superuser.query<{ rows: string }>(
        `SELECT pg_catalog.jsonb_build_array(
           (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.api_tokens AS t),
           (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.compatible_clients AS t),
           (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.consents AS t),
           (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.oauth_codes AS t),
           (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.oauth_requests AS t),
           (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.compatible_consents AS t),
           (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.compatible_codes AS t),
           (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.compatible_access_tokens AS t),
           (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.compatible_refresh_tokens AS t),
           (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.compatible_requests AS t),
           (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.events AS t WHERE t.heading <> 'sign-in'),
           (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.account_events AS t WHERE t.kind <> 'sign-in'),
           (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.idempotency_keys AS t)
         )::text AS rows`,
      );
      return found.rows[0]?.rows ?? "";
    }

    /** The company's creator, a system administrator, given a personnummer and BankID, signed in with BankID through the stand-in, `browser` the browser. */
    async function creatorBankIdSession(login?: string): Promise<string> {
      const number = (await superuser.query<{ number: string | null }>("SELECT personal_identity_number AS number FROM access.identities WHERE id = $1", [alfa.creator.id])).rows[0]?.number;
      const personalIdentityNumber = number ?? (await giveNumber(owner, alfa.creator.id));
      if (number === null || number === undefined) {
        await turnOnBankId(owner, alfa.creator.id);
      }
      bankId.server.clock.advance(MINUTE);
      return standInSignIn(bankId, { ...alfa.creator, personalIdentityNumber }, login === undefined ? {} : { cookies: { login } });
    }

    it("createApiToken, createClient and rotateClientSecret answer 422 bankid-session-not-allowed, and nothing changes", async () => {
      const made = await makeClient(bankId.server, await sessionIn(bankId.server, alfa.creator, alfa.id), { name: "Bokslutsprogrammet" });
      const session = await creatorBankIdSession();
      expect((await chooseCompany(bankId.server, session, alfa.id)).status).toBe(200);
      const before = await written();
      expect(await jsonOf(await writeAs(bankId.server, session, "POST", "/v1/api-tokens", { name: "Via BankID", scopes: ["companyinformation"] }), 422)).toEqual(BANKID_SESSION_NOT_ALLOWED);
      expect(await sendSecretWrite(bankId.server, session, "/v1/clients", clientBody({ name: "Via BankID" }))).toEqual({ status: 422, body: BANKID_SESSION_NOT_ALLOWED });
      expect(await sendSecretWrite(bankId.server, session, `/v1/clients/${made.clientId}/secret`, undefined)).toEqual({ status: 422, body: BANKID_SESSION_NOT_ALLOWED });
      expect(await written()).toBe(before);
      // The same person's password session does each.
      const password = await sessionIn(bankId.server, alfa.creator, alfa.id);
      expect((await makeApiToken(bankId.server, password)).token).toMatch(/^nft_/);
      expect((await sendSecretWrite(bankId.server, password, "/v1/clients", clientBody({ name: "Via lösenord" }))).status).toBe(201);
      expect((await sendSecretWrite(bankId.server, password, `/v1/clients/${made.clientId}/secret`, undefined)).status).toBe(200);
    });

    it("approveAuthorizationRequest answers 422 bankid-session-not-allowed, writes nothing and leaves the request unused; a password session in the same browser approves it", async () => {
      const clientId = await registerOverHttp(bankId.server);
      const request = await authorizeOverHttp(bankId.server, clientId, someVerifier());
      const session = await creatorBankIdSession(request.binding);
      const before = await written();
      const body = { companyId: alfa.id, scopes: ["profile"] };
      expect(await jsonOf<ProblemBody>(await approveRequest(bankId.server, session, request.request, body, { login: request.binding }), 422)).toEqual(BANKID_SESSION_NOT_ALLOWED);
      expect(await written()).toBe(before);
      expect((await getRequest(bankId.server, session, request.request, request.binding)).status).toBe(200);
      bankId.server.clock.advance(MINUTE);
      const byPassword = (await signIn(bankId.server, alfa.creator, { cookies: { login: request.binding } })).session;
      expect((await approveRequest(bankId.server, byPassword, request.request, body, { login: request.binding })).status).toBe(200);
      // A deny in a BankID session works: it gives out nothing.
      const denied = await authorizeOverHttp(bankId.server, clientId, someVerifier());
      const again = await creatorBankIdSession(denied.binding);
      expect((await denyRequest(bankId.server, again, denied.request, { login: denied.binding })).status).toBe(200);
    });
  });

  it("leaves no token in an answer or a report but those issued, and no secret in clear in the database", async () => {
    expectNoTokensButIssuedFromSignInApps();
    const secrets = bankId.secrets();
    expectNoSecretsInAnswers(bankId.server.bodies, bankId.server.reports, secrets);
    expectNoBankIdTokensInAnswers(bankId.server.bodies, bankId.server.reports, secrets);
    await expectNoSecretsAtRestFromSignInApps(db, { ...secrets, passwords: people.map((person) => person.password) });
  });
});
