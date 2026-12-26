// SPDX-License-Identifier: AGPL-3.0-only

// PL9 (slice 2f, part 4): the passphrase of the install's BankID
// certificate, its private key and an order's QR start secret appear in no
// log, answer or table in clear, and a provider's error reaches a log or an
// answer only as its error code and its HTTP status, never with the
// provider's own text. The scans read the passphrase and the key's PEM text,
// and find neither: through a start-up of the settings, whose every value
// that code can reach is read too, so no binary value holds the
// certificate file's bytes (test/reachable.ts), a failed start-up,
// the daily warning of the certificate's end, and a whole sign-in and a
// verification against the stand-in of BankID's relying party API, whose
// client certificate and passphrase the real provider holds. The stand-in
// answers errors whose details hold a personnummer and a made-up secret, at
// a start, a collect and a cancel of a sign-in and of a verification, by
// each answer of BankID's error table (bankid/errors.ts): 422, 502, 503 and
// 500 at a start, 502 and pending at a collect, the own-error mark's 500
// again, and a cancel's error, which is reported and never answered. Neither
// reaches a report, an answer or the log. The certificate, the key and
// the passphrase are the stand-in's, made at test time; the people are made
// up, each personnummer is one of the fixture guard's list, and each address
// is of the documentation ranges.

import { inspect } from "node:util";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { appPool, problemIn, type AppPool } from "../../../test/api.ts";
import {
  cancelLogin,
  cancelVerification,
  collectLogin,
  collectVerification,
  freeNumber,
  startLogin,
  startVerification,
  startedLogin,
  type BankIdOrderAnswer,
} from "../../../test/bankid.ts";
import { testCertificates } from "../../../test/bankid-certificates.ts";
import { standInApp, standInSignIn, standInVerifiedOrder, type StandInApp } from "../../../test/bankid-stand-in-app.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { expectNoBankIdTokensInAnswers, expectNoSecretsInAnswers } from "../../../test/secrets.ts";
import { profile } from "../../../test/profile.ts";
import { holdsPartOf, reachable } from "../../../test/reachable.ts";
import { SECOND, addSignInIdentity, expectNoSecretsAtRestFromSignInApps, expectNoTokensFromSignInApps, jsonOf, testClock, type TestIdentity } from "../../../test/sign-in.ts";
import { errorReport } from "../../api/report.ts";
import { serverConfig } from "../../config.ts";
import { BANKID_RETRY_AFTER_SECONDS, ownErrorAgain } from "./bankid/errors.ts";
import { BankIdProviderError } from "./bankid/provider.ts";
import { startCertificateWatch } from "./bankid/settings.ts";

/** A made-up secret of the stand-in's details, which no report or answer may hold. */
const DETAILS_SECRET = "made-up-details-secret-7f3a";

describe("the BankID certificate's passphrase and key, and a provider's error (PL9)", () => {
  let db: TestDatabase;
  let owner: Client;
  let pool: AppPool;
  let bankId: StandInApp;
  const people: TestIdentity[] = [];
  /** Every line that the server wrote to the console while the file ran: its log. */
  const logged: string[] = [];
  /** The passphrase and every form of the key's PEM text that a log, an answer or a row could hold. */
  let secretForms: string[];
  /** The personnummer that the stand-in's details hold. */
  let detailsNumber: string;

  beforeAll(async () => {
    for (const level of ["log", "error", "warn", "info"] as const) {
      vi.spyOn(console, level).mockImplementation((...values: unknown[]) => {
        logged.push(values.map((value) => (typeof value === "string" ? value : inspect(value))).join(" "));
      });
    }
    db = await freshDatabase();
    owner = await db.connect("owner");
    pool = appPool(db, 4);
    bankId = await standInApp(pool.database, { clock: testClock() });
    const key = testCertificates().clientKey().key;
    const body = key.replace(/-----[A-Z ]+-----/g, "").trim();
    expect(body.length).toBeGreaterThan(40);
    secretForms = [
      bankId.stand.client.passphrase,
      key,
      JSON.stringify(key).slice(1, -1),
      body.replace(/\s+/g, ""),
      ...body.split(/\s+/).filter((line) => line.length >= 16),
      bankId.stand.client.pfx.toString("hex"),
      bankId.stand.client.pfx.toString("base64"),
      // inspect shows a Buffer as spaced hex, "<Buffer 30 82 ...>", cut at 50 bytes.
      inspect(bankId.stand.client.pfx.subarray(0, 24)).slice("<Buffer ".length, -1),
    ];
    detailsNumber = await freeNumber(owner);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await bankId.close();
    await pool.pool.end();
    await db.close();
  });

  /** Fails when `text` holds the passphrase or any form of the key's PEM text. */
  function expectNoKeyIn(text: string, what: string): void {
    const folded = text.toLowerCase();
    for (const form of secretForms) {
      expect(folded.includes(form.toLowerCase()), `${what} holds the passphrase or the key`).toBe(false);
    }
  }

  /** The install's settings with the stand-in's client certificate as its BankID certificate, for production. */
  function settingsOf(passphrase: string): { readonly env: Readonly<Record<string, string>>; readonly text: (path: string) => string; readonly bytes: (path: string) => Buffer } {
    const env = {
      NORTFOX_PUBLIC_ORIGIN: "https://nortfox.example",
      NORTFOX_SECRET_KEY_FILE: "/run/secrets/install-key",
      NORTFOX_BANKID_ENVIRONMENT: "production",
      NORTFOX_BANKID_CERTIFICATE_FILE: "/run/secrets/bankid-certificate",
      NORTFOX_BANKID_PASSPHRASE_FILE: "/run/secrets/bankid-passphrase",
    };
    return {
      env,
      text: (path) => {
        if (path === env.NORTFOX_BANKID_PASSPHRASE_FILE) {
          return `${passphrase}\n`;
        }
        if (path === env.NORTFOX_SECRET_KEY_FILE) {
          return "7\n4b6d8f0a2c4e6b8d0f1a3c5e7b9d1f3a5c7e9b0d2f4a6c8e0b1d3f5a7c9e1b3d\n";
        }
        throw new Error(`ENOENT: no such file, open '${path}'`);
      },
      bytes: (path) => {
        if (path !== env.NORTFOX_BANKID_CERTIFICATE_FILE) {
          throw new Error(`ENOENT: no such file, open '${path}'`);
        }
        return Buffer.from(bankId.stand.client.pfx);
      },
    };
  }

  it("a start-up, a failed start-up and the warning of the certificate's end hold neither the passphrase nor the key", { timeout: 60_000 }, () => {
    const { env, text, bytes } = settingsOf(bankId.stand.client.passphrase);
    const config = serverConfig(env, text, undefined, bytes);
    expectNoKeyIn(inspect(config, { showHidden: true, depth: Infinity, getters: true }), "the settings");
    // Each value that code can reach in the settings, hidden ones and those of getters too: no binary value holds the certificate file's bytes.
    const reached = reachable(config);
    expect(reached.texts).toContain("bankIdCertificateEnd");
    for (const found of reached.bytes) {
      expect(holdsPartOf(found, bankId.stand.client.pfx), "a binary value of the settings holds the certificate file's bytes").toBe(false);
    }
    expectNoKeyIn(reached.texts.join("\n"), "a text of the settings");
    // The stand-in's client certificate ends in 30 days, so the warning comes at once.
    const lines: string[] = [];
    const watch = startCertificateWatch({ endsAt: config.bankIdCertificateEnd ?? new Date(0), now: () => new Date(), log: (line) => lines.push(line) });
    watch.stop();
    expect(lines).toHaveLength(1);
    expectNoKeyIn(lines.join("\n"), "the warning");
    // A start-up with a wrong passphrase fails with a message and a report, as main.ts logs it, that hold neither.
    const wrong = settingsOf(`${bankId.stand.client.passphrase}-fel`);
    let failure: unknown;
    try {
      serverConfig(wrong.env, wrong.text, undefined, wrong.bytes);
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(Error);
    const report = errorReport(failure);
    expect(report).toContain("does not open with the passphrase in NORTFOX_BANKID_PASSPHRASE_FILE");
    expectNoKeyIn(report, "the failed start's report");
    expect(report).not.toContain(`${bankId.stand.client.passphrase}-fel`);
  });

  it("a whole sign-in, a verification and a change against the stand-in leave neither in a log, an answer, a report or a row", async () => {
    const personalIdentityNumber = await freeNumber(owner);
    const person = await addSignInIdentity(owner, { personalIdentityNumber });
    people.push(person);
    // The first BankID login, with its password step.
    const session = await standInSignIn(bankId, { ...person, personalIdentityNumber });
    const order = await standInVerifiedOrder(bankId, session, personalIdentityNumber, "updateMe", { firstName: "Alva", lastName: "Hemlig" });
    expect(order.collected).toEqual({ status: "complete" });
    expect((await profile.updateMe(bankId.server, session, { firstName: "Alva", lastName: "Hemlig", verification: { bankIdOrderId: order.orderId } })).status).toBe(200);
    await bankId.server.app.afterAnswer.idle();
    for (const body of bankId.server.bodies) {
      expectNoKeyIn(body, "an answer");
    }
    for (const report of bankId.server.reports) {
      expectNoKeyIn(errorReport(report), "a report");
    }
    expectNoKeyIn(logged.join("\n"), "the log");
    await expectNoSecretsAtRestFromSignInApps(db, { ...bankId.secrets(), passwords: [...secretForms, person.password] });
  });

  /** BankID's error answer of `errorCode`, whose details hold a personnummer and a made-up secret, which no report, answer or log line may hold. */
  function withDetails(errorCode: string): { readonly errorCode: string; readonly details: string } {
    return { errorCode, details: `Ogiltigt personnummer ${detailsNumber} (${detailsNumber.replace("-", "")}) och hemligheten ${DETAILS_SECRET}` };
  }

  /** An order of a sign-in or of a verification: its id, and for a sign-in the browser's login cookie. */
  interface Order {
    readonly orderId: string;
    readonly login?: string | undefined;
  }

  /** How a test starts, collects and cancels the orders of a sign-in or of a verification, through the stand-in. */
  interface Way {
    /** A start in a new browser, or in the session: none of them has a pending order then. */
    readonly start: () => Promise<Response>;
    readonly started: () => Promise<Order>;
    /** A start in the same browser or session as `order`, which cancels it first. */
    readonly startAfter: (order: Order) => Promise<Response>;
    /** The status of a start's answer. */
    readonly startStatus: number;
    readonly collect: (order: Order) => Promise<Response>;
    readonly cancel: (order: Order) => Promise<Response>;
  }

  /** The way of a sign-in, or of a verification in a new person's BankID session from the stand-in. */
  async function wayOf(name: "a sign-in" | "a verification"): Promise<Way> {
    if (name === "a sign-in") {
      return {
        start: () => startLogin(bankId.server),
        started: () => startedLogin(bankId.server),
        startAfter: (order) => startLogin(bankId.server, {}, { cookies: order.login === undefined ? {} : { login: order.login } }),
        startStatus: 200,
        collect: (order) => collectLogin(bankId.server, order.orderId, order.login),
        cancel: (order) => cancelLogin(bankId.server, order.orderId, order.login),
      };
    }
    const personalIdentityNumber = await freeNumber(owner);
    const person = await addSignInIdentity(owner, { personalIdentityNumber });
    people.push(person);
    const session = await standInSignIn(bankId, { ...person, personalIdentityNumber });
    const start = (): Promise<Response> => startVerification(bankId.server, session, "updateMe", { firstName: "Alva", lastName: "Felsvar" });
    return {
      start,
      started: async () => jsonOf<BankIdOrderAnswer>(await start(), 201),
      startAfter: start,
      startStatus: 201,
      collect: (order) => collectVerification(bankId.server, session, order.orderId),
      cancel: (order) => cancelVerification(bankId.server, session, order.orderId),
    };
  }

  // Each answer of BankID's error table (bankid/errors.ts, plan 2.14), as part 3b built it.
  it.each(["a sign-in", "a verification"] as const)(
    "a provider's error reaches a report and an answer only as its code and status, at a start, a collect and a cancel by each answer of BankID's error table: the stand-in's details reach neither: %s",
    async (name) => {
      const way = await wayOf(name);
      const bodies = bankId.server.bodies.length;
      const reports = bankId.server.reports.length;
      // At a start: BankID's alreadyInProgress 422, its failure 502, its maintenance 503 with Retry-After, and NortFox's own error 500.
      bankId.stand.answerNext(400, withDetails("alreadyInProgress"));
      expect(await problemIn(await way.start())).toMatchObject({ status: 422, code: "bankid-already-in-progress" });
      bankId.stand.answerNext(408, withDetails("requestTimeout"));
      expect(await problemIn(await way.start())).toMatchObject({ status: 502, code: "bankid-failed" });
      bankId.stand.answerNext(503, withDetails("maintenance"));
      const unavailable = await way.start();
      expect(unavailable.headers.get("retry-after")).toBe(String(BANKID_RETRY_AFTER_SECONDS));
      expect(await problemIn(unavailable)).toMatchObject({ status: 503, code: "bankid-unavailable" });
      bankId.stand.answerNext(400, withDetails("invalidParameters"));
      expect(await problemIn(await way.start())).toMatchObject({ status: 500, code: "internal-error" });
      // At a collect that asks BankID: BankID's failure 502, which fails the order and asks BankID's cancel.
      const failing = await way.started();
      bankId.stand.answerNext(500, withDetails("internalError"));
      bankId.server.clock.advance(2 * SECOND);
      expect(await problemIn(await way.collect(failing))).toMatchObject({ status: 502, code: "bankid-failed" });
      // BankID's maintenance: pending twice, and the third in a row fails the order with 502.
      const resting = await way.started();
      for (const answer of ["pending", "pending", "bankid-failed"]) {
        bankId.stand.answerNext(503, withDetails("maintenance"));
        bankId.server.clock.advance(2 * SECOND);
        const collected = await way.collect(resting);
        if (answer === "pending") {
          // The order kept no hint code: BankID gave none yet.
          const pending = await jsonOf<Readonly<Record<string, unknown>>>(collected);
          expect(pending).toMatchObject({ status: "pending", qrData: expect.stringMatching(/^bankid\./) as unknown });
          expect(pending).not.toHaveProperty("hintCode");
        } else {
          expect(await problemIn(collected)).toMatchObject({ status: 502, code: "bankid-failed" });
        }
      }
      // NortFox's own error 500, which marks the order: a later collect answers 500 again, with a notice of its own.
      const broken = await way.started();
      bankId.stand.answerNext(400, withDetails("invalidParameters"));
      bankId.server.clock.advance(2 * SECOND);
      expect(await problemIn(await way.collect(broken))).toMatchObject({ status: 500, code: "internal-error" });
      bankId.server.clock.advance(2 * SECOND);
      expect(await problemIn(await way.collect(broken))).toMatchObject({ status: 500, code: "internal-error" });
      // An error of BankID's cancel, at the person's Avbryt and at a new start that cancels the earlier order: reported, never answered.
      const cancelled = await way.started();
      bankId.stand.answerNext(500, withDetails("internalError"));
      expect((await way.cancel(cancelled)).status).toBe(204);
      const earlier = await way.started();
      bankId.stand.answerNext(408, withDetails("requestTimeout"));
      expect((await way.startAfter(earlier)).status).toBe(way.startStatus);
      await bankId.server.app.afterAnswer.idle();
      const answers = bankId.server.bodies.slice(bodies);
      const reported = bankId.server.reports.slice(reports);
      const providerErrors = reported.filter((error): error is BankIdProviderError => error instanceof BankIdProviderError);
      // BankID's alreadyInProgress at a start and its maintenance are not reported; every other error is, once.
      expect(providerErrors.map((error) => `${error.call} ${error.source} ${error.kind} ${String(error.status)}`).sort()).toEqual(
        [
          "start bankid requestTimeout 408",
          "start bankid invalidParameters 400",
          "collect bankid internalError 500",
          "collect bankid invalidParameters 400",
          "cancel bankid internalError 500",
          "cancel bankid requestTimeout 408",
        ].sort(),
      );
      expect(reported.filter((error) => !(error instanceof BankIdProviderError)).map((error) => (error instanceof Error ? error.message : String(error)))).toEqual([ownErrorAgain().message]);
      for (const text of [...answers, ...reported.map((error) => errorReport(error)), logged.join("\n")]) {
        expect(text).not.toContain(DETAILS_SECRET);
        expect(text).not.toContain(detailsNumber);
        expect(text).not.toContain(detailsNumber.replace("-", ""));
        expect(text).not.toContain("Ogiltigt personnummer");
      }
      // Each report names the call, the code and the status, and nothing else of BankID's answer.
      for (const error of providerErrors) {
        expect(error.message).toMatch(/^The BankID provider's (?:start|collect|cancel) failed: [A-Za-z0-9-]+ \(bankid\), status \d{3}\.$/);
        expect(error.cause).toBeUndefined();
      }
    },
  );

  it("no answer, report or row holds a token or a secret of the stand-in", async () => {
    expectNoTokensFromSignInApps();
    const secrets = bankId.secrets();
    expectNoSecretsInAnswers(bankId.server.bodies, bankId.server.reports, { ...secrets, passwords: [...secretForms, DETAILS_SECRET] });
    expectNoBankIdTokensInAnswers(bankId.server.bodies, bankId.server.reports, secrets);
    await expectNoSecretsAtRestFromSignInApps(db, { ...secrets, passwords: [...secretForms, DETAILS_SECRET, ...people.map((person) => person.password)] });
  });
});
