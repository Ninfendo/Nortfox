// SPDX-License-Identifier: AGPL-3.0-only

// Cancel (slice 2f, part 3b; issue section 5; the owner's answer 2; plan
// F26, 2.11 step 5 and 2.13): O6, and O4's last half, through the API, with
// the relying party provider against the local stand-in of BankID's API and
// the test clock. cancelBankIdLogin and cancelBankIdVerification fail a
// pending order at NortFox and then ask BankID's cancel, and fail a held
// order at NortFox alone; the sign-in's cancel fails an order at the first
// login's password step too. Both answer 204, and 422 for an order that does
// not work here. A new start cancels the same browser's or session's own
// orders first. BankID's error on a cancel is reported and changes nothing.
// A later collect of an order that NortFox failed answers failed with no
// hint code. A wrong nonce at the password step fails the order through the
// sign-in's cancel (the owner's question 8, default B). The people are made
// up, each personnummer is one of the fixture guard's list, and each address
// is of the documentation ranges.

import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { appPool, appPoolHolding, problemIn, untilAtGate, type AppPool, type ProblemBody } from "../../../test/api.ts";
import {
  bankIdSignIn,
  cancelLogin,
  cancelVerification,
  collectLogin,
  collectVerification,
  confirmLogin,
  freeNumber,
  nonceIn,
  startVerification,
  startedLogin,
  turnOnBankId,
  type BankIdOrderAnswer,
  type StartedLogin,
} from "../../../test/bankid.ts";
import { standIn, type StandIn } from "../../../test/bankid-stand-in.ts";
import { freshDatabase, inTransaction, type TestDatabase } from "../../../test/database.ts";
import { deleteIdentity } from "../../../test/identities.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../test/oauth.ts";
import { profile } from "../../../test/profile.ts";
import {
  MINUTE,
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
import { tokenHash } from "../../auth/tokens.ts";
import type { BankIdStarted } from "./bankid/provider.ts";
import { relyingParty } from "./bankid/relying-party.ts";

/** The one answer of a sign-in's collect or cancel of an order that does not work here. */
const ORDER_FAILED: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Inloggningen misslyckades: BankID-ordern är okänd, använd, har gått ut eller startades i en annan webbläsare.",
  code: "sign-in-failed",
};

/** The one answer of a verification's collect or cancel of an order that is not the person's live one, in this session. */
const ORDER_UNKNOWN: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Verifieringen misslyckades: BankID-ordern är okänd, använd, har gått ut eller hör till en annan person.",
  code: "verification-failed",
  pointer: "/orderId",
};

/** A made-up nonce that is no order's. */
const WRONG_NONCE = `nfn_${"C".repeat(43)}`;

/** A made-up order id that no order has. */
const NO_ORDER = `nfb_${"A".repeat(43)}`;

describe("cancelling a BankID order", () => {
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
    expect(standServer.reports).toEqual([]);
  });

  afterAll(async () => {
    await stand.close();
    await pool.pool.end();
    await db.close();
  });

  /** A new person with a free personnummer, with BankID on unless `bankIdOn` is false. */
  async function bankIdPerson(bankIdOn = true): Promise<TestIdentity & { readonly personalIdentityNumber: string }> {
    const personalIdentityNumber = await freeNumber(owner);
    const person = await addSignInIdentity(owner, { personalIdentityNumber });
    people.push(person);
    if (bankIdOn) {
      await turnOnBankId(owner, person.id);
    }
    return { ...person, personalIdentityNumber };
  }

  /** Moves the clock on to `seconds` after `from`. */
  function moveTo(from: number, seconds: number): void {
    clock.advance(from + seconds * SECOND - clock.now().getTime());
  }

  /** The last start that the stand-in's app answered. */
  function lastStart(): BankIdStarted {
    const started = standServer.providerStarts.at(-1);
    if (started === undefined) {
      throw new Error("The provider answered no start.");
    }
    return started;
  }

  /** How many requests to `path` of the order `orderRef` reached the stand-in. */
  function requestsOf(path: "collect" | "cancel", orderRef: string): number {
    return stand.requests.filter((request) => request.path.endsWith(`/${path}`) && (request.body as { orderRef?: unknown }).orderRef === orderRef).length;
  }

  /** Which of BankID's calls a request to the stand-in's `path` is: a start, by auth or sign, a collect or a cancel. */
  function callOf(path: string): string {
    const call = path.split("/").at(-1) ?? "";
    return call === "auth" || call === "sign" ? "start" : call;
  }

  /** The order's status, its kept hint code, its identity and its personnummer, by NortFox's id of it. */
  async function orderRow(orderId: string): Promise<Readonly<Record<string, unknown>> | undefined> {
    const found = await superuser.query("SELECT status, hint_code, identity_id, personal_identity_number FROM access.bankid_orders WHERE token_hash = $1", [tokenHash(orderId)]);
    return found.rows[0] as Readonly<Record<string, unknown>> | undefined;
  }

  type Way = "a sign-in" | "a verification";
  const WAYS: readonly Way[] = ["a sign-in", "a verification"];

  /** An order started through the stand-in's app, with its collect and its cancel. */
  interface Started {
    readonly from: number;
    readonly answer: BankIdOrderAnswer;
    readonly started: BankIdStarted;
    readonly collect: (body?: Readonly<Record<string, unknown>>) => Promise<Response>;
    readonly cancel: () => Promise<Response>;
    /** The personnummer that may sign it. */
    readonly number: string;
    /** The person's session, for a verification; the browser's login cookie, for a sign-in. */
    readonly session?: string;
    readonly login?: string;
  }

  /** Who an order is for: a person with BankID on, and for a verification the person's BankID session; for a sign-in the browser's login cookie, once it has one. */
  interface Who {
    readonly personalIdentityNumber: string;
    readonly person?: TestIdentity;
    readonly session?: string;
    readonly login?: string | undefined;
  }

  async function someone(way: Way): Promise<Who> {
    const person = await bankIdPerson();
    return way === "a sign-in" ? { person, personalIdentityNumber: person.personalIdentityNumber } : { person, personalIdentityNumber: person.personalIdentityNumber, session: await bankIdSignIn(server, server.bankId, person) };
  }

  /** Starts an order of `kind` from `ipAddress`: a sign-in's in the browser of `who`'s login cookie, or a new one's; or a verification's in `who`'s session. */
  async function startOf(way: Way, kind: "other-device" | "this-device" = "other-device", who?: Who, ipAddress = "203.0.113.90"): Promise<Started> {
    const person = who ?? (await someone(way));
    const from = clock.now().getTime();
    if (way === "a sign-in") {
      const answer: StartedLogin = await startedLogin(standServer, { kind }, { ipAddress, ...(person.login === undefined ? {} : { cookies: { login: person.login } }) });
      return {
        from,
        answer,
        started: lastStart(),
        collect: (body = {}) => collectLogin(standServer, answer.orderId, answer.login, {}, body),
        cancel: () => cancelLogin(standServer, answer.orderId, answer.login),
        number: person.personalIdentityNumber,
        login: answer.login,
      };
    }
    const session = person.session ?? "";
    const answer = await jsonOf<BankIdOrderAnswer>(await startVerification(standServer, session, "updateMe", { firstName: "Alva", lastName: "Avbryt" }, undefined, ipAddress, { kind }), 201);
    return {
      from,
      answer,
      started: lastStart(),
      collect: (body = {}) => collectVerification(standServer, session, answer.orderId, undefined, body),
      cancel: () => cancelVerification(standServer, session, answer.orderId),
      number: person.personalIdentityNumber,
      session,
    };
  }

  /** The refusal of a cancel or a collect of an order that does not work here, by way. */
  const refusalOf = (way: Way): ProblemBody => (way === "a sign-in" ? ORDER_FAILED : ORDER_UNKNOWN);

  describe("O6: each cancel", () => {
    it.each(WAYS)("fails a pending order at NortFox and then at BankID, answers 204, and a later collect answers failed with no hint code: %s", async (way) => {
      const { from, answer, started, collect, cancel } = await startOf(way);
      stand.hint(started.orderRef, "userSign");
      moveTo(from, 2);
      expect(await jsonOf(await collect())).toMatchObject({ status: "pending", hintCode: "userSign" });
      const cancelled = await cancel();
      expect(cancelled.status).toBe(204);
      expect(await cancelled.text()).toBe("");
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "failed", hint_code: null });
      expect(requestsOf("cancel", started.orderRef)).toBe(1);
      moveTo(from, 4);
      expect(await jsonOf(await collect())).toEqual({ status: "failed" });
      expect(requestsOf("collect", started.orderRef)).toBe(1);
      // A second cancel finds it failed: 204, and BankID is asked nothing.
      expect((await cancel()).status).toBe(204);
      expect(requestsOf("cancel", started.orderRef)).toBe(1);
    });

    it.each(WAYS)("fails a held order at NortFox alone, keeping no personnummer, so its nonce completes nothing: %s", async (way) => {
      const { from, answer, started, collect, cancel, number } = await startOf(way, "this-device", undefined, "203.0.113.91");
      stand.complete(started.orderRef, number, "::ffff:203.0.113.91");
      moveTo(from, 2);
      expect(await jsonOf(await collect())).toEqual({ status: "pending" });
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "signed", personal_identity_number: number });
      expect((await cancel()).status).toBe(204);
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "failed", personal_identity_number: null, ...(way === "a sign-in" ? { identity_id: null } : {}) });
      expect(requestsOf("cancel", started.orderRef)).toBe(0);
      const nonce = nonceIn(stand.orders.get(started.orderRef)?.start["returnUrl"]);
      const later = await collect({ nonce });
      expect(await jsonOf(later.clone())).toEqual({ status: "failed" });
      expect(setCookiesOf(later)).toEqual({});
    });

    it("fails a sign-in at the first login's password step, with no BankID call, and the step then takes no password", async () => {
      const person = await bankIdPerson(false);
      const { from, answer, started, collect, cancel, login } = await startOf("a sign-in", "other-device", person);
      stand.complete(started.orderRef, person.personalIdentityNumber, "198.51.100.92");
      moveTo(from, 2);
      expect(await jsonOf(await collect())).toEqual({ status: "password-step" });
      expect((await cancel()).status).toBe(204);
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "failed", identity_id: null, personal_identity_number: null });
      expect(requestsOf("cancel", started.orderRef)).toBe(0);
      expect((await confirmLogin(standServer, answer.orderId, person.password, login)).status).toBe(422);
    });

    // A new start cancels the browser's own pending and held orders (plan F26), not one at the password step.
    it("leaves a sign-in at the first login's password step as it is at a new start in the same browser, so the step still takes the password", async () => {
      const person = await bankIdPerson(false);
      const { from, answer, started, collect, login } = await startOf("a sign-in", "other-device", person);
      stand.complete(started.orderRef, person.personalIdentityNumber, "198.51.100.93");
      moveTo(from, 2);
      expect(await jsonOf(await collect())).toEqual({ status: "password-step" });
      const atNext = stand.requests.length;
      const next = await startOf("a sign-in", "other-device", { ...person, login });
      expect(next.login).toBe(login);
      expect(stand.requests.slice(atNext).map((request) => callOf(request.path))).toEqual(["start"]);
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "password-step", identity_id: person.id, personal_identity_number: person.personalIdentityNumber });
      expect(await orderRow(next.answer.orderId)).toMatchObject({ status: "pending" });
      expect((await confirmLogin(standServer, answer.orderId, person.password, login)).status).toBe(204);
    });

    it.each(WAYS)("refuses an order that is unknown, another browser's or session's, used, or past its end before and after the purge, and changes nothing: %s", async (way) => {
      const who = await someone(way);
      const { from, answer, started, collect, cancel, number, login } = await startOf(way, "other-device", who);
      // Unknown.
      const unknown = way === "a sign-in" ? await cancelLogin(standServer, NO_ORDER, login) : await cancelVerification(standServer, who.session ?? "", NO_ORDER);
      expect(await problemIn(unknown)).toEqual(refusalOf(way));
      // Another browser's, or another session's of the same person.
      if (way === "a sign-in") {
        const other = await startedLogin(standServer, {}, { ipAddress: "203.0.113.93" });
        expect(await problemIn(await cancelLogin(standServer, answer.orderId, other.login))).toEqual(ORDER_FAILED);
      } else {
        if (who.person === undefined) {
          throw new Error("The verification's person is not known.");
        }
        const otherSession = await bankIdSignIn(server, server.bankId, { ...who.person, personalIdentityNumber: number });
        expect(await problemIn(await cancelVerification(standServer, otherSession, answer.orderId))).toEqual(ORDER_UNKNOWN);
        expect(await problemIn(await collectVerification(standServer, otherSession, answer.orderId))).toEqual(ORDER_UNKNOWN);
      }
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "pending" });
      expect(requestsOf("cancel", started.orderRef)).toBe(0);
      // Used: the sign-in's order opened its session; the verification's order approved its change.
      stand.complete(started.orderRef, number, "198.51.100.94");
      moveTo(from, 2);
      expect(await jsonOf(await collect())).toEqual({ status: "complete" });
      if (way === "a verification") {
        // A complete order that is not used yet: 204, and nothing changes.
        expect((await cancel()).status).toBe(204);
        expect(await orderRow(answer.orderId)).toMatchObject({ status: "complete" });
        expect((await profile.updateMe(standServer, who.session ?? "", { firstName: "Alva", lastName: "Avbryt", verification: { bankIdOrderId: answer.orderId } })).status).toBe(200);
      }
      expect(await problemIn(await cancel())).toEqual(refusalOf(way));
      expect(requestsOf("cancel", started.orderRef)).toBe(0);
      // Past its 10 minutes, before and after the purge.
      const ending = await startOf(way, "other-device", who);
      clock.advance(10 * MINUTE);
      expect(await problemIn(await ending.cancel())).toEqual(refusalOf(way));
      await inTransaction(app, { channel: "rest" }, () => app.query("SELECT access.purge_expired($1)", [clock.now()]));
      expect(await orderRow(ending.answer.orderId)).toBeUndefined();
      expect(await problemIn(await ending.cancel())).toEqual(refusalOf(way));
      expect(requestsOf("cancel", ending.started.orderRef)).toBe(0);
    });

    it.each(["other-device", "this-device"] as const)("refuses another session's cancel of the person's verification order for %s, pending or held, and changes nothing", async (kind) => {
      const who = await someone("a verification");
      if (who.person === undefined) {
        throw new Error("The verification's person is not known.");
      }
      const { from, answer, started, collect, number } = await startOf("a verification", kind, who, "203.0.113.88");
      const otherSession = await bankIdSignIn(server, server.bankId, { ...who.person, personalIdentityNumber: number });
      expect(await problemIn(await cancelVerification(standServer, otherSession, answer.orderId))).toEqual(ORDER_UNKNOWN);
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "pending" });
      if (kind === "this-device") {
        // Held: BankID signed it, and its nonce has not come.
        stand.complete(started.orderRef, number, "::ffff:203.0.113.88");
        moveTo(from, 2);
        expect(await jsonOf(await collect())).toEqual({ status: "pending" });
        expect(await orderRow(answer.orderId)).toMatchObject({ status: "signed", personal_identity_number: number });
        expect(await problemIn(await cancelVerification(standServer, otherSession, answer.orderId))).toEqual(ORDER_UNKNOWN);
        expect(await orderRow(answer.orderId)).toMatchObject({ status: "signed", personal_identity_number: number });
      }
      expect(requestsOf("cancel", started.orderRef)).toBe(0);
    });

    it("refuses a sign-in's cancel from a browser with no login cookie, and changes nothing", async () => {
      const { answer, started } = await startOf("a sign-in");
      expect(await problemIn(await cancelLogin(standServer, answer.orderId, undefined))).toEqual(ORDER_FAILED);
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "pending" });
      expect(requestsOf("cancel", started.orderRef)).toBe(0);
    });

    it.each(WAYS)("is cancelled by a new start in the same browser or session: a pending order at NortFox and at BankID, a held one at NortFox alone: %s", async (way) => {
      const who = await someone(way);
      const pending = await startOf(way, "other-device", who);
      const atHeld = stand.requests.length;
      const held = await startOf(way, "this-device", way === "a sign-in" ? { ...who, login: pending.login } : who, "203.0.113.95");
      // The held order's start cancels the pending order at BankID before it asks BankID to start, so a verification never meets
      // alreadyInProgress for its own earlier order.
      expect(stand.requests.slice(atHeld).map((request) => [callOf(request.path), (request.body as { orderRef?: unknown }).orderRef])).toEqual([
        ["cancel", pending.started.orderRef],
        ["start", undefined],
      ]);
      stand.complete(held.started.orderRef, held.number, "::ffff:203.0.113.95");
      moveTo(held.from, 2);
      expect(await jsonOf(await held.collect())).toEqual({ status: "pending" });
      expect(await orderRow(held.answer.orderId)).toMatchObject({ status: "signed" });
      // Another browser's order and another session's are not the new start's own.
      const others = await startOf(way, "other-device");
      const atNext = stand.requests.length;
      const next = await startOf(way, "other-device", way === "a sign-in" ? { ...who, login: pending.login } : who);
      // The next start cancels the held order at NortFox alone, and asks BankID only to start.
      expect(stand.requests.slice(atNext).map((request) => callOf(request.path))).toEqual(["start"]);
      expect(await orderRow(pending.answer.orderId)).toMatchObject({ status: "failed", hint_code: null });
      expect(await orderRow(held.answer.orderId)).toMatchObject({ status: "failed", personal_identity_number: null });
      expect(await orderRow(others.answer.orderId)).toMatchObject({ status: "pending" });
      expect(await orderRow(next.answer.orderId)).toMatchObject({ status: "pending" });
      expect(requestsOf("cancel", pending.started.orderRef)).toBe(1);
      expect(requestsOf("cancel", held.started.orderRef)).toBe(0);
      expect(requestsOf("cancel", others.started.orderRef)).toBe(0);
    });

    it.each(WAYS)("reports BankID's error on its cancel, after the answer, and the order fails all the same: %s", async (way) => {
      const { answer, started, cancel } = await startOf(way);
      stand.answerNext(400, { errorCode: "invalidParameters", details: "Made up." });
      expect((await cancel()).status).toBe(204);
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "failed" });
      expect(requestsOf("cancel", started.orderRef)).toBe(1);
      await standServer.app.afterAnswer.idle();
      expect(standServer.reports.splice(0).map((error) => (error as Error).message)).toEqual(["The BankID provider's cancel failed: invalidParameters (bankid), status 400."]);
    });
  });

  describe("O4: an order that NortFox failed", () => {
    it.each(WAYS)("sends BankID nothing for an order that bankid-unknown-person failed, at a cancel or a new start, and reports nothing: %s", async (way) => {
      if (way === "a verification") {
        // A verification order is for the person's own personnummer: another number fails it, as on main, with no hint code.
        const { from, answer, started, collect, cancel, session } = await startOf(way);
        stand.complete(started.orderRef, await freeNumber(owner), "198.51.100.96");
        moveTo(from, 2);
        expect(await jsonOf(await collect())).toEqual({ status: "failed" });
        expect((await cancel()).status).toBe(204);
        await startOf(way, "other-device", { personalIdentityNumber: "", session: session ?? "" });
        expect(await orderRow(answer.orderId)).toMatchObject({ status: "failed", personal_identity_number: null });
        expect(requestsOf("cancel", started.orderRef)).toBe(0);
        return;
      }
      const { from, answer, started, collect, cancel, login } = await startOf(way, "other-device", { personalIdentityNumber: await freeNumber(owner) });
      stand.complete(started.orderRef, await freeNumber(owner), "198.51.100.96");
      moveTo(from, 2);
      expect(await problemIn(await collect())).toMatchObject({ status: 422, code: "bankid-unknown-person" });
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "failed", identity_id: null, personal_identity_number: null, hint_code: null });
      expect((await cancel()).status).toBe(204);
      await startOf(way, "other-device", { personalIdentityNumber: "", ...(login === undefined ? {} : { login }) });
      expect(requestsOf("cancel", started.orderRef)).toBe(0);
      moveTo(from, 4);
      expect(await jsonOf(await collect())).toEqual({ status: "failed" });
    });

    it.each(
      WAYS.flatMap((way) => (["a cancel", "a new start", "a wrong nonce", "another device address"] as const).map((path) => [way, path] as const)),
    )("answers a later collect of %s's order that NortFox failed by %s with failed and no hint code, though BankID's pending code was kept", async (way, path) => {
      const who = await someone(way);
      const { from, answer, started, collect, cancel, login } = await startOf(way, "this-device", who, "203.0.113.97");
      stand.hint(started.orderRef, "userSign");
      moveTo(from, 2);
      expect(await jsonOf(await collect())).toEqual({ status: "pending", hintCode: "userSign" });
      switch (path) {
        case "a cancel":
          expect((await cancel()).status).toBe(204);
          break;
        case "a new start":
          await startOf(way, "other-device", { ...who, ...(login === undefined ? {} : { login }) });
          break;
        case "a wrong nonce":
          expect((await collect({ nonce: WRONG_NONCE })).status).toBe(422);
          break;
        case "another device address":
          stand.complete(started.orderRef, who.personalIdentityNumber, "198.51.100.97");
          moveTo(from, 4);
          expect((await collect()).status).toBe(422);
          break;
      }
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "failed", hint_code: null });
      moveTo(from, 6);
      const nonce = nonceIn(stand.orders.get(started.orderRef)?.start["returnUrl"]);
      expect(await jsonOf(await collect({ nonce }))).toEqual({ status: "failed" });
    });
  });

  describe("the races", () => {
    it.each(WAYS)("leaves an order failed, never complete too, when a cancel comes while a collect completes it: %s", async (way) => {
      const holding = appPoolHolding(db, 2, way === "a sign-in" ? /complete_bankid_login/ : /complete_bankid_verification/);
      const held = signInApp(holding.database, { clock, options: { bankId: relyingParty(stand.endpoint, stand.credentials) } });
      try {
        const { from, answer, started, cancel, number, login, session } = await startOf(way);
        stand.complete(started.orderRef, number, "198.51.100.98");
        moveTo(from, 2);
        const collecting = way === "a sign-in" ? collectLogin(held, answer.orderId, login) : collectVerification(held, session ?? "", answer.orderId);
        await untilAtGate(holding.gate, collecting);
        expect((await cancel()).status).toBe(204);
        holding.gate.open();
        const collected = await collecting;
        expect(await jsonOf(collected.clone())).toEqual({ status: "failed" });
        expect(setCookiesOf(collected)).toEqual({});
        expect(await orderRow(answer.orderId)).toMatchObject({ status: "failed", personal_identity_number: null });
        // BankID has answered the order complete, so it refuses the cancel that came after: the error is reported, and changes nothing.
        await standServer.app.afterAnswer.idle();
        expect(standServer.reports.splice(0).map((error) => (error as Error).message)).toEqual(["The BankID provider's cancel failed: invalidParameters (bankid), status 400."]);
      } finally {
        await holding.pool.end();
      }
    });
  });

  describe("a wrong nonce at the first login's password step (the owner's question 8, default B)", () => {
    it("fails the order through the sign-in's cancel: it keeps no number or identity, the collect answers 422, and the step then takes no password", async () => {
      const person = await bankIdPerson(false);
      const { from, answer, started, collect, login } = await startOf("a sign-in", "this-device", person, "203.0.113.99");
      stand.complete(started.orderRef, person.personalIdentityNumber, "::ffff:203.0.113.99");
      const nonce = nonceIn(stand.orders.get(started.orderRef)?.start["returnUrl"]);
      moveTo(from, 2);
      expect(await jsonOf(await collect({ nonce }))).toEqual({ status: "password-step" });
      expect(await problemIn(await collect({ nonce: WRONG_NONCE }))).toEqual(ORDER_FAILED);
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "failed", identity_id: null, personal_identity_number: null });
      expect(requestsOf("cancel", started.orderRef)).toBe(0);
      expect((await confirmLogin(standServer, answer.orderId, person.password, login)).status).toBe(422);
      expect(await jsonOf(await collect({ nonce }))).toEqual({ status: "failed" });
    });

    // The wrong nonce's collect read the order held, or pending for another device, and waits before its fail; meanwhile a collect of the same browser takes the order to the password step.
    it.each(["this-device", "other-device"] as const)("fails the order of a first login for %s that another collect took to the password step while the wrong nonce's collect failed it", async (kind) => {
      const person = await bankIdPerson(false);
      const { from, answer, started, collect, login } = await startOf("a sign-in", kind, person, "203.0.113.99");
      stand.complete(started.orderRef, person.personalIdentityNumber, "::ffff:203.0.113.99");
      // For this device the right nonce takes the held order on; for another device a collect that asks BankID completes the pending one.
      const right = kind === "this-device" ? { nonce: nonceIn(stand.orders.get(started.orderRef)?.start["returnUrl"]) } : {};
      moveTo(from, 2);
      if (kind === "this-device") {
        expect(await jsonOf(await collect())).toEqual({ status: "pending" });
        expect(await orderRow(answer.orderId)).toMatchObject({ status: "signed" });
      }
      const holding = appPoolHolding(db, 2, /access\.(fail_bankid_order|cancel_bankid_login)\(/);
      const held = signInApp(holding.database, { clock, options: { bankId: relyingParty(stand.endpoint, stand.credentials) } });
      try {
        const wrong = collectLogin(held, answer.orderId, login, {}, { nonce: WRONG_NONCE });
        await untilAtGate(holding.gate, wrong);
        expect(await jsonOf(await collect(right))).toEqual({ status: "password-step" });
        holding.gate.open();
        expect(await problemIn(await wrong)).toEqual(ORDER_FAILED);
      } finally {
        await holding.pool.end();
      }
      expect(await orderRow(answer.orderId)).toMatchObject({ status: "failed", identity_id: null, personal_identity_number: null });
      expect(requestsOf("cancel", started.orderRef)).toBe(0);
      expect((await confirmLogin(standServer, answer.orderId, person.password, login)).status).toBe(422);
    });
  });

  it("leaves no token in an answer or a report, and no secret in clear in the database", async () => {
    expect(standServer.providerStarts.length).toBeGreaterThan(0);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db, { deviceAddresses: ["::ffff:203.0.113.88", "::ffff:203.0.113.91", "::ffff:203.0.113.95", "::ffff:203.0.113.99", "198.51.100.97"] });
  });
});
