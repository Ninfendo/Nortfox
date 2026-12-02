// SPDX-License-Identifier: AGPL-3.0-only

// T6 (issue 12, "Done when", Tokens and MCP clients; OAuth for MCP clients
// 4, open point 9): an MCP access token is refused after 1 hour. A refresh
// gives a new refresh token, and the old one is then refused. A refresh
// token older than 45 days is refused. Use extends nothing: each refresh
// token lasts 45 days from its own issue. A refresh token works once: one
// that comes back after its use revokes its whole grant family, the newest
// access token included (OAuth 2.1, 4.3.1; RFC 9700, 4.14.2), answers
// invalid_grant, and writes the event in the person's Kontoaktivitet. Of two
// refreshes at once with one token, one wins, and the other is that reuse. A
// refresh token sent with another client's client_id gets invalid_grant, and
// changes nothing. A refresh may narrow the new access token's scopes,
// never widen them, and the new refresh token keeps the old one's scopes.
//
// The access token's refusal is read on /mcp itself, and as the resolver of
// /mcp reads it, with the server's clock. The tests move the server's clock
// forwards only.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, appPoolHolding, bearer, postMcp, untilAtGate, type AppPool } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { aCompany, type Company } from "../../../test/memberships.ts";
import {
  expectNoTokensButIssued,
  expectNoTokensButIssuedFromSignInApps,
  liveAccessToken,
  logInOverHttp,
  oauthErrorOf,
  refresh,
  registerOverHttp,
  tokensOf,
  type Approver,
  type HttpLogin,
} from "../../../test/oauth.ts";
import { DAY, HOUR, MINUTE, expectNoSecretsAtRestFromSignInApps, signInApp, testClock, untilSomeoneWaitsForLock, type SignInApp } from "../../../test/sign-in.ts";
import { tokenHash } from "../../auth/tokens.ts";

/** An event of a person's Kontoaktivitet, as the superuser reads it. */
interface AccountEventRow {
  readonly kind: string;
  readonly details: Record<string, string>;
}

describe("the lifetimes of an MCP client's tokens", () => {
  let db: TestDatabase;
  let app: Client;
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let alfa: Company;
  let approver: Approver;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    superuser = await db.admin();
    pool = appPool(db, 6);
    server = signInApp(pool.database, { clock: testClock(), mail: "none" });
    alfa = await aCompany(app, "Testbolaget Alfa AB");
    approver = { company: alfa.id, membership: alfa.membership, who: alfa.asOwner };
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  function logIn(): Promise<HttpLogin> {
    return logInOverHttp(server, app, approver);
  }

  async function reuses(): Promise<AccountEventRow[]> {
    const found = await superuser.query<AccountEventRow>(
      "SELECT kind, details FROM access.account_events WHERE identity_id = $1 AND kind = 'refresh-token-reused' ORDER BY at, id",
      [alfa.owner],
    );
    return found.rows;
  }

  /** Whether a refresh token is still live, read as the superuser: not used, not revoked, and before its end at the server's time. */
  async function refreshIsLive(token: string): Promise<boolean> {
    const found = await superuser.query("SELECT 1 FROM access.oauth_refresh_tokens WHERE token_hash = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > $2", [
      tokenHash(token),
      server.clock.now(),
    ]);
    return found.rows.length === 1;
  }

  /** The status of /mcp's answer to a list of the tools with the access token `token`: 200, or 401 when it names no actor. */
  async function onMcp(token: string): Promise<number> {
    return (await postMcp(server.app, "tools/list", bearer(token))).status;
  }

  it("refuses an access token after 1 hour, and not before", async () => {
    const { tokens } = await logIn();
    expect(tokens.expires_in).toBe(3600);
    server.clock.advance(HOUR - 1);
    expect(await liveAccessToken(app, tokens.access_token, server.clock.now())).toBeDefined();
    expect(await onMcp(tokens.access_token)).toBe(200);
    server.clock.advance(1);
    expect(await liveAccessToken(app, tokens.access_token, server.clock.now())).toBeUndefined();
    expect(await onMcp(tokens.access_token)).toBe(401);
  });

  it("gives a new access token and a new refresh token at a refresh, and refuses the old refresh token from then on", async () => {
    const { clientId, tokens } = await logIn();
    server.clock.advance(30 * MINUTE);
    const renewed = await tokensOf(await refresh(server, clientId, tokens.refresh_token ?? ""));
    expect(renewed).toEqual({
      access_token: expect.stringMatching(/^nfo_[A-Za-z0-9_-]{43}$/) as unknown,
      token_type: "Bearer",
      expires_in: 3600,
      refresh_token: expect.stringMatching(/^nfr_[A-Za-z0-9_-]{43}$/) as unknown,
      scope: "companyinformation profile",
    });
    expect(renewed.access_token).not.toBe(tokens.access_token);
    expect(renewed.refresh_token).not.toBe(tokens.refresh_token);
    expect(await liveAccessToken(app, renewed.access_token, server.clock.now())).toBeDefined();
    expect(await refreshIsLive(tokens.refresh_token ?? "")).toBe(false);
    expect(await refreshIsLive(renewed.refresh_token ?? "")).toBe(true);
  });

  it("revokes the whole family when a used refresh token comes back, the newest access token included, and writes it in Kontoaktivitet", async () => {
    const { clientId, tokens } = await logIn();
    const second = await tokensOf(await refresh(server, clientId, tokens.refresh_token ?? ""));
    const third = await tokensOf(await refresh(server, clientId, second.refresh_token ?? ""));
    const before = (await reuses()).length;
    expect(await oauthErrorOf(await refresh(server, clientId, tokens.refresh_token ?? ""))).toEqual({
      error: "invalid_grant",
      error_description: expect.any(String) as unknown,
    });
    const now = server.clock.now();
    for (const access of [tokens.access_token, second.access_token, third.access_token]) {
      expect(await liveAccessToken(app, access, now)).toBeUndefined();
      expect(await onMcp(access)).toBe(401);
    }
    expect(await refreshIsLive(third.refresh_token ?? "")).toBe(false);
    expect(await oauthErrorOf(await refresh(server, clientId, third.refresh_token ?? ""))).toMatchObject({ error: "invalid_grant" });
    const events = await reuses();
    expect(events.slice(before)).toEqual([
      { kind: "refresh-token-reused", details: { clientId, clientName: "Testklienten" } },
      { kind: "refresh-token-reused", details: { clientId, clientName: "Testklienten" } },
    ]);
  });

  it("leaves the person's other families as they are", async () => {
    const first = await logIn();
    const other = await logIn();
    await tokensOf(await refresh(server, first.clientId, first.tokens.refresh_token ?? ""));
    expect((await refresh(server, first.clientId, first.tokens.refresh_token ?? "")).status).toBe(400);
    expect(await liveAccessToken(app, first.tokens.access_token, server.clock.now())).toBeUndefined();
    expect(await liveAccessToken(app, other.tokens.access_token, server.clock.now())).toBeDefined();
    expect(await refreshIsLive(other.tokens.refresh_token ?? "")).toBe(true);
  });

  it("of two refreshes at once with one token, lets one win, and the other's reuse revokes the family and writes Kontoaktivitet", async () => {
    const { clientId, tokens } = await logIn();
    // The first refresh waits before its commit, with the token's row locked; the second then waits for that lock.
    const held = appPoolHolding(db, 4, /^COMMIT$/);
    const racer = signInApp(held.database, { clock: testClock(server.clock.now()), mail: "none" });
    try {
      const before = (await reuses()).length;
      const first = refresh(racer, clientId, tokens.refresh_token ?? "");
      await untilAtGate(held.gate, first);
      const second = refresh(server, clientId, tokens.refresh_token ?? "");
      await untilSomeoneWaitsForLock(superuser);
      held.gate.open();
      const [won, lost] = await Promise.all([first, second]);
      const renewed = await tokensOf(won);
      expect(await oauthErrorOf(lost)).toMatchObject({ error: "invalid_grant" });
      expect(await liveAccessToken(app, renewed.access_token, server.clock.now())).toBeUndefined();
      expect(await liveAccessToken(app, tokens.access_token, server.clock.now())).toBeUndefined();
      expect(await refreshIsLive(renewed.refresh_token ?? "")).toBe(false);
      expect((await reuses()).length).toBe(before + 1);
      expectNoTokensButIssued(racer);
    } finally {
      await held.pool.end();
    }
  });

  it("refuses a refresh token sent with another client's client_id, and that changes nothing", async () => {
    const { clientId, tokens } = await logIn();
    const other = await registerOverHttp(server);
    const before = (await reuses()).length;
    expect(await oauthErrorOf(await refresh(server, other, tokens.refresh_token ?? ""))).toMatchObject({ error: "invalid_grant" });
    expect(await refreshIsLive(tokens.refresh_token ?? "")).toBe(true);
    expect(await liveAccessToken(app, tokens.access_token, server.clock.now())).toBeDefined();
    expect((await reuses()).length).toBe(before);
    expect((await refresh(server, clientId, tokens.refresh_token ?? "")).status).toBe(200);
  });

  it("refuses a refresh token 45 days after its issue, and not before", async () => {
    const early = await logIn();
    server.clock.advance(45 * DAY - 1);
    expect((await refresh(server, early.clientId, early.tokens.refresh_token ?? "")).status).toBe(200);
    const late = await logIn();
    server.clock.advance(45 * DAY);
    expect(await oauthErrorOf(await refresh(server, late.clientId, late.tokens.refresh_token ?? ""))).toMatchObject({ error: "invalid_grant" });
  });

  it("gives each new refresh token 45 days from its own issue, so use extends nothing past them", async () => {
    const { clientId, tokens } = await logIn();
    server.clock.advance(44 * DAY);
    const renewed = await tokensOf(await refresh(server, clientId, tokens.refresh_token ?? ""));
    server.clock.advance(45 * DAY - 1);
    const again = await tokensOf(await refresh(server, clientId, renewed.refresh_token ?? ""));
    server.clock.advance(45 * DAY);
    expect(await oauthErrorOf(await refresh(server, clientId, again.refresh_token ?? ""))).toMatchObject({ error: "invalid_grant" });
  });

  it("may narrow the new access token's scopes at a refresh, never widen them, and refuses a scope it does not know", async () => {
    const { clientId, tokens } = await logIn();
    expect(await oauthErrorOf(await refresh(server, clientId, tokens.refresh_token ?? "", { scope: "companyinformation users" }))).toMatchObject({ error: "invalid_scope" });
    expect(await oauthErrorOf(await refresh(server, clientId, tokens.refresh_token ?? "", { scope: "companyinformation offline_access" }))).toMatchObject({
      error: "invalid_scope",
    });
    expect(await refreshIsLive(tokens.refresh_token ?? "")).toBe(true);
    const narrowed = await tokensOf(await refresh(server, clientId, tokens.refresh_token ?? "", { scope: "profile" }));
    expect(narrowed.scope).toBe("profile");
    expect((await liveAccessToken(app, narrowed.access_token, server.clock.now()))?.scopes).toEqual(["profile"]);
    // The new refresh token keeps the scopes of the one it replaced (RFC 6749,
    // section 6; OAuth 2.1, 4.3.3), so the client gets the rest of its grant back.
    const other = await tokensOf(await refresh(server, clientId, narrowed.refresh_token ?? "", { scope: "companyinformation" }));
    expect(other.scope).toBe("companyinformation");
    const full = await tokensOf(await refresh(server, clientId, other.refresh_token ?? ""));
    expect(full.scope).toBe("companyinformation profile");
    expect((await liveAccessToken(app, full.access_token, server.clock.now()))?.scopes).toEqual(["companyinformation", "profile"]);
    expect(await oauthErrorOf(await refresh(server, clientId, full.refresh_token ?? "", { scope: "companyinformation users" }))).toMatchObject({ error: "invalid_scope" });
  });

  it("writes the address of a reuse in Kontoaktivitet when the server knows it", async () => {
    const { clientId, tokens } = await logIn();
    await tokensOf(await refresh(server, clientId, tokens.refresh_token ?? ""));
    const form = new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens.refresh_token ?? "", client_id: clientId });
    const response = await server.send(
      "/v1/oauth/token",
      { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form.toString() },
      { incoming: { socket: { remoteAddress: "::ffff:192.0.2.44" } } },
    );
    expect(await oauthErrorOf(response)).toMatchObject({ error: "invalid_grant" });
    expect((await reuses()).at(-1)).toEqual({ kind: "refresh-token-reused", details: { clientId, clientName: "Testklienten", ipAddress: "192.0.2.44" } });
  });

  it("refuses a client_id that names no client with 400 invalid_client and no challenge, and that changes nothing", async () => {
    const { clientId, tokens } = await logIn();
    for (const id of ["nfk_AAAAAAAAAAAAAAAAAAAAAA", "Testklienten"]) {
      const answer = await refresh(server, id, tokens.refresh_token ?? "");
      expect(answer.headers.get("www-authenticate"), id).toBeNull();
      expect(await oauthErrorOf(answer), id).toMatchObject({ error: "invalid_client" });
    }
    expect((await refresh(server, clientId, tokens.refresh_token ?? "")).status).toBe(200);
  });

  it("refuses a refresh token that is not one, and a request without one", async () => {
    const { clientId } = await logIn();
    for (const token of ["nfr_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "nfo_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "token"]) {
      expect(await oauthErrorOf(await refresh(server, clientId, token)), token).toMatchObject({ error: "invalid_grant" });
    }
    expect(await oauthErrorOf(await refresh(server, clientId, ""))).toMatchObject({ error: "invalid_request" });
  });

  it("leaves no token and no secret where it does not belong", async () => {
    expectNoTokensButIssuedFromSignInApps();
    expect(server.reports).toEqual([]);
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
