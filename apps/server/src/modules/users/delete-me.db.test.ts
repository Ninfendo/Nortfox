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
// actor on every entry. Part 7 adds the OIDC links and the BankID orders.
// The people and the companies are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, appPoolHolding, bearer, postMcp, untilAtGate, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { freshDatabase, inTransaction, type TestDatabase } from "../../../test/database.ts";
import { PERSONAL_IDENTITY_NUMBERS } from "../../../test/identities.ts";
import { expectNoTokensButIssuedFromSignInApps, mcpLogin, oauthErrorOf, refresh, type StepTokens } from "../../../test/oauth.ts";
import { makeRecoveryCode, openEmailChange, profile, resetTokenFor, verification } from "../../../test/profile.ts";
import {
  MINUTE,
  addSignInIdentity,
  expectNoSecretsAtRestFromSignInApps,
  getAs,
  holdingWrites,
  jsonOf,
  passwordStep,
  passwordsWith,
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
} as const;

describe("deleting an identity", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  const people: TestIdentity[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 6);
    // The database stamps an invitation's time with its own clock, so the server's starts at the same time.
    server = signInApp(pool.database, { clock: testClock(new Date()) });
  });

  afterAll(async () => {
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
      "SELECT id, name, email, personal_identity_number, mobile, status, deleted_at IS NOT NULL AS deleted, created_at FROM access.identities WHERE id = $1",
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
    let identityBefore: Record<string, unknown> | undefined;
    let historyBefore: readonly { readonly id: string; readonly actor_id: string }[];
    let invitationsBefore: number;
    let keyOfDeletion: string;
    let answer: Response;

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
      expect(await identityOf(person.id)).toEqual({
        ...identityBefore,
        email: null,
        personal_identity_number: null,
        mobile: null,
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
      // The MCP tokens of the person's consents are revoked.
      const live = await superuser.query(
        `SELECT 1 FROM access.oauth_access_tokens AS t JOIN access.consents AS k ON k.id = t.consent_id WHERE k.identity_id = $1 AND t.revoked_at IS NULL
         UNION ALL
         SELECT 1 FROM access.oauth_refresh_tokens AS t JOIN access.consents AS k ON k.id = t.consent_id WHERE k.identity_id = $1 AND t.revoked_at IS NULL`,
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
      for (const company of [alfa, beta]) {
        const entries = await superuser.query<{ heading: string; actor_id: string; actor_kind: string }>(
          `SELECT e.heading, h.actor_id, h.actor_kind FROM access.events AS e
           JOIN audit.history AS h ON h.table_name = 'access.events' AND h.row_id = e.id AND h.operation = 'INSERT'
           WHERE e.company_id = $1 AND e.subject_id = $2 AND e.heading IN ('api-token-revoked', 'consent-revoked') ORDER BY e.heading`,
          [company.id, person.id],
        );
        expect(entries.rows).toEqual([
          { heading: "api-token-revoked", actor_id: person.id, actor_kind: "user" },
          { heading: "consent-revoked", actor_id: person.id, actor_kind: "user" },
        ]);
      }
    });

    it("ends every login: a session, an API token, an MCP access token and an MCP refresh token are each refused on the next request", async () => {
      expect((await getAs(server, session, "/v1/me")).status).toBe(401);
      expect((await getAs(server, second, "/v1/me")).status).toBe(401);
      for (const made of tokens) {
        expect((await asToken(server, made.token, "GET", "/v1/company")).status).toBe(401);
      }
      for (const login of logins) {
        expect((await postMcp(server.app, "tools/list", bearer(login.tokens.access_token))).status).toBe(401);
        expect(await oauthErrorOf(await refresh(server, login.clientId, login.tokens.refresh_token ?? ""))).toMatchObject({ error: "invalid_grant" });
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
    const notConfirmed = [{ code: "invalid-value", detail: "The field /confirmation must be one of: true.", pointer: "/confirmation", data: { allowed: [true] } }];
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
      detail: "A company needs at least one active system administrator.",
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
      detail: "An identity is not deleted while it holds an active or an inactive membership, and a deleted identity becomes no member.",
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

  it("leaves no token in an answer or a report, and no secret in clear in the database", async () => {
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db, { passwords: people.map((each) => each.password) });
  });
});
