// SPDX-License-Identifier: AGPL-3.0-only

// The first and the last name of a person through the API (issue 243). A
// person who has both gets the whole name and the two in every answer with a
// user, and one with only a whole name, from before the two fields, gets
// that name and neither of them, and the same status. The user list, the
// behandlingshistorik and the mails show the whole name. A new invitation,
// sent again or by a disconnect, keeps the two names of the one before. On
// an install that is upgraded, an open invitation shows only the whole name
// it was sent to, and is accepted, sent again or stopped as before. The
// people and the companies are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, callTool, mcpClient, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { freeNumber } from "../../../test/bankid.ts";
import { emptyDatabase, freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { addCompanyWithOwner } from "../../../test/ledger.ts";
import { addMembership, asMember, type Company } from "../../../test/memberships.ts";
import { mcpLogin } from "../../../test/oauth.ts";
import { openEmailChange, profile, resetTokenFor, secretOfUri, verification } from "../../../test/profile.ts";
import {
  MINUTE,
  addSignInIdentity,
  chooseCompany,
  expectNoSecretsAtRestFromSignInApps,
  getAs,
  jsonOf,
  signIn,
  signInApp,
  testClock,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { apiCompany, calls, invite, newMember, sessionIn, type ApiCompany } from "../../../test/users.ts";
import { newToken, tokenHash } from "../../auth/tokens.ts";
import { migrate, readMigrations } from "../../db/migrate.ts";

/** The migration that brings the two names. */
const MIGRATION = "0023_two_names.sql";

/** The name of the person who has both, whose last name is two words: no program can tell where it starts. */
const ELIN = { firstName: "Elin", lastName: "Sten Kilvant" } as const;
const ELINS_NAMES = { name: "Elin Sten Kilvant", ...ELIN } as const;

/** The user of an answer: the person's names, with every field that is there. */
interface Named {
  readonly id: string;
  readonly name: string;
  readonly firstName?: string;
  readonly lastName?: string;
}

/** The names of a user or of an invitation, with only the fields that the answer has. */
function namesIn(answer: Named | Omit<Named, "id">): Readonly<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(answer).filter(([field]) => field === "name" || field === "firstName" || field === "lastName"));
}

/** The first line of the last mail to `to`, which greets the person. */
function greetingTo(server: SignInApp, to: string): string | undefined {
  return server.mail.lastTo(to).text.split("\n")[0];
}

/** Accepts the invitation of `token` as a new identity with the two names, and gives its answer's names and the person, who can sign in. */
async function acceptAsNew(
  server: SignInApp,
  token: string,
  email: string,
  names: { readonly firstName: string; readonly lastName: string },
): Promise<{ readonly names: Readonly<Record<string, unknown>>; readonly person: TestIdentity }> {
  const password = `lösenord-för-${names.firstName}`;
  const accepted = await jsonOf<{ user: Named; totpEnrolment: { otpauthUri: string } }>(await calls.acceptInvitation(server, token, { newIdentity: { ...names, password } }));
  return { names: namesIn(accepted.user), person: { id: accepted.user.id, email, password, totpSecret: secretOfUri(accepted.totpEnrolment.otpauthUri) } };
}

describe("the two names in the API", () => {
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
    // The database stamps an invitation's time with its own clock, so the server's starts at the same time.
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    company = await apiCompany(server, { app, owner });
  });

  afterAll(async () => {
    await expectNoSecretsAtRestFromSignInApps(db);
    await pool.pool.end();
    await db.close();
  });

  /** Elin, invited to `email` with both names, who accepts as a new identity: the member's id, the person, and the names of the acceptance's answer. */
  async function anElin(email: string): Promise<{ readonly id: string; readonly person: TestIdentity; readonly names: Readonly<Record<string, unknown>> }> {
    const member = await jsonOf<{ id: string }>(await calls.inviteUser(server, company.session, { ...ELIN, email }), 201);
    return { id: member.id, ...(await acceptAsNew(server, server.mail.invitationTokenTo(email), email, ELIN)) };
  }

  /** The names of every answer with a user that `person`, a member of the company, gets, with what gave it. Each answers 200. */
  async function everyAnswer(person: TestIdentity, newAddress: string): Promise<Readonly<Record<string, unknown>>> {
    server.clock.advance(MINUTE);
    const { session } = await signIn(server, person);
    const named = async (answer: Response): Promise<Readonly<Record<string, unknown>>> => namesIn((await jsonOf<{ user: Named }>(answer)).user);
    const before = await named(await getAs(server, session, "/v1/session"));
    const chosen = await named(await chooseCompany(server, session, company.id));
    const code = await openEmailChange(server, session, person.password, newAddress);
    return {
      "getSession in no company": before,
      selectCompany: chosen,
      "getSession in a company": await named(await getAs(server, session, "/v1/session")),
      getMe: await named(await getAs(server, session, "/v1/me")),
      "updateMe of the language": await named(await profile.updateMe(server, session, { language: "en" })),
      confirmPersonalEmail: await named(await profile.confirmPersonalEmail(server, session, code)),
      addPersonalIdentityNumber: await named(
        await profile.addPersonalIdentityNumber(server, session, { personalIdentityNumber: await freeNumber(owner), password: person.password }),
      ),
    };
  }

  it("gives the whole name and the two in every answer with a user, for a person who has both", async () => {
    const elin = await anElin("elin.svar@example.com");
    expect(elin.names).toEqual(ELINS_NAMES);
    const answers = await everyAnswer(elin.person, "elin.ny.adress@example.com");
    expect(Object.keys(answers)).toHaveLength(7);
    expect(answers).toEqual(Object.fromEntries(Object.keys(answers).map((from) => [from, ELINS_NAMES])));
  });

  it("gives the whole name alone, with the same status, for a person who has no more", async () => {
    // A person as an older install holds them: addSignInIdentity gives a whole name and neither part.
    const member = await newMember(server, { app, owner }, company);
    const answers = await everyAnswer(member.person, "alva.ny.adress@example.com");
    expect(Object.keys(answers)).toHaveLength(7);
    expect(answers).toEqual(Object.fromEntries(Object.keys(answers).map((from) => [from, { name: "Alva Berg" }])));
  });

  it("fills in both for a person who had only a whole name, and changes the whole name with them", async () => {
    const person = await addSignInIdentity(owner);
    server.clock.advance(MINUTE);
    const { session } = await signIn(server, person);
    const changed = await jsonOf<{ user: Named }>(await profile.updateMe(server, session, { ...ELIN, ...verification(person.password) }));
    expect(namesIn(changed.user)).toEqual(ELINS_NAMES);
    // A change of the last name sends both, and leaves the first as it was.
    const again = await jsonOf<{ user: Named }>(await profile.updateMe(server, session, { firstName: "Elin", lastName: "Kilvant", ...verification(person.password) }));
    expect(namesIn(again.user)).toEqual({ name: "Elin Kilvant", firstName: "Elin", lastName: "Kilvant" });
    const stored = await superuser.query("SELECT name, first_name, last_name FROM access.identities WHERE id = $1", [person.id]);
    expect(stored.rows).toEqual([{ name: "Elin Kilvant", first_name: "Elin", last_name: "Kilvant" }]);
  });

  it("shows the whole name in the user list, which gives neither part, and in the invitation's row of the history, beside the two", async () => {
    const { id } = await anElin("elin.lista@example.com");
    const listed = await jsonOf<{ items: Named[] }>(await calls.listUsers(server, company.session, "?limit=100"));
    const member = listed.items.find((item) => item.id === id);
    expect(namesIn(member ?? { name: "not listed" })).toEqual({ name: "Elin Sten Kilvant" });
    expect(namesIn(await jsonOf<Named>(await calls.getUser(server, company.session, id)))).toEqual({ name: "Elin Sten Kilvant" });
    const history = await superuser.query(
      `SELECT new_values->>'name' AS name, new_values->>'first_name' AS first, new_values->>'last_name' AS last
       FROM audit.history WHERE table_name = 'access.invitations' AND operation = 'INSERT' AND new_values->>'membership_id' = $1`,
      [id],
    );
    expect(history.rows).toEqual([{ name: "Elin Sten Kilvant", first: "Elin", last: "Sten Kilvant" }]);
  });

  it("greets with the whole name in the mail of an invitation, of a forgotten password and of a new address, where the change's own new name counts", async () => {
    const { person } = await anElin("elin.post@example.com");
    expect(greetingTo(server, person.email)).toBe("Hej Elin Sten Kilvant!");
    await resetTokenFor(server, person.email);
    expect(server.mail.lastTo(person.email).subject).toBe("Återställ ditt lösenord för NortFox");
    expect(greetingTo(server, person.email)).toBe("Hej Elin Sten Kilvant!");
    server.clock.advance(MINUTE);
    const { session } = await signIn(server, person);
    await openEmailChange(server, session, person.password, "elin.kod@example.com");
    expect(greetingTo(server, "elin.kod@example.com")).toBe("Hej Elin Sten Kilvant!");
    const both = await profile.updateMe(server, session, { firstName: "Elin", lastName: "Kilvant", email: "elin.kod.ny@example.com", ...verification(person.password) });
    expect(both.status).toBe(200);
    expect(greetingTo(server, "elin.kod.ny@example.com")).toBe("Hej Elin Kilvant!");
  });

  it("keeps both names in an invitation that is sent again, and in the one of a disconnect", async () => {
    const email = "elin.igen@example.com";
    const { id } = await jsonOf<{ id: string }>(await calls.inviteUser(server, company.session, { ...ELIN, email }), 201);
    const shown = async (): Promise<Readonly<Record<string, unknown>>> => {
      await server.app.afterAnswer.idle();
      return namesIn(await jsonOf<Named>(await calls.getInvitation(server, server.mail.invitationTokenTo(email))));
    };
    expect(await shown()).toEqual(ELINS_NAMES);
    expect((await calls.resendInvitation(server, company.session, id)).status).toBe(204);
    expect(await shown()).toEqual(ELINS_NAMES);
    // The person changes the name on the acceptance: a disconnect invites with the person's names, not with the old invitation's.
    await acceptAsNew(server, server.mail.invitationTokenTo(email), email, { firstName: "Elin", lastName: "Kilvant" });
    expect((await calls.disconnectUserIdentity(server, company.session, id)).status).toBe(200);
    expect(await shown()).toEqual({ name: "Elin Kilvant", firstName: "Elin", lastName: "Kilvant" });
    expect((await calls.resendInvitation(server, company.session, id)).status).toBe(204);
    expect(await shown()).toEqual({ name: "Elin Kilvant", firstName: "Elin", lastName: "Kilvant" });
    expect(server.mail.to(email)).toHaveLength(4);
  });

  it("invites with the whole name alone when a disconnected person has no more", async () => {
    const member = await newMember(server, { app, owner }, company);
    expect((await calls.disconnectUserIdentity(server, company.session, member.id)).status).toBe(200);
    await server.app.afterAnswer.idle();
    const shown = await jsonOf<Named>(await calls.getInvitation(server, server.mail.invitationTokenTo(member.person.email)));
    expect(namesIn(shown)).toEqual({ name: "Alva Berg" });
  });

  it("takes both names of inviteUser over MCP, and refuses one without the other and a whole name", async () => {
    const { tokens } = await mcpLogin(server, company.session, company.id, ["users"]);
    const client = await mcpClient(server.app, { token: tokens.access_token });
    try {
      const email = "elin.mcp@example.com";
      const invited = await callTool(client, "inviteUser", { ...ELIN, email, idempotencyKey: "invite-elin" });
      expect(invited).toMatchObject({ isError: false, structured: { name: "Elin Sten Kilvant", status: "invited" } });
      expect(namesIn(await jsonOf<Named>(await calls.getInvitation(server, server.mail.invitationTokenTo(email))))).toEqual(ELINS_NAMES);
      const half = await callTool(client, "inviteUser", { firstName: "Elin", email: "halv.mcp@example.com", idempotencyKey: "invite-half" });
      expect(half).toMatchObject({ isError: true, structured: { code: "invalid-request", errors: [{ code: "missing-field", pointer: "/lastName" }] } });
      const whole = await callTool(client, "inviteUser", { ...ELIN, name: "Elin Sten Kilvant", email: "hel.mcp@example.com", idempotencyKey: "invite-whole" });
      expect(whole).toMatchObject({ isError: true, structured: { code: "invalid-request", errors: [{ code: "unknown-field", pointer: "/name" }] } });
    } finally {
      await client.close();
    }
  });
});

describe("an install made before the two names, through the API", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  /** The company's owner, a person from before, and their session in the company. */
  let creator: TestIdentity;
  let company: Company;
  let session: string;
  /** The links of the open invitations that were sent before the migration, by address: each member's id and its token. */
  const sent = new Map<string, { readonly id: string; readonly token: string }>();

  /** Sends an invitation as the server did before the migration: a whole name, and no first or last. */
  async function sendWhole(name: string, email: string): Promise<void> {
    const id = await addMembership(app, owner, company, { status: "invited" });
    const [made] = await asMember<{ id: string }>(
      app,
      company.id,
      company.asOwner,
      "INSERT INTO access.invitations (company_id, membership_id, name, email) VALUES ($1, $2, $3, $4) RETURNING id",
      [company.id, id, name, email],
    );
    const token = newToken("invitation");
    await asMember(app, company.id, company.asOwner, "SELECT access.issue_invitation_link($1, $2, 'Testbolaget Alfa AB', 'Alva Berg', pg_catalog.clock_timestamp())", [
      tokenHash(token),
      made?.id,
    ]);
    sent.set(email, { id, token });
  }

  /** The invitation that was sent to `email` before the migration. */
  function sentTo(email: string): { readonly id: string; readonly token: string } {
    const found = sent.get(email);
    if (found === undefined) {
      throw new Error(`No invitation was sent to ${email} before the migration.`);
    }
    return found;
  }

  beforeAll(async () => {
    db = await emptyDatabase();
    owner = await db.connect("owner");
    await migrate(owner, readMigrations().filter((migration) => migration.name < MIGRATION));
    app = await db.connect("app");
    superuser = await db.admin();
    creator = await addSignInIdentity(owner);
    const made = await addCompanyWithOwner(app, { actor: creator.id, kind: "user" }, { name: "Testbolaget Alfa AB" });
    company = { ...made, id: made.row.company_id, asOwner: { actor: creator.id, kind: "user" } };
    await sendWhole("Elin Sten Kilvant", "elin.fore@example.com");
    await sendWhole("Karin Lund", "karin.fore@example.com");
    await sendWhole("Nils Ny", "nils.fore@example.com");
    // The rest of the migrations, as the upgraded server runs them.
    expect(await migrate(owner, readMigrations())).toContain(MIGRATION);
    pool = appPool(db, 4);
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    session = await sessionIn(server, creator, company.id);
  });

  afterAll(async () => {
    await expectNoSecretsAtRestFromSignInApps(db);
    await pool.pool.end();
    await db.close();
  });

  it("gives an open invitation's whole name alone, and accepts it with a first and a last name", async () => {
    const { token } = sentTo("elin.fore@example.com");
    const shown = await jsonOf<Named>(await calls.getInvitation(server, token));
    expect(shown).toEqual({
      name: "Elin Sten Kilvant",
      email: "elin.fore@example.com",
      expiresAt: expect.any(String) as unknown,
      companyName: "Testbolaget Alfa AB",
      inviterName: "Alva Berg",
    });
    const accepted = await acceptAsNew(server, token, "elin.fore@example.com", ELIN);
    expect(accepted.names).toEqual(ELINS_NAMES);
    server.clock.advance(MINUTE);
    const signedIn = await signIn(server, accepted.person);
    expect(namesIn((await jsonOf<{ user: Named }>(await getAs(server, signedIn.session, "/v1/session"))).user)).toEqual(ELINS_NAMES);
  });

  it("sends an open invitation again with the whole name it has, which stops the old link, and accepts the new one", async () => {
    const email = "karin.fore@example.com";
    const { id, token } = sentTo(email);
    expect((await calls.resendInvitation(server, session, id)).status).toBe(204);
    await server.app.afterAnswer.idle();
    expect(greetingTo(server, email)).toBe("Hej Karin Lund!");
    expect(await jsonOf<ProblemBody>(await calls.getInvitation(server, token), 422)).toMatchObject({ code: "invitation-link-invalid" });
    const renewed = server.mail.invitationTokenTo(email);
    expect(namesIn(await jsonOf<Named>(await calls.getInvitation(server, renewed)))).toEqual({ name: "Karin Lund" });
    const accepted = await acceptAsNew(server, renewed, email, { firstName: "Karin", lastName: "Lund" });
    expect(accepted.names).toEqual({ name: "Karin Lund", firstName: "Karin", lastName: "Lund" });
  });

  it("stops an open invitation with its member's removal", async () => {
    const { id, token } = sentTo("nils.fore@example.com");
    expect(namesIn(await jsonOf<Named>(await calls.getUser(server, session, id)))).toEqual({ name: "Nils Ny" });
    expect((await calls.removeUser(server, session, id)).status).toBe(204);
    expect(await jsonOf<ProblemBody>(await calls.getInvitation(server, token), 422)).toMatchObject({ code: "invitation-link-invalid" });
    const refused = await calls.acceptInvitation(server, token, { newIdentity: { firstName: "Nils", lastName: "Ny", password: "nils-eget-lösenord" } });
    expect(await jsonOf<ProblemBody>(refused, 422)).toMatchObject({ code: "invitation-link-invalid" });
  });

  it("answers a person from before with the whole name alone, and takes the two names when the person gives them", async () => {
    server.clock.advance(MINUTE);
    const own = await signIn(server, creator);
    for (const answer of [await chooseCompany(server, own.session, company.id), await getAs(server, own.session, "/v1/session"), await getAs(server, own.session, "/v1/me")]) {
      expect(namesIn((await jsonOf<{ user: Named }>(answer)).user)).toEqual({ name: "Alva Berg" });
    }
    const changed = await jsonOf<{ user: Named }>(await profile.updateMe(server, own.session, { firstName: "Alva", lastName: "Berg", ...verification(creator.password) }));
    expect(namesIn(changed.user)).toEqual({ name: "Alva Berg", firstName: "Alva", lastName: "Berg" });
    const stored = await superuser.query("SELECT name, first_name, last_name FROM access.identities WHERE id = $1", [creator.id]);
    expect(stored.rows).toEqual([{ name: "Alva Berg", first_name: "Alva", last_name: "Berg" }]);
  });

  it("invites a new user there with both names", async () => {
    const { token } = await invite(server, session, "olle.efter@example.com", "Olle Nyström");
    expect(namesIn(await jsonOf<Named>(await calls.getInvitation(server, token)))).toEqual({ name: "Olle Nyström", firstName: "Olle", lastName: "Nyström" });
  });
});
