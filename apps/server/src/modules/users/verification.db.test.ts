// SPDX-License-Identifier: AGPL-3.0-only

// I11, I18, I27 and T12's login-data half (issue 12, The login identity 9
// and 10; API, the session-only operations; plan 2.16, 2.18 and 2.20). Only
// the person changes their own login data, and each change needs a
// verification given for it: the person's password, sent with the change,
// or, in a session from a BankID login, a BankID order started for exactly
// that change and collected as complete. Without one the change is refused,
// and so it is with a wrong password or an order that does not count, and
// nothing changes. Språk alone needs none. A wrong password counts in the
// identity's verification counter, with the delays and the cap of the
// password step, so a stolen session cannot guess the password without
// limit; the cap is recorded in Kontoaktivitet once. A right password gives
// back its own count, and clears no other. A refused BankID order counts
// there as a wrong code does, and never in the identity's password cap.
// BankID approves only what gives out no other way to sign in: updateMe's
// name and mobile number, unlinkOidc and deleteMe. A
// session from another sign-in gives the password only. A system
// administrator cannot change another person's login data: no operation
// takes it, and the database lets the app change only the person's own row.
// The rekey command's functions are the owner's alone (migration 0014).
// A token, an API token or an MCP token, is refused every operation that
// changes login data with 403 session-required, and so are the other
// operations that need a browser session (T12's seventeen): createApiToken,
// listRecentCompanies, listMyActivity and startOidcLink, each with a real
// API token on /v1 and a real MCP token through its tool. The people and the
// companies are made up, and each personnummer is one of the fixture
// guard's list.

import { REGISTRY, bodySchema, updateMe, type Operation } from "@nortfox/contract";
import { createHash, randomUUID, type Argon2Parameters } from "node:crypto";
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { appPool, appPoolHolding, callTool, mcpClient, problemIn, type AppPool, type ProblemBody } from "../../../test/api.ts";
import {
  BANKID_PACE_MS,
  collectVerification,
  freeNumber,
  giveNumber,
  bankIdSignIn,
  sessionCookieOf,
  startVerification,
  turnOnBankId,
  verifiedOrder,
  type BankIdOrderAnswer,
} from "../../../test/bankid.ts";
import { INSUFFICIENT_PRIVILEGE, expectError, freshDatabase, inTransaction, type TestDatabase } from "../../../test/database.ts";
import { PERSONAL_IDENTITY_NUMBERS, deleteIdentity } from "../../../test/identities.ts";
import { expectNoTokensButIssuedFromSignInApps, mcpLogin } from "../../../test/oauth.ts";
import { OPERATION_ARGUMENTS, type ArgumentsFixture } from "../../../test/operation-arguments.ts";
import { TestIdentityProvider } from "../../../test/identity-provider.ts";
import { linkAccount, linkCodeOf, linkFields, linkOidcWith, oidcLinkOf, oidcLinkedOf, oidcSession, unlinkOidcWith } from "../../../test/oidc.ts";
import { LOGIN_DATA_OPERATIONS, codeAt, enrolNewTotp, openEmailChange, profile, verification } from "../../../test/profile.ts";
import {
  MINUTE,
  SECOND,
  TEST_ORIGIN,
  addSignInIdentity,
  challengeOf,
  codeOf,
  expectNoSecretsAtRestFromSignInApps,
  getAs,
  jsonOf,
  passwordStep,
  signIn,
  signInApp,
  testClock,
  totpStep,
  writeAs,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { callWithToken, makeApiToken } from "../../../test/tokens.ts";
import { acceptAs, apiCompany, calls, invite, newMember, type ApiCompany, type TestMember } from "../../../test/users.ts";
import { canonicalJson } from "../../api/idempotency.ts";
import { PasswordHasher, nodeArgon2id, type Argon2id } from "../../auth/password.ts";
import { tokenHash } from "../../auth/tokens.ts";

/** The operations of this part that change the person's login data. */
const LOGIN_DATA: readonly Operation[] = REGISTRY.filter((operation) => (LOGIN_DATA_OPERATIONS as readonly string[]).includes(operation.operationId));

const SESSION_REQUIRED: ProblemBody = {
  type: "about:blank",
  title: "Forbidden",
  status: 403,
  detail: "Åtgärden kräver en webbläsarsession, och begäran kom med en token. Logga in med en webbläsare för att anropa den.",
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
  /** The test identity provider, which the links' codes come from. */
  let idp: TestIdentityProvider;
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
    idp = await TestIdentityProvider.start(TEST_ORIGIN);
    // The database stamps an invitation's time with its own clock, so the server's starts at the same time.
    server = signInApp(pool.database, { clock: testClock(new Date()), options: { oidc: idp.providers() } });
    company = await apiCompany(server, { app, owner });
    member = await newMember(server, { app, owner }, company);
    people.push(company.creator, member.person);
  });

  afterAll(async () => {
    await idp.close();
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
         (SELECT pg_catalog.jsonb_agg(e ORDER BY e.id) FROM access.account_events AS e WHERE e.identity_id = $1),
         (SELECT pg_catalog.jsonb_agg(b ORDER BY b.id) FROM access.bankid_orders AS b WHERE b.identity_id = $1),
         (SELECT pg_catalog.jsonb_agg(o ORDER BY o.id) FROM access.oidc_requests AS o WHERE o.identity_id = $1),
         (SELECT pg_catalog.jsonb_agg(l ORDER BY l.id) FROM access.oidc_links AS l WHERE l.identity_id = $1)
       )::text AS rows`,
      [person],
    );
    return found.rows[0]?.rows ?? "";
  }

  /** The personnummer of an identity, or "" when it has none. */
  async function numberOf(person: string): Promise<string> {
    return (await superuser.query<{ number: string | null }>("SELECT personal_identity_number AS number FROM access.identities WHERE id = $1", [person])).rows[0]?.number ?? "";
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

  it("covers the thirteen operations that change login data, deleteMe, the two of a BankID verification and the OIDC link and unlink among them, each only in a browser session", () => {
    expect(LOGIN_DATA.map((operation) => operation.operationId)).toEqual([...LOGIN_DATA_OPERATIONS]);
    expect(LOGIN_DATA_OPERATIONS).toHaveLength(13);
    for (const operation of LOGIN_DATA) {
      expect(operation["x-nortfox"], operation.operationId).toMatchObject({ permission: "signed-in", session: "only", scope: null, company: "none", writes: true });
    }
  });

  /**
   * Each operation that takes a verification: what the change needs first,
   * made before the person's rows are read, such as a link's code and state;
   * its call with a change and the verification fields given, the field of
   * the verification, and its answer without one.
   */
  const VERIFIED: readonly {
    readonly id: string;
    readonly prepare?: (server: SignInApp, session: string, person: TestIdentity) => Promise<Readonly<Record<string, unknown>>>;
    readonly call: (server: SignInApp, session: string, fields: Readonly<Record<string, unknown>>) => Promise<Response>;
    /** The fields that carry the password. */
    readonly given: (password: string) => Readonly<Record<string, unknown>>;
    readonly pointer: string;
    readonly missing: { readonly status: number; readonly code: string; readonly pointer: string };
  }[] = [
    {
      id: "updateMe",
      call: (target, session, fields) => profile.updateMe(target, session, { firstName: "Alva", lastName: "Ny", mobile: "070-174 06 07", ...fields }),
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
    {
      id: "linkOidc",
      // The link's code and state, started in the person's session: every call below sends the same ones.
      prepare: async (target, session) => {
        const code = linkFields(await linkCodeOf(target, idp, session, "test-idp", idp.addAccount("test-idp", { id: `account-${randomUUID()}` }).id));
        return code;
      },
      call: (target, session, fields) => linkOidcWith(target, session, "test-idp", fields),
      given: (password) => verification(password),
      pointer: "/verification",
      missing: { status: 400, code: "missing-field", pointer: "/verification" },
    },
    {
      id: "unlinkOidc",
      // An account linked first, in the person's session.
      prepare: async (target, session, person) => {
        await linkAccount(target, idp, session, "test-idp", idp.addAccount("test-idp", { id: `account-${randomUUID()}` }).id, person.password);
        return {};
      },
      call: (target, session, fields) => unlinkOidcWith(target, session, "test-idp", fields),
      given: (password) => verification(password),
      pointer: "/verification",
      missing: { status: 400, code: "missing-field", pointer: "/verification" },
    },
  ];

  it.each(VERIFIED.map((each) => [each.id, each] as const))("%s refuses a change without a verification and with a wrong password, changes nothing, and takes a right one", async (_id, each) => {
    const { person, session } = await signedIn();
    const prepared = each.prepare === undefined ? {} : await each.prepare(server, session, person);
    const call = (fields: Readonly<Record<string, unknown>>): Promise<Response> => each.call(server, session, { ...prepared, ...fields });
    const before = await loginRows(person.id);
    const without = await call({});
    expect(without.status).toBe(each.missing.status);
    const problem = await problemIn(without);
    if (each.missing.status === 400) {
      expect(problem).toMatchObject({ code: "invalid-request", errors: [{ code: each.missing.code, pointer: each.missing.pointer }] });
    } else {
      expect(problem).toEqual({
        type: "about:blank",
        title: "Unprocessable Content",
        status: 422,
        detail: "En ändring av inloggningsuppgifter kräver en verifiering: personens lösenord, skickat med ändringen.",
        code: "verification-required",
        pointer: "/verification",
      });
    }
    const wrong = await call(each.given("ett-fel-lösenord-här"));
    expect(await jsonOf(wrong, 422)).toEqual({
      type: "about:blank",
      title: "Unprocessable Content",
      status: 422,
      detail: "Verifieringen misslyckades: lösenordet är fel.",
      code: "verification-failed",
      pointer: each.pointer,
    });
    expect(await loginRows(person.id)).toBe(before);
    const right = await call(each.given(person.password));
    expect(right.status, await right.clone().text()).toBeLessThan(300);
    expect(await loginRows(person.id)).not.toBe(before);
  });

  /**
   * What updateMe takes that a verification must come with: the first and
   * the last name, which it takes together, and every other field alone.
   */
  const NEEDS_VERIFICATION: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
    "firstName, lastName": { firstName: "Alva", lastName: "Ny" },
    email: { email: "alva.utan.kontroll@example.com" },
    mobile: { mobile: "070-174 06 22" },
  };

  it("has a case for every field that updateMe takes, but the language, which needs no verification", () => {
    // The fields as the contract has them, so a field that is added later fails here until it has a case.
    const fields = Object.keys(bodySchema(updateMe)?.shape ?? {}).filter((field) => field !== "language" && field !== "verification");
    expect(Object.values(NEEDS_VERIFICATION).flatMap((change) => Object.keys(change)).sort()).toEqual(fields.sort());
    for (const [id, change] of Object.entries(NEEDS_VERIFICATION)) {
      expect(id).toBe(Object.keys(change).join(", "));
    }
  });

  it.each(Object.entries(NEEDS_VERIFICATION))(
    "updateMe with %s alone and no verification gets verification-required, and changes, mails and counts nothing",
    async (_field, fields) => {
      const { person, session } = await signedIn();
      const before = await loginRows(person.id);
      const mails = server.mail.messages.length;
      expect(await jsonOf(await profile.updateMe(server, session, fields), 422)).toEqual({
        type: "about:blank",
        title: "Unprocessable Content",
        status: 422,
        detail: "En ändring av inloggningsuppgifter kräver en verifiering: personens lösenord, skickat med ändringen.",
        code: "verification-required",
        pointer: "/verification",
      });
      expect(await loginRows(person.id)).toBe(before);
      expect(server.mail.messages).toHaveLength(mails);
      expect((await superuser.query("SELECT 1 FROM access.attempt_counters WHERE subject = $1 OR identity_id = $1::uuid", [person.id])).rowCount).toBe(0);
    },
  );

  it("updateMe with one of the two names gets missing-field at the other, with the right password too, and changes and counts nothing", async () => {
    const { person, session } = await signedIn();
    const before = await loginRows(person.id);
    for (const given of [{}, verification(person.password)]) {
      for (const [one, other] of [
        ["firstName", "lastName"],
        ["lastName", "firstName"],
      ] as const) {
        expect(await jsonOf(await profile.updateMe(server, session, { [one]: "Alva", mobile: "070-174 06 28", ...given }), 400), one).toMatchObject({
          code: "invalid-request",
          errors: [{ code: "missing-field", pointer: `/${other}`, detail: `Fältet /${other} saknas: ange firstName och lastName tillsammans.` }],
        });
      }
      // The whole name is no field of a change.
      expect(await jsonOf(await profile.updateMe(server, session, { name: "Alva Ny", ...given }), 400)).toMatchObject({ errors: [{ code: "unknown-field", pointer: "/name" }] });
    }
    expect(await loginRows(person.id)).toBe(before);
    expect((await superuser.query("SELECT 1 FROM access.attempt_counters WHERE subject = $1", [person.id])).rowCount).toBe(0);
  });

  it("a change of language needs none, and a change of language with another field needs one for both", async () => {
    const { person, session } = await signedIn();
    const before = await loginRows(person.id);
    const both = await profile.updateMe(server, session, { language: "en", firstName: "Alva", lastName: "Ny" });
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
    const set = await jsonOf(await profile.updateMe(server, session, { firstName: "Alva", lastName: "Lind", mobile: "070-174 06 40", ...verification(person.password) }));
    expect(set).toEqual({ user: { id: person.id, number: expect.any(Number) as unknown, name: "Alva Lind", firstName: "Alva", lastName: "Lind", email: person.email, language: "sv" }, mobile: "070-174 06 40", twoStep: "new_device_90_days" });
    // The row has the two names and the whole name that they make.
    const row = await superuser.query("SELECT name, first_name, last_name FROM access.identities WHERE id = $1", [person.id]);
    expect(row.rows).toEqual([{ name: "Alva Lind", first_name: "Alva", last_name: "Lind" }]);
    // A change of the language alone keeps the names and the mobile number.
    expect(await jsonOf(await profile.updateMe(server, session, { language: "en" }))).toMatchObject({
      user: { name: "Alva Lind", firstName: "Alva", lastName: "Lind", language: "en" },
      mobile: "070-174 06 40",
    });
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
        const byVerification = await profile.updateMe(own, session, { firstName: "Alva", lastName: "Gissad", ...verification("fel-lösenord-vid-ändring") });
        verifications = [...verifications.slice(-1), await seen(byVerification.clone())];
        const waits = [bySignIn, byVerification].flatMap((answer) => (answer.status === 429 ? [Number(answer.headers.get("retry-after"))] : []));
        own.clock.advance(waits.length === 2 ? Math.min(...waits) * SECOND : 0);
      }
      expect(real.checked - checkedBefore).toBe(100);
      // The cap holds for a verification by a right password too, with no check, until the hour from the first failure has passed.
      const right = await profile.updateMe(own, session, { firstName: "Alva", lastName: "Rätt", ...verification(person.password) });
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
      expect((await profile.updateMe(own, session, { firstName: "Alva", lastName: "Rätt", ...verification(person.password) })).status).toBe(200);
      const checked = real.checked;
      // The hundredth failure is a wrong verification: it is checked, and locks the identity's password until the hour has passed.
      expect(await seen(await profile.updateMe(own, session, { firstName: "Alva", lastName: "Fel", ...verification("det-hundrade-felet") }))).toEqual(FAILED);
      expect(real.checked).toBe(checked + 1);
      own.clock.advance(MINUTE);
      expect(await seen(await profile.updateMe(own, session, { firstName: "Alva", lastName: "Rätt", ...verification(person.password) }))).toEqual(wait(39 * 60));
      expect(await jsonOf(await passwordStep(own, person.email, person.password), 422)).toMatchObject({ code: "sign-in-failed" });
      expect(real.checked).toBe(checked + 1);
      const events = await superuser.query<{ kind: string; details: Record<string, unknown> }>(
        "SELECT kind, details FROM access.account_events WHERE identity_id = $1 AND kind IN ('sign-in-locked', 'verification-locked')",
        [person.id],
      );
      expect(events.rows).toEqual([{ kind: "sign-in-locked", details: { step: "password", until: new Date(at.getTime() + 40 * MINUTE).toISOString() } }]);
      own.clock.advance(39 * MINUTE);
      expect((await profile.updateMe(own, session, { firstName: "Alva", lastName: "Rätt", ...verification(person.password) })).status).toBe(200);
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
      const body = (password: string): Readonly<Record<string, unknown>> => ({ firstName: "Alva", lastName: "Nyberg", ...verification(password) });
      const first = await profile.updateMe(own.server, session, body(person.password), "byt-mitt-namn");
      // The database keeps the first answer as jsonb, so a repeat has the same fields and values, and not always in the same order.
      const answer = { status: 200, body: await jsonOf(first.clone()) };
      const repeat = async (from: string, password: string): Promise<{ readonly status: number; readonly body: unknown }> => {
        const again = await profile.updateMe(own.server, from, body(password), "byt-mitt-namn");
        return { status: again.status, body: await again.json() };
      };
      const checked = own.checked.length;
      const counters = async (): Promise<{ kind: string; failures: number }[]> =>
        (await superuser.query<{ kind: string; failures: number }>("SELECT kind, failures FROM access.attempt_counters WHERE subject = $1 ORDER BY kind", [person.id])).rows;
      // The right password gave its count back: no counter is left.
      expect(await counters()).toEqual([]);
      const guesses = ["fel-lösenord-ett", "fel-lösenord-två", "fel-lösenord-tre", person.password];
      for (const from of [session, other]) {
        for (const password of guesses) {
          expect(await repeat(from, password), password).toEqual(answer);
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
        expect(await repeat(other, password), password).toEqual(answer);
      }
      expect(own.checked.length).toBe(checked);
      expect(await counters()).toEqual([{ kind: "verification", failures: 100 }]);
      await owner.query("DELETE FROM access.attempt_counters WHERE subject = $1", [person.id]);
      // Another change with the key is another request, whatever its password: 422, and no password is checked.
      for (const password of guesses) {
        const another = await profile.updateMe(own.server, other, { firstName: "Alva", lastName: "Annan", ...verification(password) }, "byt-mitt-namn");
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
      expect((await profile.updateMe(own.server, session, { firstName: "Alva", lastName: "Ändrad", ...verification(changed) })).status).toBe(200);
    });
  });

  it("a system administrator cannot change another person's login data: no operation takes it, and the database lets no one but the person change it, and the rekey functions are the owner's alone (migration 0014)", async () => {
    const before = await loginRows(member.person.id);
    // updateUser, the system administrator's change of a member, takes no field of the member's login data.
    for (const field of ["name", "firstName", "lastName", "email", "personalIdentityNumber", "mobile", "language", "twoStep", "password", "verification"]) {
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
    // The rekey command's functions, which list and move every person's sealed values, are the owner's alone since migration 0014
    // (issue 116), as the command runs as the owner: the app runs none of them, so not even the member's own sealed secret is in its reach.
    const sealed = await owner.query<{ row_id: string; sealed: Buffer }>("SELECT row_id, sealed FROM access.sealed_values_to_move(0) WHERE kind = 'totp-secret' AND identity_id = $1", [
      member.person.id,
    ]);
    expect(sealed.rowCount).toBeGreaterThan(0);
    for (const { row_id: rowId, sealed: value } of sealed.rows) {
      const moved = Buffer.from(value);
      moved[1] = (Number(value[1]) % 255) + 1;
      await expectError(app.query("SELECT access.move_sealed_value('totp-secret', $1, $2, $3) AS moved", [rowId, value, moved]), INSUFFICIENT_PRIVILEGE, /permission denied for function/);
    }
    for (const call of ["SELECT row_id FROM access.sealed_values_to_move(0)", "SELECT key_id FROM access.install_key_needs(pg_catalog.now())"]) {
      await expectError(app.query(call), INSUFFICIENT_PRIVILEGE, /permission denied for function/);
    }
    expect(await loginRows(member.person.id)).toBe(before);
  });

  describe("a BankID verification", () => {
    /** The identities of the test that runs: each is deleted after it, which gives its personnummer back. */
    const holders: string[] = [];

    afterEach(async () => {
      for (const id of holders.splice(0)) {
        if ((await superuser.query("SELECT 1 FROM access.identities WHERE id = $1 AND status = 'active'", [id])).rowCount === 1) {
          await deleteIdentity(app, id);
        }
      }
    });

    const FAILED: ProblemBody = {
      type: "about:blank",
      title: "Unprocessable Content",
      status: 422,
      detail: "Verifieringen misslyckades: BankID-ordern är inte klar för den här ändringen, eller så är den använd, har gått ut eller hör till en annan person.",
      code: "verification-failed",
      pointer: "/verification",
    };

    const LOGIN_REQUIRED: ProblemBody = {
      type: "about:blank",
      title: "Unprocessable Content",
      status: 422,
      detail: "En verifiering med BankID kräver en session från en inloggning med BankID. Ange lösenordet som verifiering i stället.",
      code: "bankid-login-required",
    };

    /** The text that the BankID app shows for a deletion of the NortFox ID. */
    const DELETION_TEXT = "Godkänn borttagning av ditt NortFox ID";

    /** A new person with a free personnummer and BankID on, signed in with BankID: the person, the number and the session. */
    async function bankIdSigned(): Promise<{ readonly person: TestIdentity; readonly number: string; readonly session: string }> {
      const number = await freeNumber(owner);
      const person = await addSignInIdentity(owner, { personalIdentityNumber: number });
      people.push(person);
      holders.push(person.id);
      await turnOnBankId(owner, person.id);
      server.clock.advance(SECOND);
      return { person, number, session: await bankIdSignIn(server, server.bankId, { ...person, personalIdentityNumber: number }) };
    }

    /** A started order's answer, which the fake has not completed. */
    async function started(session: string, operation: string, change: Readonly<Record<string, unknown>>): Promise<BankIdOrderAnswer> {
      return jsonOf<BankIdOrderAnswer>(await startVerification(server, session, operation, change), 201);
    }

    /** The verification counter of a person, and the identity's own counter of the password step: the cap that loginWithPassword counts in. */
    async function countersOf(person: string): Promise<{ kind: string; failures: number }[]> {
      return (await superuser.query<{ kind: string; failures: number }>("SELECT kind, failures FROM access.attempt_counters WHERE subject = $1 ORDER BY kind", [person])).rows;
    }

    /** How many orders the database and the fake hold: a refused start makes neither. */
    async function ordersNow(): Promise<readonly [number, number]> {
      const rows = await superuser.query("SELECT 1 FROM access.bankid_orders");
      return [rows.rowCount ?? 0, server.bankId.orders.size];
    }

    /** Each change that BankID may approve, alone: its operation, its change, the call with a verification, and the status it answers when it works. */
    const APPROVED: readonly {
      readonly id: string;
      readonly operation: string;
      readonly change: Readonly<Record<string, unknown>>;
      /** Another change of the same operation, for an order that does not count here, or none. */
      readonly other: Readonly<Record<string, unknown>> | undefined;
      readonly status: number;
    }[] = [
      { id: "updateMe with the name alone", operation: "updateMe", change: { firstName: "Alva", lastName: "Bankid" }, other: { mobile: "070-174 06 23" }, status: 200 },
      { id: "updateMe with the mobile number alone", operation: "updateMe", change: { mobile: "070-174 06 24" }, other: { firstName: "Alva", lastName: "Annan" }, status: 200 },
      { id: "deleteMe", operation: "deleteMe", change: { confirmation: true }, other: undefined, status: 204 },
      { id: "unlinkOidc", operation: "unlinkOidc", change: { provider: "test-idp" }, other: { provider: "plain-idp" }, status: 204 },
    ];

    /** The change of `operation` with `change` and the BankID order `orderId` as its verification, as the web app sends it: an unlink's provider goes in its path. */
    function changeWith(session: string, operation: string, change: Readonly<Record<string, unknown>>, orderId: string): Promise<Response> {
      const body = { ...change, verification: { bankIdOrderId: orderId } };
      if (operation === "unlinkOidc") {
        return unlinkOidcWith(server, session, String(change["provider"]), { verification: { bankIdOrderId: orderId } });
      }
      return operation === "deleteMe" ? profile.deleteMe(server, session, body) : profile.updateMe(server, session, body);
    }

    it.each(APPROVED.map((each) => [each.id, each] as const))(
      "%s refuses a BankID order that is pending, failed, for another operation or change, another person's or past its life, counts each as a code, and takes a complete order for exactly that change once",
      async (_id, each) => {
        const { person, number, session } = await bankIdSigned();
        const someone = await bankIdSigned();
        if (each.operation === "unlinkOidc") {
          // An account to unlink, linked with the password, which every session may give.
          await linkAccount(server, idp, session, "test-idp", idp.addAccount("test-idp", { id: `account-${randomUUID()}` }).id, person.password);
        }
        // The orders that the change refuses, each started and collected first: the person's own rows hold them.
        const pending = await started(session, each.operation, each.change);
        const failing = await started(session, each.operation, each.change);
        server.bankId.fail(failing, "userCancel");
        server.clock.advance(BANKID_PACE_MS);
        expect(await jsonOf(await collectVerification(server, session, failing.orderId))).toEqual({ status: "failed", hintCode: "userCancel" });
        const otherOperation = each.operation === "deleteMe" ? { operation: "updateMe", change: { firstName: "Alva", lastName: "Bankid" } } : { operation: "deleteMe", change: { confirmation: true } };
        const forOtherOperation = await verifiedOrder(server, server.bankId, session, number, otherOperation.operation, otherOperation.change);
        const forOtherChange = each.other === undefined ? undefined : await verifiedOrder(server, server.bankId, session, number, each.operation, each.other);
        const someones = await verifiedOrder(server, server.bankId, someone.session, someone.number, each.operation, each.change);
        const before = await loginRows(person.id);
        const refusedWith: string[] = [];
        const refuse = async (orderId: string, what: string): Promise<void> => {
          expect(await jsonOf(await changeWith(session, each.operation, each.change, orderId), 422), what).toEqual(FAILED);
          refusedWith.push(what);
        };
        await refuse(pending.orderId, "a pending order");
        await refuse(failing.orderId, "a failed order");
        await refuse(forOtherOperation.orderId, "an order for another operation");
        if (forOtherChange !== undefined) {
          await refuse(forOtherChange.orderId, "an order for another change");
        }
        await refuse(someones.orderId, "another person's order");
        // Nothing changed. (The clock moves next, and the session then notes a request.)
        expect(await loginRows(person.id)).toBe(before);
        const late = await verifiedOrder(server, server.bankId, session, number, each.operation, each.change);
        expect(late.collected).toEqual({ status: "complete" });
        server.clock.advance(10 * MINUTE);
        await refuse(late.orderId, "an order past its life");
        // Each refused order counted once in the verification counter, as a wrong code does, and never in the identity's cap of the password step.
        expect(await countersOf(person.id)).toEqual([{ kind: "verification", failures: refusedWith.length }]);
        // So loginWithPassword's cap is untouched.
        server.clock.advance(MINUTE);
        await challengeOf(await passwordStep(server, person.email, person.password));
        // A complete order for exactly that change works once, and is used up in the change's own transaction.
        const right = await verifiedOrder(server, server.bankId, session, number, each.operation, each.change);
        expect(server.bankId.starts.at(-1)).toMatchObject({ personalIdentityNumber: number });
        const done = await changeWith(session, each.operation, each.change, right.orderId);
        expect(done.status, await done.clone().text()).toBe(each.status);
        if (each.operation === "deleteMe") {
          // The deletion erased the order with the rest of the person's login rows.
          expect((await superuser.query("SELECT 1 FROM access.bankid_orders WHERE identity_id = $1", [person.id])).rowCount).toBe(0);
          expect((await superuser.query<{ status: string }>("SELECT status FROM access.identities WHERE id = $1", [person.id])).rows).toEqual([{ status: "deleted" }]);
        } else {
          expect((await superuser.query("SELECT 1 FROM access.bankid_orders WHERE token_hash = $1 AND used_at IS NOT NULL", [tokenHash(right.orderId)])).rowCount).toBe(1);
          expect(await jsonOf(await changeWith(session, each.operation, each.change, right.orderId), 422)).toEqual(FAILED);
          // The right order gave its count back: the refused ones stay counted, the reuse too.
          expect(await countersOf(person.id)).toEqual([{ kind: "verification", failures: refusedWith.length + 1 }]);
        }
      },
    );

    it("starts the order for the identity's personnummer, from the request's address, and collects pending, failed and complete", async () => {
      const { person, number, session } = await bankIdSigned();
      const order = await jsonOf<BankIdOrderAnswer>(await startVerification(server, session, "updateMe", { firstName: "Alva", lastName: "Väntar" }, undefined, "198.51.100.23"), 201);
      expect(order.orderId).toMatch(/^nfb_[A-Za-z0-9_-]{43}$/);
      // With the change's text for the BankID app (slice 2f, part 4).
      expect(server.bankId.orderOf(order).start).toEqual({
        endUserIp: "198.51.100.23",
        kind: "other-device",
        personalIdentityNumber: number,
        userVisibleData: "Godkänn ändring av namn på ditt NortFox ID",
      });
      server.clock.advance(2 * SECOND);
      const pending = await jsonOf<{ status: string; hintCode: string; qrData: string }>(await collectVerification(server, session, order.orderId));
      expect(pending).toMatchObject({ status: "pending", hintCode: "outstandingTransaction" });
      expect(pending.qrData).toMatch(/^bankid\.[0-9a-f-]{36}\.2\.[0-9a-f]{64}$/);
      server.bankId.complete(order, number);
      server.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectVerification(server, session, order.orderId))).toEqual({ status: "complete" });
      // A complete order stays complete, and asks the provider nothing more.
      const collects = server.bankId.collects;
      expect(await jsonOf(await collectVerification(server, session, order.orderId))).toEqual({ status: "complete" });
      expect(server.bankId.collects).toBe(collects);
      expect((await superuser.query<{ status: string; personal_identity_number: string }>("SELECT status, personal_identity_number FROM access.bankid_orders WHERE token_hash = $1", [tokenHash(order.orderId)])).rows).toEqual([
        { status: "complete", personal_identity_number: number },
      ]);
      expect((await profile.updateMe(server, session, { firstName: "Alva", lastName: "Väntar", verification: { bankIdOrderId: order.orderId } })).status).toBe(200);
      expect((await superuser.query<{ name: string }>("SELECT name FROM access.identities WHERE id = $1", [person.id])).rows).toEqual([{ name: "Alva Väntar" }]);
    });

    it("collects a failed order as failed again, and asks the provider nothing more", async () => {
      const { session } = await bankIdSigned();
      const order = await started(session, "updateMe", { firstName: "Alva", lastName: "Avbruten" });
      server.bankId.fail(order, "expiredTransaction");
      server.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectVerification(server, session, order.orderId))).toEqual({ status: "failed", hintCode: "expiredTransaction" });
      const collects = server.bankId.collects;
      // A later collect gives the failed order's hint code, which it kept (slice 2f), and asks the provider nothing more.
      server.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectVerification(server, session, order.orderId))).toEqual({ status: "failed", hintCode: "expiredTransaction" });
      expect(server.bankId.collects).toBe(collects);
    });

    // Since slice 2f's pace, of two collects at the same time only one asks the provider, which answers a complete order once:
    // the other may not ask, and answers pending. The race of two moves of one order is the table's (bankid-oidc-tables.db.test.ts).
    it("answers pending to a collect at the same time as the one that completes the order, which may not ask, and completes the order once", async () => {
      const { number, session } = await bankIdSigned();
      const order = await started(session, "updateMe", { firstName: "Alva", lastName: "Samtidig" });
      server.bankId.complete(order, number);
      // The first collect asks the provider, and then waits before it completes the order.
      const collecting = appPoolHolding(db, 2, /complete_bankid_verification/);
      const collector = signInApp(collecting.database, { clock: server.clock, options: { bankId: server.bankId } });
      server.clock.advance(BANKID_PACE_MS);
      const late = collectVerification(collector, session, order.orderId);
      await collecting.gate.reached;
      expect(await jsonOf(await collectVerification(server, session, order.orderId))).toMatchObject({ status: "pending" });
      collecting.gate.open();
      expect(await jsonOf(await late)).toEqual({ status: "complete" });
      expect(await jsonOf(await collectVerification(server, session, order.orderId))).toEqual({ status: "complete" });
      await collecting.pool.end();
      expect((await superuser.query<{ status: string; personal_identity_number: string }>("SELECT status, personal_identity_number FROM access.bankid_orders WHERE token_hash = $1", [tokenHash(order.orderId)])).rows).toEqual([
        { status: "complete", personal_identity_number: number },
      ]);
    });

    it("refuses a collect whose identity a deletion deleted meanwhile, and a start, with nothing kept", async () => {
      const first = await bankIdSigned();
      const order = await started(first.session, "updateMe", { firstName: "Alva", lastName: "Borta" });
      server.bankId.complete(order, first.number);
      const collecting = appPoolHolding(db, 2, /complete_bankid_verification/);
      const collector = signInApp(collecting.database, { clock: server.clock, options: { bankId: server.bankId } });
      server.clock.advance(BANKID_PACE_MS);
      const late = collectVerification(collector, first.session, order.orderId);
      await collecting.gate.reached;
      await deleteIdentity(app, first.person.id);
      collecting.gate.open();
      expect(await jsonOf(await late, 422)).toMatchObject({ code: "verification-failed", pointer: "/orderId" });
      await collecting.pool.end();
      const second = await bankIdSigned();
      const starting = appPoolHolding(db, 2, /open_bankid_verification/);
      const starter = signInApp(starting.database, { clock: server.clock, options: { bankId: server.bankId } });
      const start = startVerification(starter, second.session, "updateMe", { firstName: "Alva", lastName: "Borta" });
      await starting.gate.reached;
      await deleteIdentity(app, second.person.id);
      starting.gate.open();
      expect(await jsonOf(await start, 401)).toMatchObject({ code: "authentication-required" });
      expect((await superuser.query("SELECT 1 FROM access.bankid_orders WHERE identity_id = $1", [second.person.id])).rowCount).toBe(0);
      await starting.pool.end();
    });

    it("changes the first and the last name at once, with an order for exactly the two, and not with an order for others", async () => {
      const { person, number, session } = await bankIdSigned();
      const names = async (): Promise<unknown> => (await superuser.query("SELECT name, first_name, last_name FROM access.identities WHERE id = $1", [person.id])).rows[0];
      const others = await verifiedOrder(server, server.bankId, session, number, "updateMe", { firstName: "Alva", lastName: "Sten" });
      const refused = await profile.updateMe(server, session, { firstName: "Alva Sten", lastName: "Kilvant", verification: { bankIdOrderId: others.orderId } });
      expect(await jsonOf(refused, 422)).toEqual(FAILED);
      expect(await names()).toEqual({ name: "Alva Berg", first_name: null, last_name: null });
      // The same whole name split another way is another change too.
      const split = await verifiedOrder(server, server.bankId, session, number, "updateMe", { firstName: "Alva Sten", lastName: "Kilvant" });
      const moved = await profile.updateMe(server, session, { firstName: "Alva", lastName: "Sten Kilvant", verification: { bankIdOrderId: split.orderId } });
      expect(await jsonOf(moved, 422)).toEqual(FAILED);
      const right = await verifiedOrder(server, server.bankId, session, number, "updateMe", { firstName: "Alva", lastName: "Sten Kilvant" });
      const changed = await profile.updateMe(server, session, { firstName: "Alva", lastName: "Sten Kilvant", verification: { bankIdOrderId: right.orderId } });
      expect(await jsonOf(changed)).toMatchObject({ user: { name: "Alva Sten Kilvant", firstName: "Alva", lastName: "Sten Kilvant" } });
      expect(await names()).toEqual({ name: "Alva Sten Kilvant", first_name: "Alva", last_name: "Sten Kilvant" });
    });

    it("refuses a change that does not fit its operation's body with 400 at /change, and calls no provider", async () => {
      const { session } = await bankIdSigned();
      const orders = await ordersNow();
      const unknown = await jsonOf<ProblemBody>(await startVerification(server, session, "deleteMe", { confirmation: true, firstName: "Alva" }), 400);
      expect(unknown).toMatchObject({
        code: "invalid-request",
        errors: [{ code: "unknown-field", pointer: "/change/firstName", detail: "Fältet /change/firstName hör inte till den här åtgärden." }],
      });
      // One name without the other is no change of updateMe's, and the whole name is no field of any change.
      const half = await jsonOf<ProblemBody>(await startVerification(server, session, "updateMe", { firstName: "Alva" }), 400);
      expect(half).toMatchObject({ code: "invalid-request", errors: [{ code: "missing-field", pointer: "/change/lastName" }] });
      const whole = await jsonOf<ProblemBody>(await startVerification(server, session, "updateMe", { name: "Alva Fel" }), 400);
      expect(whole).toMatchObject({ code: "invalid-request", errors: [{ code: "unknown-field", pointer: "/change/name" }] });
      const missing = await jsonOf<ProblemBody>(await startVerification(server, session, "deleteMe", {}), 400);
      expect(missing).toMatchObject({ code: "invalid-request", errors: [{ code: "invalid-value", pointer: "/change/confirmation" }] });
      expect(await ordersNow()).toEqual(orders);
    });

    it("collects complete only when the provider's personnummer is the person's own: another one fails the order", async () => {
      const { person, session } = await bankIdSigned();
      const order = await started(session, "updateMe", { firstName: "Alva", lastName: "Fel" });
      server.bankId.complete(order, await freeNumber(owner));
      server.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectVerification(server, session, order.orderId))).toEqual({ status: "failed" });
      expect(await jsonOf(await profile.updateMe(server, session, { firstName: "Alva", lastName: "Fel", verification: { bankIdOrderId: order.orderId } }), 422)).toEqual(FAILED);
      expect((await superuser.query<{ name: string }>("SELECT name FROM access.identities WHERE id = $1", [person.id])).rows).toEqual([{ name: "Alva Berg" }]);
    });

    it("refuses to collect an order that is unknown or another person's", async () => {
      const { session } = await bankIdSigned();
      const someone = await bankIdSigned();
      const theirs = await started(someone.session, "updateMe", { firstName: "Någon", lastName: "Annan" });
      const unknown: ProblemBody = {
        type: "about:blank",
        title: "Unprocessable Content",
        status: 422,
        detail: "Verifieringen misslyckades: BankID-ordern är okänd, använd, har gått ut eller hör till en annan person.",
        code: "verification-failed",
        pointer: "/orderId",
      };
      expect(await jsonOf(await collectVerification(server, session, theirs.orderId), 422)).toEqual(unknown);
      expect(await jsonOf(await collectVerification(server, session, "nfb_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"), 422)).toEqual(unknown);
    });

    it("the order for deleteMe passes the provider its userVisibleData text, and one for updateMe its text by the change", async () => {
      const { session } = await bankIdSigned();
      const deletion = await started(session, "deleteMe", { confirmation: true });
      expect(server.bankId.orderOf(deletion).start.userVisibleData).toBe(DELETION_TEXT);
      const name = await started(session, "updateMe", { firstName: "Alva", lastName: "Text" });
      expect(server.bankId.orderOf(name).start.userVisibleData).toBe("Godkänn ändring av namn på ditt NortFox ID");
      const mobile = await started(session, "updateMe", { mobile: "070-174 06 26" });
      expect(server.bankId.orderOf(mobile).start.userVisibleData).toBe("Godkänn ändring av mobilnummer på ditt NortFox ID");
      const removed = await started(session, "updateMe", { mobile: null });
      expect(server.bankId.orderOf(removed).start.userVisibleData).toBe("Godkänn borttagning av mobilnummer på ditt NortFox ID");
      const both = await started(session, "updateMe", { firstName: "Alva", lastName: "Text", mobile: null });
      expect(server.bankId.orderOf(both).start.userVisibleData).toBe("Godkänn ändring av ditt NortFox ID");
      const unlink = await started(session, "unlinkOidc", { provider: "google" });
      expect(server.bankId.orderOf(unlink).start.userVisibleData).toBe("Godkänn bortkoppling av ett kopplat konto från ditt NortFox ID");
    });

    it.each([
      ["updateMe with the e-mail address", "updateMe", { email: "alva.bankid@example.com" }, "/change/email"],
      ["updateMe with the e-mail address and the name", "updateMe", { email: "alva.bankid@example.com", firstName: "Alva", lastName: "Ny" }, "/change/email"],
      ["updateMe with the e-mail address and the mobile number", "updateMe", { email: "alva.bankid@example.com", mobile: "070-174 06 25" }, "/change/email"],
      ["updateMe with the e-mail address and the language", "updateMe", { email: "alva.bankid@example.com", language: "en" }, "/change/email"],
      ["enrolTotp", "enrolTotp", {}, "/operation"],
      ["updateTwoStep", "updateTwoStep", { twoStep: "every_login" }, "/operation"],
      ["createRecoveryCode", "createRecoveryCode", {}, "/operation"],
      ["linkOidc", "linkOidc", { provider: "test-idp", code: "a-code-of-the-provider", state: `nff_${"S".repeat(43)}` }, "/operation"],
    ] as const)("startBankIdVerification refuses %s with password-verification-required, starts no order and calls no provider", async (_id, operation, change, pointer) => {
      const { session } = await bankIdSigned();
      const orders = await ordersNow();
      expect(await jsonOf(await startVerification(server, session, operation, change), 422)).toEqual({
        type: "about:blank",
        title: "Unprocessable Content",
        status: 422,
        detail: "BankID får inte godkänna den här ändringen: en ändring som ger ut ett annat sätt att logga in kräver lösenordet.",
        code: "password-verification-required",
        pointer,
      });
      expect(await ordersNow()).toEqual(orders);
    });

    it("an updateMe with the e-mail address refuses a BankID order, also one complete for its name, and counts nothing", async () => {
      const { person, number, session } = await bankIdSigned();
      const right = await verifiedOrder(server, server.bankId, session, number, "updateMe", { firstName: "Alva", lastName: "Ny" });
      const before = await loginRows(person.id);
      const answer = await profile.updateMe(server, session, { firstName: "Alva", lastName: "Ny", email: "alva.ny.bankid@example.com", verification: { bankIdOrderId: right.orderId } });
      expect(await jsonOf(answer, 422)).toMatchObject({ code: "password-verification-required", pointer: "/verification" });
      expect(await loginRows(person.id)).toBe(before);
      expect(await countersOf(person.id)).toEqual([]);
      // The same session may give the password for it.
      expect((await profile.updateMe(server, session, { email: "alva.ny.bankid@example.com", ...verification(person.password) })).status).toBe(200);
    });

    // These four take the password alone: their schema offers no BankID order, so the body is refused before any check (docs/api.md, A BankID verification).
    it.each([
      ["enrolTotp", (session: string, body: object) => profile.enrolTotp(server, session, body)],
      ["updateTwoStep", (session: string, body: object) => profile.updateTwoStep(server, session, { twoStep: "every_login", ...body })],
      ["createRecoveryCode", (session: string, body: object) => profile.createRecoveryCode(server, session, body)],
      ["linkOidc", (session: string, body: object) => linkOidcWith(server, session, "test-idp", { code: "a-code-of-the-provider", state: `nff_${"S".repeat(43)}`, ...body })],
    ] as const)("%s takes the password alone: a BankID order, also a complete one, gets 400 invalid-request at /verification, and nothing is used, counted or changed", async (_id, call) => {
      const { person, number, session } = await bankIdSigned();
      const right = await verifiedOrder(server, server.bankId, session, number, "updateMe", { firstName: "Alva", lastName: "Ny" });
      const before = await loginRows(person.id);
      const problem = await jsonOf<{ code: string; errors: readonly { code: string; pointer: string }[] }>(await call(session, { verification: { bankIdOrderId: right.orderId } }), 400);
      expect(problem.code).toBe("invalid-request");
      expect(problem.errors.map((each) => `${each.code} ${each.pointer}`).sort()).toEqual(["missing-field /verification/password", "unknown-field /verification/bankIdOrderId"]);
      expect(await loginRows(person.id)).toBe(before);
      expect(await countersOf(person.id)).toEqual([]);
      // The order still works for its own change.
      expect((await profile.updateMe(server, session, { firstName: "Alva", lastName: "Ny", verification: { bankIdOrderId: right.orderId } })).status).toBe(200);
    });

    it("startBankIdVerification refuses a session from a password sign-in with bankid-login-required and calls no provider, the change refuses a BankID order there too, and every session may give the password", async () => {
      const { person, number, session: bankIdSession } = await bankIdSigned();
      server.clock.advance(MINUTE);
      const byEmail = (await signIn(server, person)).session;
      const orders = await ordersNow();
      expect(await jsonOf(await startVerification(server, byEmail, "updateMe", { firstName: "Alva", lastName: "Lösen" }), 422)).toEqual(LOGIN_REQUIRED);
      expect(await ordersNow()).toEqual(orders);
      // An order complete for the change, from the person's BankID session, does not count in a session from another sign-in.
      const order = await verifiedOrder(server, server.bankId, bankIdSession, number, "updateMe", { firstName: "Alva", lastName: "Lösen" });
      const before = await loginRows(person.id);
      expect(await jsonOf(await profile.updateMe(server, byEmail, { firstName: "Alva", lastName: "Lösen", verification: { bankIdOrderId: order.orderId } }), 422)).toEqual({
        ...LOGIN_REQUIRED,
        pointer: "/verification",
      });
      expect(await loginRows(person.id)).toBe(before);
      expect(await countersOf(person.id)).toEqual([]);
      // The password works in either session.
      expect((await profile.updateMe(server, byEmail, { firstName: "Alva", lastName: "Lösen", ...verification(person.password) })).status).toBe(200);
      expect((await profile.updateMe(server, bankIdSession, { firstName: "Alva", lastName: "Bankid", ...verification(person.password) })).status).toBe(200);
    });

    it("startBankIdVerification refuses a session from an OIDC sign-in with bankid-login-required and calls no provider, and the change refuses a BankID order there too", async () => {
      const { person, number, session: bankIdSession } = await bankIdSigned();
      server.clock.advance(MINUTE);
      const byPassword = (await signIn(server, person)).session;
      const account = idp.addAccount("test-idp", { id: `account-${randomUUID()}` }).id;
      await linkAccount(server, idp, byPassword, "test-idp", account, person.password);
      const byOidc = await oidcSession(server, idp, "test-idp", account);
      expect(await jsonOf(await getAs(server, byOidc, "/v1/session"))).toMatchObject({ method: "oidc" });
      const orders = await ordersNow();
      expect(await jsonOf(await startVerification(server, byOidc, "updateMe", { firstName: "Alva", lastName: "Oidc" }), 422)).toEqual(LOGIN_REQUIRED);
      expect(await ordersNow()).toEqual(orders);
      // An order complete for the change, from the person's BankID session, does not count in a session from an OIDC sign-in.
      const order = await verifiedOrder(server, server.bankId, bankIdSession, number, "updateMe", { firstName: "Alva", lastName: "Oidc" });
      const before = await loginRows(person.id);
      expect(await jsonOf(await profile.updateMe(server, byOidc, { firstName: "Alva", lastName: "Oidc", verification: { bankIdOrderId: order.orderId } }), 422)).toEqual({
        ...LOGIN_REQUIRED,
        pointer: "/verification",
      });
      expect(await loginRows(person.id)).toBe(before);
      expect(await countersOf(person.id)).toEqual([]);
      // The password works there.
      expect((await profile.updateMe(server, byOidc, { firstName: "Alva", lastName: "Oidc", ...verification(person.password) })).status).toBe(200);
    });

    it("startBankIdVerification refuses a session from a sign-in by the personnummer and its password too", async () => {
      const { person } = await bankIdSigned();
      server.clock.advance(MINUTE);
      const challenge = await challengeOf(await passwordStep(server, await numberOf(person.id), person.password));
      const session = sessionCookieOf(await totpStep(server, challenge, codeOf(person, server.clock.now())));
      expect(await jsonOf(await getAs(server, session, "/v1/session"))).toMatchObject({ method: "password-personnummer" });
      expect(await jsonOf(await startVerification(server, session, "deleteMe", { confirmation: true }), 422)).toEqual(LOGIN_REQUIRED);
    });

    it("startBankIdVerification refuses an identity without a personnummer, and calls no provider", async () => {
      const { person, session } = await bankIdSigned();
      // A state that the database refuses to make: the personnummer taken from an active identity, with the triggers off.
      await superuser.query("BEGIN");
      await superuser.query("SET LOCAL session_replication_role = replica");
      await superuser.query("UPDATE access.identities SET personal_identity_number = NULL, bankid_enabled_at = NULL WHERE id = $1", [person.id]);
      await superuser.query("COMMIT");
      const orders = await ordersNow();
      expect(await jsonOf(await startVerification(server, session, "updateMe", { firstName: "Alva", lastName: "Utan" }), 422)).toEqual(LOGIN_REQUIRED);
      expect(await ordersNow()).toEqual(orders);
    });

    it("a check after the deletion of the identity committed gets 401, and counts nothing", async () => {
      const { person, number, session } = await bankIdSigned();
      const order = await verifiedOrder(server, server.bankId, session, number, "updateMe", { firstName: "Alva", lastName: "Sen" });
      const holding = appPoolHolding(db, 2, /FOR KEY SHARE/);
      const racing = signInApp(holding.database, { clock: server.clock, options: { bankId: server.bankId } });
      const late = profile.updateMe(racing, session, { firstName: "Alva", lastName: "Sen", verification: { bankIdOrderId: order.orderId } });
      await holding.gate.reached;
      await deleteIdentity(app, person.id);
      holding.gate.open();
      expect(await jsonOf(await late, 401)).toMatchObject({ code: "authentication-required" });
      expect(await countersOf(person.id)).toEqual([]);
      await holding.pool.end();
    });

    it("a change verified by BankID whose session the person's own changePassword ended meanwhile gets 401, and changes nothing", async () => {
      const { person, number, session } = await bankIdSigned();
      server.clock.advance(MINUTE);
      const byPassword = (await signIn(server, person)).session;
      const order = await verifiedOrder(server, server.bankId, session, number, "updateMe", { firstName: "Alva", lastName: "Utloggad" });
      const holding = appPoolHolding(db, 2, /FOR NO KEY UPDATE/);
      const racing = signInApp(holding.database, { clock: server.clock, options: { bankId: server.bankId } });
      const late = profile.updateMe(racing, session, { firstName: "Alva", lastName: "Utloggad", verification: { bankIdOrderId: order.orderId } });
      await holding.gate.reached;
      expect((await profile.changePassword(server, byPassword, { oldPassword: person.password, newPassword: "lösenordet-under-ändringen" })).status).toBe(204);
      holding.gate.open();
      expect(await jsonOf(await late, 401)).toMatchObject({ code: "authentication-required" });
      expect((await superuser.query<{ name: string }>("SELECT name FROM access.identities WHERE id = $1", [person.id])).rows).toEqual([{ name: "Alva Berg" }]);
      expect((await superuser.query("SELECT 1 FROM access.bankid_orders WHERE token_hash = $1 AND used_at IS NULL", [tokenHash(order.orderId)])).rowCount).toBe(1);
      await holding.pool.end();
    });

    /** The SHA-256 of a change's canonical JSON, as an order keeps it. */
    function changeHash(change: Readonly<Record<string, unknown>>): Buffer {
      return createHash("sha256").update(canonicalJson(change)).digest();
    }

    /** Uses the person's order for `operation` and `change` as a parallel call of theirs in the same session would, in a transaction of its own. */
    async function useOrder(person: string, session: string, orderId: string, operation: string, change: Readonly<Record<string, unknown>>): Promise<void> {
      const used = await inTransaction(app, { actor: person, kind: "user", channel: "rest" }, () =>
        app.query<{ used: boolean }>("SELECT access.use_bankid_verification($1, $2, $3, $4, $5) AS used", [
          tokenHash(orderId),
          tokenHash(session),
          operation,
          changeHash(change),
          server.clock.now(),
        ]),
      );
      expect(used.rows).toEqual([{ used: true }]);
    }

    /** Uses the person's order for deleteMe as a parallel call of theirs would, in a transaction of its own. */
    function useDeletionOrder(person: string, session: string, orderId: string): Promise<void> {
      return useOrder(person, session, orderId, "deleteMe", { confirmation: true });
    }

    it("updateMe by BankID: an order used by a parallel call between the check and the run refuses the run, and changes nothing", async () => {
      const { person, number, session } = await bankIdSigned();
      const order = await verifiedOrder(server, server.bankId, session, number, "updateMe", { firstName: "Alva", lastName: "Hann Inte" });
      const holding = appPoolHolding(db, 2, /FOR NO KEY UPDATE/);
      const racing = signInApp(holding.database, { clock: server.clock, options: { bankId: server.bankId } });
      const late = profile.updateMe(racing, session, { firstName: "Alva", lastName: "Hann Inte", verification: { bankIdOrderId: order.orderId } });
      await holding.gate.reached;
      await useOrder(person.id, session, order.orderId, "updateMe", { firstName: "Alva", lastName: "Hann Inte" });
      holding.gate.open();
      expect(await jsonOf(await late, 422)).toEqual(FAILED);
      expect((await superuser.query<{ name: string }>("SELECT name FROM access.identities WHERE id = $1", [person.id])).rows).toEqual([{ name: "Alva Berg" }]);
      await holding.pool.end();
    });

    it("unlinkOidc by BankID: an order used by a parallel call between the check and the run refuses the run, and unlinks nothing", async () => {
      const { person, number, session } = await bankIdSigned();
      await linkAccount(server, idp, session, "test-idp", idp.addAccount("test-idp", { id: `account-${randomUUID()}` }).id, person.password);
      const order = await verifiedOrder(server, server.bankId, session, number, "unlinkOidc", { provider: "test-idp" });
      const holding = appPoolHolding(db, 2, /FOR NO KEY UPDATE/);
      const racing = signInApp(holding.database, { clock: server.clock, options: { bankId: server.bankId, oidc: idp.providers() } });
      const late = unlinkOidcWith(racing, session, "test-idp", { verification: { bankIdOrderId: order.orderId } });
      await holding.gate.reached;
      await useOrder(person.id, session, order.orderId, "unlinkOidc", { provider: "test-idp" });
      holding.gate.open();
      expect(await jsonOf(await late, 422)).toEqual(FAILED);
      expect((await superuser.query("SELECT 1 FROM access.oidc_links WHERE identity_id = $1", [person.id])).rowCount).toBe(1);
      await holding.pool.end();
    });

    it("deleteMe by BankID leaves each company while the order still counts, then deletes the identity", async () => {
      const { person, number, session } = await bankIdSigned();
      const { token } = await invite(server, company.session, person.email, "Alva Bankid");
      expect((await acceptAs(server, person, token)).status).toBe(200);
      const order = await verifiedOrder(server, server.bankId, session, number, "deleteMe", { confirmation: true });
      expect((await profile.deleteMe(server, session, { confirmation: true, verification: { bankIdOrderId: order.orderId } })).status).toBe(204);
      expect((await superuser.query("SELECT 1 FROM access.memberships WHERE live_user_id = $1 AND status = 'active'", [person.id])).rowCount).toBe(0);
      expect((await superuser.query<{ status: string }>("SELECT status FROM access.identities WHERE id = $1", [person.id])).rows).toEqual([{ status: "deleted" }]);
    });

    it("deleteMe by BankID: an order used by a parallel call before a leave refuses the leave, and the company stays", async () => {
      const { person, number, session } = await bankIdSigned();
      const { token } = await invite(server, company.session, person.email, "Alva Bankid");
      expect((await acceptAs(server, person, token)).status).toBe(200);
      const order = await verifiedOrder(server, server.bankId, session, number, "deleteMe", { confirmation: true });
      const holding = appPoolHolding(db, 2, /active_membership\(\$1::uuid, true\)/);
      const racing = signInApp(holding.database, { clock: server.clock, options: { bankId: server.bankId } });
      const late = profile.deleteMe(racing, session, { confirmation: true, verification: { bankIdOrderId: order.orderId } });
      await holding.gate.reached;
      await useDeletionOrder(person.id, session, order.orderId);
      holding.gate.open();
      expect(await jsonOf(await late, 422)).toEqual(FAILED);
      const live = await superuser.query<{ status: string }>("SELECT status FROM access.memberships WHERE live_user_id = $1", [person.id]);
      expect(live.rows).toEqual([{ status: "active" }]);
      await holding.pool.end();
      // The person leaves the company again, so the identity can be deleted after the test.
      expect((await writeAs(server, session, "POST", `/v1/me/companies/${company.id}/leave`, undefined)).status).toBe(204);
    });

    it("deleteMe by BankID: an order used by a parallel call between the leaves and the run refuses the run, and the identity stays", async () => {
      const { person, number, session } = await bankIdSigned();
      const order = await verifiedOrder(server, server.bankId, session, number, "deleteMe", { confirmation: true });
      const holding = appPoolHolding(db, 2, /status = 'active' FOR UPDATE/);
      const racing = signInApp(holding.database, { clock: server.clock, options: { bankId: server.bankId } });
      const late = profile.deleteMe(racing, session, { confirmation: true, verification: { bankIdOrderId: order.orderId } });
      await holding.gate.reached;
      await useDeletionOrder(person.id, session, order.orderId);
      holding.gate.open();
      expect(await jsonOf(await late, 422)).toEqual(FAILED);
      expect((await superuser.query<{ status: string }>("SELECT status FROM access.identities WHERE id = $1", [person.id])).rows).toEqual([{ status: "active" }]);
      await holding.pool.end();
    });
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
      // rotateClientSecret is refused a token before it reads its arguments.
      clientOf: () => Promise.resolve("nfg_Refused1"),
      consentOf: () => Promise.reject(new Error("No operation that changes login data takes a consent.")),
      emailCodeOf: (person) => openEmailChange(server, company.session, person.password, "alva.ny@example.com"),
      totpCodeOf: async (person) => codeAt(server, await enrolNewTotp(server, company.session, person.password)),
      resetToken: () => Promise.reject(new Error("No operation that changes login data takes a password reset link.")),
      recoveryCode: () => Promise.reject(new Error("No operation that changes login data takes a recovery code.")),
      bankIdLogin: () => Promise.reject(new Error("No operation that changes login data takes a BankID login order.")),
      bankIdFirstLogin: () => Promise.reject(new Error("No operation that changes login data takes the first BankID login's order.")),
      bankIdSessionOf: (person) => ownerBankIdSession(person),
      bankIdVerificationOf: async (person, operation, change) => {
        const session = await ownerBankIdSession(person);
        return (await verifiedOrder(server, server.bankId, session, await numberOf(person.id), operation, change)).orderId;
      },
      oidcLogin: () => Promise.reject(new Error("No operation that changes login data takes an OIDC sign-in.")),
      oidcLinkOf: (person) => oidcLinkOf(server, idp, person, company.session),
      oidcLinkedOf: async (person) => {
        // One account of a provider per person: the earlier one goes first.
        await superuser.query("DELETE FROM access.oidc_links WHERE identity_id = $1", [person.id]);
        return oidcLinkedOf(server, idp, person);
      },
    };

    /** A session of the company's owner from a BankID login: the owner gets a personnummer of the fixture list and BankID on, the first time. */
    async function ownerBankIdSession(person: TestIdentity): Promise<string> {
      if ((await numberOf(person.id)) === "") {
        await giveNumber(owner, person.id);
        await turnOnBankId(owner, person.id);
      }
      return bankIdSignIn(server, server.bankId, { ...person, personalIdentityNumber: await numberOf(person.id) });
    }

    /**
     * T12's seventeen operations that need a browser session, though they do
     * not serve it: those that change login data, and four that tell of the
     * person's other companies or start a new way in; slice 2e's two that
     * answer with a client's secret; and slice 2f's cancel of a BankID
     * verification.
     */
    const SESSION_ONLY = ["createApiToken", "listRecentCompanies", "listMyActivity", "startOidcLink", ...LOGIN_DATA_OPERATIONS, "createClient", "rotateClientSecret", "cancelBankIdVerification"];

    it("covers the registry's twenty operations that need a browser session", () => {
      expect([...SESSION_ONLY].sort()).toEqual(
        REGISTRY.filter((operation) => operation["x-nortfox"].session === "only")
          .map((operation) => operation.operationId)
          .sort(),
      );
      expect(SESSION_ONLY).toHaveLength(20);
    });

    it.each(SESSION_ONLY.map((id) => [id] as const))("%s refuses an API token with every scope, and an MCP token with every scope, with session-required, and changes nothing", async (id) => {
      const operation = REGISTRY.find((each) => each.operationId === id);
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
