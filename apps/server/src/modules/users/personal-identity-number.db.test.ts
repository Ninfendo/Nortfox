// SPDX-License-Identifier: AGPL-3.0-only

// I9's middle line (issue 12, The login identity 5): adding a personnummer
// needs the password. A personnummer is added once and never changed, and it
// is unique across identities: addPersonalIdentityNumber refuses an identity
// that has one with personal-identity-number-set, and a personnummer that
// another identity has with personal-identity-number-taken, also when two
// identities add the same one at once, where only the database's unique
// index can tell (plan 2.21). Once added, the person signs in with it, and
// Kontoaktivitet records it. The personnummer are the fixture guard's test
// values, and the people are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { PERSONAL_IDENTITY_NUMBERS } from "../../../test/identities.ts";
import { profile } from "../../../test/profile.ts";
import {
  MINUTE,
  addSignInIdentity,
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

const [FIRST, SECOND_NUMBER, THIRD] = PERSONAL_IDENTITY_NUMBERS;

const TAKEN = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Another identity has this personnummer.",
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

  async function signedIn(): Promise<{ readonly person: TestIdentity; readonly session: string }> {
    const person = await addSignInIdentity(owner);
    people.push(person);
    server.clock.advance(MINUTE);
    return { person, session: (await signIn(server, person)).session };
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
      user: { id: person.id, name: "Alva Berg", email: person.email, language: "sv" },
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
        detail: "The identity has a personnummer already. It is added once, and never changed.",
        code: "personal-identity-number-set",
        pointer: "/personalIdentityNumber",
      });
    }
    expect(await numberOf(person.id)).toBe(SECOND_NUMBER);
  });

  it("refuses a personnummer that another identity has with personal-identity-number-taken", async () => {
    const holder = await addSignInIdentity(owner, { personalIdentityNumber: THIRD });
    people.push(holder);
    const { person, session } = await signedIn();
    expect(await jsonOf(await profile.addPersonalIdentityNumber(server, session, { personalIdentityNumber: THIRD, password: person.password }), 422)).toEqual(TAKEN);
    expect(await numberOf(person.id)).toBeNull();
    expect(await numberOf(holder.id)).toBe(THIRD);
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
  });

  it("leaves no token in an answer or a report, and no secret in clear in the database", async () => {
    expectNoTokensFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db, { passwords: people.map((person) => person.password) });
  });
});
