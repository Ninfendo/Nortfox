// SPDX-License-Identifier: AGPL-3.0-only

// U1 (slice 2d, the warning before the idle sign-out), the server's half.
// The web app counts from its own calls when the session ends for
// inactivity, so getSession and selectCompany give the idle time that the
// server counts for the session, `idleTimeout`: the membership's
// "Utloggning efter inaktivitet" in a company, 120 minutes in no company,
// and at most 120 after a BankID login. It holds from the answer's own
// request: with that many minutes and no other request, the session ends.
// And "Fortsätt" calls getSession alone, so a getSession keeps the session:
// at an unchanged idle time it changes the session's last request and
// nothing else in the whole database, no company's behandlingshistorik, no
// Kontoaktivitet, no idempotency key and no recent company.
// The server's clock is moved forwards.

import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool } from "../../../test/api.ts";
import { bankIdSignIn, freeNumber, turnOnBankId } from "../../../test/bankid.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { TestIdentityProvider } from "../../../test/identity-provider.ts";
import { aCompany, addMembership, type Company } from "../../../test/memberships.ts";
import { linkAccount, oidcSession } from "../../../test/oidc.ts";
import {
  MINUTE,
  SECOND,
  TEST_ORIGIN,
  addSignInIdentity,
  challengeOf,
  chooseCompany,
  codeOf,
  expectNoSecretsAtRestFromSignInApps,
  expectNoTokensFromSignInApps,
  getAs,
  jsonOf,
  passwordStep,
  setCookiesOf,
  signIn,
  signInApp,
  testClock,
  totpStep,
  writeAs,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { tokenHash } from "../../auth/tokens.ts";

/** The part of the session's answer that these tests read. */
interface SessionAnswer {
  readonly method: string;
  readonly idleTimeout: number;
  readonly company?: { readonly id: string };
}

describe("the session's idle time in its answers", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let company: Company;
  /** The test identity provider of the OIDC sign-ins. */
  let idp: TestIdentityProvider;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    idp = await TestIdentityProvider.start(TEST_ORIGIN);
    server = signInApp(pool.database, { clock: testClock(), options: { oidc: idp.providers() } });
    company = await aCompany(app, "Testbolaget Alfa AB");
  });

  afterAll(async () => {
    await idp.close();
    await pool.pool.end();
    await db.close();
  });

  /** A member of the company with `idle` minutes, signed in, whose session works in no company yet. */
  async function member(idle: number): Promise<{ person: TestIdentity; session: string }> {
    const person = await addSignInIdentity(owner);
    await addMembership(app, owner, company, { user: person.id, idle });
    const { session } = await signIn(server, person);
    return { person, session };
  }

  /** What getSession answers the session on `asked`, the server unless a test says otherwise. */
  async function read(session: string, asked: SignInApp = server): Promise<SessionAnswer> {
    return jsonOf<SessionAnswer>(await getAs(asked, session, "/v1/session"));
  }

  /** What selectCompany answers the session. */
  async function choose(session: string): Promise<SessionAnswer> {
    return jsonOf<SessionAnswer>(await chooseCompany(server, session, company.id));
  }

  /** The session's own change of its membership's idle time. */
  async function setIdle(session: string, idleTimeout: number): Promise<void> {
    await jsonOf(await writeAs(server, session, "PATCH", `/v1/me/companies/${company.id}`, { idleTimeout }));
  }

  /** Signs the person in by the password with their personnummer, each time that it is called. */
  function byPersonnummer(person: TestIdentity, personalIdentityNumber: string) {
    return async (): Promise<string> => {
      const challenge = await challengeOf(await passwordStep(server, personalIdentityNumber, person.password));
      return setCookiesOf(await totpStep(server, challenge, codeOf(person, server.clock.now())))["__Host-nortfox-session"]?.value ?? "";
    };
  }

  /** Links an account of the test identity provider to the person, and signs them in by OIDC with it, each time that it is called. */
  async function byOidc(person: TestIdentity): Promise<() => Promise<string>> {
    const account = idp.addAccount("test-idp", { id: `account-${randomUUID()}`, email: "alva.berg@example.org" }).id;
    const { session } = await signIn(server, person);
    await linkAccount(server, idp, session, "test-idp", account, person.password);
    return () => oidcSession(server, idp, "test-idp", account);
  }

  /** The status of getSession once `minutes` have passed with no request. */
  async function statusAfter(session: string, minutes: number): Promise<number> {
    server.clock.advance(minutes * MINUTE);
    return (await getAs(server, session, "/v1/session")).status;
  }

  describe("idleTimeout as the server counts it", () => {
    it("is 120 in no company, whatever the person's memberships say", async () => {
      const { session } = await member(15);
      expect((await read(session)).idleTimeout).toBe(120);
      expect(await statusAfter(session, 119)).toBe(200);
      expect(await statusAfter(session, 120)).toBe(401);
    });

    it.each([15, 30, 60, 120, 480])("is the membership's %i minutes in a company, in selectCompany's answer and in getSession's", async (idle) => {
      const { session } = await member(idle);
      expect(await choose(session)).toMatchObject({ idleTimeout: idle, company: { id: company.id } });
      expect(await read(session)).toMatchObject({ idleTimeout: idle, company: { id: company.id } });
    });

    it("is 15 in both answers after updateMyMembership set 15, and holds: the session lives at 14 idle minutes and ends at 15", async () => {
      const { session } = await member(480);
      expect((await choose(session)).idleTimeout).toBe(480);
      await setIdle(session, 15);
      expect((await read(session)).idleTimeout).toBe(15);
      expect((await choose(session)).idleTimeout).toBe(15);
      expect(await statusAfter(session, 14)).toBe(200);
      expect(await statusAfter(session, 15)).toBe(401);
    });

    it("is the higher one from the first getSession after another session of the person raised it", async () => {
      const { person, session: laptop } = await member(15);
      expect((await choose(laptop)).idleTimeout).toBe(15);
      server.clock.advance(MINUTE);
      const { session: phone } = await signIn(server, person);
      await choose(phone);
      await setIdle(phone, 480);
      expect((await read(laptop)).idleTimeout).toBe(480);
      expect(await statusAfter(laptop, 20)).toBe(200);
    });

    it("is the lower one that still counts, when a later request of the session was noted under it before the raise", async () => {
      const { person, session: laptop } = await member(15);
      await choose(laptop);
      server.clock.advance(2 * MINUTE);
      const { session: phone } = await signIn(server, person);
      await choose(phone);
      // Another process of the server, whose clock is a second ahead, notes a request of the laptop under 15 minutes.
      const ahead = signInApp(pool.database, { clock: testClock(new Date(server.clock.now().getTime() + SECOND)) });
      expect((await read(laptop, ahead)).idleTimeout).toBe(15);
      await setIdle(phone, 480);
      // The later sight stays, and its 15 minutes with it: a request at an earlier time raises nothing, and its answer does not say 480.
      expect((await read(laptop)).idleTimeout).toBe(15);
      const row = await owner.query<{ idle: number }>("SELECT idle_timeout_minutes AS idle FROM access.sessions WHERE token_hash = $1", [tokenHash(laptop)]);
      expect(row.rows).toEqual([{ idle: 15 }]);
      server.clock.advance(SECOND);
      expect((await read(laptop)).idleTimeout).toBe(480);
    });

    it.each([
      ["password-personnummer", byPersonnummer],
      ["oidc", byOidc],
    ])("is the membership's 480 for a session by %s too, in both answers, and holds: it lives at 479 idle minutes and ends at 480", async (method, way) => {
      const personalIdentityNumber = await freeNumber(owner);
      const person = await addSignInIdentity(owner, { personalIdentityNumber });
      await addMembership(app, owner, company, { user: person.id, idle: 480 });
      // Two sessions: one that is kept at 479 minutes and idle for 480 more is past the 12 hours of every session.
      const signInAgain = await way(person, personalIdentityNumber);
      const lives = await signInAgain();
      server.clock.advance(MINUTE);
      const ends = await signInAgain();
      for (const session of [lives, ends]) {
        expect(await choose(session)).toMatchObject({ method, idleTimeout: 480 });
        expect(await read(session)).toMatchObject({ method, idleTimeout: 480 });
      }
      expect(await statusAfter(lives, 479)).toBe(200);
      expect(await statusAfter(ends, 1)).toBe(401);
    });

    it("is at most 120 for a session from a BankID login: 120 with a membership of 480 and in no company, and the membership's own when that is lower", async () => {
      const personalIdentityNumber = await freeNumber(owner);
      const person = await addSignInIdentity(owner, { personalIdentityNumber });
      await turnOnBankId(owner, person.id);
      await addMembership(app, owner, company, { user: person.id, idle: 480 });
      const session = await bankIdSignIn(server, server.bankId, { ...person, personalIdentityNumber });
      expect((await read(session)).idleTimeout).toBe(120);
      expect((await choose(session)).idleTimeout).toBe(120);
      expect((await read(session)).idleTimeout).toBe(120);
      await setIdle(session, 60);
      expect((await read(session)).idleTimeout).toBe(60);
      expect((await choose(session)).idleTimeout).toBe(60);
      await setIdle(session, 480);
      expect((await read(session)).idleTimeout).toBe(120);
      expect(await statusAfter(session, 119)).toBe(200);
      expect(await statusAfter(session, 120)).toBe(401);
    });
  });

  describe("getSession keeps the session and, at an unchanged idle time, changes only its last request", () => {
    /** Every table of the install but the sessions, each with its rows as one hash, and the sessions with their last request apart. */
    async function everything(): Promise<{ readonly tables: Readonly<Record<string, string | null>>; readonly sessions: readonly unknown[]; readonly seen: ReadonlyMap<string, Date> }> {
      const names = await superuser.query<{ name: string }>(
        `SELECT format('%I.%I', n.nspname, c.relname) AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1`,
      );
      const tables: Record<string, string | null> = {};
      for (const { name } of names.rows) {
        if (name !== "access.sessions") {
          const hashed = await superuser.query<{ hash: string | null }>(`SELECT md5(string_agg(t::text, E'\\n' ORDER BY t::text)) AS hash FROM ${name} AS t`);
          tables[name] = hashed.rows[0]?.hash ?? null;
        }
      }
      const sessions = await superuser.query<{ id: string; last_seen_at: Date } & Record<string, unknown>>("SELECT * FROM access.sessions ORDER BY id");
      return {
        tables,
        sessions: sessions.rows.map((row) => ({ ...row, last_seen_at: undefined })),
        seen: new Map(sessions.rows.map((row) => [row.id, row.last_seen_at])),
      };
    }

    it("lives at 28 idle minutes under 15, kept by a getSession at 14, and the whole database but the session's last request is as before", async () => {
      const { session } = await member(15);
      await choose(session);
      const before = await everything();
      // Among them: the behandlingshistorik in its two parts, Kontoaktivitet, the idempotency keys and the recent companies.
      for (const table of ["audit.history", "access.events", "access.account_events", "access.idempotency_keys", "ledger.idempotency_keys", "access.recent_companies"]) {
        expect(Object.keys(before.tables), table).toContain(table);
      }
      server.clock.advance(14 * MINUTE);
      expect((await read(session)).idleTimeout).toBe(15);
      const after = await everything();
      expect(after.tables).toEqual(before.tables);
      expect(after.sessions).toEqual(before.sessions);
      const { rows } = await owner.query<{ id: string }>("SELECT id FROM access.sessions WHERE token_hash = $1", [tokenHash(session)]);
      const id = rows[0]?.id ?? "";
      expect([...after.seen].filter(([each, at]) => before.seen.get(each)?.getTime() !== at.getTime())).toEqual([[id, server.clock.now()]]);
      // 28 minutes after the choice, 14 after the getSession.
      expect(await statusAfter(session, 14)).toBe(200);
      expect(await statusAfter(session, 15)).toBe(401);
    });
  });

  it("leaves no token in an answer and no secret at rest", async () => {
    expectNoTokensFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
