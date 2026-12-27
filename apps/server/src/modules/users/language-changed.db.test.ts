// SPDX-License-Identifier: AGPL-3.0-only

// language-changed, Kontoaktivitet's event of a change of Språk (issue
// #148, Out of scope): updateMe writes it in its own transaction, with the
// new value and the address that the request came from, and only when the
// stored value changes. The same value again, a body with no language, a
// change that is refused or that fails, and a repeat with the same key write
// none, and of two changes to one value at the same time one writes it. A
// change of more than the language writes each thing's own event as before,
// and this one. It is the person's own: no company's behandlingshistorik
// gets anything. updateMe is the one operation that changes a person's
// Språk, and it needs a browser session, so no token makes the event
// (verification.db.test.ts). The table takes the kind as it is, with no
// migration. The people, the company and the addresses are made up.

import { REGISTRY, bodySchema, jsonSchemaOf, type Operation } from "@nortfox/contract";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, untilAtGate, type AppPool } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { asPerson } from "../../../test/identities.ts";
import { profile, verification } from "../../../test/profile.ts";
import {
  MINUTE,
  addSignInIdentity,
  expectNoSecretsAtRestFromSignInApps,
  expectNoTokensFromSignInApps,
  getAs,
  jsonOf,
  signIn,
  signInApp,
  testClock,
  untilSomeoneWaitsForLock,
  writeAs,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { apiCompany, newMember, sessionIn } from "../../../test/users.ts";

/** An address of the block that is kept for documents (RFC 5737). */
const ADDRESS = "192.0.2.7";

/** One event of Kontoaktivitet, without its time. */
interface Event {
  readonly kind: string;
  readonly details: Readonly<Record<string, unknown>>;
}

/** Whether a JSON Schema has a property `name`, at any depth. */
function hasProperty(node: unknown, name: string): boolean {
  if (typeof node !== "object" || node === null) {
    return false;
  }
  const properties = (node as { readonly properties?: unknown }).properties;
  return (typeof properties === "object" && properties !== null && Object.hasOwn(properties, name)) || Object.values(node).some((value) => hasProperty(value, name));
}

describe("a change of Språk in Kontoaktivitet", () => {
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
    pool = appPool(db, 4);
    // The database stamps an invitation's time with its own clock, so the server's starts at the same time.
    server = signInApp(pool.database, { clock: testClock(new Date()) });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** A new person, signed in, whose Språk is sv, as every new identity's is. */
  async function signedIn(): Promise<{ readonly person: TestIdentity; readonly session: string }> {
    const person = await addSignInIdentity(owner);
    people.push(person);
    server.clock.advance(MINUTE);
    return { person, session: (await signIn(server, person)).session };
  }

  /** The events of the session's person after the sign-in, as listMyActivity gives them, the newest first. */
  async function eventsOf(session: string): Promise<Event[]> {
    const { events } = await jsonOf<{ events: Event[] }>(await getAs(server, session, "/v1/me/activity"));
    return events.filter((event) => event.kind !== "sign-in").map(({ kind, details }) => ({ kind, details }));
  }

  /** The person's stored Språk. */
  async function languageOf(person: string): Promise<string | undefined> {
    return (await superuser.query<{ language: string }>("SELECT language FROM access.identities WHERE id = $1", [person])).rows[0]?.language;
  }

  it("updateMe is the one operation that changes it: the only other body with a language is that of a BankID order, which changes nothing", () => {
    const withLanguage = REGISTRY.filter((operation: Operation) => {
      const body = bodySchema(operation);
      return body !== undefined && hasProperty(jsonSchemaOf(body, "input"), "language");
    });
    expect(withLanguage.map((operation) => operation.operationId)).toEqual(["updateMe", "startBankIdVerification"]);
  });

  it("is there with the new value each time that the person changes it, and with the address of the request when the server knows it", async () => {
    const { person, session } = await signedIn();
    const other = await signedIn();
    expect((await writeAs(server, session, "PATCH", "/v1/me", { language: "en" }, { ipAddress: ADDRESS })).status).toBe(200);
    expect(await languageOf(person.id)).toBe("en");
    expect(await eventsOf(session)).toEqual([{ kind: "language-changed", details: { language: "en", ipAddress: ADDRESS } }]);
    expect((await profile.updateMe(server, session, { language: "sv" })).status).toBe(200);
    expect(await languageOf(person.id)).toBe("sv");
    expect(await eventsOf(session)).toEqual([
      { kind: "language-changed", details: { language: "sv" } },
      { kind: "language-changed", details: { language: "en", ipAddress: ADDRESS } },
    ]);
    // Only the person's own.
    expect(await eventsOf(other.session)).toEqual([]);
  });

  it("is not there when the value stays: the same value again, a body with no language, and an empty one", async () => {
    const { person, session } = await signedIn();
    expect((await profile.updateMe(server, session, { language: "sv" })).status).toBe(200);
    expect((await profile.updateMe(server, session, {})).status).toBe(200);
    expect((await profile.updateMe(server, session, { firstName: "Alva", lastName: "Lind", ...verification(person.password) })).status).toBe(200);
    expect(await eventsOf(session)).toEqual([]);
    // The same value beside another change: that change's event alone.
    expect((await profile.updateMe(server, session, { language: "sv", mobile: "070-174 06 05", ...verification(person.password) })).status).toBe(200);
    expect(await eventsOf(session)).toEqual([{ kind: "mobile-changed", details: {} }]);
    expect((await profile.updateMe(server, session, { language: "en" })).status).toBe(200);
    expect((await profile.updateMe(server, session, { language: "en" })).status).toBe(200);
    expect(await eventsOf(session)).toEqual([
      { kind: "language-changed", details: { language: "en" } },
      { kind: "mobile-changed", details: {} },
    ]);
  });

  it("stands beside the other changes' own events when one request changes the language, the name, the mobile number and the e-mail address", async () => {
    const { person, session } = await signedIn();
    const email = "alva.alla.falt@example.com";
    const answer = await writeAs(
      server,
      session,
      "PATCH",
      "/v1/me",
      { language: "en", firstName: "Alva", lastName: "Lind", mobile: "070-174 06 06", email, ...verification(person.password) },
      { ipAddress: ADDRESS },
    );
    expect(await jsonOf(answer)).toMatchObject({ user: { name: "Alva Lind", language: "en" }, mobile: "070-174 06 06", emailChange: { email } });
    // A changed name has no event, and the new address none until its code comes.
    const both = await eventsOf(session);
    expect(both).toHaveLength(2);
    expect(both).toContainEqual({ kind: "language-changed", details: { language: "en", ipAddress: ADDRESS } });
    expect(both).toContainEqual({ kind: "mobile-changed", details: { ipAddress: ADDRESS } });
    expect((await profile.confirmPersonalEmail(server, session, server.mail.emailCodeTo(email))).status).toBe(200);
    expect(await eventsOf(session)).toEqual([{ kind: "email-changed", details: {} }, ...both]);
  });

  it("is not there after a change that is refused: with no verification, with a wrong password, or with a language that NortFox does not have", async () => {
    const { person, session } = await signedIn();
    const fields = { language: "en", mobile: "070-174 06 07" };
    expect(await jsonOf(await profile.updateMe(server, session, fields), 422)).toMatchObject({ code: "verification-required" });
    expect(await jsonOf(await profile.updateMe(server, session, { ...fields, ...verification("ett-fel-lösenord-här") }), 422)).toMatchObject({ code: "verification-failed" });
    for (const language of ["fi", "EN", null]) {
      expect(await jsonOf(await profile.updateMe(server, session, { language }), 400)).toMatchObject({ code: "invalid-request" });
    }
    expect(await languageOf(person.id)).toBe("sv");
    expect(await eventsOf(session)).toEqual([]);
  });

  it("is not there after a change that fails, which the transaction takes back whole", async () => {
    const { person, session } = await signedIn();
    server.mail.failNext();
    const fields = { language: "en", email: "alva.inget.brev@example.com", ...verification(person.password) };
    expect((await profile.updateMe(server, session, fields)).status).toBe(500);
    expect(await languageOf(person.id)).toBe("sv");
    expect(await eventsOf(session)).toEqual([]);
  });

  it("is there once after a repeat with the same key, which gets the first answer", async () => {
    const { session } = await signedIn();
    const first = await jsonOf(await profile.updateMe(server, session, { language: "en" }, "byt-till-engelska"));
    expect((await profile.updateMe(server, session, { language: "sv" })).status).toBe(200);
    expect(await jsonOf(await profile.updateMe(server, session, { language: "en" }, "byt-till-engelska"))).toEqual(first);
    expect(await eventsOf(session)).toEqual([
      { kind: "language-changed", details: { language: "sv" } },
      { kind: "language-changed", details: { language: "en" } },
    ]);
  });

  it("is there once after two changes to the same value at the same time: the later one waits for the first, and finds the value set", async () => {
    const { person, session } = await signedIn();
    // The first change stops at its mail, with the new language in its open transaction.
    const mail = server.mail.holdNext();
    const first = profile.updateMe(server, session, { language: "en", email: "alva.samtidigt@example.com", ...verification(person.password) });
    await untilAtGate(mail, first);
    const second = profile.updateMe(server, session, { language: "en" });
    await untilSomeoneWaitsForLock(app);
    mail.open();
    expect([(await first).status, (await second).status]).toEqual([200, 200]);
    expect(await eventsOf(session)).toEqual([{ kind: "language-changed", details: { language: "en" } }]);
  });

  it("adds nothing to the behandlingshistorik of the company where the person works", async () => {
    const company = await apiCompany(server, { app, owner });
    const member = await newMember(server, { app, owner }, company);
    people.push(company.creator, member.person);
    const session = await sessionIn(server, member.person, company.id);
    const history = async (): Promise<unknown> =>
      (await superuser.query("SELECT (SELECT count(*) FROM audit.history) AS changes, (SELECT count(*) FROM access.events) AS entries")).rows[0];
    const before = await history();
    expect((await profile.updateMe(server, session, { language: "en" })).status).toBe(200);
    expect((await eventsOf(session)).filter((event) => event.kind === "language-changed")).toEqual([{ kind: "language-changed", details: { language: "en" } }]);
    expect(await history()).toEqual(before);
  });

  it("needs no migration: the table takes the app's insert of the kind as it is, by its form", async () => {
    const { person, session } = await signedIn();
    await asPerson(app, person.id, () =>
      app.query("INSERT INTO access.account_events (identity_id, kind, details) VALUES ($1, 'language-changed', $2)", [person.id, { language: "en", ipAddress: ADDRESS }]),
    );
    expect(await eventsOf(session)).toEqual([{ kind: "language-changed", details: { language: "en", ipAddress: ADDRESS } }]);
    const checks = await superuser.query<{ rule: string }>(
      "SELECT pg_catalog.pg_get_constraintdef(oid) AS rule FROM pg_catalog.pg_constraint WHERE conrelid = 'access.account_events'::regclass AND contype = 'c' AND conname = 'account_events_kind_form'",
    );
    expect(checks.rows).toEqual([{ rule: "CHECK ((kind ~ '^[a-z]+(-[a-z]+)*$'::text))" }]);
  });

  it("leaves no token in an answer or a report, and no secret in clear in the database", async () => {
    expectNoTokensFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db, { passwords: people.map((person) => person.password) });
  });
});
