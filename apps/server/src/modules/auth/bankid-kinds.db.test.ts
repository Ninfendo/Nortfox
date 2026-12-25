// SPDX-License-Identifier: AGPL-3.0-only

// The two kinds of BankID order (slice 2f, part 2b; issue sections 2 and 3):
// O1, O2, O3, PL5's sign-in half, S3's half and O4's halves through the API.
// Both starts need kind. An order for another device gives the QR data and
// never the auto-start token, and completes without a nonce. An order for
// this device gives the auto-start token, and sends BankID a return URL on
// the install's origin with a new nonce in its fragment; it completes only
// with that nonce, in the browser that started it, and only when BankID saw
// the device at its public start address of the same family, or the check is
// skipped for a private start address or one of the other family, with a
// report that names no address. Until the nonce comes, an order that BankID
// completed is held, signed, and answers pending with nothing about the
// person. A personnummer that no identity holds fails an order of either
// kind and is kept nowhere. BankID's device address is compared once and kept
// nowhere, and no field of BankID's completion data but the personnummer is
// kept. The cases that the done-when lines name "against the stand-in" run
// the relying party provider against the local stand-in of BankID's API; the
// rest run the fake provider. The people are made up, each personnummer is
// one of the fixture guard's list, and each address is of the documentation
// ranges or a private one.

import { randomBytes, randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { appPool, appPoolHolding, problemIn, type AppPool, type ProblemBody } from "../../../test/api.ts";
import {
  BANKID_PACE_MS,
  bankIdSignIn,
  collectLogin,
  collectVerification,
  confirmLogin,
  freeNumber,
  nonceIn,
  nonceOf,
  sessionCookieOf,
  startLogin,
  startVerification,
  startedLogin,
  turnOnBankId,
  type BankIdOrderAnswer,
  type FakeBankId,
  type StartedLogin,
} from "../../../test/bankid.ts";
import { standIn, type StandIn } from "../../../test/bankid-stand-in.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { deleteIdentity } from "../../../test/identities.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../test/oauth.ts";
import { expectNoSecretsAtRest, expectNoSecretsInAnswers } from "../../../test/secrets.ts";
import {
  SECOND,
  addSignInIdentity,
  cookieHeader,
  expectNoSecretsAtRestFromSignInApps,
  getAs,
  jsonOf,
  setCookiesOf,
  signInApp,
  testClock,
  type SignInApp,
  type TestIdentity,
} from "../../../test/sign-in.ts";
import { InstallKey } from "../../auth/install-key.ts";
import { tokenHash } from "../../auth/tokens.ts";
import { relyingParty } from "./bankid/relying-party.ts";
import type { BankIdProvider, BankIdStarted } from "./bankid/provider.ts";

/** The one answer of a collect of an order that does not work here, and of a refused nonce or device address. */
const ORDER_FAILED: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Inloggningen misslyckades: BankID-ordern är okänd, använd, har gått ut eller startades i en annan webbläsare.",
  code: "sign-in-failed",
};

const UNKNOWN_PERSON: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Inget NortFox ID har personnumret som loggade in i BankID-appen. Lägg först till ditt personnummer i ditt NortFox ID, inloggad på ett annat sätt.",
  code: "bankid-unknown-person",
};

/** The install's origin in the tests (test/api.ts): every return URL starts with it. */
const ORIGIN = "https://nortfox.example";

/** A return URL as a start sends it: the origin, the path, and the nonce in the fragment. */
function returnUrlForm(path: string): RegExp {
  return new RegExp(`^${ORIGIN.replaceAll(".", "\\.")}${path.replaceAll("?", "\\?")}#nonce=nfn_[A-Za-z0-9_-]{43}$`);
}

/** What a report says, by its message. */
function messagesOf(reports: readonly unknown[]): string[] {
  return reports.map((error) => (error instanceof Error ? error.message : String(error)));
}

/** The report of a device address check that was skipped, by its reason. */
function skipped(reason: "private" | "family"): string {
  return `A BankID order for this device skipped its device address check: ${reason}.`;
}

describe("the two kinds of BankID order", () => {
  let db: TestDatabase;
  let owner: Client;
  let app: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  /** The app with the fake provider. */
  let server: SignInApp;
  let fake: FakeBankId;
  /** The stand-in of BankID's relying party API, and the app whose relying party provider speaks to it. */
  let stand: StandIn;
  let standServer: SignInApp;
  /** What each start through the stand-in gave: its tokens, for the scans. */
  const standStarted: BankIdStarted[] = [];
  /** Every address that the tests made BankID see on a device: no row, answer or report may hold one. */
  const deviceAddresses: string[] = [];
  /** Every value of BankID's completion data but the personnummer, which the tests made the stand-in give: no row, answer or report may hold one. */
  const completionValues: string[] = [];
  const people: TestIdentity[] = [];
  /** The identities of the test that runs, which give their personnummer back after it. */
  const holders: TestIdentity[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    owner = await db.connect("owner");
    app = await db.connect("app");
    superuser = await db.admin();
    pool = appPool(db, 6);
    const clock = testClock();
    server = signInApp(pool.database, { clock });
    fake = server.bankId;
    stand = await standIn();
    const provider = relyingParty(stand.endpoint, stand.credentials);
    const recording: BankIdProvider = {
      start: async (order) => {
        const started = await provider.start(order);
        standStarted.push(started);
        return started;
      },
      collect: (orderRef) => provider.collect(orderRef),
      cancel: (orderRef) => provider.cancel(orderRef),
    };
    standServer = signInApp(pool.database, { clock, options: { bankId: recording } });
  });

  afterEach(async () => {
    // Each personnummer of the fixture guard's list serves one identity at a time: the identity is deleted, which frees it.
    for (const person of holders.splice(0)) {
      const live = await superuser.query("SELECT 1 FROM access.identities WHERE id = $1 AND status = 'active'", [person.id]);
      if (live.rowCount === 1) {
        await deleteIdentity(app, person.id);
      }
    }
  });

  afterAll(async () => {
    await stand.close();
    await pool.pool.end();
    await db.close();
  });

  /** A new person with a free personnummer of the fixture list, with BankID on unless `bankIdOn` is false. */
  async function bankIdPerson(bankIdOn = true): Promise<TestIdentity & { readonly personalIdentityNumber: string }> {
    const personalIdentityNumber = await freeNumber(owner);
    const person = await addSignInIdentity(owner, { personalIdentityNumber });
    people.push(person);
    holders.push(person);
    if (bankIdOn) {
      await turnOnBankId(owner, person.id);
    }
    return { ...person, personalIdentityNumber };
  }

  /** The order's row, by its id. */
  async function orderRow(orderId: string): Promise<Readonly<Record<string, unknown>> | undefined> {
    const found = await superuser.query(
      `SELECT purpose, kind, status, identity_id, personal_identity_number, unknown_person, used_at IS NOT NULL AS used, order_ref,
         nonce_hash, start_address
       FROM access.bankid_orders WHERE token_hash = $1`,
      [tokenHash(orderId)],
    );
    return found.rows[0] as Readonly<Record<string, unknown>> | undefined;
  }

  /** BankID's reference of an order, by NortFox's id of it. */
  async function refOf(orderId: string): Promise<string> {
    const ref = (await orderRow(orderId))?.["order_ref"];
    if (typeof ref !== "string") {
      throw new Error("No order of that id.");
    }
    return ref;
  }

  /** The stand-in's order of NortFox's order `orderId` is signed by `number`, on a device that BankID saw at `deviceAddress`. */
  async function standComplete(orderId: string, number: string, deviceAddress: string): Promise<void> {
    deviceAddresses.push(deviceAddress);
    stand.complete(await refOf(orderId), number, deviceAddress);
  }

  /** The nonce of the return URL that the start of NortFox's order `orderId` sent the stand-in. */
  async function standNonce(orderId: string): Promise<string> {
    return nonceIn(stand.orders.get(await refOf(orderId))?.start["returnUrl"]);
  }

  /** How many collects of the order `orderId` reached the stand-in. */
  async function standCollects(orderId: string): Promise<number> {
    const ref = await refOf(orderId);
    return stand.requests.filter((request) => request.path.endsWith("/collect") && (request.body as { orderRef?: unknown }).orderRef === ref).length;
  }

  /** The body of the last start that reached the stand-in. */
  function lastAuth(): Readonly<Record<string, unknown>> {
    const found = stand.requests.filter((request) => request.path.endsWith("/auth")).at(-1)?.body;
    if (typeof found !== "object" || found === null) {
      throw new Error("No start reached the stand-in.");
    }
    return found as Readonly<Record<string, unknown>>;
  }

  /** The sessions of a person, by their method. */
  async function sessionsOf(person: string): Promise<string[]> {
    return (await superuser.query<{ method: string }>("SELECT method FROM access.sessions WHERE identity_id = $1 ORDER BY started_at", [person])).rows.map((row) => row.method);
  }

  /** The reports of an app since `from`, by their message, which the test then takes away. */
  async function reportsSince(target: SignInApp, from: number): Promise<string[]> {
    await target.app.afterAnswer.idle();
    return messagesOf(target.reports.splice(from));
  }

  /** The field problems of a 400 answer, as their code and their pointer. */
  async function fieldProblems(response: Response): Promise<string[]> {
    const problem = await jsonOf<{ code: string; errors: readonly { code: string; pointer: string }[] }>(response, 400);
    expect(problem.code).toBe("invalid-request");
    return problem.errors.map((each) => `${each.code} ${each.pointer}`);
  }

  /** A person signed in with BankID through the fake: the person and the session, for a verification. */
  async function bankIdSession(): Promise<{ readonly person: TestIdentity & { readonly personalIdentityNumber: string }; readonly session: string }> {
    const person = await bankIdPerson();
    server.clock.advance(SECOND);
    return { person, session: await bankIdSignIn(server, fake, person) };
  }

  describe("the start", () => {
    it("needs kind on both starts, and asks no provider without it (O1)", async () => {
      const { session } = await bankIdSession();
      const starts = fake.orders.size;
      const login = await server.send(
        "/v1/auth/bankid",
        { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: "{}" },
        { incoming: { socket: { remoteAddress: "192.0.2.80" } } },
      );
      // A field of one of a list of values that is missing gets the list's problem, with its values.
      const missing = await jsonOf<{ errors: readonly Readonly<Record<string, unknown>>[] }>(login.clone(), 400);
      expect(missing.errors).toEqual([{ code: "invalid-value", pointer: "/kind", detail: expect.any(String) as unknown, data: { allowed: ["other-device", "this-device"] } }]);
      expect(await fieldProblems(login)).toEqual(["invalid-value /kind"]);
      const verification = await server.send(
        "/v1/me/verifications/bankid",
        {
          method: "POST",
          headers: { origin: ORIGIN, "content-type": "application/json", "idempotency-key": randomUUID(), ...cookieHeader({ session }) },
          body: JSON.stringify({ operation: "updateMe", change: { firstName: "Alva", lastName: "Utan Sort" } }),
        },
        { incoming: { socket: { remoteAddress: "192.0.2.81" } } },
      );
      expect(await fieldProblems(verification)).toEqual(["invalid-value /kind"]);
      for (const kind of ["any-device", "", "This-device"]) {
        expect(await fieldProblems(await startLogin(server, { kind }))).toEqual(["invalid-value /kind"]);
      }
      expect(fake.orders.size).toBe(starts);
    });

    it("takes a returnPath of the forms of section 2, and refuses every other at /returnPath, asking no provider (O1)", async () => {
      for (const returnPath of ["/login", "/", "/login?error=oidc-account-not-linked", "/me/verifications?a=1&b=%2F", "/a/b//c", "/smörgås"]) {
        const answer = await startLogin(server, { kind: "this-device", returnPath });
        expect(answer.status, returnPath).toBe(200);
      }
      const starts = fake.orders.size;
      const refused: readonly (readonly [string, string])[] = [
        ["", "bad-format"],
        ["login", "bad-format"],
        ["//evil.example/login", "bad-format"],
        ["/\\evil.example", "bad-format"],
        ["/login\\", "bad-format"],
        ["/login#nonce=nfn_x", "bad-format"],
        ["/login\n", "invalid-value"],
        ["/login\t", "invalid-value"],
        ["/login\u0000", "invalid-value"],
        ["/login\u007f", "invalid-value"],
        ["/login\u0085", "invalid-value"],
        ["https://evil.example/login", "bad-format"],
        ["/login\uD800", "invalid-value"],
        [`/${"a".repeat(512)}`, "too-long"],
      ];
      for (const [returnPath, code] of refused) {
        expect(await fieldProblems(await startLogin(server, { kind: "this-device", returnPath })), JSON.stringify(returnPath)).toEqual([`${code} /returnPath`]);
      }
      expect(fake.orders.size).toBe(starts);
    });

    it("refuses a returnPath for an order for another device at /returnPath, for a sign-in and a verification (O1)", async () => {
      const { session } = await bankIdSession();
      const starts = fake.orders.size;
      expect(await fieldProblems(await startLogin(server, { kind: "other-device", returnPath: "/login" }))).toEqual(["invalid-value /returnPath"]);
      expect(await fieldProblems(await startVerification(server, session, "updateMe", { firstName: "Alva", lastName: "Fel" }, undefined, "192.0.2.82", { returnPath: "/me" }))).toEqual([
        "invalid-value /returnPath",
      ]);
      expect(fake.orders.size).toBe(starts);
    });

    it("sends the default return paths, /login for a sign-in and /me for a verification, on the install's origin with #nonce= (O1)", async () => {
      const { session } = await bankIdSession();
      const login = await jsonOf<BankIdOrderAnswer>(await startLogin(server, { kind: "this-device" }));
      expect(fake.orderOf(login).start.returnUrl).toMatch(returnUrlForm("/login"));
      const verification = await jsonOf<BankIdOrderAnswer>(
        await startVerification(server, session, "updateMe", { firstName: "Alva", lastName: "Hem" }, undefined, "192.0.2.83", { kind: "this-device" }),
        201,
      );
      expect(fake.orderOf(verification).start.returnUrl).toMatch(returnUrlForm("/me"));
      // Each order gets a nonce of its own.
      expect(nonceOf(fake, login)).not.toBe(nonceOf(fake, verification));
      // An order for another device sends BankID no return URL.
      const other = await jsonOf<BankIdOrderAnswer>(await startLogin(server, { kind: "other-device" }));
      expect(fake.orderOf(other).start).not.toHaveProperty("returnUrl");
    });

    it("refuses a return URL over BankID's 512 characters at /returnPath, asking no provider, and takes one of 512 (O1)", async () => {
      // The origin (23 characters), #nonce= (7) and the nonce (47) leave the path 435.
      const longest = `/${"a".repeat(434)}`;
      const answer = await jsonOf<BankIdOrderAnswer>(await startLogin(server, { kind: "this-device", returnPath: longest }));
      expect(fake.orderOf(answer).start.returnUrl).toHaveLength(512);
      // A verification's start refuses the same path, one character over, the same way.
      const { session } = await bankIdSession();
      const starts = fake.orders.size;
      const tooLong = await startVerification(server, session, "updateMe", { firstName: "Alva", lastName: "Lång" }, undefined, "192.0.2.84", { kind: "this-device", returnPath: `${longest}a` });
      expect(await fieldProblems(tooLong)).toEqual(["too-long /returnPath"]);
      const refused = await startLogin(server, { kind: "this-device", returnPath: `${longest}a` });
      const problem = await jsonOf<{ errors: readonly Readonly<Record<string, unknown>>[] }>(refused, 400);
      expect(problem.errors).toEqual([{ code: "too-long", pointer: "/returnPath", detail: expect.stringContaining("512") as unknown, data: { maximum: 512 } }]);
      expect(fake.orders.size).toBe(starts);
    });

    it("the stand-in records the return URL with the install's origin, the path and #nonce=, and a query before the fragment (O1)", async () => {
      await startedLogin(standServer, { kind: "this-device", returnPath: "/login" }, { ipAddress: "203.0.113.10" });
      expect(lastAuth()["returnUrl"]).toMatch(returnUrlForm("/login"));
      await startedLogin(standServer, { kind: "this-device", returnPath: "/login?error=oidc-account-not-linked" }, { ipAddress: "203.0.113.10" });
      expect(lastAuth()["returnUrl"]).toMatch(returnUrlForm("/login?error=oidc-account-not-linked"));
      // A character that a URL writes encoded goes so, and the path stays the same page's.
      await startedLogin(standServer, { kind: "this-device", returnPath: "/login?namn=Åsa Ö" }, { ipAddress: "203.0.113.10" });
      expect(lastAuth()["returnUrl"]).toMatch(returnUrlForm("/login?namn=%C3%85sa%20%C3%96"));
    });

    it("gives each kind's answer its fields alone, at the start and at a pending collect, for a sign-in and a verification (O1)", async () => {
      const other = await startLogin(standServer, { kind: "other-device" }, { ipAddress: "203.0.113.11" });
      const otherAnswer = await jsonOf<Readonly<Record<string, unknown>>>(other.clone());
      expect(Object.keys(otherAnswer).sort()).toEqual(["kind", "orderId", "qrData"]);
      expect(otherAnswer["kind"]).toBe("other-device");
      const thisDevice = await startLogin(standServer, { kind: "this-device" }, { ipAddress: "203.0.113.11" });
      const thisAnswer = await jsonOf<Readonly<Record<string, unknown>>>(thisDevice.clone());
      expect(Object.keys(thisAnswer).sort()).toEqual(["autoStartToken", "kind", "orderId"]);
      expect(thisAnswer["kind"]).toBe("this-device");
      // The auto-start token is BankID's own.
      expect(standStarted.at(-1)?.autoStartToken).toBe(thisAnswer["autoStartToken"]);
      // A pending collect gives QR data only for another device.
      const login = setCookiesOf(thisDevice)["__Host-nortfox-login"]?.value;
      standServer.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectLogin(standServer, String(thisAnswer["orderId"]), login))).toEqual({ status: "pending", hintCode: "outstandingTransaction" });
      const otherLogin = setCookiesOf(other)["__Host-nortfox-login"]?.value;
      expect(Object.keys(await jsonOf(await collectLogin(standServer, String(otherAnswer["orderId"]), otherLogin))).sort()).toEqual(["hintCode", "qrData", "status"]);
      const { session } = await bankIdSession();
      for (const [kind, fields, pending] of [
        ["other-device", ["kind", "orderId", "qrData"], ["hintCode", "qrData", "status"]],
        ["this-device", ["autoStartToken", "kind", "orderId"], ["hintCode", "status"]],
      ] as const) {
        const started = await jsonOf<Readonly<Record<string, unknown>>>(
          await startVerification(standServer, session, "updateMe", { firstName: "Alva", lastName: "Fält" }, undefined, "203.0.113.12", { kind }),
          201,
        );
        expect(Object.keys(started).sort()).toEqual(fields);
        standServer.clock.advance(BANKID_PACE_MS);
        expect(Object.keys(await jsonOf(await collectVerification(standServer, session, String(started["orderId"])))).sort()).toEqual(pending);
      }
    });

    it("a login order holds no personnummer, and a verification order only the person's own, at BankID and in the table (S3)", async () => {
      for (const kind of ["other-device", "this-device"] as const) {
        const order = await startedLogin(standServer, { kind }, { ipAddress: "203.0.113.13" });
        expect(lastAuth()).not.toHaveProperty("requirement");
        expect(await orderRow(order.orderId)).toMatchObject({ personal_identity_number: null, identity_id: null });
      }
      const { person, session } = await bankIdSession();
      for (const kind of ["other-device", "this-device"] as const) {
        const started = await jsonOf<BankIdOrderAnswer>(await startVerification(standServer, session, "deleteMe", { confirmation: true }, undefined, "203.0.113.14", { kind }), 201);
        expect(lastAuth()["requirement"]).toEqual({ personalNumber: person.personalIdentityNumber.replace("-", "") });
        expect(await orderRow(started.orderId)).toMatchObject({ identity_id: person.id, personal_identity_number: null });
      }
      // No start sends what NortFox never sends.
      for (const request of stand.requests.filter((each) => each.path.endsWith("/auth"))) {
        expect(request.body).not.toHaveProperty("web");
        expect(request.body).not.toHaveProperty("returnRisk");
        expect(request.body).not.toHaveProperty("userNonVisibleData");
      }
    });

    it("keeps the start address of an order for this device sealed, and none for another device", async () => {
      const thisDevice = await startedLogin(standServer, { kind: "this-device" }, { ipAddress: "203.0.113.15" });
      const row = await orderRow(thisDevice.orderId);
      expect(row?.["start_address"]).toBeInstanceOf(Buffer);
      expect(row?.["nonce_hash"]).toEqual(tokenHash(await standNonce(thisDevice.orderId)));
      const other = await startedLogin(standServer, { kind: "other-device" }, { ipAddress: "203.0.113.15" });
      expect(await orderRow(other.orderId)).toMatchObject({ start_address: null, nonce_hash: null });
      // No row of the orders holds a start address in clear.
      const rows = await superuser.query<{ row: string }>("SELECT pg_catalog.to_jsonb(o)::text AS row FROM access.bankid_orders AS o");
      for (const { row: text } of rows.rows) {
        expect(text).not.toContain("203.0.113.15");
        expect(text).not.toContain(Buffer.from("203.0.113.15").toString("hex"));
      }
    });
  });

  describe("the collect of a sign-in", () => {
    /** A started login order through the stand-in, from `ipAddress`. */
    function standLogin(kind: "other-device" | "this-device", ipAddress: string): Promise<StartedLogin> {
      return startedLogin(standServer, { kind }, { ipAddress });
    }

    it("an order for another device never gives the autoStartToken, at its start or at any collect, and completes without a nonce (PL5)", async () => {
      const person = await bankIdPerson();
      const bodies = standServer.bodies.length;
      const order = await standLogin("other-device", "203.0.113.20");
      expect(await jsonOf(await collectLogin(standServer, order.orderId, order.login))).toMatchObject({ status: "pending" });
      stand.hint(await refOf(order.orderId), "userSign");
      standServer.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectLogin(standServer, order.orderId, order.login))).toMatchObject({ status: "pending", hintCode: "userSign" });
      await standComplete(order.orderId, person.personalIdentityNumber, "198.51.100.120");
      standServer.clock.advance(BANKID_PACE_MS);
      const complete = await collectLogin(standServer, order.orderId, order.login);
      expect(await jsonOf(complete.clone())).toEqual({ status: "complete" });
      sessionCookieOf(complete);
      const { autoStartToken } = standStarted.at(-1) ?? { autoStartToken: "" };
      expect(standServer.bodies.slice(bodies).filter((body) => body.includes(autoStartToken))).toEqual([]);
      expect(await sessionsOf(person.id)).toEqual(["bankid"]);
    });

    it("refuses an order for this device on a wrong nonce, and fails it; the right nonce cannot use it after (PL5)", async () => {
      const person = await bankIdPerson();
      const order = await standLogin("this-device", "203.0.113.21");
      const nonce = await standNonce(order.orderId);
      await standComplete(order.orderId, person.personalIdentityNumber, "203.0.113.21");
      expect(await problemIn(await collectLogin(standServer, order.orderId, order.login, {}, { nonce: `nfn_${randomBytes(32).toString("base64url")}` }))).toEqual(
        ORDER_FAILED,
      );
      expect(await orderRow(order.orderId)).toMatchObject({ status: "failed", identity_id: null, personal_identity_number: null });
      const collects = await standCollects(order.orderId);
      expect(await jsonOf(await collectLogin(standServer, order.orderId, order.login, {}, { nonce }))).toEqual({ status: "failed" });
      expect(await standCollects(order.orderId)).toBe(collects);
      expect(await sessionsOf(person.id)).toEqual([]);
    });

    it("refuses a wrong nonce on a held order for this device too, and fails it; the right nonce cannot use it after (PL5)", async () => {
      const person = await bankIdPerson();
      const order = await standLogin("this-device", "203.0.113.28");
      const nonce = await standNonce(order.orderId);
      await standComplete(order.orderId, person.personalIdentityNumber, "203.0.113.28");
      standServer.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectLogin(standServer, order.orderId, order.login))).toEqual({ status: "pending" });
      expect(await orderRow(order.orderId)).toMatchObject({ status: "signed", identity_id: person.id, personal_identity_number: person.personalIdentityNumber });
      expect(await problemIn(await collectLogin(standServer, order.orderId, order.login, {}, { nonce: `nfn_${randomBytes(32).toString("base64url")}` }))).toEqual(
        ORDER_FAILED,
      );
      expect(await orderRow(order.orderId)).toMatchObject({ status: "failed", identity_id: null, personal_identity_number: null });
      const collects = await standCollects(order.orderId);
      expect(await jsonOf(await collectLogin(standServer, order.orderId, order.login, {}, { nonce }))).toEqual({ status: "failed" });
      expect(await standCollects(order.orderId)).toBe(collects);
      expect(await sessionsOf(person.id)).toEqual([]);
    });

    it("refuses the right nonce from another browser, which fails nothing, and the order completes in its own (PL5)", async () => {
      const person = await bankIdPerson();
      const order = await standLogin("this-device", "203.0.113.22");
      const nonce = await standNonce(order.orderId);
      await standComplete(order.orderId, person.personalIdentityNumber, "203.0.113.22");
      const other = await standLogin("this-device", "203.0.113.22");
      expect(await problemIn(await collectLogin(standServer, order.orderId, other.login, {}, { nonce }))).toEqual(ORDER_FAILED);
      expect(await problemIn(await collectLogin(standServer, order.orderId, undefined, {}, { nonce }))).toEqual(ORDER_FAILED);
      expect(await orderRow(order.orderId)).toMatchObject({ status: "pending" });
      standServer.clock.advance(BANKID_PACE_MS);
      const complete = await collectLogin(standServer, order.orderId, order.login, {}, { nonce });
      expect(await jsonOf(complete.clone())).toEqual({ status: "complete" });
      expect(await sessionsOf(person.id)).toEqual(["bankid"]);
    });

    it("takes a body in each collect: one with none gets 415, and changes nothing", async () => {
      const { session } = await bankIdSession();
      const order = await startedLogin(server, { kind: "this-device" }, { ipAddress: "203.0.113.53" });
      const login = await server.send(`/v1/auth/bankid/${order.orderId}/collect`, { method: "POST", headers: { origin: ORIGIN, ...cookieHeader({ login: order.login }) } });
      expect(login.status).toBe(415);
      const verification = await jsonOf<BankIdOrderAnswer>(await startVerification(server, session, "updateMe", { firstName: "Alva", lastName: "Utan Kropp" }, undefined, "203.0.113.53"), 201);
      const collected = await server.send(`/v1/me/verifications/bankid/${verification.orderId}/collect`, {
        method: "POST",
        headers: { origin: ORIGIN, "idempotency-key": randomUUID(), ...cookieHeader({ session }) },
      });
      expect(collected.status).toBe(415);
      expect(await orderRow(order.orderId)).toMatchObject({ status: "pending" });
      expect(await orderRow(verification.orderId)).toMatchObject({ status: "pending" });
    });

    it("refuses a nonce on an order for another device, which has none, and fails it", async () => {
      const person = await bankIdPerson();
      const order = await standLogin("other-device", "203.0.113.23");
      await standComplete(order.orderId, person.personalIdentityNumber, "198.51.100.123");
      expect(await problemIn(await collectLogin(standServer, order.orderId, order.login, {}, { nonce: `nfn_${randomBytes(32).toString("base64url")}` }))).toEqual(
        ORDER_FAILED,
      );
      expect(await orderRow(order.orderId)).toMatchObject({ status: "failed" });
      expect(await sessionsOf(person.id)).toEqual([]);
    });

    it.each([
      ["IPv4, whole", "203.0.113.7", "198.51.100.9"],
      ["IPv4, IPv4-mapped", "203.0.113.7", "::ffff:198.51.100.9"],
      ["IPv6, by its /64", "2001:db8:0:1::5", "2001:db8:0:2::9"],
    ])(
      "fails an order for this device that BankID completed at another address on the device than its public start address of the same family: %s (PL5, O4)",
      async (_case, start, device) => {
        const person = await bankIdPerson();
        const order = await standLogin("this-device", start);
        const nonce = await standNonce(order.orderId);
        await standComplete(order.orderId, person.personalIdentityNumber, device);
        const reports = standServer.reports.length;
        standServer.clock.advance(BANKID_PACE_MS);
        expect(await problemIn(await collectLogin(standServer, order.orderId, order.login, {}, { nonce }))).toEqual(ORDER_FAILED);
        expect(await orderRow(order.orderId)).toMatchObject({ status: "failed", identity_id: null, personal_identity_number: null, unknown_person: false });
        expect(await reportsSince(standServer, reports)).toEqual([]);
        expect(await sessionsOf(person.id)).toEqual([]);
        // Without the nonce the same refusal comes, at the collect that finds the order complete at BankID.
        const second = await standLogin("this-device", start);
        await standComplete(second.orderId, person.personalIdentityNumber, device);
        standServer.clock.advance(BANKID_PACE_MS);
        expect(await problemIn(await collectLogin(standServer, second.orderId, second.login))).toEqual(ORDER_FAILED);
        expect(await orderRow(second.orderId)).toMatchObject({ status: "failed" });
      },
    );

    it.each([
      ["10.0.0.5", "198.51.100.9"],
      ["10.0.0.5", "2001:db8::9"],
      ["172.18.0.4", "198.51.100.9"],
    ])("completes an order started from the private address %s whatever address BankID saw, %s, with one report that says skipped, private, and holds no address (PL5)", async (start, device) => {
      const person = await bankIdPerson();
      const order = await standLogin("this-device", start);
      const nonce = await standNonce(order.orderId);
      await standComplete(order.orderId, person.personalIdentityNumber, device);
      const reports = standServer.reports.length;
      standServer.clock.advance(BANKID_PACE_MS);
      const complete = await collectLogin(standServer, order.orderId, order.login, {}, { nonce });
      expect(await jsonOf(complete.clone())).toEqual({ status: "complete" });
      await standServer.app.afterAnswer.idle();
      const report = standServer.reports.slice(reports);
      expect(messagesOf(report)).toEqual([skipped("private")]);
      expectNoSecretsInAnswers([], report, { deviceAddresses: [start, device] });
      standServer.reports.splice(reports);
    });

    it("completes an order started from 2001:db8:0:1::5 that BankID completes with 198.51.100.9, reported as skipped, family (PL5)", async () => {
      const person = await bankIdPerson();
      const order = await standLogin("this-device", "2001:db8:0:1::5");
      const nonce = await standNonce(order.orderId);
      await standComplete(order.orderId, person.personalIdentityNumber, "198.51.100.9");
      const reports = standServer.reports.length;
      standServer.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectLogin(standServer, order.orderId, order.login, {}, { nonce }))).toEqual({ status: "complete" });
      expect(await reportsSince(standServer, reports)).toEqual([skipped("family")]);
    });

    it("completes an order started from 2001:db8:0:1::5 that BankID completes with 2001:db8:0:1::9, the same /64, with no report (PL5)", async () => {
      const person = await bankIdPerson();
      const order = await standLogin("this-device", "2001:db8:0:1::5");
      const nonce = await standNonce(order.orderId);
      await standComplete(order.orderId, person.personalIdentityNumber, "2001:db8:0:1::9");
      const reports = standServer.reports.length;
      standServer.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectLogin(standServer, order.orderId, order.login, {}, { nonce }))).toEqual({ status: "complete" });
      expect(await reportsSince(standServer, reports)).toEqual([]);
      expect(await sessionsOf(person.id)).toEqual(["bankid"]);
    });

    it("holds an order for this device that BankID completed: pending, with no hint code and nothing about the person, until the nonce comes; BankID is asked once (O2)", async () => {
      const person = await bankIdPerson();
      const order = await standLogin("this-device", "203.0.113.24");
      const nonce = await standNonce(order.orderId);
      await standComplete(order.orderId, person.personalIdentityNumber, "203.0.113.24");
      standServer.clock.advance(BANKID_PACE_MS);
      for (let collect = 0; collect < 3; collect += 1) {
        const held = await collectLogin(standServer, order.orderId, order.login);
        expect(await jsonOf(held.clone())).toEqual({ status: "pending" });
        expect(setCookiesOf(held)).toEqual({});
      }
      // The held order keeps the identity and the number, and BankID was asked for the completed order once.
      expect(await orderRow(order.orderId)).toMatchObject({ status: "signed", identity_id: person.id, personal_identity_number: person.personalIdentityNumber });
      expect(await standCollects(order.orderId)).toBe(1);
      expect(await sessionsOf(person.id)).toEqual([]);
      const complete = await collectLogin(standServer, order.orderId, order.login, {}, { nonce });
      expect(await jsonOf(complete.clone())).toEqual({ status: "complete" });
      const session = sessionCookieOf(complete);
      expect(await jsonOf(await getAs(standServer, session, "/v1/session"))).toMatchObject({ user: { id: person.id }, method: "bankid" });
      expect(await orderRow(order.orderId)).toMatchObject({ status: "complete", used: true });
      expect(await standCollects(order.orderId)).toBe(1);
      // The nonce is used once: it comes again to an order that is used.
      expect(await problemIn(await collectLogin(standServer, order.orderId, order.login, {}, { nonce }))).toEqual(ORDER_FAILED);
      expect(await sessionsOf(person.id)).toEqual(["bankid"]);
    });

    it("takes the right nonce while BankID still answers pending as no failure, and completes the order with it once BankID does (O2)", async () => {
      const person = await bankIdPerson();
      const order = await standLogin("this-device", "203.0.113.25");
      const nonce = await standNonce(order.orderId);
      standServer.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectLogin(standServer, order.orderId, order.login, {}, { nonce }))).toEqual({ status: "pending", hintCode: "outstandingTransaction" });
      stand.hint(await refOf(order.orderId), "userSign");
      standServer.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectLogin(standServer, order.orderId, order.login, {}, { nonce }))).toEqual({ status: "pending", hintCode: "userSign" });
      expect(await orderRow(order.orderId)).toMatchObject({ status: "pending" });
      await standComplete(order.orderId, person.personalIdentityNumber, "203.0.113.25");
      standServer.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectLogin(standServer, order.orderId, order.login, {}, { nonce }))).toEqual({ status: "complete" });
      expect(await standCollects(order.orderId)).toBe(3);
      expect(await sessionsOf(person.id)).toEqual(["bankid"]);
    });

    it("gives the first BankID login's password step through the held state, with the nonce, and the step ends it", async () => {
      const person = await bankIdPerson(false);
      const order = await standLogin("this-device", "203.0.113.26");
      const nonce = await standNonce(order.orderId);
      await standComplete(order.orderId, person.personalIdentityNumber, "203.0.113.26");
      standServer.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectLogin(standServer, order.orderId, order.login))).toEqual({ status: "pending" });
      expect(await jsonOf(await collectLogin(standServer, order.orderId, order.login, {}, { nonce }))).toEqual({ status: "password-step" });
      expect(await jsonOf(await collectLogin(standServer, order.orderId, order.login, {}, { nonce }))).toEqual({ status: "password-step" });
      const confirmed = await confirmLogin(standServer, order.orderId, person.password, order.login);
      expect(confirmed.status).toBe(204);
      expect(await sessionsOf(person.id)).toEqual(["bankid"]);
    });

    it("keeps no field of BankID's completion data but the personnummer: no name, hardware id, issue date, risk, signature or OCSP response in any table, report or answer (O3)", async () => {
      const person = await bankIdPerson();
      const order = await standLogin("this-device", "203.0.113.27");
      const nonce = await standNonce(order.orderId);
      const made = {
        name: `Saga ${randomUUID()}`,
        givenName: `Saga-${randomUUID()}`,
        surname: `Provperson-${randomUUID()}`,
        uhi: randomBytes(18).toString("base64"),
        bankIdIssueDate: "2019-11-23Z",
        signature: Buffer.from(`<Signature>${randomUUID()}</Signature>`, "utf8").toString("base64"),
        ocspResponse: randomBytes(48).toString("base64"),
        risk: `moderate-${randomUUID()}`,
        stepUp: `mrtd-${randomUUID()}`,
      };
      completionValues.push(...Object.values(made));
      deviceAddresses.push("203.0.113.27");
      stand.answerNext(200, {
        orderRef: await refOf(order.orderId),
        status: "complete",
        completionData: {
          user: { personalNumber: person.personalIdentityNumber.replace("-", ""), name: made.name, givenName: made.givenName, surname: made.surname },
          device: { ipAddress: "203.0.113.27", uhi: made.uhi },
          stepUp: { mrtd: false, made: made.stepUp },
          bankIdIssueDate: made.bankIdIssueDate,
          signature: made.signature,
          ocspResponse: made.ocspResponse,
          risk: made.risk,
        },
      });
      const bodies = standServer.bodies.length;
      const reports = standServer.reports.length;
      standServer.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectLogin(standServer, order.orderId, order.login, {}, { nonce }))).toEqual({ status: "complete" });
      await standServer.app.afterAnswer.idle();
      expectNoSecretsInAnswers(standServer.bodies.slice(bodies), standServer.reports.slice(reports), { passwords: Object.values(made) });
      await expectNoSecretsAtRest(db, { passwords: Object.values(made) });
    });

    it("keeps no address that BankID saw on a device: another one, plain and IPv4-mapped, fails the order, in no table, report or answer (O4)", async () => {
      const person = await bankIdPerson();
      const bodies = standServer.bodies.length;
      const reports = standServer.reports.length;
      for (const device of ["198.51.100.31", "::ffff:198.51.100.32"]) {
        const order = await standLogin("this-device", "203.0.113.30");
        const nonce = await standNonce(order.orderId);
        await standComplete(order.orderId, person.personalIdentityNumber, device);
        standServer.clock.advance(BANKID_PACE_MS);
        expect(await problemIn(await collectLogin(standServer, order.orderId, order.login, {}, { nonce }))).toEqual(ORDER_FAILED);
      }
      await standServer.app.afterAnswer.idle();
      const addresses = { deviceAddresses: ["198.51.100.31", "::ffff:198.51.100.32"] };
      expectNoSecretsInAnswers(standServer.bodies.slice(bodies), standServer.reports.slice(reports), addresses);
      await expectNoSecretsAtRest(db, addresses);
    });

    it.each([
      ["IPv4-mapped", "203.0.113.7", "::ffff:203.0.113.7"],
      ["fully expanded IPv6 with leading zeros", "2001:db8::1", "2001:0db8:0000:0000:0000:0000:0000:0001"],
    ])("completes an order whose device address is its start address written another way, %s, and keeps that text in no table, report or answer (O4)", async (_case, start, device) => {
      const person = await bankIdPerson();
      const bodies = standServer.bodies.length;
      const reports = standServer.reports.length;
      const order = await standLogin("this-device", start);
      const nonce = await standNonce(order.orderId);
      await standComplete(order.orderId, person.personalIdentityNumber, device);
      // The collect comes from the start's address, which the sign-in's entries hold by design.
      standServer.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectLogin(standServer, order.orderId, order.login, { ipAddress: start }, { nonce }))).toEqual({ status: "complete" });
      await standServer.app.afterAnswer.idle();
      expect(standServer.reports.slice(reports)).toEqual([]);
      expectNoSecretsInAnswers(standServer.bodies.slice(bodies), [], { deviceAddresses: [device] });
      await expectNoSecretsAtRest(db, { deviceAddresses: [device] });
    });

    it("fails an order of either kind whose personnummer no identity holds, keeping no number and no identity (F20)", async () => {
      const number = await freeNumber(owner);
      const other = await standLogin("other-device", "203.0.113.40");
      await standComplete(other.orderId, number, "198.51.100.140");
      standServer.clock.advance(BANKID_PACE_MS);
      expect(await problemIn(await collectLogin(standServer, other.orderId, other.login))).toEqual(UNKNOWN_PERSON);
      expect(await orderRow(other.orderId)).toMatchObject({ status: "failed", identity_id: null, personal_identity_number: null, unknown_person: false });
      expect(await jsonOf(await collectLogin(standServer, other.orderId, other.login))).toEqual({ status: "failed" });
      const thisDevice = await standLogin("this-device", "203.0.113.41");
      const nonce = await standNonce(thisDevice.orderId);
      await standComplete(thisDevice.orderId, number, "203.0.113.41");
      // Held, with the mark and neither the number nor an identity, and nothing about the person.
      standServer.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectLogin(standServer, thisDevice.orderId, thisDevice.login))).toEqual({ status: "pending" });
      expect(await orderRow(thisDevice.orderId)).toMatchObject({ status: "signed", identity_id: null, personal_identity_number: null, unknown_person: true });
      expect(await problemIn(await collectLogin(standServer, thisDevice.orderId, thisDevice.login, {}, { nonce }))).toEqual(UNKNOWN_PERSON);
      expect(await orderRow(thisDevice.orderId)).toMatchObject({ status: "failed", identity_id: null, personal_identity_number: null, unknown_person: false });
      expect(await jsonOf(await collectLogin(standServer, thisDevice.orderId, thisDevice.login, {}, { nonce }))).toEqual({ status: "failed" });
      // The number is in no table.
      await expectNoSecretsAtRest(db, { passwords: [number, number.replace("-", "")] });
    });

    it("answers 500 for a start address that does not open with the install key, as the server's fault, and reports no address", async () => {
      const person = await bankIdPerson();
      const otherKey = new InstallKey(10, Buffer.from("another made-up install secret of a test, which no install holds", "utf8"));
      const other = signInApp(pool.database, { clock: server.clock, options: { bankId: fake, installKey: otherKey } });
      const order = await startedLogin(server, { kind: "this-device" }, { ipAddress: "203.0.113.54" });
      fake.complete(order, person.personalIdentityNumber, "::ffff:203.0.113.54");
      server.clock.advance(BANKID_PACE_MS);
      expect((await collectLogin(other, order.orderId, order.login, {}, { nonce: nonceOf(fake, order) })).status).toBe(500);
      expect(messagesOf(other.reports)).toEqual(["A BankID order's start address does not open with the install secret of key id 10. Its sealed form names key id 9."]);
      expectNoSecretsInAnswers(other.bodies, other.reports, { deviceAddresses: ["203.0.113.54", "::ffff:203.0.113.54"] });
      other.reports.splice(0);
      // The install's own key opens a start address: BankID answered that order complete once, so another order shows it (slice 2f, part 3a).
      const own = await startedLogin(server, { kind: "this-device" }, { ipAddress: "203.0.113.55" });
      fake.complete(own, person.personalIdentityNumber, "::ffff:203.0.113.55");
      server.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectLogin(server, own.orderId, own.login, {}, { nonce: nonceOf(fake, own) }))).toEqual({ status: "complete" });
    });

    it("of two collects with the nonce at once of a held order, one gets the session, and the other finds the order used (O4)", async () => {
      const person = await bankIdPerson();
      const order = await startedLogin(server, { kind: "this-device" }, { ipAddress: "203.0.113.51" });
      const nonce = nonceOf(fake, order);
      fake.complete(order, person.personalIdentityNumber, "::ffff:203.0.113.51");
      server.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectLogin(server, order.orderId, order.login))).toEqual({ status: "pending" });
      const holding = appPoolHolding(db, 2, /use_signed_bankid_login/);
      const collector = signInApp(holding.database, { clock: server.clock, options: { bankId: fake } });
      try {
        const late = collectLogin(collector, order.orderId, order.login, {}, { nonce });
        await holding.gate.reached;
        expect(await jsonOf(await collectLogin(server, order.orderId, order.login, {}, { nonce }))).toEqual({ status: "complete" });
        holding.gate.open();
        expect(await problemIn(await late)).toEqual(ORDER_FAILED);
        expect(await sessionsOf(person.id)).toEqual(["bankid"]);
      } finally {
        await holding.pool.end();
      }
    });

    // Since part 3a's pace, the other collect may not ask BankID, which answers a completed order once: it answers pending.
    it("of two collects at once of an order for this device that BankID completed, the one with the nonce gets the session, and the other, which may not ask, answers pending", async () => {
      const person = await bankIdPerson();
      const order = await startedLogin(server, { kind: "this-device" }, { ipAddress: "203.0.113.52" });
      const nonce = nonceOf(fake, order);
      fake.complete(order, person.personalIdentityNumber, "::ffff:203.0.113.52");
      // The collect with the nonce asks the provider, and then waits before it completes the order.
      const holding = appPoolHolding(db, 2, /complete_bankid_login/);
      const collector = signInApp(holding.database, { clock: server.clock, options: { bankId: fake } });
      try {
        server.clock.advance(BANKID_PACE_MS);
        const late = collectLogin(collector, order.orderId, order.login, {}, { nonce });
        await holding.gate.reached;
        expect(await jsonOf(await collectLogin(server, order.orderId, order.login))).toEqual({ status: "pending" });
        holding.gate.open();
        const complete = await late;
        expect(await jsonOf(complete.clone())).toEqual({ status: "complete" });
        sessionCookieOf(complete);
        expect(await sessionsOf(person.id)).toEqual(["bankid"]);
      } finally {
        await holding.pool.end();
      }
    });

    it("fails a held order whose identity a deletion deleted before its nonce came, with bankid-unknown-person, and keeps nothing", async () => {
      const person = await bankIdPerson();
      const order = await startedLogin(server, { kind: "this-device" }, { ipAddress: "203.0.113.50" });
      const nonce = nonceOf(fake, order);
      fake.complete(order, person.personalIdentityNumber, "::ffff:203.0.113.50");
      server.clock.advance(BANKID_PACE_MS);
      expect(await jsonOf(await collectLogin(server, order.orderId, order.login))).toEqual({ status: "pending" });
      expect(await orderRow(order.orderId)).toMatchObject({ status: "signed", identity_id: person.id });
      await deleteIdentity(app, person.id);
      // The deletion erased the person's orders, the held one among them.
      expect(await orderRow(order.orderId)).toBeUndefined();
      expect(await problemIn(await collectLogin(server, order.orderId, order.login, {}, { nonce }))).toEqual(ORDER_FAILED);
    });
  });

  it("leaves no token in an answer or a report, no secret in clear in the database, and no device address or completion data anywhere", async () => {
    expect(deviceAddresses.length).toBeGreaterThan(0);
    expectNoTokensButIssuedFromSignInApps();
    for (const target of [server, standServer]) {
      expectNoSecretsInAnswers(target.bodies, target.reports, { deviceAddresses, passwords: completionValues });
    }
    await expectNoSecretsAtRestFromSignInApps(db, {
      passwords: [...people.map((person) => person.password), ...completionValues],
      deviceAddresses,
      autoStartTokens: standStarted.map((started) => started.autoStartToken),
      qrStartTokens: standStarted.map((started) => started.qrStartToken),
      qrStartSecrets: standStarted.map((started) => started.qrStartSecret),
    });
  });
});
