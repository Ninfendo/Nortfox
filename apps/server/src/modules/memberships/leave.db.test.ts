// SPDX-License-Identifier: AGPL-3.0-only

// M9 (issue 12, "Users in a company" 6 and 7): "Koppla bort användaren", a
// person leaves a company from the company list. After leaveCompany the
// person no longer reaches the company: their session is refused on the
// next request, and the company is in no list. The membership stays, with
// the status left, as the person's own act in the behandlingshistorik, and
// its work contacts are erased. Only a new invitation lets the person back,
// as a new membership, and the old session stays refused. A leave that runs
// on after a disconnect and the next person's acceptance reaches nothing of
// the next person's. The last system administrator cannot leave (the REST
// half of M10, which last-system-administrator.db.test.ts holds with its
// races).

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, appPoolHolding, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import {
  MINUTE,
  chooseCompany,
  expectNoSecretsAtRestFromSignInApps,
  expectNoTokensFromSignInApps,
  getAs,
  holdingWrites,
  jsonOf,
  signIn,
  signInApp,
  testClock,
  untilSomeoneWaitsForLock,
  writeAs,
  type SignInApp,
} from "../../../test/sign-in.ts";
import { apiCompany, calls, invite, joinWith, newMember, sessionIn, type ApiCompany } from "../../../test/users.ts";

describe("leaving a company", () => {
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
    pool = appPool(db, 4);
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    company = await apiCompany(server, { app, owner });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  async function rowOf(id: string): Promise<{ status: string; user_id: string | null; live_user_id: string | null } | undefined> {
    const found = await superuser.query<{ status: string; user_id: string | null; live_user_id: string | null }>(
      "SELECT status, user_id, live_user_id FROM access.memberships WHERE id = $1",
      [id],
    );
    return found.rows[0];
  }

  /** The ids of a membership's rows in the behandlingshistorik, in order. */
  async function historyOf(id: string): Promise<string[]> {
    const found = await superuser.query<{ id: string }>("SELECT id::text AS id FROM audit.history WHERE table_name = 'access.memberships' AND row_id = $1 ORDER BY id", [id]);
    return found.rows.map((row) => row.id);
  }

  it("the person no longer reaches the company", async () => {
    const member = await newMember(server, { app, owner }, company);
    expect((await calls.updateUser(server, company.session, member.id, { workPhone: "070-174 06 18" })).status).toBe(200);
    const session = await sessionIn(server, member.person, company.id);
    expect((await calls.leaveCompany(server, session, company.id)).status).toBe(204);
    expect(await rowOf(member.id)).toEqual({ status: "left", user_id: member.person.id, live_user_id: null });
    expect((await getAs(server, session, "/v1/company")).status).toBe(401);
    server.clock.advance(MINUTE);
    const fresh = await signIn(server, member.person);
    expect(await jsonOf<ProblemBody>(await chooseCompany(server, fresh.session, company.id), 422)).toMatchObject({ code: "company-not-available" });
    expect((await jsonOf<{ items: unknown[] }>(await getAs(server, fresh.session, "/v1/companies"))).items).toEqual([]);
    expect(await jsonOf<ProblemBody>(await calls.leaveCompany(server, fresh.session, company.id), 422)).toMatchObject({
      code: "company-not-available",
      pointer: "/companyId",
    });
    // The work contacts are erased, and the leave is the person's own act in the behandlingshistorik.
    expect((await superuser.query("SELECT 1 FROM access.membership_contacts WHERE membership_id = $1", [member.id])).rows).toEqual([]);
    const history = await superuser.query<{ actor_id: string }>(
      "SELECT actor_id FROM audit.history WHERE table_name = 'access.memberships' AND row_id = $1 AND new_values->>'status' = 'left'",
      [member.id],
    );
    expect(history.rows).toEqual([{ actor_id: member.person.id }]);
    // The company sees the member no more.
    expect(await jsonOf<ProblemBody>(await calls.getUser(server, company.session, member.id), 422)).toMatchObject({ code: "user-not-found" });
  });

  it("only a new invitation lets them back, and their old credentials stay refused", async () => {
    const member = await newMember(server, { app, owner }, company);
    const session = await sessionIn(server, member.person, company.id);
    expect((await calls.leaveCompany(server, session, company.id)).status).toBe(204);
    const renewed = await joinWith(server, member.person, (await invite(server, company.session, member.person.email)).token);
    expect(renewed).not.toBe(member.id);
    expect(await rowOf(renewed)).toEqual({ status: "active", user_id: member.person.id, live_user_id: member.person.id });
    expect((await rowOf(member.id))?.status).toBe("left");
    expect((await getAs(server, session, "/v1/company")).status).toBe(401);
    const next = await sessionIn(server, member.person, company.id);
    const me = await jsonOf<{ membership: { id: string } }>(await getAs(server, next, "/v1/me"));
    expect(me.membership.id).toBe(renewed);
  });

  it("a repeat with its key gives its first answer, from a session in another company and from a fresh one", async () => {
    const member = await newMember(server, { app, owner }, company);
    // The person works in a company of their own, and leaves the other one from there.
    server.clock.advance(MINUTE);
    const { session } = await signIn(server, member.person);
    const own = await jsonOf<{ id: string }>(await writeAs(server, session, "POST", "/v1/companies", { name: "Testbolaget Eget AB", organizationNumber: "556000-0167" }), 201);
    expect((await chooseCompany(server, session, own.id)).status).toBe(200);
    expect((await calls.leaveCompany(server, session, company.id, "leave-once")).status).toBe(204);
    const again = await calls.leaveCompany(server, session, company.id, "leave-once");
    expect(again.status).toBe(204);
    expect(await again.text()).toBe("");
    server.clock.advance(MINUTE);
    const fresh = await signIn(server, member.person);
    expect((await calls.leaveCompany(server, fresh.session, company.id, "leave-once")).status).toBe(204);
    expect((await rowOf(member.id))?.status).toBe("left");
    // The key is kept with the person, outside every company table, and a key the person never used there finds the company no longer available.
    expect((await superuser.query("SELECT 1 FROM ledger.idempotency_keys WHERE idempotency_key = 'leave-once'")).rows).toEqual([]);
    expect(await jsonOf<ProblemBody>(await calls.leaveCompany(server, fresh.session, company.id, "leave-never"), 422)).toMatchObject({
      code: "company-not-available",
      pointer: "/companyId",
    });
  });

  it("a key that another request used in the company, which the person no longer reaches, gets idempotency-key-reused", async () => {
    const member = await newMember(server, { app, owner }, company);
    const session = await sessionIn(server, member.person, company.id);
    expect((await writeAs(server, session, "PATCH", `/v1/me/companies/${company.id}`, { workPhone: "070-174 06 15" }, { key: "used-elsewhere" })).status).toBe(200);
    expect((await calls.removeUser(server, company.session, member.id)).status).toBe(204);
    server.clock.advance(MINUTE);
    const fresh = await signIn(server, member.person);
    expect(await jsonOf<ProblemBody>(await calls.leaveCompany(server, fresh.session, company.id, "used-elsewhere"), 422)).toMatchObject({ code: "idempotency-key-reused" });
    expect((await rowOf(member.id))?.status).toBe("removed");
  });

  it("a leave that waits for the membership's removal finds the company no longer available", async () => {
    const member = await newMember(server, { app, owner }, company);
    const session = await sessionIn(server, member.person, company.id);
    // The removal holds the membership's row when it waits before its commit.
    const holding = holdingWrites(pool.database, () => true, "commit");
    const racer = signInApp(holding.database, { clock: server.clock });
    const removing = calls.removeUser(racer, company.session, member.id);
    await holding.gate.reached;
    // The leave finds the membership active, and waits for its row.
    const leaving = calls.leaveCompany(server, session, company.id);
    await untilSomeoneWaitsForLock(superuser);
    holding.gate.open();
    expect((await removing).status).toBe(204);
    expect(await jsonOf<ProblemBody>(await leaving, 422)).toMatchObject({ code: "company-not-available", pointer: "/companyId" });
    expect(await rowOf(member.id)).toMatchObject({ status: "removed" });
  });

  it.each([
    ["deactivation", "inactive"],
    ["disconnect", "invited"],
  ] as const)("a leave that waits for the membership's %s finds the company no longer available, and leaves the member as the change made it", async (change, status) => {
    const member = await newMember(server, { app, owner }, company);
    const session = await sessionIn(server, member.person, company.id);
    // The change holds the membership's row when it waits before its commit.
    const holding = holdingWrites(pool.database, () => true, "commit");
    const racer = signInApp(holding.database, { clock: server.clock });
    const changing = change === "deactivation" ? calls.updateUser(racer, company.session, member.id, { active: false }) : calls.disconnectUserIdentity(racer, company.session, member.id);
    await holding.gate.reached;
    // The leave finds the membership active, and waits for its row.
    const leaving = calls.leaveCompany(server, session, company.id);
    await untilSomeoneWaitsForLock(superuser);
    holding.gate.open();
    expect((await changing).status).toBe(200);
    expect(await jsonOf<ProblemBody>(await leaving, 422)).toMatchObject({ code: "company-not-available", pointer: "/companyId" });
    expect(await rowOf(member.id)).toEqual(
      change === "deactivation" ? { status, user_id: member.person.id, live_user_id: member.person.id } : { status, user_id: null, live_user_id: null },
    );
  });

  it("a leave that runs on after a disconnect and the next person's acceptance finds the company no longer available, and leaves the next person's membership alone", async () => {
    const member = await newMember(server, { app, owner }, company);
    expect((await calls.updateUser(server, company.session, member.id, { workEmail: "hugo.arbete@example.com" })).status).toBe(200);
    const session = await sessionIn(server, member.person, company.id);
    // The leave runs in a second server app. It has found the person's active membership, and waits before it locks the row.
    const held = appPoolHolding(db, 2, /^SELECT id, company_id, user_id, status, admin_level, idle_timeout_minutes FROM access\.memberships WHERE id = ANY/);
    try {
      const racer = signInApp(held.database, { clock: server.clock });
      const leaving = calls.leaveCompany(racer, session, company.id);
      await held.gate.reached;
      // The disconnect and the next person's acceptance commit meanwhile: the row is active again, with the next person.
      expect((await calls.disconnectUserIdentity(server, company.session, member.id)).status).toBe(200);
      await server.app.afterAnswer.idle();
      const token = server.mail.invitationTokenTo("hugo.arbete@example.com");
      const accepted = await jsonOf<{ user: { id: string } }>(await calls.acceptInvitation(server, token, { newIdentity: { firstName: "Hugo", lastName: "Ny", password: "hugos-lösenord!" } }));
      const history = await historyOf(member.id);
      held.gate.open();
      expect(await jsonOf<ProblemBody>(await leaving, 422)).toMatchObject({ code: "company-not-available", pointer: "/companyId" });
      // The next person's membership is as the acceptance made it, and the leave wrote no history.
      expect(await rowOf(member.id)).toEqual({ status: "active", user_id: accepted.user.id, live_user_id: accepted.user.id });
      expect(await historyOf(member.id)).toEqual(history);
    } finally {
      held.gate.open();
      await held.pool.end();
    }
  });

  it("the last system administrator cannot leave", async () => {
    const alone = await apiCompany(server, { app, owner }, "Testbolaget Ensam AB");
    expect(await jsonOf<ProblemBody>(await calls.leaveCompany(server, alone.session, alone.id), 422)).toEqual({
      type: "about:blank",
      title: "Unprocessable Content",
      status: 422,
      detail: "Ett företag behöver minst en aktiv systemadministratör.",
      code: "last-system-administrator",
      data: { companyId: alone.id },
    });
    expect((await rowOf(alone.membership))?.status).toBe("active");
    // Beside a second one, the owner leaves.
    const admin = await newMember(server, { app, owner }, alone);
    expect((await calls.updateUser(server, alone.session, admin.id, { adminLevel: "admin" })).status).toBe(200);
    expect((await calls.leaveCompany(server, alone.session, alone.id)).status).toBe(204);
    expect((await rowOf(alone.membership))?.status).toBe("left");
  });

  it("leaves no token in an answer and no secret at rest", async () => {
    expectNoTokensFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
