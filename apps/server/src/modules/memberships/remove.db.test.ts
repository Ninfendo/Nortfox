// SPDX-License-Identifier: AGPL-3.0-only

// M8 (issue 12, "Users in a company" 5; What the law requires: a removed
// member stays the actor on every entry). "Ta bort användaren" needs a
// system administrator and never works on yourself. The member's row stays,
// with the status removed, and their session, API token and MCP token are
// refused on the next request, also after they accept a new invitation,
// which makes a new membership: the removal revokes the token and the MCP
// client's consent, and a new token of the new membership works. It revokes
// no other member's token. The removed member's work contacts are erased,
// and an invited member's removal stops the link of their invitation. Each
// member is invited with inviteUser and accepts with acceptInvitation.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, bearer, callTool, mcpClient, postMcp, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { expectNoTokensButIssuedFromSignInApps, mcpLogin } from "../../../test/oauth.ts";
import {
  expectNoSecretsAtRestFromSignInApps,
  getAs,
  jsonOf,
  signInApp,
  testClock,
  writeAs,
  type SignInApp,
} from "../../../test/sign-in.ts";
import { asToken, makeApiToken } from "../../../test/tokens.ts";
import { apiCompany, calls, invite, joinWith, newMember, sessionIn, type ApiCompany } from "../../../test/users.ts";

describe("removing a member", () => {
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

  async function statusOf(id: string): Promise<{ status: string; user_id: string | null; live_user_id: string | null } | undefined> {
    return (await superuser.query<{ status: string; user_id: string | null; live_user_id: string | null }>("SELECT status, user_id, live_user_id FROM access.memberships WHERE id = $1", [id]))
      .rows[0];
  }

  it("needs a system administrator", async () => {
    const target = await newMember(server, { app, owner }, company);
    const programAdmin = await newMember(server, { app, owner }, company);
    await calls.updateUser(server, company.session, programAdmin.id, { programsAdministered: [{ program: "bookkeeping" }] });
    const plain = await newMember(server, { app, owner }, company);
    for (const actor of [programAdmin, plain]) {
      const session = await sessionIn(server, actor.person, company.id);
      expect(await jsonOf<ProblemBody>(await calls.removeUser(server, session, target.id), 403)).toMatchObject({ code: "permission-missing", permission: "users:admin" });
    }
    expect((await statusOf(target.id))?.status).toBe("active");
    // A member made system administrator removes from their next choice of the company.
    const admin = await newMember(server, { app, owner }, company);
    await calls.updateUser(server, company.session, admin.id, { adminLevel: "admin" });
    expect((await calls.removeUser(server, await sessionIn(server, admin.person, company.id), target.id)).status).toBe(204);
    expect((await statusOf(target.id))?.status).toBe("removed");
  });

  it("never works on yourself", async () => {
    const problem = await jsonOf<ProblemBody>(await calls.removeUser(server, company.session, company.membership), 422);
    expect(problem).toEqual({
      type: "about:blank",
      title: "Unprocessable Content",
      status: 422,
      detail: "En systemadministratör kan inte ta bort sig själv.",
      code: "cannot-remove-yourself",
      pointer: "/memberId",
    });
    // Not even beside another system administrator.
    const admin = await newMember(server, { app, owner }, company);
    await calls.updateUser(server, company.session, admin.id, { adminLevel: "admin" });
    const session = await sessionIn(server, admin.person, company.id);
    expect(await jsonOf<ProblemBody>(await calls.removeUser(server, session, admin.id), 422)).toMatchObject({ code: "cannot-remove-yourself" });
    expect((await statusOf(admin.id))?.status).toBe("active");
    expect((await statusOf(company.membership))?.status).toBe("active");
  });

  it("the row stays with status removed, its work contacts are erased, and no user operation finds it", async () => {
    const target = await newMember(server, { app, owner }, company);
    await calls.updateUser(server, company.session, target.id, { workEmail: "hedda.arbete@example.com", workPhone: "070-174 06 12" });
    await calls.assignProgram(server, company.session, target.id, "read");
    expect((await calls.removeUser(server, company.session, target.id)).status).toBe(204);
    expect(await statusOf(target.id)).toEqual({ status: "removed", user_id: target.person.id, live_user_id: null });
    const contacts = await superuser.query("SELECT 1 FROM access.membership_contacts WHERE membership_id = $1", [target.id]);
    expect(contacts.rows).toEqual([]);
    expect(await jsonOf<ProblemBody>(await calls.getUser(server, company.session, target.id), 422)).toMatchObject({ code: "user-not-found" });
    expect(await jsonOf<ProblemBody>(await calls.removeUser(server, company.session, target.id), 422)).toMatchObject({ code: "user-not-found", pointer: "/memberId" });
    const listed = await jsonOf<{ items: { id: string }[] }>(await calls.listUsers(server, company.session));
    expect(listed.items.map((item) => item.id)).not.toContain(target.id);
    // The removal is in the behandlingshistorik, with its actor.
    const history = await superuser.query<{ status: string; actor_id: string }>(
      `SELECT new_values->>'status' AS status, actor_id FROM audit.history WHERE table_name = 'access.memberships' AND row_id = $1 AND operation = 'UPDATE' ORDER BY id DESC LIMIT 1`,
      [target.id],
    );
    expect(history.rows).toEqual([{ status: "removed", actor_id: company.creator.id }]);
    // A repeat with the same key gives the first answer.
    const again = await newMember(server, { app, owner }, company);
    const key = "remove-again-once";
    expect((await calls.removeUser(server, company.session, again.id, key)).status).toBe(204);
    expect((await calls.removeUser(server, company.session, again.id, key)).status).toBe(204);
  });

  it("removes an invited member, and the link of their invitation stops", async () => {
    const invited = await invite(server, company.session, "ingrid.ny@example.com", "Ingrid Ny");
    expect((await calls.getInvitation(server, invited.token)).status).toBe(200);
    expect((await calls.removeUser(server, company.session, invited.id)).status).toBe(204);
    expect((await statusOf(invited.id))?.status).toBe("removed");
    expect(await jsonOf<ProblemBody>(await calls.getInvitation(server, invited.token), 422)).toMatchObject({ code: "invitation-link-invalid" });
    const accept = await calls.acceptInvitation(server, invited.token, { newIdentity: { firstName: "Ingrid", lastName: "Ny", password: "ingrids-lösenord" } });
    expect(await jsonOf<ProblemBody>(accept, 422)).toMatchObject({ code: "invitation-link-invalid" });
    const stopped = await superuser.query<{ stopped: boolean }>("SELECT i.superseded_at IS NOT NULL AS stopped FROM access.invitations AS i WHERE i.membership_id = $1", [invited.id]);
    expect(stopped.rows).toEqual([{ stopped: true }]);
  });

  it("their session, API token and MCP token are refused on the next request, also after a new invitation is accepted", async () => {
    const target = await newMember(server, { app, owner }, company);
    const session = await sessionIn(server, target.person, company.id);
    const { token } = await makeApiToken(server, session);
    const { tokens } = await mcpLogin(server, session, company.id);
    expect((await getAs(server, session, "/v1/company")).status).toBe(200);
    expect((await asToken(server, token, "GET", "/v1/company")).status).toBe(200);
    expect((await postMcp(server.app, "tools/list", bearer(tokens.access_token))).status).toBe(200);
    expect((await calls.removeUser(server, company.session, target.id)).status).toBe(204);
    expect((await getAs(server, session, "/v1/company")).status).toBe(401);
    expect((await asToken(server, token, "GET", "/v1/company")).status).toBe(401);
    expect((await postMcp(server.app, "tools/list", bearer(tokens.access_token))).status).toBe(401);
    // Invited again, and accepted: a new membership, active, and the old one stays removed.
    const renewed = await joinWith(server, target.person, (await invite(server, company.session, target.person.email)).token);
    expect(renewed).not.toBe(target.id);
    expect(await statusOf(renewed)).toEqual({ status: "active", user_id: target.person.id, live_user_id: target.person.id });
    expect((await statusOf(target.id))?.status).toBe("removed");
    expect((await getAs(server, session, "/v1/company")).status).toBe(401);
    expect((await writeAs(server, session, "PATCH", `/v1/me/companies/${company.id}`, { idleTimeout: 30 })).status).toBe(401);
    expect((await asToken(server, token, "GET", "/v1/company")).status).toBe(401);
    expect((await asToken(server, token, "PATCH", `/v1/me/companies/${company.id}`, { body: { idleTimeout: 30 } })).status).toBe(401);
    expect((await postMcp(server.app, "tools/list", bearer(tokens.access_token))).status).toBe(401);
    // The removal revoked the token and the consent.
    const revoked = await superuser.query<{ revoked: boolean }>(
      `SELECT revoked_at IS NOT NULL AS revoked FROM access.api_tokens WHERE membership_id = $1
       UNION ALL SELECT revoked_at IS NOT NULL FROM access.consents WHERE membership_id = $1`,
      [target.id],
    );
    expect(revoked.rows).toEqual([{ revoked: true }, { revoked: true }]);
    // A new session works with the new membership, and so do a new API token and a new MCP client's token.
    const next = await sessionIn(server, target.person, company.id);
    const me = await jsonOf<{ membership: { id: string; status: string } }>(await getAs(server, next, "/v1/me"));
    expect(me.membership).toMatchObject({ id: renewed, status: "active" });
    expect((await asToken(server, (await makeApiToken(server, next)).token, "GET", "/v1/me")).status).toBe(200);
    const client = await mcpClient(server.app, { token: (await mcpLogin(server, next, company.id)).tokens.access_token });
    expect(await callTool(client, "getMe")).toMatchObject({ isError: false, structured: { membership: { id: renewed } } });
    await client.close();
  });

  it("revokes the removed member's API token alone: the system administrator's and another member's keep working, and stay on the list", async () => {
    const target = await newMember(server, { app, owner }, company);
    const other = await newMember(server, { app, owner }, company);
    const removed = await makeApiToken(server, await sessionIn(server, target.person, company.id));
    const kept = [await makeApiToken(server, company.session), await makeApiToken(server, await sessionIn(server, other.person, company.id))];
    expect((await calls.removeUser(server, company.session, target.id)).status).toBe(204);
    expect((await asToken(server, removed.token, "GET", "/v1/company")).status).toBe(401);
    const listed = (await jsonOf<{ items: { id: string }[] }>(await getAs(server, company.session, "/v1/api-tokens?limit=500"))).items.map((item) => item.id);
    expect(listed).not.toContain(removed.id);
    for (const token of kept) {
      expect((await asToken(server, token.token, "GET", "/v1/company")).status).toBe(200);
      expect(listed).toContain(token.id);
    }
    // The rows of the two stay live, and no entry api-token-revoked is about either.
    const ids = kept.map((token) => token.id);
    const live = await superuser.query("SELECT count(*)::int AS live FROM access.api_tokens WHERE id = ANY ($1::uuid[]) AND revoked_at IS NULL AND revoked_by IS NULL", [ids]);
    expect(live.rows).toEqual([{ live: 2 }]);
    const entries = await superuser.query("SELECT e.id FROM access.events AS e WHERE e.heading = 'api-token-revoked' AND e.details ->> 'tokenId' = ANY ($1::text[])", [ids]);
    expect(entries.rows).toEqual([]);
  });

  it("leaves no token in an answer but those the MCP login gave, and no secret at rest", async () => {
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
