// SPDX-License-Identifier: AGPL-3.0-only

// The owner's two rules for an e-mail address (2026-11-09), by the API, where
// the issue says nothing:
//
// - An address that can become an identity's, or a work e-mail that a
//   disconnect invites, holds no character whose case fold is not its lower
//   case, in NFC: ß, ẞ, ς, ſ, µ, the ligatures, the Cherokee letters and
//   every other such character. casefold() makes straße.example into
//   strasse.example, which IDNA2008 keeps apart, so such an address would
//   share an identity's place with another mailbox. completeSetup,
//   inviteUser, updateUser's and updateMyMembership's work e-mail refuse it,
//   400 bad-format, and change nothing. acceptInvitation takes no address.
// - An address that NortFox sends mail to has a local part in ASCII, since a
//   relay without SMTPUTF8 must not take another (RFC 6531): inviteUser's
//   address and the work e-mail refuse one, 400 bad-format. Its domain may be
//   internationalised: nodemailer sends it as its A-label. completeSetup
//   still takes such a local part. createCompany copies it into the owner's
//   work e-mail, as migration 0009 filled the work e-mail, so
//   disconnectUserIdentity refuses such a work e-mail, 422
//   work-email-not-mailable, sends no mail and changes nothing. So no mail
//   goes to such a local part in this part.
//
// The sign-in keeps folding: a known identity signs in with its address in
// any letter case, also with ß for ss.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, problemIn, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { asMember } from "../../../test/memberships.ts";
import {
  TEST_ORIGIN,
  addSignInIdentity,
  challengeOf,
  expectNoSecretsAtRestFromSignInApps,
  expectNoTokensFromSignInApps,
  jsonOf,
  passwordStep,
  postAsBrowser,
  signInApp,
  testClock,
  writeAs,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { apiCompany, calls, newMember, sessionIn, type ApiCompany } from "../../../test/users.ts";
import { base32Decode } from "../../auth/totp.ts";
import { createSetupLink } from "../../setup.ts";

/** Addresses with a character whose case fold is not its lower case, each with an ASCII local part or not. */
const FOLD_TWINS = [
  "karin.lund@straße.example",
  "karin.lund@παράδειγμας.example",
  "karin.straße@example.com",
  "\u{17F}ven.ek@example.com",
  "\u{FB01}a.strand@example.com",
  "\u{AB70}@example.com",
  "\u{B5}@example.com",
];

/** Addresses with a character outside ASCII in the local part, and none whose fold is not its lower case. */
const WIDE_LOCAL_PARTS = ["kärin.lund@example.com", "åsa.lind@exämple.test", "\u{212A}arin.lund@example.com"];

/** More local parts outside ASCII: a symbol, an emoji and punctuation. */
const SYMBOL_LOCAL_PARTS = ["\u{1F600}@example.com", "anna☃berg@example.com", "o’brien@example.com", "col·lecta@example.com"];

/** The one field problem of an address that the rules refuse. */
function badFormatAt(pointer: string): unknown {
  return [{ code: "bad-format", detail: expect.stringContaining(`Fältet ${pointer} har inte formatet email`) as unknown, pointer, data: { format: "email" } }];
}

/**
 * Addresses all in ASCII that are not one mailbox: two dots in a row, a
 * comma, and an underscore in the domain. z.regexes.unicodeEmail, which
 * completeSetup took before, takes each, so an install from before can hold
 * one as a work e-mail.
 */
const NOT_ONE_MAILBOX = ["anna..lind@example.com", "anna,lind@example.com", "anna.lind@exa_mple.com"];

/** A disconnect's refusal of a work e-mail that NortFox does not mail: its local part outside ASCII, or not one mailbox. */
const NOT_MAILABLE: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail:
    "Användarens e-postadress i arbetet är ingen som NortFox skickar en inbjudan till: en enda brevlåda, med den lokala delen, före @, i ASCII. Ange först en annan e-postadress i arbetet med updateUser.",
  code: "work-email-not-mailable",
  pointer: "/memberId",
};

/** Every row that a refused disconnect could have changed. */
async function rowsOf(superuser: Client): Promise<string> {
  const found = await superuser.query<{ rows: string }>(
    `SELECT pg_catalog.jsonb_build_array(
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.memberships AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.invitations AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.invitation_links AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.contact_company_id, t.membership_id) FROM access.membership_contacts AS t),
       (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.sessions AS t WHERE t.ended_at IS NOT NULL),
       (SELECT count(*) FROM audit.history),
       (SELECT count(*) FROM ledger.idempotency_keys),
       (SELECT count(*) FROM access.idempotency_keys)
     )::text AS rows`,
  );
  return found.rows[0]?.rows ?? "";
}

describe("the owner's rules for an e-mail address, by the API", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let company: ApiCompany;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    company = await apiCompany(server, { app, owner });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  async function memberCount(): Promise<number> {
    return Number((await superuser.query<{ n: string }>("SELECT count(*) AS n FROM access.memberships WHERE company_id = $1", [company.id])).rows[0]?.n);
  }

  async function workEmailOf(membership: string): Promise<string | null | undefined> {
    return (await superuser.query<{ work_email: string | null }>("SELECT work_email FROM access.membership_contacts WHERE membership_id = $1", [membership])).rows[0]?.work_email;
  }

  it("inviteUser refuses an address with a fold twin or a local part outside ASCII, sends no mail and makes no member", async () => {
    const members = await memberCount();
    const mails = server.mail.messages.length;
    for (const email of [...FOLD_TWINS, ...WIDE_LOCAL_PARTS]) {
      const answer = await calls.inviteUser(server, company.session, { firstName: "Karin", lastName: "Lund", email });
      expect(answer.status, email).toBe(400);
      expect((await problemIn(answer)).errors, email).toEqual(badFormatAt("/email"));
    }
    expect(server.mail.messages).toHaveLength(mails);
    expect(await memberCount()).toBe(members);
    // An internationalised domain is taken, with the local part in ASCII.
    const invited = await calls.inviteUser(server, company.session, { firstName: "Karin", lastName: "Lund", email: "karin.lund@exämple.test" });
    expect(invited.status).toBe(201);
    expect(server.mail.to("karin.lund@exämple.test")).toHaveLength(1);
  });

  it("updateUser refuses such a work e-mail and keeps the one the member has", async () => {
    const member = await newMember(server, { app, owner }, company);
    const before = await workEmailOf(member.id);
    expect(before).toBe(member.person.email);
    for (const workEmail of [...FOLD_TWINS, ...WIDE_LOCAL_PARTS]) {
      const answer = await calls.updateUser(server, company.session, member.id, { workEmail });
      expect(answer.status, workEmail).toBe(400);
      expect((await problemIn(answer)).errors, workEmail).toEqual(badFormatAt("/workEmail"));
    }
    expect(await workEmailOf(member.id)).toBe(before);
    const changed = await jsonOf<{ workEmail?: string }>(await calls.updateUser(server, company.session, member.id, { workEmail: "gunnar.holm@bücher.example" }));
    expect(changed.workEmail).toBe("gunnar.holm@bücher.example");
  });

  it("updateMyMembership refuses such a work e-mail and keeps the one the person has", async () => {
    const path = `/v1/me/companies/${company.id}`;
    const before = await workEmailOf(company.membership);
    for (const workEmail of [...FOLD_TWINS, ...WIDE_LOCAL_PARTS]) {
      const answer = await writeAs(server, company.session, "PATCH", path, { workEmail });
      expect(answer.status, workEmail).toBe(400);
      expect((await problemIn(answer)).errors, workEmail).toEqual(badFormatAt("/workEmail"));
    }
    expect(await workEmailOf(company.membership)).toBe(before);
    const changed = await jsonOf<{ workEmail?: string }>(await writeAs(server, company.session, "PATCH", path, { workEmail: "alva.arbete@exämple.test" }));
    expect(changed.workEmail).toBe("alva.arbete@exämple.test");
  });

  it("disconnectUserIdentity refuses a work e-mail whose local part is outside ASCII, which createCompany's copy can hold, or that is not one mailbox, mails nothing and changes nothing", async () => {
    const member = await newMember(server, { app, owner }, company);
    for (const workEmail of [...WIDE_LOCAL_PARTS, ...SYMBOL_LOCAL_PARTS, ...NOT_ONE_MAILBOX]) {
      // As createCompany copies the person's own address, and as migration 0009 filled the work e-mail.
      await asMember(app, company.id, company.asOwner, "UPDATE access.membership_contacts SET work_email = $2 WHERE membership_id = $1", [member.id, workEmail]);
      const before = await rowsOf(superuser);
      const mails = server.mail.messages.length;
      expect(await jsonOf<ProblemBody>(await calls.disconnectUserIdentity(server, company.session, member.id), 422), workEmail).toEqual(NOT_MAILABLE);
      expect(await rowsOf(superuser), workEmail).toEqual(before);
      await server.app.afterAnswer.idle();
      expect(server.mail.messages, workEmail).toHaveLength(mails);
    }
    // The way on that the refusal names: a work e-mail in ASCII before the @, set with updateUser. The disconnect then mails it, after the answer.
    expect((await calls.updateUser(server, company.session, member.id, { workEmail: "karin.arbete@exämple.test" })).status).toBe(200);
    expect((await calls.disconnectUserIdentity(server, company.session, member.id)).status).toBe(200);
    await server.app.afterAnswer.idle();
    expect(server.mail.to("karin.arbete@exämple.test")).toHaveLength(1);
  });

  it("signs a known identity in with its address in any letter case, also with ß for ss, as before", async () => {
    const person = await addSignInIdentity(owner, { email: "anna.strasse@example.com" });
    for (const identifier of ["anna.strasse@example.com", "ANNA.STRASSE@EXAMPLE.COM", "Anna.Straße@Example.com", "anna.\u{17F}tra\u{DF}e@example.com"]) {
      expect(await challengeOf(await passwordStep(server, identifier, person.password)), identifier).toMatch(/^nfc_/);
    }
  });

  it("leaves no token in an answer and no secret at rest", async () => {
    expectNoTokensFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});

describe("the owner's rules for the first identity's address, by completeSetup", () => {
  let db: TestDatabase;
  let pool: AppPool;
  let owner: Client;
  let server: SignInApp;

  beforeAll(async () => {
    db = await freshDatabase();
    pool = appPool(db, 4);
    owner = await db.connect("owner");
    server = signInApp(pool.database, { clock: testClock() });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  it("refuses an address with a fold twin, makes no identity, and leaves the link working; a local part outside ASCII is taken", async () => {
    const link = await createSetupLink(pool.database, TEST_ORIGIN, server.clock.now());
    const path = `/v1/setup/${new URL(link.url).pathname.split("/").at(-1) ?? ""}`;
    for (const email of FOLD_TWINS) {
      const answer = await postAsBrowser(server, path, { firstName: "Alva", lastName: "Berg", email, password: "första-lösenordet-20" });
      expect(answer.status, email).toBe(400);
      expect((await problemIn(answer)).errors, email).toEqual(badFormatAt("/email"));
    }
    expect((await owner.query("SELECT 1 FROM access.identities")).rowCount).toBe(0);
    const made = await jsonOf<{ user: { email: string } }>(
      await postAsBrowser(server, path, { firstName: "Åsa", lastName: "Lind", email: "åsa.lind@exämple.test", password: "första-lösenordet-20" }),
      201,
    );
    expect(made.user.email).toBe("åsa.lind@exämple.test");
  });
});

describe("the owner's rule of ASCII at a disconnect of the first identity, whose address completeSetup took", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    server = signInApp(pool.database, { clock: testClock(new Date()) });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  it("refuses to disconnect the owner while their work e-mail, createCompany's copy of their address, has a local part outside ASCII, and mails nothing", async () => {
    const password = "första-lösenordet-20";
    const link = await createSetupLink(pool.database, TEST_ORIGIN, server.clock.now());
    const path = `/v1/setup/${new URL(link.url).pathname.split("/").at(-1) ?? ""}`;
    const made = await jsonOf<{ user: { id: string; email: string }; totpEnrolment: { otpauthUri: string } }>(
      await postAsBrowser(server, path, { firstName: "Åsa", lastName: "Lind", email: "åsa.lind@exämple.test", password }),
      201,
    );
    const totpSecret = base32Decode(new URL(made.totpEnrolment.otpauthUri).searchParams.get("secret") ?? "") ?? Buffer.alloc(0);
    const first: TestIdentity = { id: made.user.id, email: made.user.email, password, totpSecret };
    const company = await apiCompany(server, { app, owner }, "Testbolaget Alfa AB", first);
    const contacts = await superuser.query<{ work_email: string }>("SELECT work_email FROM access.membership_contacts WHERE membership_id = $1", [company.membership]);
    expect(contacts.rows).toEqual([{ work_email: "åsa.lind@exämple.test" }]);
    // A second system administrator disconnects the owner.
    const admin = await newMember(server, { app, owner }, company);
    expect((await calls.updateUser(server, company.session, admin.id, { adminLevel: "admin" })).status).toBe(200);
    const session = await sessionIn(server, admin.person, company.id);
    const before = await rowsOf(superuser);
    const mails = server.mail.messages.length;
    expect(await jsonOf<ProblemBody>(await calls.disconnectUserIdentity(server, session, company.membership), 422)).toEqual(NOT_MAILABLE);
    expect(await rowsOf(superuser)).toEqual(before);
    await server.app.afterAnswer.idle();
    expect(server.mail.messages).toHaveLength(mails);
    // With a work e-mail in ASCII before the @, the disconnect and a resend mail that address alone, after their answers.
    expect((await calls.updateUser(server, session, company.membership, { workEmail: "asa.lind@exämple.test" })).status).toBe(200);
    expect((await calls.disconnectUserIdentity(server, session, company.membership)).status).toBe(200);
    expect((await calls.resendInvitation(server, session, company.membership)).status).toBe(204);
    await server.app.afterAnswer.idle();
    expect(server.mail.to("asa.lind@exämple.test")).toHaveLength(2);
    expect(server.mail.to("åsa.lind@exämple.test")).toEqual([]);
  });
});
