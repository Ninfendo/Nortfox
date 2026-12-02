// SPDX-License-Identifier: AGPL-3.0-only

// I11's password half and T12's login-data half (issue 12, The login
// identity 9 and 10; API, the session-only operations; plan 2.18 and 2.20).
// Only the person changes their own login data, and each change needs a
// verification given for it: the person's password, sent with the change.
// Without one the change is refused, and so it is with a wrong password,
// and nothing changes. Språk alone needs none. A wrong password counts in
// the identity's verification counter, with the delays and the cap of the
// password step, so a stolen session cannot guess the password without
// limit; the cap is recorded in Kontoaktivitet once. A right password gives
// back its own count, and clears no other. A system administrator cannot
// change another person's login data: no operation takes it, and the
// database lets the app change only the person's own row. A token, an API
// token or an MCP token, is refused every operation that changes login data
// with 403 session-required. The BankID kind of verification comes in part
// 7. The people and the companies are made up.

import { REGISTRY, type Operation } from "@nortfox/contract";
import type { Argon2Parameters } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, callTool, mcpClient, problemIn, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { freshDatabase, inTransaction, type TestDatabase } from "../../../test/database.ts";
import { PERSONAL_IDENTITY_NUMBERS } from "../../../test/identities.ts";
import { expectNoTokensButIssuedFromSignInApps, mcpLogin } from "../../../test/oauth.ts";
import { OPERATION_ARGUMENTS, type ArgumentsFixture } from "../../../test/operation-arguments.ts";
import { LOGIN_DATA_OPERATIONS, codeAt, enrolNewTotp, openEmailChange, profile, verification } from "../../../test/profile.ts";
import {
  MINUTE,
  SECOND,
  addSignInIdentity,
  expectNoSecretsAtRestFromSignInApps,
  getAs,
  jsonOf,
  passwordStep,
  signIn,
  signInApp,
  testClock,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { callWithToken, makeApiToken } from "../../../test/tokens.ts";
import { apiCompany, calls, newMember, type ApiCompany, type TestMember } from "../../../test/users.ts";
import { PasswordHasher, nodeArgon2id, type Argon2id } from "../../auth/password.ts";

/** The operations of this part that change the person's login data. */
const LOGIN_DATA: readonly Operation[] = REGISTRY.filter((operation) => (LOGIN_DATA_OPERATIONS as readonly string[]).includes(operation.operationId));

const SESSION_REQUIRED: ProblemBody = {
  type: "about:blank",
  title: "Forbidden",
  status: 403,
  detail: "The operation needs a browser session, and the request came with a token. Sign in with a browser to call it.",
  code: "session-required",
};

/** An answer as the tests compare them: its status, Retry-After and problem code. */
interface Seen {
  readonly status: number;
  readonly retryAfter: string | null;
  readonly code: string;
}

/** The passwords at the tests' small cost, which counts the checks against a person's own hash: not those against the dummy hash, which check no password. */
class RealChecks extends PasswordHasher {
  checked = 0;

  constructor() {
    super({ cost: { memory: 64, passes: 1, parallelism: 1 } });
  }

  override async verify(password: string, stored: string | undefined): Promise<boolean> {
    if (stored !== undefined) {
      this.checked += 1;
    }
    return super.verify(password, stored);
  }
}

describe("a change of login data", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  /** A company whose creator, its owner, is a system administrator. */
  let company: ApiCompany;
  /** A member of the company, another person. */
  let member: TestMember;
  const people: TestIdentity[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    // The database stamps an invitation's time with its own clock, so the server's starts at the same time.
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    company = await apiCompany(server, { app, owner });
    member = await newMember(server, { app, owner }, company);
    people.push(company.creator, member.person);
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** A new person, signed in, with no company: the session. */
  async function signedIn(target: SignInApp = server): Promise<{ readonly person: TestIdentity; readonly session: string }> {
    const person = await addSignInIdentity(owner);
    people.push(person);
    target.clock.advance(MINUTE);
    return { person, session: (await signIn(target, person)).session };
  }

  /** Everything that a change of the person's login data could change, but the counters of failed attempts. */
  async function loginRows(person: string): Promise<string> {
    const found = await superuser.query<{ rows: string }>(
      `SELECT pg_catalog.jsonb_build_array(
         (SELECT pg_catalog.to_jsonb(i) FROM access.identities AS i WHERE i.id = $1),
         (SELECT pg_catalog.jsonb_agg(p) FROM access.password_credentials AS p WHERE p.identity_id = $1),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.totp_secrets AS t WHERE t.identity_id = $1),
         (SELECT pg_catalog.jsonb_agg(s ORDER BY s.id) FROM access.sessions AS s WHERE s.identity_id = $1),
         (SELECT pg_catalog.jsonb_agg(c ORDER BY c.id) FROM access.email_changes AS c WHERE c.identity_id = $1),
         (SELECT pg_catalog.jsonb_agg(r ORDER BY r.id) FROM access.recovery_codes AS r WHERE r.identity_id = $1),
         (SELECT pg_catalog.jsonb_agg(e ORDER BY e.id) FROM access.account_events AS e WHERE e.identity_id = $1)
       )::text AS rows`,
      [person],
    );
    return found.rows[0]?.rows ?? "";
  }

  async function seen(response: Response): Promise<Seen> {
    return { status: response.status, retryAfter: response.headers.get("retry-after"), code: (await problemIn(response)).code };
  }

  /** A server of its own, with a clock of its own and a count of the passwords it checked. */
  function serverWithCount(): { server: SignInApp; checked: Argon2Parameters[] } {
    const checked: Argon2Parameters[] = [];
    const counting: Argon2id = (parameters) => {
      checked.push(parameters);
      return nodeArgon2id(parameters);
    };
    return { server: signInApp(pool.database, { clock: testClock(), passwords: new PasswordHasher({ cost: { memory: 64, passes: 1, parallelism: 1 }, argon2id: counting }) }), checked };
  }

  it("covers the nine operations that change login data in part 6, deleteMe among them, each only in a browser session", () => {
    expect(LOGIN_DATA.map((operation) => operation.operationId)).toEqual([...LOGIN_DATA_OPERATIONS]);
    for (const operation of LOGIN_DATA) {
      expect(operation["x-nortfox"], operation.operationId).toMatchObject({ permission: "signed-in", session: "only", scope: null, company: "none", writes: true });
    }
  });

  /** Each operation that takes a verification: its call with a change and the verification fields given, the field of the verification, and its answer without one. */
  const VERIFIED: readonly {
    readonly id: string;
    readonly call: (server: SignInApp, session: string, fields: Readonly<Record<string, unknown>>) => Promise<Response>;
    /** The fields that carry the password. */
    readonly given: (password: string) => Readonly<Record<string, unknown>>;
    readonly pointer: string;
    readonly missing: { readonly status: number; readonly code: string; readonly pointer: string };
  }[] = [
    {
      id: "updateMe",
      call: (target, session, fields) => profile.updateMe(target, session, { name: "Alva Ny", mobile: "070-174 06 07", ...fields }),
      given: (password) => verification(password),
      pointer: "/verification",
      missing: { status: 422, code: "verification-required", pointer: "/verification" },
    },
    {
      id: "addPersonalIdentityNumber",
      call: (target, session, fields) => profile.addPersonalIdentityNumber(target, session, { personalIdentityNumber: PERSONAL_IDENTITY_NUMBERS[2], ...fields }),
      given: (password) => ({ password }),
      pointer: "/password",
      missing: { status: 400, code: "missing-field", pointer: "/password" },
    },
    {
      id: "changePassword",
      call: (target, session, fields) => profile.changePassword(target, session, { newPassword: "ett-helt-nytt-lösenord", ...fields }),
      given: (password) => ({ oldPassword: password }),
      pointer: "/oldPassword",
      missing: { status: 400, code: "missing-field", pointer: "/oldPassword" },
    },
    {
      id: "enrolTotp",
      call: (target, session, fields) => profile.enrolTotp(target, session, { ...fields }),
      given: (password) => verification(password),
      pointer: "/verification",
      missing: { status: 400, code: "missing-field", pointer: "/verification" },
    },
    {
      id: "updateTwoStep",
      call: (target, session, fields) => profile.updateTwoStep(target, session, { twoStep: "every_login", ...fields }),
      given: (password) => verification(password),
      pointer: "/verification",
      missing: { status: 400, code: "missing-field", pointer: "/verification" },
    },
    {
      id: "createRecoveryCode",
      call: (target, session, fields) => profile.createRecoveryCode(target, session, { ...fields }),
      given: (password) => verification(password),
      pointer: "/verification",
      missing: { status: 400, code: "missing-field", pointer: "/verification" },
    },
    {
      id: "deleteMe",
      call: (target, session, fields) => profile.deleteMe(target, session, { confirmation: true, ...fields }),
      given: (password) => verification(password),
      pointer: "/verification",
      missing: { status: 400, code: "missing-field", pointer: "/verification" },
    },
  ];

  it.each(VERIFIED.map((each) => [each.id, each] as const))("%s refuses a change without a verification and with a wrong password, changes nothing, and takes a right one", async (_id, each) => {
    const { person, session } = await signedIn();
    const before = await loginRows(person.id);
    const without = await each.call(server, session, {});
    expect(without.status).toBe(each.missing.status);
    const problem = await problemIn(without);
    if (each.missing.status === 400) {
      expect(problem).toMatchObject({ code: "invalid-request", errors: [{ code: each.missing.code, pointer: each.missing.pointer }] });
    } else {
      expect(problem).toEqual({
        type: "about:blank",
        title: "Unprocessable Content",
        status: 422,
        detail: "A change of login data needs a verification: the person's password, sent with the change.",
        code: "verification-required",
        pointer: "/verification",
      });
    }
    const wrong = await each.call(server, session, each.given("ett-fel-lösenord-här"));
    expect(await jsonOf(wrong, 422)).toEqual({
      type: "about:blank",
      title: "Unprocessable Content",
      status: 422,
      detail: "The verification failed: the password is wrong.",
      code: "verification-failed",
      pointer: each.pointer,
    });
    expect(await loginRows(person.id)).toBe(before);
    const right = await each.call(server, session, each.given(person.password));
    expect(right.status, await right.clone().text()).toBeLessThan(300);
    expect(await loginRows(person.id)).not.toBe(before);
  });

  it("a change of language needs none, and a change of language with another field needs one for both", async () => {
    const { person, session } = await signedIn();
    const before = await loginRows(person.id);
    const both = await profile.updateMe(server, session, { language: "en", name: "Alva Ny" });
    expect(await jsonOf(both, 422)).toMatchObject({ code: "verification-required", pointer: "/verification" });
    expect(await loginRows(person.id)).toBe(before);
    const changed = await jsonOf<{ user: { language: string; name: string } }>(await profile.updateMe(server, session, { language: "en" }));
    expect(changed.user).toMatchObject({ language: "en", name: "Alva Berg" });
    expect(await jsonOf(await getAs(server, session, "/v1/me"))).toMatchObject({ user: { language: "en" } });
    // Språk alone counted no verification.
    const counted = await superuser.query("SELECT 1 FROM access.attempt_counters WHERE subject = $1", [person.id]);
    expect(counted.rowCount).toBe(0);
  });

  it("updateMe changes the name and the mobile number, keeps what it is not given, and null takes the mobile number away; its own address opens no change", async () => {
    const { person, session } = await signedIn();
    const set = await jsonOf(await profile.updateMe(server, session, { name: "Alva Lind", mobile: "070-174 06 40", ...verification(person.password) }));
    expect(set).toEqual({ user: { id: person.id, name: "Alva Lind", email: person.email, language: "sv" }, mobile: "070-174 06 40", twoStep: "new_device_90_days" });
    // A change of the language alone keeps the name and the mobile number.
    expect(await jsonOf(await profile.updateMe(server, session, { language: "en" }))).toMatchObject({ user: { name: "Alva Lind", language: "en" }, mobile: "070-174 06 40" });
    // The person's own address, given again, opens no change and sends no mail.
    const mails = server.mail.messages.length;
    const same = await jsonOf(await profile.updateMe(server, session, { email: person.email, ...verification(person.password) }));
    expect(same).not.toHaveProperty("emailChange");
    expect(server.mail.messages).toHaveLength(mails);
    const cleared = await jsonOf(await profile.updateMe(server, session, { mobile: null, ...verification(person.password) }));
    expect(cleared).not.toHaveProperty("mobile");
    expect(await jsonOf(await getAs(server, session, "/v1/me"))).toMatchObject({ user: { name: "Alva Lind", language: "en" } });
    // Kontoaktivitet has each change of the mobile number: set, then taken away.
    const events = await superuser.query<{ kind: string }>("SELECT kind FROM access.account_events WHERE identity_id = $1 AND kind = 'mobile-changed'", [person.id]);
    expect(events.rows).toEqual([{ kind: "mobile-changed" }, { kind: "mobile-changed" }]);
  });

  it("refuses every password of a person who has none, against the dummy hash, as a wrong one", async () => {
    const { person, session } = await signedIn();
    // As a person who signs in another way may have no password (part 7's BankID and OIDC).
    await owner.query("DELETE FROM access.password_credentials WHERE identity_id = $1", [person.id]);
    const answer = await profile.updateTwoStep(server, session, { twoStep: "every_login", ...verification(person.password) });
    expect(await jsonOf(answer, 422)).toMatchObject({ code: "verification-failed", pointer: "/verification" });
    expect((await superuser.query<{ two_step: string }>("SELECT two_step FROM access.identities WHERE id = $1", [person.id])).rows).toEqual([{ two_step: "new_device_90_days" }]);
  });

  describe("the verification counter", () => {
    const FAILED: Seen = { status: 422, retryAfter: null, code: "verification-failed" };
    const wait = (seconds: number): Seen => ({ status: 429, retryAfter: String(seconds), code: "too-many-attempts" });

    it("delays a wrong password after 5 failures in an hour, as the password step does, and checks no password that comes too soon", async () => {
      const own = serverWithCount();
      const { person, session } = await signedIn(own.server);
      const answers: Seen[] = [];
      const attempt = async (password: string): Promise<Response> => profile.updateTwoStep(own.server, session, { twoStep: "every_login", ...verification(password) });
      for (let failure = 1; failure <= 5; failure += 1) {
        answers.push(await seen(await attempt("fel-lösenord-varje-gång")));
      }
      const checkedBefore = own.checked.length;
      answers.push(await seen(await attempt("fel-lösenord-för-tidigt")));
      expect(own.checked.length).toBe(checkedBefore);
      own.server.clock.advance(SECOND);
      answers.push(await seen(await attempt("fel-lösenord-i-tid")));
      answers.push(await seen(await attempt(person.password)));
      expect(answers).toEqual([FAILED, FAILED, FAILED, FAILED, FAILED, wait(1), FAILED, wait(2)]);
      own.server.clock.advance(2 * SECOND);
      expect((await attempt(person.password)).status).toBe(204);
      // The right password gave back its own count, and cleared none of the six failures before it.
      const counted = await superuser.query<{ failures: number }>("SELECT failures FROM access.attempt_counters WHERE subject = $1 AND kind = 'verification'", [person.id]);
      expect(counted.rows).toEqual([{ failures: 6 }]);
    });

    it("takes a right password as no failure: the next step of the same change, right after it, waits for none", async () => {
      const own = serverWithCount();
      const { person, session } = await signedIn(own.server);
      for (let failure = 1; failure <= 5; failure += 1) {
        expect(await seen(await profile.updateTwoStep(own.server, session, { twoStep: "every_login", ...verification("fel-lösenord-varje-gång") }))).toEqual(FAILED);
      }
      // Past the wait that the fifth failure set.
      own.server.clock.advance(2 * MINUTE);
      const secret = await enrolNewTotp(own.server, session, person.password);
      // At once: the last failure is still the fifth, two minutes ago.
      expect((await profile.confirmTotp(own.server, session, codeAt(own.server, secret))).status).toBe(204);
      const counted = await superuser.query<{ failures: number; last_failure_at: Date }>(
        "SELECT failures, last_failure_at FROM access.attempt_counters WHERE subject = $1 AND kind = 'verification'",
        [person.id],
      );
      expect(counted.rows).toEqual([{ failures: 5, last_failure_at: new Date(own.server.clock.now().getTime() - 2 * MINUTE) }]);
    });

    it("counts a wrong password in the identity's cap of 100 an hour too, which the sign-in shares: no more than 100 of one identity's passwords are checked in an hour", async () => {
      const real = new RealChecks();
      const own = signInApp(pool.database, { clock: testClock(), passwords: real });
      const { person, session } = await signedIn(own);
      const start = own.clock.now().getTime();
      const checkedBefore = real.checked;
      let verifications: Seen[] = [];
      // Each path sends a wrong password whenever its own delays let it, for 59 minutes: the sign-in by e-mail, and a verification.
      for (let round = 0; round < 1000 && own.clock.now().getTime() - start < 59 * MINUTE; round += 1) {
        const bySignIn = await passwordStep(own, person.email, "fel-lösenord-vid-inloggning");
        const byVerification = await profile.updateMe(own, session, { name: "Alva Gissad", ...verification("fel-lösenord-vid-ändring") });
        verifications = [...verifications.slice(-1), await seen(byVerification.clone())];
        const waits = [bySignIn, byVerification].flatMap((answer) => (answer.status === 429 ? [Number(answer.headers.get("retry-after"))] : []));
        own.clock.advance(waits.length === 2 ? Math.min(...waits) * SECOND : 0);
      }
      expect(real.checked - checkedBefore).toBe(100);
      // The cap holds for a verification by a right password too, with no check, until the hour from the first failure has passed.
      const right = await profile.updateMe(own, session, { name: "Alva Rätt", ...verification(person.password) });
      expect(right.status).toBe(429);
      expect(Number(right.headers.get("retry-after"))).toBeLessThanOrEqual(60);
      expect(real.checked - checkedBefore).toBe(100);
      expect(verifications.at(-1)?.status).toBe(429);
    });

    it("refuses a verification while the identity is at its cap, with no check, and counts its own failures there, which then refuse the sign-in silently", async () => {
      const real = new RealChecks();
      const own = signInApp(pool.database, { clock: testClock(), passwords: real });
      const { person, session } = await signedIn(own);
      const at = own.clock.now();
      // 99 failed sign-ins of the identity, by both forms, in the last 20 minutes.
      await owner.query("INSERT INTO access.attempt_counters (subject, kind, window_started_at, failures, last_failure_at) VALUES ($1, 'password', $2, 99, $3)", [
        person.id,
        new Date(at.getTime() - 20 * MINUTE),
        new Date(at.getTime() - 2 * MINUTE),
      ]);
      // A right password gives its count back: the identity stays at 99.
      expect((await profile.updateMe(own, session, { name: "Alva Rätt", ...verification(person.password) })).status).toBe(200);
      const checked = real.checked;
      // The hundredth failure is a wrong verification: it is checked, and locks the identity's password until the hour has passed.
      expect(await seen(await profile.updateMe(own, session, { name: "Alva Fel", ...verification("det-hundrade-felet") }))).toEqual(FAILED);
      expect(real.checked).toBe(checked + 1);
      own.clock.advance(MINUTE);
      expect(await seen(await profile.updateMe(own, session, { name: "Alva Rätt", ...verification(person.password) }))).toEqual(wait(39 * 60));
      expect(await jsonOf(await passwordStep(own, person.email, person.password), 422)).toMatchObject({ code: "sign-in-failed" });
      expect(real.checked).toBe(checked + 1);
      const events = await superuser.query<{ kind: string; details: Record<string, unknown> }>(
        "SELECT kind, details FROM access.account_events WHERE identity_id = $1 AND kind IN ('sign-in-locked', 'verification-locked')",
        [person.id],
      );
      expect(events.rows).toEqual([{ kind: "sign-in-locked", details: { step: "password", until: new Date(at.getTime() + 40 * MINUTE).toISOString() } }]);
      own.clock.advance(39 * MINUTE);
      expect((await profile.updateMe(own, session, { name: "Alva Rätt", ...verification(person.password) })).status).toBe(200);
    });

    it("stops every verification at 100 failures until the hour has passed, and records the lock in Kontoaktivitet once", async () => {
      const own = serverWithCount();
      const { person, session } = await signedIn(own.server);
      const at = own.server.clock.now();
      await owner.query(
        "INSERT INTO access.attempt_counters (subject, kind, window_started_at, failures, last_failure_at) VALUES ($1, 'verification', $2, 99, $3)",
        [person.id, new Date(at.getTime() - 20 * MINUTE), new Date(at.getTime() - 2 * MINUTE)],
      );
      const attempt = async (password: string): Promise<Response> => profile.enrolTotp(own.server, session, verification(password));
      const answers: Seen[] = [await seen(await attempt("det-hundrade-felet"))];
      own.server.clock.advance(MINUTE);
      const checkedBefore = own.checked.length;
      answers.push(await seen(await attempt(person.password)));
      expect(own.checked.length).toBe(checkedBefore);
      expect(answers).toEqual([FAILED, wait(39 * 60)]);
      own.server.clock.advance(39 * MINUTE);
      expect((await attempt(person.password)).status).toBe(201);
      const events = await superuser.query<{ kind: string; details: Record<string, unknown> }>(
        "SELECT kind, details FROM access.account_events WHERE identity_id = $1 AND kind = 'verification-locked'",
        [person.id],
      );
      expect(events.rows).toEqual([{ kind: "verification-locked", details: { until: new Date(at.getTime() + 40 * MINUTE).toISOString() } }]);
    });
  });

  // A repeat with the key of a write that a verification passed gives the
  // first answer, with no new check (docs/api.md, idempotency keys). The
  // request's fingerprint leaves out the passwords and the codes, so the
  // answer to a repeat never depends on them: it cannot test a guess of the
  // password, which would count nowhere, also past the counter's lock.
  describe("a repeat with the key of a verified write", () => {
    it("gets the first answer whatever password it holds, from another session too and while the counter is locked, and checks and counts none", async () => {
      const own = serverWithCount();
      const { person, session } = await signedIn(own.server);
      own.server.clock.advance(MINUTE);
      const other = (await signIn(own.server, person)).session;
      const body = (password: string): Readonly<Record<string, unknown>> => ({ name: "Alva Nyberg", ...verification(password) });
      const first = await profile.updateMe(own.server, session, body(person.password), "byt-mitt-namn");
      const answer = await first.clone().text();
      expect(first.status).toBe(200);
      const repeat = async (from: string, password: string): Promise<string> => {
        const again = await profile.updateMe(own.server, from, body(password), "byt-mitt-namn");
        return `${String(again.status)} ${await again.text()}`;
      };
      const checked = own.checked.length;
      const counters = async (): Promise<{ kind: string; failures: number }[]> =>
        (await superuser.query<{ kind: string; failures: number }>("SELECT kind, failures FROM access.attempt_counters WHERE subject = $1 ORDER BY kind", [person.id])).rows;
      // The right password gave its count back: no counter is left.
      expect(await counters()).toEqual([]);
      const guesses = ["fel-lösenord-ett", "fel-lösenord-två", "fel-lösenord-tre", person.password];
      for (const from of [session, other]) {
        for (const password of guesses) {
          expect(await repeat(from, password), password).toBe(`200 ${answer}`);
        }
      }
      expect(await counters()).toEqual([]);
      // Locked: the repeat still gets the first answer, with any password.
      const at = own.server.clock.now();
      await owner.query("INSERT INTO access.attempt_counters (subject, kind, window_started_at, failures, last_failure_at, locked_until) VALUES ($1, 'verification', $2, 100, $2, $3)", [
        person.id,
        at,
        new Date(at.getTime() + 30 * MINUTE),
      ]);
      for (const password of guesses) {
        expect(await repeat(other, password), password).toBe(`200 ${answer}`);
      }
      expect(own.checked.length).toBe(checked);
      expect(await counters()).toEqual([{ kind: "verification", failures: 100 }]);
      await owner.query("DELETE FROM access.attempt_counters WHERE subject = $1", [person.id]);
      // Another change with the key is another request, whatever its password: 422, and no password is checked.
      for (const password of guesses) {
        const another = await profile.updateMe(own.server, other, { name: "Alva Annan", ...verification(password) }, "byt-mitt-namn");
        expect(await jsonOf(another, 422), password).toMatchObject({ code: "idempotency-key-reused" });
      }
      expect(own.checked.length).toBe(checked);
    });

    it("gets the first answer of an answer shown once, and of changePassword, whatever passwords it holds", async () => {
      const own = serverWithCount();
      const { person, session } = await signedIn(own.server);
      expect((await profile.createRecoveryCode(own.server, session, verification(person.password), "ny-kod")).status).toBe(201);
      for (const password of ["fel-lösenord-här", person.password]) {
        expect(await jsonOf(await profile.createRecoveryCode(own.server, session, verification(password), "ny-kod"), 409), password).toMatchObject({
          code: "answer-shown-once",
          answer: {},
        });
      }
      const changed = "det-nya-lösenordet-som-gäller";
      expect((await profile.changePassword(own.server, session, { oldPassword: person.password, newPassword: changed }, "byt-losenord")).status).toBe(204);
      const checked = own.checked.length;
      for (const [oldPassword, newPassword] of [
        [person.password, changed],
        ["fel-lösenord-här", changed],
        [person.password, "en-gissning-av-det-nya"],
        [changed, "ännu-en-gissning"],
      ] as const) {
        expect((await profile.changePassword(own.server, session, { oldPassword, newPassword }, "byt-losenord")).status, `${oldPassword} ${newPassword}`).toBe(204);
      }
      expect(own.checked.length).toBe(checked);
      // The first change is the one that holds.
      expect((await profile.updateMe(own.server, session, { name: "Alva Ändrad", ...verification(changed) })).status).toBe(200);
    });
  });

  it("a system administrator cannot change another person's login data: no operation takes it, and the database lets no one but the person change it", async () => {
    const before = await loginRows(member.person.id);
    // updateUser, the system administrator's change of a member, takes no field of the member's login data.
    for (const field of ["name", "email", "personalIdentityNumber", "mobile", "language", "twoStep", "password", "verification"]) {
      const values: Readonly<Record<string, unknown>> = { verification: { password: company.creator.password }, password: "ett-lösenord-som-ingen-har" };
      const answer = await calls.updateUser(server, company.session, member.id, { [field]: values[field] ?? "070-174 06 07" });
      expect(await jsonOf(answer, 400), field).toMatchObject({ code: "invalid-request", errors: [{ code: "unknown-field", pointer: `/${field}` }] });
    }
    // The person's own operations act on the person who calls them: the owner's change is the owner's alone.
    expect((await profile.updateMe(server, company.session, { mobile: "070-174 06 41", ...verification(company.creator.password) })).status).toBe(200);
    // As the app, with the system administrator as the transaction's person, no statement reaches the member's row.
    await inTransaction(app, { actor: company.creator.id, kind: "user", channel: "rest" }, async () => {
      const changed = await app.query(
        "UPDATE access.identities SET name = 'Någon Annan', mobile = '070-174 06 42', two_step = 'every_login', personal_identity_number = $2 WHERE id = $1",
        [member.person.id, PERSONAL_IDENTITY_NUMBERS[1]],
      );
      expect(changed.rowCount).toBe(0);
      expect((await app.query("SELECT 1 FROM access.identities WHERE id = $1", [member.person.id])).rowCount).toBe(0);
    });
    expect(await loginRows(member.person.id)).toBe(before);
  });

  describe("a token", () => {
    /** The arguments' fixture: the owner's own login data, changed as the app does. */
    const fixture: ArgumentsFixture = {
      setupToken: () => Promise.reject(new Error("No operation that changes login data takes a setup link.")),
      person: () => Promise.reject(new Error("No operation that changes login data takes a new person.")),
      challenge: () => Promise.reject(new Error("No operation that changes login data takes a login challenge.")),
      companyOf: () => Promise.reject(new Error("No operation that changes login data takes a company.")),
      memberOf: () => Promise.reject(new Error("No operation that changes login data takes a member.")),
      invitedOf: () => Promise.reject(new Error("No operation that changes login data takes an invited member.")),
      invitationToken: () => Promise.reject(new Error("No operation that changes login data takes an invitation's link.")),
      joinedCompanyOf: () => Promise.reject(new Error("No operation that changes login data takes another company.")),
      tokenOf: () => Promise.reject(new Error("No operation that changes login data takes an API token.")),
      authorizationRequest: () => Promise.reject(new Error("No operation that changes login data takes an authorization request.")),
      consentOf: () => Promise.reject(new Error("No operation that changes login data takes a consent.")),
      emailCodeOf: (person) => openEmailChange(server, company.session, person.password, "alva.ny@example.com"),
      totpCodeOf: async (person) => codeAt(server, await enrolNewTotp(server, company.session, person.password)),
      resetToken: () => Promise.reject(new Error("No operation that changes login data takes a password reset link.")),
      recoveryCode: () => Promise.reject(new Error("No operation that changes login data takes a recovery code.")),
    };

    it.each(LOGIN_DATA_OPERATIONS.map((id) => [id] as const))("%s refuses an API token with every scope, and an MCP token with every scope, with session-required, and changes nothing", async (id) => {
      const operation = LOGIN_DATA.find((each) => each.operationId === id);
      const argumentsOf = OPERATION_ARGUMENTS[id];
      if (operation === undefined || argumentsOf === undefined) {
        throw new Error(`${id} is not in the registry, or has no arguments in test/operation-arguments.ts.`);
      }
      const args = await argumentsOf(fixture, company.creator);
      const { token } = await makeApiToken(server, company.session);
      const { tokens } = await mcpLogin(server, company.session, company.id);
      const before = await loginRows(company.creator.id);
      expect(await jsonOf(await callWithToken(server, token, operation, args), 403)).toEqual(SESSION_REQUIRED);
      const client = await mcpClient(server.app, { token: tokens.access_token });
      expect(await callTool(client, id, args)).toEqual({ isError: true, structured: SESSION_REQUIRED });
      await client.close();
      expect(await loginRows(company.creator.id)).toBe(before);
    });
  });

  it("leaves no token in an answer or a report, and no secret in clear in the database", async () => {
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db, { passwords: people.map((person) => person.password) });
  });
});
