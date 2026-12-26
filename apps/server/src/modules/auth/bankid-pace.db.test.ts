// SPDX-License-Identifier: AGPL-3.0-only

// The pace of asking BankID (slice 2f, part 3a; issue section 4; plan F23,
// F24, F25, 2.12 and 2.16): O5, and the kept hint code through the API. The
// page asks NortFox about once a second, since only a collect gives fresh QR
// data, and the server asks BankID's collect at most once every two seconds
// per order, as BankID asks. The start's answer counts as the first ask. A
// collect claims the right to ask with one conditional update, so of two at
// once one asks. A collect that may not ask answers pending with the order's
// kept hint code, and for another device the QR data of its own second; an
// order for this device gives the code alone. A failed order answers
// BankID's failed code at every later collect, and none when NortFox failed
// it. The QR seconds count from BankID's answer to the start, for a sign-in
// and a verification alike. The cases run the relying party provider against
// the local stand-in of BankID's API, with the test clock. The people are
// made up, each personnummer is one of the fixture guard's list, and each
// address is of the documentation ranges.

import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { appPool, appPoolHolding, problemIn, untilAtGate, type AppPool, type ProblemBody } from "../../../test/api.ts";
import {
  bankIdSignIn,
  collectLogin,
  collectVerification,
  freeNumber,
  nonceIn,
  startVerification,
  startedLogin,
  turnOnBankId,
  type BankIdOrderAnswer,
} from "../../../test/bankid.ts";
import { standIn, type StandIn } from "../../../test/bankid-stand-in.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { deleteIdentity } from "../../../test/identities.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../test/oauth.ts";
import {
  SECOND,
  addSignInIdentity,
  expectNoSecretsAtRestFromSignInApps,
  jsonOf,
  setCookiesOf,
  signInApp,
  testClock,
  type SignInApp,
  type TestClock,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import type { Database } from "../../db/database.ts";
import { tokenHash } from "../../auth/tokens.ts";
import { qrData as qrDataOf, type BankIdProvider, type BankIdStarted } from "./bankid/provider.ts";
import { relyingParty } from "./bankid/relying-party.ts";

/** The one answer of a collect of a sign-in order that does not work here, and of a refused nonce. */
const ORDER_FAILED: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Inloggningen misslyckades: BankID-ordern är okänd, använd, har gått ut eller startades i en annan webbläsare.",
  code: "sign-in-failed",
};

/** A made-up nonce that is no order's. */
const WRONG_NONCE = `nfn_${"A".repeat(43)}`;

/** The database with a clock that moves by `ms` when the next write transaction opens: as the call's transaction of a start opens a little after the provider answered. */
interface SlowTransactions {
  readonly database: Database;
  /** The next write transaction but the first `skip`, and only that one, opens `ms` later on the test clock. */
  next(ms: number, skip?: number): void;
}

function slowTransactions(database: Database, clock: TestClock): SlowTransactions {
  let waiting = 0;
  let skipping = 0;
  const late = <T>(work: () => Promise<T>): Promise<T> => {
    if (skipping > 0) {
      skipping -= 1;
      return work();
    }
    clock.advance(waiting);
    waiting = 0;
    return work();
  };
  return {
    database: {
      read: (settings, work) => database.read(settings, work),
      write: (settings, work) => late(() => database.write(settings, work)),
      person: (mode, settings, work) => (mode === "write" ? late(() => database.person(mode, settings, work)) : database.person(mode, settings, work)),
      lookup: (channel, work) => database.lookup(channel, work),
      end: () => database.end(),
    },
    next: (ms, skip = 0) => {
      waiting = ms;
      skipping = skip;
    },
  };
}

describe("the pace of a BankID order", () => {
  let db: TestDatabase;
  let owner: Client;
  let app: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  /** One clock for every app, so a session of one lives in the others. */
  let clock: TestClock;
  /** The app with the fake provider, which signs the people in for their verifications. */
  let server: SignInApp;
  /** The stand-in of BankID's relying party API, and the app whose relying party provider speaks to it. */
  let stand: StandIn;
  let standServer: SignInApp;
  const people: TestIdentity[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    owner = await db.connect("owner");
    app = await db.connect("app");
    superuser = await db.admin();
    pool = appPool(db, 8);
    clock = testClock();
    server = signInApp(pool.database, { clock });
    stand = await standIn();
    standServer = signInApp(pool.database, { clock, options: { bankId: relyingParty(stand.endpoint, stand.credentials) } });
  });

  afterEach(async () => {
    // Each personnummer of the fixture guard's list serves one identity at a time: the identity is deleted, which frees it.
    for (const person of people.splice(0)) {
      if ((await superuser.query("SELECT 1 FROM access.identities WHERE id = $1 AND status = 'active'", [person.id])).rowCount === 1) {
        await deleteIdentity(app, person.id);
      }
    }
  });

  afterAll(async () => {
    await stand.close();
    await pool.pool.end();
    await db.close();
  });

  /** A person signed in with BankID through the fake: the session, for a verification. */
  async function bankIdSession(): Promise<string> {
    const personalIdentityNumber = await freeNumber(owner);
    const person = await addSignInIdentity(owner, { personalIdentityNumber });
    people.push(person);
    await turnOnBankId(owner, person.id);
    return bankIdSignIn(server, server.bankId, { ...person, personalIdentityNumber });
  }

  /** Moves the clock on to `seconds` after `from`. */
  function moveTo(from: number, seconds: number): void {
    clock.advance(from + seconds * SECOND - clock.now().getTime());
  }

  /** The last start that `target`'s provider answered. */
  function lastStart(target: SignInApp): BankIdStarted {
    const started = target.providerStarts.at(-1);
    if (started === undefined) {
      throw new Error("The provider answered no start.");
    }
    return started;
  }

  /** How many collects of the order `orderRef` reached the stand-in. */
  function collectsOf(orderRef: string): number {
    return stand.requests.filter((request) => request.path.endsWith("/collect") && (request.body as { orderRef?: unknown }).orderRef === orderRef).length;
  }

  /** The order's times and its kept hint code, by NortFox's id of it. */
  async function paceOf(orderId: string): Promise<Readonly<Record<string, unknown>> | undefined> {
    const found = await superuser.query("SELECT status, started_at, collected_at, hint_code FROM access.bankid_orders WHERE token_hash = $1", [tokenHash(orderId)]);
    return found.rows[0] as Readonly<Record<string, unknown>> | undefined;
  }

  /** An order started through `target`, as a sign-in or a verification does, with the collect that the web app sends for it. */
  interface Started {
    /** The clock's time, in milliseconds, right before the start: BankID answered at it. */
    readonly from: number;
    readonly answer: BankIdOrderAnswer;
    readonly started: BankIdStarted;
    /** The collect through the app that started the order. */
    readonly collect: (body?: Readonly<Record<string, unknown>>) => Promise<Response>;
    /** The same collect through another app on the same database. */
    readonly collectThrough: (other: SignInApp) => Promise<Response>;
  }

  type Way = "a sign-in" | "a verification";

  /** Starts an order for another device, or of `kind`, through `target`: a sign-in's, or a verification's in a new BankID session. */
  async function startOf(
    way: Way,
    target: SignInApp = standServer,
    kind: "other-device" | "this-device" = "other-device",
    session?: string,
    ipAddress = "203.0.113.70",
  ): Promise<Started> {
    if (way === "a sign-in") {
      const from = clock.now().getTime();
      const answer = await startedLogin(target, { kind }, { ipAddress });
      return {
        from,
        answer,
        started: lastStart(target),
        collect: (body = {}) => collectLogin(target, answer.orderId, answer.login, {}, body),
        collectThrough: (other) => collectLogin(other, answer.orderId, answer.login),
      };
    }
    const own = session ?? (await bankIdSession());
    const from = clock.now().getTime();
    const answer = await jsonOf<BankIdOrderAnswer>(await startVerification(target, own, "updateMe", { firstName: "Alva", lastName: "Takt" }, undefined, ipAddress, { kind }), 201);
    return {
      from,
      answer,
      started: lastStart(target),
      collect: (body = {}) => collectVerification(target, own, answer.orderId, undefined, body),
      collectThrough: (other) => collectVerification(other, own, answer.orderId),
    };
  }

  const WAYS: readonly Way[] = ["a sign-in", "a verification"];

  describe("O5", () => {
    it.each(WAYS)(
      "asks BankID only at 2.0 of collects at 0.0, 1.0, 1.5, 2.0 and 3.9 seconds after the start, and each answer has the QR data of its own second: %s",
      async (way) => {
        const session = way === "a verification" ? await bankIdSession() : undefined;
        const { from, answer, started, collect } = await startOf(way, standServer, "other-device", session);
        const qr = (seconds: number): string => qrDataOf(started.qrStartToken, started.qrStartSecret, seconds);
        expect(answer.qrData).toBe(qr(0));
        const seen: unknown[] = [];
        for (const seconds of [0, 1, 1.5, 2, 3.9]) {
          moveTo(from, seconds);
          seen.push([seconds, await jsonOf(await collect()), collectsOf(started.orderRef)]);
        }
        // Before the first ask the order keeps no hint code; from it on, BankID's last.
        expect(seen).toEqual([
          [0, { status: "pending", qrData: qr(0) }, 0],
          [1, { status: "pending", qrData: qr(1) }, 0],
          [1.5, { status: "pending", qrData: qr(1) }, 0],
          [2, { status: "pending", hintCode: "outstandingTransaction", qrData: qr(2) }, 1],
          [3.9, { status: "pending", hintCode: "outstandingTransaction", qrData: qr(3) }, 1],
        ]);
        expect(await paceOf(answer.orderId)).toMatchObject({ collected_at: new Date(from + 2 * SECOND), hint_code: "outstandingTransaction" });
        // BankID's next hint code comes with the next ask, two seconds after the last.
        stand.hint(started.orderRef, "userSign");
        moveTo(from, 3.99);
        expect(await jsonOf(await collect())).toEqual({ status: "pending", hintCode: "outstandingTransaction", qrData: qr(3) });
        moveTo(from, 4);
        expect(await jsonOf(await collect())).toEqual({ status: "pending", hintCode: "userSign", qrData: qr(4) });
        expect(collectsOf(started.orderRef)).toBe(2);
      },
    );

    it.each(WAYS)("lets one of two collects at once ask BankID, while the other answers from the order as it is: %s", async (way) => {
      // The first collect claims the right to ask, asks the stand-in, and then waits before it notes BankID's answer.
      const holding = appPoolHolding(db, 2, /note_bankid_pending/);
      const held = signInApp(holding.database, { clock, options: { bankId: relyingParty(stand.endpoint, stand.credentials) } });
      try {
        const { from, started, collect, collectThrough } = await startOf(way);
        const qr = (seconds: number): string => qrDataOf(started.qrStartToken, started.qrStartSecret, seconds);
        moveTo(from, 2);
        const first = collectThrough(held);
        await untilAtGate(holding.gate, first);
        expect(collectsOf(started.orderRef)).toBe(1);
        // The second may not ask: the order asked at 2.0, and keeps no hint code yet.
        expect(await jsonOf(await collect())).toEqual({ status: "pending", qrData: qr(2) });
        expect(collectsOf(started.orderRef)).toBe(1);
        holding.gate.open();
        expect(await jsonOf(await first)).toEqual({ status: "pending", hintCode: "outstandingTransaction", qrData: qr(2) });
        expect(collectsOf(started.orderRef)).toBe(1);
        expect(await jsonOf(await collect())).toEqual({ status: "pending", hintCode: "outstandingTransaction", qrData: qr(2) });
        expect(collectsOf(started.orderRef)).toBe(1);
      } finally {
        await holding.pool.end();
      }
    });

    it.each(WAYS)("counts the QR seconds from BankID's answer to the start, not from the call's transaction that opens after it: %s", async (way) => {
      const session = way === "a verification" ? await bankIdSession() : undefined;
      const slow = slowTransactions(pool.database, clock);
      const provider = relyingParty(stand.endpoint, stand.credentials);
      // BankID answers the start 0.6 seconds after the call asks it.
      const slowProvider: BankIdProvider = {
        start: (order) => {
          clock.advance(600);
          return provider.start(order);
        },
        collect: (orderRef) => provider.collect(orderRef),
        cancel: (orderRef) => provider.cancel(orderRef),
      };
      const target = signInApp(slow.database, { clock, options: { bankId: slowProvider } });
      const from = clock.now().getTime();
      // The call's transaction, which keeps the order, opens 1.5 seconds after BankID answered. A verification's start first cancels the
      // session's own orders in a write of its own, before it asks BankID (slice 2f, part 3b), so its call's transaction is its second write.
      slow.next(1500, way === "a verification" ? 1 : 0);
      const { answer, started, collect } = await startOf(way, target, "other-device", session);
      expect(clock.now().getTime()).toBe(from + 2100);
      const qr = (seconds: number): string => qrDataOf(started.qrStartToken, started.qrStartSecret, seconds);
      expect(answer.qrData).toBe(qr(0));
      expect(await paceOf(answer.orderId)).toMatchObject({ started_at: new Date(from + 600), collected_at: new Date(from + 600) });
      // 2.5 seconds after BankID's answer: its third second, and the pace lets the collect ask.
      moveTo(from, 3.1);
      expect(await jsonOf(await collect())).toEqual({ status: "pending", hintCode: "outstandingTransaction", qrData: qr(2) });
      expect(collectsOf(started.orderRef)).toBe(1);
    });
  });

  describe("the kept hint code", () => {
    it.each(WAYS)("answers a failed order with BankID's failed code at every later collect, and asks BankID nothing more: %s", async (way) => {
      const { from, started, collect } = await startOf(way);
      stand.fail(started.orderRef, "startFailed");
      moveTo(from, 2);
      expect(await jsonOf(await collect())).toEqual({ status: "failed", hintCode: "startFailed" });
      for (const seconds of [2.5, 4, 9]) {
        moveTo(from, seconds);
        expect(await jsonOf(await collect())).toEqual({ status: "failed", hintCode: "startFailed" });
      }
      expect(collectsOf(started.orderRef)).toBe(1);
    });

    it.each(WAYS)("answers an order that NortFox failed, on a wrong nonce, with no hint code at every later collect: %s", async (way) => {
      const { from, answer, started, collect } = await startOf(way, standServer, "this-device");
      expect(answer.autoStartToken).toBe(started.autoStartToken);
      stand.hint(started.orderRef, "userSign");
      moveTo(from, 2);
      expect(await jsonOf(await collect())).toEqual({ status: "pending", hintCode: "userSign" });
      expect(await paceOf(answer.orderId)).toMatchObject({ status: "pending", hint_code: "userSign" });
      const refused = await collect({ nonce: WRONG_NONCE });
      expect(refused.status).toBe(422);
      if (way === "a sign-in") {
        expect(await problemIn(refused)).toEqual(ORDER_FAILED);
      }
      expect(await paceOf(answer.orderId)).toMatchObject({ status: "failed", hint_code: null });
      const right = nonceIn(stand.orders.get(started.orderRef)?.start["returnUrl"]);
      for (const seconds of [3, 5]) {
        moveTo(from, seconds);
        expect(await jsonOf(await collect({ nonce: right }))).toEqual({ status: "failed" });
      }
      expect(collectsOf(started.orderRef)).toBe(1);
    });

    // The collect that fails the order answers from the order in memory, which still holds the code that the check read.
    it.each([
      ["for another device, collected with no nonce", "other-device"],
      ["for this device, collected with its nonce", "this-device"],
    ] as const)(
      "answers a verification that another personnummer signed failed with no hint code, though BankID's last pending code was kept: an order %s",
      async (_case, kind) => {
        const { from, answer, started, collect } = await startOf("a verification", standServer, kind, undefined, "203.0.113.73");
        const qr = kind === "other-device" ? { qrData: qrDataOf(started.qrStartToken, started.qrStartSecret, 2) } : {};
        stand.hint(started.orderRef, "userSign");
        moveTo(from, 2);
        expect(await jsonOf(await collect())).toEqual({ status: "pending", hintCode: "userSign", ...qr });
        expect(await paceOf(answer.orderId)).toMatchObject({ status: "pending", hint_code: "userSign" });
        // BankID saw the device at the start address, written as an IPv4-mapped address, so only the personnummer fails the order.
        stand.complete(started.orderRef, await freeNumber(owner), "::ffff:203.0.113.73");
        const nonce = kind === "this-device" ? { nonce: nonceIn(stand.orders.get(started.orderRef)?.start["returnUrl"]) } : {};
        moveTo(from, 4);
        expect(await jsonOf(await collect(nonce))).toEqual({ status: "failed" });
        expect(await paceOf(answer.orderId)).toMatchObject({ status: "failed", hint_code: null });
        moveTo(from, 7);
        expect(await jsonOf(await collect(nonce))).toEqual({ status: "failed" });
        expect(collectsOf(started.orderRef)).toBe(2);
      },
    );

    // An order for this device gives no QR data, also from a collect that may not ask.
    it.each(WAYS)("answers a collect of an order for this device that may not ask with the kept hint code alone: %s", async (way) => {
      const { from, started, collect } = await startOf(way, standServer, "this-device");
      stand.hint(started.orderRef, "userSign");
      const seen: unknown[] = [];
      for (const seconds of [2, 3, 3.9]) {
        moveTo(from, seconds);
        seen.push([seconds, await jsonOf(await collect()), collectsOf(started.orderRef)]);
      }
      expect(seen).toEqual([
        [2, { status: "pending", hintCode: "userSign" }, 1],
        [3, { status: "pending", hintCode: "userSign" }, 1],
        [3.9, { status: "pending", hintCode: "userSign" }, 1],
      ]);
    });

    it("answers a held order for this device pending with no hint code, though BankID's last pending code was kept", async () => {
      const personalIdentityNumber = await freeNumber(owner);
      const person = await addSignInIdentity(owner, { personalIdentityNumber });
      people.push(person);
      await turnOnBankId(owner, person.id);
      const { from, answer, started, collect } = await startOf("a sign-in", standServer, "this-device", undefined, "203.0.113.71");
      stand.hint(started.orderRef, "userSign");
      moveTo(from, 2);
      expect(await jsonOf(await collect())).toEqual({ status: "pending", hintCode: "userSign" });
      // BankID saw the device at the start address, written as an IPv4-mapped address: the check passes.
      stand.complete(started.orderRef, personalIdentityNumber, "::ffff:203.0.113.71");
      moveTo(from, 4);
      expect(await jsonOf(await collect())).toEqual({ status: "pending" });
      expect(await paceOf(answer.orderId)).toMatchObject({ status: "signed", hint_code: null });
      moveTo(from, 7);
      expect(await jsonOf(await collect())).toEqual({ status: "pending" });
      expect(collectsOf(started.orderRef)).toBe(2);
      const nonce = nonceIn(stand.orders.get(started.orderRef)?.start["returnUrl"]);
      expect(await jsonOf(await collect({ nonce }))).toEqual({ status: "complete" });
    });
  });

  describe("the order as it is", () => {
    // The answer leaves such a code out too, and the server reports it (S6, bankid-errors.db.test.ts); here the order keeps none of it.
    it("keeps no hint code of another form than letters, 1 to 64 of them: a later collect that may not ask answers none, and a failed order none", async () => {
      const pending = await startedLogin(server);
      const from = clock.now().getTime();
      server.bankId.hint(pending, "user1Sign");
      moveTo(from, 2);
      expect((await collectLogin(server, pending.orderId, pending.login)).status).toBe(200);
      expect(await paceOf(pending.orderId)).toMatchObject({ status: "pending", hint_code: null });
      moveTo(from, 3);
      expect(await jsonOf(await collectLogin(server, pending.orderId, pending.login))).toEqual({ status: "pending", qrData: expect.any(String) as unknown });
      const failing = await startedLogin(server);
      server.bankId.fail(failing, "a".repeat(65));
      moveTo(from, 5);
      expect((await collectLogin(server, failing.orderId, failing.login)).status).toBe(200);
      expect(await paceOf(failing.orderId)).toMatchObject({ status: "failed", hint_code: null });
      moveTo(from, 7);
      expect(await jsonOf(await collectLogin(server, failing.orderId, failing.login))).toEqual({ status: "failed" });
    });

    it.each([
      ["for another device, collected with no nonce", "other-device"],
      ["for this device, collected with its nonce", "this-device"],
    ] as const)(
      "answers a sign-in's collect whose order a wrong nonce failed while it asked BankID with the order as it is, failed, and opens no session: an order %s",
      async (_case, kind) => {
        const personalIdentityNumber = await freeNumber(owner);
        const person = await addSignInIdentity(owner, { personalIdentityNumber });
        people.push(person);
        await turnOnBankId(owner, person.id);
        const order = await startedLogin(server, { kind }, { ipAddress: "203.0.113.72" });
        const from = clock.now().getTime();
        server.bankId.complete(order, personalIdentityNumber, "::ffff:203.0.113.72");
        const nonce = kind === "this-device" ? { nonce: nonceIn(server.bankId.orderOf(order).start.returnUrl) } : {};
        // The first collect asks the provider, which answers complete, and then waits before it completes the order.
        const holding = appPoolHolding(db, 2, /complete_bankid_login/);
        const held = signInApp(holding.database, { clock, options: { bankId: server.bankId } });
        try {
          moveTo(from, 2);
          const first = collectLogin(held, order.orderId, order.login, {}, nonce);
          await untilAtGate(holding.gate, first);
          // Meanwhile a collect of the same browser brings a wrong nonce, which fails the order.
          expect(await problemIn(await collectLogin(server, order.orderId, order.login, {}, { nonce: WRONG_NONCE }))).toEqual(ORDER_FAILED);
          holding.gate.open();
          const answer = await first;
          expect(await jsonOf(answer.clone())).toEqual({ status: "failed" });
          expect(setCookiesOf(answer)).toEqual({});
        } finally {
          await holding.pool.end();
        }
        expect(await paceOf(order.orderId)).toMatchObject({ status: "failed", hint_code: null });
        expect((await superuser.query("SELECT 1 FROM access.sessions WHERE identity_id = $1", [person.id])).rowCount).toBe(0);
      },
    );
  });

  it("leaves no token in an answer or a report, and no secret in clear in the database", async () => {
    // Every start through the stand-in is in the scans: its QR start secrets, auto-start tokens and QR start tokens.
    expect(standServer.providerStarts.length).toBeGreaterThan(0);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db, { deviceAddresses: ["::ffff:203.0.113.71", "::ffff:203.0.113.73"] });
  });
});
