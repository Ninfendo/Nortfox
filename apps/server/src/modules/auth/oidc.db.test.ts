// SPDX-License-Identifier: AGPL-3.0-only

// The OIDC sign-in and the OIDC links (issue 12, The login identity 2 and 9;
// plan 2.17), against the test identity provider in the test's process
// (test/identity-provider.ts): F3's OIDC half, I6, I15, I22, I24's generic
// half, I25, H4's OIDC case and the return to the consent page.
// startOidcLogin binds a login request to the browser's login cookie and
// sends the browser to the provider; completeOidcLogin checks the cookie and
// the state, uses the request once, exchanges the code, and gives the active
// identity that linked the account a session, found by the provider and the
// subject alone. Each refusal of the two sends the browser to a page that
// shows it, with the refusal's code alone (issue 117): the consent page of
// the authorization request that the login request kept, while it lives
// and the login cookie is bound to it, and the login page otherwise.
// startOidcLink, linkOidc and unlinkOidc link and unlink an
// account in a browser session, with the password for a link. No answer,
// report or row holds a secret of the provider's, a nonce outside the start
// that gives it, or a PKCE verifier. The people and the accounts are made up.

import { randomUUID } from "node:crypto";
import type { CustomFetch } from "openid-client";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_INSTALL_KEY, appPool, appPoolRewriting, problemIn, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { CLIENT_KINDS } from "../../../test/client-kinds.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { deleteIdentity } from "../../../test/identities.ts";
import { TestIdentityProvider, codeAndState, type IdpProvider } from "../../../test/identity-provider.ts";
import { approveRequest, expectNoTokensButIssuedFromSignInApps, redirectParams } from "../../../test/oauth.ts";
import {
  backAt,
  callbackOidc,
  expectRefusedTo,
  expectSignedIn,
  linkAccount,
  linkCodeOf,
  linkFields,
  linkOidcWith,
  oidcSession,
  oidcSignIn,
  readAs,
  startLink,
  startOidc,
  unlinkOidcWith,
  type LinkCode,
} from "../../../test/oidc.ts";
import { profile } from "../../../test/profile.ts";
import {
  MINUTE,
  NEW_DEVICE,
  SECOND,
  TEST_ORIGIN,
  addSignInIdentity,
  expectNoSecretsAtRestFromSignInApps,
  jsonOf,
  passwordStep,
  passwordsWith,
  setCookiesOf,
  signIn,
  signInApp,
  testClock,
  writeAs,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { InstallKey } from "../../auth/install-key.ts";
import { tokenHash } from "../../auth/tokens.ts";
import { OidcProviders } from "./oidc.ts";

const LINK_FAILED: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail:
    "Kopplingen misslyckades: leverantörens svar passar ingen koppling som den här sessionen startade för leverantören inom 10 minuter och inte har använt, eller så avvisade leverantören sin kod. Starta kopplingen igen.",
  code: "oidc-link-failed",
};

/** A link of a provider whose account the person's NortFox ID has linked already, the same account or another. */
const PROVIDER_LINKED: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Ditt NortFox ID har redan ett konto hos den här leverantören kopplat: koppla bort det först.",
  code: "oidc-provider-linked",
};

const NOT_CONFIGURED: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Den här installationen har ingen OIDC-leverantör med det id:t, så en inloggning eller en koppling med den fungerar inte här.",
  code: "oidc-not-configured",
};

describe("the OIDC sign-in and links", () => {
  let db: TestDatabase;
  let owner: Client;
  let app: Client;
  /** Reads every row past row level security, for the checks. */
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
    pool = appPool(db, 6);
    idp = await TestIdentityProvider.start(TEST_ORIGIN);
    // The database stamps some rows with its own clock, so the server's starts at the same time.
    server = signInApp(pool.database, { clock: testClock(new Date()), options: { oidc: idp.providers() } });
  });

  afterAll(async () => {
    await idp.close();
    await pool.pool.end();
    await db.close();
  });

  /** A new person, signed in with the password and TOTP: the person and the session. */
  async function signedIn(target: SignInApp = server): Promise<{ readonly person: TestIdentity; readonly session: string }> {
    const person = await addSignInIdentity(owner);
    people.push(person);
    target.clock.advance(MINUTE);
    return { person, session: (await signIn(target, person)).session };
  }

  /** A new account at a provider, with a made-up address, and its id. */
  function account(provider: IdpProvider, fields: { readonly email?: string; readonly preferredUsername?: string } = { email: `${randomUUID().slice(0, 8)}@example.org` }): string {
    return idp.addAccount(provider, { id: `account-${randomUUID()}`, ...fields }).id;
  }

  /** A new person who linked a new account at `provider`: the person, the session and the account. */
  async function linked(provider: IdpProvider = "test-idp", fields?: { readonly email?: string; readonly preferredUsername?: string }) {
    const { person, session } = await signedIn();
    const id = account(provider, fields);
    await linkAccount(server, idp, session, provider, id, person.password);
    return { person, session, account: id };
  }

  /** The OIDC request of a state, as the database keeps it. */
  async function requestOf(state: string) {
    const found = await superuser.query<{
      purpose: string;
      provider: string;
      binding_hash: Buffer | null;
      identity_id: string | null;
      nonce: string;
      code_verifier: Buffer;
      oauth_request_id: string | null;
      used: boolean;
      life: number;
    }>(
      `SELECT purpose, provider, binding_hash, identity_id, nonce, code_verifier, oauth_request_id, used_at IS NOT NULL AS used,
              EXTRACT(EPOCH FROM expires_at - created_at)::int AS life
       FROM access.oidc_requests WHERE state_hash = $1`,
      [tokenHash(state)],
    );
    return found.rows[0];
  }

  /** The person's Kontoaktivitet, oldest first: each kind with its details. */
  async function eventsOf(person: string): Promise<{ kind: string; details: Record<string, string> }[]> {
    return (await superuser.query<{ kind: string; details: Record<string, string> }>("SELECT kind, details FROM access.account_events WHERE identity_id = $1 ORDER BY at, id", [person])).rows;
  }

  /** The method of a session, and its device: the hash of its token and the time of its last code. */
  async function deviceOf(session: string): Promise<{ method: string; device_hash: Buffer | null; last_totp_at: Date | null } | undefined> {
    const found = await superuser.query<{ method: string; device_hash: Buffer | null; last_totp_at: Date | null }>(
      "SELECT s.method, d.device_hash, d.last_totp_at FROM access.sessions AS s LEFT JOIN access.known_devices AS d ON d.id = s.device_id AND d.identity_id = s.identity_id WHERE s.token_hash = $1",
      [tokenHash(session)],
    );
    return found.rows[0];
  }

  /** How many rows the tables that a sign-in writes hold: the sessions, the devices, Kontoaktivitet and the behandlingshistorik. */
  async function written(): Promise<number[]> {
    const counts = await superuser.query<{ sessions: number; devices: number; events: number; history: number }>(
      `SELECT (SELECT count(*) FROM access.sessions)::int AS sessions, (SELECT count(*) FROM access.known_devices)::int AS devices,
              (SELECT count(*) FROM access.account_events)::int AS events, (SELECT count(*) FROM audit.history)::int AS history`,
    );
    const [row] = counts.rows as [{ sessions: number; devices: number; events: number; history: number }];
    return [row.sessions, row.devices, row.events, row.history];
  }

  /** The account linked to a person, by provider, as the database keeps it. */
  async function linksOf(person: string): Promise<{ provider: string; subject: string; account_label: string; tid: string | null }[]> {
    return (
      await superuser.query<{ provider: string; subject: string; account_label: string; tid: string | null }>(
        "SELECT provider, subject, account_label, tid FROM access.oidc_links WHERE identity_id = $1 ORDER BY provider",
        [person],
      )
    ).rows;
  }

  describe("the sign-in", () => {
    it("a person logs in end to end against the test identity provider", async () => {
      const { person, account: id } = await linked("test-idp", { email: "elsa.lind@example.org" });
      const started = await startOidc(server, "test-idp", { ipAddress: "192.0.2.41" });
      expect(started.response.status).toBe(303);
      expect(await started.response.json()).toEqual({ location: started.location });
      // A new login cookie binds the request: SameSite=Lax, since the provider brings the browser back with a top-level GET, for 10 minutes.
      expect(setCookiesOf(started.response)["__Host-nortfox-login"]).toEqual({ value: started.login, attributes: ["Path=/", "Max-Age=600", "Secure", "HttpOnly", "SameSite=Lax"] });
      const address = new URL(started.location);
      expect(`${address.origin}${address.pathname}`).toBe(`${idp.issuerOf("test-idp")}/auth`);
      const asked = Object.fromEntries(address.searchParams);
      expect(Object.keys(asked).sort()).toEqual(["client_id", "code_challenge", "code_challenge_method", "nonce", "redirect_uri", "response_type", "scope", "state"]);
      expect(asked).toMatchObject({
        client_id: "nortfox-test-client",
        response_type: "code",
        redirect_uri: `${TEST_ORIGIN}/v1/auth/oidc/test-idp/callback`,
        scope: "openid",
        code_challenge_method: "S256",
      });
      expect(asked["code_challenge"]).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(asked["nonce"]).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(asked["state"]).toMatch(/^nff_[A-Za-z0-9_-]{43}$/);
      // The request: bound to the cookie, with its nonce and its verifier sealed, for 10 minutes, unused.
      const row = await requestOf(String(asked["state"]));
      expect(row).toMatchObject({ purpose: "login", provider: "test-idp", identity_id: null, nonce: asked["nonce"], oauth_request_id: null, used: false, life: 600 });
      expect(row?.binding_hash).toEqual(tokenHash(String(started.login)));
      expect(row?.code_verifier[0]).toBe(1);
      const back = await backAt(server, await idp.browse(started.location, id));
      expect(back.pathname).toBe("/v1/auth/oidc/test-idp/callback");
      // The provider names itself in its answer (RFC 9207): completeOidcLogin takes iss and checks it.
      expect(back.searchParams.get("iss")).toBe(idp.issuerOf("test-idp"));
      const done = await callbackOidc(server, "test-idp", back.search, started.login, "192.0.2.41");
      expect(done.status).toBe(303);
      expect(done.headers.get("location")).toBe(`${TEST_ORIGIN}/`);
      expect(await done.json()).toEqual({ location: `${TEST_ORIGIN}/` });
      const session = setCookiesOf(done)["__Host-nortfox-session"]?.value;
      expect(session).toMatch(/^nfs_/);
      expect(await jsonOf(await readAs(server, String(session), "/v1/session"))).toMatchObject({ user: { id: person.id }, method: "oidc" });
      // No second step: the session opened at once. The browser held no device cookie, so it is on a new device, where no code has passed, and
      // the answer sets the device's cookie.
      const device = setCookiesOf(done)["__Host-nortfox-device"]?.value;
      expect(device).toMatch(/^nfd_[A-Za-z0-9_-]{43}$/);
      expect(await deviceOf(String(session))).toEqual({ method: "oidc", device_hash: tokenHash(String(device)), last_totp_at: null });
      expect((await requestOf(String(asked["state"])))?.used).toBe(true);
      expect((await eventsOf(person.id)).at(-1)).toEqual({
        kind: "sign-in",
        details: { method: "oidc", application: "web", ipAddress: "192.0.2.41", outcome: "succeeded", ...NEW_DEVICE, provider: "test-idp", accountLabel: "elsa.lind@example.org" },
      });
      // The request works once: the browser goes to the login page, with the refusal's code.
      await expectRefusedTo(await callbackOidc(server, "test-idp", back.search, started.login), "sign-in-failed");
    });

    it("ignores what a provider adds to its answer, such as Google's scope and authuser", async () => {
      const { account: id } = await linked();
      const started = await startOidc(server, "test-idp");
      const back = await backAt(server, await idp.browse(started.location, id));
      await expectSignedIn(await callbackOidc(server, "test-idp", `${back.search}&scope=openid&authuser=0&session_state=abc`, started.login));
    });

    it("refuses an account that no identity has linked: the browser goes to the login page with the code alone, and nothing is written", async () => {
      const id = account("test-idp", { email: "inte.kopplad@example.org" });
      const before = await written();
      const { answer } = await oidcSignIn(server, idp, "test-idp", id);
      await expectRefusedTo(answer, "oidc-account-not-linked");
      expect(await written()).toEqual(before);
    });

    // A provider of the install's own that turns hostile names any subject it likes: it must never reach an account linked through another provider.
    it("refuses an account whose subject a person linked at another provider, and writes nothing", async () => {
      const { account: id } = await linked("test-idp");
      idp.addAccount("plain-idp", { id, email: `${randomUUID().slice(0, 8)}@example.org` });
      const before = await written();
      const { answer } = await oidcSignIn(server, idp, "plain-idp", id);
      await expectRefusedTo(answer, "oidc-account-not-linked");
      expect(await written()).toEqual(before);
    });

    it("no login finds an account by a label or an e-mail", async () => {
      const { person } = await linked("test-idp", { email: "label.ett@example.org" });
      const byLabel = account("test-idp", { email: "label.ett@example.org" });
      const byUsername = account("test-idp", { preferredUsername: "label.ett@example.org" });
      const byIdentity = account("test-idp", { email: person.email });
      const before = await written();
      for (const id of [byLabel, byUsername, byIdentity]) {
        await expectRefusedTo((await oidcSignIn(server, idp, "test-idp", id)).answer, "oidc-account-not-linked");
      }
      expect(await written()).toEqual(before);
    });

    it("completeOidcLogin refuses a link request and another provider's request", async () => {
      const { session, account: id } = await linked();
      // A link request's state, brought to the sign-in's callback with the browser's login cookie.
      const link = await linkCodeOf(server, idp, session, "test-idp", id);
      const started = await startOidc(server, "test-idp");
      await expectRefusedTo(await callbackOidc(server, "test-idp", `?code=${link.code}&state=${link.state}`, started.login), "sign-in-failed");
      // A sign-in request of test-idp, brought to plain-idp's callback.
      const back = await backAt(server, await idp.browse(started.location, id));
      await expectRefusedTo(await callbackOidc(server, "plain-idp", back.search, started.login), "sign-in-failed");
      // Neither used the request: its own callback still works, once.
      expect((await requestOf(String(back.searchParams.get("state"))))?.used).toBe(false);
      await expectSignedIn(await callbackOidc(server, "test-idp", back.search, started.login));
      await expectRefusedTo(await callbackOidc(server, "test-idp", back.search, started.login), "sign-in-failed");
      // The link request is still unused too.
      expect((await requestOf(link.state))?.used).toBe(false);
    });

    it("refuses a callback from another browser, or with no login cookie, and the request still works in its own", async () => {
      const { account: id } = await linked();
      const started = await startOidc(server, "test-idp");
      const back = await backAt(server, await idp.browse(started.location, id));
      const other = await startOidc(server, "test-idp");
      const before = await written();
      await expectRefusedTo(await callbackOidc(server, "test-idp", back.search, other.login), "sign-in-failed");
      await expectRefusedTo(await callbackOidc(server, "test-idp", back.search, undefined), "sign-in-failed");
      expect(await written()).toEqual(before);
      expect((await requestOf(String(back.searchParams.get("state"))))?.used).toBe(false);
      await expectSignedIn(await callbackOidc(server, "test-idp", back.search, started.login));
    });

    it("refuses a request past its 10 minutes", async () => {
      const { account: id } = await linked();
      const started = await startOidc(server, "test-idp");
      const back = await backAt(server, await idp.browse(started.location, id));
      server.clock.advance(10 * MINUTE);
      await expectRefusedTo(await callbackOidc(server, "test-idp", back.search, started.login), "sign-in-failed");
    });

    it("refuses a provider's error in place of a code, with its issuer or without, uses the request, and takes none of the provider's words to the page", async () => {
      for (const iss of [`&iss=${encodeURIComponent(idp.issuerOf("test-idp"))}`, ""]) {
        const started = await startOidc(server, "test-idp");
        const state = String(new URL(started.location).searchParams.get("state"));
        const cancelled = `?error=access_denied&error_description=${encodeURIComponent("The person cancelled.")}&state=${state}${iss}`;
        await expectRefusedTo(await callbackOidc(server, "test-idp", cancelled, started.login), "sign-in-failed");
        expect((await requestOf(state))?.used).toBe(true);
      }
    });

    it("refuses an account whose subject NortFox cannot keep, and links it nowhere", async () => {
      const { person, session } = await signedIn();
      const id = idp.addAccount("test-idp", { id: `émile-${randomUUID()}`, email: "emile@example.org" }).id;
      await expectRefusedTo((await oidcSignIn(server, idp, "test-idp", id)).answer, "sign-in-failed");
      const code = await linkCodeOf(server, idp, session, "test-idp", id);
      expect(await problemIn(await linkOidcWith(server, session, "test-idp", { code: code.code, state: code.state, iss: code.iss, verification: { password: person.password } }))).toEqual(LINK_FAILED);
      expect(await linksOf(person.id)).toEqual([]);
    });

    it("gives a deleted identity's link no session", async () => {
      const { person, account: id } = await linked();
      await deleteIdentity(app, person.id);
      await expectRefusedTo((await oidcSignIn(server, idp, "test-idp", id)).answer, "oidc-account-not-linked");
      expect((await superuser.query("SELECT 1 FROM access.oidc_links WHERE identity_id = $1", [person.id])).rowCount).toBe(0);
    });

    it("gives sign-in-failed, opens nothing and writes nothing, when the database opens no session, as for an identity that a deletion holds", async () => {
      const { account: id } = await linked();
      const rewriting = appPoolRewriting(db, 2, (text) => (text.includes("access.open_session(") ? "SELECT NULL::uuid AS id" : text));
      const broken = signInApp(rewriting.database, { clock: server.clock, options: { oidc: idp.providers() } });
      try {
        const before = await written();
        await expectRefusedTo((await oidcSignIn(broken, idp, "test-idp", id)).answer, "sign-in-failed");
        expect(await written()).toEqual(before);
        // Begun at a client's consent page, the refusal goes back to it. The request is in the same database, so the broken app finds it.
        for (const { named, register, open } of CLIENT_KINDS) {
          const request = await open(server, await register(server, app));
          const beforeRequest = await written();
          const { answer } = await oidcSignIn(broken, idp, "test-idp", id, { login: request.binding, authorizationRequestId: request.request });
          await expectRefusedTo(answer, "sign-in-failed", request.request);
          expect(await written(), named).toEqual(beforeRequest);
        }
      } finally {
        await rewriting.pool.end();
      }
    });
  });

  // The device cookie is SameSite=Strict: it comes with a navigation that a page of the install starts, such as the login page's to
  // startOidcLogin, and stays away when a person's press at the provider brings the browser back, and when another site's link opens the start.
  describe("the device of the sign-in", () => {
    /** A person who linked an account, and a browser where a code of theirs has passed: its session and its device cookie. */
    async function withDevice() {
      const { person, account: id } = await linked();
      server.clock.advance(MINUTE);
      return { person, account: id, ...(await signIn(server, person)) };
    }

    /** The device cookie that an answer sets, or none. */
    const deviceSetBy = (answer: Response): string | undefined => setCookiesOf(answer)["__Host-nortfox-device"]?.value;

    it("is the one that the browser held at the start, though the return brings no device cookie: none is set, and the start sets none", async () => {
      const { account: id, device } = await withDevice();
      const started = await startOidc(server, "test-idp", { device, site: "same-origin" });
      expect(Object.keys(setCookiesOf(started.response))).toEqual(["__Host-nortfox-login"]);
      const back = await backAt(server, await idp.browse(started.location, id));
      const done = await callbackOidc(server, "test-idp", back.search, started.login, undefined, { site: "cross-site" });
      expect(deviceSetBy(done)).toBeUndefined();
      expect(await deviceOf(await expectSignedIn(done))).toMatchObject({ method: "oidc", device_hash: tokenHash(device), last_totp_at: expect.any(Date) as unknown });
    });

    it("is the start's also when the return brings another device cookie", async () => {
      const { account: id, device } = await withDevice();
      const started = await startOidc(server, "test-idp", { device });
      const back = await backAt(server, await idp.browse(started.location, id));
      const done = await callbackOidc(server, "test-idp", back.search, started.login, undefined, { device: `nfd_${"B".repeat(43)}` });
      expect(deviceSetBy(done)).toBeUndefined();
      expect((await deviceOf(await expectSignedIn(done)))?.device_hash).toEqual(tokenHash(device));
    });

    it("is the return's when the browser held none at the start and brings one back, such as one that a sign-in in another tab set", async () => {
      const { account: id, device } = await withDevice();
      const started = await startOidc(server, "test-idp", { site: "same-origin" });
      const back = await backAt(server, await idp.browse(started.location, id));
      const done = await callbackOidc(server, "test-idp", back.search, started.login, undefined, { device });
      expect(deviceSetBy(done)).toBeUndefined();
      expect((await deviceOf(await expectSignedIn(done)))?.device_hash).toEqual(tokenHash(device));
    });

    it("is a new one, whose cookie is set, when a page of the install, the address field or a browser that does not say started it with none", async () => {
      const { account: id } = await linked();
      for (const site of ["same-origin", "same-site", "none", undefined] as const) {
        const started = await startOidc(server, "test-idp", { site });
        const back = await backAt(server, await idp.browse(started.location, id));
        const done = await callbackOidc(server, "test-idp", back.search, started.login, undefined, { site: "cross-site" });
        const device = deviceSetBy(done);
        expect(device, String(site)).toMatch(/^nfd_[A-Za-z0-9_-]{43}$/);
        expect((await deviceOf(await expectSignedIn(done)))?.device_hash).toEqual(tokenHash(String(device)));
      }
    });

    it("is a new one with no cookie when another site's link opened the start: the browser may hold a cookie that it does not show there, and keeps it", async () => {
      const { person, account: id, device } = await withDevice();
      const started = await startOidc(server, "test-idp", { site: "cross-site" });
      expect(Object.keys(setCookiesOf(started.response))).toEqual(["__Host-nortfox-login"]);
      const back = await backAt(server, await idp.browse(started.location, id));
      const done = await callbackOidc(server, "test-idp", back.search, started.login, undefined, { site: "cross-site" });
      expect(deviceSetBy(done)).toBeUndefined();
      const made = await deviceOf(await expectSignedIn(done));
      expect(made).toEqual({ method: "oidc", device_hash: expect.any(Buffer) as unknown, last_totp_at: null });
      expect(made?.device_hash).not.toEqual(tokenHash(device));
      // The browser's own device keeps its 90 days: the password signs in there with no code.
      expect(await jsonOf(await passwordStep(server, person.email, person.password, { cookies: { device } }))).toEqual({ outcome: "signed-in" });
    });

    it("is kept as a hash alone with the login request, and a link keeps none", async () => {
      const { session, account: id, device } = await withDevice();
      const hashOf = async (state: string | null): Promise<unknown> =>
        (await superuser.query<{ device_hash: Buffer | null }>("SELECT device_hash FROM access.oidc_requests WHERE state_hash = $1", [tokenHash(String(state))])).rows[0]?.device_hash;
      const stateOf = ({ location }: { readonly location: string }): string | null => new URL(location).searchParams.get("state");
      expect(await hashOf(stateOf(await startOidc(server, "test-idp", { device })))).toEqual(tokenHash(device));
      expect(await hashOf(stateOf(await startOidc(server, "test-idp")))).toBeNull();
      // A cookie that is no device token names no device.
      expect(await hashOf(stateOf(await startOidc(server, "test-idp", { device: `nfs_${"A".repeat(43)}` })))).toBeNull();
      expect(await hashOf((await linkCodeOf(server, idp, session, "test-idp", id)).state)).toBeNull();
    });
  });

  // For each kind of client: the clients of the compatible API came with slice 2e, part 4a.
  describe.each(CLIENT_KINDS)("$named's authorization step (the owner's choice B)", ({ application, requests, column, redirectUri, code, register, open }) => {
    /** A new client's authorization request, opened in a browser: its id, and the browser's login cookie. */
    async function opened() {
      return open(server, await register(server, app));
    }

    it("keeps the login cookie of a live request bound to it, names the client, and goes back to the request's consent page", async () => {
      const { person, account: id } = await linked();
      const request = await opened();
      const { answer, login } = await oidcSignIn(server, idp, "test-idp", id, { login: request.binding, authorizationRequestId: request.request });
      // The browser keeps the cookie that the request is bound to.
      expect(login).toBe(request.binding);
      expect(answer.status).toBe(303);
      expect(answer.headers.get("location")).toBe(`${TEST_ORIGIN}/oauth/authorize?request=${request.request}`);
      const event = (await eventsOf(person.id)).at(-1);
      expect(event?.details).toMatchObject({ method: "oidc", application, provider: "test-idp" });
      expect(event?.details["clientName"]).toBeDefined();
      // The request's page still works in this browser.
      const session = String(setCookiesOf(answer)["__Host-nortfox-session"]?.value);
      expect((await server.send(`/v1/oauth/requests/${request.request}`, { method: "GET", headers: { cookie: `__Host-nortfox-session=${session}; __Host-nortfox-login=${request.binding}` } })).status).toBe(200);
    });

    // The owner's choice G refuses only a session from a BankID login: one from an OIDC sign-in approves.
    it("a session from an OIDC sign-in approves the request, with a code for the client", async () => {
      const { session: byPassword, account: id } = await linked();
      const company = (await jsonOf<{ id: string }>(await writeAs(server, byPassword, "POST", "/v1/companies", { name: "Testbolaget Oidc AB", organizationNumber: "556000-0167" }), 201)).id;
      const request = await opened();
      const { answer } = await oidcSignIn(server, idp, "test-idp", id, { login: request.binding, authorizationRequestId: request.request });
      const session = String(setCookiesOf(answer)["__Host-nortfox-session"]?.value);
      const approved = await jsonOf<{ redirectTo: string }>(await approveRequest(server, session, request.request, { companyId: company, scopes: ["profile"] }, { login: request.binding }));
      expect(redirectParams(approved.redirectTo, redirectUri)["code"]).toMatch(code);
    });

    it("keeps the request's id with the login request, the row id in its kind's column alone and the sealed id", async () => {
      await linked();
      const request = await opened();
      const started = await startOidc(server, "test-idp", { login: request.binding, authorizationRequestId: request.request });
      // The start sets the same login cookie again, for the 10 minutes of the login request.
      expect(setCookiesOf(started.response)["__Host-nortfox-login"]).toEqual({ value: request.binding, attributes: ["Path=/", "Max-Age=600", "Secure", "HttpOnly", "SameSite=Lax"] });
      const state = String(new URL(started.location).searchParams.get("state"));
      const row = (
        await superuser.query<{ oauth_request_id: string | null; compatible_request_id: string | null; sealed: Buffer | null }>(
          "SELECT oauth_request_id, compatible_request_id, oauth_request_token AS sealed FROM access.oidc_requests WHERE state_hash = $1",
          [tokenHash(state)],
        )
      ).rows[0];
      const live = (await superuser.query<{ id: string }>(`SELECT id FROM ${requests} WHERE token_hash = $1`, [tokenHash(request.request)])).rows[0];
      expect({ oauth_request_id: row?.oauth_request_id, compatible_request_id: row?.compatible_request_id }).toEqual({ oauth_request_id: null, compatible_request_id: null, [column]: live?.id });
      expect(row?.sealed?.length).toBe(77);
      expect(row?.sealed?.toString("latin1")).not.toContain(request.request);
    });

    it("sets a new login cookie for an expired id, goes back to the start page, and names the web app", async () => {
      const { person, account: id } = await linked();
      const request = await opened();
      server.clock.advance(10 * MINUTE);
      const { answer, login } = await oidcSignIn(server, idp, "test-idp", id, { login: request.binding, authorizationRequestId: request.request });
      expect(login).not.toBe(request.binding);
      expect(answer.headers.get("location")).toBe(`${TEST_ORIGIN}/`);
      expect((await eventsOf(person.id)).at(-1)?.details).toMatchObject({ application: "web" });
    });

    it("goes back to the start page when the request ends between the start and the callback, and names the web app", async () => {
      const { person, account: id } = await linked();
      const request = await opened();
      // The authorization step set the login cookie for 10 minutes (Max-Age=600).
      let lastSet = { at: server.clock.now().getTime(), value: request.binding, maxAge: 600 };
      server.clock.advance(5 * MINUTE);
      const started = await startOidc(server, "test-idp", { login: request.binding, authorizationRequestId: request.request });
      const renewed = setCookiesOf(started.response)["__Host-nortfox-login"];
      if (renewed !== undefined) {
        lastSet = { at: server.clock.now().getTime(), value: renewed.value, maxAge: Number(/^Max-Age=([0-9]+)$/.exec(renewed.attributes.find((each) => each.startsWith("Max-Age=")) ?? "")?.[1]) };
      }
      const back = await backAt(server, await idp.browse(started.location, id));
      // The authorization request lived 10 minutes from its start; the sign-in's request lives on.
      server.clock.advance(6 * MINUTE);
      // A browser sends the login cookie only while the Max-Age of the last answer that set it lasts.
      const held = server.clock.now().getTime() < lastSet.at + lastSet.maxAge * SECOND ? lastSet.value : undefined;
      expect(held).toBe(request.binding);
      const done = await callbackOidc(server, "test-idp", back.search, held);
      expect(done.headers.get("location")).toBe(`${TEST_ORIGIN}/`);
      expect((await eventsOf(person.id)).at(-1)?.details).toMatchObject({ application: "web" });
    });

    it("sets a new login cookie for another browser's id, goes back to the start page, and names the web app", async () => {
      const { person, account: id } = await linked();
      const request = await opened();
      const other = await opened();
      for (const login of [other.binding, undefined]) {
        const { answer, login: held } = await oidcSignIn(server, idp, "test-idp", id, { ...(login === undefined ? {} : { login }), authorizationRequestId: request.request });
        expect(held).not.toBe(request.binding);
        expect(held).not.toBe(other.binding);
        expect(answer.headers.get("location")).toBe(`${TEST_ORIGIN}/`);
        expect((await eventsOf(person.id)).at(-1)?.details).toMatchObject({ application: "web" });
      }
    });

    it("names the web app without the id, also with the login cookie of a live request", async () => {
      const { person, account: id } = await linked();
      const request = await opened();
      const { answer, login } = await oidcSignIn(server, idp, "test-idp", id, { login: request.binding });
      expect(login).not.toBe(request.binding);
      expect(answer.headers.get("location")).toBe(`${TEST_ORIGIN}/`);
      expect((await eventsOf(person.id)).at(-1)?.details).toMatchObject({ application: "web" });
    });

    it("sends a refused sign-in back to the request's consent page with the refusal's code alone, and the request stays open", async () => {
      const request = await opened();
      const before = await written();
      // An account that no identity has linked.
      const unlinked = account("test-idp", { email: "ingen.koppling@example.org" });
      const notLinked = await oidcSignIn(server, idp, "test-idp", unlinked, { login: request.binding, authorizationRequestId: request.request });
      expect(notLinked.login).toBe(request.binding);
      await expectRefusedTo(notLinked.answer, "oidc-account-not-linked", request.request);
      // A cancel at the provider, with its own words beside its code.
      const started = await startOidc(server, "test-idp", { login: request.binding, authorizationRequestId: request.request });
      const state = String(new URL(started.location).searchParams.get("state"));
      const cancelled = await callbackOidc(server, "test-idp", `?error=access_denied&error_description=${encodeURIComponent("The person cancelled.")}&state=${state}`, started.login);
      await expectRefusedTo(cancelled, "sign-in-failed", request.request);
      expect(await written()).toEqual(before);
      // The request is still open in this browser: a linked account's sign-in goes back to its page.
      const { account: id } = await linked();
      const { answer } = await oidcSignIn(server, idp, "test-idp", id, { login: request.binding, authorizationRequestId: request.request });
      expect(answer.headers.get("location")).toBe(`${TEST_ORIGIN}/oauth/authorize?request=${request.request}`);
    });

    it("sends a refused sign-in to the login page when the start took no id, when the request ended before the callback, and when the start itself is refused", async () => {
      const unlinked = account("test-idp");
      // Without the id, with the login cookie of a live request.
      const request = await opened();
      await expectRefusedTo((await oidcSignIn(server, idp, "test-idp", unlinked, { login: request.binding })).answer, "oidc-account-not-linked");
      // With the id, and the request ended between the start and the callback: it lived 10 minutes from its own start.
      const ending = await opened();
      server.clock.advance(5 * MINUTE);
      const started = await startOidc(server, "test-idp", { login: ending.binding, authorizationRequestId: ending.request });
      const back = await backAt(server, await idp.browse(started.location, unlinked));
      server.clock.advance(6 * MINUTE);
      await expectRefusedTo(await callbackOidc(server, "test-idp", back.search, started.login), "oidc-account-not-linked");
      // A start that is refused has kept no login request, so the server knows no request of this browser: it takes no page from the query.
      const live = await opened();
      await expectRefusedTo((await startOidc(server, "nowhere", { login: live.binding, authorizationRequestId: live.request })).response, "oidc-not-configured");
    });
  });

  describe("linking", () => {
    it.each([
      ["the email claim", { email: "anna.berg@example.org", preferredUsername: "anna.b" }, "anna.berg@example.org"],
      ["preferred_username without an email claim", { preferredUsername: "anna.b@example.org" }, "anna.b@example.org"],
      ["the subject without either", {}, undefined],
      ["preferred_username when the email claim is empty", { email: "", preferredUsername: "anna.c" }, "anna.c"],
      ["preferred_username when the email claim is longer than 320 characters", { email: `${"a".repeat(310)}@example.org`, preferredUsername: "anna.d" }, "anna.d"],
      ["preferred_username when the email claim holds a control character", { email: "anna\u0007@example.org", preferredUsername: "anna.e" }, "anna.e"],
    ] as const)("linkOidc keeps the email claim, else preferred_username, else the subject, as the label: %s", async (_case, fields, label) => {
      const asked = idp.userInfoRequests("test-idp");
      const { person, account: id } = await linked("test-idp", fields);
      expect(await linksOf(person.id)).toEqual([{ provider: "test-idp", subject: id, account_label: label ?? id, tid: null }]);
      // An ID token that holds a label needs no UserInfo; one with none asks it, which gives no more here.
      expect(idp.userInfoRequests("test-idp") - asked).toBe(label === undefined ? 1 : 0);
    });

    // plain-idp follows OIDC Core 5.4: its ID token holds only the subject, and UserInfo the email and profile scopes' claims.
    it.each([
      ["the email claim", { email: "bodil.berg@example.org", preferredUsername: "bodil.b" }, "bodil.berg@example.org"],
      ["preferred_username without an email claim", { preferredUsername: "bodil.b@example.org" }, "bodil.b@example.org"],
      ["the subject without either", {}, undefined],
      ["preferred_username when the email claim holds a control character", { email: "bodil\u0007@example.org", preferredUsername: "bodil.e" }, "bodil.e"],
    ] as const)("linkOidc takes the label from UserInfo when the ID token holds none, as a provider of OIDC Core 5.4 gives it: %s", async (_case, fields, label) => {
      const asked = idp.userInfoRequests("plain-idp");
      const { person, account: id } = await linked("plain-idp", fields);
      expect(await linksOf(person.id)).toEqual([{ provider: "plain-idp", subject: id, account_label: label ?? id, tid: null }]);
      expect(idp.userInfoRequests("plain-idp") - asked).toBe(1);
    });

    it("a sign-in asks no UserInfo", async () => {
      const { account: id } = await linked("plain-idp", { email: "ingen.userinfo@example.org" });
      const asked = idp.userInfoRequests("plain-idp");
      expect((await oidcSession(server, idp, "plain-idp", id)).length).toBeGreaterThan(0);
      expect(idp.userInfoRequests("plain-idp")).toBe(asked);
    });

    it.each([
      ["an error", () => Response.json({ error: "server_error" }, { status: 500 })],
      ["another subject", async (answer: Response) => Response.json({ ...((await answer.json()) as object), sub: "account-någon-annan" })],
      ["no JSON", () => new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } })],
      [
        "no answer",
        () => {
          throw new TypeError("fetch failed");
        },
      ],
    ] as const)("links with the subject as the label when UserInfo fails: %s", async (_case, rewrite) => {
      const failing = signInApp(pool.database, { clock: server.clock, options: { oidc: idp.providersRewritingUserInfo(rewrite) } });
      const { person, session } = await signedIn(failing);
      const id = account("plain-idp", { email: "trasig.userinfo@example.org" });
      const asked = idp.userInfoRequests("plain-idp");
      await linkAccount(failing, idp, session, "plain-idp", id, person.password);
      expect(await linksOf(person.id)).toEqual([{ provider: "plain-idp", subject: id, account_label: id, tid: null }]);
      expect(idp.userInfoRequests("plain-idp") - asked).toBe(1);
      expect(failing.reports).toEqual([]);
    });

    it("asks a provider of the install's own the scopes of the label, and sends the browser back to the web app's page", async () => {
      const { session } = await signedIn();
      const { location } = await jsonOf<{ location: string }>(await startLink(server, session, "test-idp"), 201);
      const asked = Object.fromEntries(new URL(location).searchParams);
      expect(asked).toMatchObject({ scope: "openid email profile", redirect_uri: `${TEST_ORIGIN}/me/oidc/test-idp/callback`, code_challenge_method: "S256" });
    });

    it("a generic provider that lists select_account gets the prompt", async () => {
      const { session } = await signedIn();
      const { location } = await jsonOf<{ location: string }>(await startLink(server, session, "test-idp"), 201);
      expect(new URL(location).searchParams.get("prompt")).toBe("select_account");
    });

    it("a link round trip with the prompt passes", async () => {
      const prompts = idp.prompts.length;
      const { person } = await linked("test-idp", { email: "runda@example.org" });
      expect(idp.prompts.slice(prompts)).toEqual(["select_account"]);
      expect(await linksOf(person.id)).toHaveLength(1);
    });

    it("a generic provider whose policy lacks select_account links without the prompt", async () => {
      const { session } = await signedIn();
      const { location } = await jsonOf<{ location: string }>(await startLink(server, session, "plain-idp"), 201);
      expect(new URL(location).searchParams.has("prompt")).toBe(false);
      // It would refuse the prompt, as oidc-provider refuses a prompt its policy does not name.
      const asking = new URL(location);
      asking.searchParams.set("prompt", "select_account");
      const refused = await idp.browse(asking.href, account("plain-idp"));
      expect(refused.kind === "redirect" ? refused.url.searchParams.get("error") : refused.kind).toBe("invalid_request");
      const prompts = idp.prompts.length;
      const { person } = await linked("plain-idp");
      expect(idp.prompts.slice(prompts)).toEqual([""]);
      expect(await linksOf(person.id)).toHaveLength(1);
    });

    it("startOidcLogin sends no prompt", async () => {
      for (const provider of ["test-idp", "plain-idp", "google", "microsoft", "apple"] as const) {
        const started = await startOidc(server, provider);
        expect(new URL(started.location).searchParams.has("prompt"), provider).toBe(false);
      }
    });

    it("gives the provider's address once: a repeat of the key gets answer-shown-once", async () => {
      const { session } = await signedIn();
      const key = randomUUID();
      expect((await startLink(server, session, "test-idp", key)).status).toBe(201);
      const again = await startLink(server, session, "test-idp", key);
      expect(await problemIn(again)).toMatchObject({ status: 409, code: "answer-shown-once", answer: {} });
    });

    it("linkOidc refuses a used, an expired, another identity's and another session's link request, and a login request", async () => {
      const { person, session } = await signedIn();
      // A TOTP code works once: the second sign-in takes the next one.
      server.clock.advance(MINUTE);
      const second = (await signIn(server, person)).session;
      const someone = await signedIn();
      const id = account("test-idp");
      const link = (code: { readonly code: string; readonly state: string; readonly iss?: string }, as: string = session, password = person.password) =>
        linkOidcWith(server, as, "test-idp", { ...code, verification: { password } });
      // Another session of the same person, and another person.
      const own = await linkCodeOf(server, idp, session, "test-idp", id);
      const ownCode = linkFields(own);
      expect(await problemIn(await link(ownCode, second))).toEqual(LINK_FAILED);
      expect(await problemIn(await link(ownCode, someone.session, someone.person.password))).toEqual(LINK_FAILED);
      // A login request.
      const started = await startOidc(server, "test-idp");
      const login = codeAndState({ kind: "redirect", url: await backAt(server, await idp.browse(started.location, id)) }, "/v1/auth/oidc/test-idp/callback");
      expect(await problemIn(await link(login))).toEqual(LINK_FAILED);
      // Another provider's path.
      expect(await problemIn(await linkOidcWith(server, session, "plain-idp", { ...ownCode, verification: { password: person.password } }))).toEqual(LINK_FAILED);
      // None of these used the request: it links in its own session, once.
      expect((await requestOf(own.state))?.used).toBe(false);
      expect((await link(ownCode)).status).toBe(204);
      expect((await requestOf(own.state))?.used).toBe(true);
      // A used request.
      expect(await problemIn(await link(ownCode))).toEqual(LINK_FAILED);
      // An expired one, of another person who has no link yet.
      const late = await linkCodeOf(server, idp, someone.session, "test-idp", account("test-idp"));
      server.clock.advance(10 * MINUTE);
      const lateCode = linkFields(late);
      expect(await problemIn(await link(lateCode, someone.session, someone.person.password))).toEqual(LINK_FAILED);
      expect(await linksOf(someone.person.id)).toEqual([]);
    });

    it("a provider account links to one identity only, and an identity has one link per provider", async () => {
      const first = await linked();
      const { person, session } = await signedIn();
      // The account that the first person linked.
      const taken = await linkCodeOf(server, idp, session, "test-idp", first.account);
      const takenCode = linkFields(taken);
      expect(await problemIn(await linkOidcWith(server, session, "test-idp", { ...takenCode, verification: { password: person.password } }))).toEqual({
        type: "about:blank",
        title: "Unprocessable Content",
        status: 422,
        detail: "Ett annat NortFox ID har kopplat det här kontot hos leverantören.",
        code: "oidc-account-taken",
      });
      expect((await requestOf(taken.state))?.used).toBe(false);
      // The same code again: the provider took it once, and refuses it now.
      expect(await problemIn(await linkOidcWith(server, session, "test-idp", { ...takenCode, verification: { password: person.password } }))).toEqual(LINK_FAILED);
      // A second account of the same provider for the first person.
      const second = await linkCodeOf(server, idp, first.session, "test-idp", account("test-idp"));
      const secondCode = linkFields(second);
      expect(await problemIn(await linkOidcWith(server, first.session, "test-idp", { ...secondCode, verification: { password: first.person.password } }))).toEqual({
        type: "about:blank",
        title: "Unprocessable Content",
        status: 422,
        detail: "Ditt NortFox ID har redan ett konto hos den här leverantören kopplat: koppla bort det först.",
        code: "oidc-provider-linked",
      });
      expect((await requestOf(second.state))?.used).toBe(false);
      expect(await linksOf(person.id)).toEqual([]);
      expect(await linksOf(first.person.id)).toHaveLength(1);
    });

    it("a link again of the account that the person's own NortFox ID linked gets oidc-provider-linked, in turn and from two calls at once, and leaves the request unused", async () => {
      const { person, session, account: id } = await linked();
      const again = await linkCodeOf(server, idp, session, "test-idp", id);
      expect(await problemIn(await linkOidcWith(server, session, "test-idp", { ...linkFields(again), verification: { password: person.password } }))).toEqual(PROVIDER_LINKED);
      expect((await requestOf(again.state))?.used).toBe(false);
      expect(await linksOf(person.id)).toEqual([{ provider: "test-idp", subject: id, account_label: expect.any(String) as unknown, tid: null }]);
      // Two link requests of one session, the same account picked in both, and both calls sent at once.
      const other = await signedIn();
      const shared = account("test-idp");
      const codes = [await linkCodeOf(server, idp, other.session, "test-idp", shared), await linkCodeOf(server, idp, other.session, "test-idp", shared)];
      const answers = await Promise.all(codes.map((code) => linkOidcWith(server, other.session, "test-idp", { ...linkFields(code), verification: { password: other.person.password } })));
      expect(answers.map((answer) => answer.status).sort()).toEqual([204, 422]);
      const loser = answers.find((answer) => answer.status === 422);
      expect(loser === undefined ? undefined : await problemIn(loser)).toEqual(PROVIDER_LINKED);
      expect(await linksOf(other.person.id)).toEqual([{ provider: "test-idp", subject: shared, account_label: expect.any(String) as unknown, tid: null }]);
      const used = await Promise.all(codes.map(async (code) => (await requestOf(code.state))?.used));
      expect(used.sort()).toEqual([false, true]);
    });

    it("linkOidc needs the password, and unlinkOidc a verification of either kind", async () => {
      const { person, session, account: id } = await linked();
      const code = await linkCodeOf(server, idp, session, "plain-idp", account("plain-idp"));
      const fields = linkFields(code);
      // A BankID order is no verification of a link: its schema takes the password alone.
      const byBankId = await linkOidcWith(server, session, "plain-idp", { ...fields, verification: { bankIdOrderId: `nfb_${"B".repeat(43)}` } });
      expect(await problemIn(byBankId)).toMatchObject({ status: 400, code: "invalid-request" });
      expect((await problemIn(await linkOidcWith(server, session, "plain-idp", { ...fields, verification: { bankIdOrderId: `nfb_${"B".repeat(43)}` } }))).errors?.map((error) => error.pointer)).toEqual([
        "/verification/password",
        "/verification/bankIdOrderId",
      ]);
      // unlinkOidc takes the union: without one it gets 400, with a wrong password 422, with the right one 204.
      expect(await problemIn(await unlinkOidcWith(server, session, "test-idp", {}))).toMatchObject({ status: 400, errors: [{ code: "missing-field", pointer: "/verification" }] });
      expect(await problemIn(await unlinkOidcWith(server, session, "test-idp", { verification: { password: "ett-fel-lösenord-här" } }))).toMatchObject({
        status: 422,
        code: "verification-failed",
        pointer: "/verification",
      });
      expect(await linksOf(person.id)).toHaveLength(1);
      expect((await unlinkOidcWith(server, session, "test-idp", { verification: { password: person.password } })).status).toBe(204);
      expect(await linksOf(person.id)).toEqual([]);
      // No sign-in with the account after it.
      await expectRefusedTo((await oidcSignIn(server, idp, "test-idp", id)).answer, "oidc-account-not-linked");
      // An unlink of a provider with no account linked.
      expect(await problemIn(await unlinkOidcWith(server, session, "test-idp", { verification: { password: person.password } }))).toEqual({
        type: "about:blank",
        title: "Unprocessable Content",
        status: 422,
        detail: "Inget konto hos den här leverantören är kopplat till ditt NortFox ID.",
        code: "oidc-link-not-found",
      });
    });

    it("linkOidc without a verification, or with a wrong password, writes no link, uses no request and calls no provider", async () => {
      const { person, session } = await signedIn();
      const code = await linkCodeOf(server, idp, session, "test-idp", account("test-idp"));
      const fields = linkFields(code);
      const asked = idp.tokenRequests("test-idp");
      const events = (await eventsOf(person.id)).length;
      const without = await linkOidcWith(server, session, "test-idp", fields);
      expect(await problemIn(without)).toMatchObject({ status: 400, code: "invalid-request", errors: [{ code: "missing-field", pointer: "/verification" }] });
      const wrong = await linkOidcWith(server, session, "test-idp", { ...fields, verification: { password: "ett-fel-lösenord-här" } });
      expect(await problemIn(wrong)).toEqual({
        type: "about:blank",
        title: "Unprocessable Content",
        status: 422,
        detail: "Verifieringen misslyckades: lösenordet är fel.",
        code: "verification-failed",
        pointer: "/verification",
      });
      expect(idp.tokenRequests("test-idp")).toBe(asked);
      expect(await linksOf(person.id)).toEqual([]);
      expect((await requestOf(code.state))?.used).toBe(false);
      expect((await eventsOf(person.id)).length).toBe(events);
      // The wrong password counted in the verification counter.
      expect((await superuser.query<{ failures: number }>("SELECT failures FROM access.attempt_counters WHERE subject = $1 AND kind = 'verification'", [person.id])).rows).toEqual([{ failures: 1 }]);
    });

    it("the right password then links with the same code and state", async () => {
      const { person, session } = await signedIn();
      const id = account("test-idp", { email: "samma.kod@example.org" });
      const code = await linkCodeOf(server, idp, session, "test-idp", id);
      const fields = linkFields(code);
      expect((await linkOidcWith(server, session, "test-idp", { ...fields, verification: { password: "ett-fel-lösenord-här" } })).status).toBe(422);
      const asked = idp.tokenRequests("test-idp");
      expect((await linkOidcWith(server, session, "test-idp", { ...fields, verification: { password: person.password } })).status).toBe(204);
      // Only the call that links asks the provider, and uses the request.
      expect(idp.tokenRequests("test-idp")).toBe(asked + 1);
      expect((await requestOf(code.state))?.used).toBe(true);
      expect(await linksOf(person.id)).toEqual([{ provider: "test-idp", subject: id, account_label: "samma.kod@example.org", tid: null }]);
    });

    /** A server of the same install whose first password check lets the same session's changePassword replace the password meanwhile. */
    function replacingWhileChecked(person: TestIdentity, session: string): SignInApp {
      return signInApp(pool.database, {
        clock: server.clock,
        passwords: passwordsWith(async () => {
          expect((await profile.changePassword(server, session, { oldPassword: person.password, newPassword: "lösenordet-som-hann-före" })).status).toBe(204);
        }),
        options: { oidc: idp.providers() },
      });
    }

    it("a linkOidc whose check verified a password that the same session's change replaced since gets verification-failed, links nothing and leaves its request unused", async () => {
      const { person, session } = await signedIn();
      const code = await linkCodeOf(server, idp, session, "test-idp", account("test-idp"));
      const late = await linkOidcWith(replacingWhileChecked(person, session), session, "test-idp", { ...linkFields(code), verification: { password: person.password } });
      expect(await jsonOf(late, 422)).toMatchObject({ code: "verification-failed", pointer: "/verification" });
      expect(await linksOf(person.id)).toEqual([]);
      expect((await requestOf(code.state))?.used).toBe(false);
      expect((await eventsOf(person.id)).map((event) => event.kind)).not.toContain("oidc-linked");
    });

    it("an unlinkOidc whose check verified a password that the same session's change replaced since gets verification-failed, and the link stays", async () => {
      const { person, session, account: id } = await linked();
      const late = await unlinkOidcWith(replacingWhileChecked(person, session), session, "test-idp", { verification: { password: person.password } });
      expect(await jsonOf(late, 422)).toMatchObject({ code: "verification-failed", pointer: "/verification" });
      expect(await linksOf(person.id)).toEqual([{ provider: "test-idp", subject: id, account_label: expect.any(String) as unknown, tid: null }]);
      expect((await eventsOf(person.id)).map((event) => event.kind)).not.toContain("oidc-unlinked");
    });

    it("oidc-linked, oidc-unlinked and an OIDC sign-in in Kontoaktivitet name the provider and the label", async () => {
      const { person, session } = await signedIn();
      const id = account("plain-idp", { email: "konto.aktiv@example.org" });
      const code = await linkCodeOf(server, idp, session, "plain-idp", id);
      const fields = linkFields(code);
      expect((await writeLink(session, fields, person.password)).status).toBe(204);
      expect((await oidcSession(server, idp, "plain-idp", id)).length).toBeGreaterThan(0);
      expect((await unlinkOidcWith(server, session, "plain-idp", { verification: { password: person.password } })).status).toBe(204);
      const activity = await jsonOf<{ events: { kind: string; details: Record<string, string> }[] }>(await readAs(server, session, "/v1/me/activity"));
      const oidc = activity.events.filter((event) => event.kind.startsWith("oidc-") || event.details["method"] === "oidc").reverse();
      expect(oidc).toEqual([
        { kind: "oidc-linked", at: expect.any(String) as unknown, details: { provider: "plain-idp", accountLabel: "konto.aktiv@example.org" } },
        {
          kind: "sign-in",
          at: expect.any(String) as unknown,
          details: { method: "oidc", application: "web", outcome: "succeeded", ...NEW_DEVICE, provider: "plain-idp", accountLabel: "konto.aktiv@example.org" },
        },
        { kind: "oidc-unlinked", at: expect.any(String) as unknown, details: { provider: "plain-idp", accountLabel: "konto.aktiv@example.org" } },
      ]);
    });

    /** linkOidc of `fields`, with `password`. */
    function writeLink(session: string, fields: LinkCode, password: string): Promise<Response> {
      return linkOidcWith(server, session, "plain-idp", { ...fields, verification: { password } });
    }

    it("records the address of a link and an unlink when the server knows it", async () => {
      const { person, session } = await signedIn();
      const id = account("test-idp", { email: "adress@example.org" });
      const code = await linkCodeOf(server, idp, session, "test-idp", id);
      const fields = linkFields(code);
      const ip = { incoming: { socket: { remoteAddress: "198.51.100.9" } } };
      const send = (method: string, path: string, body: unknown) =>
        server.send(
          path,
          { method, headers: { origin: TEST_ORIGIN, "content-type": "application/json", "idempotency-key": randomUUID(), cookie: `__Host-nortfox-session=${session}` }, body: JSON.stringify(body) },
          ip,
        );
      expect((await send("POST", "/v1/me/oidc/test-idp", { ...fields, verification: { password: person.password } })).status).toBe(204);
      expect((await send("DELETE", "/v1/me/oidc/test-idp", { verification: { password: person.password } })).status).toBe(204);
      expect((await eventsOf(person.id)).slice(-2)).toEqual([
        { kind: "oidc-linked", details: { provider: "test-idp", accountLabel: "adress@example.org", ipAddress: "198.51.100.9" } },
        { kind: "oidc-unlinked", details: { provider: "test-idp", accountLabel: "adress@example.org", ipAddress: "198.51.100.9" } },
      ]);
    });

    it("unlinks an account of a provider that the providers file no longer names", async () => {
      const { person, session } = await linked("plain-idp");
      const without = signInApp(pool.database, { clock: server.clock, options: { oidc: idp.providers(idp.entries().filter((entry) => entry.kind !== "oidc" || entry.id !== "plain-idp")) } });
      expect(await problemIn(await startLink(without, session, "plain-idp"))).toEqual(NOT_CONFIGURED);
      expect((await unlinkOidcWith(without, session, "plain-idp", { verification: { password: person.password } })).status).toBe(204);
      expect(await linksOf(person.id)).toEqual([]);
    });

    it("refuses a link and a start whose session or request a parallel call ended, as the database tells it, and writes nothing", async () => {
      const { person, session } = await signedIn();
      const code = await linkCodeOf(server, idp, session, "test-idp", account("test-idp"));
      const fields = linkFields(code);
      const rewriting = appPoolRewriting(db, 2, (text) =>
        text.includes("access.link_oidc(") ? "SELECT NULL::uuid AS id" : text.includes("access.open_oidc_link(") ? "SELECT NULL::uuid AS id" : text,
      );
      const broken = signInApp(rewriting.database, { clock: server.clock, options: { oidc: idp.providers() } });
      try {
        expect(await problemIn(await linkOidcWith(broken, session, "test-idp", { ...fields, verification: { password: person.password } }))).toEqual(LINK_FAILED);
        expect((await requestOf(code.state))?.used).toBe(false);
        expect(await problemIn(await startLink(broken, session, "test-idp"))).toMatchObject({ status: 401, code: "authentication-required" });
        expect(await linksOf(person.id)).toEqual([]);
      } finally {
        await rewriting.pool.end();
      }
    });
  });

  // The ID token comes only from the provider's token endpoint, over TLS,
  // which stands in for its signature (OIDC Core 3.1.3.7 (6)): openid-client
  // checks its issuer, audience, times and nonce. One that fails a check is
  // the person's refusal, 422, and no fault of the install's.
  describe("the ID token's checks", () => {
    /** A server whose provider answers each token request with an ID token that `rewrite` made of the provider's. */
    function rewritingIdTokens(rewrite: Parameters<TestIdentityProvider["providersRewritingIdTokens"]>[0]): SignInApp {
      return signInApp(pool.database, { clock: server.clock, options: { oidc: idp.providersRewritingIdTokens(rewrite) } });
    }

    it("refuses an ID token past its time, at a sign-in and at a link, with 422, and opens, links and reports nothing", async () => {
      // An ID token that ended ten minutes ago, as the provider would sign it.
      const expired = rewritingIdTokens(({ header, claims }, signed) => {
        const now = Math.floor(Date.now() / 1000);
        return signed(header, { ...claims, iat: now - 20 * 60, exp: now - 10 * 60 });
      });
      const { account: id } = await linked();
      const before = await written();
      const signingIn = await oidcSignIn(expired, idp, "test-idp", id);
      await expectRefusedTo(signingIn.answer, "sign-in-failed");
      expect(await written()).toEqual(before);
      const { person, session } = await signedIn();
      const code = linkFields(await linkCodeOf(server, idp, session, "test-idp", account("test-idp")));
      expect(await problemIn(await linkOidcWith(expired, session, "test-idp", { ...code, verification: { password: person.password } }))).toEqual(LINK_FAILED);
      expect(await linksOf(person.id)).toEqual([]);
      expect(expired.reports).toEqual([]);
    });

    it("takes the ID token of the token endpoint's answer whatever its signature, as TLS stands in for it, and still checks its audience", async () => {
      const { account: id } = await linked();
      const unsigned = rewritingIdTokens(({ header, claims }, signed) => `${signed(header, claims).split(".").slice(0, 2).join(".")}.${randomUUID()}`);
      const answer = (await oidcSignIn(unsigned, idp, "test-idp", id)).answer;
      expect(answer.status).toBe(303);
      expect(setCookiesOf(answer)["__Host-nortfox-session"]?.value).toMatch(/^nfs_/);
      const elsewhere = rewritingIdTokens(({ header, claims }, signed) => signed(header, { ...claims, aud: "another-client" }));
      await expectRefusedTo((await oidcSignIn(elsewhere, idp, "test-idp", id)).answer, "sign-in-failed");
      expect([...unsigned.reports, ...elsewhere.reports]).toEqual([]);
    });
  });

  describe("an install's providers", () => {
    it("refuses each OIDC operation for a provider that the install does not set up, and writes nothing: the sign-in's send the browser to the login page", async () => {
      const { person, session } = await signedIn();
      const before = await written();
      const state = `nff_${"S".repeat(43)}`;
      await expectRefusedTo((await startOidc(server, "nowhere")).response, "oidc-not-configured");
      await expectRefusedTo(await callbackOidc(server, "nowhere", `?code=c0de&state=${state}`, undefined), "oidc-not-configured");
      expect(await problemIn(await startLink(server, session, "nowhere"))).toEqual(NOT_CONFIGURED);
      expect(await problemIn(await linkOidcWith(server, session, "nowhere", { code: "c0de", state, verification: { password: person.password } }))).toEqual(NOT_CONFIGURED);
      expect(await written()).toEqual(before);
      // An install with no providers file has none.
      const none = signInApp(pool.database, { clock: server.clock });
      await expectRefusedTo((await startOidc(none, "google")).response, "oidc-not-configured");
    });

    it("the production configuration refuses an http issuer", async () => {
      // The test identity provider itself, over http: openid-client refuses the issuer at discovery, before any request, and NortFox has no setting that allows it.
      const overHttp = idp.entries().map((entry) => (entry.kind === "oidc" && entry.id === "test-idp" ? { ...entry, issuer: idp.origin } : entry));
      for (const oidc of [new OidcProviders(overHttp), idp.providers(overHttp)]) {
        const production = signInApp(pool.database, { clock: server.clock, options: { oidc } });
        expect((await startOidc(production, "test-idp")).response.status).toBe(500);
        expect(production.reports.map((error) => (error as Error).message)).toEqual(["The OIDC provider test-idp failed at its discovery: openid-client's oauth_http_request_forbidden."]);
        production.reports.splice(0);
      }
    });

    // OIDC Core 9: a client that names no method authenticates with client_secret_basic, which every provider takes (RFC 6749 2.3.1).
    it("links and signs in at a provider of the install's own that takes the secret only by HTTP Basic, and at one that takes it only in the form", async () => {
      for (const [provider, method] of [
        ["test-idp", "client_secret_basic"],
        ["plain-idp", "client_secret_post"],
      ] as const) {
        const document = await idp.hereFetch(`${idp.issuerOf(provider)}/.well-known/openid-configuration`, { method: "GET", headers: {}, body: undefined, redirect: "manual" });
        expect(((await document.json()) as Record<string, unknown>)["token_endpoint_auth_methods_supported"], provider).toEqual([method]);
        const { person, account: id } = await linked(provider);
        expect(await linksOf(person.id), provider).toMatchObject([{ provider, subject: id }]);
        await oidcSession(server, idp, provider, id);
      }
    });

    it("links and signs in with HTTP Basic at a provider of the install's own whose discovery document names no method", async () => {
      const unnamed: CustomFetch = async (url, options) => {
        const answer = await idp.hereFetch(url, options);
        if (!new URL(url).pathname.endsWith("/.well-known/openid-configuration")) {
          return answer;
        }
        const metadata = (await answer.json()) as Record<string, unknown>;
        expect(metadata["token_endpoint_auth_methods_supported"]).toEqual(["client_secret_basic"]);
        delete metadata["token_endpoint_auth_methods_supported"];
        return Response.json(metadata, { headers: { "cache-control": "no-store" } });
      };
      const silent = signInApp(pool.database, { clock: server.clock, options: { oidc: new OidcProviders(idp.entries(), { fetch: unnamed }) } });
      const { person, session } = await signedIn(silent);
      const id = account("test-idp");
      await linkAccount(silent, idp, session, "test-idp", id, person.password);
      await oidcSession(silent, idp, "test-idp", id);
      expect(silent.reports).toEqual([]);
    });

    it("reports a provider that refuses the client's own secret with no secret, no code and no state, and answers 500", async () => {
      const { account: id } = await linked();
      const wrong = signInApp(pool.database, {
        clock: server.clock,
        options: { oidc: idp.providers(idp.entries().map((entry) => (entry.kind === "oidc" && entry.id === "test-idp" ? { ...entry, clientSecret: "a-wrong-made-up-secret" } : entry))) },
      });
      const started = await startOidc(wrong, "test-idp");
      const back = await backAt(wrong, await idp.browse(started.location, id));
      expect((await callbackOidc(wrong, "test-idp", back.search, started.login)).status).toBe(500);
      const reported = wrong.reports.map((error) => (error as Error).message);
      expect(reported).toEqual(["The OIDC provider test-idp failed at its token: the provider answered invalid_client."]);
      const text = JSON.stringify(wrong.reports) + String((wrong.reports[0] as Error).stack);
      for (const secret of [String(back.searchParams.get("code")), String(back.searchParams.get("state")), "a-wrong-made-up-secret"]) {
        expect(text).not.toContain(secret);
      }
      wrong.reports.splice(0);
    });

    it("reports a provider that does not answer, and tries its discovery again at the next use", async () => {
      const closed = await TestIdentityProvider.start(TEST_ORIGIN);
      const entries = closed.entries();
      await closed.close();
      const down = signInApp(pool.database, { clock: server.clock, options: { oidc: closed.providers(entries) } });
      expect((await startOidc(down, "test-idp")).response.status).toBe(500);
      expect((await startOidc(down, "test-idp")).response.status).toBe(500);
      expect(down.reports.map((error) => (error as Error).message)).toEqual([
        "The OIDC provider test-idp failed at its discovery: a typeerror.",
        "The OIDC provider test-idp failed at its discovery: a typeerror.",
      ]);
      down.reports.splice(0);
    });

    it("answers 500 for a sealed value that does not open with the install key, as the server's fault, and reports no secret", async () => {
      const { account: id } = await linked();
      const otherKey = new InstallKey(10, Buffer.from("another made-up install secret of a test, which no install holds", "utf8"));
      expect(TEST_INSTALL_KEY.keyId).toBe(9);
      const other = signInApp(pool.database, { clock: server.clock, options: { oidc: idp.providers(), installKey: otherKey } });
      const started = await startOidc(server, "test-idp");
      const back = await backAt(server, await idp.browse(started.location, id));
      expect((await callbackOidc(other, "test-idp", back.search, started.login)).status).toBe(500);
      expect(other.reports.map((error) => (error as Error).message)).toEqual([
        "A sealed value of an OIDC request does not open with the install secret of key id 10. Its sealed form names key id 9.",
      ]);
      other.reports.splice(0);
    });
  });

  it("leaves no token in an answer or a report, and no secret in clear in the database", async () => {
    expect(idp.nonces.length).toBeGreaterThan(0);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db, { passwords: people.map((person) => person.password) });
  });
});
