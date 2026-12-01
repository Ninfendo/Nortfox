// SPDX-License-Identifier: AGPL-3.0-only

// The two-step setting (issue 12, The login identity 4 and 9; open points 15
// and 19): updateTwoStep changes how often a password sign-in asks for a
// TOTP code, on each new device and every 90 days (new_device_90_days), or
// at every sign-in (every_login). It needs a verification, and it ends the
// person's other sessions. From then on the sign-in follows the new
// setting: with every_login, a known device asks for the code again.
// Kontoaktivitet records the change. The people are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, problemIn, type AppPool } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { profile, verification } from "../../../test/profile.ts";
import {
  MINUTE,
  PASSWORD_FAILED,
  addSignInIdentity,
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
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";

describe("updateTwoStep", () => {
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

  async function twoStepOf(person: string): Promise<string | undefined> {
    return (await superuser.query<{ two_step: string }>("SELECT two_step FROM access.identities WHERE id = $1", [person])).rows[0]?.two_step;
  }

  it("needs a verification, and then sets the choice that the next sign-in follows", async () => {
    const person = await addSignInIdentity(owner);
    people.push(person);
    const browser = await signIn(server, person);
    // On the known device, a password alone signs in inside the 90 days.
    server.clock.advance(MINUTE);
    expect(await jsonOf(await passwordStep(server, person.email, person.password, { cookies: { device: browser.device } }))).toEqual({ outcome: "signed-in" });
    const without = await profile.updateTwoStep(server, browser.session, { twoStep: "every_login" });
    expect(await jsonOf(without, 400)).toMatchObject({ code: "invalid-request", errors: [{ code: "missing-field", pointer: "/verification" }] });
    const wrong = await profile.updateTwoStep(server, browser.session, { twoStep: "every_login", ...verification("inte-mitt-lösenord") });
    expect(await jsonOf(wrong, 422)).toMatchObject({ code: "verification-failed", pointer: "/verification" });
    expect(await twoStepOf(person.id)).toBe("new_device_90_days");
    const unknown = await profile.updateTwoStep(server, browser.session, { twoStep: "never", ...verification(person.password) });
    expect(await jsonOf(unknown, 400)).toMatchObject({ code: "invalid-request", errors: [{ code: "invalid-value", pointer: "/twoStep" }] });
    expect((await profile.updateTwoStep(server, browser.session, { twoStep: "every_login", ...verification(person.password) })).status).toBe(204);
    expect(await twoStepOf(person.id)).toBe("every_login");
    expect(await jsonOf(await getAs(server, browser.session, "/v1/me"))).toMatchObject({ twoStep: "every_login" });
    // The same known device now asks for the code.
    server.clock.advance(MINUTE);
    expect(await jsonOf(await passwordStep(server, person.email, person.password, { cookies: { device: browser.device } }))).toMatchObject({ outcome: "totp-required" });
    const events = await superuser.query<{ kind: string; details: Record<string, unknown> }>(
      "SELECT kind, details FROM access.account_events WHERE identity_id = $1 AND kind = 'two-step-changed'",
      [person.id],
    );
    expect(events.rows).toEqual([{ kind: "two-step-changed", details: { twoStep: "every_login" } }]);
  });

  it("ends the other sessions, and keeps the one that changed it", async () => {
    const person = await addSignInIdentity(owner, { twoStep: "every_login" });
    people.push(person);
    server.clock.advance(MINUTE);
    const { session } = await signIn(server, person);
    server.clock.advance(MINUTE);
    const other = (await signIn(server, person)).session;
    expect((await profile.updateTwoStep(server, session, { twoStep: "new_device_90_days", ...verification(person.password) })).status).toBe(204);
    expect((await getAs(server, other, "/v1/session")).status).toBe(401);
    expect((await getAs(server, session, "/v1/session")).status).toBe(200);
    const ended = await superuser.query<{ end_reason: string }>("SELECT end_reason FROM access.sessions WHERE identity_id = $1 AND ended_at IS NOT NULL", [person.id]);
    expect(ended.rows).toEqual([{ end_reason: "credentials-changed" }]);
  });

  it("a password step on a known device that checked the password while every_login was set opens no session after it", async () => {
    const person = await addSignInIdentity(owner);
    people.push(person);
    server.clock.advance(MINUTE);
    const browser = await signIn(server, person);
    const racing = signInApp(pool.database, {
      clock: server.clock,
      passwords: passwordsWith(async () => {
        expect((await profile.updateTwoStep(server, browser.session, { twoStep: "every_login", ...verification(person.password) })).status).toBe(204);
      }),
    });
    server.clock.advance(MINUTE);
    const answer = await passwordStep(racing, person.email, person.password, { cookies: { device: browser.device } });
    expect(answer.status).toBe(422);
    expect(await problemIn(answer)).toEqual(signInFailed(PASSWORD_FAILED));
    expect(setCookiesOf(answer)).toEqual({});
    const live = await superuser.query("SELECT 1 FROM access.sessions WHERE identity_id = $1 AND ended_at IS NULL", [person.id]);
    expect(live.rowCount).toBe(1);
    // The next step on the device asks for the code, as every_login does.
    expect(await jsonOf(await passwordStep(server, person.email, person.password, { cookies: { device: browser.device } }))).toMatchObject({ outcome: "totp-required" });
  });

  it("leaves no token in an answer or a report, and no password in clear in the database", async () => {
    expectNoTokensFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db, { passwords: people.map((person) => person.password) });
  });
});
