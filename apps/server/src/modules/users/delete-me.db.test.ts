// SPDX-License-Identifier: AGPL-3.0-only

// I13, part 6's half (issue 12, The login identity 13; plan 2.22): the
// person deletes their identity with deleteMe, in a browser session, with a
// verification and the confirmation. Without the confirmation the call gets
// 400, and nothing changes. While the person is the last active system
// administrator of a company it gets 422 last-system-administrator, before
// any change. Otherwise the person leaves each company where they are an
// active or an inactive member, one company at a time, which revokes their
// API tokens and consents there, with entries in that company; and then the
// identity is deleted, which ends every login and erases what no entry
// needs: the login and profile data of item 13's list, the work contacts of
// every membership of the identity, and the deleting call's own key. The
// identity's id and name, its memberships, its revoked tokens and consents,
// its invitations and the behandlingshistorik stay, so the person stays the
// actor on every entry. Part 7 completes I13 with BankID and OIDC: the
// deletion erases the OIDC links with their labels, the requests to link
// one, the BankID orders and the time BankID was turned on, and no BankID
// or OIDC sign-in gives the deleted identity a session after it. A sign-in
// step of either whose write comes after the deletion committed writes no
// Kontoaktivitet and no sign-in entry; the tests let the deletion commit
// before the step's transaction starts, since an insert that starts while
// the deletion's transaction is open can still leave a Kontoaktivitet row,
// which the purge erases (modules/auth/purge.db.test.ts). A deletion in a
// race with a linkOidc or a completeOidcLogin in flight, in either order,
// ends with no deadlock and no row of the identity after the purge. And a
// deletion verified with BankID goes through from end to end. The people,
// the companies and the accounts are made up.

import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, appPoolHolding, bearer, postMcp, untilAtGate, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { freshDatabase, inTransaction, type TestDatabase } from "../../../test/database.ts";
import { BANKID_PACE_MS, bankIdSignIn, collectLogin, confirmLogin, freeNumber, startVerification, startedLogin, turnOnBankId, verifiedOrder, type FakeBankId, type StartedLogin } from "../../../test/bankid.ts";
import { addCompatibleConsent, addServiceAccount, clientRowIdOf, type MadeClient } from "../../../test/clients.ts";
import { PROGRAM_REFUSALS, expectNamesNobody, expectProgramRefused, logInProgram, makeProgram, refreshProgram, type ProgramTokens } from "../../../test/compatible-login.ts";
import { PERSONAL_IDENTITY_NUMBERS } from "../../../test/identities.ts";
import { TestIdentityProvider } from "../../../test/identity-provider.ts";
import { backAt, callbackOidc, expectRefusedTo, linkAccount, linkCodeOf, linkFields, linkOidcWith, startLink, startOidc } from "../../../test/oidc.ts";
import { expectNoTokensButIssuedFromSignInApps, mcpLogin, oauthErrorOf, refresh, type StepTokens } from "../../../test/oauth.ts";
import { makeRecoveryCode, openEmailChange, profile, resetTokenFor, verification } from "../../../test/profile.ts";
import {
  MINUTE,
  TEST_ORIGIN,
  addSignInIdentity,
  expectNoSecretsAtRestFromSignInApps,
  getAs,
  holdingWrites,
  jsonOf,
  passwordStep,
  passwordsWith,
  setCookiesOf,
  signIn,
  signInApp,
  testClock,
  untilSomeoneWaitsForLock,
  writeAs,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { asToken, makeApiToken, type MadeApiToken } from "../../../test/tokens.ts";
import { apiCompany, calls, invite, joinWith, sessionIn, type ApiCompany } from "../../../test/users.ts";
import { OidcProviders } from "../auth/oidc.ts";

/** The body of a deletion: the confirmation, and the person's password as the verification. */
function confirmed(password: string): { readonly confirmation: true; readonly verification: { readonly password: string } } {
  return { confirmation: true, ...verification(password) };
}

/** Deletes the identity of the person of `session`, as the web app does under Data och integritet. */
function deleteMe(server: SignInApp, session: string, body: unknown, key?: string): Promise<Response> {
  return writeAs(server, session, "DELETE", "/v1/me", body, key === undefined ? {} : { key });
}

/** The tables of an identity's login and profile data that a deletion erases, each with the condition of the identity's rows. */
const ERASED = {
  password_credentials: "identity_id = $1",
  totp_secrets: "identity_id = $1",
  known_devices: "identity_id = $1",
  login_challenges: "identity_id = $1",
  reset_tokens: "identity_id = $1",
  recovery_codes: "identity_id = $1",
  email_changes: "identity_id = $1",
  attempt_counters: "subject = $1 OR identity_id = $1::uuid",
  sessions: "identity_id = $1",
  account_events: "identity_id = $1",
  recent_companies: "identity_id = $1",
  idempotency_keys: "actor_id = $1",
  oidc_links: "identity_id = $1",
  oidc_requests: "identity_id = $1",
  bankid_orders: "identity_id = $1",
} as const;

describe("deleting an identity", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  /** The test identity provider of the OIDC sign-ins and links. */
  let idp: TestIdentityProvider;
  const people: TestIdentity[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 6);
    idp = await TestIdentityProvider.start(TEST_ORIGIN);
    // The database stamps an invitation's time with its own clock, so the server's starts at the same time.
    server = signInApp(pool.database, { clock: testClock(new Date()), options: { oidc: idp.providers() } });
  });

  afterAll(async () => {
    await idp.close();
    await pool.pool.end();
    await db.close();
  });

  /** A new person who can sign in. */
  async function aPerson(): Promise<TestIdentity> {
    const person = await addSignInIdentity(owner);
    people.push(person);
    return person;
  }

  /** A new session of `person` in a new browser, in no company. */
  async function freshSession(target: SignInApp, person: TestIdentity): Promise<string> {
    target.clock.advance(MINUTE);
    return (await signIn(target, person)).session;
  }

  /** `person` joins the company with an invitation from its owner's session, and gives the membership's id. */
  async function join(company: ApiCompany, person: TestIdentity): Promise<string> {
    const { token } = await invite(server, company.session, person.email);
    return joinWith(server, person, token);
  }

  /** How many rows each erased table holds of `person`. */
  async function heldOf(person: string): Promise<Readonly<Record<string, number>>> {
    const held: Record<string, number> = {};
    for (const [table, where] of Object.entries(ERASED)) {
      const found = await superuser.query<{ count: string }>(`SELECT count(*) AS count FROM access.${table} WHERE ${where}`, [person]);
      held[table] = Number(found.rows[0]?.count);
    }
    return held;
  }

  /** The identity's row as the database keeps it. */
  async function identityOf(person: string): Promise<Record<string, unknown> | undefined> {
    const found = await superuser.query<Record<string, unknown>>(
      "SELECT id, name, email, personal_identity_number, mobile, bankid_enabled_at IS NOT NULL AS bankid_on, status, deleted_at IS NOT NULL AS deleted, created_at FROM access.identities WHERE id = $1",
      [person],
    );
    return found.rows[0];
  }

  /** The status and admin level of each membership of `person`, by company. */
  async function membershipsOf(person: string): Promise<Readonly<Record<string, readonly [string, string | null]>>> {
    const found = await superuser.query<{ company_id: string; status: string; admin_level: string | null }>(
      "SELECT company_id, status, admin_level FROM access.memberships WHERE user_id = $1",
      [person],
    );
    return Object.fromEntries(found.rows.map((row) => [row.company_id, [row.status, row.admin_level] as const]));
  }

  describe("with every kind of row", () => {
    /** The person who deletes their identity, and a system administrator of the four companies. */
    let person: TestIdentity;
    let administrator: TestIdentity;
    /** An active system administrator, beside the owner; an inactive member; a member who left; and a removed member. */
    let alfa: ApiCompany;
    let beta: ApiCompany;
    let gamma: ApiCompany;
    let delta: ApiCompany;
    /** The session that deletes, which works in Alfa, and a second one, in another browser, in no company. */
    let session: string;
    let second: string;
    let tokens: readonly MadeApiToken[];
    let logins: readonly StepTokens[];
    /** A program written for the established system, its logins in Alfa and in Beta, and Alfa's service account for it, which the person activated. */
    let program: MadeClient;
    let programLogins: readonly ProgramTokens[];
    let serviceConsent: string;
    let identityBefore: Record<string, unknown> | undefined;
    let historyBefore: readonly { readonly id: string; readonly actor_id: string }[];
    let invitationsBefore: number;
    let keyOfDeletion: string;
    let answer: Response;
    /** The person's account at the test identity provider, linked with its label, and a sign-in with it that the provider sends back after the deletion. */
    let account: string;
    let oidcBack: { readonly search: string; readonly login: string | undefined };
    /** A BankID login order that the person's personnummer signs after the deletion, started before it. */
    let bankIdOrder: StartedLogin;

    beforeAll(async () => {
      administrator = await aPerson();
      person = await aPerson();
      const clients = { app, owner };
      alfa = await apiCompany(server, clients, "Testbolaget Alfa AB", administrator);
      beta = await apiCompany(server, clients, "Testbolaget Beta AB", administrator);
      gamma = await apiCompany(server, clients, "Testbolaget Gamma AB", administrator);
      delta = await apiCompany(server, clients, "Testbolaget Delta AB", administrator);
      const inAlfa = await join(alfa, person);
      const inBeta = await join(beta, person);
      await join(gamma, person);
      const inDelta = await join(delta, person);
      expect((await calls.updateUser(server, alfa.session, inAlfa, { adminLevel: "admin" })).status).toBe(200);
      // The work contacts, in Alfa and in Beta, which no entry holds.
      session = await sessionIn(server, person, alfa.id);
      const inBetaSession = await sessionIn(server, person, beta.id);
      for (const [company, at] of [
        [alfa, session],
        [beta, inBetaSession],
      ] as const) {
        const changed = await writeAs(server, at, "PATCH", `/v1/me/companies/${company.id}`, { workEmail: "alva.arbete@example.org", workPhone: "070-174 06 43" });
        expect(changed.status).toBe(200);
      }
      tokens = [await makeApiToken(server, session, { name: "Alfas export" }), await makeApiToken(server, inBetaSession, { name: "Betas export" })];
      logins = [await mcpLogin(server, session, alfa.id), await mcpLogin(server, inBetaSession, beta.id)];
      program = await makeProgram(server, delta.session);
      programLogins = [await logInProgram(server, program, { session, id: alfa.id }), await logInProgram(server, program, { session: inBetaSession, id: beta.id })];
      const clientRowId = await clientRowIdOf(superuser, program.clientId);
      const { id: serviceAccountId } = await addServiceAccount(owner, alfa.id, clientRowId);
      serviceConsent = (await addCompatibleConsent(app, alfa.id, inAlfa, { actor: person.id, kind: "user" }, { clientRowId, kind: "serviceAccount", serviceAccountId })).id;
      expect((await calls.updateUser(server, beta.session, inBeta, { active: false })).status).toBe(200);
      expect((await calls.leaveCompany(server, await sessionIn(server, person, gamma.id), gamma.id)).status).toBe(204);
      expect((await calls.removeUser(server, delta.session, inDelta)).status).toBe(204);
      // The person's own login and profile data: a recovery code, then a personnummer, a mobile number, an e-mail address that waits for its
      // code, a TOTP secret that waits for its code, a reset link, an open sign-in challenge, and counts of failures.
      await makeRecoveryCode(server, session, person.password);
      expect((await profile.addPersonalIdentityNumber(server, session, { personalIdentityNumber: PERSONAL_IDENTITY_NUMBERS[0], password: person.password })).status).toBe(200);
      expect((await profile.updateMe(server, session, { mobile: "070-174 06 07", ...verification(person.password) })).status).toBe(200);
      await openEmailChange(server, session, person.password, "alva.ny@example.com");
      expect((await profile.enrolTotp(server, session, verification(person.password))).status).toBe(201);
      await resetTokenFor(server, person.email);
      // BankID: the first BankID login turns it on with the password, and a verification order of a session from it waits.
      const bankIdSession = await bankIdSignIn(server, server.bankId, { ...person, personalIdentityNumber: PERSONAL_IDENTITY_NUMBERS[0] });
      expect((await startVerification(server, bankIdSession, "updateMe", { firstName: "Alva", lastName: "Ny" })).status).toBe(201);
      bankIdOrder = await startedLogin(server);
      // OIDC: an account linked with its label, a request to link another that waits, and a sign-in with the account whose answer comes back after the deletion.
      account = idp.addAccount("test-idp", { id: `alva-${randomUUID()}`, email: "alva.konto@example.org" }).id;
      await linkAccount(server, idp, session, "test-idp", account, person.password);
      expect((await startLink(server, session, "plain-idp")).status).toBe(201);
      const started = await startOidc(server, "test-idp");
      oidcBack = { search: (await backAt(server, await idp.browse(started.location, account))).search, login: started.login };
      expect((await passwordStep(server, person.email, person.password)).status).toBe(200);
      expect((await passwordStep(server, person.email, "ett-fel-lösenord-här")).status).toBe(422);
      expect((await profile.updateTwoStep(server, session, { twoStep: "every_login", ...verification("ett-annat-fel-lösenord") })).status).toBe(422);
      await server.app.afterAnswer.idle();
      second = await freshSession(server, person);
      const held = await heldOf(person.id);
      for (const [table, count] of Object.entries(held)) {
        expect(count, table).toBeGreaterThan(0);
      }
      identityBefore = await identityOf(person.id);
      historyBefore = (await superuser.query<{ id: string; actor_id: string }>("SELECT id::text, actor_id FROM audit.history WHERE actor_id = $1 ORDER BY id", [person.id])).rows;
      expect(historyBefore.length).toBeGreaterThan(0);
      invitationsBefore = Number(
        (await superuser.query<{ count: string }>("SELECT count(*) AS count FROM access.invitations WHERE email = $1", [person.email])).rows[0]?.count,
      );
      expect(invitationsBefore).toBe(4);
      keyOfDeletion = "radera-mitt-nortfox-id";
      answer = await deleteMe(server, session, confirmed(person.password), keyOfDeletion);
    });

    it("answers 204", () => {
      expect(answer.status).toBe(204);
    });

    it("erases each item of the list and keeps the rest", async () => {
      expect(await heldOf(person.id)).toEqual(Object.fromEntries(Object.keys(ERASED).map((table) => [table, 0])));
      expect(identityBefore?.["bankid_on"]).toBe(true);
      expect(await identityOf(person.id)).toEqual({
        ...identityBefore,
        email: null,
        personal_identity_number: null,
        mobile: null,
        bankid_on: false,
        status: "deleted",
        deleted: true,
      });
      // The memberships stay: the two live ones left, the one left and the one removed as they were.
      expect(await membershipsOf(person.id)).toEqual({
        [alfa.id]: ["left", "admin"],
        [beta.id]: ["left", null],
        [gamma.id]: ["left", null],
        [delta.id]: ["removed", null],
      });
      // The invitations stay, with the address they were sent to, as the rights history needs them.
      const invitations = await superuser.query<{ count: string }>("SELECT count(*) AS count FROM access.invitations WHERE email = $1", [person.email]);
      expect(Number(invitations.rows[0]?.count)).toBe(invitationsBefore);
      // The tokens of the person's consents are revoked: an MCP client's, and a program's of the compatible API.
      const live = await superuser.query(
        `SELECT 1 FROM access.oauth_access_tokens AS t JOIN access.consents AS k ON k.id = t.consent_id WHERE k.identity_id = $1 AND t.revoked_at IS NULL
         UNION ALL
         SELECT 1 FROM access.oauth_refresh_tokens AS t JOIN access.consents AS k ON k.id = t.consent_id WHERE k.identity_id = $1 AND t.revoked_at IS NULL
         UNION ALL
         SELECT 1 FROM access.compatible_access_tokens AS t JOIN access.compatible_consents AS k ON k.id = t.consent_id WHERE k.identity_id = $1 AND t.revoked_at IS NULL
         UNION ALL
         SELECT 1 FROM access.compatible_refresh_tokens AS t JOIN access.compatible_consents AS k ON k.id = t.consent_id WHERE k.identity_id = $1 AND t.revoked_at IS NULL`,
        [person.id],
      );
      expect(live.rowCount).toBe(0);
    });

    it("revokes the person's API tokens and consents in each company, keeps their rows, and writes each revocation in that company", async () => {
      const revokedTokens = await superuser.query<{ token_company_id: string; name: string; revoked_by: string }>(
        "SELECT token_company_id, name, revoked_by FROM access.api_tokens WHERE identity_id = $1 AND revoked_at IS NOT NULL ORDER BY name",
        [person.id],
      );
      expect(revokedTokens.rows).toEqual([
        { token_company_id: alfa.id, name: "Alfas export", revoked_by: person.id },
        { token_company_id: beta.id, name: "Betas export", revoked_by: person.id },
      ]);
      const revokedConsents = await superuser.query<{ consent_company_id: string; revoked_by: string }>(
        "SELECT consent_company_id, revoked_by FROM access.consents WHERE identity_id = $1 AND revoked_at IS NOT NULL ORDER BY consent_company_id = $2 DESC",
        [person.id, alfa.id],
      );
      expect(revokedConsents.rows).toEqual([
        { consent_company_id: alfa.id, revoked_by: person.id },
        { consent_company_id: beta.id, revoked_by: person.id },
      ]);
      // The program's too. The company's service account goes on without the person who activated it (plan D26).
      const programConsents = await superuser.query(
        "SELECT consent_company_id, kind, revoked_by FROM access.compatible_consents WHERE identity_id = $1 ORDER BY consent_company_id = $2 DESC, kind DESC",
        [person.id, alfa.id],
      );
      expect(programConsents.rows).toEqual([
        { consent_company_id: alfa.id, kind: "user", revoked_by: person.id },
        { consent_company_id: alfa.id, kind: "serviceAccount", revoked_by: null },
        { consent_company_id: beta.id, kind: "user", revoked_by: person.id },
      ]);
      const live = await superuser.query("SELECT id FROM access.compatible_consents WHERE identity_id = $1 AND revoked_at IS NULL", [person.id]);
      expect(live.rows).toEqual([{ id: serviceConsent }]);
      for (const company of [alfa, beta]) {
        const entries = await superuser.query<{ heading: string; actor_id: string; actor_kind: string }>(
          `SELECT e.heading, h.actor_id, h.actor_kind FROM access.events AS e
           JOIN audit.history AS h ON h.table_name = 'access.events' AND h.row_id = e.id AND h.operation = 'INSERT'
           WHERE e.company_id = $1 AND e.subject_id = $2 AND e.heading IN ('api-token-revoked', 'client-consent-revoked', 'consent-revoked') ORDER BY e.heading`,
          [company.id, person.id],
        );
        expect(entries.rows).toEqual([
          { heading: "api-token-revoked", actor_id: person.id, actor_kind: "user" },
          { heading: "client-consent-revoked", actor_id: person.id, actor_kind: "user" },
          { heading: "consent-revoked", actor_id: person.id, actor_kind: "user" },
        ]);
      }
    });

    it("ends every login: a session, an API token, and an access token and a refresh token of an MCP client and of a program are each refused on the next request", async () => {
      expect((await getAs(server, session, "/v1/me")).status).toBe(401);
      expect((await getAs(server, second, "/v1/me")).status).toBe(401);
      for (const made of tokens) {
        expect((await asToken(server, made.token, "GET", "/v1/company")).status).toBe(401);
      }
      for (const login of logins) {
        expect((await postMcp(server.app, "tools/list", bearer(login.tokens.access_token))).status).toBe(401);
        expect(await oauthErrorOf(await refresh(server, login.clientId, login.tokens.refresh_token ?? ""))).toMatchObject({ error: "invalid_grant" });
      }
      for (const login of programLogins) {
        await expectNamesNobody(server, login.access_token);
        await expectProgramRefused(await refreshProgram(server, program, login.refresh_token), PROGRAM_REFUSALS.refreshToken);
      }
      // A refresh token that comes back revokes its family, and writes nothing in a deleted identity's Kontoaktivitet.
      expect((await heldOf(person.id))["account_events"]).toBe(0);
      // A repeat of the deletion with its key comes with a session that has ended.
      expect((await deleteMe(server, session, confirmed(person.password), keyOfDeletion)).status).toBe(401);
      expect((await heldOf(person.id))["idempotency_keys"]).toBe(0);
    });

    it("keeps the identity as the actor on its entries, with its name", async () => {
      const kept = await superuser.query<{ id: string; actor_id: string; name: string }>(
        "SELECT h.id::text, h.actor_id, i.name FROM audit.history AS h JOIN access.identities AS i ON i.id = h.actor_id WHERE h.id = ANY ($1::bigint[]) ORDER BY h.id",
        [historyBefore.map((row) => row.id)],
      );
      expect(identityBefore?.["name"]).toBe("Alva Berg");
      expect(kept.rows).toEqual(historyBefore.map((row) => ({ ...row, name: "Alva Berg" })));
      // The leaves of the deletion are the person's own acts, in each company.
      const leaves = await superuser.query<{ company_id: string; actor_id: string; actor_kind: string }>(
        `SELECT h.company_id, h.actor_id, h.actor_kind FROM audit.history AS h
         WHERE h.table_name = 'access.memberships' AND h.operation = 'UPDATE' AND h.new_values ->> 'status' = 'left' AND h.old_values ->> 'status' <> 'left'
           AND h.old_values ->> 'user_id' = $1::text
         ORDER BY h.id`,
        [person.id],
      );
      expect(leaves.rows).toEqual([
        { company_id: gamma.id, actor_id: person.id, actor_kind: "user" },
        { company_id: alfa.id, actor_id: person.id, actor_kind: "user" },
        { company_id: beta.id, actor_id: person.id, actor_kind: "user" },
      ]);
    });

    it("erases the OIDC links with their labels, the link requests, the BankID orders and the time BankID was turned on, and no OIDC or BankID sign-in gives a session after it", async () => {
      // heldOf counts the three tables of 0013 with the others: none is left, and the label is nowhere, nor was it ever in the behandlingshistorik.
      const labels = await superuser.query("SELECT 1 FROM access.oidc_links WHERE account_label = 'alva.konto@example.org'");
      expect(labels.rowCount).toBe(0);
      const inHistory = await superuser.query("SELECT 1 FROM audit.history AS h WHERE strpos(h.old_values::text, 'alva.konto@example.org') > 0 OR strpos(h.new_values::text, 'alva.konto@example.org') > 0");
      expect(inHistory.rowCount).toBe(0);
      // completeOidcLogin with the account the person linked: the link is gone, so no account is found.
      const byOidc = await callbackOidc(server, "test-idp", oidcBack.search, oidcBack.login);
      await expectRefusedTo(byOidc, "oidc-account-not-linked");
      // collectBankIdLogin with the old personnummer, of an order started before the deletion and of one started after: no identity holds it.
      const later = await startedLogin(server);
      for (const order of [bankIdOrder, later]) {
        server.clock.advance(BANKID_PACE_MS);
        server.bankId.complete(order, PERSONAL_IDENTITY_NUMBERS[0]);
        const collected = await collectLogin(server, order.orderId, order.login);
        expect(await jsonOf(collected, 422)).toMatchObject({ code: "bankid-unknown-person" });
        expect(setCookiesOf(collected)["__Host-nortfox-session"]).toBeUndefined();
      }
      expect(await heldOf(person.id)).toEqual(Object.fromEntries(Object.keys(ERASED).map((table) => [table, 0])));
    });

    it("erases the work contacts of every membership of the identity, which no entry ever held", async () => {
      const contacts = await superuser.query(
        "SELECT 1 FROM access.membership_contacts AS c JOIN access.memberships AS m ON m.company_id = c.contact_company_id AND m.id = c.membership_id WHERE m.user_id = $1",
        [person.id],
      );
      expect(contacts.rowCount).toBe(0);
      const inHistory = await superuser.query(
        "SELECT 1 FROM audit.history AS h WHERE strpos(h.old_values::text, 'alva.arbete@example.org') > 0 OR strpos(h.new_values::text, 'alva.arbete@example.org') > 0 OR strpos(h.new_values::text, '070-174 06 43') > 0 OR strpos(h.old_values::text, '070-174 06 43') > 0",
      );
      expect(inHistory.rowCount).toBe(0);
    });
  });

  it("needs the confirmation: without it, or with false, it gets 400, and nothing changes", async () => {
    const person = await aPerson();
    const session = await freshSession(server, person);
    const before = [await identityOf(person.id), await heldOf(person.id)];
    // The confirmation is the literal true: a call without it, and one with false, get the same field problem.
    const notConfirmed = [{ code: "invalid-value", detail: "Fältet /confirmation måste vara ett av: true.", pointer: "/confirmation", data: { allowed: [true] } }];
    const without = await jsonOf<ProblemBody>(await deleteMe(server, session, verification(person.password)), 400);
    expect(without).toMatchObject({ code: "invalid-request", errors: notConfirmed });
    const refused = await jsonOf<ProblemBody>(await deleteMe(server, session, { confirmation: false, ...verification(person.password) }), 400);
    expect(refused).toMatchObject({ code: "invalid-request", errors: notConfirmed });
    const neither = await jsonOf<ProblemBody>(await deleteMe(server, session, {}), 400);
    expect(neither.errors?.map((error) => error.pointer)).toEqual(["/confirmation", "/verification"]);
    expect([await identityOf(person.id), await heldOf(person.id)]).toEqual(before);
    expect((await getAs(server, session, "/v1/me")).status).toBe(200);
  });

  it("is refused while the person is the last system administrator of a company, before any change", async () => {
    const person = await aPerson();
    const administrator = await aPerson();
    const own = await apiCompany(server, { app, owner }, "Testbolaget Ensam AB", person);
    const other = await apiCompany(server, { app, owner }, "Testbolaget Annan AB", administrator);
    // A member elsewhere, listed first by the company's name, whom no leave reaches before the refusal.
    await join(other, person);
    const session = await sessionIn(server, person, other.id);
    const made = await makeApiToken(server, session);
    const before = [await identityOf(person.id), await membershipsOf(person.id)];
    expect(await jsonOf<ProblemBody>(await deleteMe(server, session, confirmed(person.password)), 422)).toEqual({
      type: "about:blank",
      title: "Unprocessable Content",
      status: 422,
      detail: "Ett företag behöver minst en aktiv systemadministratör.",
      code: "last-system-administrator",
      data: { companyId: own.id },
    });
    expect([await identityOf(person.id), await membershipsOf(person.id)]).toEqual(before);
    expect((await membershipsOf(person.id))[other.id]).toEqual(["active", null]);
    expect((await asToken(server, made.token, "GET", "/v1/company")).status).toBe(200);
    expect((await getAs(server, session, "/v1/me")).status).toBe(200);
    // Once another system administrator is there, the same call deletes the identity.
    const second = await join(own, administrator);
    expect((await calls.updateUser(server, own.session, second, { adminLevel: "admin" })).status).toBe(200);
    expect((await deleteMe(server, session, confirmed(person.password))).status).toBe(204);
    expect(await membershipsOf(person.id)).toEqual({ [own.id]: ["left", "owner"], [other.id]: ["left", null] });
  });

  /**
   * A deletion of `person`'s identity, sent through a server whose first
   * statement that `statement` matches waits at a gate, until `meanwhile`
   * has run. Gives the deletion's answer.
   */
  async function deletionWaitingAt(person: TestIdentity, statement: RegExp, meanwhile: () => Promise<void>): Promise<Response> {
    const holding = appPoolHolding(db, 4, statement);
    try {
      const racer = signInApp(holding.database, { clock: server.clock });
      const session = await freshSession(racer, person);
      const deleting = deleteMe(racer, session, confirmed(person.password));
      await untilAtGate(holding.gate, deleting);
      await meanwhile();
      holding.gate.open();
      return await deleting;
    } finally {
      await holding.pool.end();
    }
  }

  it("skips a company that removed the person after the deletion listed it, before it read the membership there", async () => {
    const person = await aPerson();
    const company = await apiCompany(server, { app, owner }, "Testbolaget Borttaget AB", await aPerson());
    const member = await join(company, person);
    const answer = await deletionWaitingAt(person, /active_membership\(\$1::uuid, true\)/, async () => {
      expect((await calls.removeUser(server, company.session, member)).status).toBe(204);
    });
    expect(answer.status).toBe(204);
    expect(await membershipsOf(person.id)).toEqual({ [company.id]: ["removed", null] });
    expect((await identityOf(person.id))?.["status"]).toBe("deleted");
  });

  it("skips a company that removed the person after the deletion read the membership there, before it held it", async () => {
    const person = await aPerson();
    const company = await apiCompany(server, { app, owner }, "Testbolaget Bortkopplat AB", await aPerson());
    const member = await join(company, person);
    const answer = await deletionWaitingAt(person, /FROM access\.memberships WHERE id = ANY/, async () => {
      expect((await calls.removeUser(server, company.session, member)).status).toBe(204);
    });
    expect(answer.status).toBe(204);
    expect(await membershipsOf(person.id)).toEqual({ [company.id]: ["removed", null] });
    expect((await identityOf(person.id))?.["status"]).toBe("deleted");
  });

  it("a membership that comes between the leaves and the deletion refuses it with identity-has-memberships, and a retry then deletes", async () => {
    const person = await aPerson();
    const left = await apiCompany(server, { app, owner }, "Testbolaget Lämnat AB", await aPerson());
    const joined = await apiCompany(server, { app, owner }, "Testbolaget Nytt AB", await aPerson());
    await join(left, person);
    const { token } = await invite(server, joined.session, person.email);
    const elsewhere = await freshSession(server, person);
    const answer = await deletionWaitingAt(person, /status = 'active' FOR UPDATE/, async () => {
      expect((await calls.acceptInvitation(server, token, {}, elsewhere)).status).toBe(200);
    });
    expect(await jsonOf<ProblemBody>(answer, 422)).toEqual({
      type: "about:blank",
      title: "Unprocessable Content",
      status: 422,
      detail: "En identitet tas inte bort så länge den är aktiv eller inaktiv användare i ett företag, och en borttagen identitet blir ingen användare.",
      code: "identity-has-memberships",
    });
    // The person left the first company, and stays, with the new membership.
    expect(await membershipsOf(person.id)).toEqual({ [left.id]: ["left", null], [joined.id]: ["active", null] });
    expect((await identityOf(person.id))?.["status"]).toBe("active");
    expect((await deleteMe(server, elsewhere, confirmed(person.password))).status).toBe(204);
    expect(await membershipsOf(person.id)).toEqual({ [left.id]: ["left", null], [joined.id]: ["left", null] });
  });

  it("of two deletions at once, one deletes the identity, and the other gets 401 as a call whose session has ended", async () => {
    const person = await aPerson();
    const company = await apiCompany(server, { app, owner }, "Testbolaget Dubbel AB", await aPerson());
    await join(company, person);
    const other = await freshSession(server, person);
    const late = await deletionWaitingAt(person, /status = 'active' FOR UPDATE/, async () => {
      expect((await deleteMe(server, other, confirmed(person.password))).status).toBe(204);
    });
    expect(late.status).toBe(401);
    expect((await identityOf(person.id))?.["status"]).toBe("deleted");
    expect(await heldOf(person.id)).toEqual(Object.fromEntries(Object.keys(ERASED).map((table) => [table, 0])));
  });

  it("a logout of the person's other session while the deletion holds the identity: both go through, and the purge takes the ended session and its device", async () => {
    const person = await aPerson();
    // A session of the TOTP step, on a device that the person now knows.
    const other = await freshSession(server, person);
    let loggingOut: Promise<Response> | undefined;
    const answer = await deletionWaitingAt(person, /SET status = 'deleted'/, async () => {
      // The logout ends its session, and then waits for the identity's row, which the deletion holds, to write its Kontoaktivitet.
      loggingOut = writeAs(server, other, "POST", "/v1/auth/logout", undefined);
      await untilSomeoneWaitsForLock(app);
    });
    expect(answer.status).toBe(204);
    expect((await loggingOut)?.status).toBe(204);
    expect((await identityOf(person.id))?.["status"]).toBe("deleted");
    // The deletion skipped the session that the logout held, and the device it points to; the purge erases both.
    const left = await heldOf(person.id);
    expect([left["sessions"], left["known_devices"]]).toEqual([1, 1]);
    await inTransaction(app, { channel: "rest" }, () => app.query("SELECT access.purge_expired($1)", [server.clock.now()]));
    expect(await heldOf(person.id)).toEqual(Object.fromEntries(Object.keys(ERASED).map((table) => [table, 0])));
  });

  it("a deletion whose check comes after another deletion committed gets 401, and counts nothing for the deleted identity", async () => {
    const person = await aPerson();
    const first = await freshSession(server, person);
    const second = await freshSession(server, person);
    // The person's first write, the check's count, waits at the gate: after the request was resolved, before its check.
    const { database, gate: held } = holdingWrites(pool.database, (settings) => settings.actorId === person.id, "start");
    const racer = signInApp(database, { clock: server.clock });
    const late = deleteMe(racer, second, confirmed(person.password));
    await untilAtGate(held, late);
    expect((await deleteMe(server, first, confirmed(person.password))).status).toBe(204);
    held.open();
    expect(await jsonOf(await late, 401)).toMatchObject({ code: "authentication-required" });
    expect(await heldOf(person.id)).toEqual(Object.fromEntries(Object.keys(ERASED).map((table) => [table, 0])));
  });

  it("a deletion whose check ran while the person's password change ended its session gets 401, and leaves no company", async () => {
    const person = await aPerson();
    const company = await apiCompany(server, { app, owner }, "Testbolaget Kvar AB", await aPerson());
    await join(company, person);
    const changer = await freshSession(server, person);
    const other = await freshSession(server, person);
    const racing = signInApp(pool.database, {
      clock: server.clock,
      passwords: passwordsWith(async () => {
        expect((await profile.changePassword(server, changer, { oldPassword: person.password, newPassword: "lösenordet-som-räddade-kontot" })).status).toBe(204);
      }),
    });
    expect(await jsonOf(await deleteMe(racing, other, confirmed(person.password)), 401)).toMatchObject({ code: "authentication-required" });
    expect(await membershipsOf(person.id)).toEqual({ [company.id]: ["active", null] });
    expect((await identityOf(person.id))?.["status"]).toBe("active");
    expect((await getAs(server, changer, "/v1/session")).status).toBe(200);
  });

  it("a deletion whose password the person's change replaced after its check gets verification-failed, and keeps the identity", async () => {
    const person = await aPerson();
    const changer = await freshSession(server, person);
    const late = await deletionWaitingAt(person, /status = 'active' FOR UPDATE/, async () => {
      expect((await profile.changePassword(server, changer, { oldPassword: person.password, newPassword: "lösenordet-efter-kontrollen" })).status).toBe(204);
    });
    expect(await jsonOf(late, 422)).toMatchObject({ code: "verification-failed", pointer: "/verification" });
    expect((await identityOf(person.id))?.["status"]).toBe("active");
    expect((await getAs(server, changer, "/v1/session")).status).toBe(200);
  });

  /** Every erased table with no row of the identity. */
  const NOTHING_HELD = Object.fromEntries(Object.keys(ERASED).map((table) => [table, 0]));

  /** Runs the purge as the server does, with its clock. */
  async function purge(): Promise<void> {
    await inTransaction(app, { channel: "rest" }, () => app.query("SELECT access.purge_expired($1)", [server.clock.now()]));
  }

  /** A new account of the test identity provider, made up. */
  function newAccount(): string {
    return idp.addAccount("test-idp", { id: `konto-${randomUUID()}`, email: `${randomUUID().slice(0, 8)}@example.org` }).id;
  }

  /**
   * A new person with a personnummer of the fixture list that no identity
   * holds, an active member of a company that another person made, and a
   * session of theirs in no company.
   */
  async function aBankIdPerson(): Promise<{ readonly person: TestIdentity; readonly number: string; readonly session: string }> {
    const number = await freeNumber(owner);
    const person = await addSignInIdentity(owner, { personalIdentityNumber: number });
    people.push(person);
    await join(await apiCompany(server, { app, owner }, "Testbolaget Medlem AB", await aPerson()), person);
    return { person, number, session: await freshSession(server, person) };
  }

  /** What a sign-in of `person` would have written: the identity's status, its sessions, its Kontoaktivitet, and the entries of its sign-ins in a company. */
  async function signInWritesOf(person: string): Promise<Readonly<Record<string, unknown>>> {
    const found = await superuser.query<Record<string, unknown>>(
      `SELECT i.status,
              (SELECT count(*)::int FROM access.sessions AS s WHERE s.identity_id = i.id) AS sessions,
              (SELECT count(*)::int FROM access.account_events AS a WHERE a.identity_id = i.id) AS events,
              (SELECT count(*)::int FROM access.events AS e WHERE e.subject_id = i.id AND e.heading = 'sign-in') AS entries,
              i.bankid_enabled_at IS NOT NULL AS bankid_on
       FROM access.identities AS i WHERE i.id = $1`,
      [person],
    );
    return found.rows[0] ?? {};
  }

  /** Makes the fake's next collect run `meanwhile` once the provider has answered it, before NortFox reads the answer. */
  function afterNextCollect(fake: FakeBankId, meanwhile: () => Promise<void>): void {
    const collect = fake.collect.bind(fake);
    fake.collect = async (orderRef: string) => {
      fake.collect = collect;
      const answer = await collect(orderRef);
      await meanwhile();
      return answer;
    };
  }

  // A sign-in step whose write comes after the deletion committed. Each test
  // lets the deletion commit while the step waits outside any transaction:
  // for the provider's answer, or for the password's check. The window in
  // which an insert starts while the deletion's transaction is open is the
  // one that purge.db.test.ts pins: the purge erases what it leaves.
  describe("a BankID or OIDC sign-in step whose write comes after the deletion committed", () => {
    it("collectBankIdLogin: the provider answers complete, the deletion commits, and the collect opens no session and writes no Kontoaktivitet and no sign-in entry", async () => {
      const { person, number, session } = await aBankIdPerson();
      await turnOnBankId(owner, person.id);
      const order = await startedLogin(server);
      server.bankId.complete(order, number);
      afterNextCollect(server.bankId, async () => {
        expect((await deleteMe(server, session, confirmed(person.password))).status).toBe(204);
      });
      server.clock.advance(BANKID_PACE_MS);
      const collected = await collectLogin(server, order.orderId, order.login);
      expect(await jsonOf(collected, 422)).toMatchObject({ code: "bankid-unknown-person" });
      expect(setCookiesOf(collected)["__Host-nortfox-session"]).toBeUndefined();
      await server.app.afterAnswer.idle();
      expect(await signInWritesOf(person.id)).toEqual({ status: "deleted", sessions: 0, events: 0, entries: 0, bankid_on: false });
      await purge();
      expect(await heldOf(person.id)).toEqual(NOTHING_HELD);
    });

    it("confirmBankIdLogin: the right password is checked, the deletion commits, and the step opens no session, turns BankID on for no one, and writes no Kontoaktivitet and no sign-in entry", async () => {
      const { person, number, session } = await aBankIdPerson();
      const order = await startedLogin(server);
      server.bankId.complete(order, number);
      server.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectLogin(server, order.orderId, order.login))).toEqual({ status: "password-step" });
      const racing = signInApp(pool.database, {
        clock: server.clock,
        passwords: passwordsWith(async () => {
          expect((await deleteMe(server, session, confirmed(person.password))).status).toBe(204);
        }),
      });
      const step = await confirmLogin(racing, order.orderId, person.password, order.login);
      expect(await jsonOf(step, 422)).toMatchObject({ code: "sign-in-failed" });
      expect(setCookiesOf(step)["__Host-nortfox-session"]).toBeUndefined();
      await racing.app.afterAnswer.idle();
      expect(await signInWritesOf(person.id)).toEqual({ status: "deleted", sessions: 0, events: 0, entries: 0, bankid_on: false });
      await purge();
      expect(await heldOf(person.id)).toEqual(NOTHING_HELD);
    });

    it("completeOidcLogin: the provider's token endpoint answers after the deletion committed, and the callback opens no session and writes no Kontoaktivitet and no sign-in entry", async () => {
      const person = await aPerson();
      await join(await apiCompany(server, { app, owner }, "Testbolaget Medlem AB", await aPerson()), person);
      const session = await freshSession(server, person);
      const account = newAccount();
      await linkAccount(server, idp, session, "test-idp", account, person.password);
      let armed = true;
      const deletingFetch: typeof idp.hereFetch = async (url, options) => {
        if (armed && new URL(url).pathname.endsWith("/token")) {
          armed = false;
          expect((await deleteMe(server, session, confirmed(person.password))).status).toBe(204);
        }
        return idp.hereFetch(url, options);
      };
      const racing = signInApp(pool.database, { clock: server.clock, options: { oidc: new OidcProviders(idp.entries(), { fetch: deletingFetch }) } });
      const started = await startOidc(racing, "test-idp");
      const back = await backAt(racing, await idp.browse(started.location, account));
      const answer = await callbackOidc(racing, "test-idp", back.search, started.login);
      expect(armed).toBe(false);
      await expectRefusedTo(answer, "oidc-account-not-linked");
      await racing.app.afterAnswer.idle();
      expect(await signInWritesOf(person.id)).toEqual({ status: "deleted", sessions: 0, events: 0, entries: 0, bankid_on: false });
      await purge();
      expect(await heldOf(person.id)).toEqual(NOTHING_HELD);
    });
  });

  // A deletion in a race with an OIDC link or sign-in in flight, in either
  // order. No row of 0013 has a foreign key to a session or an authorization
  // request, and each of their functions takes the identity's row first
  // (0012's lock rule), so neither waits for the other in a circle: both
  // answer, and nothing of the identity stays after the purge.
  describe("a deletion in a race with an OIDC link or sign-in in flight", () => {
    it("a linkOidc that holds the identity and its new link when the deletion comes: both go through, with no deadlock, and the deletion erases the link", async () => {
      const person = await aPerson();
      const session = await freshSession(server, person);
      const deleting = await freshSession(server, person);
      const code = linkFields(await linkCodeOf(server, idp, session, "test-idp", newAccount()));
      const holding = appPoolHolding(db, 4, /INSERT INTO access\.account_events/);
      try {
        const racing = signInApp(holding.database, { clock: server.clock, options: { oidc: idp.providers() } });
        const linking = linkOidcWith(racing, session, "test-idp", { ...code, ...verification(person.password) });
        await untilAtGate(holding.gate, linking);
        const deletion = deleteMe(server, deleting, confirmed(person.password));
        await untilSomeoneWaitsForLock(app);
        holding.gate.open();
        expect((await linking).status).toBe(204);
        expect((await deletion).status).toBe(204);
        expect(racing.reports).toEqual([]);
      } finally {
        await holding.pool.end();
      }
      expect((await identityOf(person.id))?.["status"]).toBe("deleted");
      expect(await heldOf(person.id)).toEqual(NOTHING_HELD);
      await purge();
      expect(await heldOf(person.id)).toEqual(NOTHING_HELD);
    });

    it("a linkOidc that comes while the deletion holds the identity: the deletion goes through, the link is refused, with no deadlock, and the purge leaves no row", async () => {
      const person = await aPerson();
      const session = await freshSession(server, person);
      const code = linkFields(await linkCodeOf(server, idp, session, "test-idp", newAccount()));
      let linking: Promise<Response> | undefined;
      const answer = await deletionWaitingAt(person, /SET status = 'deleted'/, async () => {
        linking = linkOidcWith(server, session, "test-idp", { ...code, ...verification(person.password) });
        await untilSomeoneWaitsForLock(app);
      });
      expect(answer.status).toBe(204);
      expect(await jsonOf(await (linking ?? Promise.reject(new Error("No link was sent."))), 401)).toMatchObject({ code: "authentication-required" });
      await purge();
      expect(await heldOf(person.id)).toEqual(NOTHING_HELD);
    });

    it("a completeOidcLogin that holds the identity when the deletion comes: both go through, with no deadlock, and the new session is refused", async () => {
      const person = await aPerson();
      const session = await freshSession(server, person);
      const account = newAccount();
      await linkAccount(server, idp, session, "test-idp", account, person.password);
      const holding = appPoolHolding(db, 4, /access\.open_session\(/);
      try {
        const racing = signInApp(holding.database, { clock: server.clock, options: { oidc: idp.providers() } });
        const started = await startOidc(racing, "test-idp");
        const back = await backAt(racing, await idp.browse(started.location, account));
        const signingIn = callbackOidc(racing, "test-idp", back.search, started.login);
        await untilAtGate(holding.gate, signingIn);
        const deletion = deleteMe(server, session, confirmed(person.password));
        await untilSomeoneWaitsForLock(app);
        holding.gate.open();
        const signedIn = await signingIn;
        expect(signedIn.status, await signedIn.clone().text()).toBe(303);
        const opened = setCookiesOf(signedIn)["__Host-nortfox-session"]?.value;
        expect(opened).toBeDefined();
        expect((await deletion).status).toBe(204);
        expect((await getAs(server, opened ?? "", "/v1/session")).status).toBe(401);
        expect(racing.reports).toEqual([]);
      } finally {
        await holding.pool.end();
      }
      await purge();
      expect(await heldOf(person.id)).toEqual(NOTHING_HELD);
    });

    it("a completeOidcLogin that comes while the deletion holds the identity: the deletion goes through, no session opens, with no deadlock, and the purge leaves no row", async () => {
      const person = await aPerson();
      const session = await freshSession(server, person);
      const account = newAccount();
      await linkAccount(server, idp, session, "test-idp", account, person.password);
      const started = await startOidc(server, "test-idp");
      const back = await backAt(server, await idp.browse(started.location, account));
      let signingIn: Promise<Response> | undefined;
      const answer = await deletionWaitingAt(person, /SET status = 'deleted'/, async () => {
        signingIn = callbackOidc(server, "test-idp", back.search, started.login);
        await untilSomeoneWaitsForLock(app);
      });
      expect(answer.status).toBe(204);
      const signedIn = await (signingIn ?? Promise.reject(new Error("No sign-in was sent.")));
      await expectRefusedTo(signedIn, "oidc-account-not-linked");
      await purge();
      expect(await heldOf(person.id)).toEqual(NOTHING_HELD);
    });
  });

  it.each([
    ["sv", "Godkänn borttagning av ditt NortFox ID"],
    ["en", "Approve the deletion of your NortFox ID"],
  ])("deletes with a BankID verification from a session from a BankID login, end to end: the order shows its text in the person's language, %s, and the deletion erases what BankID kept", async (language, text) => {
    const { person, number } = await aBankIdPerson();
    await owner.query("UPDATE access.identities SET language = $2 WHERE id = $1", [person.id, language]);
    await turnOnBankId(owner, person.id);
    const bankIdSession = await bankIdSignIn(server, server.bankId, person);
    const { orderId, collected } = await verifiedOrder(server, server.bankId, bankIdSession, number, "deleteMe", { confirmation: true });
    expect(collected).toMatchObject({ status: "complete" });
    expect(server.bankId.starts.at(-1)?.userVisibleData).toBe(text);
    expect((await deleteMe(server, bankIdSession, { confirmation: true, verification: { bankIdOrderId: orderId } })).status).toBe(204);
    expect(await identityOf(person.id)).toMatchObject({ status: "deleted", personal_identity_number: null, bankid_on: false });
    expect(Object.values(await membershipsOf(person.id)).map(([status]) => status)).toEqual(["left"]);
    expect(await heldOf(person.id)).toEqual(NOTHING_HELD);
    expect((await getAs(server, bankIdSession, "/v1/session")).status).toBe(401);
  });

  it("leaves no token in an answer or a report, and no secret in clear in the database", async () => {
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db, { passwords: people.map((each) => each.password) });
  });
});
