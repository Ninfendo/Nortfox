// SPDX-License-Identifier: AGPL-3.0-only

// I12 (issue 12, The login identity 12, Återställning) and I8's recovery
// half: an identity without a personnummer can make a recovery code, and with
// it the person changes the mobile number or the e-mail address while signed
// out. The code is 128 random bits, written as 26 characters of base32 in
// groups of four, and shown once; the database keeps only its HMAC, bound to
// the person, under the install secret's key for recovery codes (plan 2.20).
// A new e-mail address takes effect only with the code sent to it, in a
// second call, and only then is the recovery code used up. One refusal,
// recovery-failed, answers an unknown identifier, an identity with a
// personnummer and a wrong or used code, and the HMAC of the code given is
// taken and compared every time, against a dummy when there is no code. Each
// attempt counts in the recovery counter of its identifier, with the delays
// and the cap of the password step, the same for a known and an unknown
// identifier, and Kontoaktivitet records the lock. With no mail set up for
// the install, a new address is refused with mail-not-configured before
// anything counts. After a change of install secret, a code is checked under
// the key of its row's key id, which an old key file gives. The people, the
// numbers and the addresses are made up.

import type { Client, QueryResultRow } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_INSTALL_KEY, TEST_INSTALL_SECRET, appPool, appPoolHolding, gate, problemIn, untilAtGate, type AppPool } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { PERSONAL_IDENTITY_NUMBERS, deleteIdentity } from "../../../test/identities.ts";
import { makeRecoveryCode, profile, signedOut, verification } from "../../../test/profile.ts";
import {
  MINUTE,
  SECOND,
  addSignInIdentity,
  answeredWithin,
  challengeOf,
  expectNoSecretsAtRestFromSignInApps,
  expectNoTokensFromSignInApps,
  jsonOf,
  passwordStep,
  signIn,
  signInApp,
  signInApps,
  testClock,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { InstallKey, type MacPurpose } from "../../auth/install-key.ts";
import { base32Decode, base32Encode } from "../../auth/totp.ts";
import type { Database } from "../../db/database.ts";
import { formSubject } from "../auth/identifier.ts";

/** The one refusal of every recovery that fails. */
const RECOVERY_FAILED = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Återställningen misslyckades: e-postadressen eller återställningskoden är fel.",
  code: "recovery-failed",
};

/** The refusal of an e-mail code that confirms no change: wrong, used, past its 20 minutes, or of no change. */
const EMAIL_CODE_FAILED = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Verifieringen misslyckades: koden är fel, eller så har den gått ut.",
  code: "verification-failed",
  pointer: "/emailCode",
};

/** A recovery code as the answer shows it: 26 characters of base32 in groups of four. */
const SHOWN = /^[A-Z2-7]{4}(-[A-Z2-7]{4}){5}-[A-Z2-7]{2}$/;

/** A code that is not `code`: its first character moved on in the base32 alphabet. */
function wrongCode(code: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  return `${alphabet.charAt((alphabet.indexOf(code.charAt(0)) + 1) % 32)}${code.slice(1)}`;
}

/** A code of six digits that is not `code`: its last digit moved on. */
function wrongSix(code: string): string {
  return `${code.slice(0, 5)}${String((Number(code.slice(5)) + 1) % 10)}`;
}

/** An answer as the tests compare them: its status, Retry-After and problem code. */
interface Seen {
  readonly status: number;
  readonly retryAfter: string | null;
  readonly code: string;
}

async function seen(response: Response): Promise<Seen> {
  return { status: response.status, retryAfter: response.headers.get("retry-after"), code: (await problemIn(response)).code };
}

const FAILED: Seen = { status: 422, retryAfter: null, code: "recovery-failed" };
const wait = (seconds: number): Seen => ({ status: 429, retryAfter: String(seconds), code: "too-many-attempts" });

/** The test app's install key, which counts the HMACs it takes of a recovery code: the same secret, so every sealed secret opens with it. */
class CountingKey extends InstallKey {
  recoveryMacs = 0;

  override mac(purpose: MacPurpose, data: string | Uint8Array): string {
    if (purpose === "recovery-code v1") {
      this.recoveryMacs += 1;
    }
    return super.mac(purpose, data);
  }
}

describe("the recovery code", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  const people: TestIdentity[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 6);
    server = signInApp(pool.database, { clock: testClock() });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** A new person, signed in, with no company: the session. */
  async function signedIn(target: SignInApp = server, wanted: { readonly personalIdentityNumber?: string } = {}): Promise<{ readonly person: TestIdentity; readonly session: string }> {
    const person = await addSignInIdentity(owner, wanted);
    people.push(person);
    target.clock.advance(MINUTE);
    return { person, session: (await signIn(target, person)).session };
  }

  /** A new signed-in person and the recovery code they made. */
  async function withCode(target: SignInApp = server): Promise<{ readonly person: TestIdentity; readonly session: string; readonly code: string }> {
    const { person, session } = await signedIn(target);
    return { person, session, code: await makeRecoveryCode(target, session, person.password) };
  }

  /** What a recovery can change of the person, and the person's recovery code: the counters of failed attempts aside. */
  async function personRows(person: string): Promise<string> {
    const found = await superuser.query<{ rows: string }>(
      `SELECT pg_catalog.jsonb_build_array(
         (SELECT pg_catalog.to_jsonb(i) FROM access.identities AS i WHERE i.id = $1),
         (SELECT pg_catalog.jsonb_agg(r ORDER BY r.id) FROM access.recovery_codes AS r WHERE r.identity_id = $1),
         (SELECT pg_catalog.jsonb_agg(c ORDER BY c.id) FROM access.email_changes AS c WHERE c.identity_id = $1),
         (SELECT pg_catalog.jsonb_agg(e ORDER BY e.id) FROM access.account_events AS e WHERE e.identity_id = $1)
       )::text AS rows`,
      [person],
    );
    return found.rows[0]?.rows ?? "";
  }

  async function identityOf(person: string): Promise<{ email: string | null; mobile: string | null }> {
    const found = await superuser.query<{ email: string | null; mobile: string | null }>("SELECT email, mobile FROM access.identities WHERE id = $1", [person]);
    const [row] = found.rows;
    if (row === undefined) {
      throw new Error("The identity is not there.");
    }
    return row;
  }

  async function codeUsedAt(person: string): Promise<(Date | null)[]> {
    return (await superuser.query<{ used_at: Date | null }>("SELECT used_at FROM access.recovery_codes WHERE identity_id = $1", [person])).rows.map((row) => row.used_at);
  }

  async function eventsOf(person: string, kinds: readonly string[]): Promise<string[]> {
    const found = await superuser.query<{ kind: string }>("SELECT kind FROM access.account_events WHERE identity_id = $1 AND kind = ANY ($2) ORDER BY at, id", [
      person,
      [...kinds],
    ]);
    return found.rows.map((row) => row.kind);
  }

  /** The recovery counter of an identifier form, as the database keeps it. */
  async function counterOf(form: string): Promise<{ failures: number; identity_id: string | null }[]> {
    const found = await superuser.query<{ failures: number; identity_id: string | null }>(
      "SELECT failures, identity_id FROM access.attempt_counters WHERE subject = $1 AND kind = 'recovery'",
      [formSubject(TEST_INSTALL_KEY, form)],
    );
    return found.rows;
  }

  /** Runs `work` on a new install of its own, as the app and as the owner, whose personnummer no other test of the file holds. */
  async function onAnInstallOfItsOwn(work: (database: Database, installOwner: Client) => Promise<void>): Promise<void> {
    const install = await freshDatabase();
    const installPool = appPool(install, 4);
    try {
      await work(installPool.database, await install.connect("owner"));
    } finally {
      await installPool.pool.end();
      await install.close();
    }
  }

  describe("createRecoveryCode", () => {
    it("only an identity without personnummer makes one", async () => {
      const { person, session } = await signedIn();
      const answer = await profile.createRecoveryCode(server, session, verification(person.password));
      const { code } = await jsonOf<{ code: string }>(answer, 201);
      expect(code).toMatch(SHOWN);
      expect(await eventsOf(person.id, ["recovery-code-made"])).toEqual(["recovery-code-made"]);

      const numbered = await signedIn(server, { personalIdentityNumber: PERSONAL_IDENTITY_NUMBERS[0] });
      const before = await personRows(numbered.person.id);
      expect(await jsonOf(await profile.createRecoveryCode(server, numbered.session, verification(numbered.person.password)), 422)).toEqual({
        type: "about:blank",
        title: "Unprocessable Content",
        status: 422,
        detail: "Identiteten har ett personnummer, och bara en identitet utan personnummer skapar en återställningskod.",
        code: "personal-identity-number-set",
      });
      expect(await personRows(numbered.person.id)).toBe(before);
    });

    it("gives 128 random bits as 26 characters of base32 in groups of four, and keeps only its HMAC, bound to the person, with the key's id", async () => {
      const { person, session } = await signedIn();
      const codes = new Set<string>();
      for (let made = 0; made < 3; made += 1) {
        const code = await makeRecoveryCode(server, session, person.password);
        expect(code).toMatch(SHOWN);
        const plain = code.replaceAll("-", "");
        expect(plain).toHaveLength(26);
        const bits = base32Decode(plain);
        expect(bits).toHaveLength(16);
        // The 26th character holds the last three bits, and two bits of nothing.
        expect(base32Encode(bits ?? Buffer.alloc(0))).toBe(plain);
        codes.add(code);
      }
      expect(codes.size).toBe(3);
      // One code per identity: the last one, as its HMAC under the recovery code's key, over the person and the code.
      const last = [...codes].at(-1) ?? "";
      const kept = await superuser.query<{ code_hmac: Buffer; key_id: number; used_at: Date | null }>("SELECT code_hmac, key_id, used_at FROM access.recovery_codes WHERE identity_id = $1", [
        person.id,
      ]);
      expect(kept.rows).toEqual([
        {
          code_hmac: Buffer.from(TEST_INSTALL_KEY.mac("recovery-code v1", JSON.stringify([person.id, last.replaceAll("-", "")])), "hex"),
          key_id: TEST_INSTALL_KEY.keyId,
          used_at: null,
        },
      ]);
    });

    it("shows a code once: a repeat with its key gets answer-shown-once", async () => {
      const { person, session } = await signedIn();
      const first = await profile.createRecoveryCode(server, session, verification(person.password), "my-recovery-code");
      await jsonOf(first, 201);
      const again = await profile.createRecoveryCode(server, session, verification(person.password), "my-recovery-code");
      expect(await jsonOf(again, 409)).toMatchObject({ code: "answer-shown-once", answer: {} });
    });

    it("takes the place of the old code, which works no more", async () => {
      const { person, session } = await signedIn();
      const old = await makeRecoveryCode(server, session, person.password);
      const code = await makeRecoveryCode(server, session, person.password);
      expect(await jsonOf(await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode: old, mobile: "070-174 06 20" }), 422)).toEqual(RECOVERY_FAILED);
      expect((await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode: code, mobile: "070-174 06 21" })).status).toBe(204);
      expect((await identityOf(person.id)).mobile).toBe("070-174 06 21");
    });
  });

  describe("useRecoveryCode", () => {
    it("it changes the phone while signed out", async () => {
      const { person, code } = await withCode();
      // The person types it in lower case, without the hyphens, and the e-mail address in another letter case.
      const answer = await signedOut.useRecoveryCode(server, { identifier: person.email.toUpperCase(), recoveryCode: code.replaceAll("-", "").toLowerCase(), mobile: "070-174 06 22" });
      expect(answer.status).toBe(204);
      expect(await answer.text()).toBe("");
      expect(await identityOf(person.id)).toEqual({ email: person.email, mobile: "070-174 06 22" });
      expect(await codeUsedAt(person.id)).toEqual([server.clock.now()]);
      expect(await eventsOf(person.id, ["mobile-changed", "recovery-code-used"])).toEqual(["mobile-changed", "recovery-code-used"]);
      // The code works once.
      expect(await jsonOf(await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode: code, mobile: "070-174 06 23" }), 422)).toEqual(RECOVERY_FAILED);
      expect((await identityOf(person.id)).mobile).toBe("070-174 06 22");
    });

    it("it changes the e-mail while signed out, once the code sent to it is given", async () => {
      const { person, code } = await withCode();
      const first = await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode: code, email: "hedda.ny@example.com" });
      expect(first.status).toBe(204);
      // The address waits for its code, and the recovery code is not used yet.
      expect(await identityOf(person.id)).toEqual({ email: person.email, mobile: null });
      expect(await codeUsedAt(person.id)).toEqual([null]);
      const mail = server.mail.lastTo("hedda.ny@example.com");
      expect(mail.subject).toBe("Din verifieringskod för NortFox");
      expect(server.mail.to(person.email)).toEqual([]);
      const emailCode = server.mail.emailCodeTo("hedda.ny@example.com");
      // A wrong e-mail code changes nothing, and the right one needs the right recovery code too.
      expect(await jsonOf(await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode: code, emailCode: wrongSix(emailCode) }), 422)).toEqual(EMAIL_CODE_FAILED);
      expect(await jsonOf(await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode: wrongCode(code), emailCode }), 422)).toEqual(RECOVERY_FAILED);
      expect(await identityOf(person.id)).toEqual({ email: person.email, mobile: null });
      expect(await codeUsedAt(person.id)).toEqual([null]);

      expect((await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode: code, emailCode })).status).toBe(204);
      expect(await identityOf(person.id)).toEqual({ email: "hedda.ny@example.com", mobile: null });
      expect(await codeUsedAt(person.id)).toEqual([server.clock.now()]);
      expect(await eventsOf(person.id, ["email-changed", "recovery-code-used"])).toEqual(["email-changed", "recovery-code-used"]);
      // The recovery code works once, and the person signs in with the new address.
      expect(await jsonOf(await signedOut.useRecoveryCode(server, { identifier: "hedda.ny@example.com", recoveryCode: code, emailCode }), 422)).toEqual(RECOVERY_FAILED);
      server.clock.advance(MINUTE);
      await challengeOf(await passwordStep(server, "Hedda.Ny@example.com", person.password));
    });

    it("a new e-mail through the recovery code also waits for its code, which is refused after 20 minutes", async () => {
      const { person, code } = await withCode();
      expect((await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode: code, email: "ines.sen@example.com" })).status).toBe(204);
      const late = server.mail.emailCodeTo("ines.sen@example.com");
      server.clock.advance(20 * MINUTE);
      expect(await jsonOf(await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode: code, emailCode: late }), 422)).toEqual(EMAIL_CODE_FAILED);
      expect(await identityOf(person.id)).toEqual({ email: person.email, mobile: null });
      expect(await codeUsedAt(person.id)).toEqual([null]);
      // A new first call sends a new code, which works inside its 20 minutes.
      expect((await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode: code, email: "ines.sen@example.com" })).status).toBe(204);
      const inTime = server.mail.emailCodeTo("ines.sen@example.com");
      server.clock.advance(20 * MINUTE - SECOND);
      expect((await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode: code, emailCode: inTime })).status).toBe(204);
      expect((await identityOf(person.id)).email).toBe("ines.sen@example.com");
    });

    it("refuses a second call when no change waits on the recovery code", async () => {
      const { person, code } = await withCode();
      expect(await jsonOf(await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode: code, emailCode: "123456" }), 422)).toEqual(EMAIL_CODE_FAILED);
      expect(await codeUsedAt(person.id)).toEqual([null]);
    });

    it("gives email-taken when another identity took the address before the second call", async () => {
      const { person, code } = await withCode();
      expect((await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode: code, email: "jonna.tagen@example.com" })).status).toBe(204);
      const emailCode = server.mail.emailCodeTo("jonna.tagen@example.com");
      people.push(await addSignInIdentity(owner, { email: "Jonna.Tagen@example.com" }));
      expect(await jsonOf(await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode: code, emailCode }), 422)).toEqual({
        type: "about:blank",
        title: "Unprocessable Content",
        status: 422,
        detail: "En annan identitet har den här e-postadressen, oavsett stora och små bokstäver.",
        code: "email-taken",
        pointer: "/email",
      });
      expect(await identityOf(person.id)).toEqual({ email: person.email, mobile: null });
      expect(await codeUsedAt(person.id)).toEqual([null]);
    });

    it("a wrong code changes nothing, with the same answer as an unknown identifier", async () => {
      const { person, code } = await withCode();
      // An identity that made a code and then added a personnummer: the code works no more.
      const numbered = await withCode();
      expect((await profile.addPersonalIdentityNumber(server, numbered.session, { personalIdentityNumber: PERSONAL_IDENTITY_NUMBERS[1], password: numbered.person.password })).status).toBe(
        200,
      );
      const used = await withCode();
      expect((await signedOut.useRecoveryCode(server, { identifier: used.person.email, recoveryCode: used.code, mobile: "070-174 06 24" })).status).toBe(204);
      const deleted = await withCode();
      await deleteIdentity(app, deleted.person.id);
      const before = await Promise.all([person, numbered.person, used.person].map((each) => personRows(each.id)));
      const tries = [
        { identifier: person.email, recoveryCode: wrongCode(code) },
        { identifier: "ingen.alls@example.com", recoveryCode: code },
        { identifier: numbered.person.email, recoveryCode: numbered.code },
        { identifier: PERSONAL_IDENTITY_NUMBERS[1], recoveryCode: numbered.code },
        { identifier: used.person.email, recoveryCode: used.code },
        { identifier: deleted.person.email, recoveryCode: deleted.code },
      ];
      for (const change of [{ mobile: "070-174 06 25" }, { email: "kim.ny@example.com" }, { emailCode: "123456" }]) {
        for (const attempt of tries) {
          const answer = await signedOut.useRecoveryCode(server, { ...attempt, ...change });
          expect(await jsonOf(answer, 422), JSON.stringify([attempt.identifier, change])).toEqual(RECOVERY_FAILED);
        }
        server.clock.advance(MINUTE);
      }
      expect(await Promise.all([person, numbered.person, used.person].map((each) => personRows(each.id)))).toEqual(before);
      expect(server.mail.to("kim.ny@example.com")).toEqual([]);
    });

    it("takes the HMAC of the code given and compares it every time, against a dummy when there is no code", async () => {
      const key = new CountingKey(TEST_INSTALL_KEY.keyId, TEST_INSTALL_SECRET);
      const own = signInApp(pool.database, { clock: testClock(), options: { installKey: key } });
      const { person, code } = await withCode(own);
      const numbered = await signedIn(own, { personalIdentityNumber: PERSONAL_IDENTITY_NUMBERS[2] });
      const macsOf = async (body: Readonly<Record<string, unknown>>): Promise<number> => {
        const before = key.recoveryMacs;
        await signedOut.useRecoveryCode(own, { ...body, mobile: "070-174 06 26" });
        return key.recoveryMacs - before;
      };
      expect(await macsOf({ identifier: "okand.person@example.com", recoveryCode: code })).toBe(1);
      expect(await macsOf({ identifier: numbered.person.email, recoveryCode: code })).toBe(1);
      expect(await macsOf({ identifier: person.email, recoveryCode: wrongCode(code) })).toBe(1);
      expect(await macsOf({ identifier: person.email, recoveryCode: code })).toBe(1);
      expect((await identityOf(person.id)).mobile).toBe("070-174 06 26");
    });

    it("uses a code once when two changes use it at once: the second finds it used", async () => {
      const { person, code } = await withCode();
      const held = appPoolHolding(db, 4, /access\.use_recovery_code/);
      try {
        const holding = signInApp(held.database, { clock: server.clock });
        const running = signedOut.useRecoveryCode(holding, { identifier: person.email, recoveryCode: code, mobile: "070-174 06 27" });
        await untilAtGate(held.gate, running);
        expect((await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode: code, mobile: "070-174 06 28" })).status).toBe(204);
        held.gate.open();
        expect(await jsonOf(await running, 422)).toEqual(RECOVERY_FAILED);
        expect((await identityOf(person.id)).mobile).toBe("070-174 06 28");
      } finally {
        await held.pool.end();
      }
    });

    it("opens no change, and sends no code, when the recovery code was used since it was checked", async () => {
      const { person, code } = await withCode();
      const held = appPoolHolding(db, 4, /access\.open_email_change/);
      try {
        const holding = signInApp(held.database, { clock: server.clock });
        const running = signedOut.useRecoveryCode(holding, { identifier: person.email, recoveryCode: code, email: "lova.ny@example.com" });
        await untilAtGate(held.gate, running);
        expect((await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode: code, mobile: "070-174 06 29" })).status).toBe(204);
        held.gate.open();
        expect(await jsonOf(await running, 422)).toEqual(RECOVERY_FAILED);
        expect(holding.mail.messages).toEqual([]);
        expect((await superuser.query("SELECT 1 FROM access.email_changes WHERE identity_id = $1", [person.id])).rowCount).toBe(0);
      } finally {
        await held.pool.end();
      }
    });

    it("sets no address when the recovery code was used between the second call's check and its use", async () => {
      const { person, code } = await withCode();
      expect((await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode: code, email: "maja.ny@example.com" })).status).toBe(204);
      const emailCode = server.mail.emailCodeTo("maja.ny@example.com");
      const held = appPoolHolding(db, 4, /access\.use_email_change/);
      try {
        const holding = signInApp(held.database, { clock: server.clock });
        const running = signedOut.useRecoveryCode(holding, { identifier: person.email, recoveryCode: code, emailCode });
        await untilAtGate(held.gate, running);
        expect((await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode: code, mobile: "070-174 06 30" })).status).toBe(204);
        held.gate.open();
        expect(await jsonOf(await running, 422)).toEqual(RECOVERY_FAILED);
        expect(await identityOf(person.id)).toEqual({ email: person.email, mobile: "070-174 06 30" });
      } finally {
        await held.pool.end();
      }
    });

    it("checks a code made under an old key under its row's key id while that old key's file is given, and fits it to no code without it", async () => {
      // After a change of install secret: key id 10, with and without the old key file of key id 9, the test install key.
      const secret = Buffer.from("the new made-up install secret of a test of recovery codes, which no install holds", "utf8");
      const rotated = signInApp(pool.database, { clock: server.clock, options: { installKey: new InstallKey(10, secret, [TEST_INSTALL_KEY]) } });
      const withoutOld = signInApp(pool.database, { clock: server.clock, options: { installKey: new InstallKey(10, secret) } });
      const keyIdOf = async (person: string) =>
        (await superuser.query<{ key_id: number }>("SELECT key_id FROM access.recovery_codes WHERE identity_id = $1", [person])).rows.map((row) => row.key_id);

      const { person, code } = await withCode();
      expect(await keyIdOf(person.id)).toEqual([9]);
      expect(await jsonOf(await signedOut.useRecoveryCode(withoutOld, { identifier: person.email, recoveryCode: code, mobile: "070-174 06 33" }), 422)).toEqual(RECOVERY_FAILED);
      expect(await jsonOf(await signedOut.useRecoveryCode(rotated, { identifier: person.email, recoveryCode: wrongCode(code), mobile: "070-174 06 33" }), 422)).toEqual(RECOVERY_FAILED);
      expect(await codeUsedAt(person.id)).toEqual([null]);
      expect((await signedOut.useRecoveryCode(rotated, { identifier: person.email, recoveryCode: code, mobile: "070-174 06 33" })).status).toBe(204);
      expect((await identityOf(person.id)).mobile).toBe("070-174 06 33");

      // The e-mail path: the change opens under key id 10 while it waits on a code of key id 9, and both check.
      const other = await withCode();
      expect((await signedOut.useRecoveryCode(rotated, { identifier: other.person.email, recoveryCode: other.code, email: "jonna.ny@example.com" })).status).toBe(204);
      const emailCode = rotated.mail.emailCodeTo("jonna.ny@example.com");
      expect((await superuser.query<{ key_id: number }>("SELECT key_id FROM access.email_changes WHERE identity_id = $1", [other.person.id])).rows).toEqual([{ key_id: 10 }]);
      expect(await jsonOf(await signedOut.useRecoveryCode(withoutOld, { identifier: other.person.email, recoveryCode: other.code, emailCode }), 422)).toEqual(RECOVERY_FAILED);
      expect((await signedOut.useRecoveryCode(rotated, { identifier: other.person.email, recoveryCode: other.code, emailCode })).status).toBe(204);
      expect((await identityOf(other.person.id)).email).toBe("jonna.ny@example.com");

      // A code made under the new key checks without the old key's file.
      const third = await withCode(rotated);
      expect(await keyIdOf(third.person.id)).toEqual([10]);
      expect((await signedOut.useRecoveryCode(withoutOld, { identifier: third.person.email, recoveryCode: third.code, mobile: "070-174 06 34" })).status).toBe(204);
    });

    it("takes one change per call: a mobile number, an e-mail address or the e-mail code", async () => {
      const { person, code } = await withCode();
      const none = await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode: code });
      expect(await jsonOf(none, 400)).toMatchObject({ code: "invalid-request", errors: [{ code: "missing-field", pointer: "/mobile" }] });
      const two = await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode: code, mobile: "070-174 06 31", email: "nora.ny@example.com" });
      expect(await jsonOf(two, 400)).toMatchObject({ code: "invalid-request", errors: [{ code: "invalid-value", pointer: "/email" }] });
      const malformed = await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode: `${code}-AB`, mobile: "070-174 06 31" });
      expect(await jsonOf(malformed, 400)).toMatchObject({ code: "invalid-request", errors: [{ code: "bad-format", pointer: "/recoveryCode" }] });
      expect(await codeUsedAt(person.id)).toEqual([null]);
    });

    it("is refused with mail-not-configured for a new address on an install with no mail, before anything counts; the mobile number still changes", async () => {
      const mailless = signInApp(pool.database, { clock: testClock(), mail: "none" });
      const { person, code } = await withCode(mailless);
      const before = await personRows(person.id);
      expect(await jsonOf(await signedOut.useRecoveryCode(mailless, { identifier: person.email, recoveryCode: code, email: "olle.ingen@example.com" }), 422)).toEqual({
        type: "about:blank",
        title: "Unprocessable Content",
        status: 422,
        detail: "Installationen har ingen e-post inställd, så ingen kod kan skickas till en ny e-postadress. Den som driver installationen ställer in e-posten (deploy/README.md).",
        code: "mail-not-configured",
      });
      expect(await personRows(person.id)).toBe(before);
      expect(await counterOf(person.email)).toEqual([]);
      expect((await signedOut.useRecoveryCode(mailless, { identifier: person.email, recoveryCode: code, mobile: "070-174 06 32" })).status).toBe(204);
      expect((await identityOf(person.id)).mobile).toBe("070-174 06 32");
    });
  });

  describe("the recovery counter", () => {
    it("counts each failure under its identifier, for a known and an unknown one alike, with the delays of the password step; a right code gives back its own count", async () => {
      const own = signInApp(pool.database, { clock: testClock() });
      const { person, code } = await withCode(own);
      const known: Seen[] = [];
      const unknown: Seen[] = [];
      for (let attempt = 1; attempt <= 6; attempt += 1) {
        known.push(await seen(await signedOut.useRecoveryCode(own, { identifier: person.email, recoveryCode: wrongCode(code), mobile: "070-174 06 33" })));
        unknown.push(await seen(await signedOut.useRecoveryCode(own, { identifier: "ingen.annan@example.com", recoveryCode: code, mobile: "070-174 06 33" })));
      }
      expect(known).toEqual([FAILED, FAILED, FAILED, FAILED, FAILED, wait(1)]);
      expect(unknown).toEqual(known);
      // The right code waits too, and is not used.
      expect(await seen(await signedOut.useRecoveryCode(own, { identifier: person.email, recoveryCode: code, mobile: "070-174 06 34" }))).toEqual(wait(1));
      expect(await codeUsedAt(person.id)).toEqual([null]);
      own.clock.advance(SECOND);
      expect((await signedOut.useRecoveryCode(own, { identifier: person.email, recoveryCode: code, mobile: "070-174 06 34" })).status).toBe(204);
      expect(await counterOf(person.email)).toEqual([{ failures: 5, identity_id: person.id }]);
      expect(await counterOf("ingen.annan@example.com")).toEqual([{ failures: 5, identity_id: null }]);
    });

    it("takes a right code as no failure: the second call, right after the first, waits for none", async () => {
      const own = signInApp(pool.database, { clock: testClock() });
      const { person, code } = await withCode(own);
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        expect(await seen(await signedOut.useRecoveryCode(own, { identifier: person.email, recoveryCode: wrongCode(code), mobile: "070-174 06 36" }))).toEqual(FAILED);
      }
      // Past the wait that the fifth failure set.
      own.clock.advance(2 * MINUTE);
      expect((await signedOut.useRecoveryCode(own, { identifier: person.email, recoveryCode: code, email: "rut.ny@example.com" })).status).toBe(204);
      // At once: the last failure is still the fifth, two minutes ago.
      const emailCode = own.mail.emailCodeTo("rut.ny@example.com");
      expect((await signedOut.useRecoveryCode(own, { identifier: person.email, recoveryCode: code, emailCode })).status).toBe(204);
      expect((await identityOf(person.id)).email).toBe("rut.ny@example.com");
    });

    it("counts a wrong e-mail code of the second call too", async () => {
      const own = signInApp(pool.database, { clock: testClock() });
      const { person, code } = await withCode(own);
      expect((await signedOut.useRecoveryCode(own, { identifier: person.email, recoveryCode: code, email: "pia.ny@example.com" })).status).toBe(204);
      const emailCode = own.mail.emailCodeTo("pia.ny@example.com");
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        expect((await signedOut.useRecoveryCode(own, { identifier: person.email, recoveryCode: code, emailCode: wrongSix(emailCode) })).status).toBe(422);
      }
      expect(await counterOf(person.email)).toEqual([{ failures: 2, identity_id: person.id }]);
    });

    it("stops every recovery by an identifier at 100 failures until the hour has passed, and records the lock in Kontoaktivitet once", async () => {
      const own = signInApp(pool.database, { clock: testClock() });
      const { person, code } = await withCode(own);
      const at = own.clock.now();
      await owner.query(
        "INSERT INTO access.attempt_counters (subject, kind, window_started_at, failures, last_failure_at, identity_id) VALUES ($1, 'recovery', $2, 99, $3, $4)",
        [formSubject(TEST_INSTALL_KEY, person.email), new Date(at.getTime() - 20 * MINUTE), new Date(at.getTime() - 2 * MINUTE), person.id],
      );
      expect(await seen(await signedOut.useRecoveryCode(own, { identifier: person.email, recoveryCode: wrongCode(code), mobile: "070-174 06 35" }))).toEqual(FAILED);
      own.clock.advance(MINUTE);
      expect(await seen(await signedOut.useRecoveryCode(own, { identifier: person.email, recoveryCode: code, mobile: "070-174 06 35" }))).toEqual(wait(39 * 60));
      await own.app.afterAnswer.idle();
      const events = await superuser.query<{ kind: string; details: Record<string, unknown> }>(
        "SELECT kind, details FROM access.account_events WHERE identity_id = $1 AND kind = 'recovery-locked'",
        [person.id],
      );
      expect(events.rows).toEqual([{ kind: "recovery-locked", details: { until: new Date(at.getTime() + 40 * MINUTE).toISOString() } }]);
      expect(await codeUsedAt(person.id)).toEqual([null]);
      own.clock.advance(39 * MINUTE);
      expect((await signedOut.useRecoveryCode(own, { identifier: person.email, recoveryCode: code, mobile: "070-174 06 35" })).status).toBe(204);
    });

    it("sends the same statements in the counting transaction for an unknown identifier, an identity with no code, one with a personnummer and a wrong code", async () => {
      await onAnInstallOfItsOwn(async (database, installOwner) => {
        const statements: string[] = [];
        // The anonymous transactions: the counting one, and a lock's; the person's own come after a right code, or the answer.
        const recording: Database = {
          ...database,
          write: (settings, work) =>
            database.write(settings, (tx) =>
              work(
                settings.actorId !== undefined
                  ? tx
                  : {
                      query: <Row extends QueryResultRow>(text: string, values?: readonly unknown[]) => {
                        statements.push(text);
                        return tx.query<Row>(text, values);
                      },
                    },
              ),
            ),
        };
        const own = signInApp(recording, { clock: testClock() });
        const [person, codeless, numbered] = await Promise.all([
          addSignInIdentity(installOwner),
          addSignInIdentity(installOwner),
          addSignInIdentity(installOwner, { personalIdentityNumber: PERSONAL_IDENTITY_NUMBERS[0] }),
        ]);
        people.push(person, codeless, numbered);
        const code = await makeRecoveryCode(own, (await signIn(own, person)).session, person.password);
        const tries = [
          { identifier: "ingen.sadan.alls@example.com", recoveryCode: code },
          { identifier: codeless.email, recoveryCode: code },
          { identifier: numbered.email, recoveryCode: code },
          { identifier: person.email, recoveryCode: wrongCode(code) },
        ];
        const sent: string[][] = [];
        for (const attempt of tries) {
          statements.length = 0;
          expect(await seen(await signedOut.useRecoveryCode(own, { ...attempt, mobile: "070-174 06 37" }))).toEqual(FAILED);
          sent.push([...statements]);
        }
        const [first, ...others] = sent;
        expect(first?.some((text) => text.includes("access.recovery_code_for"))).toBe(true);
        for (const other of others) {
          expect(other).toEqual(first);
        }
        await own.app.afterAnswer.idle();
      });
    });

    it("writes the lock's Kontoaktivitet only after the answer", async () => {
      const { person, code } = await withCode();
      const held = gate();
      const order: string[] = [];
      // The person's own writes wait at the gate: in a refused recovery, only its Kontoaktivitet is such a write.
      const holding: Database = {
        ...pool.database,
        write: async (settings, work) => {
          if (settings.actorId === person.id) {
            order.push("entry");
            await held.pass();
          }
          return pool.database.write(settings, work);
        },
      };
      const own = signInApp(holding, { clock: testClock() });
      const at = own.clock.now();
      await owner.query(
        "INSERT INTO access.attempt_counters (subject, kind, window_started_at, failures, last_failure_at, identity_id) VALUES ($1, 'recovery', $2, 99, $3, $4)",
        [formSubject(TEST_INSTALL_KEY, person.email), new Date(at.getTime() - 20 * MINUTE), new Date(at.getTime() - 2 * MINUTE), person.id],
      );
      const answer = await answeredWithin(signedOut.useRecoveryCode(own, { identifier: person.email, recoveryCode: wrongCode(code), mobile: "070-174 06 38" }), 5000);
      order.push("answer");
      expect(answer === "no answer" ? answer : answer.status).toBe(422);
      await held.reached;
      expect(await eventsOf(person.id, ["recovery-locked"])).toEqual([]);
      held.open();
      await own.app.afterAnswer.idle();
      expect(order).toEqual(["answer", "entry"]);
      expect(await eventsOf(person.id, ["recovery-locked"])).toEqual(["recovery-locked"]);
    });

    it("writes no recovery-locked for a personnummer's identifier, which no recovery code is used with", async () => {
      await onAnInstallOfItsOwn(async (database, installOwner) => {
        const own = signInApp(database, { clock: testClock() });
        const person = await addSignInIdentity(installOwner, { personalIdentityNumber: PERSONAL_IDENTITY_NUMBERS[0] });
        people.push(person);
        const at = own.clock.now();
        await installOwner.query(
          "INSERT INTO access.attempt_counters (subject, kind, window_started_at, failures, last_failure_at, identity_id) VALUES ($1, 'recovery', $2, 99, $3, $4)",
          [formSubject(TEST_INSTALL_KEY, PERSONAL_IDENTITY_NUMBERS[0]), new Date(at.getTime() - 20 * MINUTE), new Date(at.getTime() - 2 * MINUTE), person.id],
        );
        const tried = { identifier: PERSONAL_IDENTITY_NUMBERS[0], recoveryCode: "AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AA", mobile: "070-174 06 39" };
        expect(await seen(await signedOut.useRecoveryCode(own, tried))).toEqual(FAILED);
        own.clock.advance(MINUTE);
        // The personnummer's form is locked, and the e-mail address's is not.
        expect(await seen(await signedOut.useRecoveryCode(own, tried))).toEqual(wait(39 * 60));
        expect(await seen(await signedOut.useRecoveryCode(own, { ...tried, identifier: person.email }))).toEqual(FAILED);
        await own.app.afterAnswer.idle();
        const events = await installOwner.query("SELECT 1 FROM access.account_events WHERE identity_id = $1 AND kind = 'recovery-locked'", [person.id]);
        expect(events.rowCount).toBe(0);
      });
    });

    it("stops an identifier that names no identity at 100 failures the same way, with the same answers, and writes no Kontoaktivitet", async () => {
      const own = signInApp(pool.database, { clock: testClock() });
      const { code } = await withCode(own);
      const at = own.clock.now();
      const unknown = "ingen.alls.har.den@example.com";
      await owner.query("INSERT INTO access.attempt_counters (subject, kind, window_started_at, failures, last_failure_at) VALUES ($1, 'recovery', $2, 99, $3)", [
        formSubject(TEST_INSTALL_KEY, unknown),
        new Date(at.getTime() - 20 * MINUTE),
        new Date(at.getTime() - 2 * MINUTE),
      ]);
      const events = await superuser.query<{ count: number }>("SELECT count(*)::int AS count FROM access.account_events WHERE kind = 'recovery-locked'");
      expect(await seen(await signedOut.useRecoveryCode(own, { identifier: unknown, recoveryCode: code, mobile: "070-174 06 36" }))).toEqual(FAILED);
      own.clock.advance(MINUTE);
      expect(await seen(await signedOut.useRecoveryCode(own, { identifier: unknown, recoveryCode: code, mobile: "070-174 06 36" }))).toEqual(wait(39 * 60));
      await own.app.afterAnswer.idle();
      expect((await superuser.query<{ count: number }>("SELECT count(*)::int AS count FROM access.account_events WHERE kind = 'recovery-locked'")).rows).toEqual(events.rows);
    });
  });

  it("leaves no token in an answer or a report, and no recovery code, code, password or secret in clear in the database", async () => {
    for (const each of signInApps()) {
      await each.app.afterAnswer.idle();
    }
    expectNoTokensFromSignInApps();
    // Every recovery code that an answer showed, as it was shown and without its hyphens.
    const shown = signInApps().flatMap((each) => each.bodies.flatMap((body) => [...body.matchAll(/[A-Z2-7]{4}(-[A-Z2-7]{4}){5}-[A-Z2-7]{2}/g)].map((match) => match[0])));
    expect(shown.length).toBeGreaterThan(10);
    const codes = signInApps().flatMap((each) => each.mail.messages.flatMap((message) => message.text.split("\n").filter((line) => /^[0-9]{6}$/.test(line))));
    expect(codes.length).toBeGreaterThan(0);
    await expectNoSecretsAtRestFromSignInApps(db, {
      passwords: [...people.map((person) => person.password), ...shown, ...shown.map((code) => code.replaceAll("-", ""))],
      codes,
    });
  });
});
