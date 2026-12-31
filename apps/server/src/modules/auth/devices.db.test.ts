// SPDX-License-Identifier: AGPL-3.0-only

// The device of a sign-in (issue 247, points 1 to 7 and 19 to 22), through
// the API and with a real database. Every way to sign in is on a device of
// the person's: a row for the device token that the browser holds, with the
// browser and the platform as two codes, and the time of its last use.
//
// - A right code is on the browser's device when a code of that person has
//   passed on it before, and on a new device, with a new token, otherwise.
// - BankID and a linked account are on the browser's device token, whoever
//   has it, in a row of the person's own. They never replace or renew the
//   cookie, set one only when the browser holds none, and never move the time
//   of a code. So a password on a device of theirs still asks for the code.
// - A mailed link's new password and the deletion of the identity take each
//   of the person's devices, whatever way made it.
// - A sign-in with a linked account that is away at its provider is told of a
//   device cookie that another sign-in in the browser sets meanwhile. It is
//   then on that device, and leaves the cookie as it is.
// - The sign-in's event in Kontoaktivitet says when its device is new, with
//   its two codes, and nothing of a device that the person had. No entry of
//   a behandlingshistorik holds anything of a device.
// - The User-Agent header's text is in no row, no answer and no report, and a
//   request after the sign-in writes nothing on the device.
//
// The browser's rules for a cookie that comes back from a provider are in
// oidc.db.test.ts, the code's own rule in two-step.db.test.ts, and BankID's in
// bankid-doors.db.test.ts. The people and the accounts are made up, and each
// personnummer is one of the fixture guard's list.

import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { appPool, appPoolRewriting, gate, problemIn, untilAtGate, type AppPool } from "../../../test/api.ts";
import { BANKID_PACE_MS, collectLogin, confirmLogin, freeNumber, startedLogin, turnOnBankId } from "../../../test/bankid.ts";
import { CLIENT_KINDS } from "../../../test/client-kinds.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { deleteIdentity } from "../../../test/identities.ts";
import { TestIdentityProvider } from "../../../test/identity-provider.ts";
import { aCompany, addMembership, changeMembership } from "../../../test/memberships.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../test/oauth.ts";
import { backAt, callbackOidc, expectRefusedTo, oidcSignIn, startOidc, type OidcStart, type StartedOidc } from "../../../test/oidc.ts";
import { resetTokenFor, signedOut } from "../../../test/profile.ts";
import {
  DAY,
  MINUTE,
  TEST_ORIGIN,
  addSignInIdentity,
  challengeOf,
  chooseCompany,
  codeOf,
  expectNoSecretsAtRestFromSignInApps,
  getAs,
  jsonOf,
  passwordStep,
  setCookiesOf,
  signInApp,
  testClock,
  totpStep,
  writeAs,
  wrongCodeOf,
  type Browser,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { tokenHash } from "../../auth/tokens.ts";
import { OidcProviders } from "./oidc.ts";

/** User-Agent headers in the form that browsers send, with made-up versions. */
const CHROME_ON_WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/501.2 (KHTML, like Gecko) Chrome/101.0.0.0 Safari/501.2";
const SAFARI_ON_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/501.2 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/501.2";

/** The browser of a sign-in: the device cookie and the login cookie that it holds, if any, and its User-Agent header. */
interface TestBrowser {
  readonly device?: string | undefined;
  readonly login?: string | undefined;
  readonly userAgent?: string;
}

/** A person who can sign in in every way: a password with a code, BankID, and a linked account. */
type Everyone = TestIdentity & { readonly personalIdentityNumber: string; readonly account: string };

/** A device as the database keeps it. */
interface DeviceRow {
  readonly id: string;
  readonly device_hash: Buffer;
  readonly browser: string;
  readonly platform: string;
  readonly last_totp_at: Date | null;
  readonly last_used_at: Date;
  readonly created_at: Date;
}

describe("the device of a sign-in", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let idp: TestIdentityProvider;
  let server: SignInApp;
  const people: TestIdentity[] = [];
  /** The identities of the test that runs, which give their personnummer back after it. */
  const holders: string[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 6);
    idp = await TestIdentityProvider.start(TEST_ORIGIN);
    server = signInApp(pool.database, { clock: testClock(new Date()), options: { oidc: idp.providers() } });
  });

  afterEach(async () => {
    for (const person of holders.splice(0)) {
      if ((await superuser.query("SELECT 1 FROM access.identities WHERE id = $1 AND status = 'active'", [person])).rowCount === 1) {
        await deleteIdentity(app, person);
      }
    }
  });

  afterAll(async () => {
    await idp.close();
    await pool.pool.end();
    await db.close();
  });

  /** A new person with a password, a code, BankID turned on unless `bankIdOn` is false, and a linked account; signed in nowhere. */
  async function everyone(bankIdOn = true): Promise<Everyone> {
    const personalIdentityNumber = await freeNumber(owner);
    const person = await addSignInIdentity(owner, { personalIdentityNumber });
    people.push(person);
    holders.push(person.id);
    if (bankIdOn) {
      await turnOnBankId(owner, person.id);
    }
    const { id: account } = idp.addAccount("test-idp", { id: `account-${randomUUID()}`, email: `${randomUUID().slice(0, 8)}@example.org` });
    await owner.query("INSERT INTO access.oidc_links (identity_id, provider, subject, account_label, linked_at) VALUES ($1, 'test-idp', $2, 'konto@example.org', $3)", [
      person.id,
      account,
      server.clock.now(),
    ]);
    return { ...person, personalIdentityNumber, account };
  }

  /** The browser as the helpers of the password and the code take it. */
  function browserOf({ device, login, userAgent }: TestBrowser): Browser {
    return { cookies: { ...(device === undefined ? {} : { device }), ...(login === undefined ? {} : { login }) }, ...(userAgent === undefined ? {} : { userAgent }) };
  }

  /** The answer of a sign-in with the password and a right code, a minute after the last sign-in. */
  async function withCode(person: Everyone, browser: TestBrowser = {}, target: SignInApp = server): Promise<Response> {
    target.clock.advance(MINUTE);
    const challenge = await challengeOf(await passwordStep(target, person.email, person.password, browserOf(browser)));
    return totpStep(target, challenge, codeOf(person, target.clock.now()), browserOf(browser));
  }

  /** The answer of a password step, a minute after the last sign-in. */
  function withPassword(person: Everyone, browser: TestBrowser = {}, target: SignInApp = server): Promise<Response> {
    target.clock.advance(MINUTE);
    return passwordStep(target, person.email, person.password, browserOf(browser));
  }

  /** The answer of a BankID sign-in's collect, and its order, a minute after the last sign-in. */
  async function collected(person: Everyone, browser: TestBrowser, target: SignInApp) {
    target.clock.advance(MINUTE);
    const order = await startedLogin(target, {}, browserOf(browser));
    target.bankId.complete(order, person.personalIdentityNumber);
    target.clock.advance(BANKID_PACE_MS);
    return { order, answer: await collectLogin(target, order.orderId, order.login, browser) };
  }

  /** The answer of a sign-in with BankID alone. */
  async function withBankId(person: Everyone, browser: TestBrowser = {}, target: SignInApp = server): Promise<Response> {
    return (await collected(person, browser, target)).answer;
  }

  /** The answer of the password step of a first BankID sign-in. */
  async function withBankIdStep(person: Everyone, browser: TestBrowser = {}, target: SignInApp = server): Promise<Response> {
    const { order, answer } = await collected(person, browser, target);
    expect(await jsonOf(answer)).toEqual({ status: "password-step" });
    expect(setCookiesOf(answer)).toEqual({});
    return confirmLogin(target, order.orderId, person.password, order.login, browser);
  }

  /** The answer of a sign-in with the linked account: its start in `browser`, and its return, which no Strict cookie follows. */
  async function withAccount(person: Everyone, browser: TestBrowser = {}, target: SignInApp = server): Promise<Response> {
    target.clock.advance(MINUTE);
    return (await oidcSignIn(target, idp, "test-idp", person.account, browser)).answer;
  }

  /** The details of the person's sign-ins in Kontoaktivitet, the oldest first. */
  async function signInsOf(person: { readonly id: string }): Promise<Record<string, unknown>[]> {
    await server.app.afterAnswer.idle();
    return (
      await superuser.query<{ details: Record<string, unknown> }>("SELECT details FROM access.account_events WHERE identity_id = $1 AND kind = 'sign-in' ORDER BY at, id", [person.id])
    ).rows.map((row) => row.details);
  }

  /** What the person's sign-ins say of their devices, the oldest first: each one's outcome, and its details of the device, or none. */
  async function devicesNamed(person: { readonly id: string }): Promise<Record<string, unknown>[]> {
    return (await signInsOf(person)).map((details) => Object.fromEntries(["outcome", "device", "browser", "platform"].filter((name) => name in details).map((name) => [name, details[name]])));
  }

  /** The ways to sign in that ask for no code, each with the method of its session, and whether the person's BankID is on before it. */
  const WITHOUT_CODE = [
    { way: "BankID", method: "bankid", bankIdOn: true, signIn: withBankId },
    { way: "a first BankID sign-in's password step", method: "bankid", bankIdOn: false, signIn: withBankIdStep },
    { way: "a linked account", method: "oidc", bankIdOn: true, signIn: withAccount },
  ] as const;

  /** The person's devices, the oldest first. */
  async function devicesOf(person: { readonly id: string }): Promise<DeviceRow[]> {
    return (
      await superuser.query<DeviceRow>(
        "SELECT id, device_hash, browser, platform, last_totp_at, last_used_at, created_at FROM access.known_devices WHERE identity_id = $1 ORDER BY created_at, id",
        [person.id],
      )
    ).rows;
  }

  /** The person's sessions, the oldest first: each one's method, its device, and whether it is live. */
  async function sessionsOf(person: { readonly id: string }): Promise<{ method: string; device_id: string | null; live: boolean }[]> {
    return (
      await superuser.query<{ method: string; device_id: string | null; live: boolean }>(
        "SELECT method, device_id, ended_at IS NULL AS live FROM access.sessions WHERE identity_id = $1 ORDER BY started_at, id",
        [person.id],
      )
    ).rows;
  }

  /** The device cookie that an answer that signed the person in sets, or none; after checking that it set a session cookie. */
  function deviceSetBy(answer: Response): string | undefined {
    const set = setCookiesOf(answer);
    expect(set["__Host-nortfox-session"]?.value).toMatch(/^nfs_/);
    return set["__Host-nortfox-device"]?.value;
  }

  /** The device cookie that an answer that signed the person in sets, after checking that it set one. */
  function newDeviceOf(answer: Response): string {
    const device = deviceSetBy(answer);
    expect(device).toMatch(/^nfd_[A-Za-z0-9_-]{43}$/);
    return String(device);
  }

  it("a password and a code are on a new device in a browser with none: its cookie is set, and the code's time is noted", async () => {
    const person = await everyone();
    const answer = await withCode(person, { userAgent: CHROME_ON_WINDOWS });
    const device = newDeviceOf(answer);
    const now = server.clock.now();
    const devices = await devicesOf(person);
    expect(devices).toEqual([
      { id: expect.any(String) as unknown, device_hash: tokenHash(device), browser: "chrome", platform: "windows", last_totp_at: now, last_used_at: now, created_at: now },
    ]);
    expect(await sessionsOf(person)).toEqual([{ method: "password-email", device_id: devices[0]?.id, live: true }]);
  });

  it("a password alone on that device is on the same device: its last use, its browser and its platform are written, and the code's time and the cookie stay", async () => {
    const person = await everyone();
    // A browser that says nothing of itself, as a device from before the migration.
    const device = newDeviceOf(await withCode(person));
    const [before] = await devicesOf(person);
    expect(before).toMatchObject({ browser: "unknown", platform: "unknown" });
    server.clock.advance(DAY);
    const answer = await withPassword(person, { device, userAgent: SAFARI_ON_IPHONE });
    expect(await jsonOf(answer.clone())).toEqual({ outcome: "signed-in" });
    expect(deviceSetBy(answer)).toBeUndefined();
    expect(await devicesOf(person)).toEqual([{ ...before, browser: "safari", platform: "iphone", last_used_at: server.clock.now() }]);
    // One device with two live sign-ins.
    const sessions = await sessionsOf(person);
    expect(sessions.map((session) => [session.device_id, session.live])).toEqual([
      [before?.id, true],
      [before?.id, true],
    ]);
  });

  it("a right code on the person's device moves the code's time and the last use, and keeps the cookie", async () => {
    const person = await everyone();
    const device = newDeviceOf(await withCode(person, { userAgent: CHROME_ON_WINDOWS }));
    const [before] = await devicesOf(person);
    server.clock.advance(100 * DAY);
    expect(deviceSetBy(await withCode(person, { device, userAgent: CHROME_ON_WINDOWS }))).toBeUndefined();
    const now = server.clock.now();
    expect(await devicesOf(person)).toEqual([{ ...before, last_totp_at: now, last_used_at: now }]);
  });

  describe.each(WITHOUT_CODE)("a sign-in with $way", ({ method, bankIdOn, signIn }) => {
    it("is on a new device in a browser with none: its cookie is set, for as long as after a code, and no code's time is noted", async () => {
      const person = await everyone(bankIdOn);
      const answer = await signIn(person, { userAgent: SAFARI_ON_IPHONE });
      const device = newDeviceOf(answer);
      expect(setCookiesOf(answer)["__Host-nortfox-device"]?.attributes).toEqual(["Path=/", "Max-Age=34560000", "Secure", "HttpOnly", "SameSite=Strict"]);
      const now = server.clock.now();
      const devices = await devicesOf(person);
      expect(devices).toEqual([
        { id: expect.any(String) as unknown, device_hash: tokenHash(device), browser: "safari", platform: "iphone", last_totp_at: null, last_used_at: now, created_at: now },
      ]);
      expect(await sessionsOf(person)).toEqual([{ method, device_id: devices[0]?.id, live: true }]);
    });

    it("is on the person's own device in the browser that holds its cookie: the last use is written, and neither the cookie nor the code's time moves", async () => {
      const person = await everyone(bankIdOn);
      const device = newDeviceOf(await withCode(person, { userAgent: CHROME_ON_WINDOWS }));
      const [before] = await devicesOf(person);
      server.clock.advance(DAY);
      const answer = await signIn(person, { device, userAgent: SAFARI_ON_IPHONE });
      expect(deviceSetBy(answer)).toBeUndefined();
      expect(await devicesOf(person)).toEqual([{ ...before, browser: "safari", platform: "iphone", last_used_at: server.clock.now() }]);
      expect((await sessionsOf(person)).at(-1)).toEqual({ method, device_id: before?.id, live: true });
      // The device skips the code as it did, for the rest of its 90 days, and not a day more for the sign-in in between.
      expect(await jsonOf(await withPassword(person, { device }))).toEqual({ outcome: "signed-in" });
      server.clock.advance(89 * DAY);
      expect(await jsonOf(await withPassword(person, { device }))).toMatchObject({ outcome: "totp-required" });
    });

    it("never makes a password sign-in there skip the code, and the first code there makes a new device with a cookie of its own", async () => {
      const person = await everyone(bankIdOn);
      const first = newDeviceOf(await signIn(person, { userAgent: CHROME_ON_WINDOWS }));
      const [before] = await devicesOf(person);
      expect(await jsonOf(await withPassword(person, { device: first }))).toMatchObject({ outcome: "totp-required" });
      const second = newDeviceOf(await withCode(person, { device: first, userAgent: CHROME_ON_WINDOWS }));
      expect(second).not.toBe(first);
      // The first device is as it was, and the new one has the code's time.
      const [kept, made, ...more] = await devicesOf(person);
      expect(kept).toEqual(before);
      expect(made).toMatchObject({ device_hash: tokenHash(second), last_totp_at: server.clock.now() });
      expect(more).toEqual([]);
      // Whoever has the first device's token still needs a code, and the browser with the new one does not.
      expect(await jsonOf(await withPassword(person, { device: first }))).toMatchObject({ outcome: "totp-required" });
      expect(await jsonOf(await withPassword(person, { device: second }))).toEqual({ outcome: "signed-in" });
    });

    it("in a browser that holds another person's device is on a device of the person's own with the same token, and the other keeps the code's 90 days", async () => {
      const [other, person] = [await everyone(), await everyone(bankIdOn)];
      const device = newDeviceOf(await withCode(other, { userAgent: CHROME_ON_WINDOWS }));
      const others = await devicesOf(other);
      expect(deviceSetBy(await signIn(person, { device, userAgent: CHROME_ON_WINDOWS }))).toBeUndefined();
      const [own, ...more] = await devicesOf(person);
      expect(more).toEqual([]);
      expect(own).toMatchObject({ device_hash: tokenHash(device), last_totp_at: null, last_used_at: server.clock.now() });
      expect(own?.id).not.toBe(others[0]?.id);
      expect(await sessionsOf(person)).toEqual([{ method, device_id: own?.id, live: true }]);
      expect(await devicesOf(other)).toEqual(others);
      // The other person's password signs in at once there, and this person's asks for the code.
      expect(await jsonOf(await withPassword(other, { device }))).toEqual({ outcome: "signed-in" });
      expect(await jsonOf(await withPassword(person, { device }))).toMatchObject({ outcome: "totp-required" });
    });

    it("in a browser whose device is forgotten makes a device with the token that the browser holds, and keeps the cookie", async () => {
      const person = await everyone(bankIdOn);
      const forgotten = `nfd_${"R".repeat(43)}`;
      expect(deviceSetBy(await signIn(person, { device: forgotten }))).toBeUndefined();
      const [device, ...more] = await devicesOf(person);
      expect(more).toEqual([]);
      expect(device).toMatchObject({ device_hash: tokenHash(forgotten), last_totp_at: null });
      expect(await jsonOf(await withPassword(person, { device: forgotten }))).toMatchObject({ outcome: "totp-required" });
    });

    it("takes a cookie that is no device token as none, and sets one", async () => {
      const person = await everyone(bankIdOn);
      const device = newDeviceOf(await signIn(person, { device: `nfs_${"A".repeat(43)}` }));
      expect((await devicesOf(person)).map((row) => row.device_hash)).toEqual([tokenHash(device)]);
    });
  });

  describe("the event of a sign-in in Kontoaktivitet", () => {
    /** What a sign-in on a new device says of it, from the header of Chrome on Windows. */
    const NEW = { outcome: "succeeded", device: "new", browser: "chrome", platform: "windows" };
    /** What one on a device that the person has says of it. */
    const KNOWN = { outcome: "succeeded" };
    const userAgent = CHROME_ON_WINDOWS;

    it("says that the device of a password and a code is new, with its browser and its platform, and nothing of it once the person has it", async () => {
      const person = await everyone();
      const device = newDeviceOf(await withCode(person, { userAgent }));
      expect(deviceSetBy(await withPassword(person, { device, userAgent }))).toBeUndefined();
      // Past the 90 days the code comes again, and the device is still the person's.
      server.clock.advance(100 * DAY);
      expect(deviceSetBy(await withCode(person, { device, userAgent }))).toBeUndefined();
      expect(await devicesNamed(person)).toEqual([NEW, KNOWN, KNOWN]);
      // The other facts of a sign-in stand beside the device's, as before.
      expect((await signInsOf(person))[0]).toEqual({ method: "password-email", secondStep: "totp", application: "web", ...NEW });
    });

    it.each(WITHOUT_CODE)("says the same of a sign-in with $way", async ({ way, bankIdOn, signIn }) => {
      const person = await everyone(bankIdOn);
      const device = newDeviceOf(await signIn(person, { userAgent }));
      // A first BankID sign-in's password step comes once, so the next is BankID alone.
      deviceSetBy(await (way === "a first BankID sign-in's password step" ? withBankId : signIn)(person, { device, userAgent }));
      expect(await devicesNamed(person)).toEqual([NEW, KNOWN]);
    });

    it.each(WITHOUT_CODE)("says that the person's first code is on a new device, in a browser where they have only signed in with $way", async ({ bankIdOn, signIn }) => {
      const person = await everyone(bankIdOn);
      const device = newDeviceOf(await signIn(person, { userAgent }));
      newDeviceOf(await withCode(person, { device, userAgent }));
      expect(await devicesNamed(person)).toEqual([NEW, NEW]);
    });

    it.each(WITHOUT_CODE)("says that the device is new for the person in a browser where another person has signed in before, with $way", async ({ bankIdOn, signIn }) => {
      const [other, person] = [await everyone(), await everyone(bankIdOn)];
      const device = newDeviceOf(await withCode(other, { userAgent }));
      expect(deviceSetBy(await signIn(person, { device, userAgent }))).toBeUndefined();
      expect(deviceSetBy(await withPassword(other, { device, userAgent }))).toBeUndefined();
      expect(await devicesNamed(person)).toEqual([NEW]);
      expect(await devicesNamed(other)).toEqual([NEW, KNOWN]);
    });

    it("says unknown twice of a new device whose browser says nothing of itself", async () => {
      const person = await everyone();
      newDeviceOf(await withBankId(person));
      expect(await devicesNamed(person)).toEqual([{ ...NEW, browser: "unknown", platform: "unknown" }]);
    });

    it("says new once of two sign-ins at once in one browser", async () => {
      const person = await everyone();
      const device = `nfd_${"U".repeat(43)}`;
      await Promise.all([withAccount(person, { device, userAgent }), withAccount(person, { device, userAgent })]);
      expect((await devicesNamed(person)).map((details) => details["device"] ?? "").sort()).toEqual(["", "new"]);
    });

    it("says nothing of a device when the sign-in failed, and no entry of a behandlingshistorik holds one, of a right or a failed sign-in", async () => {
      const person = await everyone(false);
      const company = await aCompany(app);
      const membership = await addMembership(app, owner, company, { user: person.id });
      try {
        /** Chooses the company in the session that the answer opened, which writes the sign-in's entry there, and gives the answer. */
        const inCompany = async (answer: Response): Promise<Response> => {
          expect((await chooseCompany(server, setCookiesOf(answer)["__Host-nortfox-session"]?.value ?? "", company.id)).status).toBe(200);
          return answer;
        };
        const browser = browserOf({ userAgent });
        // Each way that can fail for a person whom NortFox knows: a wrong password at BankID's step, a wrong password, and a wrong code.
        const { order } = await collected(person, { userAgent }, server);
        expect((await confirmLogin(server, order.orderId, "fel-lösenord-här", order.login, { userAgent })).status).toBe(422);
        await server.app.afterAnswer.idle();
        server.clock.advance(MINUTE);
        expect((await passwordStep(server, person.email, "fel-lösenord-här", browser)).status).toBe(422);
        await server.app.afterAnswer.idle();
        server.clock.advance(MINUTE);
        const challenge = await challengeOf(await passwordStep(server, person.email, person.password, browser));
        expect((await totpStep(server, challenge, wrongCodeOf(person, server.clock.now()), browser)).status).toBe(422);
        await server.app.afterAnswer.idle();
        // Every way that passes, each on a new device, and a password on a known one.
        await inCompany(await withBankIdStep(person, { userAgent }));
        await inCompany(await withBankId(person, { userAgent }));
        await inCompany(await withAccount(person, { userAgent }));
        const device = newDeviceOf(await inCompany(await withCode(person, { userAgent })));
        await inCompany(await withPassword(person, { device, userAgent }));

        const failed = { outcome: "failed" };
        expect(await devicesNamed(person)).toEqual([failed, failed, failed, NEW, NEW, NEW, NEW, KNOWN]);
        const entries = await superuser.query<{ outcome: string; row: string }>(
          "SELECT details ->> 'outcome' AS outcome, to_jsonb(e)::text AS row FROM access.events AS e WHERE company_id = $1 AND heading = 'sign-in' ORDER BY at, id",
          [company.id],
        );
        // One entry of each failure, since each is at least a minute after the one before, and one of each choice of the company.
        expect(entries.rows.map((entry) => entry.outcome)).toEqual(["failed", "failed", "failed", ...Array.from({ length: 5 }, () => "succeeded")]);
        const history = await superuser.query<{ row: string }>("SELECT to_jsonb(h)::text AS row FROM audit.history AS h WHERE company_id = $1", [company.id]);
        expect(history.rows.length).toBeGreaterThan(entries.rows.length);
        for (const { row } of [...entries.rows, ...history.rows]) {
          expect(row).not.toMatch(/"device"|browser|platform|chrome|windows/i);
        }
      } finally {
        // An identity with a membership is not deleted, and the test's end deletes this one to free its personnummer.
        await changeMembership(app, company, membership, "status = 'removed'");
      }
    });
  });

  // The device cookie is SameSite=Strict, so it does not come back with the browser from a provider: the return cannot see one that another
  // tab's sign-in set meanwhile. The login cookie, which is Lax, comes with every request, so that sign-in tells the login requests of its
  // browser of the device (issue 247, point 5).
  describe("a linked account's sign-in that is away at its provider while another sign-in sets the browser's device cookie", () => {
    /** The start of a sign-in in a browser with no device cookie, from the login page or a client's consent page. */
    async function away(options: OidcStart = {}): Promise<StartedOidc> {
      server.clock.advance(MINUTE);
      const started = await startOidc(server, "test-idp", { site: "same-origin", ...options });
      expect(setCookiesOf(started.response)["__Host-nortfox-device"]).toBeUndefined();
      return started;
    }

    /** The answer of its return, after the person's press at the provider: no Strict cookie follows it. */
    async function returned(person: Everyone, started: StartedOidc, target: SignInApp = server): Promise<Response> {
      const back = await backAt(target, await idp.browse(started.location, person.account));
      return callbackOidc(target, "test-idp", back.search, started.login, undefined, { site: "cross-site" });
    }

    it.each([{ way: "a password and a code", bankIdOn: true, signIn: withCode }, ...WITHOUT_CODE.filter(({ method }) => method === "bankid")])(
      "is on that device in a row of the person's own, and leaves the cookie as it is, after $way",
      async ({ bankIdOn, signIn }) => {
        const [person, other] = [await everyone(), await everyone(bankIdOn)];
        const started = await away();
        const device = newDeviceOf(await signIn(other, { login: started.login }));
        const others = await devicesOf(other);
        expect(deviceSetBy(await returned(person, started))).toBeUndefined();
        expect(await devicesOf(person)).toEqual([expect.objectContaining({ device_hash: tokenHash(device), last_totp_at: null })]);
        expect(await devicesOf(other)).toEqual(others);
      },
    );

    it("does not take another person's 90 days: their next password there asks for no code, and is not on a new device", async () => {
      const [person, other] = [await everyone(), await everyone()];
      const started = await away();
      const device = newDeviceOf(await withCode(other, { login: started.login }));
      // The cookie that the browser holds in the end: the return's, when it sets one.
      const last = deviceSetBy(await returned(person, started)) ?? device;
      expect(await jsonOf(await withPassword(other, { device: last }))).toEqual({ outcome: "signed-in" });
      expect(await devicesNamed(other)).toEqual([expect.objectContaining({ device: "new" }), { outcome: "succeeded" }]);
    });

    it("is told also when the code passes while the server waits for the provider's answer to the exchange", async () => {
      const [person, other] = [await everyone(), await everyone()];
      const exchange = gate();
      const holding = new OidcProviders(idp.entries(), {
        fetch: async (url, options) => {
          const answer = await idp.hereFetch(url, options);
          if (new URL(url).pathname.endsWith("/token")) {
            await exchange.pass();
          }
          return answer;
        },
      });
      const slow = signInApp(pool.database, { clock: server.clock, options: { oidc: holding } });
      const started = await away();
      const returning = returned(person, started, slow);
      try {
        await untilAtGate(exchange, returning);
        const device = newDeviceOf(await withCode(other, { login: started.login }));
        exchange.open();
        expect(deviceSetBy(await returning)).toBeUndefined();
        expect((await devicesOf(person)).map((row) => row.device_hash)).toEqual([tokenHash(device)]);
      } finally {
        exchange.open();
        await returning;
      }
    });

    it.each(CLIENT_KINDS)(
      "is told by another such sign-in at the consent page of $named, which keeps the login cookie: one of the two sets the cookie, and both are on its device",
      async ({ register, open }) => {
        const [person, other] = [await everyone(), await everyone()];
        const request = await open(server, await register(server, app));
        const atStep = { login: request.binding, authorizationRequestId: request.request };
        const [first, second] = [await away(atStep), await away(atStep)];
        expect([first.login, second.login]).toEqual([request.binding, request.binding]);
        const device = newDeviceOf(await returned(person, first));
        expect(deviceSetBy(await returned(other, second))).toBeUndefined();
        expect((await devicesOf(other)).map((row) => row.device_hash)).toEqual([tokenHash(device)]);
        // Two that come back at once: neither waits for the other in a circle.
        const [third, fourth] = [await away(atStep), await away(atStep)];
        const answers = await Promise.all([returned(person, third), returned(other, fourth)]);
        const set = answers.map(deviceSetBy).filter((token) => token !== undefined);
        expect(set).toHaveLength(1);
        const hash = tokenHash(set[0] ?? "");
        expect([(await devicesOf(person)).at(-1)?.device_hash, (await devicesOf(other)).at(-1)?.device_hash]).toEqual([hash, hash]);
      },
    );

    it("sets its own cookie when the other sign-in was in another browser", async () => {
      const [person, other] = [await everyone(), await everyone()];
      const [started, elsewhere] = [await away(), await away()];
      for (const browser of [{}, { login: elsewhere.login }]) {
        newDeviceOf(await withCode(other, browser));
      }
      const device = newDeviceOf(await returned(person, started));
      expect((await devicesOf(person)).map((row) => row.device_hash)).toEqual([tokenHash(device)]);
    });
  });

  describe("the devices of every way to sign in", () => {
    /** A person with four devices: one after a code, and one of each way that asks for none, each in a browser of its own; with the session after the code. */
    async function withFourDevices(): Promise<{ readonly person: Everyone; readonly session: string; readonly byBankId: string }> {
      const person = await everyone(false);
      newDeviceOf(await withBankIdStep(person));
      const byBankId = newDeviceOf(await withBankId(person));
      newDeviceOf(await withAccount(person));
      const session = setCookiesOf(await withCode(person))["__Host-nortfox-session"]?.value ?? "";
      expect((await devicesOf(person)).map((device) => device.last_totp_at === null)).toEqual([true, true, true, false]);
      return { person, session, byBankId };
    }

    it("go when a mailed link sets a new password, and the next BankID sign-in in such a browser is on a new one", async () => {
      const { person, byBankId } = await withFourDevices();
      const token = await resetTokenFor(server, person.email);
      expect((await signedOut.resetPassword(server, token, "efter-återställningen")).status).toBe(204);
      expect(await devicesOf(person)).toEqual([]);
      expect((await sessionsOf(person)).map((session) => session.live)).toEqual([false, false, false, false]);
      expect(deviceSetBy(await withBankId(person, { device: byBankId }))).toBeUndefined();
      expect(await devicesOf(person)).toEqual([expect.objectContaining({ device_hash: tokenHash(byBankId), created_at: server.clock.now(), last_totp_at: null })]);
    });

    it("go when the person deletes their identity", async () => {
      const { person, session } = await withFourDevices();
      expect((await writeAs(server, session, "DELETE", "/v1/me", { confirmation: true, verification: { password: person.password } })).status).toBe(204);
      expect(await devicesOf(person)).toEqual([]);
      expect(await sessionsOf(person)).toEqual([]);
    });
  });

  it("two people who both use a code in one browser each get a new device at their first code there, and the last code has the cookie", async () => {
    const [first, second] = [await everyone(), await everyone()];
    const firsts = newDeviceOf(await withCode(first));
    const before = await devicesOf(first);
    const seconds = newDeviceOf(await withCode(second, { device: firsts }));
    expect(seconds).not.toBe(firsts);
    expect(await devicesOf(first)).toEqual(before);
    const again = newDeviceOf(await withCode(first, { device: seconds }));
    expect((await devicesOf(first)).map((device) => device.device_hash)).toEqual([tokenHash(firsts), tokenHash(again)]);
    expect((await devicesOf(second)).map((device) => device.device_hash)).toEqual([tokenHash(seconds)]);
  });

  it("two sign-ins at once in one browser are on one device", async () => {
    const person = await everyone();
    const device = `nfd_${"T".repeat(43)}`;
    const [one, other] = await Promise.all([withAccount(person, { device }), withAccount(person, { device })]);
    expect([deviceSetBy(one), deviceSetBy(other)]).toEqual([undefined, undefined]);
    const devices = await devicesOf(person);
    expect(devices).toHaveLength(1);
    expect((await sessionsOf(person)).map((session) => session.device_id)).toEqual([devices[0]?.id, devices[0]?.id]);
  });

  it("the text of the User-Agent header is in no row, no answer and no report, after every right and every failed sign-in", async () => {
    // A word that no browser sends, inside a header that tells of Chrome on Windows.
    const marker = "made-up-agent-word";
    const userAgent = CHROME_ON_WINDOWS.replace("x64", marker);
    const person = await everyone();
    const [first, second] = [await everyone(false), await everyone(false)];
    const device = newDeviceOf(await withCode(person, { userAgent }));
    deviceSetBy(await withPassword(person, { userAgent, device }));
    deviceSetBy(await withBankId(person, { userAgent }));
    deviceSetBy(await withAccount(person, { userAgent }));
    deviceSetBy(await withBankIdStep(first, { userAgent }));
    // Each way refused: a wrong password, a wrong code, an order that failed, a wrong password at BankID's step, and an account that nobody linked.
    server.clock.advance(MINUTE);
    const browser = browserOf({ userAgent });
    expect((await passwordStep(server, person.email, "fel-lösenord-här", browser)).status).toBe(422);
    server.clock.advance(MINUTE);
    const challenge = await challengeOf(await passwordStep(server, person.email, person.password, browser));
    expect((await totpStep(server, challenge, wrongCodeOf(person, server.clock.now()), browser)).status).toBe(422);
    const order = await startedLogin(server, {}, browser);
    server.bankId.fail(order);
    server.clock.advance(BANKID_PACE_MS);
    expect(await jsonOf(await collectLogin(server, order.orderId, order.login, { userAgent }))).toMatchObject({ status: "failed" });
    const step = await collected(second, { userAgent }, server);
    expect((await confirmLogin(server, step.order.orderId, "fel-lösenord-här", step.order.login, { userAgent })).status).toBe(422);
    const { id: stranger } = idp.addAccount("test-idp", { id: `account-${randomUUID()}`, email: "ingen@example.org" });
    await expectRefusedTo((await oidcSignIn(server, idp, "test-idp", stranger, { userAgent })).answer, "oidc-account-not-linked");
    await server.app.afterAnswer.idle();

    const tables = await superuser.query<{ name: string }>(
      `SELECT pg_catalog.quote_ident(n.nspname) || '.' || pg_catalog.quote_ident(c.relname) AS name
       FROM pg_catalog.pg_class AS c JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
       WHERE c.relkind IN ('r', 'p') AND n.nspname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1`,
    );
    /** The tables where a row holds `word`, in clear or as the hexadecimal of its bytes. */
    const holding = async (word: string): Promise<string[]> => {
      const found: string[] = [];
      for (const { name } of tables.rows) {
        const rows = await superuser.query(`SELECT 1 FROM ${name} AS t WHERE strpos(lower(to_jsonb(t)::text), $1) > 0 OR strpos(to_jsonb(t)::text, $2) > 0 LIMIT 1`, [
          word.toLowerCase(),
          Buffer.from(word, "utf8").toString("hex"),
        ]);
        found.push(...(rows.rowCount === 0 ? [] : [name]));
      }
      return found;
    };
    // The search finds what is there: the person's address, and the platform's code on the device.
    expect(await holding(person.email)).toEqual(["access.identities"]);
    expect(await holding("windows")).toContain("access.known_devices");
    expect(await holding(marker)).toEqual([]);
    expect(server.bodies.filter((body) => body.toLowerCase().includes(marker))).toEqual([]);
    expect(server.reports).toEqual([]);
  });

  it("a request after the sign-in writes nothing on the device, also when it is noted on the session", async () => {
    const person = await everyone();
    const session = setCookiesOf(await withBankId(person, { userAgent: CHROME_ON_WINDOWS }))["__Host-nortfox-session"]?.value ?? "";
    const before = await devicesOf(person);
    const lastSeen = async (): Promise<Date | undefined> =>
      (await superuser.query<{ last_seen_at: Date }>("SELECT last_seen_at FROM access.sessions WHERE token_hash = $1", [tokenHash(session)])).rows[0]?.last_seen_at;
    for (let request = 1; request <= 4; request += 1) {
      server.clock.advance(MINUTE / 2);
      expect((await getAs(server, session, "/v1/session", { userAgent: SAFARI_ON_IPHONE })).status).toBe(200);
    }
    // The session's own time of the last request is noted, at most once a minute.
    expect(await lastSeen()).toEqual(server.clock.now());
    expect(await devicesOf(person)).toEqual(before);
  });

  // The transaction of each sign-in holds the identity active before it asks for the device, so the database gives none only for an identity
  // that a deletion holds, which it never is by then. A pool that rewrites the call makes it, to show that the sign-in then opens nothing.
  it("opens no session and sets no cookie when the database gives no device, and each way answers as for a sign-in that failed", async () => {
    const rewriting = appPoolRewriting(db, 2, (text) => (text.includes("access.remember_device(") ? "SELECT NULL::uuid AS device_id, false AS made WHERE false" : text));
    const broken = signInApp(rewriting.database, { clock: server.clock, options: { oidc: idp.providers() } });
    try {
      const person = await everyone();
      const device = newDeviceOf(await withCode(person));
      const first = await everyone(false);
      const before = [await devicesOf(person), await sessionsOf(person), await devicesOf(first), await sessionsOf(first)];
      const refused = [
        await withCode(person, {}, broken),
        await withPassword(person, { device }, broken),
        await withBankId(person, {}, broken),
        await withBankIdStep(first, {}, broken),
      ];
      for (const answer of refused) {
        expect(answer.status).toBe(422);
        expect((await problemIn(answer)).code).toBe("sign-in-failed");
        expect(setCookiesOf(answer)).toEqual({});
      }
      await expectRefusedTo(await withAccount(person, {}, broken), "sign-in-failed");
      expect([await devicesOf(person), await sessionsOf(person), await devicesOf(first), await sessionsOf(first)]).toEqual(before);
      expect((await superuser.query("SELECT bankid_enabled_at FROM access.identities WHERE id = $1", [first.id])).rows).toEqual([{ bankid_enabled_at: null }]);
      // The right code was no wrong one: the person has the whole of the code's attempts left.
      expect((await superuser.query("SELECT 1 FROM access.attempt_counters WHERE subject = $1 AND kind = 'totp'", [person.id])).rowCount).toBe(0);
      expect(broken.reports).toEqual([]);
    } finally {
      await rewriting.pool.end();
    }
  });

  it("leaves no token but those issued in an answer or a report, and no secret in clear in the database", async () => {
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db, { passwords: people.map((person) => person.password) });
  });
});
