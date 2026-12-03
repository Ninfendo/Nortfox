// SPDX-License-Identifier: AGPL-3.0-only

// I7 and I2's resetPassword half (issue 12, The login identity 7; open
// points 16 and 19): "Glömt ditt lösenord?". requestPasswordReset sends a
// reset e-mail with a link to the fake mail sink for a known address, and
// answers the same for an unknown one: 202 at once, with no body, and all
// its work, the lookup, the link and the mail, after the answer, so neither
// the answer nor its time tells whether an identity has the address (plan
// 2.20). The link's token sets a new password of 12 to 1024 characters with
// resetPassword, once, within 20 minutes; after them it is refused. The new
// password ends every session of the identity and forgets every known
// device, so the next sign-in asks for a TOTP code everywhere. With no mail
// set up for the install, the answer is the same, no link is made, and the
// server reports that no mail went out, never a link. Both operations run
// before sign-in, so the limit of each address covers them. The people and
// the addresses are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, gate, problemIn, type AppPool } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { openEmailChange, profile, resetTokenFor, signedOut } from "../../../test/profile.ts";
import {
  CODE_FAILED,
  MINUTE,
  PASSWORD_FAILED,
  SECOND,
  addSignInIdentity,
  answeredWithin,
  challengeOf,
  codeOf,
  eventually,
  expectNoSecretsAtRestFromSignInApps,
  expectNoTokensFromSignInApps,
  getAs,
  jsonOf,
  passwordStep,
  passwordsWith,
  setCookiesOf,
  signIn,
  signInApp,
  signInApps,
  signInFailed,
  testClock,
  totpStep,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { newToken } from "../../auth/tokens.ts";
import type { Database } from "../../db/database.ts";
import { RESET_ADDRESS_NOT_MAILABLE } from "./password-reset.ts";

/** The one refusal of a reset link that does not work: unknown, used or past its end. */
const RESET_LINK_INVALID = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Återställningslänken fungerar inte: den är okänd, använd eller äldre än 20 minuter. Be om en ny.",
  code: "reset-link-invalid",
  pointer: "/token",
};

/** An answer as a client sees it: its status, its headers and its body. */
async function wholeAnswer(response: Response): Promise<{ status: number; headers: [string, string][]; body: string }> {
  return { status: response.status, headers: [...response.headers.entries()], body: await response.text() };
}

describe("a forgotten password", () => {
  let db: TestDatabase;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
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
    const person = await addSignInIdentity(owner);
    people.push(person);
    return person;
  }

  async function hashOf(person: string): Promise<string | undefined> {
    return (await superuser.query<{ password_hash: string }>("SELECT password_hash FROM access.password_credentials WHERE identity_id = $1", [person])).rows[0]?.password_hash;
  }

  async function linksOf(person: string): Promise<{ created_at: Date; expires_at: Date; used_at: Date | null }[]> {
    const found = await superuser.query<{ created_at: Date; expires_at: Date; used_at: Date | null }>(
      "SELECT created_at, expires_at, used_at FROM access.reset_tokens WHERE identity_id = $1 ORDER BY created_at, id",
      [person],
    );
    return found.rows;
  }

  describe("requestPasswordReset", () => {
    it("sends a reset e-mail for a known address and answers the same for an unknown one", async () => {
      const person = await newPerson();
      const known = await wholeAnswer(await signedOut.requestPasswordReset(server, person.email.toUpperCase()));
      const unknown = await wholeAnswer(await signedOut.requestPasswordReset(server, "ingen.har.den@example.com"));
      expect(known).toEqual(unknown);
      expect(known.status).toBe(202);
      expect(known.body).toBe("");
      await server.app.afterAnswer.idle();
      // The mail goes to the address as the identity has it, and nothing to the unknown one.
      const mail = server.mail.lastTo(person.email);
      expect(mail.subject).toBe("Återställ ditt lösenord för NortFox");
      expect(mail.text).toContain("Återställ lösenord:\nhttps://nortfox.example/password-reset/nfp_");
      expect(server.mail.to("ingen.har.den@example.com")).toEqual([]);
      expect(server.mail.to(person.email.toUpperCase())).toEqual([]);
      // The link works for 20 minutes from when it was made, and the database keeps only its hash.
      const at = server.clock.now();
      expect(await linksOf(person.id)).toEqual([{ created_at: at, expires_at: new Date(at.getTime() + 20 * MINUTE), used_at: null }]);
      const count = await superuser.query<{ links: number }>("SELECT count(*)::int AS links FROM access.reset_tokens");
      expect(count.rows).toEqual([{ links: 1 }]);
    });

    it("sends it only after the answer: the lookup, the link and the mail never hold the answer back", async () => {
      const person = await newPerson();
      const held = gate();
      let holding = true;
      const asked: string[] = [];
      /** Holds every call of the database at the gate while the test holds it, and notes it. */
      const hold = async (what: string): Promise<void> => {
        asked.push(what);
        if (holding) {
          await held.pass();
        }
      };
      const spied: Database = {
        ...pool.database,
        read: async (settings, work) => {
          await hold("read");
          return pool.database.read(settings, work);
        },
        write: async (settings, work) => {
          await hold("write");
          return pool.database.write(settings, work);
        },
        person: async (mode, settings, work) => {
          await hold("person");
          return pool.database.person(mode, settings, work);
        },
        lookup: async (channel, work) => {
          await hold("lookup");
          return pool.database.lookup(channel, work);
        },
      };
      const own = signInApp(spied, { clock: testClock() });
      for (const email of [person.email, "ingen.alls@example.com"]) {
        // Every call of the database waits at the gate, so an answer that waited for one would never come.
        const answer = await answeredWithin(signedOut.requestPasswordReset(own, email), 5000);
        expect(answer === "no answer" ? answer : answer.status, email).toBe(202);
      }
      expect(own.mail.messages).toEqual([]);
      expect(await linksOf(person.id)).toEqual([]);
      // The work after the answer asked the database, and waits at the gate.
      await held.reached;
      expect(asked).toEqual(["write"]);
      holding = false;
      held.open();
      await own.app.afterAnswer.idle();
      expect(asked).toEqual(["write", "write"]);
      expect(own.mail.to(person.email)).toHaveLength(1);
      expect(await linksOf(person.id)).toHaveLength(1);
    });

    it("answers the same with no mail set up, makes no link, and reports that no mail went out, never a link", async () => {
      const mailless = signInApp(pool.database, { clock: testClock(), mail: "none" });
      const person = await newPerson();
      const answer = await wholeAnswer(await signedOut.requestPasswordReset(mailless, person.email));
      expect(answer).toEqual(await wholeAnswer(await signedOut.requestPasswordReset(server, "ingen.annan@example.com")));
      await mailless.app.afterAnswer.idle();
      expect(await linksOf(person.id)).toEqual([]);
      expect(mailless.reports).toHaveLength(1);
      expect(mailless.reports[0]).toMatchObject({ message: "The install has no mail set up, so no password reset link went out." });
    });

    it("reports a mail that the mail server refused, whose link reaches no one", async () => {
      const person = await newPerson();
      server.mail.failNext();
      expect((await signedOut.requestPasswordReset(server, person.email)).status).toBe(202);
      const reports = server.reports.length;
      await server.app.afterAnswer.idle();
      expect(server.reports.slice(reports)).toEqual([expect.objectContaining({ message: "The test's mail server refused the mail." })]);
      // The link's token went nowhere: the server keeps only its hash, and the link ends unused.
      expect(server.mail.to(person.email)).toEqual([]);
      expect(await linksOf(person.id)).toEqual([expect.objectContaining({ used_at: null })]);
    });

    it("sends each mail beside the work after the answer: a slow mail server holds back no other caller's work", async () => {
      const slow = await newPerson();
      const quick = await newPerson();
      const held = server.mail.holdNext();
      const came = { done: false };
      try {
        expect((await signedOut.requestPasswordReset(server, slow.email)).status).toBe(202);
        await held.reached;
        // While the first mail waits at the mail server, another reset and a failed sign-in's entry go on.
        expect((await signedOut.requestPasswordReset(server, quick.email)).status).toBe(202);
        expect((await passwordStep(server, quick.email, "ett-fel-lösenord-under-tiden")).status).toBe(422);
        came.done = await eventually(async () => {
          const failed = await superuser.query("SELECT 1 FROM access.account_events WHERE identity_id = $1 AND kind = 'sign-in'", [quick.id]);
          return server.mail.to(quick.email).length === 1 && failed.rowCount === 1;
        });
        expect(server.mail.to(slow.email)).toEqual([]);
      } finally {
        held.open();
        await server.app.afterAnswer.idle();
      }
      expect(came.done, "The other caller's mail and entry came while the first mail waited.").toBe(true);
      expect(server.mail.to(slow.email)).toHaveLength(1);
    });

    it("mails no address whose local part is outside ASCII, makes no link, and reports it without the address", async () => {
      const person = await addSignInIdentity(owner, { email: "åsa.berg@example.com" });
      people.push(person);
      expect((await signedOut.requestPasswordReset(server, person.email)).status).toBe(202);
      const reports = server.reports.length;
      await server.app.afterAnswer.idle();
      expect(server.mail.to(person.email)).toEqual([]);
      expect(await linksOf(person.id)).toEqual([]);
      const told = server.reports.slice(reports);
      expect(told).toEqual([expect.objectContaining({ message: RESET_ADDRESS_NOT_MAILABLE })]);
      const texts = told.map((report) => (report instanceof Error ? `${report.message}\n${report.stack ?? ""}` : String(report)));
      expect(texts.join("\n")).not.toContain("åsa.berg");
    });

    it("takes one request of an address's bucket, as each operation before sign-in does", async () => {
      const own = signInApp(pool.database, { clock: testClock() });
      const browser = { ipAddress: "192.0.2.41" };
      for (let request = 1; request <= 20; request += 1) {
        expect((await signedOut.requestPasswordReset(own, `fraga.${String(request)}@example.com`, browser)).status).toBe(202);
      }
      for (const answer of [
        await signedOut.requestPasswordReset(own, "fraga.21@example.com", browser),
        await signedOut.resetPassword(own, newToken("reset"), "ett-lösenord-för-mycket", browser),
        await signedOut.useRecoveryCode(own, { identifier: "fraga.21@example.com", recoveryCode: "AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AA", mobile: "070-174 06 07" }, browser),
      ]) {
        expect(answer.status).toBe(429);
        expect(answer.headers.get("retry-after")).toBe("1");
        expect(await jsonOf(answer, 429)).toMatchObject({ code: "too-many-requests" });
      }
      own.clock.advance(SECOND);
      expect((await signedOut.requestPasswordReset(own, "fraga.22@example.com", browser)).status).toBe(202);
      await own.app.afterAnswer.idle();
    });
  });

  describe("resetPassword", () => {
    it("its token sets a new password once", async () => {
      const person = await newPerson();
      const token = await resetTokenFor(server, person.email);
      const before = await hashOf(person.id);
      const answer = await signedOut.resetPassword(server, token, "ett-nytt-lösenord-från-länken", { ipAddress: "192.0.2.42" });
      expect(answer.status).toBe(204);
      expect(await answer.text()).toBe("");
      const after = await hashOf(person.id);
      expect(after).not.toBe(before);
      expect(after).toMatch(/^\$argon2id\$v=19\$m=\d+,t=\d+,p=\d+\$/);
      expect(await linksOf(person.id)).toEqual([expect.objectContaining({ used_at: server.clock.now() })]);
      // The new password signs in, and the old one no longer does.
      server.clock.advance(MINUTE);
      await challengeOf(await passwordStep(server, person.email, "ett-nytt-lösenord-från-länken"));
      expect((await passwordStep(server, person.email, person.password)).status).toBe(422);
      // The link works once.
      expect(await jsonOf(await signedOut.resetPassword(server, token, "ännu-ett-nytt-lösenord"), 422)).toEqual(RESET_LINK_INVALID);
      expect(await hashOf(person.id)).toBe(after);
      const events = await superuser.query<{ kind: string; details: Record<string, unknown> }>(
        "SELECT kind, details FROM access.account_events WHERE identity_id = $1 AND kind = 'password-reset'",
        [person.id],
      );
      expect(events.rows).toEqual([{ kind: "password-reset", details: { ipAddress: "192.0.2.42" } }]);
    });

    it("refuses 11 characters and takes 12", async () => {
      const person = await newPerson();
      const token = await resetTokenFor(server, person.email);
      const before = await hashOf(person.id);
      expect(await jsonOf(await signedOut.resetPassword(server, token, "elva-tecken"), 400)).toMatchObject({
        code: "invalid-request",
        errors: [{ code: "too-short", pointer: "/newPassword", data: { minimum: 12 } }],
      });
      expect(await hashOf(person.id)).toBe(before);
      expect((await signedOut.resetPassword(server, token, "tolv-tecken!")).status).toBe(204);
      expect(await hashOf(person.id)).not.toBe(before);
      server.clock.advance(MINUTE);
      await challengeOf(await passwordStep(server, person.email, "tolv-tecken!"));
    });

    it("its token is refused after 20 minutes", async () => {
      const person = await newPerson();
      const late = await resetTokenFor(server, person.email);
      const before = await hashOf(person.id);
      server.clock.advance(20 * MINUTE);
      expect(await jsonOf(await signedOut.resetPassword(server, late, "ett-för-sent-lösenord"), 422)).toEqual(RESET_LINK_INVALID);
      expect(await hashOf(person.id)).toBe(before);
      // Inside its 20 minutes a new link works.
      const inTime = await resetTokenFor(server, person.email);
      server.clock.advance(20 * MINUTE - SECOND);
      expect((await signedOut.resetPassword(server, inTime, "ett-lösenord-i-tid")).status).toBe(204);
    });

    it("refuses a token that is unknown, of another kind or not a token, with nothing changed", async () => {
      const person = await newPerson();
      await resetTokenFor(server, person.email);
      const before = await hashOf(person.id);
      expect(await jsonOf(await signedOut.resetPassword(server, newToken("reset"), "ett-lösenord-utan-länk"), 422)).toEqual(RESET_LINK_INVALID);
      for (const token of [newToken("invitation"), "nfp_kort", ""]) {
        expect(await jsonOf(await signedOut.resetPassword(server, token, "ett-lösenord-utan-länk"), 400)).toMatchObject({
          code: "invalid-request",
          errors: [{ code: "bad-format", pointer: "/token" }],
        });
      }
      expect(await hashOf(person.id)).toBe(before);
    });

    it("it ends every session and forgets every known device", async () => {
      const person = await newPerson();
      const first = await signIn(server, person);
      server.clock.advance(MINUTE);
      const second = await signIn(server, person);
      // The first browser is a known device: a password step there signs in at once.
      server.clock.advance(MINUTE);
      expect(await jsonOf(await passwordStep(server, person.email, person.password, { cookies: { device: first.device } }))).toEqual({ outcome: "signed-in" });
      const token = await resetTokenFor(server, person.email);
      expect((await signedOut.resetPassword(server, token, "efter-återställningen")).status).toBe(204);
      for (const session of [first.session, second.session]) {
        expect((await getAs(server, session, "/v1/session")).status).toBe(401);
      }
      const sessions = await superuser.query<{ live: number; ended: number }>(
        "SELECT count(*) FILTER (WHERE ended_at IS NULL)::int AS live, count(*) FILTER (WHERE end_reason = 'credentials-changed')::int AS ended FROM access.sessions WHERE identity_id = $1",
        [person.id],
      );
      expect(sessions.rows).toEqual([{ live: 0, ended: 3 }]);
      const devices = await superuser.query("SELECT 1 FROM access.known_devices WHERE identity_id = $1", [person.id]);
      expect(devices.rowCount).toBe(0);
      // Every device is a new one: the next sign-in asks for a TOTP code there too.
      server.clock.advance(MINUTE);
      expect(await jsonOf(await passwordStep(server, person.email, "efter-återställningen", { cookies: { device: first.device } }))).toMatchObject({ outcome: "totp-required" });
    });

    it("a login challenge that the old password opened gets sign-in-failed after the reset, and gives no session", async () => {
      const person = await newPerson();
      const challenge = await challengeOf(await passwordStep(server, person.email, person.password));
      const token = await resetTokenFor(server, person.email);
      expect((await signedOut.resetPassword(server, token, "lösenordet-efter-utmaningen")).status).toBe(204);
      server.clock.advance(MINUTE);
      const answer = await totpStep(server, challenge, codeOf(person, server.clock.now()));
      expect(answer.status).toBe(422);
      expect(await problemIn(answer)).toEqual(signInFailed(CODE_FAILED));
      expect(setCookiesOf(answer)).toEqual({});
      const sessions = await superuser.query("SELECT 1 FROM access.sessions WHERE identity_id = $1", [person.id]);
      expect(sessions.rowCount).toBe(0);
      const challenges = await superuser.query("SELECT 1 FROM access.login_challenges WHERE identity_id = $1", [person.id]);
      expect(challenges.rowCount).toBe(0);
    });

    it("a password step that checked the old password while the reset ran opens no challenge after it", async () => {
      const person = await newPerson();
      const racing = signInApp(pool.database, {
        clock: server.clock,
        passwords: passwordsWith(async () => {
          const token = await resetTokenFor(server, person.email);
          expect((await signedOut.resetPassword(server, token, "lösenordet-under-steget")).status).toBe(204);
        }),
      });
      const answer = await passwordStep(racing, person.email, person.password);
      expect(answer.status).toBe(422);
      expect(await problemIn(answer)).toEqual(signInFailed(PASSWORD_FAILED));
      const challenges = await superuser.query("SELECT 1 FROM access.login_challenges WHERE identity_id = $1", [person.id]);
      expect(challenges.rowCount).toBe(0);
      server.clock.advance(MINUTE);
      await challengeOf(await passwordStep(server, person.email, "lösenordet-under-steget"));
    });

    it("a change whose check ran while the reset ended its session gets 401, and leaves the reset's password", async () => {
      const person = await newPerson();
      const { session } = await signIn(server, person);
      const racing = signInApp(pool.database, {
        clock: server.clock,
        passwords: passwordsWith(async () => {
          const token = await resetTokenFor(server, person.email);
          expect((await signedOut.resetPassword(server, token, "lösenordet-från-länken")).status).toBe(204);
        }),
      });
      const late = await profile.changePassword(racing, session, { oldPassword: person.password, newPassword: "lösenordet-som-kom-för-sent" });
      expect(await jsonOf(late, 401)).toMatchObject({ code: "authentication-required" });
      server.clock.advance(MINUTE);
      expect((await passwordStep(server, person.email, "lösenordet-som-kom-för-sent")).status).toBe(422);
      await challengeOf(await passwordStep(server, person.email, "lösenordet-från-länken"));
    });

    it("a link mailed to the old address works no more once the personal e-mail address has changed", async () => {
      const person = await newPerson();
      const { session } = await signIn(server, person);
      const old = await resetTokenFor(server, person.email);
      const moved = `flyttad.${person.id.slice(0, 8)}@example.com`;
      const code = await openEmailChange(server, session, person.password, moved);
      // A link asked for while the change waits for its code goes to the old address too.
      const waiting = await resetTokenFor(server, person.email);
      expect((await profile.confirmPersonalEmail(server, session, code)).status).toBe(200);
      const before = await hashOf(person.id);
      for (const token of [old, waiting]) {
        expect(await jsonOf(await signedOut.resetPassword(server, token, "lösenordet-från-gamla-adressen"), 422)).toEqual(RESET_LINK_INVALID);
      }
      expect(await hashOf(person.id)).toBe(before);
      expect((await getAs(server, session, "/v1/session")).status).toBe(200);
      // A link to the new address works.
      const fresh = await resetTokenFor(server, moved);
      expect((await signedOut.resetPassword(server, fresh, "lösenordet-från-nya-adressen")).status).toBe(204);
    });

    it("sets one password when two uses of one link come at once", async () => {
      const person = await newPerson();
      const token = await resetTokenFor(server, person.email);
      const answers = await Promise.all([signedOut.resetPassword(server, token, "det-första-nya-lösenordet"), signedOut.resetPassword(server, token, "det-andra-nya-lösenordet")]);
      expect(answers.map((answer) => answer.status).sort()).toEqual([204, 422]);
      const events = await superuser.query("SELECT 1 FROM access.account_events WHERE identity_id = $1 AND kind = 'password-reset'", [person.id]);
      expect(events.rowCount).toBe(1);
    });
  });

  it("leaves no token in an answer or a report, and no token, password or secret in clear in the database", async () => {
    for (const each of signInApps()) {
      await each.app.afterAnswer.idle();
    }
    expectNoTokensFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db, { passwords: people.map((person) => person.password) });
  });
});
