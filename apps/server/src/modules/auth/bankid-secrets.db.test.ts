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
// answers an error whose details hold a personnummer and a made-up secret,
// and neither reaches a report or an answer. The certificate, the key and
// the passphrase are the stand-in's, made at test time; the people are made
// up, each personnummer is one of the fixture guard's list, and each address
// is of the documentation ranges.

import { inspect } from "node:util";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { appPool, type AppPool } from "../../../test/api.ts";
import { collectLogin, freeNumber, startLogin, startedLogin } from "../../../test/bankid.ts";
import { testCertificates } from "../../../test/bankid-certificates.ts";
import { standInApp, standInSignIn, standInVerifiedOrder, type StandInApp } from "../../../test/bankid-stand-in-app.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { expectNoBankIdTokensInAnswers, expectNoSecretsInAnswers } from "../../../test/secrets.ts";
import { profile } from "../../../test/profile.ts";
import { holdsPartOf, reachable } from "../../../test/reachable.ts";
import { SECOND, addSignInIdentity, expectNoSecretsAtRestFromSignInApps, expectNoTokensFromSignInApps, testClock, type TestIdentity } from "../../../test/sign-in.ts";
import { errorReport } from "../../api/report.ts";
import { serverConfig } from "../../config.ts";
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
    const order = await standInVerifiedOrder(bankId, session, personalIdentityNumber, "updateMe", { name: "Alva Hemlig" });
    expect(order.collected).toEqual({ status: "complete" });
    expect((await profile.updateMe(bankId.server, session, { name: "Alva Hemlig", verification: { bankIdOrderId: order.orderId } })).status).toBe(200);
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

  it("a provider's error reaches a report and an answer only as its code and status: the stand-in's details reach neither", async () => {
    const details = `Ogiltigt personnummer ${detailsNumber} (${detailsNumber.replace("-", "")}) och hemligheten ${DETAILS_SECRET}`;
    const bodies = bankId.server.bodies.length;
    const reports = bankId.server.reports.length;
    // At a start: BankID refuses the order's parameters.
    bankId.stand.answerNext(400, { errorCode: "invalidParameters", details });
    // An own error of NortFox's request: 500, whatever part 3b makes of the other codes.
    expect((await startLogin(bankId.server)).status).toBe(500);
    // At a collect: BankID fails inside.
    const order = await startedLogin(bankId.server);
    bankId.stand.answerNext(500, { errorCode: "internalError", details });
    bankId.server.clock.advance(2 * SECOND);
    const collected = await collectLogin(bankId.server, order.orderId, order.login);
    expect(collected.status).toBeGreaterThanOrEqual(500);
    await bankId.server.app.afterAnswer.idle();
    const answers = bankId.server.bodies.slice(bodies);
    const reported = bankId.server.reports.slice(reports);
    expect(reported.length).toBeGreaterThanOrEqual(2);
    const providerErrors = reported.filter((error): error is BankIdProviderError => error instanceof BankIdProviderError);
    expect(providerErrors.map((error) => `${error.call} ${error.source} ${error.kind} ${String(error.status)}`)).toEqual(
      expect.arrayContaining(["start bankid invalidParameters 400", "collect bankid internalError 500"]),
    );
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
  });

  it("no answer, report or row holds a token or a secret of the stand-in", async () => {
    expectNoTokensFromSignInApps();
    const secrets = bankId.secrets();
    expectNoSecretsInAnswers(bankId.server.bodies, bankId.server.reports, { ...secrets, passwords: [...secretForms, DETAILS_SECRET] });
    expectNoBankIdTokensInAnswers(bankId.server.bodies, bankId.server.reports, secrets);
    await expectNoSecretsAtRestFromSignInApps(db, { ...secrets, passwords: [...secretForms, DETAILS_SECRET, ...people.map((person) => person.password)] });
  });
});
