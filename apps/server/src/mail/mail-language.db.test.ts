// SPDX-License-Identifier: AGPL-3.0-only

// The language of the server's mails (issue #13, S1; plan D9): an
// invitation is in Swedish, since it may reach someone with no identity yet,
// and so is every mail sent before sign-in, such as a reset's link and a
// recovery's e-mail code, also for an identity whose language is English.
// The code of a new personal e-mail address that a signed-in person asks for
// is in that person's language. The line of the operator's privacy notice,
// which only the invitation has, is in Swedish too (issue 245). The people
// and the addresses are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool } from "../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../test/database.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../test/oauth.ts";
import { makeRecoveryCode, openEmailChange, profile, resetTokenFor, signedOut } from "../../test/profile.ts";
import { MINUTE, addSignInIdentity, jsonOf, signIn, signInApp, testClock, type SignInApp, type TestIdentity } from "../../test/sign-in.ts";
import { apiCompany, invite } from "../../test/users.ts";

const SWEDISH_CODE = "Din verifieringskod för NortFox";
const ENGLISH_CODE = "Your verification code for NortFox";

describe("the language of the mails", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let pool: AppPool;
  let server: SignInApp;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    pool = appPool(db, 4);
    server = signInApp(pool.database, { clock: testClock(), options: { operatorLinks: { privacyNotice: "https://operator.example/integritet", terms: "https://operator.example/villkor" } } });
  });

  afterAll(async () => {
    expectNoTokensButIssuedFromSignInApps();
    await pool.pool.end();
    await db.close();
  });

  /** A person whose language is `language`, signed in. */
  async function personIn(language: "sv" | "en"): Promise<{ readonly person: TestIdentity; readonly session: string }> {
    const person = await addSignInIdentity(owner);
    server.clock.advance(MINUTE);
    const { session } = await signIn(server, person);
    await jsonOf(await profile.updateMe(server, session, { language }));
    return { person, session };
  }

  it("sends an invitation in Swedish, also from an English sender to an English identity's address", async () => {
    const company = await apiCompany(server, { app, owner }, "Testbolaget Inbjudan AB");
    await jsonOf(await profile.updateMe(server, company.session, { language: "en" }));
    const { person } = await personIn("en");
    await invite(server, company.session, person.email, "Bo Ek");
    const mail = server.mail.lastTo(person.email);
    expect(mail.subject).toBe("Inbjudan till Testbolaget Inbjudan AB i NortFox");
    expect(mail.text.split("\n")[0]).toBe("Hej Bo Ek!");
    expect(mail.text.split("\n").slice(-3)).toEqual(["", "Integritetsmeddelande:", "https://operator.example/integritet"]);
  });

  it("sends a reset's link in Swedish to an English identity", async () => {
    const { person } = await personIn("en");
    await resetTokenFor(server, person.email);
    const mail = server.mail.lastTo(person.email);
    expect(mail.subject).toBe("Återställ ditt lösenord för NortFox");
    expect(mail.text).toContain("Återställ lösenord:");
    expect(mail.text).not.toContain("operator.example");
  });

  it("sends a recovery's e-mail code in Swedish to an English identity, since it comes before sign-in", async () => {
    const { person, session } = await personIn("en");
    const recoveryCode = await makeRecoveryCode(server, session, person.password);
    const answer = await signedOut.useRecoveryCode(server, { identifier: person.email, recoveryCode, email: "ny.adress.sv@example.com" });
    expect(answer.status).toBe(204);
    expect(server.mail.lastTo("ny.adress.sv@example.com").subject).toBe(SWEDISH_CODE);
  });

  it("sends the code of a signed-in person's new address in the person's language", async () => {
    const english = await personIn("en");
    await openEmailChange(server, english.session, english.person.password, "ny.adress.en@example.com");
    const englishMail = server.mail.lastTo("ny.adress.en@example.com");
    expect(englishMail.subject).toBe(ENGLISH_CODE);
    expect(englishMail.text).toContain("The code holds for 20 minutes.");
    const swedish = await personIn("sv");
    await openEmailChange(server, swedish.session, swedish.person.password, "ny.adress.svensk@example.com");
    expect(server.mail.lastTo("ny.adress.svensk@example.com").subject).toBe(SWEDISH_CODE);
    // Neither code mail holds an address of the operator's: only the invitation has the notice's.
    for (const to of ["ny.adress.en@example.com", "ny.adress.svensk@example.com"]) {
      expect(server.mail.lastTo(to).text).not.toContain("operator.example");
    }
  });
});
