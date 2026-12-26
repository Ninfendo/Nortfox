// SPDX-License-Identifier: AGPL-3.0-only

// The two kinds of BankID order for a verification (slice 2f, part 2b; issue
// sections 2 and 3): PL5's verification half, with another session in place
// of another browser, and #175. Every verification order is bound to the
// session that started it: only that session finds, collects and uses it,
// and another session of the same person gets 422 verification-failed, from
// a collect at /orderId, and from updateMe, unlinkOidc and deleteMe with the
// order at /verification, as for another person's order. An order for this
// device completes only with its nonce, in that session, and only when
// BankID saw the device at its public start address of the same family, or
// the check is skipped, with a report that names no address. A wrong nonce
// and another device address fail the order in the check's own transaction,
// so the refusal leaves it failed, and a later collect with the right nonce
// answers failed and asks BankID nothing. Until its nonce comes, an order
// that BankID completed with the person's own personnummer is held, signed,
// and answers pending with nothing more; another number fails it. Each case
// that the done-when lines name "against the stand-in" runs the relying
// party provider against the local stand-in of BankID's API; the rest run
// the fake provider. The people are made up, each personnummer is one of the
// fixture guard's list, and each address is of the documentation ranges or a
// private one.

import { randomBytes, randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { appPool, appPoolHolding, problemIn, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { BANKID_PACE_MS, bankIdSignIn, collectVerification, freeNumber, nonceIn, nonceOf, startVerification, turnOnBankId, type BankIdOrderAnswer, type FakeBankId } from "../../../test/bankid.ts";
import { standIn, type StandIn } from "../../../test/bankid-stand-in.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { deleteIdentity } from "../../../test/identities.ts";
import { TestIdentityProvider } from "../../../test/identity-provider.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../test/oauth.ts";
import { linkAccount, unlinkOidcWith } from "../../../test/oidc.ts";
import { profile } from "../../../test/profile.ts";
import { expectNoSecretsAtRest, expectNoSecretsInAnswers } from "../../../test/secrets.ts";
import { SECOND, TEST_ORIGIN, addSignInIdentity, expectNoSecretsAtRestFromSignInApps, jsonOf, signInApp, testClock, type SignInApp, type TestIdentity } from "../../../test/sign-in.ts";
import { tokenHash } from "../../auth/tokens.ts";
import { relyingParty } from "../auth/bankid/relying-party.ts";

/** A collect's answer for an order that is not the session's live one, and for a wrong nonce or another device address, which fail it. */
const ORDER_UNKNOWN: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Verifieringen misslyckades: BankID-ordern är okänd, använd, har gått ut eller hör till en annan person.",
  code: "verification-failed",
  pointer: "/orderId",
};

/** A change's answer for an order that does not count for it. */
const FAILED: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Verifieringen misslyckades: BankID-ordern är inte klar för den här ändringen, eller så är den använd, har gått ut eller hör till en annan person.",
  code: "verification-failed",
  pointer: "/verification",
};

/** What a report says, by its message. */
function messagesOf(reports: readonly unknown[]): string[] {
  return reports.map((error) => (error instanceof Error ? error.message : String(error)));
}

/** A made-up nonce that is no order's. */
function someNonce(): string {
  return `nfn_${randomBytes(32).toString("base64url")}`;
}

describe("the two kinds of BankID order for a verification", () => {
  let db: TestDatabase;
  let owner: Client;
  let app: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let idp: TestIdentityProvider;
  /** The app with the fake provider. */
  let server: SignInApp;
  let fake: FakeBankId;
  /** The stand-in of BankID's relying party API, and the app whose relying party provider speaks to it. */
  let stand: StandIn;
  let standServer: SignInApp;
  /** Every address that the tests made BankID see on a device: no row, answer or report may hold one. */
  const deviceAddresses: string[] = [];
  const people: TestIdentity[] = [];
  /** The identities of the test that runs, which give their personnummer back after it. */
  const holders: string[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    owner = await db.connect("owner");
    app = await db.connect("app");
    superuser = await db.admin();
    pool = appPool(db, 6);
    idp = await TestIdentityProvider.start(TEST_ORIGIN);
    // One clock for both apps, so a session of one lives in the other.
    const clock = testClock(new Date());
    server = signInApp(pool.database, { clock, options: { oidc: idp.providers() } });
    fake = server.bankId;
    stand = await standIn();
    standServer = signInApp(pool.database, { clock, options: { bankId: relyingParty(stand.endpoint, stand.credentials) } });
  });

  afterEach(async () => {
    for (const id of holders.splice(0)) {
      if ((await superuser.query("SELECT 1 FROM access.identities WHERE id = $1 AND status = 'active'", [id])).rowCount === 1) {
        await deleteIdentity(app, id);
      }
    }
  });

  afterAll(async () => {
    await stand.close();
    await idp.close();
    await pool.pool.end();
    await db.close();
  });

  /** A new person with a free personnummer and BankID on, signed in with BankID twice, in two browsers: the person, the number and both sessions. */
  async function twoSessions(): Promise<{ readonly person: TestIdentity; readonly number: string; readonly session: string; readonly other: string }> {
    const number = await freeNumber(owner);
    const person = await addSignInIdentity(owner, { personalIdentityNumber: number });
    people.push(person);
    holders.push(person.id);
    await turnOnBankId(owner, person.id);
    server.clock.advance(SECOND);
    const signed = { ...person, personalIdentityNumber: number };
    return { person, number, session: await bankIdSignIn(server, fake, signed), other: await bankIdSignIn(server, fake, signed) };
  }

  /** The order's row, by its id. */
  async function orderRow(orderId: string): Promise<Readonly<Record<string, unknown>> | undefined> {
    const found = await superuser.query(
      "SELECT kind, status, identity_id, personal_identity_number, used_at IS NOT NULL AS used, order_ref FROM access.bankid_orders WHERE token_hash = $1",
      [tokenHash(orderId)],
    );
    return found.rows[0] as Readonly<Record<string, unknown>> | undefined;
  }

  /** BankID's reference of an order, by NortFox's id of it. */
  async function refOf(orderId: string): Promise<string> {
    const ref = (await orderRow(orderId))?.["order_ref"];
    if (typeof ref !== "string") {
      throw new Error("No order of that id.");
    }
    return ref;
  }

  /** A started verification order of \`kind\` for \`change\` of \`operation\`, from \`ipAddress\`, through \`target\`. */
  async function started(
    target: SignInApp,
    session: string,
    kind: "other-device" | "this-device",
    ipAddress: string,
    operation = "updateMe",
    change: Readonly<Record<string, unknown>> = { firstName: "Alva", lastName: "Bankid" },
  ): Promise<BankIdOrderAnswer> {
    return jsonOf<BankIdOrderAnswer>(await startVerification(target, session, operation, change, undefined, ipAddress, { kind }), 201);
  }

  /** The stand-in's order of NortFox's order \`orderId\` is signed by \`number\`, on a device that BankID saw at \`deviceAddress\`. */
  async function standComplete(orderId: string, number: string, deviceAddress: string): Promise<void> {
    deviceAddresses.push(deviceAddress);
    stand.complete(await refOf(orderId), number, deviceAddress);
  }

  /** The nonce of the return URL that the start of NortFox's order \`orderId\` sent the stand-in. */
  async function standNonce(orderId: string): Promise<string> {
    return nonceIn(stand.orders.get(await refOf(orderId))?.start["returnUrl"]);
  }

  /** How many collects of the order \`orderId\` reached the stand-in. */
  async function standCollects(orderId: string): Promise<number> {
    const ref = await refOf(orderId);
    return stand.requests.filter((request) => request.path.endsWith("/collect") && (request.body as { orderRef?: unknown }).orderRef === ref).length;
  }

  /** The person's name. */
  async function nameOf(person: string): Promise<string | undefined> {
    return (await superuser.query<{ name: string }>("SELECT name FROM access.identities WHERE id = $1", [person])).rows[0]?.name;
  }

  describe("against the stand-in (PL5)", () => {
    it("an order for another device never gives the autoStartToken, and completes without a nonce", async () => {
      const { person, number, session } = await twoSessions();
      const bodies = standServer.bodies.length;
      const order = await started(standServer, session, "other-device", "203.0.113.60", "updateMe", { firstName: "Alva", lastName: "Annan Enhet" });
      expect(Object.keys(order).sort()).toEqual(["kind", "orderId", "qrData"]);
      standServer.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectVerification(standServer, session, order.orderId))).toMatchObject({ status: "pending", hintCode: "outstandingTransaction" });
      await standComplete(order.orderId, number, "198.51.100.160");
      standServer.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectVerification(standServer, session, order.orderId))).toEqual({ status: "complete" });
      expect(standServer.bodies.slice(bodies).filter((body) => body.includes("autoStartToken"))).toEqual([]);
      expect((await profile.updateMe(standServer, session, { firstName: "Alva", lastName: "Annan Enhet", verification: { bankIdOrderId: order.orderId } })).status).toBe(200);
      expect(await nameOf(person.id)).toBe("Alva Annan Enhet");
    });

    it("an order for this device is held with the person's own number until its nonce, answering pending with nothing more, and BankID is asked once (O2)", async () => {
      const { person, number, session } = await twoSessions();
      const order = await started(standServer, session, "this-device", "203.0.113.61", "updateMe", { firstName: "Alva", lastName: "Den Här" });
      expect(Object.keys(order).sort()).toEqual(["autoStartToken", "kind", "orderId"]);
      const nonce = await standNonce(order.orderId);
      standServer.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectVerification(standServer, session, order.orderId, undefined, { nonce }))).toEqual({ status: "pending", hintCode: "outstandingTransaction" });
      await standComplete(order.orderId, number, "203.0.113.61");
      standServer.clock.advance(BANKID_PACE_MS);
      for (let collect = 0; collect < 2; collect += 1) {
        expect(await jsonOf(await collectVerification(standServer, session, order.orderId))).toEqual({ status: "pending" });
      }
      expect(await orderRow(order.orderId)).toMatchObject({ status: "signed", identity_id: person.id, personal_identity_number: number });
      // A held order is no verification yet.
      expect(await jsonOf(await profile.updateMe(standServer, session, { firstName: "Alva", lastName: "Den Här", verification: { bankIdOrderId: order.orderId } }), 422)).toEqual(FAILED);
      expect(await jsonOf(await collectVerification(standServer, session, order.orderId, undefined, { nonce }))).toEqual({ status: "complete" });
      expect(await jsonOf(await collectVerification(standServer, session, order.orderId, undefined, { nonce }))).toEqual({ status: "complete" });
      expect(await standCollects(order.orderId)).toBe(2);
      expect((await profile.updateMe(standServer, session, { firstName: "Alva", lastName: "Den Här", verification: { bankIdOrderId: order.orderId } })).status).toBe(200);
      expect(await nameOf(person.id)).toBe("Alva Den Här");
      // The nonce is used once: its order is used, and so is known no more.
      expect(await jsonOf(await collectVerification(standServer, session, order.orderId, undefined, { nonce }), 422)).toEqual(ORDER_UNKNOWN);
    });

    it("an order for this device moves to signed with the person's own number, and fails on another, keeping it nowhere", async () => {
      const { number, session } = await twoSessions();
      const someone = await freeNumber(owner);
      const order = await started(standServer, session, "this-device", "203.0.113.62");
      const nonce = await standNonce(order.orderId);
      await standComplete(order.orderId, someone, "203.0.113.62");
      standServer.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectVerification(standServer, session, order.orderId, undefined, { nonce }))).toEqual({ status: "failed" });
      expect(await orderRow(order.orderId)).toMatchObject({ status: "failed", personal_identity_number: null });
      expect(await standCollects(order.orderId)).toBe(1);
      await expectNoSecretsAtRest(db, { passwords: [someone, someone.replace("-", "")] });
      // The own number holds it, signed, and the nonce completes it in the same collect.
      const own = await started(standServer, session, "this-device", "203.0.113.62");
      await standComplete(own.orderId, number, "203.0.113.62");
      standServer.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectVerification(standServer, session, own.orderId, undefined, { nonce: await standNonce(own.orderId) }))).toEqual({ status: "complete" });
    });

    it("a wrong nonce fails an order for this device, the right one from another session fails nothing, and the order completes in its own", async () => {
      const { number, session, other } = await twoSessions();
      const order = await started(standServer, session, "this-device", "203.0.113.63");
      const nonce = await standNonce(order.orderId);
      await standComplete(order.orderId, number, "203.0.113.63");
      // Another session of the person finds no order, also with the right nonce, and fails nothing.
      expect(await jsonOf(await collectVerification(standServer, other, order.orderId, undefined, { nonce }), 422)).toEqual(ORDER_UNKNOWN);
      expect(await orderRow(order.orderId)).toMatchObject({ status: "pending" });
      standServer.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectVerification(standServer, session, order.orderId, undefined, { nonce }))).toEqual({ status: "complete" });
      // A wrong nonce fails the order, held or pending, and the refusal leaves it failed.
      for (const completeFirst of [true, false]) {
        const wrong = await started(standServer, session, "this-device", "203.0.113.63");
        const right = await standNonce(wrong.orderId);
        if (completeFirst) {
          await standComplete(wrong.orderId, number, "203.0.113.63");
          standServer.clock.advance(BANKID_PACE_MS);
          expect(await jsonOf(await collectVerification(standServer, session, wrong.orderId))).toEqual({ status: "pending" });
        }
        expect(await jsonOf(await collectVerification(standServer, session, wrong.orderId, undefined, { nonce: someNonce() }), 422)).toEqual(ORDER_UNKNOWN);
        expect(await orderRow(wrong.orderId)).toMatchObject({ status: "failed", personal_identity_number: null });
        const collects = await standCollects(wrong.orderId);
        // A later collect with the right nonce answers failed, and asks BankID nothing.
        expect(await jsonOf(await collectVerification(standServer, session, wrong.orderId, undefined, { nonce: right }))).toEqual({ status: "failed" });
        expect(await standCollects(wrong.orderId)).toBe(collects);
      }
      // A nonce on an order for another device, which has none, fails it too.
      const otherDevice = await started(standServer, session, "other-device", "203.0.113.63");
      expect(await jsonOf(await collectVerification(standServer, session, otherDevice.orderId, undefined, { nonce }), 422)).toEqual(ORDER_UNKNOWN);
      expect(await orderRow(otherDevice.orderId)).toMatchObject({ status: "failed" });
    });

    it.each([
      ["IPv4", "203.0.113.64", "198.51.100.9"],
      ["IPv4-mapped", "203.0.113.64", "::ffff:198.51.100.9"],
      ["IPv6, by its /64", "2001:db8:0:1::5", "2001:db8:0:2::9"],
    ])("another device address than the public start address of its family fails an order for this device, %s, at the collect that finds it complete with or without the nonce, and a later collect with the right nonce answers failed and asks BankID nothing", async (_case, start, device) => {
      const { number, session } = await twoSessions();
      const order = await started(standServer, session, "this-device", start);
      const nonce = await standNonce(order.orderId);
      await standComplete(order.orderId, number, device);
      const reports = standServer.reports.length;
      standServer.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectVerification(standServer, session, order.orderId, undefined, { nonce }), 422)).toEqual(ORDER_UNKNOWN);
      expect(await orderRow(order.orderId)).toMatchObject({ status: "failed", personal_identity_number: null });
      const collects = await standCollects(order.orderId);
      expect(await jsonOf(await collectVerification(standServer, session, order.orderId, undefined, { nonce }))).toEqual({ status: "failed" });
      expect(await standCollects(order.orderId)).toBe(collects);
      // Without the nonce the same refusal comes, at the collect that finds the order complete at BankID, as the web app polls before the app comes back.
      const second = await started(standServer, session, "this-device", start);
      const secondNonce = await standNonce(second.orderId);
      await standComplete(second.orderId, number, device);
      standServer.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectVerification(standServer, session, second.orderId), 422)).toEqual(ORDER_UNKNOWN);
      expect(await orderRow(second.orderId)).toMatchObject({ status: "failed", personal_identity_number: null });
      const secondCollects = await standCollects(second.orderId);
      expect(await jsonOf(await collectVerification(standServer, session, second.orderId, undefined, { nonce: secondNonce }))).toEqual({ status: "failed" });
      expect(await standCollects(second.orderId)).toBe(secondCollects);
      await standServer.app.afterAnswer.idle();
      expect(standServer.reports.slice(reports)).toEqual([]);
    });

    it.each([
      ["a private start address", "10.0.0.5", "198.51.100.9", ["A BankID order for this device skipped its device address check: private."]],
      ["a start address of the other family", "2001:db8:0:1::5", "198.51.100.9", ["A BankID order for this device skipped its device address check: family."]],
      ["the same /64", "2001:db8:0:1::5", "2001:db8:0:1::9", []],
    ])("%s completes an order for this device, with the report it gives and no address", async (_case, start, device, reported) => {
      const { number, session } = await twoSessions();
      const order = await started(standServer, session, "this-device", start);
      await standComplete(order.orderId, number, device);
      const reports = standServer.reports.length;
      standServer.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectVerification(standServer, session, order.orderId, undefined, { nonce: await standNonce(order.orderId) }))).toEqual({ status: "complete" });
      await standServer.app.afterAnswer.idle();
      const report = standServer.reports.slice(reports);
      expect(messagesOf(report)).toEqual(reported);
      expectNoSecretsInAnswers([], report, { deviceAddresses: [start, device] });
      standServer.reports.splice(reports);
    });
  });

  describe("another session of the person (#175)", () => {
    /** Each change that BankID may approve: its operation, its change, and the call with an order as its verification. */
    const CHANGES: readonly {
      readonly operation: string;
      readonly change: Readonly<Record<string, unknown>>;
      readonly status: number;
    }[] = [
      { operation: "updateMe", change: { firstName: "Alva", lastName: "Egen Session" }, status: 200 },
      { operation: "unlinkOidc", change: { provider: "test-idp" }, status: 204 },
      { operation: "deleteMe", change: { confirmation: true }, status: 204 },
    ];

    /** The change of \`operation\` with the BankID order \`orderId\` as its verification, in \`session\`, as the web app sends it. */
    function changeWith(session: string, operation: string, change: Readonly<Record<string, unknown>>, orderId: string): Promise<Response> {
      const verification = { bankIdOrderId: orderId };
      if (operation === "unlinkOidc") {
        return unlinkOidcWith(server, session, String(change["provider"]), { verification });
      }
      return operation === "deleteMe" ? profile.deleteMe(server, session, { ...change, verification }) : profile.updateMe(server, session, { ...change, verification });
    }

    /** Everything that a change of the person's login data could change. */
    async function loginRows(person: string): Promise<string> {
      const found = await superuser.query<{ rows: string }>(
        `SELECT pg_catalog.jsonb_build_array(
           (SELECT pg_catalog.to_jsonb(i) FROM access.identities AS i WHERE i.id = $1),
           (SELECT pg_catalog.jsonb_agg(l ORDER BY l.id) FROM access.oidc_links AS l WHERE l.identity_id = $1),
           (SELECT pg_catalog.jsonb_agg(b ORDER BY b.id) FROM access.bankid_orders AS b WHERE b.identity_id = $1)
         )::text AS rows`,
        [person],
      );
      return found.rows[0]?.rows ?? "";
    }

    it.each(CHANGES.map((each) => [each.operation, each] as const))(
      "%s: another session gets 422 from a collect of an order of either kind, and from the change with its complete order, at /verification; its own session's change takes it",
      async (_operation, each) => {
        const { person, number, session, other } = await twoSessions();
        if (each.operation === "unlinkOidc") {
          await linkAccount(server, idp, session, "test-idp", idp.addAccount("test-idp", { id: `account-${randomUUID()}` }).id, person.password);
        }
        const orders: string[] = [];
        for (const kind of ["other-device", "this-device"] as const) {
          const order = await started(server, session, kind, "203.0.113.70", each.operation, each.change);
          // Another session of the person finds no order: not pending, and not complete.
          expect(await jsonOf(await collectVerification(server, other, order.orderId), 422), kind).toEqual(ORDER_UNKNOWN);
          fake.complete(order, number, "203.0.113.70");
          const nonce = kind === "this-device" ? { nonce: nonceOf(fake, order) } : {};
          expect(await jsonOf(await collectVerification(server, other, order.orderId, undefined, nonce), 422), kind).toEqual(ORDER_UNKNOWN);
          server.clock.advance(BANKID_PACE_MS);
          expect(await jsonOf(await collectVerification(server, session, order.orderId, undefined, nonce)), kind).toEqual({ status: "complete" });
          expect(await jsonOf(await collectVerification(server, other, order.orderId, undefined, nonce), 422), kind).toEqual(ORDER_UNKNOWN);
          orders.push(order.orderId);
        }
        const before = await loginRows(person.id);
        for (const orderId of orders) {
          expect(await problemIn(await changeWith(other, each.operation, each.change, orderId))).toEqual(FAILED);
        }
        // Nothing changed, and each refused order counted once in the verification counter, as another person's order does.
        expect(await loginRows(person.id)).toBe(before);
        expect((await superuser.query<{ failures: number }>("SELECT failures FROM access.attempt_counters WHERE subject = $1 AND kind = 'verification'", [person.id])).rows).toEqual([
          { failures: orders.length },
        ]);
        // The session that started an order uses it.
        const [first = "", second = ""] = orders;
        const done = await changeWith(session, each.operation, each.change, first);
        expect(done.status, await done.clone().text()).toBe(each.status);
        if (each.operation !== "deleteMe") {
          expect((await orderRow(first))?.["used"]).toBe(true);
          expect((await orderRow(second))?.["used"]).toBe(false);
        }
      },
    );
  });

  it("of two collects with the nonce at once of a held order, both answer complete, and the order completes once", async () => {
    const { number, session } = await twoSessions();
    const order = await started(server, session, "this-device", "203.0.113.71");
    const nonce = nonceOf(fake, order);
    fake.complete(order, number, "203.0.113.71");
    server.clock.advance(BANKID_PACE_MS);
    expect(await jsonOf(await collectVerification(server, session, order.orderId))).toEqual({ status: "pending" });
    const holding = appPoolHolding(db, 2, /use_signed_bankid_verification/);
    const collector = signInApp(holding.database, { clock: server.clock, options: { bankId: fake } });
    try {
      const late = collectVerification(collector, session, order.orderId, undefined, { nonce });
      await holding.gate.reached;
      expect(await jsonOf(await collectVerification(server, session, order.orderId, undefined, { nonce }))).toEqual({ status: "complete" });
      holding.gate.open();
      expect(await jsonOf(await late)).toEqual({ status: "complete" });
      expect(await orderRow(order.orderId)).toMatchObject({ status: "complete", used: false });
    } finally {
      await holding.pool.end();
    }
  });

  it("leaves no token in an answer or a report, no secret in clear in the database, and no device address anywhere", async () => {
    expect(deviceAddresses.length).toBeGreaterThan(0);
    expectNoTokensButIssuedFromSignInApps();
    expectNoSecretsInAnswers(standServer.bodies, standServer.reports, { deviceAddresses });
    await expectNoSecretsAtRestFromSignInApps(db, { passwords: people.map((person) => person.password), deviceAddresses });
  });
});
