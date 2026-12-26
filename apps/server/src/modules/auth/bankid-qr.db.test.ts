// SPDX-License-Identifier: AGPL-3.0-only

// BankID's animated QR code through the API (slice 2f, part 3a; issue
// section 4 items 1 and 2; plan PL4, F24 and 2.16). Each pending answer of
// an order for another device carries the QR data of its own second since
// BankID answered the start: collects in two whole seconds give two values,
// and collects within one second give one, whether or not the collect may
// ask BankID. No answer holds the QR start secret, and none holds the data
// of a later second. provider.test.ts pins the data against BankID's own
// example. The cases run the fake provider with the test clock; the people
// are made up, and each personnummer is one of the fixture guard's list.

import { createHmac } from "node:crypto";
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool } from "../../../test/api.ts";
import { bankIdSignIn, collectLogin, collectVerification, freeNumber, startVerification, startedLogin, turnOnBankId, type BankIdOrderAnswer } from "../../../test/bankid.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { deleteIdentity } from "../../../test/identities.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../test/oauth.ts";
import { SECOND, addSignInIdentity, expectNoSecretsAtRestFromSignInApps, jsonOf, signInApp, type SignInApp, type TestIdentity } from "../../../test/sign-in.ts";

type Way = "a sign-in" | "a verification";

const WAYS: readonly Way[] = ["a sign-in", "a verification"];

/** QR data as BankID's QR code page writes it: bankid, the qrStartToken, the whole seconds, and the code. */
const QR_DATA = /^bankid\.([^.]+)\.([0-9]+)\.([0-9a-f]{64})$/;

describe("BankID's QR data through the API", () => {
  let db: TestDatabase;
  let owner: Client;
  let app: Client;
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  const people: TestIdentity[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    owner = await db.connect("owner");
    app = await db.connect("app");
    superuser = await db.admin();
    pool = appPool(db, 4);
    server = signInApp(pool.database);
  });

  afterEach(async () => {
    for (const person of people.splice(0)) {
      if ((await superuser.query("SELECT 1 FROM access.identities WHERE id = $1 AND status = 'active'", [person.id])).rowCount === 1) {
        await deleteIdentity(app, person.id);
      }
    }
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** A started order for another device, with the time right before its start, BankID's start data, and the collect that the web app sends for it. */
  async function startOf(way: Way): Promise<{
    readonly from: number;
    readonly answer: BankIdOrderAnswer;
    readonly secret: string;
    readonly token: string;
    readonly collect: () => Promise<Response>;
  }> {
    let session = "";
    if (way === "a verification") {
      const personalIdentityNumber = await freeNumber(owner);
      const person = await addSignInIdentity(owner, { personalIdentityNumber });
      people.push(person);
      await turnOnBankId(owner, person.id);
      session = await bankIdSignIn(server, server.bankId, { ...person, personalIdentityNumber });
    }
    const from = server.clock.now().getTime();
    const answer =
      way === "a sign-in"
        ? await startedLogin(server)
        : await jsonOf<BankIdOrderAnswer>(await startVerification(server, session, "updateMe", { firstName: "Alva", lastName: "Kod" }), 201);
    const { started } = server.bankId.orderOf(answer);
    const collect = (): Promise<Response> =>
      way === "a sign-in" && "login" in answer ? collectLogin(server, answer.orderId, String(answer.login)) : collectVerification(server, session, answer.orderId);
    return { from, answer, secret: started.qrStartSecret, token: started.qrStartToken, collect };
  }

  /** Moves the clock on to `seconds` after `from`. */
  function moveTo(from: number, seconds: number): void {
    server.clock.advance(from + seconds * SECOND - server.clock.now().getTime());
  }

  it.each(WAYS)("gives two QR data in two whole seconds, and one within one second, whether or not the collect asks BankID: %s", async (way) => {
    const { from, answer, collect } = await startOf(way);
    const qrAt = async (seconds: number): Promise<string | undefined> => {
      moveTo(from, seconds);
      return (await jsonOf<{ qrData?: string }>(await collect())).qrData;
    };
    // The start's answer and a collect within its first second give one value.
    expect(await qrAt(0.4)).toBe(answer.qrData);
    expect(await qrAt(0.999)).toBe(answer.qrData);
    const second = await qrAt(1);
    expect(second).not.toBe(answer.qrData);
    expect(await qrAt(1.7)).toBe(second);
    // The collect at 2.0 asks BankID, and the one at 2.6 may not: both of the third second.
    const third = await qrAt(2);
    expect(third).not.toBe(second);
    expect(await qrAt(2.6)).toBe(third);
    expect(await qrAt(3)).not.toBe(third);
  });

  it.each(WAYS)("holds the QR start secret in no answer, and the data of no later second than the collect's own: %s", async (way) => {
    const bodies = server.bodies.length;
    const { from, answer, secret, token, collect } = await startOf(way);
    const code = (seconds: number): string => createHmac("sha256", secret).update(String(seconds)).digest("hex");
    expect(answer.qrData).toBe(`bankid.${token}.0.${code(0)}`);
    for (let tenths = 1; tenths <= 125; tenths += 3) {
      moveTo(from, tenths / 10);
      const collected = await jsonOf<{ status: string; qrData?: string }>(await collect());
      expect(collected.status).toBe("pending");
      const [, qrToken, seconds, qrCode] = QR_DATA.exec(collected.qrData ?? "") ?? [];
      expect(qrToken).toBe(token);
      // Its own second: the whole seconds since BankID answered the start, never one later.
      expect(Number(seconds), `${String(tenths / 10)} s`).toBe(Math.floor(tenths / 10));
      expect(qrCode).toBe(code(Math.floor(tenths / 10)));
    }
    const own = server.bodies.slice(bodies);
    expect(own.length).toBeGreaterThan(40);
    for (const body of own) {
      expect(body.includes(secret), body).toBe(false);
      expect(body.toLowerCase().includes(Buffer.from(secret, "utf8").toString("hex")), body).toBe(false);
    }
  });

  it("leaves no token in an answer or a report, and no secret in clear in the database", async () => {
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
