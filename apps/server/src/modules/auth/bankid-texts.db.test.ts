// SPDX-License-Identifier: AGPL-3.0-only

// The text in the BankID app, through the real provider (slice 2f, part 4;
// issue section 7, the owner's answer 7; R6 and S3's last half): the stand-in
// of BankID's relying party API records each start's userVisibleData,
// decoded. The login's text is in Swedish, for an order of either kind and
// whatever the person's language. Each verification's is in the person's
// language: updateMe's by its change, the name, the mobile number, its
// removal and the name with either, unlinkOidc's and deleteMe's. Through
// both starts the text goes as base64 of UTF-8, with userVisibleDataFormat
// plaintext: the stand-in refuses a text that is not base64, and decodes it
// as UTF-8, so its record holds å, ä and ö only when the provider encoded
// UTF-8. The people are made up, each personnummer is one of the fixture
// guard's list, and each address is of the documentation ranges.

import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool } from "../../../test/api.ts";
import { freeNumber, startVerification, startedLogin, turnOnBankId, type BankIdOrderAnswer } from "../../../test/bankid.ts";
import { lastAuthOf, standInApp, standInSignIn, type StandInApp } from "../../../test/bankid-stand-in-app.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { deleteIdentity } from "../../../test/identities.ts";
import { expectNoBankIdTokensInAnswers, expectNoSecretsInAnswers } from "../../../test/secrets.ts";
import { addSignInIdentity, expectNoSecretsAtRestFromSignInApps, expectNoTokensFromSignInApps, jsonOf, testClock, type TestIdentity } from "../../../test/sign-in.ts";

describe("the text in the BankID app, through the real provider (R6, S3)", () => {
  let db: TestDatabase;
  let owner: Client;
  let app: Client;
  let pool: AppPool;
  let bankId: StandInApp;
  const people: TestIdentity[] = [];
  /** The identities of the test that runs, which give their personnummer back after it. */
  const holders: TestIdentity[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    owner = await db.connect("owner");
    app = await db.connect("app");
    pool = appPool(db, 4);
    bankId = await standInApp(pool.database, { clock: testClock() });
  });

  afterEach(async () => {
    for (const person of holders.splice(0)) {
      await deleteIdentity(app, person.id);
    }
  });

  afterAll(async () => {
    await bankId.close();
    await pool.pool.end();
    await db.close();
  });

  /** A new person in `language`, with a free personnummer and BankID on. */
  async function bankIdPerson(language: "sv" | "en"): Promise<TestIdentity & { readonly personalIdentityNumber: string }> {
    const personalIdentityNumber = await freeNumber(owner);
    const person = await addSignInIdentity(owner, { personalIdentityNumber });
    await owner.query("UPDATE access.identities SET language = $2 WHERE id = $1", [person.id, language]);
    await turnOnBankId(owner, person.id);
    people.push(person);
    holders.push(person);
    return { ...person, personalIdentityNumber };
  }

  /** What the start sent BankID: its text, decoded, and its text's format. */
  function sentText(): { readonly text: unknown; readonly format: unknown } {
    const body = lastAuthOf(bankId.stand);
    return { text: body["userVisibleData"], format: body["userVisibleDataFormat"] };
  }

  it.each(["other-device", "this-device"] as const)("the login's text is in Swedish, as base64 of UTF-8 with plaintext, for an order for %s", async (kind) => {
    await startedLogin(bankId.server, { kind });
    expect(sentText()).toEqual({ text: "Logga in på NortFox", format: "plaintext" });
  });

  it("the login's text is in Swedish also for a person whose language is English, who signs in with it", async () => {
    const person = await bankIdPerson("en");
    const before = bankId.stand.requests.length;
    await standInSignIn(bankId, person);
    const starts = bankId.stand.requests.slice(before).filter((request) => request.path.endsWith("/auth"));
    expect(starts.map((request) => (request.body as Readonly<Record<string, unknown>>)["userVisibleData"])).toEqual(["Logga in på NortFox"]);
  });

  const TEXTS = {
    sv: {
      name: "Godkänn ändring av namn på ditt NortFox ID",
      mobile: "Godkänn ändring av mobilnummer på ditt NortFox ID",
      removed: "Godkänn borttagning av mobilnummer på ditt NortFox ID",
      mixed: "Godkänn ändring av ditt NortFox ID",
      unlink: "Godkänn bortkoppling av ett kopplat konto från ditt NortFox ID",
      deletion: "Godkänn borttagning av ditt NortFox ID",
    },
    en: {
      name: "Approve the change of name on your NortFox ID",
      mobile: "Approve the change of mobile number on your NortFox ID",
      removed: "Approve the removal of the mobile number from your NortFox ID",
      mixed: "Approve the change of your NortFox ID",
      unlink: "Approve unlinking a linked account from your NortFox ID",
      deletion: "Approve the deletion of your NortFox ID",
    },
  } as const;

  it.each(["sv", "en"] as const)(
    "each verification's text is in the person's language, %s, as base64 of UTF-8 with plaintext: the name, the mobile number, its removal, the mixed updateMe, the unlink and the deletion",
    async (language) => {
      const person = await bankIdPerson(language);
      const session = await standInSignIn(bankId, person);
      const changes: readonly (readonly [string, Readonly<Record<string, unknown>>, keyof (typeof TEXTS)["sv"]])[] = [
        ["updateMe", { name: "Alva Text" }, "name"],
        ["updateMe", { mobile: "070-174 06 27" }, "mobile"],
        ["updateMe", { mobile: null }, "removed"],
        ["updateMe", { name: "Alva Text", mobile: "070-174 06 27" }, "mixed"],
        ["updateMe", { name: "Alva Text", mobile: null, language: language === "sv" ? "en" : "sv" }, "mixed"],
        ["unlinkOidc", { provider: "google" }, "unlink"],
        ["deleteMe", { confirmation: true }, "deletion"],
      ];
      for (const [operation, change, text] of changes) {
        await jsonOf<BankIdOrderAnswer>(await startVerification(bankId.server, session, operation, change), 201);
        expect(sentText(), `${operation} ${JSON.stringify(change)}`).toEqual({ text: TEXTS[language][text], format: "plaintext" });
        // The order is for the person's own number, as 12 digits.
        expect(lastAuthOf(bankId.stand)["requirement"]).toEqual({ personalNumber: person.personalIdentityNumber.replace("-", "") });
      }
    },
  );

  it("no start sends what NortFox never sends: web, returnRisk, userNonVisibleData or a text of another format", () => {
    const starts = bankId.stand.requests.filter((request) => request.path.endsWith("/auth"));
    expect(starts.length).toBeGreaterThan(10);
    for (const request of starts) {
      const body = request.body as Readonly<Record<string, unknown>>;
      expect(Object.keys(body).filter((field) => !["endUserIp", "returnUrl", "requirement", "userVisibleData", "userVisibleDataFormat"].includes(field))).toEqual([]);
      expect(body["userVisibleDataFormat"]).toBe("plaintext");
      expect(request.contentType).toBe("application/json");
      expect(request.httpVersion).toBe("1.1");
    }
  });

  it("leaves no token in an answer or a report, and no secret in clear in the database", async () => {
    expectNoTokensFromSignInApps();
    const secrets = bankId.secrets();
    expectNoSecretsInAnswers(bankId.server.bodies, bankId.server.reports, secrets);
    expectNoBankIdTokensInAnswers(bankId.server.bodies, bankId.server.reports, secrets);
    await expectNoSecretsAtRestFromSignInApps(db, { ...secrets, passwords: people.map((person) => person.password) });
  });
});
