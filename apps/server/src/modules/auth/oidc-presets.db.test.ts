// SPDX-License-Identifier: AGPL-3.0-only

// Google, Microsoft and Apple sign-in (I19 to I21 and I24; plan 2.17; the
// owner's choice S of 2026-12-01), each against the test identity provider
// set up to act like it (test/identity-provider.ts). A preset's issuer is
// fixed: the tests' configuration sends what NortFox asks of
// accounts.google.com, login.microsoftonline.com and appleid.apple.com to the
// provider in the test's process. Microsoft takes only an account of a
// tenant on the entry's list, whose ID token's iss is its own tenant's form,
// and a link keeps the tenant with the subject. Apple answers by form POST,
// which NortFox's form routes send on to a GET with only the code or the
// error and the state, so Apple's user field, with the person's name,
// reaches no address, log or row; and its token endpoint checks NortFox's
// signed client secret as Apple does. No sign-in finds an account by an
// e-mail address. The people, accounts, tenants and keys are made up.

import { createPublicKey, generateKeyPairSync, randomUUID, verify } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, problemIn, type AppPool } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { APPLE_KEY_ID, APPLE_TEAM_ID, TENANTS, TEST_CLIENT_ID, TestIdentityProvider, type IdpProvider, type TestAccount } from "../../../test/identity-provider.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../test/oauth.ts";
import { backAt, callbackOidc, expectRefusedTo, linkAccount, linkCodeOf, linkFields, linkOidcWith, oidcSignIn, postForm, startLink, startOidc } from "../../../test/oidc.ts";
import {
  MINUTE,
  TEST_ORIGIN,
  addSignInIdentity,
  expectNoSecretsAtRestFromSignInApps,
  jsonOf,
  setCookiesOf,
  signIn,
  signInApp,
  testClock,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";

const LINK_FAILED = "oidc-link-failed";

/** The name that Apple's user field holds at the first consent: made up, and kept nowhere. */
const APPLE_NAME = "Selma Äppelgård";

describe("the presets", () => {
  let db: TestDatabase;
  let owner: Client;
  let superuser: Client;
  let pool: AppPool;
  let idp: TestIdentityProvider;
  let server: SignInApp;
  const people: TestIdentity[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 6);
    idp = await TestIdentityProvider.start(TEST_ORIGIN);
    server = signInApp(pool.database, { clock: testClock(new Date()), options: { oidc: idp.providers() } });
  });

  afterAll(async () => {
    await idp.close();
    await pool.pool.end();
    await db.close();
  });

  async function signedIn(fields: { readonly email?: string } = {}): Promise<{ readonly person: TestIdentity; readonly session: string }> {
    const person = await addSignInIdentity(owner, fields);
    people.push(person);
    server.clock.advance(MINUTE);
    return { person, session: (await signIn(server, person)).session };
  }

  /** A new account of a provider, with a made-up address unless `fields` gives one, or undefined for none. */
  function account(provider: IdpProvider, fields: Omit<TestAccount, "id" | "email"> & { readonly email?: string | undefined } = {}): string {
    const { email, ...rest } = { email: `${randomUUID().slice(0, 8)}@example.org`, ...fields };
    return idp.addAccount(provider, { id: `account-${randomUUID()}`, ...rest, ...(email === undefined ? {} : { email }) }).id;
  }

  async function linksOf(person: string): Promise<{ provider: string; subject: string; tid: string | null; account_label: string }[]> {
    return (await superuser.query<{ provider: string; subject: string; tid: string | null; account_label: string }>("SELECT provider, subject, tid, account_label FROM access.oidc_links WHERE identity_id = $1", [person])).rows;
  }

  /** The person whose session an OIDC sign-in's answer opened. */
  async function sessionPerson(answer: Response): Promise<string | undefined> {
    const session = setCookiesOf(answer)["__Host-nortfox-session"]?.value;
    return session === undefined ? undefined : (await jsonOf<{ user: { id: string } }>(await server.send("/v1/session", { method: "GET", headers: { cookie: `__Host-nortfox-session=${session}` } }))).user.id;
  }

  describe("google", () => {
    it("a person logs in through the google preset", async () => {
      const { person, session } = await signedIn();
      const id = account("google", { email: "greta.lund@example.org" });
      await linkAccount(server, idp, session, "google", id, person.password);
      expect(await linksOf(person.id)).toEqual([{ provider: "google", subject: id, tid: null, account_label: "greta.lund@example.org" }]);
      const started = await startOidc(server, "google");
      // The preset's issuer is fixed: the browser goes to Google's own host.
      expect(new URL(started.location).origin).toBe("https://accounts.google.com");
      expect(new URL(started.location).searchParams.get("scope")).toBe("openid");
      const back = await backAt(server, await idp.browse(started.location, id));
      const done = await callbackOidc(server, "google", back.search, started.login);
      expect(done.headers.get("location")).toBe(`${TEST_ORIGIN}/`);
      expect(await sessionPerson(done)).toBe(person.id);
    });
  });

  describe("the account picker", () => {
    it("the google and microsoft presets ask the person to pick the account", async () => {
      const { session } = await signedIn();
      for (const [provider, scope] of [
        ["google", "openid email"],
        ["microsoft", "openid profile email"],
      ] as const) {
        const { location } = await jsonOf<{ location: string }>(await startLink(server, session, provider), 201);
        expect(Object.fromEntries(new URL(location).searchParams), provider).toMatchObject({ prompt: "select_account", scope, redirect_uri: `${TEST_ORIGIN}/me/oidc/${provider}/callback` });
      }
      // The provider set up as each names select_account in its policy, so a round trip with it passes.
      const prompts = idp.prompts.length;
      const { person, session: own } = await signedIn();
      await linkAccount(server, idp, own, "google", account("google"), person.password);
      await linkAccount(server, idp, own, "microsoft", account("microsoft", { tenant: TENANTS.first }), person.password);
      expect(idp.prompts.slice(prompts)).toEqual(["select_account", "select_account"]);
    });

    it("the apple preset sends the prompt as the PR chooses: none, since Apple ignores it; it asks for a form POST", async () => {
      const { session } = await signedIn();
      const { location } = await jsonOf<{ location: string }>(await startLink(server, session, "apple"), 201);
      const asked = Object.fromEntries(new URL(location).searchParams);
      expect(asked["prompt"]).toBeUndefined();
      expect(asked).toMatchObject({ scope: "openid email", response_mode: "form_post", redirect_uri: `${TEST_ORIGIN}/v1/me/oidc/apple/callback` });
      expect(new URL(location).origin).toBe("https://appleid.apple.com");
      const started = await startOidc(server, "apple");
      expect(Object.fromEntries(new URL(started.location).searchParams)).toMatchObject({ scope: "openid", response_mode: "form_post", redirect_uri: `${TEST_ORIGIN}/v1/auth/oidc/apple/callback` });
    });
  });

  describe("microsoft", () => {
    it("a person logs in through the microsoft preset from an allowed tenant", async () => {
      for (const tenant of [TENANTS.first, TENANTS.second]) {
        const { person, session } = await signedIn();
        const id = account("microsoft", { tenant, email: undefined, preferredUsername: `kalle.${tenant.slice(0, 4)}@example.org` });
        await linkAccount(server, idp, session, "microsoft", id, person.password);
        expect(await linksOf(person.id)).toEqual([{ provider: "microsoft", subject: id, tid: tenant, account_label: `kalle.${tenant.slice(0, 4)}@example.org` }]);
        const started = await startOidc(server, "microsoft");
        expect(`${new URL(started.location).origin}${new URL(started.location).pathname}`).toBe("https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
        const { answer } = await oidcSignIn(server, idp, "microsoft", id);
        expect(answer.status).toBe(303);
        expect(await sessionPerson(answer)).toBe(person.id);
      }
    });

    it("refuses an ID token from a tenant off the list", async () => {
      const { person, session } = await signedIn();
      const id = account("microsoft", { tenant: TENANTS.off });
      await expectRefusedTo((await oidcSignIn(server, idp, "microsoft", id)).answer, "sign-in-failed");
      const code = linkFields(await linkCodeOf(server, idp, session, "microsoft", id));
      expect(await problemIn(await linkOidcWith(server, session, "microsoft", { ...code, verification: { password: person.password } }))).toMatchObject({ code: LINK_FAILED });
      expect(await linksOf(person.id)).toEqual([]);
    });

    it("refuses an ID token whose iss is not the tenant form of its own tid", async () => {
      const { person, session } = await signedIn();
      // Issued by the first tenant's provider, and claiming the second tenant, which is on the list.
      const id = account("microsoft", { tenant: TENANTS.first, tid: TENANTS.second });
      await expectRefusedTo((await oidcSignIn(server, idp, "microsoft", id)).answer, "sign-in-failed");
      const code = linkFields(await linkCodeOf(server, idp, session, "microsoft", id));
      expect(await problemIn(await linkOidcWith(server, session, "microsoft", { ...code, verification: { password: person.password } }))).toMatchObject({ code: LINK_FAILED });
      expect(await linksOf(person.id)).toEqual([]);
    });

    it("a Microsoft link keeps the tenant with the subject", async () => {
      const subject = `shared-${randomUUID()}`;
      const first = await signedIn();
      const second = await signedIn();
      const inFirst = account("microsoft", { tenant: TENANTS.first, subject });
      const inSecond = account("microsoft", { tenant: TENANTS.second, subject });
      await linkAccount(server, idp, first.session, "microsoft", inFirst, first.person.password);
      // The same subject in another tenant is another account, which another person links.
      await linkAccount(server, idp, second.session, "microsoft", inSecond, second.person.password);
      expect((await linksOf(first.person.id)).map((link) => [link.subject, link.tid])).toEqual([[subject, TENANTS.first]]);
      expect((await linksOf(second.person.id)).map((link) => [link.subject, link.tid])).toEqual([[subject, TENANTS.second]]);
      // Each sign-in finds the person of its own tenant.
      expect(await sessionPerson((await oidcSignIn(server, idp, "microsoft", inFirst)).answer)).toBe(first.person.id);
      expect(await sessionPerson((await oidcSignIn(server, idp, "microsoft", inSecond)).answer)).toBe(second.person.id);
    });
  });

  describe("apple", () => {
    it("a person logs in through the apple preset by form POST, with the client secret the server signs", async () => {
      const { person, session } = await signedIn();
      const id = account("apple", { email: "selma.a@example.org", name: APPLE_NAME });
      const seen = idp.appleSecrets.length;
      await linkAccount(server, idp, session, "apple", id, person.password);
      const started = await startOidc(server, "apple");
      const arrival = await idp.browse(started.location, id);
      expect(arrival.kind).toBe("form");
      if (arrival.kind !== "form") {
        return;
      }
      expect(arrival.action).toBe(`${TEST_ORIGIN}/v1/auth/oidc/apple/callback`);
      expect(Object.keys(arrival.fields).sort()).toEqual(["code", "state", "user"]);
      const posted = await postForm(server, "/v1/auth/oidc/apple/callback", arrival.fields);
      expect(posted.status).toBe(303);
      const back = new URL(String(posted.headers.get("location")));
      const done = await callbackOidc(server, "apple", back.search, started.login);
      expect(done.status).toBe(303);
      expect(await sessionPerson(done)).toBe(person.id);
      // Apple took each client secret that NortFox sent: an ES256 JWT of the test's key, for the team and the client, living at most 6 months.
      const secrets = idp.appleSecrets.slice(seen);
      expect(secrets.length).toBe(2);
      expect(idp.appleRefusals).toBe(0);
      const publicKey = createPublicKey(idp.appleKey);
      for (const jwt of secrets) {
        const [head = "", body = "", signature = ""] = jwt.split(".");
        expect(JSON.parse(Buffer.from(head, "base64url").toString("utf8"))).toEqual({ alg: "ES256", kid: APPLE_KEY_ID, typ: "JWT" });
        const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<string, number | string>;
        expect(claims).toMatchObject({ iss: APPLE_TEAM_ID, sub: TEST_CLIENT_ID, aud: "https://appleid.apple.com" });
        expect(Number(claims["exp"]) - Number(claims["iat"])).toBeLessThanOrEqual(15_777_000);
        expect(verify("sha256", Buffer.from(`${head}.${body}`, "ascii"), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))).toBe(true);
      }
    });

    it("the form POST answers 303 to the GET callback with only the code and the state, and reads no cookie", async () => {
      const state = `nff_${"S".repeat(43)}`;
      const fields = { code: "c0de-of-apple", state, user: JSON.stringify({ name: { firstName: "Selma", lastName: "Äppelgård" } }), id_token: "not-read" };
      const posted = await server.send("/v1/auth/oidc/apple/callback", {
        method: "POST",
        headers: {
          origin: "https://appleid.apple.com",
          "content-type": "application/x-www-form-urlencoded",
          cookie: `__Host-nortfox-login=nfl_${"L".repeat(43)}; __Host-nortfox-session=nfs_${"Q".repeat(43)}`,
        },
        body: new URLSearchParams(fields).toString(),
      });
      expect(posted.status).toBe(303);
      expect(posted.headers.get("location")).toBe(`${TEST_ORIGIN}/v1/auth/oidc/apple/callback?code=c0de-of-apple&state=${state}`);
      expect(posted.headers.get("set-cookie")).toBeNull();
      expect(posted.headers.get("cache-control")).toBe("no-store");
      expect(await posted.text()).toBe("");
      // An error of Apple's in place of a code goes on as it came, with the state.
      const cancelled = await postForm(server, "/v1/auth/oidc/apple/callback", { error: "user_cancelled_authorize", state });
      expect(cancelled.headers.get("location")).toBe(`${TEST_ORIGIN}/v1/auth/oidc/apple/callback?error=user_cancelled_authorize&state=${state}`);
      // The GET then checks the state and the login cookie, unchanged: no cookie, no sign-in, and the browser goes to the login page.
      await expectRefusedTo(await callbackOidc(server, "apple", `?code=c0de-of-apple&state=${state}`, undefined), "sign-in-failed");
    });

    // Only the code, the error and the state go on, so only they are checked: every other field is read nowhere (issue 114).
    it("the form POST answers 303 whatever Apple's other fields hold, given twice or longer than 4096 characters", async () => {
      const state = `nff_${"S".repeat(43)}`;
      for (const path of ["/v1/auth/oidc/apple/callback", "/v1/me/oidc/apple/callback"]) {
        for (const body of [`code=c&state=${state}&user=a&user=b`, `code=c&state=${state}&user=${"u".repeat(10_000)}`, `code=c&state=${state}&id_token=x&id_token=y`]) {
          const answer = await server.send(path, { method: "POST", headers: { origin: "https://appleid.apple.com", "content-type": "application/x-www-form-urlencoded" }, body });
          expect(answer.status, `${path} ${body.slice(0, 80)}`).toBe(303);
          expect(new URL(String(answer.headers.get("location"))).search).toBe(`?code=c&state=${state}`);
        }
      }
    });

    it("a link comes back by form POST to the link page", async () => {
      const { person, session } = await signedIn();
      const id = account("apple", { email: "lank@example.org", name: APPLE_NAME });
      const { location } = await jsonOf<{ location: string }>(await startLink(server, session, "apple"), 201);
      const arrival = await idp.browse(location, id);
      expect(arrival.kind === "form" ? arrival.action : arrival.kind).toBe(`${TEST_ORIGIN}/v1/me/oidc/apple/callback`);
      if (arrival.kind !== "form") {
        return;
      }
      const posted = await postForm(server, "/v1/me/oidc/apple/callback", arrival.fields);
      expect(posted.status).toBe(303);
      const page = new URL(String(posted.headers.get("location")));
      expect(`${page.origin}${page.pathname}`).toBe(`${TEST_ORIGIN}/me/oidc/apple/callback`);
      expect([...page.searchParams.keys()].sort()).toEqual(["code", "state"]);
      // The web app's page sends linkOidc what came back.
      const linked = await linkOidcWith(server, session, "apple", { code: page.searchParams.get("code"), state: page.searchParams.get("state"), verification: { password: person.password } });
      expect(linked.status).toBe(204);
      expect(await linksOf(person.id)).toEqual([{ provider: "apple", subject: id, tid: null, account_label: "lank@example.org" }]);
    });

    it("an unlinked Apple account whose e-mail is an identity's e-mail is refused, a private-relay one among them", async () => {
      // A stand-in for an address of Apple's private relay, under example.org, as the tests' addresses are.
      const relay = await signedIn({ email: "xk2p9q4r7@privaterelay.example.org" });
      const plain = await signedIn();
      for (const email of [relay.person.email, plain.person.email]) {
        const id = account("apple", { email });
        await expectRefusedTo((await oidcSignIn(server, idp, "apple", id)).answer, "oidc-account-not-linked");
      }
    });

    it("the provider refuses a client secret that another key signed, as Apple does, and the server answers 500", async () => {
      const id = account("apple");
      const otherKey = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
      const wrong = signInApp(pool.database, {
        clock: server.clock,
        options: { oidc: idp.providers(idp.entries().map((entry) => (entry.kind === "apple" ? { ...entry, key: otherKey } : entry))) },
      });
      const refusals = idp.appleRefusals;
      const { answer } = await oidcSignIn(wrong, idp, "apple", id);
      expect(answer.status).toBe(500);
      expect(idp.appleRefusals).toBe(refusals + 1);
      expect(wrong.reports.map((error) => (error as Error).message)).toEqual(["The OIDC provider apple failed at its token: the provider answered invalid_client."]);
      wrong.reports.splice(0);
    });
  });

  describe("the form routes", () => {
    const state = `nff_${"S".repeat(43)}`;

    it.each([
      ["a JSON body", { "content-type": "application/json" }, JSON.stringify({ code: "c", state }), [{ code: "invalid-type", pointer: "" }]],
      ["a body with no content type", {}, Buffer.from(`code=c&state=${state}`), [{ code: "invalid-type", pointer: "" }]],
      ["a form that is not UTF-8", { "content-type": "application/x-www-form-urlencoded" }, Buffer.from([0x63, 0x6f, 0x64, 0x65, 0x3d, 0xff, 0xfe]), [{ code: "invalid-type", pointer: "" }]],
      ["a state given twice", { "content-type": "application/x-www-form-urlencoded" }, `code=c&state=${state}&state=${state}`, [{ code: "repeated-parameter", pointer: "/state" }]],
      ["a code of more than 4096 characters", { "content-type": "application/x-www-form-urlencoded" }, `code=${"c".repeat(4097)}&state=${state}`, [{ code: "too-long", pointer: "/code" }]],
    ] as const)("refuses %s with 400, and sends the browser nowhere", async (_case, headers, body, errors) => {
      for (const path of ["/v1/auth/oidc/apple/callback", "/v1/me/oidc/apple/callback"]) {
        const answer = await server.send(path, { method: "POST", headers: { origin: "https://appleid.apple.com", ...headers }, body });
        expect(answer.headers.get("location")).toBeNull();
        expect(await problemIn(answer)).toMatchObject({ status: 400, code: "invalid-request", errors });
      }
    });

    it("refuses a body over 1 MiB with 413, and sends the browser nowhere", async () => {
      for (const path of ["/v1/auth/oidc/apple/callback", "/v1/me/oidc/apple/callback"]) {
        const answer = await server.send(path, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: `code=${"c".repeat(1024 * 1024)}&state=${state}`,
        });
        expect(answer.headers.get("location")).toBeNull();
        expect(answer.headers.get("cache-control")).toBe("no-store");
        expect(await problemIn(answer)).toMatchObject({ status: 413, code: "payload-too-large" });
      }
    });

    it("answers any other method with 405: the link's path takes POST, and the sign-in's GET and POST", async () => {
      const link = await server.send("/v1/me/oidc/apple/callback", { method: "GET" });
      expect(link.status).toBe(405);
      expect(link.headers.get("allow")).toBe("POST");
      const login = await server.send("/v1/auth/oidc/apple/callback", { method: "DELETE" });
      expect(login.status).toBe(405);
      expect(login.headers.get("allow")).toBe("GET, POST");
    });

    it("run under the limit of the request's address, as the OAuth endpoints do", async () => {
      const from = { incoming: { socket: { remoteAddress: "203.0.113.77" } } };
      const post = (path: string) => server.send(path, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `code=c&state=${state}` }, from);
      const answers: number[] = [];
      for (let index = 0; index < 20; index += 1) {
        answers.push((await post(index % 2 === 0 ? "/v1/auth/oidc/apple/callback" : "/v1/me/oidc/apple/callback")).status);
      }
      expect(new Set(answers)).toEqual(new Set([303]));
      const over = await post("/v1/me/oidc/apple/callback");
      expect(await problemIn(over)).toMatchObject({ status: 429, code: "too-many-requests" });
      expect(over.headers.get("cache-control")).toBe("no-store");
    });
  });

  it("leaves no token in an answer or a report, no secret in clear in the database, and Apple's user field nowhere", async () => {
    for (const body of server.bodies) {
      expect(body).not.toContain("Äppelgård");
    }
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db, { passwords: [...people.map((person) => person.password), APPLE_NAME, "Äppelgård"] });
  });
});
