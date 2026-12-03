// SPDX-License-Identifier: AGPL-3.0-only

// I5 (issue 12, The login identity 4 and 9): the person changes their TOTP
// secret with enrolTotp and confirmTotp. enrolTotp takes a verification and
// gives a new secret as an otpauth URI, shown once: the database keeps the
// secret only sealed, never in clear, in any table, and the idempotency key
// keeps the answer without the URI, so a repeat of the request gets 409
// answer-shown-once. The new secret is pending until confirmTotp takes a
// right code of it, which makes it the person's secret in place of the old
// one: from then on the old secret's codes are refused. A wrong code
// confirms nothing. confirmTotp ends the person's other sessions (open point
// 19), and Kontoaktivitet records the change. The people are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_INSTALL_KEY, appPool, appPoolHolding, untilAtGate, type AppPool } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { addTotpSecret } from "../../../test/identities.ts";
import { expectNoSecretsAtRest } from "../../../test/secrets.ts";
import { codeAt, enrolNewTotp, profile, secretOfUri, verification } from "../../../test/profile.ts";
import {
  MINUTE,
  addSignInIdentity,
  challengeOf,
  codeOf,
  expectNoSecretsAtRestFromSignInApps,
  expectNoTokensFromSignInApps,
  getAs,
  jsonOf,
  passwordStep,
  passwordsWith,
  signIn,
  signInApp,
  testClock,
  totpStep,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { open } from "../../auth/secret-box.ts";
import { totpCode } from "../../auth/totp.ts";

const CODE_FAILED = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Verifieringen misslyckades: koden är fel, eller så har den gått ut.",
  code: "verification-failed",
  pointer: "/code",
};

describe("a new TOTP secret", () => {
  let db: TestDatabase;
  let owner: Client;
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  const people: TestIdentity[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    server = signInApp(pool.database, { clock: testClock() });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  async function newPerson(): Promise<TestIdentity> {
    const person = await addSignInIdentity(owner, { twoStep: "every_login" });
    people.push(person);
    return person;
  }

  /** Signs the person in with `code` of the server's time from `secret`, a minute after the last step, and gives the TOTP step's status. */
  async function signInWith(person: TestIdentity, secret: Buffer): Promise<number> {
    server.clock.advance(MINUTE);
    const challenge = await challengeOf(await passwordStep(server, person.email, person.password));
    return (await totpStep(server, challenge, totpCode(secret, server.clock.now()))).status;
  }

  async function secretsOf(person: string): Promise<{ id: string; state: string }[]> {
    return (await superuser.query<{ id: string; state: string }>("SELECT id, state FROM access.totp_secrets WHERE identity_id = $1 ORDER BY state", [person])).rows;
  }

  it("the stored secret is never the secret in clear, in any table", async () => {
    const person = await newPerson();
    const { session } = await signIn(server, person);
    const secret = await enrolNewTotp(server, session, person.password);
    expect(secret).toHaveLength(20);
    expect(await secretsOf(person.id)).toEqual([
      { id: expect.any(String) as unknown, state: "active" },
      { id: expect.any(String) as unknown, state: "pending" },
    ]);
    // The pending row keeps the secret sealed with the install key, bound to the person and the row: it opens to the secret, and holds no byte run of it.
    const pending = await superuser.query<{ id: string; secret: Buffer }>("SELECT id, secret FROM access.totp_secrets WHERE identity_id = $1 AND state = 'pending'", [person.id]);
    const [row] = pending.rows;
    expect(row).toBeDefined();
    expect(open(TEST_INSTALL_KEY, "totp-secret v1", row?.secret ?? Buffer.alloc(0), [person.id, row?.id ?? ""])).toEqual(secret);
    expect(row?.secret.includes(secret)).toBe(false);
    // No row of any table holds the secret in clear, in hexadecimal or in base32.
    await expectNoSecretsAtRest(db, { totpSecrets: [secret] });
  });

  it("after enrolTotp and confirmTotp the old secret's codes are refused, and the new secret's work", async () => {
    const person = await newPerson();
    const { session } = await signIn(server, person);
    const old = person.totpSecret ?? Buffer.alloc(0);
    const secret = await enrolNewTotp(server, session, person.password);
    // Until it is confirmed, the old secret stays the person's.
    expect(await signInWith(person, old)).toBe(204);
    server.clock.advance(MINUTE);
    expect((await profile.confirmTotp(server, session, codeAt(server, secret))).status).toBe(204);
    expect(await secretsOf(person.id)).toEqual([{ id: expect.any(String) as unknown, state: "active" }]);
    expect(await signInWith(person, old)).toBe(422);
    expect(await signInWith(person, secret)).toBe(204);
    const events = await superuser.query<{ kind: string }>("SELECT kind FROM access.account_events WHERE identity_id = $1 AND kind = 'totp-changed'", [person.id]);
    expect(events.rows).toEqual([{ kind: "totp-changed" }]);
  });

  it("a wrong code confirms nothing, a code works once, and a new enrolment takes the place of the pending one", async () => {
    const person = await newPerson();
    const { session } = await signIn(server, person);
    const first = await enrolNewTotp(server, session, person.password);
    const wrong = codeAt(server, first) === "000000" ? "000001" : "000000";
    expect(await jsonOf(await profile.confirmTotp(server, session, wrong), 422)).toEqual(CODE_FAILED);
    const second = await enrolNewTotp(server, session, person.password);
    server.clock.advance(MINUTE);
    if (codeAt(server, first) !== codeAt(server, second)) {
      expect(await jsonOf(await profile.confirmTotp(server, session, codeAt(server, first)), 422)).toEqual(CODE_FAILED);
    }
    const code = codeAt(server, second);
    expect((await profile.confirmTotp(server, session, code)).status).toBe(204);
    // No secret is pending now, so the same code confirms nothing more.
    expect(await jsonOf(await profile.confirmTotp(server, session, code), 422)).toEqual(CODE_FAILED);
    expect(await signInWith(person, second)).toBe(204);
  });

  it("confirmTotp with no secret pending confirms nothing, also with a code of the active one", async () => {
    const person = await newPerson();
    const { session } = await signIn(server, person);
    server.clock.advance(MINUTE);
    expect(await jsonOf(await profile.confirmTotp(server, session, codeOf(person, server.clock.now())), 422)).toEqual(CODE_FAILED);
  });

  it("the otpauth URI is never stored, and a repeat of the request gets answer-shown-once", async () => {
    const person = await newPerson();
    const { session } = await signIn(server, person);
    const first = await jsonOf<{ otpauthUri: string }>(await profile.enrolTotp(server, session, verification(person.password), "enrol-my-new-secret"), 201);
    expect(first.otpauthUri).toMatch(/^otpauth:\/\/totp\/NortFox:/);
    const again = await profile.enrolTotp(server, session, verification(person.password), "enrol-my-new-secret");
    expect(await jsonOf(again, 409)).toMatchObject({ status: 409, code: "answer-shown-once", answer: {} });
    const kept = await superuser.query<{ response_body: unknown }>("SELECT response_body FROM access.idempotency_keys WHERE actor_id = $1 AND operation_id = 'enrolTotp'", [person.id]);
    expect(kept.rows).toEqual([{ response_body: {} }]);
    // The repeat made no second secret.
    expect((await secretsOf(person.id)).map((each) => each.state)).toEqual(["active", "pending"]);
    expect(secretOfUri(first.otpauthUri)).toHaveLength(20);
  });

  it("confirms nothing when a new enrolment took the place of the secret between its code's check and its use", async () => {
    const person = await newPerson();
    const { session } = await signIn(server, person);
    const first = await enrolNewTotp(server, session, person.password);
    server.clock.advance(MINUTE);
    const held = appPoolHolding(db, 4, /status = 'active' FOR NO KEY UPDATE/);
    try {
      const holding = signInApp(held.database, { clock: server.clock });
      const running = profile.confirmTotp(holding, session, codeAt(server, first));
      await untilAtGate(held.gate, running);
      const second = await enrolNewTotp(server, session, person.password);
      held.gate.open();
      expect(await jsonOf(await running, 422)).toEqual(CODE_FAILED);
      // The new secret still waits, and its own code confirms it.
      server.clock.advance(MINUTE);
      expect((await profile.confirmTotp(server, session, codeAt(server, second))).status).toBe(204);
    } finally {
      await held.pool.end();
    }
  });

  it("a pending secret that does not open with the install key is the server's fault: 500, its count given back, and the error reported", async () => {
    const person = await newPerson();
    const { session } = await signIn(server, person);
    await addTotpSecret(owner, person.id, "pending");
    const reported = server.reports.length;
    const answer = await profile.confirmTotp(server, session, "123456");
    expect(await jsonOf(answer, 500)).toMatchObject({ code: "internal-error" });
    expect(server.reports).toHaveLength(reported + 1);
    expect(String(server.reports.at(-1))).toContain("does not open with the install secret of key id 9");
    const counted = await superuser.query("SELECT 1 FROM access.attempt_counters WHERE subject = $1 AND kind = 'verification'", [person.id]);
    expect(counted.rowCount).toBe(0);
  });

  it("confirmTotp ends the person's other sessions, and keeps the one that confirmed", async () => {
    const person = await newPerson();
    const { session } = await signIn(server, person);
    server.clock.advance(MINUTE);
    const other = (await signIn(server, person)).session;
    expect((await getAs(server, other, "/v1/session")).status).toBe(200);
    const secret = await enrolNewTotp(server, session, person.password);
    server.clock.advance(MINUTE);
    expect((await profile.confirmTotp(server, session, codeAt(server, secret))).status).toBe(204);
    expect((await getAs(server, other, "/v1/session")).status).toBe(401);
    expect((await getAs(server, session, "/v1/session")).status).toBe(200);
    const ended = await superuser.query<{ end_reason: string }>("SELECT end_reason FROM access.sessions WHERE identity_id = $1 AND ended_at IS NOT NULL", [person.id]);
    expect(ended.rows).toEqual([{ end_reason: "credentials-changed" }]);
  });

  it("an enrolment whose check ran while the person's password change ended its session gets 401, and makes no secret", async () => {
    const person = await newPerson();
    server.clock.advance(MINUTE);
    const { session } = await signIn(server, person);
    server.clock.advance(MINUTE);
    const other = (await signIn(server, person)).session;
    const racing = signInApp(pool.database, {
      clock: server.clock,
      passwords: passwordsWith(async () => {
        expect((await profile.changePassword(server, session, { oldPassword: person.password, newPassword: "lösenordet-medan-den-andra-väntar" })).status).toBe(204);
      }),
    });
    expect(await jsonOf(await profile.enrolTotp(racing, other, verification(person.password)), 401)).toMatchObject({ code: "authentication-required" });
    const pending = await superuser.query("SELECT 1 FROM access.totp_secrets WHERE identity_id = $1 AND state = 'pending'", [person.id]);
    expect(pending.rowCount).toBe(0);
  });

  it("leaves no token in an answer or a report, and no TOTP secret or password in clear in the database", async () => {
    expectNoTokensFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db, { passwords: people.map((person) => person.password) });
  });
});
