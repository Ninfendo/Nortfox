// SPDX-License-Identifier: AGPL-3.0-only

// T2 (issue 12, "API tokens" 3 and 4; OAuth for MCP clients 7). A member
// sees and revokes only their own API tokens (tokens:own) and consents
// (consents:own); a system administrator sees and revokes every token and
// every consent of the company (tokens:all, consents:all), and none of
// another company. A revoked token is refused on the next request, and so is
// every token of a revoked consent, its access tokens and its refresh
// tokens; the list holds it no more, and a second revoke finds nothing. The
// same holds through an API token with the scope tokens, which acts as its
// person. A consent is given through the person's step of the MCP login
// (modules/oauth/authorization-step.db.test.ts), and its tokens come from
// the token endpoint. An MCP access token is checked on /mcp itself, and
// with the lookup that the resolver of /mcp reads. The people, the
// companies and the clients are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, bearer, postMcp, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { expectNoTokensButIssuedFromSignInApps, liveAccessToken, logInThroughStep, oauthErrorOf, refresh, tokensOf, type StepTokens } from "../../../test/oauth.ts";
import { expectNoSecretsAtRestFromSignInApps, getAs, jsonOf, signInApp, testClock, writeAs, type SignInApp } from "../../../test/sign-in.ts";
import { asToken, makeApiToken, type MadeApiToken } from "../../../test/tokens.ts";
import { apiCompany, newMember, sessionIn, type ApiCompany } from "../../../test/users.ts";

/** A token as listApiTokens gives it. */
interface Listed {
  readonly id: string;
  readonly name: string;
  readonly scopes: readonly string[];
  readonly userId: string;
  readonly createdAt: string;
}

/** A made token as the list gives it: without the token. */
function listedOf(made: MadeApiToken): Listed {
  return { id: made.id, name: made.name, scopes: made.scopes, userId: made.userId, createdAt: made.createdAt };
}

describe("own and all API tokens", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let pool: AppPool;
  let server: SignInApp;
  let company: ApiCompany;
  let other: ApiCompany;
  let first: { readonly session: string; readonly id: string };
  let second: { readonly session: string; readonly id: string };

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    pool = appPool(db, 4);
    // The database stamps an invitation's time with its own clock, so the server's starts at the same time.
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    company = await apiCompany(server, { app, owner }, "Testbolaget Alfa AB");
    other = await apiCompany(server, { app, owner }, "Testbolaget Beta AB");
    const one = await newMember(server, { app, owner }, company);
    const two = await newMember(server, { app, owner }, company);
    first = { session: await sessionIn(server, one.person, company.id), id: one.person.id };
    second = { session: await sessionIn(server, two.person, company.id), id: two.person.id };
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  async function listed(session: string): Promise<Listed[]> {
    const page = await jsonOf<{ items: Listed[]; total: number }>(await getAs(server, session, "/v1/api-tokens"));
    expect(page.total).toBe(page.items.length);
    return page.items;
  }

  function revoke(session: string, id: string): Promise<Response> {
    return writeAs(server, session, "DELETE", `/v1/api-tokens/${id}`, undefined);
  }

  it("a member sees and revokes only their own", async () => {
    const mine = await makeApiToken(server, first.session, { name: "Min export", scopes: ["companyinformation", "tokens"] });
    const theirs = await makeApiToken(server, second.session, { name: "Deras export", scopes: ["companyinformation"] });
    expect(await listed(first.session)).toEqual([listedOf(mine)]);
    expect(await listed(second.session)).toEqual([listedOf(theirs)]);
    // Another's token is not found, the same as one that does not exist, and stays live.
    const refused = await jsonOf<ProblemBody>(await revoke(first.session, theirs.id), 422);
    expect(refused).toEqual({
      type: "about:blank",
      title: "Unprocessable Content",
      status: 422,
      detail: "Företaget har ingen giltig API-token med det id som tokenId anger och som aktören får återkalla.",
      code: "api-token-not-found",
      pointer: "/tokenId",
    });
    expect(await jsonOf<ProblemBody>(await revoke(first.session, "0b1c2d3e-4f50-4617-8899-aabbccddeeff"), 422)).toEqual(refused);
    expect((await asToken(server, theirs.token, "GET", "/v1/company")).status).toBe(200);
    // Through a token, as its person: only the person's own.
    const page = await jsonOf<{ items: Listed[] }>(await asToken(server, mine.token, "GET", "/v1/api-tokens"));
    expect(page.items).toEqual([listedOf(mine)]);
    expect(await jsonOf<ProblemBody>(await asToken(server, mine.token, "DELETE", `/v1/api-tokens/${theirs.id}`), 422)).toEqual(refused);
  });

  it("a system administrator sees and revokes all of the company's, and none of another company", async () => {
    const own = await makeApiToken(server, company.session, { name: "Ägarens export", scopes: ["tokens"] });
    const members = await makeApiToken(server, first.session, { name: "Medlemmens export", scopes: ["companyinformation"] });
    const elsewhere = await makeApiToken(server, other.session, { name: "Annat bolag", scopes: ["companyinformation"] });
    const all = await listed(company.session);
    expect(all).toEqual(expect.arrayContaining([listedOf(own), listedOf(members)]));
    expect(all.map((token) => token.id)).not.toContain(elsewhere.id);
    expect(new Set(all.map((token) => token.userId))).toEqual(new Set([company.creator.id, first.id, second.id]));
    // The list is in the order the tokens were made.
    expect(all.map((token) => token.createdAt)).toEqual(all.map((token) => token.createdAt).sort());
    expect((await revoke(company.session, members.id)).status).toBe(204);
    expect((await asToken(server, members.token, "GET", "/v1/company")).status).toBe(401);
    expect(await jsonOf<ProblemBody>(await revoke(company.session, elsewhere.id), 422)).toMatchObject({ code: "api-token-not-found" });
    expect((await asToken(server, elsewhere.token, "GET", "/v1/company")).status).toBe(200);
    // Through the owner's token too.
    const through = await makeApiToken(server, first.session, { name: "Att återkalla", scopes: ["companyinformation"] });
    expect((await jsonOf<{ items: Listed[] }>(await asToken(server, own.token, "GET", "/v1/api-tokens"))).items).toContainEqual(listedOf(through));
    expect((await asToken(server, own.token, "DELETE", `/v1/api-tokens/${through.id}`)).status).toBe(204);
    expect((await asToken(server, through.token, "GET", "/v1/company")).status).toBe(401);
  });

  it("a revoked token is refused on the next request, the list holds it no more, and a second revoke finds nothing", async () => {
    const made = await makeApiToken(server, second.session, { name: "Kortlivad", scopes: ["companyinformation"] });
    expect((await asToken(server, made.token, "GET", "/v1/company")).status).toBe(200);
    expect((await revoke(second.session, made.id)).status).toBe(204);
    expect(await jsonOf<ProblemBody>(await asToken(server, made.token, "GET", "/v1/company"), 401)).toMatchObject({ code: "authentication-required" });
    expect((await listed(second.session)).map((token) => token.id)).not.toContain(made.id);
    expect(await jsonOf<ProblemBody>(await revoke(second.session, made.id), 422)).toMatchObject({ code: "api-token-not-found" });
    // A repeat with the revoke's key gives its first answer.
    const again = await makeApiToken(server, second.session, { name: "Med nyckel", scopes: ["companyinformation"] });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      expect((await writeAs(server, second.session, "DELETE", `/v1/api-tokens/${again.id}`, undefined, { key: "revoke-once" })).status).toBe(204);
    }
  });

  it("pages the list in the order the tokens were made, with limit and cursor", async () => {
    for (const name of ["Första", "Andra", "Tredje"]) {
      await makeApiToken(server, company.session, { name, scopes: ["companyinformation"] });
    }
    const all = await listed(company.session);
    expect(all.length).toBeGreaterThan(3);
    const paged: Listed[] = [];
    let cursor: string | undefined;
    do {
      const page = await jsonOf<{ items: Listed[]; total: number; nextCursor?: string }>(
        await getAs(server, company.session, `/v1/api-tokens?limit=2${cursor === undefined ? "" : `&cursor=${encodeURIComponent(cursor)}`}`),
      );
      expect(page.total).toBe(all.length);
      expect(page.items.length).toBeLessThanOrEqual(2);
      paged.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor !== undefined);
    expect(paged).toEqual(all);
  });

  /** A consent as listConsents gives it. */
  interface ListedConsent {
    readonly id: string;
    readonly client: { readonly clientId: string; readonly clientName: string };
    readonly scopes: readonly string[];
    readonly userId: string;
    readonly approvedAt: string;
  }

  async function consentsOf(session: string): Promise<ListedConsent[]> {
    const page = await jsonOf<{ items: ListedConsent[]; total: number }>(await getAs(server, session, "/v1/consents"));
    expect(page.total).toBe(page.items.length);
    return page.items;
  }

  /** The one live consent of a login's client in the list of `session`. */
  async function consentOf(session: string, login: StepTokens): Promise<ListedConsent> {
    const [found, ...more] = (await consentsOf(session)).filter((consent) => consent.client.clientId === login.clientId);
    expect(more).toEqual([]);
    if (found === undefined) {
      throw new Error("The list holds no consent of the client.");
    }
    return found;
  }

  function revokeConsent(session: string, id: string): Promise<Response> {
    return writeAs(server, session, "DELETE", `/v1/consents/${id}`, undefined);
  }

  /** Whether a login's access token still names its person on /mcp: the lookup of the resolver of /mcp says the same. */
  async function accessWorks(login: StepTokens): Promise<boolean> {
    const answer = await postMcp(server.app, "tools/list", bearer(login.tokens.access_token));
    expect([200, 401]).toContain(answer.status);
    const works = answer.status === 200;
    expect((await liveAccessToken(app, login.tokens.access_token, server.clock.now())) !== undefined).toBe(works);
    return works;
  }

  const CONSENT_NOT_FOUND: ProblemBody = {
    type: "about:blank",
    title: "Unprocessable Content",
    status: 422,
    detail: "Företaget har inget giltigt medgivande med det id som consentId anger och som aktören får återkalla.",
    code: "consent-not-found",
    pointer: "/consentId",
  };

  it("a member sees and revokes only their own consents", async () => {
    const mine = await logInThroughStep(server, first.session, company.id, { scopes: ["companyinformation"] });
    const theirs = await logInThroughStep(server, second.session, company.id, { scopes: ["profile"] });
    const own = await consentOf(first.session, mine);
    expect(own).toEqual({
      id: expect.any(String) as unknown,
      kind: "mcp",
      client: { clientId: mine.clientId, clientName: "Testklienten" },
      scopes: ["companyinformation"],
      userId: first.id,
      approvedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) as unknown,
    });
    expect((await consentsOf(first.session)).map((consent) => consent.userId)).toEqual([first.id]);
    const others = await consentOf(second.session, theirs);
    expect((await consentsOf(first.session)).map((consent) => consent.id)).not.toContain(others.id);
    // Another's consent is not found, the same as one that does not exist, and its tokens stay live.
    expect(await jsonOf<ProblemBody>(await revokeConsent(first.session, others.id), 422)).toEqual(CONSENT_NOT_FOUND);
    expect(await jsonOf<ProblemBody>(await revokeConsent(first.session, "0b1c2d3e-4f50-4617-8899-aabbccddeeff"), 422)).toEqual(CONSENT_NOT_FOUND);
    expect(await accessWorks(theirs)).toBe(true);
    // Through an API token with the scope tokens, as its person: only the person's own.
    const token = await makeApiToken(server, first.session, { name: "Samtycken", scopes: ["tokens"] });
    const page = await jsonOf<{ items: ListedConsent[] }>(await asToken(server, token.token, "GET", "/v1/consents"));
    expect(page.items.map((consent) => consent.userId)).toEqual([first.id]);
    expect(await jsonOf<ProblemBody>(await asToken(server, token.token, "DELETE", `/v1/consents/${others.id}`), 422)).toEqual(CONSENT_NOT_FOUND);
    expect((await asToken(server, token.token, "DELETE", `/v1/consents/${own.id}`)).status).toBe(204);
    expect(await accessWorks(mine)).toBe(false);
  });

  it("a system administrator sees and revokes every consent of the company, and none of another company", async () => {
    const owners = await logInThroughStep(server, company.session, company.id);
    const members = await logInThroughStep(server, first.session, company.id);
    const elsewhere = await logInThroughStep(server, other.session, other.id);
    const all = await consentsOf(company.session);
    const clients = all.map((consent) => consent.client.clientId);
    expect(clients).toEqual(expect.arrayContaining([owners.clientId, members.clientId]));
    expect(clients).not.toContain(elsewhere.clientId);
    expect(new Set(all.map((consent) => consent.userId))).toEqual(new Set([company.creator.id, first.id, second.id]));
    // The list is in the order the consents were given.
    expect(all.map((consent) => consent.approvedAt)).toEqual(all.map((consent) => consent.approvedAt).sort());
    const membersConsent = await consentOf(company.session, members);
    expect((await revokeConsent(company.session, membersConsent.id)).status).toBe(204);
    expect(await accessWorks(members)).toBe(false);
    // Another company's consent is not found, and its tokens stay live.
    const othersConsent = await consentOf(other.session, elsewhere);
    expect(await jsonOf<ProblemBody>(await revokeConsent(company.session, othersConsent.id), 422)).toEqual(CONSENT_NOT_FOUND);
    expect(await accessWorks(elsewhere)).toBe(true);
    // Through the owner's API token too.
    const through = await logInThroughStep(server, second.session, company.id);
    const ownersToken = await makeApiToken(server, company.session, { name: "Administrera samtycken", scopes: ["tokens"] });
    const throughConsent = await consentOf(second.session, through);
    expect((await jsonOf<{ items: ListedConsent[] }>(await asToken(server, ownersToken.token, "GET", "/v1/consents"))).items).toContainEqual(throughConsent);
    expect((await asToken(server, ownersToken.token, "DELETE", `/v1/consents/${throughConsent.id}`)).status).toBe(204);
    expect(await accessWorks(through)).toBe(false);
    expect(await accessWorks(owners)).toBe(true);
  });

  it("a revoked consent stops every token it gave on the next request, the list holds it no more, and a second revoke finds nothing", async () => {
    const login = await logInThroughStep(server, second.session, company.id);
    // A refresh gives a second access token and a new refresh token of the same consent.
    const refreshed = await tokensOf(await refresh(server, login.clientId, login.tokens.refresh_token ?? ""));
    expect(await liveAccessToken(app, refreshed.access_token, server.clock.now())).toBeDefined();
    const consent = await consentOf(second.session, login);
    expect((await revokeConsent(second.session, consent.id)).status).toBe(204);
    expect(await accessWorks(login)).toBe(false);
    expect(await liveAccessToken(app, refreshed.access_token, server.clock.now())).toBeUndefined();
    expect((await oauthErrorOf(await refresh(server, login.clientId, refreshed.refresh_token ?? ""))).error).toBe("invalid_grant");
    expect((await consentsOf(second.session)).map((each) => each.id)).not.toContain(consent.id);
    expect(await jsonOf<ProblemBody>(await revokeConsent(second.session, consent.id), 422)).toEqual(CONSENT_NOT_FOUND);
    // A repeat with the revoke's key gives its first answer.
    const again = await consentOf(second.session, await logInThroughStep(server, second.session, company.id));
    for (let attempt = 0; attempt < 2; attempt += 1) {
      expect((await writeAs(server, second.session, "DELETE", `/v1/consents/${again.id}`, undefined, { key: "revoke-consent-once" })).status).toBe(204);
    }
  });

  it("pages the consents in the order they were given, with limit and cursor", async () => {
    for (let made = 0; made < 3; made += 1) {
      await logInThroughStep(server, company.session, company.id);
    }
    const all = await consentsOf(company.session);
    expect(all.length).toBeGreaterThan(3);
    const paged: ListedConsent[] = [];
    let cursor: string | undefined;
    do {
      const page = await jsonOf<{ items: ListedConsent[]; total: number; nextCursor?: string }>(
        await getAs(server, company.session, `/v1/consents?limit=2${cursor === undefined ? "" : `&cursor=${encodeURIComponent(cursor)}`}`),
      );
      expect(page.total).toBe(all.length);
      expect(page.items.length).toBeLessThanOrEqual(2);
      paged.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor !== undefined);
    expect(paged).toEqual(all);
  });

  it("leaves no token in an answer but those the MCP login gave, and no secret at rest", async () => {
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
