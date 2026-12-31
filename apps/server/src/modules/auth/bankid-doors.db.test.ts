// SPDX-License-Identifier: AGPL-3.0-only

// The doors that BankID keeps shut (issue section 8, items 2 and 5, and its
// last paragraph; slice 2f, part 4): R5's half and O7's half, through the
// API, with BankID orders that the real provider completed against the
// stand-in of BankID's relying party API. BankID gives out no other way to
// sign in and resets none:
//
// - resetPassword takes only the mailed link: no field of its body takes a
//   BankID order, and the link alone sets a new password.
// - createRecoveryCode refuses a BankID order with 400 invalid-request: it
//   takes the password alone.
// - useRecoveryCode takes no BankID order in place of the recovery code.
// - acceptInvitation and completeSetup take no BankID order.
// - A BankID sign-in never replaces or renews the known-device cookie: not
//   at its start, its collect, the first BankID login's password step or its
//   cancel (cancelBankIdLogin, of a pending order and of one at the password
//   step). It sets one only when the browser holds none, for a new device
//   where no code has passed, and the known device's last TOTP step stays as
//   it was.
//
// That no reset page, recovery screen or invitation page offers BankID is
// part 5's browser test. The people are made up, each personnummer is one of
// the fixture guard's list, and each address is of the documentation ranges.

import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool } from "../../../test/api.ts";
import { collectLogin, confirmLogin, freeNumber, startLogin, startedLogin, turnOnBankId, type BankIdOrderAnswer } from "../../../test/bankid.ts";
import { standInApp, standInSignIn, standInVerifiedOrder, type StandInApp } from "../../../test/bankid-stand-in-app.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { deleteIdentity } from "../../../test/identities.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../test/oauth.ts";
import { profile, resetTokenFor, signedOut } from "../../../test/profile.ts";
import { expectNoBankIdTokensInAnswers, expectNoSecretsInAnswers } from "../../../test/secrets.ts";
import {
  MINUTE,
  SECOND,
  TEST_ORIGIN,
  addSignInIdentity,
  expectNoSecretsAtRestFromSignInApps,
  jsonOf,
  passwordStep,
  postAsBrowser,
  sendAsBrowser,
  setCookiesOf,
  signIn,
  signInApp,
  testClock,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { apiCompany, calls, invite, sessionIn, type ApiCompany } from "../../../test/users.ts";
import { tokenHash } from "../../auth/tokens.ts";
import { createSetupLink } from "../../setup.ts";

/** The field problems of a 400 answer, as their code and their pointer, sorted. */
async function fieldProblems(response: Response): Promise<string[]> {
  const problem = await jsonOf<{ code: string; errors: readonly { code: string; pointer: string }[] }>(response, 400);
  expect(problem.code).toBe("invalid-request");
  return problem.errors.map((each) => `${each.code} ${each.pointer}`).sort();
}

describe("the doors that BankID keeps shut, through the real provider", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let bankId: StandInApp;
  /** A company whose creator, a system administrator, invites. */
  let alfa: ApiCompany;
  const people: TestIdentity[] = [];
  /** The identities of the test that runs, which give their personnummer back after it. */
  const holders: TestIdentity[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    // The database stamps an invitation's time with its own clock, so the server's starts at the same time.
    bankId = await standInApp(pool.database, { clock: testClock(new Date()) });
    alfa = await apiCompany(bankId.server, { app, owner });
    people.push(alfa.creator);
  });

  afterEach(async () => {
    // Each personnummer of the fixture guard's list serves one identity at a time: the identity is deleted, which frees it. No person here joins a company.
    for (const person of holders.splice(0)) {
      if ((await superuser.query("SELECT 1 FROM access.identities WHERE id = $1 AND status = 'active'", [person.id])).rowCount === 1) {
        await deleteIdentity(app, person.id);
      }
    }
  });

  afterAll(async () => {
    await bankId.close();
    await pool.pool.end();
    await db.close();
  });

  /** A new person with a free personnummer, and BankID on unless `bankIdOn` is false. */
  async function bankIdPerson(bankIdOn = true): Promise<TestIdentity & { readonly personalIdentityNumber: string }> {
    const personalIdentityNumber = await freeNumber(owner);
    const person = await addSignInIdentity(owner, { personalIdentityNumber });
    if (bankIdOn) {
      await turnOnBankId(owner, person.id);
    }
    people.push(person);
    holders.push(person);
    return { ...person, personalIdentityNumber };
  }

  /** A person signed in with BankID through the stand-in, with an order that the stand-in completed for a change of the name, unused. */
  async function withCompleteOrder(): Promise<{ readonly person: TestIdentity & { readonly personalIdentityNumber: string }; readonly session: string; readonly orderId: string }> {
    const person = await bankIdPerson();
    bankId.server.clock.advance(MINUTE);
    const session = await standInSignIn(bankId, person);
    const order = await standInVerifiedOrder(bankId, session, person.personalIdentityNumber, "updateMe", { firstName: "Alva", lastName: "Dörr" });
    expect(order.collected).toEqual({ status: "complete" });
    return { person, session, orderId: order.orderId };
  }

  /** The person's password hash, sessions, recovery codes, known devices and BankID orders: what a reset or a recovery would change, or a refused call would use up. */
  async function accessRows(person: string): Promise<string> {
    const found = await superuser.query<{ rows: string }>(
      `SELECT pg_catalog.jsonb_build_array(
         (SELECT pg_catalog.jsonb_agg(o ORDER BY o.id) FROM access.bankid_orders AS o WHERE o.identity_id = $1),
         (SELECT pg_catalog.jsonb_agg(p) FROM access.password_credentials AS p WHERE p.identity_id = $1),
         (SELECT pg_catalog.jsonb_agg(s ORDER BY s.id) FROM access.sessions AS s WHERE s.identity_id = $1),
         (SELECT pg_catalog.jsonb_agg(r ORDER BY r.id) FROM access.recovery_codes AS r WHERE r.identity_id = $1),
         (SELECT pg_catalog.jsonb_agg(k ORDER BY k.id) FROM access.known_devices AS k WHERE k.identity_id = $1),
         (SELECT pg_catalog.to_jsonb(i) FROM access.identities AS i WHERE i.id = $1)
       )::text AS rows`,
      [person],
    );
    return found.rows[0]?.rows ?? "";
  }

  describe("no recovery and no password reset with BankID (R5's half)", () => {
    it("resetPassword takes only the mailed link: a BankID order in its body, with the link or in its place, gets 400, and the link alone sets the password", async () => {
      const { person, orderId } = await withCompleteOrder();
      const token = await resetTokenFor(bankId.server, person.email);
      const before = await accessRows(person.id);
      const newPassword = "nytt-lösenord-genom-länken";
      const reset = (body: Readonly<Record<string, unknown>>): Promise<Response> => postAsBrowser(bankId.server, "/v1/auth/password/reset", body);
      expect(await fieldProblems(await reset({ newPassword, bankIdOrderId: orderId }))).toEqual(["missing-field /token", "unknown-field /bankIdOrderId"]);
      expect(await fieldProblems(await reset({ newPassword, verification: { bankIdOrderId: orderId } }))).toEqual(["missing-field /token", "unknown-field /verification"]);
      expect(await fieldProblems(await reset({ token, newPassword, bankIdOrderId: orderId }))).toEqual(["unknown-field /bankIdOrderId"]);
      expect(await fieldProblems(await reset({ token, newPassword, verification: { bankIdOrderId: orderId } }))).toEqual(["unknown-field /verification"]);
      expect(await accessRows(person.id)).toBe(before);
      // The mailed link alone sets it, once.
      expect((await signedOut.resetPassword(bankId.server, token, newPassword)).status).toBe(204);
      expect((await passwordStep(bankId.server, person.email, newPassword)).status).toBe(200);
    });

    it("createRecoveryCode refuses a BankID order with 400 invalid-request, and makes no code", async () => {
      const { person, session, orderId } = await withCompleteOrder();
      const before = await accessRows(person.id);
      expect(await fieldProblems(await profile.createRecoveryCode(bankId.server, session, { verification: { bankIdOrderId: orderId } }))).toEqual([
        "missing-field /verification/password",
        "unknown-field /verification/bankIdOrderId",
      ]);
      expect(await accessRows(person.id)).toBe(before);
    });

    it("useRecoveryCode takes no BankID order in place of the recovery code, changes nothing, and leaves the order for its own change", async () => {
      const { person, session, orderId } = await withCompleteOrder();
      const before = await accessRows(person.id);
      expect(await fieldProblems(await signedOut.useRecoveryCode(bankId.server, { identifier: person.email, bankIdOrderId: orderId, mobile: "070-174 06 30" }))).toEqual([
        "missing-field /recoveryCode",
        "unknown-field /bankIdOrderId",
      ]);
      expect(await fieldProblems(await signedOut.useRecoveryCode(bankId.server, { identifier: person.email, verification: { bankIdOrderId: orderId }, mobile: "070-174 06 30" }))).toEqual([
        "missing-field /recoveryCode",
        "unknown-field /verification",
      ]);
      expect(await accessRows(person.id)).toBe(before);
      // The order still verifies its own change, in the session that started it.
      expect((await profile.updateMe(bankId.server, session, { firstName: "Alva", lastName: "Dörr", verification: { bankIdOrderId: orderId } })).status).toBe(200);
    });
  });

  describe("no door that gives out a way to sign in takes a BankID order (O7's half)", () => {
    it("acceptInvitation takes no BankID order, with or without a new identity, and the invitation stays open", async () => {
      const { person, session, orderId } = await withCompleteOrder();
      bankId.server.clock.advance(MINUTE);
      const owners = await sessionIn(bankId.server, alfa.creator, alfa.id);
      const invited = await invite(bankId.server, owners, "inbjuden.bankid@example.com");
      const open = async (): Promise<unknown> =>
        (await superuser.query<{ status: string }>("SELECT status FROM access.memberships WHERE id = $1", [invited.id])).rows[0]?.status;
      expect(await open()).toBe("invited");
      // Each body names the field that is refused, so a body that is wrong in another way does not pass for one with an order.
      for (const [body, pointer] of [
        [{ bankIdOrderId: orderId }, "/bankIdOrderId"],
        [{ verification: { bankIdOrderId: orderId } }, "/verification"],
        [{ newIdentity: { firstName: "Ny", lastName: "Person", password: "ett-lösenord-för-ny-person" }, bankIdOrderId: orderId }, "/bankIdOrderId"],
        [{ newIdentity: { firstName: "Ny", lastName: "Person", bankIdOrderId: orderId } }, "/newIdentity/bankIdOrderId"],
      ] as const) {
        const problems = await fieldProblems(await calls.acceptInvitation(bankId.server, invited.token, body, session));
        expect(problems.filter((problem) => problem.startsWith("unknown-field ")), JSON.stringify(body)).toEqual([`unknown-field ${pointer}`]);
      }
      expect(await open()).toBe("invited");
      expect((await superuser.query("SELECT 1 FROM access.memberships WHERE live_user_id = $1 AND company_id = $2", [person.id, alfa.id])).rowCount).toBe(0);
    });

    it("completeSetup takes no BankID order, and its link stays unused", async () => {
      const { orderId } = await withCompleteOrder();
      // The setup link of an empty install: a database of its own.
      const empty = await freshDatabase();
      const emptyPool = appPool(empty, 2);
      try {
        const clock = testClock();
        const install = signInApp(emptyPool.database, { clock });
        const link = await createSetupLink(emptyPool.database, TEST_ORIGIN, clock.now());
        const token = new URL(link.url).pathname.split("/").at(-1) ?? "";
        const named = { firstName: "Alva", lastName: "Berg", email: "alva.berg@example.com" };
        const fields = { ...named, password: "första-lösenordet-20" };
        const setup = (body: Readonly<Record<string, unknown>>): Promise<Response> => postAsBrowser(install, `/v1/setup/${token}`, body);
        expect(await fieldProblems(await setup({ ...fields, bankIdOrderId: orderId }))).toEqual(["unknown-field /bankIdOrderId"]);
        expect(await fieldProblems(await setup({ ...named, bankIdOrderId: orderId }))).toEqual(["missing-field /password", "unknown-field /bankIdOrderId"]);
        expect(await fieldProblems(await setup({ ...fields, verification: { bankIdOrderId: orderId } }))).toEqual(["unknown-field /verification"]);
        const emptyOwner = await empty.connect("owner");
        expect((await emptyOwner.query("SELECT 1 FROM access.identities")).rowCount).toBe(0);
        // The link still makes the first identity, with its password.
        expect((await setup(fields)).status).toBe(201);
      } finally {
        await emptyPool.pool.end();
        await empty.close();
      }
    });

    it("a BankID sign-in never replaces or renews the known-device cookie, sets one only when the browser holds none, and never moves the time of the last code", async () => {
      const person = await bankIdPerson();
      const { device } = await signIn(bankId.server, person);
      const known = async (): Promise<unknown[]> =>
        (await superuser.query<Readonly<Record<string, unknown>>>("SELECT device_hash, last_totp_at, created_at FROM access.known_devices WHERE identity_id = $1 ORDER BY created_at", [person.id]))
          .rows;
      const before = await known();
      expect(before).toHaveLength(1);
      bankId.server.clock.advance(24 * 60 * MINUTE);
      // In the browser that holds the device cookie.
      const order = await startedLogin(bankId.server, {}, { cookies: { device } });
      bankId.stand.complete(bankId.lastOrderRef(), person.personalIdentityNumber, bankId.nextDeviceAddress());
      bankId.server.clock.advance(2 * SECOND);
      const collected = await postAsBrowser(bankId.server, `/v1/auth/bankid/${order.orderId}/collect`, {}, { cookies: { login: order.login, device } });
      expect(await jsonOf(collected.clone())).toEqual({ status: "complete" });
      const set = setCookiesOf(collected);
      expect(set["__Host-nortfox-session"]).toBeDefined();
      expect(set["__Host-nortfox-device"]).toBeUndefined();
      expect(await known()).toEqual(before);
      // In a browser with none: a new device of its own, where no code has passed. The known device stays as it was.
      bankId.server.clock.advance(MINUTE);
      const fresh = await startedLogin(bankId.server);
      bankId.stand.complete(bankId.lastOrderRef(), person.personalIdentityNumber, bankId.nextDeviceAddress());
      bankId.server.clock.advance(2 * SECOND);
      const given = setCookiesOf(await collectLogin(bankId.server, fresh.orderId, fresh.login))["__Host-nortfox-device"]?.value;
      expect(given).toMatch(/^nfd_[A-Za-z0-9_-]{43}$/);
      expect(await known()).toEqual([...before, { device_hash: tokenHash(String(given)), last_totp_at: null, created_at: bankId.server.clock.now() }]);
    });

    it("the first BankID login's password step keeps the same rule: a cookie only in a browser that holds none, and no time of a code", async () => {
      const devicesOf = async (person: TestIdentity): Promise<unknown[]> =>
        (await superuser.query<Readonly<Record<string, unknown>>>("SELECT device_hash, last_totp_at, created_at FROM access.known_devices WHERE identity_id = $1", [person.id])).rows;
      /** The password step of the person's first login in a browser that holds `device`: the device cookie it sets, after checking that it opened a session. */
      const confirmedIn = async (person: TestIdentity & { readonly personalIdentityNumber: string }, device?: string): Promise<string | undefined> => {
        const order = await startedLogin(bankId.server, {}, device === undefined ? {} : { cookies: { device } });
        bankId.stand.complete(bankId.lastOrderRef(), person.personalIdentityNumber, bankId.nextDeviceAddress());
        bankId.server.clock.advance(2 * SECOND);
        const collected = await collectLogin(bankId.server, order.orderId, order.login, { device });
        expect(await jsonOf(collected.clone())).toEqual({ status: "password-step" });
        // The collect signs nobody in, so it makes no device.
        expect(setCookiesOf(collected)).toEqual({});
        const confirmed = await confirmLogin(bankId.server, order.orderId, person.password, order.login, { device });
        expect(confirmed.status).toBe(204);
        const set = setCookiesOf(confirmed);
        expect(set["__Host-nortfox-session"]).toBeDefined();
        return set["__Host-nortfox-device"]?.value;
      };
      const person = await bankIdPerson(false);
      const given = await confirmedIn(person);
      expect(given).toMatch(/^nfd_[A-Za-z0-9_-]{43}$/);
      expect(await devicesOf(person)).toEqual([{ device_hash: tokenHash(String(given)), last_totp_at: null, created_at: bankId.server.clock.now() }]);
      // In the browser that holds the device cookie of a TOTP step: nothing is set, and the device stays as it was.
      const other = await bankIdPerson(false);
      const { device } = await signIn(bankId.server, other);
      const before = await devicesOf(other);
      expect(before).toMatchObject([{ device_hash: tokenHash(device), last_totp_at: bankId.server.clock.now() }]);
      bankId.server.clock.advance(MINUTE);
      expect(await confirmedIn(other, device)).toBeUndefined();
      expect(await devicesOf(other)).toEqual(before);
    });

    it("nor do the sign-in's start and its cancel, of a pending order and of one at the password step, in the browser that holds the device cookie", async () => {
      const person = await bankIdPerson(false);
      const { device } = await signIn(bankId.server, person);
      const known = async (): Promise<unknown[]> =>
        (await superuser.query<Readonly<Record<string, unknown>>>("SELECT device_hash, last_totp_at, created_at FROM access.known_devices WHERE identity_id = $1 ORDER BY id", [person.id])).rows;
      const before = await known();
      expect(before).toHaveLength(1);
      bankId.server.clock.advance(MINUTE);
      const pending = await startLogin(bankId.server, {}, { cookies: { device } });
      const set = setCookiesOf(pending);
      expect(Object.keys(set)).toEqual(["__Host-nortfox-login"]);
      const login = set["__Host-nortfox-login"]?.value ?? "";
      const order = await jsonOf<BankIdOrderAnswer>(pending);
      const cancelled = await sendAsBrowser(bankId.server, "POST", `/v1/auth/bankid/${order.orderId}/cancel`, { cookies: { login, device } });
      expect(cancelled.status).toBe(204);
      expect(setCookiesOf(cancelled)).toEqual({});
      // The cancel of an order at the first login's password step.
      const step = await startedLogin(bankId.server, {}, { cookies: { login, device } });
      bankId.stand.complete(bankId.lastOrderRef(), person.personalIdentityNumber, bankId.nextDeviceAddress());
      bankId.server.clock.advance(2 * SECOND);
      expect(await jsonOf(await postAsBrowser(bankId.server, `/v1/auth/bankid/${step.orderId}/collect`, {}, { cookies: { login, device } }))).toEqual({ status: "password-step" });
      const ended = await sendAsBrowser(bankId.server, "POST", `/v1/auth/bankid/${step.orderId}/cancel`, { cookies: { login, device } });
      expect(ended.status).toBe(204);
      expect(setCookiesOf(ended)).toEqual({});
      expect(await known()).toEqual(before);
    });
  });

  it("leaves no token in an answer or a report but those issued, and no secret in clear in the database", async () => {
    expectNoTokensButIssuedFromSignInApps();
    const secrets = bankId.secrets();
    expectNoSecretsInAnswers(bankId.server.bodies, bankId.server.reports, secrets);
    expectNoBankIdTokensInAnswers(bankId.server.bodies, bankId.server.reports, secrets);
    await expectNoSecretsAtRestFromSignInApps(db, { ...secrets, passwords: people.map((person) => person.password) });
  });
});
