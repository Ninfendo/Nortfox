// SPDX-License-Identifier: AGPL-3.0-only

// getMe's two fields of a browser session (I23; 2g's needs 1 and 5): the new
// personal e-mail address that waits for its code, as updateMe answers it,
// while it waits; and the accounts of OIDC providers linked to the NortFox
// ID, each with its provider's id, name and kind from the install's
// providers file, its label and when it was made, by provider. A link of a
// provider that the file no longer names has its id as its name and the kind
// oidc. An API token on /v1 and an MCP token through its tool get neither,
// as they get no personnummer and no mobile number. The people and the
// accounts are made up.

import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, callTool, mcpClient, type AppPool } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { TENANTS, TestIdentityProvider, type IdpProvider } from "../../../test/identity-provider.ts";
import { expectNoTokensButIssuedFromSignInApps, mcpLogin } from "../../../test/oauth.ts";
import { linkAccount, readAs } from "../../../test/oidc.ts";
import { profile, verification } from "../../../test/profile.ts";
import { asToken, makeApiToken } from "../../../test/tokens.ts";
import { apiCompany } from "../../../test/users.ts";
import { MINUTE, TEST_ORIGIN, addSignInIdentity, expectNoSecretsAtRestFromSignInApps, jsonOf, signIn, signInApp, testClock, type SignInApp, type TestIdentity } from "../../../test/sign-in.ts";

interface MeAnswer {
  readonly emailChange?: { readonly email: string; readonly expiresAt: string };
  readonly oidcLinks?: readonly { readonly provider: string; readonly name: string; readonly kind: string; readonly accountLabel: string; readonly linkedAt: string }[];
}

describe("getMe", () => {
  let db: TestDatabase;
  let owner: Client;
  let app: Client;
  let superuser: Client;
  let pool: AppPool;
  let idp: TestIdentityProvider;
  let server: SignInApp;
  const people: TestIdentity[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    owner = await db.connect("owner");
    app = await db.connect("app");
    superuser = await db.admin();
    pool = appPool(db, 4);
    idp = await TestIdentityProvider.start(TEST_ORIGIN);
    // The database stamps some rows with its own clock, so the server's starts at the same time.
    server = signInApp(pool.database, { clock: testClock(new Date()), options: { oidc: idp.providers() } });
  });

  afterAll(async () => {
    await idp.close();
    await pool.pool.end();
    await db.close();
  });

  async function signedIn(): Promise<{ readonly person: TestIdentity; readonly session: string }> {
    const person = await addSignInIdentity(owner);
    people.push(person);
    server.clock.advance(MINUTE);
    return { person, session: (await signIn(server, person)).session };
  }

  async function me(session: string, target: SignInApp = server): Promise<MeAnswer> {
    return jsonOf<MeAnswer>(await readAs(target, session, "/v1/me"));
  }

  /** Links a new account of `provider` to the person of `session`, with the label `email`: the time the link was made, as the database keeps it. */
  async function link(person: TestIdentity, session: string, provider: IdpProvider, email: string): Promise<string> {
    const id = idp.addAccount(provider, { id: `account-${randomUUID()}`, email, ...(provider === "microsoft" ? { tenant: TENANTS.first } : {}) }).id;
    await linkAccount(server, idp, session, provider, id, person.password);
    const found = await superuser.query<{ linked_at: Date }>("SELECT linked_at FROM access.oidc_links WHERE identity_id = $1 AND provider = $2", [person.id, provider]);
    return String(found.rows[0]?.linked_at.toISOString());
  }

  it("getMe gives the waiting e-mail change while it waits, and none after", async () => {
    const { person, session } = await signedIn();
    expect(await me(session)).not.toHaveProperty("emailChange");
    // While a change waits, getMe gives it as updateMe answered it.
    const opened = await jsonOf<MeAnswer>(await profile.updateMe(server, session, { email: "vantar.forsta@example.com", ...verification(person.password) }));
    expect(opened.emailChange?.email).toBe("vantar.forsta@example.com");
    expect((await me(session)).emailChange).toEqual(opened.emailChange);
    // A new change takes its place.
    server.clock.advance(MINUTE);
    const replaced = await jsonOf<MeAnswer>(await profile.updateMe(server, session, { email: "vantar.andra@example.com", ...verification(person.password) }));
    expect((await me(session)).emailChange).toEqual(replaced.emailChange);
    expect(replaced.emailChange?.email).toBe("vantar.andra@example.com");
    // Confirmed, it waits no more.
    const code = server.mail.emailCodeTo("vantar.andra@example.com");
    expect((await profile.confirmPersonalEmail(server, session, code)).status).toBe(200);
    expect(await me(session)).not.toHaveProperty("emailChange");
    // Past its 20 minutes, none waits either.
    await jsonOf(await profile.updateMe(server, session, { email: "vantar.tredje@example.com", ...verification(person.password) }));
    expect((await me(session)).emailChange?.email).toBe("vantar.tredje@example.com");
    server.clock.advance(20 * MINUTE);
    expect(await me(session)).not.toHaveProperty("emailChange");
  });

  it("getMe gives each OIDC link with its provider, name, kind, label and time", async () => {
    const { person, session } = await signedIn();
    // No link: an empty list.
    expect((await me(session)).oidcLinks).toEqual([]);
    const own = await link(person, session, "test-idp", "eget@example.org");
    const google = await link(person, session, "google", "google@example.org");
    const microsoft = await link(person, session, "microsoft", "microsoft@example.org");
    const apple = await link(person, session, "apple", "apple@example.org");
    expect((await me(session)).oidcLinks).toEqual([
      { provider: "apple", name: "Apple", kind: "apple", accountLabel: "apple@example.org", linkedAt: apple },
      { provider: "google", name: "Google", kind: "google", accountLabel: "google@example.org", linkedAt: google },
      { provider: "microsoft", name: "Microsoft", kind: "microsoft", accountLabel: "microsoft@example.org", linkedAt: microsoft },
      { provider: "test-idp", name: "Test Identity", kind: "oidc", accountLabel: "eget@example.org", linkedAt: own },
    ]);
  });

  it("gives a link whose provider the file no longer names its id as the name and the kind oidc", async () => {
    const { person, session } = await signedIn();
    const linkedAt = await link(person, session, "plain-idp", "kvar@example.org");
    const without = signInApp(pool.database, { clock: server.clock, options: { oidc: idp.providers(idp.entries().filter((entry) => entry.kind !== "oidc" || entry.id !== "plain-idp")) } });
    expect((await me(session, without)).oidcLinks).toEqual([{ provider: "plain-idp", name: "plain-idp", kind: "oidc", accountLabel: "kvar@example.org", linkedAt }]);
  });

  it("an API token and an MCP token get neither field", async () => {
    const company = await apiCompany(server, { app, owner });
    people.push(company.creator);
    await link(company.creator, company.session, "test-idp", "token.ingen@example.org");
    await jsonOf(await profile.updateMe(server, company.session, { email: "token.vantar@example.com", ...verification(company.creator.password) }));
    const bySession = await me(company.session);
    expect(bySession.emailChange?.email).toBe("token.vantar@example.com");
    expect(bySession.oidcLinks).toHaveLength(1);
    const { token } = await makeApiToken(server, company.session, { scopes: ["profile"] });
    const byToken = await jsonOf(await asToken(server, token, "GET", "/v1/me"));
    const { tokens } = await mcpLogin(server, company.session, company.id, ["profile"]);
    const client = await mcpClient(server.app, { token: tokens.access_token });
    const byMcp = await callTool(client, "getMe");
    await client.close();
    for (const answer of [byToken, byMcp.structured as Record<string, unknown>]) {
      expect(answer).not.toHaveProperty("emailChange");
      expect(answer).not.toHaveProperty("oidcLinks");
      expect(JSON.stringify(answer)).not.toContain("token.vantar@example.com");
      expect(JSON.stringify(answer)).not.toContain("token.ingen@example.org");
    }
  });

  it("leaves no token in an answer or a report, and no secret in clear in the database", async () => {
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db, { passwords: people.map((person) => person.password) });
  });
});
