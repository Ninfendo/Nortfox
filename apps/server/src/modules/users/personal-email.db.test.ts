// SPDX-License-Identifier: AGPL-3.0-only

// I8 (issue 12, The login identity 8): a new personal e-mail address takes
// effect only with the code sent to it, and the code works for 20 minutes.
// updateMe with a new address keeps the change and sends the code to that
// address; the person's address stays as it was until confirmPersonalEmail
// takes the right code, once. updateMe does not tell whether another
// identity has the address: it answers as for a free one, and only the
// confirmation, after the right code, gives email-taken (plan 2.18). Five
// wrong codes end a change, and each wrong code counts in the identity's
// verification counter, so a person cannot guess the six digits across new
// changes either. With no mail set up for the install, a new address is
// refused with mail-not-configured, and nothing changes. After a change of
// install secret, a code is checked under the key of its change's key id,
// which an old key file gives. The people and the addresses are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_INSTALL_KEY, appPool, appPoolHolding, untilAtGate, type AppPool } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { openEmailChange, profile, verification } from "../../../test/profile.ts";
import {
  MINUTE,
  SECOND,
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
import { InstallKey } from "../../auth/install-key.ts";

/** The answer of a code that does not confirm a change: wrong, used, past its 20 minutes, or of no change. */
const CODE_FAILED = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Verifieringen misslyckades: koden är fel, eller så har den gått ut.",
  code: "verification-failed",
  pointer: "/code",
};

/** A code that is not `code`: its last digit moved on. */
function wrongCode(code: string): string {
  return `${code.slice(0, 5)}${String((Number(code.slice(5)) + 1) % 10)}`;
}

describe("a new personal e-mail address", () => {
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

  async function signedIn(target: SignInApp = server): Promise<{ readonly person: TestIdentity; readonly session: string }> {
    const person = await addSignInIdentity(owner);
    people.push(person);
    target.clock.advance(MINUTE);
    return { person, session: (await signIn(target, person)).session };
  }

  async function addressOf(person: string): Promise<string | undefined> {
    return (await superuser.query<{ email: string }>("SELECT email FROM access.identities WHERE id = $1", [person])).rows[0]?.email;
  }

  it("takes effect only with its code, which works once", async () => {
    const { person, session } = await signedIn();
    const answer = await jsonOf(await profile.updateMe(server, session, { email: "alva.ny@example.com", ...verification(person.password) }));
    expect(answer).toEqual({
      user: { id: person.id, number: expect.any(Number) as unknown, name: "Alva Berg", email: person.email, language: "sv" },
      twoStep: "new_device_90_days",
      emailChange: { email: "alva.ny@example.com", expiresAt: new Date(server.clock.now().getTime() + 20 * MINUTE).toISOString() },
    });
    // The code went to the new address alone, and the address waits for it.
    const mail = server.mail.lastTo("alva.ny@example.com");
    expect(mail.subject).toBe("Din verifieringskod för NortFox");
    expect(server.mail.to(person.email)).toEqual([]);
    const code = server.mail.emailCodeTo("alva.ny@example.com");
    expect(await addressOf(person.id)).toBe(person.email);
    expect(await jsonOf(await getAs(server, session, "/v1/me"))).toMatchObject({ user: { email: person.email } });
    // The database keeps the code only as its HMAC.
    const kept = await superuser.query<{ code_hmac: Buffer }>("SELECT code_hmac FROM access.email_changes WHERE identity_id = $1", [person.id]);
    expect(kept.rows).toHaveLength(1);
    expect(kept.rows[0]?.code_hmac.toString("hex")).not.toContain(Buffer.from(code, "ascii").toString("hex"));

    expect(await jsonOf(await profile.confirmPersonalEmail(server, session, wrongCode(code)), 422)).toEqual(CODE_FAILED);
    expect(await addressOf(person.id)).toBe(person.email);
    const confirmed = await jsonOf(await profile.confirmPersonalEmail(server, session, code));
    expect(confirmed).toEqual({ user: { id: person.id, number: expect.any(Number) as unknown, name: "Alva Berg", email: "alva.ny@example.com", language: "sv" }, twoStep: "new_device_90_days" });
    expect(await addressOf(person.id)).toBe("alva.ny@example.com");
    // The code works once.
    expect(await jsonOf(await profile.confirmPersonalEmail(server, session, code), 422)).toEqual(CODE_FAILED);
    // The person signs in with the new address, and no longer with the old one.
    server.clock.advance(MINUTE);
    await challengeOf(await passwordStep(server, "Alva.Ny@example.com", person.password));
    expect((await passwordStep(server, person.email, person.password)).status).toBe(422);
    const events = await superuser.query<{ kind: string }>("SELECT kind FROM access.account_events WHERE identity_id = $1 AND kind = 'email-changed'", [person.id]);
    expect(events.rows).toEqual([{ kind: "email-changed" }]);
  });

  it("the code is refused after 20 minutes", async () => {
    const { person, session } = await signedIn();
    const late = await openEmailChange(server, session, person.password, "bodil.sen@example.com");
    server.clock.advance(20 * MINUTE);
    expect(await jsonOf(await profile.confirmPersonalEmail(server, session, late), 422)).toEqual(CODE_FAILED);
    expect(await addressOf(person.id)).toBe(person.email);
    // Inside the 20 minutes a new change's code works.
    const inTime = await openEmailChange(server, session, person.password, "bodil.sen@example.com");
    server.clock.advance(20 * MINUTE - SECOND);
    expect((await profile.confirmPersonalEmail(server, session, inTime)).status).toBe(200);
    expect(await addressOf(person.id)).toBe("bodil.sen@example.com");
  });

  it("five wrong codes end the change", async () => {
    const { person, session } = await signedIn();
    const code = await openEmailChange(server, session, person.password, "cecilia.fem@example.com");
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      // Each wrong code counts in the verification counter too, whose delays the clock waits out.
      server.clock.advance(MINUTE);
      expect(await jsonOf(await profile.confirmPersonalEmail(server, session, wrongCode(code)), 422)).toEqual(CODE_FAILED);
    }
    server.clock.advance(MINUTE);
    expect(await jsonOf(await profile.confirmPersonalEmail(server, session, code), 422)).toEqual(CODE_FAILED);
    expect(await addressOf(person.id)).toBe(person.email);
  });

  it("a new change takes the place of the old one, whose code then works no more", async () => {
    const { person, session } = await signedIn();
    const first = await openEmailChange(server, session, person.password, "cecilia.forsta@example.com");
    const second = await openEmailChange(server, session, person.password, "cecilia.andra@example.com");
    if (first !== second) {
      expect(await jsonOf(await profile.confirmPersonalEmail(server, session, first), 422)).toEqual(CODE_FAILED);
    }
    expect((await profile.confirmPersonalEmail(server, session, second)).status).toBe(200);
    expect(await addressOf(person.id)).toBe("cecilia.andra@example.com");
  });

  it("confirms nothing when a new change took the place of the one whose code was checked, before its use", async () => {
    const { person, session } = await signedIn();
    const code = await openEmailChange(server, session, person.password, "gustav.forst@example.com");
    const held = appPoolHolding(db, 4, /status = 'active' FOR NO KEY UPDATE/);
    try {
      const holding = signInApp(held.database, { clock: server.clock });
      const running = profile.confirmPersonalEmail(holding, session, code);
      await untilAtGate(held.gate, running);
      await openEmailChange(server, session, person.password, "gustav.sedan@example.com");
      held.gate.open();
      expect(await jsonOf(await running, 422)).toEqual(CODE_FAILED);
      expect(await addressOf(person.id)).toBe(person.email);
    } finally {
      await held.pool.end();
    }
  });

  it("counts each wrong code in the identity's verification counter, across changes", async () => {
    const { person, session } = await signedIn();
    for (let change = 1; change <= 3; change += 1) {
      const code = await openEmailChange(server, session, person.password, `david.${String(change)}@example.com`);
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        const answer = await profile.confirmPersonalEmail(server, session, wrongCode(code));
        expect(answer.status).toBe(change === 3 && attempt === 2 ? 429 : 422);
      }
      server.clock.advance(SECOND);
    }
    const counted = await superuser.query<{ failures: number }>("SELECT failures FROM access.attempt_counters WHERE subject = $1 AND kind = 'verification'", [person.id]);
    expect(counted.rows).toEqual([{ failures: 5 }]);
  });

  it("checks a code made under an old key under the change's key id while that old key's file is given, and fits it to no code without it", async () => {
    // After a change of install secret: key id 10, with and without the old key file of key id 9, the test install key.
    const secret = Buffer.from("the new made-up install secret of a test of e-mail codes, which no install holds", "utf8");
    const rotated = signInApp(pool.database, { clock: server.clock, options: { installKey: new InstallKey(10, secret, [TEST_INSTALL_KEY]) } });
    const withoutOld = signInApp(pool.database, { clock: server.clock, options: { installKey: new InstallKey(10, secret) } });
    const { person, session } = await signedIn();
    expect((await profile.updateMe(server, session, { email: "ines.ny@example.com", ...verification(person.password) })).status).toBe(200);
    const code = server.mail.emailCodeTo("ines.ny@example.com");
    const kept = await superuser.query<{ key_id: number }>("SELECT key_id FROM access.email_changes WHERE identity_id = $1", [person.id]);
    expect(kept.rows).toEqual([{ key_id: 9 }]);
    expect(await jsonOf(await profile.confirmPersonalEmail(withoutOld, session, code), 422)).toEqual(CODE_FAILED);
    expect(await addressOf(person.id)).toBe(person.email);
    expect(await jsonOf(await profile.confirmPersonalEmail(rotated, session, code))).toMatchObject({ user: { email: "ines.ny@example.com" } });
    expect(await addressOf(person.id)).toBe("ines.ny@example.com");
    // A new change under the new key is kept with key id 10, and its code checks without the old key's file.
    expect((await profile.updateMe(rotated, session, { email: "ines.annan@example.com", ...verification(person.password) })).status).toBe(200);
    const newer = rotated.mail.emailCodeTo("ines.annan@example.com");
    expect((await superuser.query<{ key_id: number }>("SELECT key_id FROM access.email_changes WHERE identity_id = $1", [person.id])).rows).toEqual([{ key_id: 10 }]);
    expect((await profile.confirmPersonalEmail(withoutOld, session, newer)).status).toBe(200);
  });

  it("updateMe answers an address that another identity has as a free one, and the confirmation then gives email-taken", async () => {
    const other = await addSignInIdentity(owner, { email: "eva.tagen@example.com" });
    people.push(other);
    const taken = await signedIn();
    const free = await signedIn();
    const takenAnswer = await profile.updateMe(server, taken.session, { email: "EVA.TAGEN@example.com", ...verification(taken.person.password) });
    const freeAnswer = await profile.updateMe(server, free.session, { email: "eva.fri@example.com", ...verification(free.person.password) });
    expect(takenAnswer.status).toBe(200);
    expect(freeAnswer.status).toBe(200);
    const shapeOf = (answer: Record<string, unknown>): string[] => Object.keys(answer).sort();
    expect(shapeOf(await jsonOf(takenAnswer))).toEqual(shapeOf(await jsonOf(freeAnswer)));
    const takenCode = server.mail.emailCodeTo("EVA.TAGEN@example.com");
    expect(await jsonOf(await profile.confirmPersonalEmail(server, taken.session, takenCode), 422)).toEqual({
      type: "about:blank",
      title: "Unprocessable Content",
      status: 422,
      detail: "En annan identitet har den här e-postadressen, oavsett stora och små bokstäver.",
      code: "email-taken",
    });
    expect(await addressOf(taken.person.id)).toBe(taken.person.email);
    expect(await addressOf(other.id)).toBe("eva.tagen@example.com");
    expect((await profile.confirmPersonalEmail(server, free.session, server.mail.emailCodeTo("eva.fri@example.com"))).status).toBe(200);
  });

  it("is refused with mail-not-configured on an install with no mail, and nothing changes; Språk still changes", async () => {
    const mailless = signInApp(pool.database, { clock: testClock(), mail: "none" });
    const { person, session } = await signedIn(mailless);
    const answer = await profile.updateMe(mailless, session, { email: "filip.ingen@example.com", firstName: "Filip", lastName: "Ny", ...verification(person.password) });
    expect(await jsonOf(answer, 422)).toEqual({
      type: "about:blank",
      title: "Unprocessable Content",
      status: 422,
      detail: "Installationen har ingen e-post inställd, så ingen kod kan skickas till en ny e-postadress. Den som driver installationen ställer in e-posten (deploy/README.md).",
      code: "mail-not-configured",
    });
    const changes = await superuser.query("SELECT 1 FROM access.email_changes WHERE identity_id = $1", [person.id]);
    expect(changes.rowCount).toBe(0);
    const counted = await superuser.query("SELECT 1 FROM access.attempt_counters WHERE subject = $1", [person.id]);
    expect(counted.rowCount).toBe(0);
    expect(await jsonOf(await getAs(mailless, session, "/v1/me"))).toMatchObject({ user: { name: "Alva Berg", email: person.email } });
    expect((await profile.updateMe(mailless, session, { language: "en" })).status).toBe(200);
  });

  it("leaves no token in an answer or a report, and no code, password or secret in clear in the database", async () => {
    expectNoTokensFromSignInApps();
    const codes = server.mail.messages.flatMap((message) => message.text.split("\n").filter((line) => /^[0-9]{6}$/.test(line)));
    expect(codes.length).toBeGreaterThan(0);
    await expectNoSecretsAtRestFromSignInApps(db, { passwords: people.map((person) => person.password), codes });
  });
});
