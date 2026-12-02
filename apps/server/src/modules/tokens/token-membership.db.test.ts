// SPDX-License-Identifier: AGPL-3.0-only

// A token is bound to its membership (issue 12, "API tokens" 4; choice 11):
// it works while the one membership function gives that membership as its
// person's active one in its company. So it stops on the next request when
// its person is removed, leaves or is disconnected, and stays stopped when a
// new invitation lets them back: a new invitation after a removal or a leave
// makes a new membership, and a disconnect revokes the membership's tokens,
// so the same person's acceptance of the new invitation brings none back.
// A removal and a leave revoke the tokens too: the row names who did it, one
// entry in the behandlingshistorik names the same actor, and the token
// leaves the live list. The binding holds by itself where no revoke ran. A
// deactivation stops it too, and keeps it: after a reactivation it works
// again, with the same rights. An MCP client's consent is bound to its
// membership the same way, and a removal, a leave and a disconnect revoke
// it, so its tokens stay refused when the same person comes back. The
// people, the company and the clients are made up.

import type { Me } from "@nortfox/contract";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, bearer, callTool, mcpClient, postMcp, type AppPool } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { asMember } from "../../../test/memberships.ts";
import { expectNoTokensButIssuedFromSignInApps, mcpLogin, refresh } from "../../../test/oauth.ts";
import { expectNoSecretsAtRestFromSignInApps, getAs, jsonOf, signInApp, testClock, type SignInApp } from "../../../test/sign-in.ts";
import { asToken, makeApiToken } from "../../../test/tokens.ts";
import { apiCompany, calls, invite, joinWith, newMember, sessionIn, type ApiCompany, type TestMember } from "../../../test/users.ts";

describe("a token and its membership", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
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
    // The database stamps an invitation's time with its own clock, so the server's starts at the same time.
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    company = await apiCompany(server, { app, owner });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** The ids of the live tokens on the system administrator's list of the company's tokens. */
  async function listedTokens(): Promise<string[]> {
    const page = await jsonOf<{ items: { id: string }[]; nextCursor?: string }>(await getAs(server, company.session, "/v1/api-tokens?limit=500"));
    expect(page.nextCursor).toBeUndefined();
    return page.items.map((item) => item.id);
  }

  /** A new member and a token of theirs with every scope, which works and is on the live list. */
  async function memberWithToken(): Promise<{ readonly member: TestMember; readonly token: string; readonly id: string }> {
    const member = await newMember(server, { app, owner }, company);
    const made = await makeApiToken(server, await sessionIn(server, member.person, company.id));
    expect((await asToken(server, made.token, "GET", "/v1/company")).status).toBe(200);
    expect(await listedTokens()).toContain(made.id);
    return { member, token: made.token, id: made.id };
  }

  /**
   * That the token `id` is revoked, by `by`: its row names who, exactly one
   * entry api-token-revoked about it names the same actor in its history
   * row, and the system administrator's list no longer holds it.
   */
  async function expectRevokedBy(id: string, by: string): Promise<void> {
    const row = await superuser.query("SELECT revoked_at IS NOT NULL AS revoked, revoked_by FROM access.api_tokens WHERE id = $1", [id]);
    expect(row.rows).toEqual([{ revoked: true, revoked_by: by }]);
    const entries = await superuser.query(
      `SELECT h.actor_id FROM access.events AS e
       JOIN audit.history AS h ON h.table_name = 'access.events' AND h.row_id = e.id AND h.operation = 'INSERT'
       WHERE e.company_id = $1 AND e.heading = 'api-token-revoked' AND e.details ->> 'tokenId' = $2`,
      [company.id, id],
    );
    expect(entries.rows).toEqual([{ actor_id: by }]);
    expect(await listedTokens()).not.toContain(id);
  }

  /** Whether `token` names an actor on the next request: 200 for one, 401 authentication-required for none. */
  async function refused(token: string): Promise<boolean> {
    const answer = await asToken(server, token, "GET", "/v1/me");
    if (answer.status === 200) {
      return false;
    }
    expect(await jsonOf(answer, 401)).toMatchObject({ code: "authentication-required" });
    return true;
  }

  it("is refused after a removal, which revokes it, also once a new invitation is accepted", async () => {
    const { member, token, id } = await memberWithToken();
    expect((await calls.removeUser(server, company.session, member.id)).status).toBe(204);
    expect(await refused(token)).toBe(true);
    await expectRevokedBy(id, company.creator.id);
    const renewed = await joinWith(server, member.person, (await invite(server, company.session, member.person.email)).token);
    expect(renewed).not.toBe(member.id);
    expect(await refused(token)).toBe(true);
    // A new token of the new membership works.
    const next = await makeApiToken(server, await sessionIn(server, member.person, company.id));
    expect(await refused(next.token)).toBe(false);
  });

  it("is refused after leaveCompany, which revokes it, also once a new invitation is accepted", async () => {
    const { member, token, id } = await memberWithToken();
    expect((await asToken(server, token, "POST", `/v1/me/companies/${company.id}/leave`)).status).toBe(204);
    expect(await refused(token)).toBe(true);
    // The leaving person revoked it, through the token itself.
    await expectRevokedBy(id, member.person.id);
    await joinWith(server, member.person, (await invite(server, company.session, member.person.email)).token);
    expect(await refused(token)).toBe(true);
  });

  it("is refused after a disconnect, also once the same person accepts the new invitation, and the disconnect revokes it", async () => {
    const { member, token, id } = await memberWithToken();
    expect((await calls.disconnectUserIdentity(server, company.session, member.id)).status).toBe(200);
    expect(await refused(token)).toBe(true);
    await expectRevokedBy(id, company.creator.id);
    // The disconnect invites the same membership again, by a mail after the answer, and the same person accepts it.
    await server.app.afterAnswer.idle();
    const again = await joinWith(server, member.person, server.mail.invitationTokenTo(member.person.email));
    expect(again).toBe(member.id);
    expect(await refused(token)).toBe(true);
  });

  it("is refused by its binding alone when its membership ends without a revoke, also once the same person joins again", async () => {
    const { member, token, id } = await memberWithToken();
    // The membership ends past the server, so no revoke runs and the token's row stays live.
    await asMember(app, company.id, company.asOwner, "UPDATE access.memberships SET status = 'removed' WHERE id = $1", [member.id]);
    expect(await refused(token)).toBe(true);
    // The same person joins again, with a new membership: the token is bound to the old one.
    const renewed = await joinWith(server, member.person, (await invite(server, company.session, member.person.email)).token);
    expect(renewed).not.toBe(member.id);
    const live = await superuser.query("SELECT revoked_at FROM access.api_tokens WHERE id = $1", [id]);
    expect(live.rows).toEqual([{ revoked_at: null }]);
    expect(await refused(token)).toBe(true);
  });

  it("is refused after a deactivation, and works again after a reactivation, with the same rights", async () => {
    const { member, token } = await memberWithToken();
    await jsonOf(await calls.assignProgram(server, company.session, member.id, "read", { full: true }));
    const before = await jsonOf<Me>(await asToken(server, token, "GET", "/v1/me"));
    expect((await calls.updateUser(server, company.session, member.id, { active: false })).status).toBe(200);
    expect(await refused(token)).toBe(true);
    expect((await calls.updateUser(server, company.session, member.id, { active: true })).status).toBe(200);
    expect(await jsonOf<Me>(await asToken(server, token, "GET", "/v1/me"))).toEqual(before);
  });

  /** Whether the MCP access token `token` names an actor on /mcp: 200 for one, 401 for none. */
  async function mcpRefused(token: string): Promise<boolean> {
    const answer = await postMcp(server.app, "tools/list", bearer(token));
    expect([200, 401]).toContain(answer.status);
    return answer.status === 401;
  }

  /** That the consent of the MCP client `clientId` is revoked, by `by`: its row names who, and one entry consent-revoked names the same actor. */
  async function expectConsentRevokedBy(clientId: string, by: string): Promise<void> {
    const row = await superuser.query<{ id: string; revoked: boolean; revoked_by: string }>(
      `SELECT k.id, k.revoked_at IS NOT NULL AS revoked, k.revoked_by FROM access.consents AS k
       JOIN access.oauth_clients AS c ON c.id = k.oauth_client_id WHERE c.client_id = $1`,
      [clientId],
    );
    expect(row.rows).toEqual([{ id: expect.any(String) as unknown, revoked: true, revoked_by: by }]);
    const entries = await superuser.query(
      `SELECT h.actor_id FROM access.events AS e
       JOIN audit.history AS h ON h.table_name = 'access.events' AND h.row_id = e.id AND h.operation = 'INSERT'
       WHERE e.company_id = $1 AND e.heading = 'consent-revoked' AND e.details ->> 'consentId' = $2`,
      [company.id, row.rows[0]?.id],
    );
    expect(entries.rows).toEqual([{ actor_id: by }]);
  }

  it("a removal, a leave and a disconnect revoke the member's consents, so their MCP tokens stay refused when the same person comes back", async () => {
    // A removal, by the system administrator; the person joins again with a new membership.
    const removed = await newMember(server, { app, owner }, company);
    const removedLogin = await mcpLogin(server, await sessionIn(server, removed.person, company.id), company.id);
    expect(await mcpRefused(removedLogin.tokens.access_token)).toBe(false);
    expect((await calls.removeUser(server, company.session, removed.id)).status).toBe(204);
    expect(await mcpRefused(removedLogin.tokens.access_token)).toBe(true);
    await expectConsentRevokedBy(removedLogin.clientId, company.creator.id);
    await joinWith(server, removed.person, (await invite(server, company.session, removed.person.email)).token);
    expect(await mcpRefused(removedLogin.tokens.access_token)).toBe(true);
    // A leave, through the MCP token itself.
    const leaving = await newMember(server, { app, owner }, company);
    const leavingLogin = await mcpLogin(server, await sessionIn(server, leaving.person, company.id), company.id);
    const client = await mcpClient(server.app, { token: leavingLogin.tokens.access_token });
    expect(await callTool(client, "leaveCompany", { companyId: company.id, idempotencyKey: "leave-through-mcp" })).toEqual({ isError: false, structured: {} });
    await client.close();
    expect(await mcpRefused(leavingLogin.tokens.access_token)).toBe(true);
    await expectConsentRevokedBy(leavingLogin.clientId, leaving.person.id);
    // A disconnect, which invites the same membership again: the same person accepts it, and the token stays refused.
    const disconnected = await newMember(server, { app, owner }, company);
    const disconnectedLogin = await mcpLogin(server, await sessionIn(server, disconnected.person, company.id), company.id);
    expect((await calls.disconnectUserIdentity(server, company.session, disconnected.id)).status).toBe(200);
    expect(await mcpRefused(disconnectedLogin.tokens.access_token)).toBe(true);
    await expectConsentRevokedBy(disconnectedLogin.clientId, company.creator.id);
    await server.app.afterAnswer.idle();
    expect(await joinWith(server, disconnected.person, server.mail.invitationTokenTo(disconnected.person.email))).toBe(disconnected.id);
    expect(await mcpRefused(disconnectedLogin.tokens.access_token)).toBe(true);
    expect((await refresh(server, disconnectedLogin.clientId, disconnectedLogin.tokens.refresh_token ?? "")).status).toBe(400);
  });

  /** That the live token `kept` is untouched: it names its actor, its row is live, it is on the system administrator's list, and no entry api-token-revoked is about it. */
  async function expectStillLive(kept: { readonly token: string; readonly id: string }): Promise<void> {
    expect(await refused(kept.token)).toBe(false);
    const row = await superuser.query("SELECT revoked_at, revoked_by FROM access.api_tokens WHERE id = $1", [kept.id]);
    expect(row.rows).toEqual([{ revoked_at: null, revoked_by: null }]);
    expect(await listedTokens()).toContain(kept.id);
    const entries = await superuser.query("SELECT e.id FROM access.events AS e WHERE e.heading = 'api-token-revoked' AND e.details ->> 'tokenId' = $1", [kept.id]);
    expect(entries.rows).toEqual([]);
  }

  /** How a membership ends, with the member's own token at hand for a leave, and the status its answer has. */
  const ENDINGS: readonly (readonly [string, (member: TestMember, token: string) => Promise<Response>, number])[] = [
    ["a removal", (member) => calls.removeUser(server, company.session, member.id), 204],
    ["a leave", (_member, token) => asToken(server, token, "POST", `/v1/me/companies/${company.id}/leave`), 204],
    ["a disconnect", (member) => calls.disconnectUserIdentity(server, company.session, member.id), 200],
  ];

  // The revoke is limited to the membership that ends: the company's policy on the tokens checks only the company.
  it.each(ENDINGS)("%s revokes only the ending membership's tokens: the system administrator's and another member's keep working", async (_how, end, status) => {
    const admin = await makeApiToken(server, company.session);
    const other = await memberWithToken();
    const { member, token, id } = await memberWithToken();
    expect((await end(member, token)).status).toBe(status);
    expect(await refused(token)).toBe(true);
    expect(await listedTokens()).not.toContain(id);
    await expectStillLive(admin);
    await expectStillLive(other);
  });

  // The entry api-token-revoked is about the token's person; its history row names who revoked the token.
  it.each(ENDINGS.filter(([how]) => how !== "a leave"))(
    "%s by the system administrator writes the revoke's entry about the member, with the system administrator as its actor",
    async (_how, end, status) => {
      const { member, token, id } = await memberWithToken();
      expect((await end(member, token)).status).toBe(status);
      const entries = await superuser.query(
        `SELECT e.subject_id, h.actor_id FROM access.events AS e
         JOIN audit.history AS h ON h.table_name = 'access.events' AND h.row_id = e.id AND h.operation = 'INSERT'
         WHERE e.company_id = $1 AND e.heading = 'api-token-revoked' AND e.details ->> 'tokenId' = $2`,
        [company.id, id],
      );
      expect(entries.rows).toEqual([{ subject_id: member.person.id, actor_id: company.creator.id }]);
    },
  );

  it("leaves no token in an answer but those the MCP login gave, and no secret at rest", async () => {
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
