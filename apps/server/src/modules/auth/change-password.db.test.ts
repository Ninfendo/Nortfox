// SPDX-License-Identifier: AGPL-3.0-only

// I2's changePassword half (issue 12, The login identity 3) and open point
// 19: changePassword takes the old password as its verification, and a new
// one of 12 to 1024 characters, which the server keeps only as an Argon2id
// hash. A new password of 11 characters is refused, and one of 12 is
// taken. The change ends the person's other sessions, and keeps the one
// that made it. A repeat of the request with its idempotency key gives the
// first answer again, though the old password works no more. Kontoaktivitet
// records the change. The people are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, appPoolHolding, problemIn, untilAtGate, type AppPool } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { DELETE_IDENTITY } from "../../../test/identities.ts";
import { profile } from "../../../test/profile.ts";
import {
  CODE_FAILED,
  MINUTE,
  PASSWORD_FAILED,
  addSignInIdentity,
  challengeOf,
  codeOf,
  expectNoSecretsAtRestFromSignInApps,
  expectNoTokensFromSignInApps,
  getAs,
  jsonOf,
  passwordStep,
  passwordsWith,
  setCookiesOf,
  signIn,
  signInApp,
  signInFailed,
  testClock,
  totpStep,
  writeAs,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";

describe("changePassword", () => {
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

  async function signedIn(): Promise<{ readonly person: TestIdentity; readonly session: string }> {
    const person = await addSignInIdentity(owner);
    people.push(person);
    server.clock.advance(MINUTE);
    return { person, session: (await signIn(server, person)).session };
  }

  async function hashOf(person: string): Promise<string | undefined> {
    return (await superuser.query<{ password_hash: string }>("SELECT password_hash FROM access.password_credentials WHERE identity_id = $1", [person])).rows[0]?.password_hash;
  }

  it("refuses 11 characters and takes 12", async () => {
    const { person, session } = await signedIn();
    const before = await hashOf(person.id);
    const short = await profile.changePassword(server, session, { oldPassword: person.password, newPassword: "elva-tecken" });
    expect(await jsonOf(short, 400)).toMatchObject({
      code: "invalid-request",
      errors: [{ code: "too-short", pointer: "/newPassword", data: { minimum: 12 } }],
    });
    expect(await hashOf(person.id)).toBe(before);
    expect((await profile.changePassword(server, session, { oldPassword: person.password, newPassword: "tolv-tecken!" })).status).toBe(204);
    const after = await hashOf(person.id);
    expect(after).not.toBe(before);
    expect(after).toMatch(/^\$argon2id\$v=19\$m=\d+,t=\d+,p=\d+\$/);
    // The new password signs in, and the old one no longer does.
    server.clock.advance(MINUTE);
    await challengeOf(await passwordStep(server, person.email, "tolv-tecken!"));
    expect((await passwordStep(server, person.email, person.password)).status).toBe(422);
    const events = await superuser.query<{ kind: string }>("SELECT kind FROM access.account_events WHERE identity_id = $1 AND kind = 'password-changed'", [person.id]);
    expect(events.rows).toEqual([{ kind: "password-changed" }]);
  });

  it("records the change in Kontoaktivitet with the address it came from", async () => {
    const { person, session } = await signedIn();
    const body = { oldPassword: person.password, newPassword: "lösenord-från-en-adress" };
    expect((await writeAs(server, session, "POST", "/v1/me/password", body, { ipAddress: "192.0.2.44" })).status).toBe(204);
    const events = await superuser.query<{ details: Record<string, unknown> }>("SELECT details FROM access.account_events WHERE identity_id = $1 AND kind = 'password-changed'", [person.id]);
    expect(events.rows).toEqual([{ details: { ipAddress: "192.0.2.44" } }]);
  });

  it("a deletion of the identity that comes while the change waits to start ends the change with 401, and the deletion erases the password", async () => {
    const { person, session } = await signedIn();
    const held = appPoolHolding(db, 4, /status = 'active' FOR NO KEY UPDATE/);
    try {
      const holding = signInApp(held.database, { clock: server.clock });
      const running = profile.changePassword(holding, session, { oldPassword: person.password, newPassword: "aldrig-satt-lösenord" });
      await untilAtGate(held.gate, running);
      await owner.query(DELETE_IDENTITY, [person.id]);
      held.gate.open();
      expect(await jsonOf(await running, 401)).toMatchObject({ code: "authentication-required" });
      expect(await hashOf(person.id)).toBeUndefined();
    } finally {
      await held.pool.end();
    }
  });

  it("needs the old password, and a wrong one changes nothing", async () => {
    const { person, session } = await signedIn();
    const before = await hashOf(person.id);
    const wrong = await profile.changePassword(server, session, { oldPassword: "inte-det-gamla", newPassword: "ett-nytt-lösenord" });
    expect(await jsonOf(wrong, 422)).toMatchObject({ code: "verification-failed", pointer: "/oldPassword" });
    expect(await hashOf(person.id)).toBe(before);
  });

  it("ends the other sessions, and keeps the one that changed it", async () => {
    const { person, session } = await signedIn();
    server.clock.advance(MINUTE);
    const other = (await signIn(server, person)).session;
    expect((await profile.changePassword(server, session, { oldPassword: person.password, newPassword: "ett-annat-nytt-lösenord" })).status).toBe(204);
    expect((await getAs(server, other, "/v1/session")).status).toBe(401);
    expect((await getAs(server, session, "/v1/session")).status).toBe(200);
    const ended = await superuser.query<{ end_reason: string }>("SELECT end_reason FROM access.sessions WHERE identity_id = $1 AND ended_at IS NOT NULL", [person.id]);
    expect(ended.rows).toEqual([{ end_reason: "credentials-changed" }]);
  });

  it("gives the first answer again to a repeat with its key, though the old password works no more", async () => {
    const { person, session } = await signedIn();
    const body = { oldPassword: person.password, newPassword: "lösenordet-som-gäller" };
    expect((await profile.changePassword(server, session, body, "change-it-once")).status).toBe(204);
    const hash = await hashOf(person.id);
    expect((await profile.changePassword(server, session, body, "change-it-once")).status).toBe(204);
    expect(await hashOf(person.id)).toBe(hash);
    // The repeat checked no password, so it counted no failure.
    const counted = await superuser.query("SELECT 1 FROM access.attempt_counters WHERE subject = $1", [person.id]);
    expect(counted.rowCount).toBe(0);
  });

  it("a login challenge that the old password opened gets sign-in-failed after the change, and gives no session", async () => {
    const { person, session } = await signedIn();
    const challenge = await challengeOf(await passwordStep(server, person.email, person.password));
    expect((await profile.changePassword(server, session, { oldPassword: person.password, newPassword: "lösenordet-efter-steget" })).status).toBe(204);
    // A code of a later step than the sign-in's, inside the challenge's 20 minutes.
    server.clock.advance(MINUTE);
    const answer = await totpStep(server, challenge, codeOf(person, server.clock.now()));
    expect(answer.status).toBe(422);
    expect(await problemIn(answer)).toEqual(signInFailed(CODE_FAILED));
    expect(setCookiesOf(answer)).toEqual({});
    const live = await superuser.query("SELECT 1 FROM access.sessions WHERE identity_id = $1 AND ended_at IS NULL", [person.id]);
    expect(live.rowCount).toBe(1);
    const challenges = await superuser.query("SELECT 1 FROM access.login_challenges WHERE identity_id = $1", [person.id]);
    expect(challenges.rowCount).toBe(0);
  });

  it("a password step that checked the old password while the change ran opens no session and no challenge after it", async () => {
    for (const device of [true, false]) {
      const { person, session } = await signedIn();
      let browser = {};
      if (device) {
        server.clock.advance(MINUTE);
        browser = { cookies: { device: (await signIn(server, person)).device } };
      }
      const newPassword = `lösenordet-under-steget-${String(device)}`;
      const racing = signInApp(pool.database, {
        clock: server.clock,
        passwords: passwordsWith(async () => {
          expect((await profile.changePassword(server, session, { oldPassword: person.password, newPassword })).status).toBe(204);
        }),
      });
      const answer = await passwordStep(racing, person.email, person.password, browser);
      expect(answer.status, `with a known device: ${String(device)}`).toBe(422);
      expect(await problemIn(answer)).toEqual(signInFailed(PASSWORD_FAILED));
      expect(setCookiesOf(answer)).toEqual({});
      // Only the session that made the change lives, and no challenge waits.
      const live = await superuser.query("SELECT 1 FROM access.sessions WHERE identity_id = $1 AND ended_at IS NULL", [person.id]);
      expect(live.rowCount).toBe(1);
      const challenges = await superuser.query("SELECT 1 FROM access.login_challenges WHERE identity_id = $1 AND used_at IS NULL", [person.id]);
      expect(challenges.rowCount).toBe(0);
      server.clock.advance(MINUTE);
      await challengeOf(await passwordStep(server, person.email, newPassword));
    }
  });

  it("a change whose check ran while the person's own change ended its session gets 401, and changes nothing", async () => {
    const { person, session } = await signedIn();
    server.clock.advance(MINUTE);
    const other = (await signIn(server, person)).session;
    const theirs = "lösenordet-från-den-andra";
    const racing = signInApp(pool.database, {
      clock: server.clock,
      passwords: passwordsWith(async () => {
        expect((await profile.changePassword(server, session, { oldPassword: person.password, newPassword: "lösenordet-som-personen-valde" })).status).toBe(204);
      }),
    });
    expect(await jsonOf(await profile.changePassword(racing, other, { oldPassword: person.password, newPassword: theirs }), 401)).toMatchObject({ code: "authentication-required" });
    expect((await getAs(server, session, "/v1/session")).status).toBe(200);
    const changes = await superuser.query("SELECT 1 FROM access.account_events WHERE identity_id = $1 AND kind = 'password-changed'", [person.id]);
    expect(changes.rowCount).toBe(1);
    server.clock.advance(MINUTE);
    expect((await passwordStep(server, person.email, theirs)).status).toBe(422);
    await challengeOf(await passwordStep(server, person.email, "lösenordet-som-personen-valde"));
  });

  it("a change whose check verified a password that the same session's change replaced since gets verification-failed, and changes nothing", async () => {
    const { person, session } = await signedIn();
    const racing = signInApp(pool.database, {
      clock: server.clock,
      passwords: passwordsWith(async () => {
        expect((await profile.changePassword(server, session, { oldPassword: person.password, newPassword: "lösenordet-som-hann-före" })).status).toBe(204);
      }),
    });
    const late = await profile.updateTwoStep(racing, session, { twoStep: "every_login", verification: { password: person.password } });
    expect(await jsonOf(late, 422)).toMatchObject({ code: "verification-failed", pointer: "/verification" });
    const twoStep = await superuser.query<{ two_step: string }>("SELECT two_step FROM access.identities WHERE id = $1", [person.id]);
    expect(twoStep.rows).toEqual([{ two_step: "new_device_90_days" }]);
    expect((await getAs(server, session, "/v1/session")).status).toBe(200);
  });

  it("leaves no token in an answer or a report, and no password in clear in the database", async () => {
    expectNoTokensFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db, { passwords: people.map((person) => person.password) });
  });
});
