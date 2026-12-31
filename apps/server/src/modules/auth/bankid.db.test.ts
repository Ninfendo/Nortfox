// SPDX-License-Identifier: AGPL-3.0-only

// The BankID sign-in (issue 12, The login identity 2 and 5; plan 2.16 and
// 2.20), through the fake BankID provider of the tests: F3's BankID half,
// I9's unknown personnummer, I16's first BankID login and F9. startBankIdLogin
// binds an order to the browser's login cookie, and answers NortFox's own
// order id and the data for the BankID app. collectBankIdLogin answers
// pending, with fresh QR data and the hint code; failed, with the hint code;
// or complete, with the session cookie of the active identity that holds the
// personnummer that signed, once its BankID is on. At an identity's first
// BankID login it answers the password step and no session, and
// confirmBankIdLogin takes the identity's password once, which turns BankID
// on and gives the session; a wrong one counts as a wrong password by the
// personnummer at loginWithPassword, and is a failed sign-in. A personnummer
// that no identity has is refused, and written nowhere. With no provider set
// up, every BankID operation refuses, and writes nothing. A provider's error
// reaches the report with no personnummer. No answer, report or row holds
// the QR start secret in clear. The people are made up, and each personnummer
// is one of the fixture guard's list.

import { createHmac } from "node:crypto";
import { REGISTRY, bodySchema, type Operation } from "@nortfox/contract";
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { TEST_INSTALL_KEY, appPool, appPoolHolding, appPoolRewriting, problemIn, type AppPool, type ProblemBody } from "../../../test/api.ts";
import {
  BANKID_PACE_MS,
  bankIdSignIn,
  cancelLogin,
  cancelVerification,
  collectLogin,
  collectVerification,
  confirmLogin,
  freeNumber,
  sessionCookieOf,
  startLogin,
  startVerification,
  startedLogin,
  turnOnBankId,
  type BankIdOrderAnswer,
  type FakeBankId,
  type StartedLogin,
} from "../../../test/bankid.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { deleteIdentity, forceDeleted } from "../../../test/identities.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../test/oauth.ts";
import { profile, resetTokenFor, signedOut } from "../../../test/profile.ts";
import {
  MINUTE,
  NEW_DEVICE,
  SECOND,
  addSignInIdentity,
  challengeOf,
  expectNoSecretsAtRestFromSignInApps,
  getAs,
  jsonOf,
  passwordStep,
  passwordsWith,
  postAsBrowser,
  setCookiesOf,
  signIn,
  signInApp,
  testClock,
  writeAs,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { InstallKey } from "../../auth/install-key.ts";
import { open } from "../../auth/secret-box.ts";
import { tokenHash } from "../../auth/tokens.ts";

/** The one answer of a collect or a password step for an order that does not work here: unknown, used, past its end, or another browser's. */
const ORDER_FAILED: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Inloggningen misslyckades: BankID-ordern är okänd, använd, har gått ut eller startades i en annan webbläsare.",
  code: "sign-in-failed",
};

/** The one answer of every failed password step of a first BankID login. */
const STEP_FAILED: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Inloggningen misslyckades: lösenordet är fel, eller så väntar BankID-ordern inte på något lösenord: den är okänd, använd, har gått ut eller startades i en annan webbläsare.",
  code: "sign-in-failed",
};

const UNKNOWN_PERSON: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Inget NortFox ID har personnumret som loggade in i BankID-appen. Lägg först till ditt personnummer i ditt NortFox ID, inloggad på ett annat sätt.",
  code: "bankid-unknown-person",
};

const NOT_CONFIGURED: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Den här installationen har ingen BankID-leverantör, så BankID fungerar inte här.",
  code: "bankid-not-configured",
};

/** The QR data that BankID's animated QR code holds at `seconds` after the order's start. */
function qrDataOf(qrStartToken: string, qrStartSecret: string, seconds: number): string {
  return `bankid.${qrStartToken}.${String(seconds)}.${createHmac("sha256", qrStartSecret).update(String(seconds)).digest("hex")}`;
}

describe("the BankID sign-in", () => {
  let db: TestDatabase;
  let owner: Client;
  let app: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let fake: FakeBankId;
  const people: TestIdentity[] = [];
  /** The identities of the test that runs, which give their personnummer back after it. */
  const holders: TestIdentity[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    owner = await db.connect("owner");
    app = await db.connect("app");
    superuser = await db.admin();
    pool = appPool(db, 6);
    server = signInApp(pool.database, { clock: testClock() });
    fake = server.bankId;
  });

  afterEach(async () => {
    // Each personnummer of the fixture guard's list serves one identity at a time: the identity is deleted, which frees it.
    for (const person of holders.splice(0)) {
      const live = await superuser.query("SELECT 1 FROM access.identities WHERE id = $1 AND status = 'active'", [person.id]);
      if (live.rowCount === 1) {
        await deleteIdentity(app, person.id);
      }
    }
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** A new person with a free personnummer of the fixture list, with BankID on unless `bankIdOn` is false. */
  async function bankIdPerson(bankIdOn = true): Promise<TestIdentity & { readonly personalIdentityNumber: string }> {
    const personalIdentityNumber = await freeNumber(owner);
    const person = await addSignInIdentity(owner, { personalIdentityNumber });
    people.push(person);
    holders.push(person);
    if (bankIdOn) {
      await turnOnBankId(owner, person.id);
    }
    return { ...person, personalIdentityNumber };
  }

  /** The order's row, by its id: its status, its personnummer and identity, whether it is used, and its bindings. */
  async function orderRow(orderId: string): Promise<Readonly<Record<string, unknown>> | undefined> {
    const found = await superuser.query(
      `SELECT purpose, status, identity_id, personal_identity_number, used_at IS NOT NULL AS used, binding_hash, oauth_request_id, order_ref, qr_start_token, qr_start_secret,
         EXTRACT(EPOCH FROM expires_at - started_at)::integer AS life
       FROM access.bankid_orders WHERE token_hash = $1`,
      [tokenHash(orderId)],
    );
    return found.rows[0] as Readonly<Record<string, unknown>> | undefined;
  }

  /** What a sign-in writes: sessions, Kontoaktivitet, the behandlingshistorik, the counters, the orders, unless `orders` is false, and the identities' BankID. */
  async function signInRows(orders = true): Promise<string> {
    const found = await superuser.query<{ rows: string }>(
      `SELECT pg_catalog.jsonb_build_array(
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.sessions AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.account_events AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.events AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.subject, t.kind) FROM access.attempt_counters AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.bankid_orders AS t WHERE $1),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.idempotency_keys AS t),
         (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(t.id, t.bankid_enabled_at) ORDER BY t.id) FROM access.identities AS t)
       )::text AS rows`,
      [orders],
    );
    return found.rows[0]?.rows ?? "";
  }

  async function bankIdEnabledAt(person: string): Promise<Date | null | undefined> {
    return (await superuser.query<{ at: Date | null }>("SELECT bankid_enabled_at AS at FROM access.identities WHERE id = $1", [person])).rows[0]?.at;
  }

  async function sessionsOf(person: string): Promise<{ method: string; second_step: string | null }[]> {
    return (await superuser.query<{ method: string; second_step: string | null }>("SELECT method, second_step FROM access.sessions WHERE identity_id = $1 ORDER BY started_at", [person]))
      .rows;
  }

  async function eventsOf(person: string): Promise<{ kind: string; details: Record<string, unknown> }[]> {
    return (await superuser.query<{ kind: string; details: Record<string, unknown> }>("SELECT kind, details FROM access.account_events WHERE identity_id = $1 ORDER BY at, id", [person]))
      .rows;
  }

  /** A login order that the fake has completed for `number`, collected once: the order, and the collect's answer. */
  async function collectedFor(number: string, target: SignInApp = server, browser: { readonly ipAddress?: string } = {}): Promise<{ order: StartedLogin; answer: Response }> {
    const order = await startedLogin(target, {}, browser);
    target.bankId.complete(order, number);
    target.clock.advance(BANKID_PACE_MS);
    return { order, answer: await collectLogin(target, order.orderId, order.login, browser) };
  }

  it("a person logs in end to end through the fake BankID provider", async () => {
    const person = await bankIdPerson();
    const started = await startLogin(server, {}, { ipAddress: "192.0.2.7" });
    expect(started.status).toBe(200);
    const answer = await jsonOf<{ orderId: string; kind: string; qrData: string }>(started.clone());
    // An order for another device, as startLogin names unless a test names another kind: no auto-start token (slice 2f).
    expect(Object.keys(answer).sort()).toEqual(["kind", "orderId", "qrData"]);
    expect(answer.kind).toBe("other-device");
    expect(answer.orderId).toMatch(/^nfb_[A-Za-z0-9_-]{43}$/);
    const order = fake.orderOf(answer);
    // With the login's text for the BankID app, in Swedish (slice 2f, part 4).
    expect(order.start).toEqual({ endUserIp: "192.0.2.7", kind: "other-device", userVisibleData: "Logga in på NortFox" });
    expect(answer.qrData).toBe(qrDataOf(order.started.qrStartToken, order.started.qrStartSecret, 0));
    // The order is bound to the login cookie that the answer sets: a new one, for 10 minutes.
    const login = setCookiesOf(started)["__Host-nortfox-login"];
    expect(login?.value).toMatch(/^nfl_[A-Za-z0-9_-]{43}$/);
    expect(login?.attributes).toEqual(["Path=/", "Max-Age=600", "Secure", "HttpOnly", "SameSite=Lax"]);
    const cookie = login?.value ?? "";
    const row = await orderRow(answer.orderId);
    expect(row).toMatchObject({ purpose: "login", status: "pending", identity_id: null, personal_identity_number: null, used: false, oauth_request_id: null });
    expect(row?.["binding_hash"]).toEqual(tokenHash(cookie));
    expect(row).toMatchObject({ order_ref: order.started.orderRef, qr_start_token: order.started.qrStartToken });
    // The QR start secret is kept sealed, under the install key, for this order alone.
    const sealed = row?.["qr_start_secret"] as Buffer;
    expect(sealed.includes(Buffer.from(order.started.qrStartSecret))).toBe(false);
    expect(open(TEST_INSTALL_KEY, "provider-secret v1", sealed, ["bankid-qr", order.started.orderRef])?.toString("utf8")).toBe(order.started.qrStartSecret);
    // Pending: fresh QR data at each collect, and the hint code.
    server.clock.advance(3 * SECOND);
    expect(await jsonOf(await collectLogin(server, answer.orderId, cookie))).toEqual({
      status: "pending",
      hintCode: "outstandingTransaction",
      qrData: qrDataOf(order.started.qrStartToken, order.started.qrStartSecret, 3),
    });
    fake.hint(answer, "userSign");
    server.clock.advance(BANKID_PACE_MS);
    expect(await jsonOf(await collectLogin(server, answer.orderId, cookie))).toEqual({
      status: "pending",
      hintCode: "userSign",
      qrData: qrDataOf(order.started.qrStartToken, order.started.qrStartSecret, 5),
    });
    // The person signs: the collect gives the session, with the method bankid and no second step.
    fake.complete(answer, person.personalIdentityNumber);
    server.clock.advance(BANKID_PACE_MS);
    const complete = await collectLogin(server, answer.orderId, cookie, { ipAddress: "192.0.2.7" });
    expect(await jsonOf(complete.clone())).toEqual({ status: "complete" });
    const session = sessionCookieOf(complete);
    expect(await jsonOf(await getAs(server, session, "/v1/session"))).toMatchObject({ user: { id: person.id }, method: "bankid" });
    expect(await sessionsOf(person.id)).toEqual([{ method: "bankid", second_step: null }]);
    expect(await eventsOf(person.id)).toEqual([{ kind: "sign-in", details: { method: "bankid", application: "web", ipAddress: "192.0.2.7", outcome: "succeeded", ...NEW_DEVICE } }]);
    expect(await orderRow(answer.orderId)).toMatchObject({ status: "complete", identity_id: person.id, personal_identity_number: person.personalIdentityNumber, used: true });
    // The order is used: a second collect, and a collect from any browser, gets the one answer.
    expect(await problemIn(await collectLogin(server, answer.orderId, cookie))).toEqual(ORDER_FAILED);
  });

  it("an order works for 10 minutes, and a browser that holds a login cookie keeps it", async () => {
    const person = await bankIdPerson();
    const first = await startedLogin(server);
    expect((await orderRow(first.orderId))?.["life"]).toBe(600);
    // A second order of the same browser binds to its login cookie, which the answer sets again for 10 minutes.
    const again = await startLogin(server, {}, { cookies: { login: first.login } });
    expect(setCookiesOf(again)["__Host-nortfox-login"]?.value).toBe(first.login);
    // A login cookie that holds no login token of NortFox's binds nothing: the answer sets a new one.
    const strange = setCookiesOf(await startLogin(server, {}, { cookies: { login: "no-login-token-at-all" } }))["__Host-nortfox-login"]?.value;
    expect(strange).toMatch(/^nfl_[A-Za-z0-9_-]{43}$/);
    const second = await jsonOf<{ orderId: string; autoStartToken: string }>(again);
    fake.complete(second, person.personalIdentityNumber);
    server.clock.advance(10 * MINUTE);
    // Past its end, the order works no more, though the provider holds it complete.
    expect(await problemIn(await collectLogin(server, second.orderId, first.login))).toEqual(ORDER_FAILED);
    expect(await sessionsOf(person.id)).toEqual([]);
  });

  it("collect answers failed with the hint code, and the order stays failed", async () => {
    const order = await startedLogin(server);
    fake.fail(order, "userCancel");
    server.clock.advance(BANKID_PACE_MS);
    expect(await jsonOf(await collectLogin(server, order.orderId, order.login))).toEqual({ status: "failed", hintCode: "userCancel" });
    expect(await orderRow(order.orderId)).toMatchObject({ status: "failed", used: false, identity_id: null });
    const collects = fake.collects;
    // A later collect gives the failed order's hint code, which it kept (slice 2f), and asks the provider nothing more.
    server.clock.advance(BANKID_PACE_MS);
    expect(await jsonOf(await collectLogin(server, order.orderId, order.login))).toEqual({ status: "failed", hintCode: "userCancel" });
    expect(fake.collects).toBe(collects);
  });

  it("refuses a personnummer that no identity has with bankid-unknown-person, fails the order, and writes the number nowhere", async () => {
    const number = await freeNumber(owner);
    const order = await startedLogin(server);
    const before = await signInRows(false);
    fake.complete(order, number);
    server.clock.advance(BANKID_PACE_MS);
    const answer = await collectLogin(server, order.orderId, order.login);
    expect(await problemIn(answer)).toEqual(UNKNOWN_PERSON);
    expect(setCookiesOf(answer)).toEqual({});
    // The order fails, with no personnummer and no identity (slice 2f; on main before it, it stayed pending), and nothing else changed: no session, event, entry or count.
    expect(await orderRow(order.orderId)).toMatchObject({ status: "failed", identity_id: null, personal_identity_number: null, used: false });
    await server.app.afterAnswer.idle();
    expect(await signInRows(false)).toBe(before);
    expect(await jsonOf(await collectLogin(server, order.orderId, order.login))).toEqual({ status: "failed" });
  });

  it("gives a deleted identity's personnummer no session: the number is no identity's any more", async () => {
    const person = await bankIdPerson();
    await deleteIdentity(app, person.id);
    const { answer } = await collectedFor(person.personalIdentityNumber);
    expect(await problemIn(answer)).toEqual(UNKNOWN_PERSON);
    expect(await sessionsOf(person.id)).toEqual([]);
  });

  it("refuses a collect from another browser, or from none, and the order still works in its own", async () => {
    const person = await bankIdPerson();
    const order = await startedLogin(server);
    fake.complete(order, person.personalIdentityNumber);
    const other = await startedLogin(server);
    expect(await problemIn(await collectLogin(server, order.orderId, other.login))).toEqual(ORDER_FAILED);
    expect(await problemIn(await collectLogin(server, order.orderId, undefined))).toEqual(ORDER_FAILED);
    expect(await problemIn(await collectLogin(server, "nfb_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", order.login))).toEqual(ORDER_FAILED);
    expect(await sessionsOf(person.id)).toEqual([]);
    server.clock.advance(BANKID_PACE_MS);
    expect((await collectLogin(server, order.orderId, order.login)).status).toBe(200);
    expect(await sessionsOf(person.id)).toEqual([{ method: "bankid", second_step: null }]);
  });

  // Since slice 2f's pace, of two collects at the same time only one asks the provider, which answers a complete order once:
  // the other may not ask, and answers pending. The race of two moves of one order is the table's (bankid-oidc-tables.db.test.ts).
  it("gives one session for two collects of a complete order at the same time: the one that may not ask answers pending, and a later one gets sign-in-failed", async () => {
    const person = await bankIdPerson();
    const order = await startedLogin(server);
    fake.complete(order, person.personalIdentityNumber);
    // The first collect asks the provider, and then waits before it completes the order.
    const collecting = appPoolHolding(db, 2, /complete_bankid_login/);
    const collector = signInApp(collecting.database, { clock: server.clock, options: { bankId: fake } });
    try {
      server.clock.advance(BANKID_PACE_MS);
      const late = collectLogin(collector, order.orderId, order.login);
      await collecting.gate.reached;
      expect(await jsonOf(await collectLogin(server, order.orderId, order.login))).toMatchObject({ status: "pending" });
      collecting.gate.open();
      expect(await jsonOf(await late)).toEqual({ status: "complete" });
      expect(await problemIn(await collectLogin(server, order.orderId, order.login))).toEqual(ORDER_FAILED);
      expect(await sessionsOf(person.id)).toEqual([{ method: "bankid", second_step: null }]);
    } finally {
      await collecting.pool.end();
    }
  });

  it("answers the password step to a collect of an order that reaches it, and pending to one at the same time that may not ask, and the order still takes its password", async () => {
    const person = await bankIdPerson(false);
    const order = await startedLogin(server);
    fake.complete(order, person.personalIdentityNumber);
    // The first collect asks the provider, and then waits before it moves the order to the step.
    const collecting = appPoolHolding(db, 2, /complete_bankid_login/);
    const collector = signInApp(collecting.database, { clock: server.clock, options: { bankId: fake } });
    try {
      server.clock.advance(BANKID_PACE_MS);
      const late = collectLogin(collector, order.orderId, order.login);
      await collecting.gate.reached;
      expect(await jsonOf(await collectLogin(server, order.orderId, order.login))).toMatchObject({ status: "pending" });
      collecting.gate.open();
      expect(await jsonOf(await late)).toEqual({ status: "password-step" });
      expect(await jsonOf(await collectLogin(server, order.orderId, order.login))).toEqual({ status: "password-step" });
      expect(await orderRow(order.orderId)).toMatchObject({ status: "password-step", identity_id: person.id, used: false });
      expect((await confirmLogin(server, order.orderId, person.password, order.login)).status).toBe(204);
      expect(await sessionsOf(person.id)).toEqual([{ method: "bankid", second_step: null }]);
    } finally {
      await collecting.pool.end();
    }
  });

  describe("the first BankID login", () => {
    it("asks for the password once, then BankID works alone", async () => {
      const person = await bankIdPerson(false);
      const { order, answer } = await collectedFor(person.personalIdentityNumber, server, { ipAddress: "192.0.2.8" });
      expect(await jsonOf(answer.clone())).toEqual({ status: "password-step" });
      expect(setCookiesOf(answer)).toEqual({});
      expect(await sessionsOf(person.id)).toEqual([]);
      expect(await orderRow(order.orderId)).toMatchObject({ status: "password-step", identity_id: person.id, used: false });
      // A collect again answers the step again, and asks the provider nothing.
      const collects = fake.collects;
      expect(await jsonOf(await collectLogin(server, order.orderId, order.login))).toEqual({ status: "password-step" });
      expect(fake.collects).toBe(collects);
      expect(await bankIdEnabledAt(person.id)).toBeNull();
      const confirmed = await confirmLogin(server, order.orderId, person.password, order.login, { ipAddress: "192.0.2.8" });
      expect(confirmed.status).toBe(204);
      const session = sessionCookieOf(confirmed);
      expect(await jsonOf(await getAs(server, session, "/v1/session"))).toMatchObject({ user: { id: person.id }, method: "bankid" });
      expect(await sessionsOf(person.id)).toEqual([{ method: "bankid", second_step: null }]);
      expect(await bankIdEnabledAt(person.id)).toEqual(server.clock.now());
      expect(await orderRow(order.orderId)).toMatchObject({ status: "password-step", used: true });
      expect(await eventsOf(person.id)).toEqual([{ kind: "sign-in", details: { method: "bankid", application: "web", ipAddress: "192.0.2.8", outcome: "succeeded", ...NEW_DEVICE } }]);
      // A later BankID login gives the session at the collect, with no password.
      const later = await collectedFor(person.personalIdentityNumber);
      expect(await jsonOf(later.answer.clone())).toEqual({ status: "complete" });
      sessionCookieOf(later.answer);
      expect(await sessionsOf(person.id)).toHaveLength(2);
    });

    it("refuses a wrong password, counts it and delays it as a wrong password by the personnummer, and writes a failed sign-in", async () => {
      const person = await bankIdPerson(false);
      const { order } = await collectedFor(person.personalIdentityNumber);
      const answers: number[] = [];
      for (let failure = 1; failure <= 3; failure += 1) {
        answers.push((await confirmLogin(server, order.orderId, "fel-lösenord-vid-steget", order.login, { ipAddress: "192.0.2.9" })).status);
      }
      // The personnummer's form counts the step's failures and the password step's alike: the fifth then holds the next.
      for (let failure = 1; failure <= 2; failure += 1) {
        answers.push((await passwordStep(server, person.personalIdentityNumber, "fel-lösenord-vid-inloggning")).status);
      }
      const early = await confirmLogin(server, order.orderId, person.password, order.login);
      expect(early.status).toBe(429);
      expect(early.headers.get("retry-after")).toBe("1");
      expect(await problemIn(early)).toMatchObject({ code: "too-many-attempts" });
      expect(answers).toEqual([422, 422, 422, 422, 422]);
      // The e-mail address is another form, which the failures do not hold back.
      await challengeOf(await passwordStep(server, person.email, person.password));
      expect(await bankIdEnabledAt(person.id)).toBeNull();
      expect(await problemIn(await confirmLogin(server, order.orderId, "ännu-ett-fel", order.login))).toMatchObject({ code: "too-many-attempts" });
      server.clock.advance(SECOND);
      expect(await problemIn(await confirmLogin(server, order.orderId, "ett-fel-i-tid", order.login))).toEqual(STEP_FAILED);
      server.clock.advance(2 * SECOND);
      expect((await confirmLogin(server, order.orderId, person.password, order.login)).status).toBe(204);
      // The right password cleared the form's count, and gave back its own count of the identity's.
      const counters = await superuser.query<{ subject: string; failures: number }>(
        "SELECT subject, failures FROM access.attempt_counters WHERE kind = 'password' AND (subject = $1 OR identity_id = $2) ORDER BY subject = $1",
        [person.id, person.id],
      );
      expect(counters.rows).toEqual([{ subject: person.id, failures: 6 }]);
      // Each wrong password of the step is a failed sign-in with the method bankid, in Kontoaktivitet, written after the answer.
      await server.app.afterAnswer.idle();
      const failed = (await eventsOf(person.id)).filter((event) => event.details["outcome"] === "failed" && event.details["method"] === "bankid");
      expect(failed).toHaveLength(4);
      expect(failed[0]).toEqual({ kind: "sign-in", details: { method: "bankid", application: "web", ipAddress: "192.0.2.9", outcome: "failed" } });
    });

    it("refuses even the right password while the identity is at its cap of 100 an hour, silently, and counts the attempt in the form", async () => {
      const person = await bankIdPerson(false);
      const { order } = await collectedFor(person.personalIdentityNumber);
      const at = server.clock.now();
      await owner.query("INSERT INTO access.attempt_counters (subject, kind, window_started_at, failures, last_failure_at) VALUES ($1, 'password', $2, 100, $3)", [
        person.id,
        new Date(at.getTime() - 20 * MINUTE),
        new Date(at.getTime() - 2 * MINUTE),
      ]);
      expect(await problemIn(await confirmLogin(server, order.orderId, person.password, order.login))).toEqual(STEP_FAILED);
      expect(await bankIdEnabledAt(person.id)).toBeNull();
      expect(await sessionsOf(person.id)).toEqual([]);
      const form = await superuser.query<{ failures: number }>("SELECT failures FROM access.attempt_counters WHERE kind = 'password' AND identity_id = $1 AND subject <> $2", [person.id, person.id]);
      expect(form.rows).toEqual([{ failures: 1 }]);
    });

    it("works once, only in the browser that started the order, only for an order that asked for it, and not after the order's end", async () => {
      const person = await bankIdPerson(false);
      // A pending order asked for no password.
      const pending = await startedLogin(server);
      expect(await problemIn(await confirmLogin(server, pending.orderId, person.password, pending.login))).toEqual(STEP_FAILED);
      const { order } = await collectedFor(person.personalIdentityNumber);
      const other = await startedLogin(server);
      expect(await problemIn(await confirmLogin(server, order.orderId, person.password, other.login))).toEqual(STEP_FAILED);
      expect(await problemIn(await confirmLogin(server, order.orderId, person.password, undefined))).toEqual(STEP_FAILED);
      expect(await bankIdEnabledAt(person.id)).toBeNull();
      expect((await confirmLogin(server, order.orderId, person.password, order.login)).status).toBe(204);
      expect(await problemIn(await confirmLogin(server, order.orderId, person.password, order.login))).toEqual(STEP_FAILED);
      expect(await sessionsOf(person.id)).toHaveLength(1);
      // An order whose step comes after its end.
      const second = await bankIdPerson(false);
      const late = await collectedFor(second.personalIdentityNumber);
      server.clock.advance(10 * MINUTE);
      expect(await problemIn(await confirmLogin(server, late.order.orderId, second.password, late.order.login))).toEqual(STEP_FAILED);
      expect(await bankIdEnabledAt(second.id)).toBeNull();
      // An order that completed for an identity whose BankID is on asked for no password either.
      const third = await collectedFor(person.personalIdentityNumber);
      expect(await problemIn(await confirmLogin(server, third.order.orderId, person.password, third.order.login))).toEqual(STEP_FAILED);
    });

    it("gives exactly one session for two parallel steps of one order, with no deadlock", async () => {
      const person = await bankIdPerson(false);
      const { order } = await collectedFor(person.personalIdentityNumber);
      const answers = await Promise.all([
        confirmLogin(server, order.orderId, person.password, order.login),
        confirmLogin(server, order.orderId, person.password, order.login),
      ]);
      expect(answers.map((answer) => answer.status).sort()).toEqual([204, 422]);
      const refused = answers.find((answer) => answer.status === 422);
      expect(refused === undefined ? undefined : await problemIn(refused)).toEqual(STEP_FAILED);
      expect(await sessionsOf(person.id)).toEqual([{ method: "bankid", second_step: null }]);
      expect(server.reports).toEqual([]);
    });

    it("gives a right password's counts back when a step of the same order at the same time used it first: one session, and no failure in either counter", async () => {
      const person = await bankIdPerson(false);
      const { order } = await collectedFor(person.personalIdentityNumber);
      // While this step's password is checked, after its count, another step of the order runs to its end and uses it.
      const racing = signInApp(pool.database, {
        clock: server.clock,
        options: { bankId: fake },
        passwords: passwordsWith(async () => {
          expect((await confirmLogin(server, order.orderId, person.password, order.login)).status).toBe(204);
        }),
      });
      expect(await problemIn(await confirmLogin(racing, order.orderId, person.password, order.login))).toEqual(STEP_FAILED);
      expect(await sessionsOf(person.id)).toEqual([{ method: "bankid", second_step: null }]);
      const counters = await superuser.query<{ subject: string; failures: number }>(
        "SELECT subject, failures FROM access.attempt_counters WHERE kind = 'password' AND (subject = $1 OR identity_id = $2)",
        [person.id, person.id],
      );
      expect(counters.rows).toEqual([]);
      await server.app.afterAnswer.idle();
      await racing.app.afterAnswer.idle();
      expect((await eventsOf(person.id)).filter((event) => event.details["outcome"] === "failed")).toEqual([]);
      expect(server.reports).toEqual([]);
      expect(racing.reports).toEqual([]);
    });

    it("holds the login it checked: a step whose password changePassword replaced meanwhile gets sign-in-failed, opens nothing and leaves BankID off", async () => {
      const person = await bankIdPerson(false);
      server.clock.advance(MINUTE);
      const { session } = await signIn(server, person);
      const racing = signInApp(pool.database, {
        clock: server.clock,
        options: { bankId: fake },
        passwords: passwordsWith(async () => {
          expect((await profile.changePassword(server, session, { oldPassword: person.password, newPassword: "lösenordet-som-hann-före" })).status).toBe(204);
        }),
      });
      const { order } = await collectedFor(person.personalIdentityNumber);
      const answer = await confirmLogin(racing, order.orderId, person.password, order.login);
      expect(await problemIn(answer)).toEqual(STEP_FAILED);
      expect(setCookiesOf(answer)).toEqual({});
      expect(await bankIdEnabledAt(person.id)).toBeNull();
      expect((await sessionsOf(person.id)).filter((each) => each.method === "bankid")).toEqual([]);
      expect(await orderRow(order.orderId)).toMatchObject({ used: false });
      // The password it checked is the identity's no more: the attempt keeps its count, in the form and in the identity's cap, as loginWithPassword's does.
      const counters = await superuser.query<{ own: boolean; failures: number }>(
        "SELECT subject = $1 AS own, failures FROM access.attempt_counters WHERE kind = 'password' AND (subject = $1 OR identity_id = $2) ORDER BY subject = $1",
        [person.id, person.id],
      );
      expect(counters.rows).toEqual([
        { own: false, failures: 1 },
        { own: true, failures: 1 },
      ]);
    });

    it("holds the login it checked: a step across a password reset gets sign-in-failed, opens nothing and leaves BankID off", async () => {
      const person = await bankIdPerson(false);
      const racing = signInApp(pool.database, {
        clock: server.clock,
        options: { bankId: fake },
        passwords: passwordsWith(async () => {
          const token = await resetTokenFor(server, person.email);
          expect((await signedOut.resetPassword(server, token, "lösenordet-efter-återställningen")).status).toBe(204);
        }),
      });
      const { order } = await collectedFor(person.personalIdentityNumber);
      expect(await problemIn(await confirmLogin(racing, order.orderId, person.password, order.login))).toEqual(STEP_FAILED);
      expect(await bankIdEnabledAt(person.id)).toBeNull();
      expect(await sessionsOf(person.id)).toEqual([]);
    });

    // A deletion erases the identity's orders, but skips one that a call holds
    // locked. The step then finds the order's identity no more behind its
    // personnummer, or another identity there, and checks neither password.
    it("checks the password of the order's identity alone: a step whose identity a deletion left the order of gets sign-in-failed, also with the password of the number's new holder", async () => {
      const person = await bankIdPerson(false);
      const { order } = await collectedFor(person.personalIdentityNumber);
      await forceDeleted(db, person.id);
      expect(await orderRow(order.orderId)).toMatchObject({ status: "password-step", identity_id: person.id, used: false });
      expect(await problemIn(await confirmLogin(server, order.orderId, person.password, order.login))).toEqual(STEP_FAILED);
      const holder = await addSignInIdentity(owner, { personalIdentityNumber: person.personalIdentityNumber });
      people.push(holder);
      holders.push(holder);
      expect(await problemIn(await confirmLogin(server, order.orderId, holder.password, order.login))).toEqual(STEP_FAILED);
      expect(await bankIdEnabledAt(holder.id)).toBeNull();
      expect(await sessionsOf(person.id)).toEqual([]);
      expect(await sessionsOf(holder.id)).toEqual([]);
      expect(await orderRow(order.orderId)).toMatchObject({ used: false });
      // The holder's right password counts as a wrong one at this step: the number's failed sign-in.
      await server.app.afterAnswer.idle();
      const failed = (await eventsOf(holder.id)).filter((event) => event.details["outcome"] === "failed" && event.details["method"] === "bankid");
      expect(failed).toHaveLength(1);
      expect(server.reports).toEqual([]);
    });

    it("leaves addPersonalIdentityNumber its password field", () => {
      const add: Operation | undefined = REGISTRY.find((operation) => operation.operationId === "addPersonalIdentityNumber");
      expect(Object.keys(add === undefined ? {} : (bodySchema(add)?.shape ?? {}))).toEqual(["personalIdentityNumber", "password"]);
    });
  });

  describe("with no provider set up", () => {
    it("refuses each of the seven BankID operations with bankid-not-configured, both cancels among them, and writes nothing", async () => {
      const none = signInApp(pool.database, { clock: server.clock, bankId: "none" });
      const person = await addSignInIdentity(owner);
      people.push(person);
      const { session } = await signIn(none, person);
      const before = await signInRows();
      const login = "nfl_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
      const order = "nfb_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
      const answers = [
        await startLogin(none, {}, { cookies: { login } }),
        await collectLogin(none, order, login),
        await confirmLogin(none, order, person.password, login),
        await startVerification(none, session, "updateMe", { firstName: "Alva", lastName: "Ny" }),
        await collectVerification(none, session, order),
        await cancelLogin(none, order, login),
        await cancelVerification(none, session, order),
      ];
      for (const answer of answers) {
        expect(await problemIn(answer)).toEqual(NOT_CONFIGURED);
        expect(setCookiesOf(answer)).toEqual({});
      }
      expect(await signInRows()).toBe(before);
    });

    // An install whose provider went while orders were live: each refusal comes before any write, so the orders stay as they were.
    it("refuses each of the seven for live orders that an app with a provider started on the same database, and changes none of them", async () => {
      const none = signInApp(pool.database, { clock: server.clock, bankId: "none" });
      const person = await bankIdPerson();
      const session = await bankIdSignIn(server, fake, person);
      const login = await startedLogin(server);
      const verification = await jsonOf<BankIdOrderAnswer>(await startVerification(server, session, "updateMe", { firstName: "Alva", lastName: "Ny" }), 201);
      fake.hint(login, "userSign");
      fake.hint(verification, "userSign");
      // The pace would let a collect ask, and a claim write.
      server.clock.advance(BANKID_PACE_MS);
      const collects = fake.collects;
      const before = await signInRows();
      const answers = [
        await startLogin(none, {}, { cookies: { login: login.login } }),
        await collectLogin(none, login.orderId, login.login),
        await confirmLogin(none, login.orderId, person.password, login.login),
        await startVerification(none, session, "updateMe", { firstName: "Alva", lastName: "Ny" }),
        await collectVerification(none, session, verification.orderId),
        await cancelLogin(none, login.orderId, login.login),
        await cancelVerification(none, session, verification.orderId),
      ];
      for (const answer of answers) {
        expect(await problemIn(answer)).toEqual(NOT_CONFIGURED);
        expect(setCookiesOf(answer)).toEqual({});
      }
      expect(await signInRows()).toBe(before);
      for (const order of [login, verification]) {
        expect(await orderRow(order.orderId)).toMatchObject({ status: "pending" });
        expect(fake.orderOf(order).cancelled).toBe(false);
      }
      expect(fake.collects).toBe(collects);
    });
  });

  it("reports a provider's error with no personnummer, and answers 500", async () => {
    const person = await bankIdPerson();
    const reports = server.reports.length;
    fake.failNext(new Error(`The service refused ${person.personalIdentityNumber} and ${person.personalIdentityNumber.replace("-", "")}.`));
    const started = await startLogin(server);
    expect(started.status).toBe(500);
    const order = await startedLogin(server);
    fake.complete(order, person.personalIdentityNumber);
    const failure = Object.assign(new Error(`No answer for ${person.personalIdentityNumber}.`), { status: 503 });
    fake.failNext(failure);
    server.clock.advance(BANKID_PACE_MS);
    expect((await collectLogin(server, order.orderId, order.login)).status).toBe(500);
    const reported = server.reports.slice(reports);
    expect(reported.map((error) => (error instanceof Error ? error.message : String(error)))).toEqual([
      "The BankID provider's start failed: Error (other).",
      "The BankID provider's collect failed: Error (other), status 503.",
    ]);
    const digits = person.personalIdentityNumber.replace("-", "");
    for (const error of reported) {
      const text = JSON.stringify(error) + String((error as Error).stack) + String((error as Error).cause);
      expect(text.includes(digits) || text.includes(person.personalIdentityNumber)).toBe(false);
    }
    // An error of no source of BankID's is NortFox's own (slice 2f, part 3b): the order failed with the own-error mark, so a later
    // collect answers 500 again, asks the provider nothing, and reports a notice of its own, not the provider's error.
    expect(await orderRow(order.orderId)).toMatchObject({ status: "failed", identity_id: null, used: false });
    const collects = fake.collects;
    server.clock.advance(BANKID_PACE_MS);
    expect((await collectLogin(server, order.orderId, order.login)).status).toBe(500);
    expect(fake.collects).toBe(collects);
    expect(server.reports.slice(reports + 2).map((error) => (error instanceof Error ? error.message : String(error)))).toEqual([
      "A BankID order that failed on an error of NortFox's own at an earlier collect was collected again.",
    ]);
    server.reports.splice(reports);
  });

  it("a start with no address is refused before the provider, with 500 and a report, for a login and a verification", async () => {
    const person = await bankIdPerson();
    const session = await bankIdSignIn(server, fake, person);
    const starts = fake.starts.length;
    const reports = server.reports.length;
    const before = await signInRows();
    // Through app.request, as here, a request has no socket and so no address. A server on Node always has one.
    const login = await postAsBrowser(server, "/v1/auth/bankid", { kind: "other-device" });
    expect(login.status).toBe(500);
    expect(setCookiesOf(login)).toEqual({});
    const verification = await writeAs(server, session, "POST", "/v1/me/verifications/bankid", { operation: "updateMe", change: { firstName: "Alva", lastName: "Ny" }, kind: "other-device" });
    expect(verification.status).toBe(500);
    expect(fake.starts.length).toBe(starts);
    const noAddress = "A BankID order starts only with the address of the person's request, and this request has none.";
    expect(server.reports.slice(reports).map((error) => (error instanceof Error ? error.message : String(error)))).toEqual([noAddress, noAddress]);
    expect(await signInRows()).toBe(before);
    server.reports.splice(reports);
  });

  it("gives sign-in-failed, and opens and turns on nothing, when the database opens no session, as for an identity that a deletion holds", async () => {
    const rewriting = appPoolRewriting(db, 2, (text) => (text.includes("access.open_session(") ? "SELECT NULL::uuid AS id" : text));
    const broken = signInApp(rewriting.database, { clock: server.clock, options: { bankId: fake } });
    try {
      const person = await bankIdPerson();
      const at = await startedLogin(broken);
      fake.complete(at, person.personalIdentityNumber);
      server.clock.advance(BANKID_PACE_MS);
      expect(await problemIn(await collectLogin(broken, at.orderId, at.login))).toEqual(ORDER_FAILED);
      // The order stays pending, and names no one: the transaction rolled back whole.
      expect(await orderRow(at.orderId)).toMatchObject({ status: "pending", identity_id: null, used: false });
      const first = await bankIdPerson(false);
      const step = await startedLogin(broken);
      fake.complete(step, first.personalIdentityNumber);
      server.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectLogin(broken, step.orderId, step.login))).toEqual({ status: "password-step" });
      expect(await problemIn(await confirmLogin(broken, step.orderId, first.password, step.login))).toEqual(STEP_FAILED);
      expect(await bankIdEnabledAt(first.id)).toBeNull();
      expect(await orderRow(step.orderId)).toMatchObject({ used: false });
      expect(await sessionsOf(person.id)).toEqual([]);
      expect(await sessionsOf(first.id)).toEqual([]);
    } finally {
      await rewriting.pool.end();
    }
  });

  it("answers 500 for a QR start secret that does not open with the install key, as the server's fault, and reports no secret", async () => {
    const otherKey = new InstallKey(10, Buffer.from("another made-up install secret of a test, which no install holds", "utf8"));
    const other = signInApp(pool.database, { clock: server.clock, options: { bankId: fake, installKey: otherKey } });
    const order = await startedLogin(server);
    expect((await collectLogin(other, order.orderId, order.login)).status).toBe(500);
    expect(other.reports.map((error) => (error instanceof Error ? error.message : String(error)))).toEqual([
      "A BankID order's QR start secret does not open with the install secret of key id 10. Its sealed form names key id 9.",
    ]);
    other.reports.splice(0);
    // The install's own key opens it.
    expect(await jsonOf(await collectLogin(server, order.orderId, order.login))).toMatchObject({ status: "pending" });
  });

  it("leaves a session from a password sign-in its method too", async () => {
    const person = await addSignInIdentity(owner);
    people.push(person);
    server.clock.advance(MINUTE);
    const { session } = await signIn(server, person);
    expect(await jsonOf(await getAs(server, session, "/v1/session"))).toMatchObject({ method: "password-email" });
    expect((await writeAs(server, session, "POST", "/v1/auth/logout", undefined)).status).toBe(204);
  });

  it("leaves no token in an answer or a report, and no secret in clear in the database", async () => {
    expect(fake.qrStartSecrets.length).toBeGreaterThan(0);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db, { passwords: people.map((person) => person.password) });
  });
});
