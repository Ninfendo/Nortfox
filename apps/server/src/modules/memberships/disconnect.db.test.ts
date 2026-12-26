// SPDX-License-Identifier: AGPL-3.0-only

// M6 (issue 12, The login identity 12, Users in a company 2 and 3): a
// system administrator disconnects a member's identity and sends a new
// invitation, to help a person who lost their way in. After
// disconnectUserIdentity the old identity no longer reaches the company: its
// session is refused on the next request, also once the next identity has
// accepted, and the company is not in its list. The membership goes back to
// invited, with no person (the transitions of the memberships' rules), and
// keeps its admin level and programs, which the identity that accepts the
// new invitation gets: a new identity or an existing one. The old person's
// work contacts are erased, and the new invitation goes to the work e-mail,
// after the commit: no other write of the member waits for the mail, and a
// burst of them keeps no other company's request waiting (issue 60).
// A change of their own membership that the old person sent before the
// disconnect, and that runs on after the next person has accepted, reaches
// nothing of the next person's. The mail is an invitation's, so it ends with
// the address of the operator's privacy notice too, when one is set
// (issue 245).

import { setTimeout as delay } from "node:timers/promises";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, appPoolHolding, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import {
  MINUTE,
  addSignInIdentity,
  answeredWithin,
  answeredWithoutWaiting,
  chooseCompany,
  expectNoSecretsAtRestFromSignInApps,
  expectNoTokensFromSignInApps,
  getAs,
  holdingWrites,
  jsonOf,
  signIn,
  signInApp,
  testClock,
  writeAs,
  type SignInApp,
} from "../../../test/sign-in.ts";
import { MAIL_ORIGIN } from "../../../test/mail.ts";
import { apiCompany, calls, joinWith, newMember, sessionIn, type ApiCompany, type TestMember } from "../../../test/users.ts";
import { invitationLink, invitationMail } from "../../mail/texts.ts";

/** The connections of the test server's pool. */
const POOL_SIZE = 4;

describe("disconnecting a member's identity", () => {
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
    pool = appPool(db, POOL_SIZE);
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    company = await apiCompany(server, { app, owner });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  async function rowOf(id: string): Promise<{ status: string; user_id: string | null; live_user_id: string | null; admin_level: string | null } | undefined> {
    const found = await superuser.query<{ status: string; user_id: string | null; live_user_id: string | null; admin_level: string | null }>(
      "SELECT status, user_id, live_user_id, admin_level FROM access.memberships WHERE id = $1",
      [id],
    );
    return found.rows[0];
  }

  /** A member with a work e-mail of their own, a program and the admin level, and a session that works in the company. */
  async function aMember(workEmail: string): Promise<{ member: TestMember; session: string }> {
    const member = await newMember(server, { app, owner }, company);
    expect((await calls.updateUser(server, company.session, member.id, { workEmail, workPhone: "070-174 06 16", adminLevel: "admin" })).status).toBe(200);
    expect((await calls.assignProgram(server, company.session, member.id, "read")).status).toBe(200);
    return { member, session: await sessionIn(server, member.person, company.id) };
  }

  it("the old identity no longer reaches the company, and the member is invited again", async () => {
    const { member, session } = await aMember("bo.arbete@example.com");
    expect((await getAs(server, session, "/v1/company")).status).toBe(200);
    const response = await calls.disconnectUserIdentity(server, company.session, member.id);
    const disconnected = await jsonOf(response);
    expect(disconnected).toEqual({
      id: member.id,
      companyId: company.id,
      name: "Alva Berg",
      status: "invited",
      adminLevel: "admin",
      idleTimeout: 120,
      roles: ["admin", "viewer"],
      programs: [expect.objectContaining({ program: "read", full: true }) as unknown],
      programsAdministered: [],
    });
    expect(await rowOf(member.id)).toEqual({ status: "invited", user_id: null, live_user_id: null, admin_level: "admin" });
    // The session is refused on its next request, the company cannot be chosen, and it is in no list.
    expect((await getAs(server, session, "/v1/company")).status).toBe(401);
    server.clock.advance(MINUTE);
    const fresh = await signIn(server, member.person);
    expect(await jsonOf<ProblemBody>(await chooseCompany(server, fresh.session, company.id), 422)).toMatchObject({ code: "company-not-available" });
    const listed = await jsonOf<{ items: unknown[] }>(await getAs(server, fresh.session, "/v1/companies"));
    expect(listed.items).toEqual([]);
    // The old person's work contacts are erased, and the new invitation went to the work e-mail, after the answer.
    expect((await superuser.query("SELECT 1 FROM access.membership_contacts WHERE membership_id = $1", [member.id])).rows).toEqual([]);
    await server.app.afterAnswer.idle();
    expect(server.mail.lastTo("bo.arbete@example.com").subject).toBe("Inbjudan till Testbolaget Alfa AB i NortFox");
    const shown = await jsonOf<{ name: string; email: string }>(await calls.getInvitation(server, server.mail.invitationTokenTo("bo.arbete@example.com")));
    expect(shown).toMatchObject({ name: "Alva Berg", email: "bo.arbete@example.com" });
    // The behandlingshistorik holds the disconnect, by the system administrator.
    const history = await superuser.query<{ actor_id: string; old_user: string; new_user: string | null; status: string }>(
      `SELECT actor_id, old_values->>'user_id' AS old_user, new_values->>'user_id' AS new_user, new_values->>'status' AS status
       FROM audit.history WHERE table_name = 'access.memberships' AND row_id = $1 ORDER BY id DESC LIMIT 1`,
      [member.id],
    );
    expect(history.rows).toEqual([{ actor_id: company.creator.id, old_user: member.person.id, new_user: null, status: "invited" }]);
  });

  it("stores a work e-mail sent in NFD in NFC, so the disconnect's invitation, its mail and the new identity have the NFC form", async () => {
    const decomposed = "maja.berg@räkning.example.com";
    const composed = decomposed.normalize("NFC");
    expect(composed).not.toBe(decomposed);
    const member = await newMember(server, { app, owner }, company);
    const session = await sessionIn(server, member.person, company.id);
    const changed = await jsonOf<{ workEmail: string }>(await writeAs(server, session, "PATCH", `/v1/me/companies/${company.id}`, { workEmail: decomposed }));
    expect(changed.workEmail).toBe(composed);
    const stored = await superuser.query<{ email: string }>("SELECT work_email AS email FROM access.membership_contacts WHERE membership_id = $1", [member.id]);
    expect(stored.rows).toEqual([{ email: composed }]);
    expect((await calls.disconnectUserIdentity(server, company.session, member.id)).status).toBe(200);
    await server.app.afterAnswer.idle();
    expect(server.mail.to(decomposed)).toEqual([]);
    const token = server.mail.invitationTokenTo(composed);
    const invited = await superuser.query<{ email: string }>("SELECT email FROM access.invitations WHERE membership_id = $1 ORDER BY created_at DESC LIMIT 1", [member.id]);
    expect(invited.rows).toEqual([{ email: composed }]);
    expect(await jsonOf<{ email: string }>(await calls.getInvitation(server, token))).toMatchObject({ email: composed });
    const accepted = await jsonOf<{ user: { id: string; email: string }; membership: { workEmail: string } }>(
      await calls.acceptInvitation(server, token, { newIdentity: { firstName: "Maja", lastName: "Ny", password: "majas-lösenord" } }),
    );
    expect(accepted.user.email).toBe(composed);
    expect(accepted.membership.workEmail).toBe(composed);
    const identity = await superuser.query<{ email: string }>("SELECT email FROM access.identities WHERE id = $1", [accepted.user.id]);
    expect(identity.rows).toEqual([{ email: composed }]);
  });

  it("a new identity accepts the new invitation, and gets the member's rights", async () => {
    const { member, session } = await aMember("cilla.arbete@example.com");
    expect((await calls.disconnectUserIdentity(server, company.session, member.id)).status).toBe(200);
    await server.app.afterAnswer.idle();
    const token = server.mail.invitationTokenTo("cilla.arbete@example.com");
    const accepted = await jsonOf<{ user: { id: string; email: string }; membership: { id: string; adminLevel: string; programs: { program: string }[]; workEmail: string } }>(
      await calls.acceptInvitation(server, token, { newIdentity: { firstName: "Cilla", lastName: "Ny", password: "cillas-lösenord" } }),
    );
    expect(accepted.user.email).toBe("cilla.arbete@example.com");
    expect(accepted.membership).toMatchObject({ id: member.id, adminLevel: "admin", workEmail: "cilla.arbete@example.com" });
    expect(accepted.membership.programs.map((grant) => grant.program)).toEqual(["read"]);
    expect(await rowOf(member.id)).toEqual({ status: "active", user_id: accepted.user.id, live_user_id: accepted.user.id, admin_level: "admin" });
    // The old identity's session stays refused.
    expect((await getAs(server, session, "/v1/company")).status).toBe(401);
  });

  it("an existing identity accepts the new invitation", async () => {
    const { member, session } = await aMember("dan.arbete@example.com");
    expect((await calls.disconnectUserIdentity(server, company.session, member.id)).status).toBe(200);
    await server.app.afterAnswer.idle();
    const next = await addSignInIdentity(owner);
    expect(await joinWith(server, next, server.mail.invitationTokenTo("dan.arbete@example.com"))).toBe(member.id);
    expect(await rowOf(member.id)).toEqual({ status: "active", user_id: next.id, live_user_id: next.id, admin_level: "admin" });
    expect((await getAs(server, session, "/v1/company")).status).toBe(401);
    // The next identity works in the company.
    const nextSession = await sessionIn(server, next, company.id);
    expect((await getAs(server, nextSession, "/v1/company")).status).toBe(200);
  });

  it("a change of the old person's own membership that runs on after the next person has accepted changes nothing of the next person's", async () => {
    const { member, session } = await aMember("gun.arbete@example.com");
    // The old person's change has found their active membership, and waits before it locks the row.
    const held = appPoolHolding(db, 2, /^SELECT company_id FROM access\.memberships WHERE id = \$1 AND status = 'active'/);
    try {
      const racer = signInApp(held.database, { clock: server.clock });
      const changing = writeAs(racer, session, "PATCH", `/v1/me/companies/${company.id}`, { workPhone: "070-174 06 17", idleTimeout: 15 });
      await held.gate.reached;
      expect((await calls.disconnectUserIdentity(server, company.session, member.id)).status).toBe(200);
      await server.app.afterAnswer.idle();
      const token = server.mail.invitationTokenTo("gun.arbete@example.com");
      const accepted = await jsonOf<{ user: { id: string } }>(await calls.acceptInvitation(server, token, { newIdentity: { firstName: "Gun", lastName: "Ny", password: "guns-lösenord!" } }));
      held.gate.open();
      expect(await jsonOf<ProblemBody>(await changing, 422)).toMatchObject({ code: "company-not-available", pointer: "/companyId" });
      // The next person's membership is as the acceptance made it.
      expect(await rowOf(member.id)).toEqual({ status: "active", user_id: accepted.user.id, live_user_id: accepted.user.id, admin_level: "admin" });
      const kept = await superuser.query<{ idle: number; work_email: string; work_phone: string | null }>(
        `SELECT m.idle_timeout_minutes AS idle, c.work_email, c.work_phone FROM access.memberships AS m
         JOIN access.membership_contacts AS c ON c.contact_company_id = m.company_id AND c.membership_id = m.id WHERE m.id = $1`,
        [member.id],
      );
      expect(kept.rows).toEqual([{ idle: 120, work_email: "gun.arbete@example.com", work_phone: null }]);
    } finally {
      held.gate.open();
      await held.pool.end();
    }
  });

  /** A company of its own, with its owner and a second system administrator. */
  async function twoAdministrators(): Promise<{ beta: ApiCompany; admin: TestMember }> {
    const beta = await apiCompany(server, { app, owner }, "Testbolaget Beta AB");
    const admin = await newMember(server, { app, owner }, beta);
    expect((await calls.updateUser(server, beta.session, admin.id, { adminLevel: "admin" })).status).toBe(200);
    return { beta, admin };
  }

  it("a disconnect while the other system administrator leaves keeps the company's administrator, and the leave is refused", async () => {
    const { beta, admin } = await twoAdministrators();
    const leaving = await sessionIn(server, beta.creator, beta.id);
    // The owner disconnects the admin, and waits before the commit.
    const holding = holdingWrites(pool.database, () => true, "commit");
    const own = signInApp(holding.database, { clock: server.clock });
    const disconnecting = calls.disconnectUserIdentity(own, beta.session, admin.id);
    await holding.gate.reached;
    // The owner leaves from another session meanwhile, which would leave the company with no system administrator.
    const leave = calls.leaveCompany(own, leaving, beta.id);
    const early = await answeredWithin(leave, 500);
    holding.gate.open();
    expect(early).toBe("no answer");
    expect((await disconnecting).status).toBe(200);
    expect(await jsonOf<ProblemBody>(await leave, 422)).toMatchObject({ code: "last-system-administrator" });
    expect(await rowOf(beta.membership)).toMatchObject({ status: "active", admin_level: "owner" });
    expect(await rowOf(admin.id)).toMatchObject({ status: "invited", user_id: null, admin_level: "admin" });
    // The mail went out after the commit, with a link that works.
    await own.app.afterAnswer.idle();
    expect((await calls.getInvitation(server, own.mail.invitationTokenTo(admin.person.email))).status).toBe(200);
  });

  it("a disconnect that comes while the other system administrator's demotion of the disconnecting one commits is refused, and sends no mail", async () => {
    const { beta, admin } = await twoAdministrators();
    const adminSession = await sessionIn(server, admin.person, beta.id);
    // The admin's demotion of the owner passed its check of the last system administrator, and waits before its commit.
    const holding = holdingWrites(pool.database, () => true, "commit");
    const racer = signInApp(holding.database, { clock: server.clock });
    const demotion = calls.updateUser(racer, adminSession, beta.membership, { adminLevel: null });
    await holding.gate.reached;
    const mails = server.mail.messages.length;
    const disconnecting = calls.disconnectUserIdentity(server, beta.session, admin.id);
    const early = await answeredWithoutWaiting(superuser, disconnecting);
    holding.gate.open();
    expect(early).toBe("waited");
    expect((await demotion).status).toBe(200);
    expect(await jsonOf<ProblemBody>(await disconnecting, 422)).toMatchObject({ code: "last-system-administrator" });
    await server.app.afterAnswer.idle();
    expect(server.mail.messages).toHaveLength(mails);
    expect(await rowOf(admin.id)).toMatchObject({ status: "active", user_id: admin.person.id, admin_level: "admin" });
  });

  it("lets another company's requests through while the changes of the company's administrators wait for a disconnect, however many they are", async () => {
    const { beta, admin } = await twoAdministrators();
    const other = await newMember(server, { app, owner }, beta);
    expect((await calls.updateUser(server, beta.session, other.id, { adminLevel: "admin" })).status).toBe(200);
    // The owner disconnects the admin, which takes the administrators' turn alone, and waits before its commit.
    const holding = holdingWrites(pool.database, () => true, "commit");
    const own = signInApp(holding.database, { clock: server.clock });
    const disconnecting = calls.disconnectUserIdentity(own, beta.session, admin.id);
    await holding.gate.reached;
    // As many demotions of the other admin as the pool has connections wait for the turn.
    const burst = Array.from({ length: POOL_SIZE }, () => calls.updateUser(own, beta.session, other.id, { adminLevel: null }));
    let read: Response | "no answer";
    try {
      await delay(500);
      read = await answeredWithin(getAs(own, company.session, "/v1/company"), 5_000);
    } finally {
      holding.gate.open();
    }
    expect(read === "no answer" ? read : read.status).toBe(200);
    expect((await disconnecting).status).toBe(200);
    expect((await Promise.all(burst)).map((answer) => answer.status)).toEqual(Array.from({ length: POOL_SIZE }, () => 200));
    expect(await rowOf(other.id)).toMatchObject({ status: "active", admin_level: null });
  });

  it("holds the member's row only until its commit, so the member's other writes go on while its mail waits, and a burst of them keeps no other company's request waiting", async () => {
    const other = await apiCompany(server, { app, owner }, "Testbolaget Gamma AB");
    const { member, session } = await aMember("hugo.arbete@example.com");
    // The disconnect waits for a slow mail server.
    const held = server.mail.holdNext();
    const disconnecting = calls.disconnectUserIdentity(server, company.session, member.id);
    await held.reached;
    const burst: Promise<Response>[] = [];
    let changed: Response | "waited";
    let read: Response | "no answer";
    try {
      // A write that locks the member's row meanwhile.
      changed = await answeredWithoutWaiting(superuser, calls.updateUser(server, company.session, member.id, { idleTimeout: 60 }));
      // As many writes of the member as the pool has connections.
      burst.push(...Array.from({ length: POOL_SIZE }, () => calls.assignProgram(server, company.session, member.id, "read")));
      await delay(500);
      read = await answeredWithin(getAs(server, other.session, "/v1/company"), 5_000);
    } finally {
      held.open();
    }
    expect(changed === "waited" ? changed : changed.status).toBe(200);
    expect(read === "no answer" ? read : read.status).toBe(200);
    // The disconnect's answer is as before: the member, invited again.
    expect(await jsonOf(await disconnecting)).toMatchObject({ id: member.id, name: "Alva Berg", status: "invited", adminLevel: "admin" });
    expect((await Promise.all(burst)).map((answer) => answer.status)).toEqual(Array.from({ length: POOL_SIZE }, () => 200));
    expect(await rowOf(member.id)).toEqual({ status: "invited", user_id: null, live_user_id: null, admin_level: "admin" });
    expect((await getAs(server, session, "/v1/company")).status).toBe(401);
    // The mail went once, after the answer, with a link that works.
    await server.app.afterAnswer.idle();
    expect(server.mail.to("hugo.arbete@example.com")).toHaveLength(1);
    const token = server.mail.invitationTokenTo("hugo.arbete@example.com");
    expect(server.mail.lastTo("hugo.arbete@example.com")).toEqual(
      invitationMail({ to: "hugo.arbete@example.com", name: "Alva Berg", companyName: "Testbolaget Alfa AB", inviterName: "Alva Berg", link: invitationLink(MAIL_ORIGIN, token) }),
    );
    expect(await jsonOf<{ name: string; email: string }>(await calls.getInvitation(server, token))).toMatchObject({ name: "Alva Berg", email: "hugo.arbete@example.com" });
  });

  it.each([
    ["the notice and the terms", "ida.notis@example.com", { privacyNotice: "https://operator.example/integritet", terms: "https://operator.example/villkor" }, ["", "Integritetsmeddelande:", "https://operator.example/integritet"]],
    ["the terms alone", "ida.villkor@example.com", { terms: "https://operator.example/villkor" }, []],
    ["neither", "ida.ingen@example.com", {}, []],
  ])("sends the invitation's mail with the operator's privacy notice last, on an install with %s set (issue 245)", async (_what, workEmail, operatorLinks, last) => {
    const { member } = await aMember(workEmail);
    const install = signInApp(pool.database, { clock: server.clock, options: { operatorLinks } });
    expect((await calls.disconnectUserIdentity(install, company.session, member.id)).status).toBe(200);
    await install.app.afterAnswer.idle();
    expect(install.mail.to(workEmail)).toHaveLength(1);
    expect(install.mail.lastTo(workEmail).text.split("\n")).toEqual([
      "Hej Alva Berg!",
      "",
      "Alva Berg har bjudit in dig som användare i Testbolaget Alfa AB i NortFox.",
      "",
      "Acceptera inbjudan:",
      `https://nortfox.example/invitations/${install.mail.invitationTokenTo(workEmail)}`,
      "",
      "Inbjudan gäller i 14 dagar, och länken fungerar en gång. På sidan som öppnas väljer du Skapa ett nytt NortFox ID eller Koppla ihop med befintligt NortFox ID.",
      "",
      "Väntade du dig inte den här inbjudan kan du bortse från den.",
      ...last,
    ]);
  });

  it("disconnects an inactive member", async () => {
    const { member } = await aMember("eva.arbete@example.com");
    expect((await calls.updateUser(server, company.session, member.id, { active: false })).status).toBe(200);
    expect((await calls.disconnectUserIdentity(server, company.session, member.id)).status).toBe(200);
    expect(await rowOf(member.id)).toEqual({ status: "invited", user_id: null, live_user_id: null, admin_level: "admin" });
  });

  it("refuses an invited member, one the company does not have, and the last system administrator", async () => {
    const invited = await jsonOf<{ id: string }>(await calls.inviteUser(server, company.session, { firstName: "Frida", lastName: "Bjuden", email: "frida.bjuden@example.com" }), 201);
    expect(await jsonOf<ProblemBody>(await calls.disconnectUserIdentity(server, company.session, invited.id), 422)).toEqual({
      type: "about:blank",
      title: "Unprocessable Content",
      status: 422,
      detail: "Användaren har inte accepterat inbjudan än, så ingen identitet är kopplad.",
      code: "user-invited",
      pointer: "/memberId",
    });
    expect(await jsonOf<ProblemBody>(await calls.disconnectUserIdentity(server, company.session, "00000000-0000-4000-8000-000000000000"), 422)).toMatchObject({
      code: "user-not-found",
    });
    const alone = await apiCompany(server, { app, owner }, "Testbolaget Ensam AB");
    expect(await jsonOf<ProblemBody>(await calls.disconnectUserIdentity(server, alone.session, alone.membership), 422)).toEqual({
      type: "about:blank",
      title: "Unprocessable Content",
      status: 422,
      detail: "Ett företag behöver minst en aktiv systemadministratör.",
      code: "last-system-administrator",
      data: { companyId: alone.id },
    });
    expect((await rowOf(alone.membership))?.status).toBe("active");
  });

  it("leaves no token in an answer and no secret at rest", async () => {
    expectNoTokensFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
