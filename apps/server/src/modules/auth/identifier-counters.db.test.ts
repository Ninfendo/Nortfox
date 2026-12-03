// SPDX-License-Identifier: AGPL-3.0-only

// An identity's two identifier forms (plan 2.20, the default B): its e-mail
// address and its personnummer. With one counter per identity, five
// failures by the e-mail address and one attempt by a candidate personnummer
// would tell whether the two are one identity's (429 or 422). So the delays
// and the visible 429 are decided per form, by the HMAC of the form, the same
// for a known and an unknown identifier: five failures by one form, then
// the other form, give the same answers for a known pair and an unknown
// pair. Beside them, an identity's failures by both forms count in a cap of
// 100 an hour (ASVS 4.0.3 2.2.1), which works silently: once the identity is
// at its cap, an attempt by a form that is not refuses even the right
// password with sign-in-failed, counts in that form's counter, and checks
// the password against the dummy hash, as for an unknown identifier. A right
// password clears the counter of its own form, and only gives back its own
// count of the identity's. The personnummer are the fixture guard's test
// values, and the people are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_INSTALL_KEY, TEST_NOW, appPool, type AppPool } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { PERSONAL_IDENTITY_NUMBERS, anonymously } from "../../../test/identities.ts";
import {
  DAY,
  MINUTE,
  addSignInIdentity,
  challengeOf,
  expectNoSecretsAtRestFromSignInApps,
  expectNoTokensFromSignInApps,
  passwordStep,
  signInApp,
  testClock,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { PasswordHasher } from "../../auth/password.ts";
import { formSubject as subjectOfForm } from "./identifier.ts";

const [KNOWN_NUMBER, UNKNOWN_NUMBER, CAPPED_NUMBER] = PERSONAL_IDENTITY_NUMBERS;

/** An answer as the tests compare them: its status, Retry-After and its whole problem. */
interface Seen {
  readonly status: number;
  readonly retryAfter: string | null;
  readonly problem: unknown;
}

async function seen(response: Response): Promise<Seen> {
  return { status: response.status, retryAfter: response.headers.get("retry-after"), problem: await response.json() };
}

/** The subject of a form's counter: the HMAC of the form, the same for a known and an unknown identifier. */
function formSubject(form: string): string {
  return subjectOfForm(TEST_INSTALL_KEY, form);
}

describe("the counters of an identity's two identifier forms", () => {
  let db: TestDatabase;
  let owner: Client;
  let superuser: Client;
  let app: Client;
  let pool: AppPool;
  const people: TestIdentity[] = [];
  /** An identity with an e-mail address and a personnummer. */
  let known: TestIdentity;

  beforeAll(async () => {
    db = await freshDatabase();
    owner = await db.connect("owner");
    superuser = await db.admin();
    app = await db.connect("app");
    pool = appPool(db, 4);
    known = await addSignInIdentity(owner, { email: "karin.par@example.com", personalIdentityNumber: KNOWN_NUMBER });
    people.push(known);
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** A server whose wrapper records whether each password it checked had a stored hash, or ran against the dummy. */
  function recordingServer(start: Date): { readonly server: SignInApp; readonly againstDummy: boolean[] } {
    const againstDummy: boolean[] = [];
    class Recording extends PasswordHasher {
      override verify(password: string, stored: string | undefined): Promise<boolean> {
        againstDummy.push(stored === undefined);
        return super.verify(password, stored);
      }
    }
    return { server: signInApp(pool.database, { clock: testClock(start), passwords: new Recording({ cost: { memory: 64, passes: 1, parallelism: 1 } }) }), againstDummy };
  }

  /** The failures a counter holds now, or none. */
  async function failuresOf(subject: string, kind = "password"): Promise<{ failures: number; identity_id: string | null } | undefined> {
    const found = await superuser.query<{ failures: number; identity_id: string | null }>(
      "SELECT failures, identity_id FROM access.attempt_counters WHERE subject = $1 AND kind = $2",
      [subject, kind],
    );
    return found.rows[0];
  }

  it("five failures by one form, then the other form, give the same answers for a known pair and an unknown pair", async () => {
    const pairs: readonly (readonly [string, string])[] = [
      [known.email, KNOWN_NUMBER],
      ["ingen.par@example.com", UNKNOWN_NUMBER],
    ];
    const answers: Seen[][] = [];
    for (const [email, number] of pairs) {
      const { server } = recordingServer(TEST_NOW);
      const here: Seen[] = [];
      const attempt = async (identifier: string): Promise<void> => {
        here.push(await seen(await passwordStep(server, identifier, "fel-lösenord-varje-gång")));
      };
      for (let failure = 1; failure <= 5; failure += 1) {
        await attempt(email);
      }
      // The e-mail address waits now; the personnummer does not.
      await attempt(number);
      await attempt(email);
      for (let failure = 2; failure <= 5; failure += 1) {
        await attempt(number);
      }
      await attempt(number);
      answers.push(here);
    }
    const failed = { status: 422, retryAfter: null, problem: { type: "about:blank", title: "Unprocessable Content", status: 422, detail: "Inloggningen misslyckades: e-postadressen, personnumret eller lösenordet är fel.", code: "sign-in-failed" } };
    const waits = {
      status: 429,
      retryAfter: "1",
      problem: {
        type: "about:blank",
        title: "Too Many Requests",
        status: 429,
        detail: "För många misslyckade försök. Vänta så många sekunder som Retry-After anger innan nästa.",
        code: "too-many-attempts",
      },
    };
    const expected = [failed, failed, failed, failed, failed, failed, waits, failed, failed, failed, failed, waits];
    expect(answers).toEqual([expected, expected]);
    // Each form's counter names the identity of a known identifier, and none of an unknown one.
    expect(await failuresOf(formSubject(known.email))).toEqual({ failures: 5, identity_id: known.id });
    expect(await failuresOf(formSubject(KNOWN_NUMBER))).toEqual({ failures: 5, identity_id: known.id });
    expect(await failuresOf(formSubject(UNKNOWN_NUMBER))).toEqual({ failures: 5, identity_id: null });
    // The identity's own count holds the failures of both its forms.
    expect(await failuresOf(known.id)).toEqual({ failures: 10, identity_id: null });
  });

  it("the silent cap of an identity, reached through one form, refuses the right password through the other with sign-in-failed, as an unknown identifier's, and checks it against the dummy hash", async () => {
    // A day later, so the counters of the test before have passed.
    const start = new Date(TEST_NOW.getTime() + DAY);
    const capped = await addSignInIdentity(owner, { email: "lena.tak@example.com", personalIdentityNumber: CAPPED_NUMBER });
    people.push(capped);
    const windowStart = new Date(start.getTime() - 20 * MINUTE);
    const lastFailure = new Date(start.getTime() - 2 * MINUTE);
    /** Puts a counter at 99 failures of a window that began 20 minutes ago, as 99 failures by the e-mail address leave it. */
    const ninetyNine = (subject: string, identity: string | null): Promise<unknown> =>
      owner.query("INSERT INTO access.attempt_counters (subject, kind, window_started_at, failures, last_failure_at, identity_id) VALUES ($1, 'password', $2, 99, $3, $4)", [
        subject,
        windowStart,
        lastFailure,
        identity,
      ]);
    await ninetyNine(formSubject(capped.email), capped.id);
    await ninetyNine(capped.id, null);
    await ninetyNine(formSubject("ingen.tak@example.com"), null);
    const cases: readonly { readonly email: string; readonly number: string; readonly password: string }[] = [
      { email: capped.email, number: CAPPED_NUMBER, password: capped.password },
      { email: "ingen.tak@example.com", number: UNKNOWN_NUMBER, password: capped.password },
    ];
    const answers: { status: number; retryAfter: string | null; code: string }[][] = [];
    const dummies: boolean[][] = [];
    for (const { email, number, password } of cases) {
      const { server, againstDummy } = recordingServer(start);
      const here: { status: number; retryAfter: string | null; code: string }[] = [];
      const attempt = async (identifier: string, given: string): Promise<void> => {
        const answer = await seen(await passwordStep(server, identifier, given));
        here.push({ status: answer.status, retryAfter: answer.retryAfter, code: (answer.problem as { code: string }).code });
      };
      // The hundredth failure, by the e-mail address, is checked; the right password then waits for the hour's end there.
      await attempt(email, "det-hundrade-felet");
      server.clock.advance(MINUTE);
      await attempt(email, password);
      const checkedBefore = againstDummy.length;
      // By the personnummer, the right password gets sign-in-failed, twice, and each runs against the dummy hash.
      await attempt(number, password);
      await attempt(number, password);
      answers.push(here);
      dummies.push(againstDummy.slice(checkedBefore));
      await server.app.afterAnswer.idle();
    }
    const expected = [
      { status: 422, retryAfter: null, code: "sign-in-failed" },
      { status: 429, retryAfter: String(39 * 60), code: "too-many-attempts" },
      { status: 422, retryAfter: null, code: "sign-in-failed" },
      { status: 422, retryAfter: null, code: "sign-in-failed" },
    ];
    expect(answers).toEqual([expected, expected]);
    expect(dummies).toEqual([
      [true, true],
      [true, true],
    ]);
    // Both silent refusals counted in the personnummer's counter.
    expect(await failuresOf(formSubject(CAPPED_NUMBER))).toEqual({ failures: 2, identity_id: capped.id });
    // Kontoaktivitet tells the person why: the lock, once, and the one failed sign-in that was checked.
    const events = await superuser.query<{ kind: string; outcome: string | null; step: string | null }>(
      "SELECT kind, details ->> 'outcome' AS outcome, details ->> 'step' AS step FROM access.account_events WHERE identity_id = $1 ORDER BY at, kind",
      [capped.id],
    );
    expect(events.rows).toEqual([
      { kind: "sign-in", outcome: "failed", step: null },
      { kind: "sign-in-locked", outcome: null, step: "password" },
    ]);
    // Once the identity's hour has passed, the right password by the personnummer signs in.
    const { server } = recordingServer(new Date(start.getTime() + 41 * MINUTE));
    await challengeOf(await passwordStep(server, CAPPED_NUMBER, capped.password));
  });

  it("an attempt that the identity's cap refuses is no failed sign-in, and writes only the lock of its form when it brings the form to its cap", async () => {
    // Three days later, so the counters of the tests before have passed.
    const start = new Date(TEST_NOW.getTime() + 3 * DAY);
    const person = await addSignInIdentity(owner, { email: "maja.las@example.com" });
    people.push(person);
    const windowStart = new Date(start.getTime() - 10 * MINUTE);
    await owner.query(
      "INSERT INTO access.attempt_counters (subject, kind, window_started_at, failures, last_failure_at, locked_until) VALUES ($1, 'password', $2, 100, $2, $3)",
      [person.id, windowStart, new Date(windowStart.getTime() + 60 * MINUTE)],
    );
    await owner.query("INSERT INTO access.attempt_counters (subject, kind, window_started_at, failures, last_failure_at, identity_id) VALUES ($1, 'password', $2, 99, $3, $4)", [
      formSubject(person.email),
      windowStart,
      new Date(start.getTime() - 2 * MINUTE),
      person.id,
    ]);
    const { server, againstDummy } = recordingServer(start);
    const answer = await passwordStep(server, person.email, person.password);
    expect(answer.status).toBe(422);
    expect(againstDummy).toEqual([true]);
    await server.app.afterAnswer.idle();
    expect(await failuresOf(formSubject(person.email))).toEqual({ failures: 100, identity_id: person.id });
    const events = await superuser.query<{ kind: string; details: Record<string, unknown> }>("SELECT kind, details FROM access.account_events WHERE identity_id = $1", [person.id]);
    expect(events.rows).toEqual([{ kind: "sign-in-locked", details: { step: "password", until: new Date(windowStart.getTime() + 60 * MINUTE).toISOString() } }]);
    // The form is locked now, visibly, until its hour has passed.
    expect((await passwordStep(server, person.email, person.password)).status).toBe(429);
  });

  it("a right password clears the counter of its own form, not the other form's, and gives back only its own count of the identity's", async () => {
    // Two days later, so the counters of the tests before have passed.
    const { server } = recordingServer(new Date(TEST_NOW.getTime() + 2 * DAY));
    for (let failure = 1; failure <= 3; failure += 1) {
      expect((await passwordStep(server, known.email, "fel-lösenord-tre-gånger")).status).toBe(422);
    }
    await challengeOf(await passwordStep(server, KNOWN_NUMBER, known.password));
    expect(await failuresOf(formSubject(known.email))).toEqual({ failures: 3, identity_id: known.id });
    expect(await failuresOf(formSubject(KNOWN_NUMBER))).toBeUndefined();
    expect(await failuresOf(known.id)).toEqual({ failures: 3, identity_id: null });
    // The e-mail address's own right password clears its counter.
    await challengeOf(await passwordStep(server, known.email, known.password));
    expect(await failuresOf(formSubject(known.email))).toBeUndefined();
    expect(await failuresOf(known.id)).toEqual({ failures: 3, identity_id: null });
  });

  it("access.count_password_identity names, as the app, the identity on the form's counter and counts the identity's own, in one statement, and names none for an identifier that names none", async () => {
    const at = new Date(TEST_NOW.getTime() + 10 * DAY);
    const person = await addSignInIdentity(owner);
    people.push(person);
    // The form's count comes first, naming no one, as the sign-in decides the wait from it alone.
    const formOf = formSubject("nils.ett@example.com");
    await anonymously(app, "SELECT access.count_failure($1, 'password', '1 hour', $2)", [formOf, at]);
    expect(await failuresOf(formOf)).toEqual({ failures: 1, identity_id: null });
    const identity = await anonymously<{ failures: number; before_failures: number | null }>(
      app,
      "SELECT failures, before_failures FROM access.count_password_identity($1, $2, '1 hour', $3)",
      [formOf, person.id, at],
    );
    expect(identity).toEqual([{ failures: 1, before_failures: null }]);
    expect(await failuresOf(formOf)).toEqual({ failures: 1, identity_id: person.id });
    expect(await failuresOf(person.id)).toEqual({ failures: 1, identity_id: null });
    // An identifier that names none: the form's counter names no one, and no identity counts.
    const alone = formSubject("ingen.nils@example.com");
    await anonymously(app, "SELECT access.count_failure($1, 'password', '1 hour', $2)", [alone, at]);
    expect(await anonymously(app, "SELECT failures FROM access.count_password_identity($1, NULL, '1 hour', $2)", [alone, at])).toEqual([]);
    expect(await failuresOf(alone)).toEqual({ failures: 1, identity_id: null });
    // A form that named an identity before, such as an address it left, names none once an attempt finds no identity by it.
    await anonymously(app, "SELECT access.count_failure($1, 'password', '1 hour', $2)", [formOf, at]);
    await anonymously(app, "SELECT access.count_password_identity($1, NULL, '1 hour', $2)", [formOf, at]);
    expect(await failuresOf(formOf)).toEqual({ failures: 2, identity_id: null });
  });

  it("leaves no token in an answer or a report, and no secret in clear in the database", async () => {
    expectNoTokensFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db, { passwords: people.map((person) => person.password) });
  });
});
