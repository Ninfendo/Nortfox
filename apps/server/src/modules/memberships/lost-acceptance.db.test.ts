// SPDX-License-Identifier: AGPL-3.0-only

// A lost answer of acceptInvitation (issue 115). A new identity's answer
// holds the only copy of its pending TOTP secret, and no answer gives it
// again. When it is lost, the person has no way in alone: a retry of the
// link gets invitation-link-invalid, the password step opens a challenge
// that only the lost secret passes, a password reset changes the password
// and nothing else, and a resend finds the member active. The way back is a
// system administrator's, as for any person who lost their way in: a
// disconnect, which sends a new invitation to the member's work e-mail, or a
// removal and a new invitation, to the address in any letter case. A new
// identity that accepts it takes the place of the old one, while that one
// never confirmed its TOTP secret and is an active or inactive member of no
// company: the old identity is deleted, with its address, its password, its
// secret, its challenges and its reset links, as a new setup link deletes
// the first identity's (issue 54). An identity that confirmed its secret, or
// that is still a member of a company, keeps its address: the new identity
// gets email-taken, and nothing changes. A person who linked an existing identity loses nothing with the
// answer: a retry gets invitation-link-invalid, and the membership is
// active. The races run through the API against real PostgreSQL, in parallel
// sessions of the app's pool: the old identity's TOTP step and its password
// step against the acceptance, and two acceptances to the address at once.
// The people, the companies and the addresses are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_INSTALL_KEY, appPool, problemIn, untilAtGate, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { signedOut } from "../../../test/profile.ts";
import {
  CODE_FAILED,
  MINUTE,
  PASSWORD_FAILED,
  addSignInIdentity,
  challengeOf,
  chooseCompany,
  codeOf,
  expectNoSecretsAtRestFromSignInApps,
  expectNoTokensFromSignInApps,
  holdingWrites,
  jsonOf,
  passwordStep,
  signIn,
  signInApp,
  signInFailed,
  testClock,
  totpStep,
  untilSomeoneWaitsForLock,
  wrongCodeOf,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { apiCompany, calls, invite, namesOf, type ApiCompany } from "../../../test/users.ts";
import { open } from "../../auth/secret-box.ts";
import { tokenHash } from "../../auth/tokens.ts";
import { base32Decode } from "../../auth/totp.ts";
import type { TransactionSettings } from "../../db/database.ts";

/** The answer of acceptInvitation. */
interface Acceptance {
  readonly user: { readonly id: string; readonly number: number; readonly name: string; readonly email: string; readonly language: string };
  readonly membership: { readonly id: string; readonly userId: string; readonly status: string; readonly workEmail: string; readonly adminLevel?: string };
  readonly totpEnrolment?: { readonly otpauthUri: string };
}

/** The refusal of a link that does not work. */
const LINK_INVALID: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Inbjudans länk fungerar inte: den är okänd, använd, ersatt av en nyare inbjudan eller har gått ut.",
  code: "invitation-link-invalid",
};

/** The refusal of an address that another identity has. */
const EMAIL_TAKEN: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "En annan identitet har den här e-postadressen, oavsett stora och små bokstäver.",
  code: "email-taken",
};

/** The password of the identity whose answer is lost, the one a reset gives it, and the new identity's. */
const LOST_PASSWORD = "det-tappade-svaret-1";
const RESET_PASSWORD = "lösenordet-efter-återställning";
const NEW_PASSWORD = "det-nya-nortfox-id-2";

/** The login rows of an identity that a new identity took the place of: none. */
const NO_LOGIN_ROWS = { passwords: 0, totpSecrets: [], challenges: 0, sessions: 0, resetLinks: 0 } as const;

/** The TOTP secret of an answer's otpauth URI. */
function secretOf(acceptance: Acceptance): Buffer {
  const secret = base32Decode(new URL(acceptance.totpEnrolment?.otpauthUri ?? "otpauth://totp/none").searchParams.get("secret") ?? "");
  if (secret === undefined) {
    throw new Error("The answer gives no TOTP secret.");
  }
  return secret;
}

/** Whether a transaction is the person's own. */
function asActor(person: string): (settings: TransactionSettings) => boolean {
  return (settings) => settings.actorId === person;
}

describe("a lost answer of acceptInvitation", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let company: ApiCompany;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 6);
    // The database stamps an invitation's time with its own clock, so the server's starts at the same time.
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    company = await apiCompany(server, { app, owner });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** A new identity's acceptance of `token`. */
  function asNew(token: string, name: string, password: string, on: SignInApp = server): Promise<Response> {
    return calls.acceptInvitation(on, token, { newIdentity: { ...namesOf(name), password } });
  }

  /** A sign-in app on another database, such as one that holds a write at a gate, with the server's clock. */
  function appOn(database: AppPool["database"]): SignInApp {
    return signInApp(database, { clock: server.clock });
  }

  /**
   * An invitation of `company`'s, to `email`, accepted as a new identity whose
   * answer is lost: the test never reads it. Gives the member's id, the
   * link's token, and the identity, with its password and its TOTP secret,
   * which the test opens with the install key, as no person can.
   */
  async function lostAcceptance(email: string, name: string): Promise<{ readonly member: string; readonly token: string; readonly old: TestIdentity }> {
    const { id: member, token } = await invite(server, company.session, email, name);
    expect((await asNew(token, name, LOST_PASSWORD)).status).toBe(200);
    const found = await superuser.query<{ id: string; secret_id: string; secret: Buffer }>(
      `SELECT i.id, s.id AS secret_id, s.secret FROM access.identities AS i JOIN access.totp_secrets AS s ON s.identity_id = i.id
       WHERE i.email = $1 AND i.status = 'active' AND s.state = 'pending'`,
      [email],
    );
    const [row] = found.rows;
    const secret = row === undefined ? undefined : open(TEST_INSTALL_KEY, "totp-secret v1", row.secret, [row.id, row.secret_id]);
    if (row === undefined || secret === undefined) {
      throw new Error("The acceptance made no identity with a pending TOTP secret that opens.");
    }
    return { member, token, old: { id: row.id, email, password: LOST_PASSWORD, totpSecret: secret, totpSecretId: row.secret_id } };
  }

  /** A disconnect of the member by the company's system administrator, and the token of the new invitation it sends to `email`. */
  async function disconnected(member: string, email: string, by: ApiCompany = company): Promise<string> {
    expect((await calls.disconnectUserIdentity(server, by.session, member)).status).toBe(200);
    await server.app.afterAnswer.idle();
    return server.mail.invitationTokenTo(email);
  }

  /** An identity's status and address, as the database holds them. */
  async function identityOf(id: string): Promise<{ status: string; email: string | null } | undefined> {
    return (await superuser.query<{ status: string; email: string | null }>("SELECT status, email FROM access.identities WHERE id = $1", [id])).rows[0];
  }

  /** The ids of the active identities that hold `email`. */
  async function holdersOf(email: string): Promise<string[]> {
    return (await superuser.query<{ id: string }>("SELECT id FROM access.identities WHERE email = $1 AND status = 'active'", [email])).rows.map((row) => row.id);
  }

  /** The login rows of an identity, as the database holds them. */
  async function loginRowsOf(id: string): Promise<{ passwords: number; totpSecrets: string[]; challenges: number; sessions: number; resetLinks: number }> {
    const found = await superuser.query<{ passwords: number; totp_secrets: string[]; challenges: number; sessions: number; reset_links: number }>(
      `SELECT
         (SELECT count(*)::int FROM access.password_credentials WHERE identity_id = $1) AS passwords,
         ARRAY(SELECT state FROM access.totp_secrets WHERE identity_id = $1 ORDER BY created_at, state) AS totp_secrets,
         (SELECT count(*)::int FROM access.login_challenges WHERE identity_id = $1) AS challenges,
         (SELECT count(*)::int FROM access.sessions WHERE identity_id = $1) AS sessions,
         (SELECT count(*)::int FROM access.reset_tokens WHERE identity_id = $1) AS reset_links`,
      [id],
    );
    const [row] = found.rows;
    if (row === undefined) {
      throw new Error("The database gave no row.");
    }
    return { passwords: row.passwords, totpSecrets: row.totp_secrets, challenges: row.challenges, sessions: row.sessions, resetLinks: row.reset_links };
  }

  /** A membership's status and person, as the database holds them. */
  async function membershipOf(id: string): Promise<{ status: string; user_id: string | null } | undefined> {
    return (await superuser.query<{ status: string; user_id: string | null }>("SELECT status, user_id FROM access.memberships WHERE id = $1", [id])).rows[0];
  }

  /** The link of a token, as the database holds it. */
  async function linkOf(token: string): Promise<{ used: boolean; superseded: boolean } | undefined> {
    const found = await superuser.query<{ used: boolean; superseded: boolean }>(
      "SELECT used_at IS NOT NULL AS used, superseded_at IS NOT NULL AS superseded FROM access.invitation_links WHERE token_hash = $1",
      [tokenHash(token)],
    );
    return found.rows[0];
  }

  describe("the way back", () => {
    it("gives a new identity whose answer was lost no way in alone, and after a disconnect a new identity takes its place and signs in", async () => {
      const email = "vera.ny@example.com";
      const { member, token, old } = await lostAcceptance(email, "Vera Ny");
      expect((await calls.updateUser(server, company.session, member, { adminLevel: "admin" })).status).toBe(200);
      // A retry of the link gets the one refusal of a link that does not work, and changes nothing.
      expect(await jsonOf<ProblemBody>(await asNew(token, "Vera Ny", LOST_PASSWORD), 422)).toEqual(LINK_INVALID);
      expect(await holdersOf(email)).toEqual([old.id]);
      expect(await membershipOf(member)).toEqual({ status: "active", user_id: old.id });
      // The password opens the TOTP step, which no code but the lost secret's passes.
      server.clock.advance(MINUTE);
      const first = await challengeOf(await passwordStep(server, email, LOST_PASSWORD));
      expect(await problemIn(await totpStep(server, first, wrongCodeOf(old, server.clock.now())))).toEqual(signInFailed(CODE_FAILED));
      // A password reset changes the password alone: the next password step asks for a code of the same secret.
      expect((await signedOut.requestPasswordReset(server, email)).status).toBe(202);
      await server.app.afterAnswer.idle();
      expect((await signedOut.resetPassword(server, server.mail.resetTokenTo(email), RESET_PASSWORD)).status).toBe(204);
      const afterReset = await challengeOf(await passwordStep(server, email, RESET_PASSWORD));
      expect(await loginRowsOf(old.id)).toMatchObject({ passwords: 1, totpSecrets: ["pending"] });
      // A second reset link, which the person never uses.
      expect((await signedOut.requestPasswordReset(server, email)).status).toBe(202);
      await server.app.afterAnswer.idle();
      const unusedReset = server.mail.resetTokenTo(email);
      // A resend finds the member active.
      expect(await jsonOf<ProblemBody>(await calls.resendInvitation(server, company.session, member), 422)).toMatchObject({ code: "user-not-invited" });

      // The way back: the system administrator disconnects the identity, which sends a new invitation to the member's work e-mail.
      const again = await disconnected(member, email);
      const accepted = await jsonOf<Acceptance>(await asNew(again, "Vera Nyberg", NEW_PASSWORD));
      expect(accepted.user).toEqual({ id: accepted.user.id, number: expect.any(Number) as unknown, name: "Vera Nyberg", firstName: "Vera", lastName: "Nyberg", email, language: "sv" });
      expect(accepted.user.id).not.toBe(old.id);
      expect(accepted.membership).toMatchObject({ id: member, userId: accepted.user.id, status: "active", workEmail: email, adminLevel: "admin" });
      // The old identity is deleted, with no address, and its login is gone: its password, its secret, its challenges and its reset links.
      expect(await identityOf(old.id)).toEqual({ status: "deleted", email: null });
      expect(await loginRowsOf(old.id)).toEqual(NO_LOGIN_ROWS);
      expect(await holdersOf(email)).toEqual([accepted.user.id]);
      // Its challenge refuses also the right code of its old secret, its password finds no identity, and its reset link works no more.
      server.clock.advance(MINUTE);
      expect(await problemIn(await totpStep(server, afterReset, codeOf(old, server.clock.now())))).toEqual(signInFailed(CODE_FAILED));
      expect(await problemIn(await passwordStep(server, email, RESET_PASSWORD))).toEqual(signInFailed(PASSWORD_FAILED));
      expect(await problemIn(await signedOut.resetPassword(server, unusedReset, "ett-tredje-lösenord-3"))).toMatchObject({ code: "reset-link-invalid" });
      // The new identity signs in with its password and a code of its own secret, which confirms it, and chooses the company.
      const person: TestIdentity = { id: accepted.user.id, email, password: NEW_PASSWORD, totpSecret: secretOf(accepted) };
      const { session } = await signIn(server, person);
      expect(await loginRowsOf(person.id)).toMatchObject({ passwords: 1, totpSecrets: ["active"], sessions: 1 });
      expect((await chooseCompany(server, session, company.id)).status).toBe(200);
    });

    it("lets a new identity take the old one's place after a removal and a new invitation too", async () => {
      const email = "olle.nystrom@example.com";
      const { member, old } = await lostAcceptance(email, "Olle Nyström");
      expect((await calls.removeUser(server, company.session, member)).status).toBe(204);
      const { id: invited, token } = await invite(server, company.session, email, "Olle Nyström");
      const accepted = await jsonOf<Acceptance>(await asNew(token, "Olle Nyström", NEW_PASSWORD));
      expect(accepted.membership).toMatchObject({ id: invited, userId: accepted.user.id, status: "active" });
      expect(await identityOf(old.id)).toEqual({ status: "deleted", email: null });
      expect(await loginRowsOf(old.id)).toEqual(NO_LOGIN_ROWS);
      expect(await membershipOf(member)).toEqual({ status: "removed", user_id: old.id });
      server.clock.advance(MINUTE);
      await signIn(server, { id: accepted.user.id, email, password: NEW_PASSWORD, totpSecret: secretOf(accepted) });
    });

    it("finds the old identity in any letter case: a new invitation to the address in capitals lets a new identity take its place", async () => {
      const email = "ylva.case@example.com";
      const capitals = "Ylva.Case@example.com";
      const { member, old } = await lostAcceptance(email, "Ylva Case");
      expect((await calls.removeUser(server, company.session, member)).status).toBe(204);
      // inviteUser keeps the letter case as typed, so the new link's address differs from the old identity's.
      const { id: invited, token } = await invite(server, company.session, capitals, "Ylva Case");
      const accepted = await jsonOf<Acceptance>(await asNew(token, "Ylva Case", NEW_PASSWORD));
      expect(accepted.user).toEqual({ id: accepted.user.id, number: expect.any(Number) as unknown, name: "Ylva Case", firstName: "Ylva", lastName: "Case", email: capitals, language: "sv" });
      expect(accepted.membership).toMatchObject({ id: invited, userId: accepted.user.id, status: "active" });
      expect(await identityOf(old.id)).toEqual({ status: "deleted", email: null });
      expect(await loginRowsOf(old.id)).toEqual(NO_LOGIN_ROWS);
      expect(await holdersOf(email)).toEqual([]);
      expect(await holdersOf(capitals)).toEqual([accepted.user.id]);
      server.clock.advance(MINUTE);
      await signIn(server, { id: accepted.user.id, email: capitals, password: NEW_PASSWORD, totpSecret: secretOf(accepted) });
    });

    it("keeps an identity that confirmed its TOTP secret: the new identity gets email-taken, nothing changes, and the person links it", async () => {
      const email = "karin.lund@example.com";
      const { id: member, token } = await invite(server, company.session, email, "Karin Lund");
      const answer = await jsonOf<Acceptance>(await asNew(token, "Karin Lund", LOST_PASSWORD));
      const person: TestIdentity = { id: answer.user.id, email, password: LOST_PASSWORD, totpSecret: secretOf(answer) };
      server.clock.advance(MINUTE);
      await signIn(server, person);
      const again = await disconnected(member, email);
      const before = await loginRowsOf(person.id);
      expect(before.totpSecrets).toEqual(["active"]);
      expect(await jsonOf<ProblemBody>(await asNew(again, "Karin Lund", NEW_PASSWORD), 422)).toEqual(EMAIL_TAKEN);
      expect(await identityOf(person.id)).toEqual({ status: "active", email });
      expect(await loginRowsOf(person.id)).toEqual(before);
      expect(await linkOf(again)).toEqual({ used: false, superseded: false });
      // The person signs in as before, and links the identity with the new link.
      server.clock.advance(MINUTE);
      const { session } = await signIn(server, person);
      expect((await calls.acceptInvitation(server, again, {}, session)).status).toBe(200);
      expect(await membershipOf(member)).toEqual({ status: "active", user_id: person.id });
    });

    it("keeps an unfinished identity while it is an active or an inactive member of a company: another company's invitation gets email-taken", async () => {
      const email = "gunnar.holm@example.com";
      const { member, old } = await lostAcceptance(email, "Gunnar Holm");
      const other = await apiCompany(server, { app, owner }, "Testbolaget Beta AB");
      const { token: elsewhere } = await invite(server, other.session, email, "Gunnar Holm");
      // The old identity's password step opens a challenge, which a refused acceptance keeps.
      server.clock.advance(MINUTE);
      await challengeOf(await passwordStep(server, email, LOST_PASSWORD));
      const before = await loginRowsOf(old.id);
      expect(before).toEqual({ passwords: 1, totpSecrets: ["pending"], challenges: 1, sessions: 0, resetLinks: 0 });
      expect(await jsonOf<ProblemBody>(await asNew(elsewhere, "Gunnar Holm", NEW_PASSWORD), 422)).toEqual(EMAIL_TAKEN);
      expect((await calls.updateUser(server, company.session, member, { active: false })).status).toBe(200);
      expect(await membershipOf(member)).toEqual({ status: "inactive", user_id: old.id });
      expect(await jsonOf<ProblemBody>(await asNew(elsewhere, "Gunnar Holm", NEW_PASSWORD), 422)).toEqual(EMAIL_TAKEN);
      expect(await identityOf(old.id)).toEqual({ status: "active", email });
      expect(await loginRowsOf(old.id)).toEqual(before);
      expect(await linkOf(elsewhere)).toEqual({ used: false, superseded: false });
      // Once the first company has disconnected it, the other company's invitation takes its place.
      await disconnected(member, email);
      const accepted = await jsonOf<Acceptance>(await asNew(elsewhere, "Gunnar Holm", NEW_PASSWORD));
      expect(await identityOf(old.id)).toEqual({ status: "deleted", email: null });
      expect(await holdersOf(email)).toEqual([accepted.user.id]);
    });

    it("loses nothing when an existing identity's answer is lost: a retry gets invitation-link-invalid, and the company can be chosen", async () => {
      const person = await addSignInIdentity(owner, { email: "cilla.eget@example.com" });
      const { id: member, token } = await invite(server, company.session, "cilla.arbete@example.com", "Cilla Ny");
      server.clock.advance(MINUTE);
      const { session } = await signIn(server, person);
      // The answer is lost: the test never reads it.
      expect((await calls.acceptInvitation(server, token, {}, session)).status).toBe(200);
      expect(await jsonOf<ProblemBody>(await calls.acceptInvitation(server, token, {}, session), 422)).toEqual(LINK_INVALID);
      expect(await membershipOf(member)).toEqual({ status: "active", user_id: person.id });
      expect((await chooseCompany(server, session, company.id)).status).toBe(200);
    });
  });

  describe("the races of a new identity in the old one's place", () => {
    it("keeps the old identity when its TOTP step holds its secret: the step signs in, and the acceptance gets email-taken", async () => {
      const email = "petra.sen@example.com";
      const { member, old } = await lostAcceptance(email, "Petra Sen");
      server.clock.advance(MINUTE);
      const challenge = await challengeOf(await passwordStep(server, email, LOST_PASSWORD));
      const again = await disconnected(member, email);
      // The old identity's right code: its transaction waits before its commit, with the challenge and the secret locked.
      const holding = holdingWrites(pool.database, asActor(old.id), "commit");
      const confirming = totpStep(appOn(holding.database), challenge, codeOf(old, server.clock.now()));
      await untilAtGate(holding.gate, confirming);
      const accepting = asNew(again, "Petra Sen", NEW_PASSWORD);
      try {
        await untilSomeoneWaitsForLock(app);
      } finally {
        holding.gate.open();
      }
      expect((await confirming).status).toBe(204);
      expect(await jsonOf<ProblemBody>(await accepting, 422)).toEqual(EMAIL_TAKEN);
      expect(await identityOf(old.id)).toEqual({ status: "active", email });
      expect(await loginRowsOf(old.id)).toEqual({ passwords: 1, totpSecrets: ["active"], challenges: 1, sessions: 1, resetLinks: 0 });
      expect(await linkOf(again)).toEqual({ used: false, superseded: false });
    });

    it("refuses the old identity's TOTP step while the acceptance holds its rows, also with the right code, and the new identity takes its place", async () => {
      const email = "oskar.sen@example.com";
      const { member, old } = await lostAcceptance(email, "Oskar Sen");
      server.clock.advance(MINUTE);
      const challenge = await challengeOf(await passwordStep(server, email, LOST_PASSWORD));
      const again = await disconnected(member, email);
      // The acceptance waits before its commit, with the old identity's rows locked.
      const holding = holdingWrites(pool.database, () => true, "commit");
      const accepting = asNew(again, "Oskar Sen", NEW_PASSWORD, appOn(holding.database));
      await untilAtGate(holding.gate, accepting);
      const step = totpStep(server, challenge, codeOf(old, server.clock.now()));
      try {
        await untilSomeoneWaitsForLock(app);
      } finally {
        holding.gate.open();
      }
      const accepted = await jsonOf<Acceptance>(await accepting);
      expect(await problemIn(await step)).toEqual(signInFailed(CODE_FAILED));
      expect(await identityOf(old.id)).toEqual({ status: "deleted", email: null });
      expect(await loginRowsOf(old.id)).toEqual(NO_LOGIN_ROWS);
      server.clock.advance(MINUTE);
      await signIn(server, { id: accepted.user.id, email, password: NEW_PASSWORD, totpSecret: secretOf(accepted) });
    });

    it("refuses the old identity's password step while the acceptance holds the identity, and opens no challenge", async () => {
      const email = "william.ny@example.com";
      const { member, old } = await lostAcceptance(email, "William Ny");
      const again = await disconnected(member, email);
      const holding = holdingWrites(pool.database, () => true, "commit");
      const accepting = asNew(again, "William Ny", NEW_PASSWORD, appOn(holding.database));
      await untilAtGate(holding.gate, accepting);
      server.clock.advance(MINUTE);
      const step = passwordStep(server, email, LOST_PASSWORD);
      try {
        await untilSomeoneWaitsForLock(app);
      } finally {
        holding.gate.open();
      }
      const accepted = await jsonOf<Acceptance>(await accepting);
      expect(await problemIn(await step)).toEqual(signInFailed(PASSWORD_FAILED));
      expect(await identityOf(old.id)).toEqual({ status: "deleted", email: null });
      expect((await loginRowsOf(old.id)).challenges).toBe(0);
      expect(await holdersOf(email)).toEqual([accepted.user.id]);
    });

    it("lets one of two acceptances to the address at once take the old identity's place, and the other gets email-taken", async () => {
      const email = "zara.ingen@example.com";
      const { member, old } = await lostAcceptance(email, "Zara Ingen");
      const again = await disconnected(member, email);
      const other = await apiCompany(server, { app, owner }, "Testbolaget Gamma AB");
      const { token: elsewhere } = await invite(server, other.session, email, "Zara Ingen");
      // The first acceptance waits before its commit, with the old identity deleted; the second waits for its lock on that identity.
      const holding = holdingWrites(pool.database, () => true, "commit");
      const first = asNew(again, "Zara Ingen", NEW_PASSWORD, appOn(holding.database));
      await untilAtGate(holding.gate, first);
      const second = asNew(elsewhere, "Zara Ingen", "ett-annat-nytt-id-3");
      try {
        await untilSomeoneWaitsForLock(app);
      } finally {
        holding.gate.open();
      }
      const won = await jsonOf<Acceptance>(await first);
      expect(await jsonOf<ProblemBody>(await second, 422)).toEqual(EMAIL_TAKEN);
      expect(await identityOf(old.id)).toEqual({ status: "deleted", email: null });
      expect(await holdersOf(email)).toEqual([won.user.id]);
      expect(await linkOf(elsewhere)).toEqual({ used: false, superseded: false });
    });
  });

  it("leaves no token in an answer and no secret at rest", async () => {
    await server.app.afterAnswer.idle();
    expectNoTokensFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
