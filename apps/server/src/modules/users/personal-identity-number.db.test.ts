// SPDX-License-Identifier: AGPL-3.0-only

// I9's middle line, I26 and I28 (issue 12, The login identity 5): adding a
// personnummer needs the password. A personnummer is added once and never
// changed, and it is unique across identities: addPersonalIdentityNumber
// refuses an identity that has one with personal-identity-number-set, and a
// personnummer that another identity has with personal-identity-number-taken,
// also when two identities add the same one at once, where only the
// database's unique index can tell (plan 2.21). After a right password, a
// taken number counts one failure in the person's verification counter, as a
// wrong password does, so nobody can test number after number. A number with
// a wrong check digit or date gets 400 at its field, before the password and
// any lookup, and nothing is written or counted. Once added, the person signs
// in with it, and Kontoaktivitet records it. The personnummer are the fixture
// guard's test values, and the people are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, appPoolHolding, untilAtGate, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { PERSONAL_IDENTITY_NUMBERS } from "../../../test/identities.ts";
import { profile } from "../../../test/profile.ts";
import {
  MINUTE,
  SECOND,
  addSignInIdentity,
  answeredWithoutWaiting,
  challengeOf,
  expectNoSecretsAtRestFromSignInApps,
  expectNoTokensFromSignInApps,
  getAs,
  jsonOf,
  passwordStep,
  signIn,
  signInApp,
  testClock,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { PasswordHasher, nodeArgon2id, type Argon2id } from "../../auth/password.ts";

const [FIRST, SECOND_NUMBER, THIRD] = PERSONAL_IDENTITY_NUMBERS;

/** The test coordination number of the fixture guard's list. */
const COORDINATION = "20260161-2381";

/** The one answer of a number with a wrong check digit or date, the same for any (part 6's check, as it merged). */
const BAD_FORMAT: ProblemBody = {
  type: "about:blank",
  title: "Bad Request",
  status: 400,
  detail: "Begäran passar inte åtgärden. Varje fältfel anger sitt fält.",
  code: "invalid-request",
  errors: [
    {
      code: "bad-format",
      detail:
        "Fältet /personalIdentityNumber har inte formatet för ett personnummer: dess datum, eller ett samordningsnummers dag minus 60, är inget datum från 1800 till 2099, eller så är dess sista siffra inte kontrollsiffran.",
      pointer: "/personalIdentityNumber",
      data: { format: "personnummer" },
    },
  ],
};

const TAKEN = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "En annan identitet har det här personnumret.",
  code: "personal-identity-number-taken",
  pointer: "/personalIdentityNumber",
};

describe("adding a personnummer", () => {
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
    pool = appPool(db, 6);
    server = signInApp(pool.database, { clock: testClock() });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  async function signedIn(target: SignInApp = server): Promise<{ readonly person: TestIdentity; readonly session: string }> {
    const person = await addSignInIdentity(owner);
    people.push(person);
    target.clock.advance(MINUTE);
    return { person, session: (await signIn(target, person)).session };
  }

  /** A server of its own, with a clock of its own, and the Argon2id runs of its passwords. */
  function serverWithCount(): { readonly server: SignInApp; readonly checked: unknown[] } {
    const checked: unknown[] = [];
    const counting: Argon2id = (parameters) => {
      checked.push(parameters);
      return nodeArgon2id(parameters);
    };
    return { server: signInApp(pool.database, { clock: testClock(), passwords: new PasswordHasher({ cost: { memory: 64, passes: 1, parallelism: 1 }, argon2id: counting }) }), checked };
  }

  /** The counters whose subject is the person: the verification counter, and the identity's own cap of the password step. */
  async function countersOf(person: string): Promise<{ kind: string; failures: number }[]> {
    return (await superuser.query<{ kind: string; failures: number }>("SELECT kind, failures FROM access.attempt_counters WHERE subject = $1 ORDER BY kind", [person])).rows;
  }

  /** How many active identities hold `number`. */
  async function numberHolders(number: string): Promise<number> {
    return (await superuser.query("SELECT 1 FROM access.identities WHERE personal_identity_number = $1", [number])).rowCount ?? 0;
  }

  /** What a call could write: the identities, Kontoaktivitet, the keys and the counters. */
  async function writtenRows(): Promise<string> {
    const found = await superuser.query<{ rows: string }>(
      `SELECT pg_catalog.jsonb_build_array(
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.identities AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.account_events AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.idempotency_keys AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.subject, t.kind) FROM access.attempt_counters AS t)
       )::text AS rows`,
    );
    return found.rows[0]?.rows ?? "";
  }

  async function numberOf(person: string): Promise<string | null | undefined> {
    return (await superuser.query<{ personal_identity_number: string | null }>("SELECT personal_identity_number FROM access.identities WHERE id = $1", [person])).rows[0]
      ?.personal_identity_number;
  }

  it("adding a personnummer needs the password", async () => {
    const { person, session } = await signedIn();
    const without = await profile.addPersonalIdentityNumber(server, session, { personalIdentityNumber: FIRST });
    expect(await jsonOf(without, 400)).toMatchObject({ code: "invalid-request", errors: [{ code: "missing-field", pointer: "/password" }] });
    const wrong = await profile.addPersonalIdentityNumber(server, session, { personalIdentityNumber: FIRST, password: "inte-mitt-lösenord" });
    expect(await jsonOf(wrong, 422)).toMatchObject({ code: "verification-failed", pointer: "/password" });
    expect(await numberOf(person.id)).toBeNull();
    const added = await jsonOf(await profile.addPersonalIdentityNumber(server, session, { personalIdentityNumber: FIRST, password: person.password }));
    expect(added).toEqual({
      user: { id: person.id, number: expect.any(Number) as unknown, name: "Alva Berg", email: person.email, language: "sv" },
      personalIdentityNumber: FIRST,
      twoStep: "new_device_90_days",
    });
    expect(await numberOf(person.id)).toBe(FIRST);
    expect(await jsonOf(await getAs(server, session, "/v1/me"))).toMatchObject({ personalIdentityNumber: FIRST });
    // The person signs in with it now, also without its hyphen.
    server.clock.advance(MINUTE);
    await challengeOf(await passwordStep(server, FIRST.replace("-", ""), person.password));
    const events = await superuser.query<{ kind: string }>("SELECT kind FROM access.account_events WHERE identity_id = $1 AND kind = 'personal-identity-number-added'", [person.id]);
    expect(events.rows).toEqual([{ kind: "personal-identity-number-added" }]);
  });

  it("takes a personnummer of twelve digits with its hyphen, and nothing else", async () => {
    const { person, session } = await signedIn();
    for (const wrong of ["199001012385", "900101-2385", "19900101-238", "19900101 2385", "", "1990-01-01-2385"]) {
      const answer = await profile.addPersonalIdentityNumber(server, session, { personalIdentityNumber: wrong, password: person.password });
      expect(await jsonOf(answer, 400), wrong).toMatchObject({ code: "invalid-request", errors: [{ pointer: "/personalIdentityNumber" }] });
    }
    expect(await numberOf(person.id)).toBeNull();
  });

  it("refuses a number whose check digit or date is not valid, which would stay for good: 400 at its field, and nothing is kept", async () => {
    const { person, session } = await signedIn();
    // Two digits swapped, a check digit one off, month 13, and 30 February with a check digit that fits.
    for (const wrong of ["19900101-2358", "19900101-2384", "19901301-2381", "19900230-2389"]) {
      const answer = await profile.addPersonalIdentityNumber(server, session, { personalIdentityNumber: wrong, password: person.password });
      expect(await jsonOf(answer, 400), wrong).toMatchObject({ code: "invalid-request", errors: [{ code: "bad-format", pointer: "/personalIdentityNumber" }] });
    }
    expect(await numberOf(person.id)).toBeNull();
  });

  it("adds it once: an identity that has one is refused another, and the same one again", async () => {
    const { person, session } = await signedIn();
    expect((await profile.addPersonalIdentityNumber(server, session, { personalIdentityNumber: SECOND_NUMBER, password: person.password })).status).toBe(200);
    for (const number of [THIRD, SECOND_NUMBER]) {
      const again = await profile.addPersonalIdentityNumber(server, session, { personalIdentityNumber: number, password: person.password });
      expect(await jsonOf(again, 422)).toEqual({
        type: "about:blank",
        title: "Unprocessable Content",
        status: 422,
        detail: "Identiteten har redan ett personnummer. Det läggs till en gång och ändras aldrig.",
        code: "personal-identity-number-set",
        pointer: "/personalIdentityNumber",
      });
    }
    expect(await numberOf(person.id)).toBe(SECOND_NUMBER);
    // A right password counts nothing, also where another rule refuses the call.
    expect(await countersOf(person.id)).toEqual([]);
  });

  it("refuses a personnummer that another identity has with personal-identity-number-taken", async () => {
    const holder = await addSignInIdentity(owner, { personalIdentityNumber: THIRD });
    people.push(holder);
    const { person, session } = await signedIn();
    expect(await jsonOf(await profile.addPersonalIdentityNumber(server, session, { personalIdentityNumber: THIRD, password: person.password }), 422)).toEqual(TAKEN);
    expect(await numberOf(person.id)).toBeNull();
    expect(await numberOf(holder.id)).toBe(THIRD);
  });

  // I28: part 6's check of the check digit and the date (packages/contract,
  // operations/me.ts), through /v1, before the password and before any
  // lookup, so the answer is the same for any wrong number, says nothing of
  // other identities, and writes and counts nothing.
  it("refuses a number with a wrong check digit with the same 400, with a right and with a wrong password, whether another identity holds its right form or none does", async () => {
    const { person, session } = await signedIn();
    // THIRD is held by an identity above; the coordination number by none.
    const held = `${THIRD.slice(0, 12)}${String((Number(THIRD.slice(12)) + 1) % 10)}`;
    const free = `${COORDINATION.slice(0, 12)}${String((Number(COORDINATION.slice(12)) + 1) % 10)}`;
    expect(await numberHolders(THIRD)).toBe(1);
    expect(await numberHolders(COORDINATION)).toBe(0);
    const before = await writtenRows();
    for (const number of [held, free]) {
      for (const password of [person.password, "inte-mitt-lösenord"]) {
        const answer = await profile.addPersonalIdentityNumber(server, session, { personalIdentityNumber: number, password });
        expect(await jsonOf(answer, 400), `${number} ${password}`).toEqual(BAD_FORMAT);
      }
    }
    expect(await numberOf(person.id)).toBeNull();
    expect(await writtenRows()).toBe(before);
  });

  // I26: after a right password, a taken personnummer counts one failure in
  // the person's verification counter, as a wrong password counts, so nobody
  // can test number after number for an identity.
  describe("a taken personnummer", () => {
    it("counts one failure in the verification counter, and none in the identity's cap of the password step", async () => {
      const { person, session } = await signedIn();
      expect(await jsonOf(await profile.addPersonalIdentityNumber(server, session, { personalIdentityNumber: THIRD, password: person.password }), 422)).toEqual(TAKEN);
      expect(await countersOf(person.id)).toEqual([{ kind: "verification", failures: 1 }]);
    });

    it("after five in an hour, holds the next attempt back with 429 and checks no password, and a wrong password and a taken number count in the same counter", async () => {
      const { server: own, checked } = serverWithCount();
      const { person, session } = await signedIn(own);
      const attempts: number[] = [];
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        attempts.push((await profile.addPersonalIdentityNumber(own, session, { personalIdentityNumber: THIRD, password: person.password })).status);
      }
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        attempts.push((await profile.addPersonalIdentityNumber(own, session, { personalIdentityNumber: COORDINATION, password: "inte-mitt-lösenord" })).status);
      }
      expect(attempts).toEqual([422, 422, 422, 422, 422]);
      const checkedBefore = checked.length;
      const early = await profile.addPersonalIdentityNumber(own, session, { personalIdentityNumber: THIRD, password: person.password });
      expect(early.status).toBe(429);
      expect(early.headers.get("retry-after")).toBe("1");
      expect(await jsonOf(early, 429)).toMatchObject({ code: "too-many-attempts" });
      expect(checked.length).toBe(checkedBefore);
      // The two wrong passwords also count in the identity's cap of the
      // password step, as any wrong password at a verification does. A taken
      // number does not count there.
      const counters = [
        { kind: "password", failures: 2 },
        { kind: "verification", failures: 5 },
      ];
      expect(await countersOf(person.id)).toEqual(counters);
      // In time, a free number still gives its own count back.
      own.clock.advance(SECOND);
      expect((await profile.addPersonalIdentityNumber(own, session, { personalIdentityNumber: COORDINATION, password: person.password })).status).toBe(200);
      expect(await countersOf(person.id)).toEqual(counters);
      // Free the coordination number for the tests after.
      await owner.query("UPDATE access.identities SET status = 'deleted', email = NULL, personal_identity_number = NULL, mobile = NULL WHERE id = $1", [person.id]);
    });

    it("locks the verification at the hundredth, and writes verification-locked once", async () => {
      const { person, session } = await signedIn();
      const at = server.clock.now();
      await owner.query("INSERT INTO access.attempt_counters (subject, kind, window_started_at, failures, last_failure_at) VALUES ($1, 'verification', $2, 99, $3)", [
        person.id,
        new Date(at.getTime() - 20 * MINUTE),
        new Date(at.getTime() - 2 * MINUTE),
      ]);
      expect(await jsonOf(await profile.addPersonalIdentityNumber(server, session, { personalIdentityNumber: THIRD, password: person.password }), 422)).toEqual(TAKEN);
      server.clock.advance(MINUTE);
      const locked = await profile.addPersonalIdentityNumber(server, session, { personalIdentityNumber: THIRD, password: person.password });
      expect(locked.status).toBe(429);
      expect(locked.headers.get("retry-after")).toBe(String(39 * 60));
      const events = await superuser.query<{ details: Record<string, unknown> }>("SELECT details FROM access.account_events WHERE identity_id = $1 AND kind = 'verification-locked'", [
        person.id,
      ]);
      expect(events.rows).toEqual([{ details: { until: new Date(at.getTime() + 40 * MINUTE).toISOString() } }]);
    });

    // The check keeps the count of the right password, under its wait and
    // its cap, until the call's own transaction tells: the number is added,
    // and the count is given back with it, or the number is taken, and the
    // count stays. So a second call while the first still runs waits as it
    // would after a wrong password, and no taken number is tested beyond the
    // cap.
    it("keeps the check's count while the number is written: a call at the same time waits, and the hundredth locks once", async () => {
      const held = appPoolHolding(db, 4, /^UPDATE access\.identities SET personal_identity_number/);
      try {
        const racing = signInApp(held.database, { clock: testClock() });
        const { person, session } = await signedIn(racing);
        const at = racing.clock.now();
        await owner.query("INSERT INTO access.attempt_counters (subject, kind, window_started_at, failures, last_failure_at) VALUES ($1, 'verification', $2, 99, $3)", [
          person.id,
          new Date(at.getTime() - 20 * MINUTE),
          new Date(at.getTime() - 2 * MINUTE),
        ]);
        const body = { personalIdentityNumber: THIRD, password: person.password };
        const first = profile.addPersonalIdentityNumber(racing, session, body);
        // The first call's password was right, and its transaction holds the identity before it writes the number.
        await untilAtGate(held.gate, first);
        const second = profile.addPersonalIdentityNumber(racing, session, body);
        const early = await answeredWithoutWaiting(superuser, second);
        held.gate.open();
        expect(await jsonOf(await first, 422)).toEqual(TAKEN);
        expect(early).not.toBe("waited");
        const waited = await second;
        expect(waited.status).toBe(429);
        expect(waited.headers.get("retry-after")).toBe(String(40 * 60));
        const counter = await superuser.query<{ failures: number; locked_until: Date | null }>(
          "SELECT failures, locked_until FROM access.attempt_counters WHERE subject = $1 AND kind = 'verification'",
          [person.id],
        );
        expect(counter.rows).toEqual([{ failures: 100, locked_until: new Date(at.getTime() + 40 * MINUTE) }]);
        const events = await superuser.query("SELECT 1 FROM access.account_events WHERE identity_id = $1 AND kind = 'verification-locked'", [person.id]);
        expect(events.rowCount).toBe(1);
        expect(racing.reports).toEqual([]);
      } finally {
        await held.pool.end();
      }
    });
  });

  it("gives one of two identities that add the same personnummer at once the number, and the other personal-identity-number-taken", async () => {
    // The third test value is held above, so this test frees the first one: it is the only number left.
    const first = await signedIn();
    const second = await signedIn();
    const held = await superuser.query<{ id: string }>("SELECT id FROM access.identities WHERE personal_identity_number = $1", [FIRST]);
    for (const { id } of held.rows) {
      await owner.query("UPDATE access.identities SET status = 'deleted', email = NULL, personal_identity_number = NULL, mobile = NULL WHERE id = $1", [id]);
    }
    const answers = await Promise.all(
      [first, second].map(({ person, session }) => profile.addPersonalIdentityNumber(server, session, { personalIdentityNumber: FIRST, password: person.password })),
    );
    const statuses = answers.map((answer) => answer.status).sort();
    expect(statuses).toEqual([200, 422]);
    const refused = answers.find((answer) => answer.status === 422);
    expect(await refused?.json()).toEqual(TAKEN);
    const numbers = [await numberOf(first.person.id), await numberOf(second.person.id)].sort();
    expect(numbers).toEqual([FIRST, null].sort());
    expect(server.reports).toEqual([]);
    // The loser counts the taken number too, and the winner nothing.
    const loser = (await numberOf(first.person.id)) === null ? first.person : second.person;
    const winner = loser === first.person ? second.person : first.person;
    expect(await countersOf(loser.id)).toEqual([{ kind: "verification", failures: 1 }]);
    expect(await countersOf(winner.id)).toEqual([]);
  });

  it("leaves no token in an answer or a report, and no secret in clear in the database", async () => {
    expectNoTokensFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db, { passwords: people.map((person) => person.password) });
  });
});
