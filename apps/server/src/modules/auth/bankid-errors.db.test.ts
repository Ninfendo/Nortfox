// SPDX-License-Identifier: AGPL-3.0-only

// BankID's errors and the hint code (slice 2f, part 3b; issue section 6;
// plan F25, F27 and 2.14): S4, S5, S6 and PL9's half, through the API, with
// the relying party provider against the local stand-in of BankID's API and
// the test clock. Each row of the issue's table answers at a start and at a
// collect as the table says, and is reported as it says. BankID's failure
// fails the order with 502 bankid-failed and asks BankID's cancel; its
// maintenance answers 503 bankid-unavailable at a start, and pending at a
// collect, twice, before the third in a row fails the order with 502. An error
// of NortFox's own answers 500: at a collect it fails the order with the
// own-error mark, so each later collect answers 500 again, and the provider's
// error is reported once. A hint code of another form, and a pending code on
// a failed order, are left out of the answer and reported. A collect that
// asked BankID answers its pending, failed and maintenance answers from the
// order as it is when NortFox failed it meanwhile, and its error rows by the
// table. A claim holds the order for its whole ask and the write of its
// answer, so a slow answer of BankID's, or a write of it that waits for the
// database within the lease, lets no second collect ask (0020); the ask starts
// within a second of the claim or not at all, and a lease that no note
// follows ends by itself. A collect that takes such a lease over does not
// fail the order on BankID's invalidParameters, so the signature that the
// first collect got is kept (0022; issue #222). The people are made up, each personnummer is one
// of the fixture guard's list, and each address is of the documentation
// ranges.

import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { appPool, appPoolHolding, appPoolRewriting, problemIn, untilAtGate, type AppPool } from "../../../test/api.ts";
import { testCertificates } from "../../../test/bankid-certificates.ts";
import {
  BANKID_NUMBERS,
  bankIdSignIn,
  cancelLogin,
  cancelVerification,
  collectLogin,
  collectVerification,
  freeNumber,
  nonceIn,
  startLogin,
  startVerification,
  startedLogin,
  turnOnBankId,
  type BankIdOrderAnswer,
} from "../../../test/bankid.ts";
import { standIn, type StandIn } from "../../../test/bankid-stand-in.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { deleteIdentity } from "../../../test/identities.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../test/oauth.ts";
import { SECOND, addSignInIdentity, expectNoSecretsAtRestFromSignInApps, jsonOf, setCookiesOf, signInApp, testClock, untilSomeoneWaitsForLock, type SignInApp, type TestClock, type TestIdentity } from "../../../test/sign-in.ts";
import { tokenHash } from "../../auth/tokens.ts";
import { qrData, type BankIdProvider, type BankIdStarted } from "./bankid/provider.ts";
import { REQUEST_TIMEOUT_MS, bankIdCredentials, relyingParty } from "./bankid/relying-party.ts";

/** What a later collect of an order that NortFox failed on its own error reports, with its new error id: no error of the provider's. */
const OWN_ERROR_AGAIN = "A BankID order that failed on an error of NortFox's own at an earlier collect was collected again.";

/** What a collect reports of a hint code that it leaves out of its answer: never the code. */
const ODD_HINT_CODE = "BankID gave a hint code that NortFox does not keep: of another form than letters, 1 to 64, or a pending order's code for a failed order. The answer leaves it out.";

/** A made-up nonce that is no order's. */
const WRONG_NONCE = `nfn_${"B".repeat(43)}`;

/** The messages of reports, in order. */
function messagesOf(reports: readonly unknown[]): string[] {
  return reports.map((error) => (error instanceof Error ? error.message : String(error)));
}

/** A BankID provider whose starts and collects have their time-outs in the test's hand. */
interface TimedByHand {
  readonly provider: BankIdProvider;
  /** Ends the last start or collect, as its time-out does. */
  readonly timeOut: () => void;
}

/**
 * `provider` with the time-out of each start and collect in the test's hand,
 * so no slow machine meets one before the test sets it off (issue #271). The
 * provider sets the time-out while it sends the call, and only that one timer
 * is taken: the database's client has timers of its own, which run on. A
 * cancel keeps its time-out, the server's 10 seconds.
 */
function timedByHand(provider: BankIdProvider): TimedByHand {
  let expire = (): void => {
    throw new Error("The provider sent no start and no collect.");
  };
  const sent = <T>(send: () => Promise<T>): Promise<T> => {
    const timers = vi.fn(setTimeout);
    vi.stubGlobal("setTimeout", timers);
    try {
      const answer = send();
      const set = timers.mock.calls.findIndex(([, ms]) => ms === REQUEST_TIMEOUT_MS);
      const timer = timers.mock.results[set];
      if (timer?.type !== "return") {
        throw new Error("The provider set no time-out while it sent the call.");
      }
      clearTimeout(timer.value);
      expire = timers.mock.calls[set]?.[0] as () => void;
      return answer;
    } finally {
      vi.unstubAllGlobals();
    }
  };
  return {
    provider: {
      start: (order) => sent(() => provider.start(order)),
      collect: (orderRef) => sent(() => provider.collect(orderRef)),
      cancel: (orderRef) => provider.cancel(orderRef),
    },
    timeOut: () => {
      expire();
    },
  };
}

describe("BankID's errors", () => {
  let db: TestDatabase;
  let owner: Client;
  let app: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let clock: TestClock;
  /** The app with the fake provider, which signs the people in for their verifications. */
  let server: SignInApp;
  let stand: StandIn;
  /** The app whose relying party provider speaks to the stand-in. */
  let standServer: SignInApp;
  /** The same, with the time-out of each start and collect set off by the test. */
  let handTimed: SignInApp;
  /** Sets it off for the call that the stand-in holds. */
  let timeOut: () => void;
  /** The same, with a client certificate that the stand-in refuses: an expired one of its own client root, and one of another root. */
  let expired: SignInApp;
  let otherRoot: SignInApp;
  /** An app whose provider fails at each start and collect with an error of no source of BankID's: a TypeError. */
  let broken: SignInApp;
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
    const provider = relyingParty(stand.endpoint, stand.credentials);
    standServer = signInApp(pool.database, { clock, options: { bankId: provider } });
    const byHand = timedByHand(provider);
    handTimed = signInApp(pool.database, { clock, options: { bankId: byHand.provider } });
    timeOut = byHand.timeOut;
    const certificates = testCertificates();
    const refused = (pfx: Buffer, passphrase: string): BankIdProvider => relyingParty(stand.endpoint, bankIdCredentials(pfx, passphrase, stand.serverRoot));
    expired = signInApp(pool.database, { clock, options: { bankId: refused(certificates.expiredClient().pfx, certificates.expiredClient().passphrase) } });
    otherRoot = signInApp(pool.database, { clock, options: { bankId: refused(certificates.otherClient().pfx, certificates.otherClient().passphrase) } });
    const failing: BankIdProvider = {
      start: () => Promise.reject(new TypeError("made up")),
      collect: () => Promise.reject(new TypeError("made up")),
      cancel: (orderRef) => provider.cancel(orderRef),
    };
    broken = signInApp(pool.database, { clock, options: { bankId: failing } });
  }, 120_000);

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

  /** A new person with a free personnummer and BankID on. */
  async function bankIdPerson(): Promise<TestIdentity & { readonly personalIdentityNumber: string }> {
    const personalIdentityNumber = await freeNumber(owner);
    const person = await addSignInIdentity(owner, { personalIdentityNumber });
    people.push(person);
    await turnOnBankId(owner, person.id);
    return { ...person, personalIdentityNumber };
  }

  /** A person signed in with BankID through the fake, with the session and the personnummer, for a verification. */
  async function bankIdSession(): Promise<{ readonly session: string; readonly personalIdentityNumber: string }> {
    const person = await bankIdPerson();
    return { session: await bankIdSignIn(server, server.bankId, person), personalIdentityNumber: person.personalIdentityNumber };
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

  /** How many requests to `path` of the order `orderRef` reached the stand-in. */
  function requestsOf(path: "collect" | "cancel", orderRef: string): number {
    return stand.requests.filter((request) => request.path.endsWith(`/${path}`) && (request.body as { orderRef?: unknown }).orderRef === orderRef).length;
  }

  /** The order's status, its kept hint code, its own-error mark and its count of maintenance answers, by NortFox's id of it. */
  async function orderRow(orderId: string): Promise<Readonly<Record<string, unknown>> | undefined> {
    const found = await superuser.query("SELECT status, hint_code, failed_on_own_error, maintenance_count FROM access.bankid_orders WHERE token_hash = $1", [tokenHash(orderId)]);
    return found.rows[0] as Readonly<Record<string, unknown>> | undefined;
  }

  /** How many orders the table holds. */
  async function orderCount(): Promise<number> {
    return Number((await superuser.query<{ count: string }>("SELECT count(*) AS count FROM access.bankid_orders")).rows[0]?.count);
  }

  /** The reports of an app since `from`, by their message, which the test then takes away. */
  function reportsSince(target: SignInApp, from: number): string[] {
    return messagesOf(target.reports.splice(from));
  }

  type Way = "a sign-in" | "a verification";
  const WAYS: readonly Way[] = ["a sign-in", "a verification"];

  /** An order started through `standServer`, with its collect through any app on the same database. */
  interface Started {
    /** The clock's time, in milliseconds, right before the start. */
    readonly from: number;
    readonly answer: BankIdOrderAnswer;
    readonly started: BankIdStarted;
    readonly collect: (through?: SignInApp, body?: Readonly<Record<string, unknown>>) => Promise<Response>;
    /** The person's Avbryt, through `standServer`. */
    readonly cancel: () => Promise<Response>;
    /** The personnummer that may sign it: the session's person's, for a verification. */
    readonly number: string;
  }

  /** Who an order is for: a person with BankID on, and for a verification the person's BankID session. */
  interface Who {
    readonly personalIdentityNumber: string;
    readonly session?: string;
  }

  /** A person for `way`: with a BankID session for a verification. */
  async function someone(way: Way): Promise<Who> {
    return way === "a sign-in" ? bankIdPerson() : bankIdSession();
  }

  /**
   * Starts an order of `kind` through `standServer`, from `ipAddress`: a
   * sign-in's, or a verification's in a BankID session; for `who`, or a new
   * person.
   */
  async function startOf(way: Way, kind: "other-device" | "this-device" = "other-device", ipAddress = "203.0.113.80", who?: Who): Promise<Started> {
    const person = who ?? (await someone(way));
    if (way === "a sign-in") {
      const from = clock.now().getTime();
      const answer = await startedLogin(standServer, { kind }, { ipAddress });
      return {
        from,
        answer,
        started: lastStart(standServer),
        collect: (through = standServer, body = {}) => collectLogin(through, answer.orderId, answer.login, {}, body),
        cancel: () => cancelLogin(standServer, answer.orderId, answer.login),
        number: person.personalIdentityNumber,
      };
    }
    const { session, personalIdentityNumber } = person;
    if (session === undefined) {
      throw new Error("A verification needs a BankID session.");
    }
    const from = clock.now().getTime();
    const answer = await jsonOf<BankIdOrderAnswer>(await startVerification(standServer, session, "updateMe", { firstName: "Alva", lastName: "Takt" }, undefined, ipAddress, { kind }), 201);
    return {
      from,
      answer,
      started: lastStart(standServer),
      collect: (through = standServer, body = {}) => collectVerification(through, session, answer.orderId, undefined, body),
      cancel: () => cancelVerification(standServer, session, answer.orderId),
      number: personalIdentityNumber,
    };
  }

  /** A start through `target` that the stand-in or the provider refuses: a sign-in's, or a verification's in a BankID session, of `who` or a new person. */
  async function refusedStart(way: Way, target: SignInApp, arrange: () => void, who?: Who): Promise<Response> {
    if (way === "a sign-in") {
      arrange();
      return startLogin(target, {}, { ipAddress: "203.0.113.81" });
    }
    const session = (who ?? (await bankIdSession())).session ?? "";
    arrange();
    return startVerification(target, session, "updateMe", { firstName: "Alva", lastName: "Takt" }, undefined, "203.0.113.81");
  }

  /** BankID's error answer, with a details text of its own, which no report and no answer may hold. */
  function bankIdError(errorCode: string): { readonly errorCode: string; readonly details: string } {
    return { errorCode, details: `Made up for ${errorCode}.` };
  }

  /** A row of the issue's table: how a test makes the error come, and through which app. */
  interface ErrorRow {
    readonly name: string;
    /** The app that asks BankID: the stand-in's, or one whose provider fails on its own. */
    readonly through: () => SignInApp;
    /** Makes the next request to the stand-in fail as the row says. */
    readonly arrange: () => void;
    /** The provider's error as the server reports it, for a start or a collect. */
    readonly kind: string;
  }

  const answerNext = (status: number, body: unknown) => (): void => {
    stand.answerNext(status, body);
  };
  const nothing = (): void => undefined;

  /** The rows that answer 502 bankid-failed: BankID's 408 and 500, an unknown code, and a failure on the way. */
  const FAILED_ROWS: readonly ErrorRow[] = [
    { name: "requestTimeout, 408", through: () => standServer, arrange: answerNext(408, bankIdError("requestTimeout")), kind: "requestTimeout (bankid), status 408" },
    { name: "internalError, 500", through: () => standServer, arrange: answerNext(500, bankIdError("internalError")), kind: "internalError (bankid), status 500" },
    { name: "an unknown error code", through: () => standServer, arrange: answerNext(400, bankIdError("somethingNew")), kind: "somethingNew (bankid), status 400" },
    { name: "an unknown status with no error code", through: () => standServer, arrange: answerNext(502, "Bad Gateway"), kind: "unknown-code (bankid), status 502" },
    { name: "a closed connection", through: () => standServer, arrange: () => { stand.closeNext(); }, kind: "connection (transport)" },
    // The time-out comes once the stand-in holds the request, so the call that it ends is this one, and the next request gets its answer.
    { name: "a time-out", through: () => handTimed, arrange: () => { void stand.holdNext().reached.then(timeOut); }, kind: "timeout (transport)" },
    { name: "an answer that is no JSON", through: () => standServer, arrange: answerNext(200, "{ not json"), kind: "unreadable-answer (transport), status 200" },
  ];

  /** The rows that answer 500 internal-error, NortFox's own error: BankID's codes for a fault of NortFox's, a TLS failure, and any other error. */
  const OWN_ROWS: readonly ErrorRow[] = [
    { name: "invalidParameters, 400", through: () => standServer, arrange: answerNext(400, bankIdError("invalidParameters")), kind: "invalidParameters (bankid), status 400" },
    { name: "unauthorized, 401", through: () => standServer, arrange: answerNext(401, bankIdError("unauthorized")), kind: "unauthorized (bankid), status 401" },
    { name: "notFound, 404", through: () => standServer, arrange: answerNext(404, bankIdError("notFound")), kind: "notFound (bankid), status 404" },
    { name: "methodNotAllowed, 405", through: () => standServer, arrange: answerNext(405, bankIdError("methodNotAllowed")), kind: "methodNotAllowed (bankid), status 405" },
    { name: "a 405 with an empty errorCode", through: () => standServer, arrange: answerNext(405, { errorCode: "", details: "" }), kind: "methodNotAllowed (bankid), status 405" },
    { name: "unsupportedMediaType, 415", through: () => standServer, arrange: answerNext(415, bankIdError("unsupportedMediaType")), kind: "unsupportedMediaType (bankid), status 415" },
    { name: "an expired client certificate", through: () => expired, arrange: nothing, kind: "tls (transport)" },
    { name: "a client certificate of another root", through: () => otherRoot, arrange: nothing, kind: "tls (transport)" },
    { name: "a TypeError in the provider", through: () => broken, arrange: nothing, kind: "TypeError (other)" },
  ];

  const cross = <A, B>(as: readonly A[], bs: readonly B[]): (readonly [A, B])[] => as.flatMap((a) => bs.map((b) => [a, b] as const));

  describe("S4: at a start", () => {
    it.each(WAYS)("answers BankID's alreadyInProgress with 422 bankid-already-in-progress, reports nothing and keeps no order: %s", async (way) => {
      const who = await someone(way);
      const reports = standServer.reports.length;
      const before = await orderCount();
      const answer = await refusedStart(way, standServer, answerNext(400, bankIdError("alreadyInProgress")), who);
      expect(await problemIn(answer.clone())).toMatchObject({ status: 422, code: "bankid-already-in-progress" });
      expect(setCookiesOf(answer)).toEqual({});
      expect(reportsSince(standServer, reports)).toEqual([]);
      expect(await orderCount()).toBe(before);
    });

    it.each(cross(WAYS, FAILED_ROWS).map(([way, row]) => [way, row.name, row] as const))("answers %s's %s with 502 bankid-failed, keeps no order, and reports the error's kind alone", async (way, _name, row) => {
      const who = await someone(way);
      const target = row.through();
      const reports = target.reports.length;
      const before = await orderCount();
      const answer = await refusedStart(way, target, row.arrange, who);
      expect(await problemIn(answer.clone())).toMatchObject({ status: 502, title: "Bad Gateway", code: "bankid-failed" });
      expect(setCookiesOf(answer)).toEqual({});
      await target.app.afterAnswer.idle();
      expect(reportsSince(target, reports)).toEqual([`The BankID provider's start failed: ${row.kind}.`]);
      expect(await orderCount()).toBe(before);
    });

    it.each(WAYS)("answers BankID's maintenance with 503 bankid-unavailable and Retry-After 5, reports nothing and keeps no order: %s", async (way) => {
      const who = await someone(way);
      const reports = standServer.reports.length;
      const before = await orderCount();
      const answer = await refusedStart(way, standServer, answerNext(503, bankIdError("maintenance")), who);
      expect(await problemIn(answer.clone())).toMatchObject({ status: 503, code: "bankid-unavailable" });
      expect(answer.headers.get("retry-after")).toBe("5");
      await standServer.app.afterAnswer.idle();
      expect(reportsSince(standServer, reports)).toEqual([]);
      expect(await orderCount()).toBe(before);
    });

    it.each(cross(WAYS, OWN_ROWS).map(([way, row]) => [way, row.name, row] as const))("answers %s's %s with 500 internal-error, never bankid-failed, and reports it once", async (way, _name, row) => {
      const who = await someone(way);
      const target = row.through();
      const reports = target.reports.length;
      const before = await orderCount();
      const answer = await refusedStart(way, target, row.arrange, who);
      expect(await problemIn(answer)).toMatchObject({ status: 500, code: "internal-error" });
      await target.app.afterAnswer.idle();
      expect(reportsSince(target, reports)).toEqual([`The BankID provider's start failed: ${row.kind}.`]);
      expect(await orderCount()).toBe(before);
    });
  });

  describe("S4: at a collect", () => {
    it.each(cross(WAYS, FAILED_ROWS).map(([way, row]) => [way, row.name, row] as const))(
      "answers %s's %s with 502 bankid-failed, fails the order, asks BankID's cancel, and asks BankID nothing more",
      async (way, _name, row) => {
        const { from, answer, started, collect } = await startOf(way);
        const target = row.through();
        const reports = target.reports.length;
        moveTo(from, 2);
        row.arrange();
        expect(await problemIn(await collect(target))).toMatchObject({ status: 502, code: "bankid-failed" });
        expect(await orderRow(answer.orderId)).toMatchObject({ status: "failed", hint_code: null, failed_on_own_error: false });
        expect(requestsOf("cancel", started.orderRef)).toBe(1);
        await target.app.afterAnswer.idle();
        expect(reportsSince(target, reports)).toEqual([`The BankID provider's collect failed: ${row.kind}.`]);
        // A later collect answers the failed order, which NortFox failed, with no hint code.
        const asked = requestsOf("collect", started.orderRef);
        moveTo(from, 5);
        expect(await jsonOf(await collect())).toEqual({ status: "failed" });
        expect(requestsOf("collect", started.orderRef)).toBe(asked);
      },
    );

    it.each(WAYS)("answers BankID's maintenance at a collect pending with the kept hint code twice, and fails the order with 502 at the third in a row: %s", async (way) => {
      const { from, answer, started, collect } = await startOf(way);
      const qr = answer.kind === "other-device" ? { qrData: expect.any(String) as unknown } : {};
      const reports = standServer.reports.length;
      stand.hint(started.orderRef, "userSign");
      moveTo(from, 2);
      expect(await jsonOf(await collect())).toEqual({ status: "pending", hintCode: "userSign", ...qr });
      for (const seconds of [4, 6]) {
        moveTo(from, seconds);
        stand.answerNext(503, bankIdError("maintenance"));
        expect(await jsonOf(await collect()), String(seconds)).toEqual({ status: "pending", hintCode: "userSign", ...qr });
      }
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "pending", hint_code: "userSign", maintenance_count: 2 });
      moveTo(from, 8);
      stand.answerNext(503, bankIdError("maintenance"));
      expect(await problemIn(await collect())).toMatchObject({ status: 502, code: "bankid-failed" });
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "failed", hint_code: null, failed_on_own_error: false });
      expect(requestsOf("cancel", started.orderRef)).toBe(1);
      await standServer.app.afterAnswer.idle();
      expect(reportsSince(standServer, reports)).toEqual([]);
      moveTo(from, 10);
      expect(await jsonOf(await collect())).toEqual({ status: "failed" });
      expect(requestsOf("collect", started.orderRef)).toBe(4);
    });

    it.each(cross(WAYS, [{ name: "alreadyInProgress, which BankID's API does not give at a collect", through: () => standServer, arrange: answerNext(400, bankIdError("alreadyInProgress")), kind: "alreadyInProgress (bankid), status 400" }, ...OWN_ROWS]).map(([way, row]) => [way, row.name, row] as const))(
      "answers %s's %s at a collect with 500 internal-error, fails the order with the own-error mark, and answers 500 again later, with the error reported once",
      async (way, _name, row) => {
        const { from, answer, started, collect } = await startOf(way);
        const target = row.through();
        const reports = target.reports.length;
        const standReports = standServer.reports.length;
        // BankID's last pending code is kept, and the own error clears it: an order with the mark keeps no code.
        stand.hint(started.orderRef, "userSign");
        moveTo(from, 2);
        expect(await jsonOf(await collect())).toMatchObject({ status: "pending", hintCode: "userSign" });
        moveTo(from, 4);
        row.arrange();
        const first = await problemIn(await collect(target));
        expect(first).toMatchObject({ status: 500, code: "internal-error" });
        expect(await orderRow(answer.orderId)).toMatchObject({ status: "failed", hint_code: null, failed_on_own_error: true });
        const asked = requestsOf("collect", started.orderRef);
        moveTo(from, 6);
        const again = await problemIn(await collect());
        expect(again).toMatchObject({ status: 500, code: "internal-error" });
        expect(again.errorId).not.toBe(first.errorId);
        // The provider's error is reported once, by the collect that met it; the later collect reports a notice of its own, with no error of the provider's.
        const reported = target === standServer ? reportsSince(standServer, standReports) : [...reportsSince(target, reports), ...reportsSince(standServer, standReports)];
        expect(reported).toEqual([`The BankID provider's collect failed: ${row.kind}.`, OWN_ERROR_AGAIN]);
        expect(requestsOf("collect", started.orderRef)).toBe(asked);
        expect(requestsOf("cancel", started.orderRef)).toBe(0);
      },
    );

    it("fails a this-device verification order on a 408, three maintenance answers and an own error alike: a later collect with the right nonce does not complete it, and asks BankID nothing", async () => {
      const who = await someone("a verification");
      for (const ending of ["a 408", "three maintenance answers", "an own error"] as const) {
        const { from, answer, started, collect, number } = await startOf("a verification", "this-device", "203.0.113.82", who);
        const nonce = nonceIn(stand.orders.get(started.orderRef)?.start["returnUrl"]);
        let seconds = 2;
        const next = (): void => {
          moveTo(from, seconds);
          seconds += 2;
        };
        if (ending === "a 408") {
          next();
          stand.answerNext(408, bankIdError("requestTimeout"));
          expect((await collect()).status, ending).toBe(502);
        } else if (ending === "three maintenance answers") {
          for (const status of [200, 200, 502]) {
            next();
            stand.answerNext(503, bankIdError("maintenance"));
            expect((await collect()).status, ending).toBe(status);
          }
        } else {
          next();
          stand.answerNext(400, bankIdError("invalidParameters"));
          expect((await collect()).status, ending).toBe(500);
        }
        expect(await orderRow(answer.orderId), ending).toMatchObject({ status: "failed", failed_on_own_error: ending === "an own error" });
        // BankID completes the order with the person's own number on the start's device, and the nonce comes.
        stand.complete(started.orderRef, number, "::ffff:203.0.113.82");
        const asked = requestsOf("collect", started.orderRef);
        next();
        const later = await collect(standServer, { nonce });
        if (ending === "an own error") {
          expect(later.status, ending).toBe(500);
        } else {
          expect(await jsonOf(later), ending).toEqual({ status: "failed" });
        }
        expect(requestsOf("collect", started.orderRef), ending).toBe(asked);
        expect(await orderRow(answer.orderId), ending).toMatchObject({ status: "failed" });
      }
      standServer.reports.splice(0);
    });
  });

  describe("S5: what BankID's answers hold", () => {
    it.each(WAYS)("completes an order whose start, collect and completion data each hold an unknown field: %s", async (way) => {
      const other = await standIn({ unknownFields: true });
      try {
        const target = signInApp(pool.database, { clock, options: { bankId: relyingParty(other.endpoint, other.credentials) } });
        const who = await someone(way);
        const from = clock.now().getTime();
        if (way === "a sign-in") {
          const order = await startedLogin(target, {}, { ipAddress: "203.0.113.83" });
          moveTo(from, 2);
          expect(await jsonOf(await collectLogin(target, order.orderId, order.login))).toMatchObject({ status: "pending", hintCode: "outstandingTransaction" });
          other.complete(lastStart(target).orderRef, who.personalIdentityNumber, "198.51.100.83");
          moveTo(from, 4);
          const done = await collectLogin(target, order.orderId, order.login);
          expect(await jsonOf(done.clone())).toEqual({ status: "complete" });
          expect(setCookiesOf(done)).toHaveProperty("__Host-nortfox-session");
        } else {
          const { session = "", personalIdentityNumber } = who;
          const order = await jsonOf<BankIdOrderAnswer>(await startVerification(target, session, "updateMe", { firstName: "Alva", lastName: "Takt" }, undefined, "203.0.113.83"), 201);
          moveTo(from, 2);
          expect(await jsonOf(await collectVerification(target, session, order.orderId))).toMatchObject({ status: "pending", hintCode: "outstandingTransaction" });
          other.complete(lastStart(target).orderRef, personalIdentityNumber, "198.51.100.83");
          moveTo(from, 4);
          expect(await jsonOf(await collectVerification(target, session, order.orderId))).toEqual({ status: "complete" });
        }
        expect(other.requests.length).toBeGreaterThanOrEqual(3);
      } finally {
        await other.close();
      }
    });

    it.each(WAYS)("answers a needed field that is missing or malformed with 502 bankid-failed, at a start and at a collect: %s", async (way) => {
      const reports = standServer.reports.length;
      const who = await someone(way);
      const noSecret = await refusedStart(way, standServer, answerNext(200, { orderRef: randomUUID(), autoStartToken: randomUUID(), qrStartToken: randomUUID() }), who);
      expect(await problemIn(noSecret)).toMatchObject({ status: 502, code: "bankid-failed" });
      const answers = [
        (orderRef: string) => ({ orderRef, status: "pending" }),
        (orderRef: string) => ({ orderRef, status: "complete", completionData: { user: { personalNumber: "1990" }, device: { ipAddress: "198.51.100.84" } } }),
        (orderRef: string) => ({ orderRef, status: "complete", completionData: { user: { personalNumber: "199001012385" }, device: { ipAddress: "no address" } } }),
      ];
      for (const made of answers) {
        const { from, answer, started, collect } = await startOf(way, "other-device", "203.0.113.80", who);
        moveTo(from, 2);
        stand.answerNext(200, made(started.orderRef));
        expect(await problemIn(await collect())).toMatchObject({ status: 502, code: "bankid-failed" });
        expect(await orderRow(answer.orderId)).toMatchObject({ status: "failed", failed_on_own_error: false });
      }
      await standServer.app.afterAnswer.idle();
      expect(reportsSince(standServer, reports)).toEqual([
        "The BankID provider's start failed: unreadable-answer (transport), status 200.",
        "The BankID provider's collect failed: unreadable-answer (transport), status 200.",
        "The BankID provider's collect failed: unreadable-answer (transport), status 200.",
        "The BankID provider's collect failed: unreadable-answer (transport), status 200.",
      ]);
    });
  });

  describe("S6: a hint code that NortFox does not keep", () => {
    it.each(cross(WAYS, ["user1Sign", "a".repeat(65)]))("leaves a pending hint code of another form out of %s's answer, with one report: %s", async (way, code) => {
      const { from, answer, started, collect } = await startOf(way);
      const qr = answer.kind === "other-device" ? { qrData: expect.any(String) as unknown } : {};
      const reports = standServer.reports.length;
      stand.hint(started.orderRef, code);
      moveTo(from, 2);
      expect(await jsonOf(await collect())).toEqual({ status: "pending", ...qr });
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "pending", hint_code: null });
      await standServer.app.afterAnswer.idle();
      expect(reportsSince(standServer, reports)).toEqual([ODD_HINT_CODE]);
      // The collect that may not ask answers the order as it is: no code either.
      moveTo(from, 3);
      expect(await jsonOf(await collect())).toEqual({ status: "pending", ...qr });
    });

    // BankID's pending codes on a failed order would break bankid_orders_failed_code: the order fails, keeping no code.
    it.each(cross(WAYS, ["user1Sign", "a".repeat(65), "userSign", "outstandingTransaction"]))(
      "fails %s's order that BankID failed with a code that a failed order does not keep, %s, leaves the code out of every answer, and reports it once",
      async (way, code) => {
        const { from, answer, started, collect } = await startOf(way);
        const reports = standServer.reports.length;
        stand.fail(started.orderRef, code);
        moveTo(from, 2);
        expect(await jsonOf(await collect())).toEqual({ status: "failed" });
        expect(await orderRow(answer.orderId)).toMatchObject({ status: "failed", hint_code: null, failed_on_own_error: false });
        await standServer.app.afterAnswer.idle();
        expect(reportsSince(standServer, reports)).toEqual([ODD_HINT_CODE]);
        moveTo(from, 4);
        expect(await jsonOf(await collect())).toEqual({ status: "failed" });
        expect(requestsOf("collect", started.orderRef)).toBe(1);
      },
    );
  });

  describe("PL9's half: BankID's details", () => {
    it.each(WAYS)("never reach a report or an answer, with a personnummer and a made-up secret in them: %s", async (way) => {
      // The fixture guard's coordination number, which no person of this test holds.
      const number = BANKID_NUMBERS.at(-1) ?? "";
      const secret = `made-up-secret-${randomUUID()}`;
      const details = { errorCode: "invalidParameters", details: `Ogiltig ${number} (${number.replace("-", "")}) och ${secret}` };
      const reports = standServer.reports.length;
      const bodies = standServer.bodies.length;
      const who = await someone(way);
      expect((await refusedStart(way, standServer, answerNext(400, details), who)).status).toBe(500);
      const { from, collect } = await startOf(way, "other-device", "203.0.113.80", who);
      moveTo(from, 2);
      stand.answerNext(400, details);
      expect((await collect()).status).toBe(500);
      moveTo(from, 4);
      expect((await collect()).status).toBe(500);
      const said = JSON.stringify([...standServer.reports.slice(reports).map((error) => [String(error), (error as Error).stack, (error as Error).cause]), ...standServer.bodies.slice(bodies)]);
      for (const text of [number, number.replace("-", ""), secret, "Ogiltig"]) {
        expect(said.includes(text), text).toBe(false);
      }
      standServer.reports.splice(reports);
    });
  });

  describe("the order as it is, when NortFox failed it while a collect asked BankID", () => {
    it.each(cross(WAYS, ["pending", "failed"] as const))("answers %s's collect whose BankID answered %s with the order failed, and no hint code", async (way, outcome) => {
      const { from, answer, started, collect } = await startOf(way, "this-device", "203.0.113.85");
      if (outcome === "failed") {
        stand.fail(started.orderRef, "userCancel");
      } else {
        stand.hint(started.orderRef, "userSign");
      }
      moveTo(from, 2);
      const held = stand.holdNext();
      const first = collect();
      await held.reached;
      // Meanwhile a collect of the same browser or session brings a wrong nonce, which fails the order.
      expect((await collect(standServer, { nonce: WRONG_NONCE })).status).toBe(422);
      held.release();
      expect(await jsonOf(await first)).toEqual({ status: "failed" });
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "failed", hint_code: null });
    });

    // BankID's error answers by the table all the same, but changes nothing more of the order, and asks BankID's cancel for none of it.
    it.each(
      cross(WAYS, [
        ["maintenance", { status: 503, body: bankIdError("maintenance") }, 200],
        ["requestTimeout", { status: 408, body: bankIdError("requestTimeout") }, 502],
        ["invalidParameters", { status: 400, body: bankIdError("invalidParameters") }, 500],
      ] as const),
    )("answers %s's collect whose BankID answered %s by the table, and leaves the order as NortFox failed it", async (way, [code, error, status]) => {
      const { from, answer, started, collect } = await startOf(way, "this-device", "203.0.113.85");
      moveTo(from, 2);
      const held = stand.holdNext(error);
      const first = collect();
      await held.reached;
      expect((await collect(standServer, { nonce: WRONG_NONCE })).status).toBe(422);
      held.release();
      const answered = await first;
      expect(answered.status, code).toBe(status);
      if (status === 200) {
        expect(await jsonOf(answered)).toEqual({ status: "failed" });
      }
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "failed", hint_code: null, failed_on_own_error: false, maintenance_count: 0 });
      expect(requestsOf("cancel", started.orderRef)).toBe(0);
      // A later collect answers the order as NortFox failed it: failed, with no hint code, and no 500.
      moveTo(from, 4);
      expect(await jsonOf(await collect())).toEqual({ status: "failed" });
      await standServer.app.afterAnswer.idle();
      standServer.reports.splice(0);
    });
  });

  describe("the lease", () => {
    it.each(WAYS)("lets no second collect ask while BankID answers the first 3 seconds late, and the order completes with the person's signature: %s", async (way) => {
      const { from, answer, started, collect, number } = await startOf(way);
      stand.complete(started.orderRef, number, "198.51.100.86");
      moveTo(from, 2);
      const held = stand.holdNext();
      const first = collect();
      await held.reached;
      expect(requestsOf("collect", started.orderRef)).toBe(1);
      // Three seconds on, the pace of two seconds alone would let a second collect ask, and BankID answers a completed order once.
      moveTo(from, 5);
      expect(await jsonOf(await collect())).toEqual({ status: "pending", qrData: expect.any(String) as unknown });
      moveTo(from, 7);
      expect(await jsonOf(await collect())).toEqual({ status: "pending", qrData: expect.any(String) as unknown });
      expect(requestsOf("collect", started.orderRef)).toBe(1);
      held.release();
      const done = await first;
      expect(await jsonOf(done.clone())).toEqual({ status: "complete" });
      if (way === "a sign-in") {
        expect(setCookiesOf(done)).toHaveProperty("__Host-nortfox-session");
      }
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "complete" });
      expect(requestsOf("collect", started.orderRef)).toBe(1);
    });

    // A complete answer has no note: its write moves the order out of pending. So the lease holds the order for that write too, ten seconds
    // after the provider's time-out, and a second collect while it waits at the database asks BankID nothing.
    it.each(WAYS)("lets no second collect ask while NortFox's write of BankID's late complete answer waits at the database, and the order completes with the person's signature: %s", async (way) => {
      const { from, answer, started, collect, number } = await startOf(way);
      stand.complete(started.orderRef, number, "198.51.100.86");
      const holding = appPoolHolding(db, 2, way === "a sign-in" ? /access\.complete_bankid_login\(/ : /access\.complete_bankid_verification\(/);
      const slow = signInApp(holding.database, { clock, options: { bankId: relyingParty(stand.endpoint, stand.credentials) } });
      let first: Promise<Response> | undefined;
      try {
        moveTo(from, 2);
        const held = stand.holdNext();
        first = collect(slow);
        await held.reached;
        // BankID answers within its 10 seconds of an ask that started within the second after the claim, and the write waits at the database.
        moveTo(from, 12.9);
        held.release();
        await untilAtGate(holding.gate, first);
        // A lease of the ask alone would end at 13.0, and the pace's two seconds after it at 15.0. The write's ten seconds hold the order to 23.0.
        for (const seconds of [15, 20, 24.999]) {
          moveTo(from, seconds);
          expect(await jsonOf(await collect()), String(seconds)).toMatchObject({ status: "pending" });
          expect(requestsOf("collect", started.orderRef), String(seconds)).toBe(1);
        }
        holding.gate.open();
        const done = await first;
        expect(await jsonOf(done.clone())).toEqual({ status: "complete" });
        if (way === "a sign-in") {
          expect(setCookiesOf(done)).toHaveProperty("__Host-nortfox-session");
        }
      } finally {
        holding.gate.open();
        await first;
        await holding.pool.end();
      }
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "complete", failed_on_own_error: false });
      expect(requestsOf("collect", started.orderRef)).toBe(1);
      await slow.app.afterAnswer.idle();
      expect(slow.reports).toEqual([]);
    });

    it.each(WAYS)("ends a lease that no note follows, as after a crash before the note, a second, the provider's time-out and the answer's write after its claim: then a collect asks again: %s", async (way) => {
      const { from, started, collect } = await startOf(way);
      const crashing = appPoolRewriting(db, 2, (text) => (text.includes("access.note_bankid_pending(") ? "SELECT access.no_note_here() AS count" : text));
      const crash = signInApp(crashing.database, { clock, options: { bankId: relyingParty(stand.endpoint, stand.credentials) } });
      try {
        moveTo(from, 2);
        expect((await collect(crash)).status).toBe(500);
        expect(requestsOf("collect", started.orderRef)).toBe(1);
        crash.reports.splice(0);
      } finally {
        await crashing.pool.end();
      }
      // The claim at 2.0 holds the order for the second the ask may wait to start, the provider's 10 seconds and the answer's write of
      // 10 seconds, to 23.0, and the pace's two seconds run from its end.
      for (const seconds of [4, 8, 12, 15, 24.999]) {
        moveTo(from, seconds);
        expect(await jsonOf(await collect()), String(seconds)).toMatchObject({ status: "pending" });
        expect(requestsOf("collect", started.orderRef), String(seconds)).toBe(1);
      }
      moveTo(from, 25);
      expect(await jsonOf(await collect())).toMatchObject({ status: "pending", hintCode: "outstandingTransaction" });
      expect(requestsOf("collect", started.orderRef)).toBe(2);
    });

    // The claim's time starts the lease. The ask may start only within a second of it, so the provider's 10 seconds end 10 seconds before the lease's end, however long the claim waited for the database.
    it.each(cross(WAYS, [1, 1.001, 3]))("lets %s's collect whose claim waited %s seconds at the database ask BankID only within a second of the claim's time", async (way, waited) => {
      const { from, started, collect } = await startOf(way);
      const holding = appPoolHolding(db, 2, /access\.claim_bankid_collect\(/);
      const slow = signInApp(holding.database, { clock, options: { bankId: relyingParty(stand.endpoint, stand.credentials) } });
      try {
        moveTo(from, 2);
        const first = collect(slow);
        await untilAtGate(holding.gate, first);
        moveTo(from, 2 + waited);
        holding.gate.open();
        expect(await jsonOf(await first)).toMatchObject({ status: "pending" });
      } finally {
        await holding.pool.end();
      }
      if (waited <= 1) {
        expect(requestsOf("collect", started.orderRef)).toBe(1);
        return;
      }
      // It asked BankID nothing. Its lease holds the order to 23.0, and the pace's two seconds run from its end.
      expect(requestsOf("collect", started.orderRef)).toBe(0);
      moveTo(from, 24.999);
      expect(await jsonOf(await collect())).toMatchObject({ status: "pending" });
      expect(requestsOf("collect", started.orderRef)).toBe(0);
      moveTo(from, 25);
      expect(await jsonOf(await collect())).toMatchObject({ status: "pending", hintCode: "outstandingTransaction" });
      expect(requestsOf("collect", started.orderRef)).toBe(1);
    });
  });

  // The second guard, on top of the lease (issue #222). A write of BankID's answer that waits past the lease lets a second collect take the
  // order over and ask again, and BankID, which answers a completed or a failed order once, refuses it with invalidParameters. The claim tells
  // that it took over a lease that no note ended, so that refusal fails nothing: the collect answers from the order as it is, and the write of
  // the first still ends the order.
  describe("a takeover of a lease that no note ended", () => {
    /** What a takeover reports of BankID's refusal: the call, the code, the source and the status, and nothing of its details. */
    const ANSWERED_BEFORE = "The BankID provider's collect failed: invalidParameters (bankid), status 400.";

    const KINDS = ["other-device", "this-device"] as const;

    /** The write of BankID's complete answer, by the order's purpose, and the write of a failed one. */
    const COMPLETES: Readonly<Record<Way, RegExp>> = { "a sign-in": /access\.complete_bankid_login\(/, "a verification": /access\.complete_bankid_verification\(/ };
    const FAILS = /access\.fail_bankid_order\(/;

    /** The address that the start came from, and, for an order for this device, that BankID saw the device at. */
    const DEVICE = "203.0.113.87";

    /** How many sessions the active identity with the personnummer has. */
    async function sessionsOf(number: string): Promise<number> {
      const found = await superuser.query<{ count: number }>(
        `SELECT count(*)::integer AS count FROM access.sessions AS s JOIN access.identities AS i ON i.id = s.identity_id
         WHERE i.personal_identity_number = $1 AND i.status = 'active'`,
        [number],
      );
      return found.rows[0]?.count ?? 0;
    }

    /** Whether an answer sets a session cookie. */
    const opensSession = (answer: Response): boolean => "__Host-nortfox-session" in setCookiesOf(answer);

    /**
     * Runs `meanwhile` while the first collect of an order, through a server
     * of its own on the same database, waits at the database with its write
     * of BankID's answer, `write`. Then the write goes on, or already once
     * `meanwhile` calls `letGo`. Gives the first collect's answer. Its server
     * reports nothing.
     */
    async function whileItWaits(order: Started, write: RegExp, meanwhile: (letGo: () => Promise<Response>) => Promise<void>): Promise<Response> {
      const holding = appPoolHolding(db, 2, write);
      const firstServer = signInApp(holding.database, { clock, options: { bankId: relyingParty(stand.endpoint, stand.credentials) } });
      const first = order.collect(firstServer);
      try {
        await untilAtGate(holding.gate, first);
        await meanwhile(() => {
          holding.gate.open();
          return first;
        });
      } finally {
        holding.gate.open();
        await first;
        await holding.pool.end();
      }
      await firstServer.app.afterAnswer.idle();
      expect(firstServer.reports).toEqual([]);
      return first;
    }

    /** What the second server, `standServer`, reported since `from`, once its work after the answers is done. */
    async function reportedSince(from: number): Promise<string[]> {
      await standServer.app.afterAnswer.idle();
      return reportsSince(standServer, from);
    }

    it.each(cross(WAYS, KINDS))("answers pending when BankID gave its complete answer to a collect whose write still waits, and the order completes with the person's signature: %s, %s", async (way, kind) => {
      const order = await startOf(way, kind, DEVICE);
      const { from, answer, started, collect, number } = order;
      const qrAt = (seconds: number): object => (kind === "other-device" ? { qrData: qrData(started.qrStartToken, started.qrStartSecret, seconds) } : {});
      const sessions = await sessionsOf(number);
      const reports = standServer.reports.length;
      stand.hint(started.orderRef, "userSign");
      moveTo(from, 2);
      expect(await jsonOf(await collect())).toEqual({ status: "pending", hintCode: "userSign", ...qrAt(2) });
      stand.complete(started.orderRef, number, `::ffff:${DEVICE}`);
      moveTo(from, 4);
      let done = await whileItWaits(order, COMPLETES[way], async () => {
        // The first claim, at 4.0, holds the order to 25.0, and the pace's two seconds run from there.
        moveTo(from, 26.999);
        expect(await jsonOf(await collect())).toMatchObject({ status: "pending", hintCode: "userSign" });
        expect(requestsOf("collect", started.orderRef)).toBe(2);
        moveTo(from, 27);
        const second = await collect();
        expect(await jsonOf(second.clone())).toEqual({ status: "pending", hintCode: "userSign", ...qrAt(27) });
        expect(opensSession(second)).toBe(false);
        expect(requestsOf("collect", started.orderRef)).toBe(3);
        expect(await orderRow(answer.orderId)).toMatchObject({ status: "pending", hint_code: "userSign", failed_on_own_error: false });
        expect(await reportedSince(reports)).toEqual([ANSWERED_BEFORE]);
        // The takeover's own claim is a lease as any other: the next collect asks nothing.
        moveTo(from, 28);
        expect(await jsonOf(await collect())).toEqual({ status: "pending", hintCode: "userSign", ...qrAt(28) });
        expect(requestsOf("collect", started.orderRef)).toBe(3);
      });
      if (kind === "this-device") {
        // The first collect's write holds the signed order until its nonce comes.
        expect(await jsonOf(done)).toEqual({ status: "pending" });
        done = await collect(standServer, { nonce: nonceIn(stand.orders.get(started.orderRef)?.start["returnUrl"]) });
      }
      expect(await jsonOf(done.clone())).toEqual({ status: "complete" });
      expect(opensSession(done)).toBe(way === "a sign-in");
      expect(await sessionsOf(number)).toBe(sessions + (way === "a sign-in" ? 1 : 0));
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "complete", failed_on_own_error: false });
      expect(requestsOf("collect", started.orderRef)).toBe(3);
      expect(await reportedSince(reports)).toEqual([]);
    });

    // The wait that issue #222 names: another transaction's lock. A verification's claim locks the person's identity itself, so only a sign-in's claim passes this one.
    it("answers pending while the first collect's write waits for another transaction's lock on the person's identity, and the sign-in then completes", async () => {
      const { from, answer, started, collect, number } = await startOf("a sign-in", "other-device", DEVICE);
      const reports = standServer.reports.length;
      const sessions = await sessionsOf(number);
      const otherPool = appPool(db, 2);
      const firstServer = signInApp(otherPool.database, { clock, options: { bankId: relyingParty(stand.endpoint, stand.credentials) } });
      stand.complete(started.orderRef, number, "198.51.100.87");
      moveTo(from, 2);
      let first: Promise<Response> | undefined;
      await superuser.query("BEGIN");
      try {
        await superuser.query("SELECT 1 FROM access.identities WHERE personal_identity_number = $1 AND status = 'active' FOR UPDATE", [number]);
        first = collect(firstServer);
        await untilSomeoneWaitsForLock(app);
        moveTo(from, 25);
        expect(await jsonOf(await collect())).toEqual({ status: "pending", qrData: qrData(started.qrStartToken, started.qrStartSecret, 25) });
        expect(requestsOf("collect", started.orderRef)).toBe(2);
      } finally {
        await superuser.query("COMMIT");
        await first;
        await otherPool.pool.end();
      }
      const done = await first;
      expect(await jsonOf(done.clone())).toEqual({ status: "complete" });
      expect(opensSession(done)).toBe(true);
      expect(await sessionsOf(number)).toBe(sessions + 1);
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "complete", failed_on_own_error: false });
      expect(await reportedSince(reports)).toEqual([ANSWERED_BEFORE]);
      expect(firstServer.reports).toEqual([]);
    });

    it.each(WAYS)("answers pending when BankID gave its failed answer to a collect whose write still waits, and the order fails with BankID's code: %s", async (way) => {
      const order = await startOf(way);
      const { from, answer, started, collect } = order;
      const reports = standServer.reports.length;
      stand.fail(started.orderRef, "userCancel");
      moveTo(from, 2);
      const failed = await whileItWaits(order, FAILS, async () => {
        moveTo(from, 25);
        expect(await jsonOf(await collect())).toEqual({ status: "pending", qrData: qrData(started.qrStartToken, started.qrStartSecret, 25) });
        expect(requestsOf("collect", started.orderRef)).toBe(2);
        expect(await reportedSince(reports)).toEqual([ANSWERED_BEFORE]);
      });
      expect(await jsonOf(failed)).toEqual({ status: "failed", hintCode: "userCancel" });
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "failed", hint_code: "userCancel", failed_on_own_error: false });
      moveTo(from, 60);
      expect(await jsonOf(await collect())).toEqual({ status: "failed", hintCode: "userCancel" });
      expect(requestsOf("collect", started.orderRef)).toBe(2);
      expect(await reportedSince(reports)).toEqual([]);
    });

    it.each(WAYS)("answers pending until the order's end when no write ever comes, as after a crash with BankID's complete answer, and then as any order past its end: %s", async (way) => {
      const { from, answer, started, collect, number } = await startOf(way);
      const reports = standServer.reports.length;
      const crashing = appPoolRewriting(db, 2, (text) => (COMPLETES[way].test(text) ? "SELECT access.no_write_here()" : text));
      const crash = signInApp(crashing.database, { clock, options: { bankId: relyingParty(stand.endpoint, stand.credentials) } });
      stand.complete(started.orderRef, number, "198.51.100.87");
      try {
        moveTo(from, 2);
        expect((await collect(crash)).status).toBe(500);
      } finally {
        await crashing.pool.end();
      }
      // The crash's lease ends at 23.0. Each takeover holds the order as long, asks once and reports once: nothing has ended the doubt since.
      for (const [seconds, asked] of [
        [24.999, 1],
        [25, 2],
        [47.999, 2],
        [48, 3],
        [599.999, 4],
      ] as const) {
        moveTo(from, seconds);
        const before = requestsOf("collect", started.orderRef);
        expect(await jsonOf(await collect()), String(seconds)).toEqual({ status: "pending", qrData: qrData(started.qrStartToken, started.qrStartSecret, seconds) });
        expect(requestsOf("collect", started.orderRef), String(seconds)).toBe(asked);
        expect(await reportedSince(reports), String(seconds)).toEqual(asked > before ? [ANSWERED_BEFORE] : []);
      }
      moveTo(from, 600);
      expect(await problemIn(await collect())).toMatchObject(
        way === "a sign-in" ? { status: 422, code: "sign-in-failed" } : { status: 422, code: "verification-failed", pointer: "/orderId" },
      );
      expect(requestsOf("collect", started.orderRef)).toBe(4);
      expect(await reportedSince(reports)).toEqual([]);
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "pending", failed_on_own_error: false });
    });

    // BankID's pending answer shows that no earlier ask got the order's end, so the next refusal is NortFox's own fault again.
    it.each(WAYS)("reads invalidParameters as NortFox's own error again once BankID has answered a takeover pending: %s", async (way) => {
      const { from, answer, started, collect } = await startOf(way);
      const reports = standServer.reports.length;
      const crashing = appPoolRewriting(db, 2, (text) => (text.includes("access.note_bankid_pending(") ? "SELECT access.no_note_here() AS count" : text));
      const crash = signInApp(crashing.database, { clock, options: { bankId: relyingParty(stand.endpoint, stand.credentials) } });
      try {
        moveTo(from, 2);
        expect((await collect(crash)).status).toBe(500);
      } finally {
        await crashing.pool.end();
      }
      moveTo(from, 25);
      expect(await jsonOf(await collect())).toMatchObject({ status: "pending", hintCode: "outstandingTransaction" });
      moveTo(from, 27);
      stand.answerNext(400, bankIdError("invalidParameters"));
      expect(await problemIn(await collect())).toMatchObject({ status: 500, code: "internal-error" });
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "failed", hint_code: null, failed_on_own_error: true });
      expect(requestsOf("collect", started.orderRef)).toBe(3);
      expect(await reportedSince(reports)).toEqual([ANSWERED_BEFORE]);
    });

    // BankID's maintenance answer says nothing of the order, so the first collect's answer may still be on its way.
    it.each(WAYS)("still answers pending at the ask after a takeover that BankID's maintenance answered, and the order completes: %s", async (way) => {
      const order = await startOf(way);
      const { from, answer, started, collect, number } = order;
      const reports = standServer.reports.length;
      stand.complete(started.orderRef, number, "198.51.100.87");
      moveTo(from, 2);
      const done = await whileItWaits(order, COMPLETES[way], async () => {
        moveTo(from, 25);
        stand.answerNext(503, bankIdError("maintenance"));
        expect(await jsonOf(await collect())).toMatchObject({ status: "pending" });
        expect(await reportedSince(reports)).toEqual([]);
        // The maintenance answer ended the takeover's lease, so the next ask comes two seconds after it.
        moveTo(from, 27);
        expect(await jsonOf(await collect())).toMatchObject({ status: "pending" });
        expect(requestsOf("collect", started.orderRef)).toBe(3);
        expect(await reportedSince(reports)).toEqual([ANSWERED_BEFORE]);
      });
      expect(await jsonOf(done)).toEqual({ status: "complete" });
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "complete", failed_on_own_error: false });
    });

    it.each(
      cross(WAYS, [
        ["unauthorized", 401, { status: 500, code: "internal-error" }, true],
        ["requestTimeout", 408, { status: 502, code: "bankid-failed" }, false],
      ] as const),
    )("answers every other error of BankID's at a takeover by the table: %s, %s", async (way, [code, status, problem, ownError]) => {
      const { from, answer, collect } = await startOf(way);
      const reports = standServer.reports.length;
      const crashing = appPoolRewriting(db, 2, (text) => (text.includes("access.note_bankid_pending(") ? "SELECT access.no_note_here() AS count" : text));
      const crash = signInApp(crashing.database, { clock, options: { bankId: relyingParty(stand.endpoint, stand.credentials) } });
      try {
        moveTo(from, 2);
        expect((await collect(crash)).status).toBe(500);
      } finally {
        await crashing.pool.end();
      }
      moveTo(from, 25);
      stand.answerNext(status, bankIdError(code));
      expect(await problemIn(await collect())).toMatchObject(problem);
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "failed", hint_code: null, failed_on_own_error: ownError });
      expect(await reportedSince(reports)).toEqual([`The BankID provider's collect failed: ${code} (bankid), status ${String(status)}.`]);
    });

    it.each(cross(WAYS, KINDS))("answers from the order as the first collect's write left it, when that write came while the takeover asked BankID: %s, %s", async (way, kind) => {
      const order = await startOf(way, kind, DEVICE);
      const { from, answer, started, collect, number } = order;
      const sessions = await sessionsOf(number);
      const reports = standServer.reports.length;
      stand.complete(started.orderRef, number, `::ffff:${DEVICE}`);
      moveTo(from, 2);
      const done = await whileItWaits(order, COMPLETES[way], async (letGo) => {
        moveTo(from, 25);
        const held = stand.holdNext();
        const second = collect();
        await held.reached;
        await letGo();
        held.release();
        const after = await second;
        expect(opensSession(after)).toBe(false);
        if (kind === "this-device") {
          // Signed and held until its nonce comes: pending, with no hint code and nothing about the person.
          expect(await jsonOf(after)).toEqual({ status: "pending" });
        } else if (way === "a sign-in") {
          // Used, as its session opened: the same answer as any later collect's.
          expect(await problemIn(after)).toMatchObject({ status: 422, code: "sign-in-failed" });
        } else {
          expect(await jsonOf(after)).toEqual({ status: "complete" });
        }
      });
      expect(await jsonOf(done)).toEqual({ status: kind === "this-device" ? "pending" : "complete" });
      expect(await orderRow(answer.orderId)).toMatchObject({ status: kind === "this-device" ? "signed" : "complete" });
      expect(await sessionsOf(number)).toBe(sessions + (way === "a sign-in" && kind === "other-device" ? 1 : 0));
      expect(await reportedSince(reports)).toEqual([ANSWERED_BEFORE]);
    });

    /** BankID's answers that leave an order as it is: how the stand-in gives each to the takeover, and what the takeover then reports. */
    const AS_IT_IS: readonly { readonly name: string; readonly status: number; readonly body: (orderRef: string) => unknown; readonly reported: readonly string[] }[] = [
      { name: "invalidParameters", status: 400, body: () => bankIdError("invalidParameters"), reported: [ANSWERED_BEFORE] },
      { name: "maintenance", status: 503, body: () => bankIdError("maintenance"), reported: [] },
      { name: "pending", status: 200, body: (orderRef) => ({ orderRef, status: "pending", hintCode: "userSign" }), reported: [] },
    ];

    // The first write holds the signed order while the takeover asks. A later collect with the nonce would complete it, so the takeover that brought it does.
    it.each(cross(WAYS, AS_IT_IS).map(([way, given]) => [way, given.name, given] as const))("completes an order for this device with the nonce that the takeover brought, when the first collect's write came while the takeover asked BankID: %s, answered %s", async (way, _name, given) => {
      const order = await startOf(way, "this-device", DEVICE);
      const { from, answer, started, collect, number } = order;
      const nonce = nonceIn(stand.orders.get(started.orderRef)?.start["returnUrl"]);
      const sessions = await sessionsOf(number);
      const reports = standServer.reports.length;
      stand.complete(started.orderRef, number, `::ffff:${DEVICE}`);
      moveTo(from, 2);
      const first = await whileItWaits(order, COMPLETES[way], async (letGo) => {
        moveTo(from, 25);
        const held = stand.holdNext({ status: given.status, body: given.body(started.orderRef) });
        const second = collect(standServer, { nonce });
        await held.reached;
        await letGo();
        expect(await orderRow(answer.orderId)).toMatchObject({ status: "signed" });
        held.release();
        const after = await second;
        expect(await jsonOf(after.clone())).toEqual({ status: "complete" });
        expect(opensSession(after)).toBe(way === "a sign-in");
      });
      // The first collect brought no nonce, so it left the order held.
      expect(await jsonOf(first.clone())).toEqual({ status: "pending" });
      expect(opensSession(first)).toBe(false);
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "complete", hint_code: null, failed_on_own_error: false });
      expect(requestsOf("collect", started.orderRef)).toBe(2);
      // The nonce completes the order once: a later collect with it opens no other session.
      moveTo(from, 60);
      const later = await collect(standServer, { nonce });
      expect(opensSession(later)).toBe(false);
      if (way === "a sign-in") {
        expect(await problemIn(later)).toMatchObject({ status: 422, code: "sign-in-failed" });
      } else {
        expect(await jsonOf(later)).toEqual({ status: "complete" });
      }
      expect(await sessionsOf(number)).toBe(sessions + (way === "a sign-in" ? 1 : 0));
      expect(await reportedSince(reports)).toEqual(given.reported);
    });

    it.each(cross(WAYS, AS_IT_IS).map(([way, given]) => [way, given.name, given] as const))("completes nothing with the nonce that the takeover brought, when the first collect's write held the order and the order then ended while the takeover asked BankID: %s, answered %s", async (way, _name, given) => {
      const order = await startOf(way, "this-device", DEVICE);
      const { from, answer, started, collect, number } = order;
      const nonce = nonceIn(stand.orders.get(started.orderRef)?.start["returnUrl"]);
      const sessions = await sessionsOf(number);
      const reports = standServer.reports.length;
      stand.complete(started.orderRef, number, `::ffff:${DEVICE}`);
      moveTo(from, 576);
      await whileItWaits(order, COMPLETES[way], async (letGo) => {
        moveTo(from, 599);
        const held = stand.holdNext({ status: given.status, body: given.body(started.orderRef) });
        const second = collect(standServer, { nonce });
        await held.reached;
        await letGo();
        moveTo(from, 600);
        held.release();
        const after = await second;
        expect(await problemIn(after.clone())).toMatchObject({ status: 422, code: way === "a sign-in" ? "sign-in-failed" : "verification-failed" });
        expect(opensSession(after)).toBe(false);
      });
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "signed" });
      expect(await sessionsOf(number)).toBe(sessions);
      expect(await reportedSince(reports)).toEqual(given.reported);
    });

    it.each(WAYS)("answers pending with the QR data of the second in which BankID answered the takeover, not of its claim: %s", async (way) => {
      const order = await startOf(way);
      const { from, started, collect, number } = order;
      const reports = standServer.reports.length;
      stand.complete(started.orderRef, number, "198.51.100.87");
      moveTo(from, 2);
      const first = await whileItWaits(order, COMPLETES[way], async () => {
        moveTo(from, 25);
        const held = stand.holdNext();
        const second = collect();
        await held.reached;
        moveTo(from, 32);
        held.release();
        expect(await jsonOf(await second)).toEqual({ status: "pending", qrData: qrData(started.qrStartToken, started.qrStartSecret, 32) });
        expect(await reportedSince(reports)).toEqual([ANSWERED_BEFORE]);
      });
      expect(await jsonOf(first)).toEqual({ status: "complete" });
    });

    it.each(WAYS)("answers pending with the hint code that the order keeps now, when the first collect's note of it came while the takeover asked BankID: %s", async (way) => {
      const order = await startOf(way);
      const { from, answer, started, collect } = order;
      const reports = standServer.reports.length;
      stand.hint(started.orderRef, "userSign");
      moveTo(from, 2);
      const first = await whileItWaits(order, /access\.note_bankid_pending\(/, async (letGo) => {
        moveTo(from, 25);
        expect(await orderRow(answer.orderId)).toMatchObject({ status: "pending", hint_code: null });
        const held = stand.holdNext({ status: 400, body: bankIdError("invalidParameters") });
        const second = collect();
        await held.reached;
        await letGo();
        held.release();
        expect(await jsonOf(await second)).toEqual({ status: "pending", hintCode: "userSign", qrData: qrData(started.qrStartToken, started.qrStartSecret, 25) });
        expect(await reportedSince(reports)).toEqual([ANSWERED_BEFORE]);
      });
      expect(await jsonOf(first)).toMatchObject({ status: "pending", hintCode: "userSign" });
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "pending", hint_code: "userSign", failed_on_own_error: false });
    });

    it.each(WAYS)("leaves an order that its person cancelled while the takeover asked BankID failed, for both collects: %s", async (way) => {
      const order = await startOf(way);
      const { from, answer, started, collect, cancel, number } = order;
      const sessions = await sessionsOf(number);
      const reports = standServer.reports.length;
      stand.complete(started.orderRef, number, "198.51.100.87");
      moveTo(from, 2);
      const first = await whileItWaits(order, COMPLETES[way], async () => {
        moveTo(from, 25);
        const held = stand.holdNext();
        const second = collect();
        await held.reached;
        expect((await cancel()).status).toBe(204);
        held.release();
        expect(await jsonOf(await second)).toEqual({ status: "failed" });
      });
      expect(await jsonOf(first)).toEqual({ status: "failed" });
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "failed", hint_code: null, failed_on_own_error: false });
      expect(await sessionsOf(number)).toBe(sessions);
      expect((await reportedSince(reports)).sort()).toEqual(["The BankID provider's cancel failed: invalidParameters (bankid), status 400.", ANSWERED_BEFORE]);
    });

    it.each(WAYS)("answers an order that ended while the takeover asked BankID as any order past its end: %s", async (way) => {
      const order = await startOf(way);
      const { from, started, collect, number } = order;
      const reports = standServer.reports.length;
      stand.complete(started.orderRef, number, "198.51.100.87");
      moveTo(from, 576);
      await whileItWaits(order, COMPLETES[way], async () => {
        moveTo(from, 599);
        const held = stand.holdNext();
        const second = collect();
        await held.reached;
        moveTo(from, 600);
        held.release();
        expect(await problemIn(await second)).toMatchObject({ status: 422, code: way === "a sign-in" ? "sign-in-failed" : "verification-failed" });
        expect(requestsOf("collect", started.orderRef)).toBe(2);
      });
      expect(await reportedSince(reports)).toEqual([ANSWERED_BEFORE]);
    });

    // BankID answers a completed order once. Should it ever answer both asks complete, the order's one conditional update still lets one write complete it.
    it.each(WAYS)("completes the order once, with one session, when BankID answers both collects complete: %s", async (way) => {
      const order = await startOf(way);
      const { from, answer, started, collect, number } = order;
      const sessions = await sessionsOf(number);
      stand.complete(started.orderRef, number, "198.51.100.87");
      moveTo(from, 2);
      const first = await whileItWaits(order, COMPLETES[way], async () => {
        moveTo(from, 25);
        stand.answerNext(200, {
          orderRef: started.orderRef,
          status: "complete",
          completionData: { user: { personalNumber: number.replace("-", "") }, device: { ipAddress: "198.51.100.87" } },
        });
        const second = await collect();
        expect(await jsonOf(second.clone())).toEqual({ status: "complete" });
        expect(opensSession(second)).toBe(way === "a sign-in");
      });
      expect(opensSession(first)).toBe(false);
      if (way === "a sign-in") {
        expect(await problemIn(first)).toMatchObject({ status: 422, code: "sign-in-failed" });
      } else {
        expect(await jsonOf(first)).toEqual({ status: "complete" });
      }
      expect(await sessionsOf(number)).toBe(sessions + (way === "a sign-in" ? 1 : 0));
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "complete" });
    });
  });

  it("leaves no token in an answer or a report, and no secret in clear in the database", async () => {
    expect(standServer.providerStarts.length).toBeGreaterThan(0);
    for (const target of [standServer, handTimed, expired, otherRoot, broken]) {
      target.reports.splice(0);
    }
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db, { deviceAddresses: ["::ffff:203.0.113.82", "::ffff:203.0.113.87", "198.51.100.83", "198.51.100.86", "198.51.100.87"] });
  });
});
