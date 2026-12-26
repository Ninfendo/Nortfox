// SPDX-License-Identifier: AGPL-3.0-only

// The keyless BankID verification (slice 2f, part 3b; the owner's answer N4;
// plan F44): O9 through the API. collectBankIdVerification, and from step 5
// cancelBankIdVerification, run without an idempotency key and keep no key
// row: a collect answers the order as it is, so a retry after a lost answer
// runs again, and a page that collects once a second for an order's 10
// minutes keeps no row per collect. A key header sent to it is ignored, as
// for a read. The run is still one transaction that each refusal and each
// throw rolls back, so the writes before a non-200 answer stay in the check,
// and commit there (plan 2.12). The people are made up, and each personnummer
// is one of the fixture guard's list.

import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool } from "../../../test/api.ts";
import { BANKID_PACE_MS, bankIdSignIn, cancelVerification, collectVerification, freeNumber, startVerification, turnOnBankId, type BankIdOrderAnswer } from "../../../test/bankid.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { deleteIdentity } from "../../../test/identities.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../test/oauth.ts";
import { addSignInIdentity, expectNoSecretsAtRestFromSignInApps, jsonOf, signInApp, testClock, writeAs, type SignInApp, type TestIdentity } from "../../../test/sign-in.ts";
import { InstallKey } from "../../auth/install-key.ts";
import { BANKID_ASK_LEASE_MS } from "../auth/bankid/orders.ts";
import { tokenHash } from "../../auth/tokens.ts";

describe("the keyless BankID verification", () => {
  let db: TestDatabase;
  let owner: Client;
  let app: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  const people: TestIdentity[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    owner = await db.connect("owner");
    app = await db.connect("app");
    superuser = await db.admin();
    pool = appPool(db, 6);
    server = signInApp(pool.database, { clock: testClock() });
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
    await pool.pool.end();
    await db.close();
  });

  /** A person signed in with BankID through the fake, with the session. */
  async function bankIdSession(): Promise<{ readonly person: TestIdentity; readonly session: string }> {
    const personalIdentityNumber = await freeNumber(owner);
    const person = await addSignInIdentity(owner, { personalIdentityNumber });
    people.push(person);
    await turnOnBankId(owner, person.id);
    return { person, session: await bankIdSignIn(server, server.bankId, { ...person, personalIdentityNumber }) };
  }

  /** The person's rows of access.idempotency_keys, by operation. */
  async function keysOf(person: TestIdentity): Promise<string[]> {
    const found = await superuser.query<{ operation_id: string }>("SELECT operation_id FROM access.idempotency_keys WHERE actor_id = $1 ORDER BY created_at, operation_id", [person.id]);
    return found.rows.map((row) => row.operation_id);
  }

  /** A verification order of the person's for another device. */
  async function started(session: string): Promise<BankIdOrderAnswer> {
    return jsonOf<BankIdOrderAnswer>(await startVerification(server, session, "updateMe", { firstName: "Alva", lastName: "Nyckel" }), 201);
  }

  it("answers a collect with no key 200, and keeps no key row for it", async () => {
    const { person, session } = await bankIdSession();
    const before = await keysOf(person);
    const order = await started(session);
    server.clock.advance(BANKID_PACE_MS);
    const answers = [];
    for (let collect = 0; collect < 3; collect += 1) {
      answers.push((await collectVerification(server, session, order.orderId)).status);
      server.clock.advance(1000);
    }
    expect(answers).toEqual([200, 200, 200]);
    // The start took its key; the collects none.
    expect(await keysOf(person)).toEqual([...before, "startBankIdVerification"]);
  });

  it("answers a collect with a key header as one without, a key of a wrong form too, and keeps no key row", async () => {
    const { person, session } = await bankIdSession();
    const order = await started(session);
    const before = await keysOf(person);
    server.bankId.hint(order, "userSign");
    server.clock.advance(BANKID_PACE_MS);
    const path = `/v1/me/verifications/bankid/${order.orderId}/collect`;
    const keyed = await jsonOf(await writeAs(server, session, "POST", path, {}, { key: "the-same-key" }));
    const again = await jsonOf(await writeAs(server, session, "POST", path, {}, { key: "the-same-key" }));
    const malformed = await jsonOf(await writeAs(server, session, "POST", path, {}, { key: " a key with spaces " }));
    const none = await jsonOf(await collectVerification(server, session, order.orderId));
    for (const answer of [keyed, again, malformed, none]) {
      expect(answer).toMatchObject({ status: "pending", hintCode: "userSign" });
    }
    expect(await keysOf(person)).toEqual(before);
  });

  it("answers a cancel with no key 204, and one with a key the same, and keeps no key row for either", async () => {
    const { person, session } = await bankIdSession();
    const order = await started(session);
    const before = await keysOf(person);
    expect((await cancelVerification(server, session, order.orderId)).status).toBe(204);
    expect((await cancelVerification(server, session, order.orderId, "the-same-key")).status).toBe(204);
    expect(await keysOf(person)).toEqual(before);
    expect(server.bankId.orderOf(order).cancelled).toBe(true);
  });

  it("rolls back the run's writes on a throw, while the check's writes stay", async () => {
    const { session } = await bankIdSession();
    const order = await started(session);
    // An app whose install key opens no QR start secret of the order: the run notes BankID's pending answer, then throws as it makes the QR data.
    const otherKey = new InstallKey(10, Buffer.from("another made-up install secret of a test, which no install holds", "utf8"));
    const other = signInApp(pool.database, { clock: server.clock, options: { bankId: server.bankId, installKey: otherKey } });
    server.bankId.hint(order, "userSign");
    server.clock.advance(BANKID_PACE_MS);
    const claimedAt = server.clock.now().getTime();
    expect((await collectVerification(other, session, order.orderId)).status).toBe(500);
    other.reports.splice(0);
    const row = await superuser.query<{ collected_at: Date; hint_code: string | null }>("SELECT collected_at, hint_code FROM access.bankid_orders WHERE token_hash = $1", [
      tokenHash(order.orderId),
    ]);
    // The check's claim committed, with its lease of a second, the provider's time-out and the answer's write; the run's note of the hint code rolled back.
    expect(BANKID_ASK_LEASE_MS).toBe(21_000);
    expect(row.rows[0]).toEqual({ collected_at: new Date(claimedAt + BANKID_ASK_LEASE_MS), hint_code: null });
  });

  it("leaves no token in an answer or a report, and no secret in clear in the database", async () => {
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
