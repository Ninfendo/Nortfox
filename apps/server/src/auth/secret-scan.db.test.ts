// SPDX-License-Identifier: AGPL-3.0-only

// The scan of the database at the end of each sign-in test file is a guard
// of its own. It must fail on every password and TOTP code that a sign-in app
// of the file sent, right or wrong, once it is stored in clear, also when the
// test names only the right passwords. It must fail on every TOTP secret that
// the file made for a person, or that an answer gave, also when the test
// names none. It must fail on every PKCE verifier that the file made or
// that a sign-in app sent, also when the test names none. It must fail on a
// token of any kind in clear, on a BankID auto-start token anywhere, and on a
// QR start token outside its order's own row, of the fake provider and of
// one that a test gives a sign-in app, such as the relying party provider
// against the stand-in, with that provider's QR start secrets too (slice 2f,
// part 3a). It must fail on an OIDC
// provider's authorization code, ID token and access token, and on a code
// that a test sent the callback itself, in a row; and so must the scan of
// answers, reports and mails. And it must take no
// transaction id for a code, and fail on a column of another type with the
// name of an xid8 column, whose value it would skip.

import { randomBytes, randomUUID } from "node:crypto";
import type { CustomFetch } from "openid-client";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool } from "../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../test/database.ts";
import { TestIdentityProvider } from "../../test/identity-provider.ts";
import { addCompanyWithOwner } from "../../test/ledger.ts";
import { startLogin } from "../../test/bankid.ts";
import { standIn } from "../../test/bankid-stand-in.ts";
import { anonymously, later, tokenHash } from "../../test/identities.ts";
import { approve, openRequest, registerClient, someVerifier } from "../../test/oauth.ts";
import { backAt, callbackOidc, expectRefusedTo, startOidc } from "../../test/oidc.ts";
import { expectNoSecretsAtRest } from "../../test/secrets.ts";
import {
  TEST_ORIGIN,
  addSignInIdentity,
  challengeOf,
  expectNoSecretsAtRestFromSignInApps,
  expectNoSecretsFromSignInApps,
  expectNoTokensFromSignInApps,
  jsonOf,
  passwordStep,
  sentSecrets,
  signInApp,
  totpStep,
  wrongCodeOf,
} from "../../test/sign-in.ts";
import { emailCodeMail } from "../mail/texts.ts";
import { relyingParty } from "../modules/auth/bankid/relying-party.ts";
import { OidcProviders } from "../modules/auth/oidc.ts";
import { newToken } from "./tokens.ts";
import { base32Encode, newTotpSecret, otpauthUri } from "./totp.ts";

describe("the scan of the database after sign-ins", () => {
  let db: TestDatabase;
  let owner: Client;
  let pool: AppPool;

  beforeAll(async () => {
    db = await freshDatabase();
    owner = await db.connect("owner");
    pool = appPool(db, 2);
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  it("fails on a wrong password or a code that a sign-in app sent, once it is in clear in a table", async () => {
    const server = signInApp(pool.database);
    const person = await addSignInIdentity(owner, { twoStep: "every_login" });
    const typed = "fel-lösenord-som-läcker";
    expect((await passwordStep(server, person.email, typed)).status).toBe(422);
    const challenge = await challengeOf(await passwordStep(server, person.email, person.password));
    const code = wrongCodeOf(person, server.clock.now());
    expect((await totpStep(server, challenge, code)).status).toBe(422);
    await server.app.afterAnswer.idle();
    expect(sentSecrets()).toEqual({ passwords: [typed, person.password], codes: [code] });
    const named = { passwords: [person.password], totpSecrets: person.totpSecret === undefined ? [] : [person.totpSecret] };
    await expectNoSecretsAtRestFromSignInApps(db, named);
    for (const leak of [typed, code]) {
      await owner.query("UPDATE access.identities SET name = $2 WHERE id = $1", [person.id, leak]);
      await expect(expectNoSecretsAtRestFromSignInApps(db, named)).rejects.toThrow("The database holds a token or a secret in clear.");
    }
    await owner.query("UPDATE access.identities SET name = 'Alva Berg' WHERE id = $1", [person.id]);
    await expectNoSecretsAtRestFromSignInApps(db, named);
    expectNoTokensFromSignInApps();
  });

  it("fails on a TOTP secret that the test file made or that an answer gave, once it is in clear, though the test names none", async () => {
    const server = signInApp(pool.database);
    const person = await addSignInIdentity(owner);
    // An answer that holds a new secret in its otpauth URI, as completeSetup's does.
    const enrolled = newTotpSecret();
    server.bodies.push(JSON.stringify({ totpEnrolment: { otpauthUri: otpauthUri(enrolled, "signe.ek@example.com") } }));
    await expectNoSecretsAtRestFromSignInApps(db);
    for (const leak of [person.totpSecret?.toString("hex") ?? "", base32Encode(enrolled)]) {
      await owner.query("UPDATE access.identities SET name = $2 WHERE id = $1", [person.id, leak]);
      await expect(expectNoSecretsAtRestFromSignInApps(db)).rejects.toThrow("The database holds a token or a secret in clear.");
    }
    await owner.query("UPDATE access.identities SET name = 'Signe Ek' WHERE id = $1", [person.id]);
    await expectNoSecretsAtRestFromSignInApps(db);
  });

  it("fails on a PKCE verifier that the test file made or that a sign-in app sent, once it is in clear in a table, though the test names none", async () => {
    const server = signInApp(pool.database);
    const person = await addSignInIdentity(owner);
    const made = someVerifier();
    // A verifier that no helper made, sent as a form as an MCP client's own library sends it.
    const sent = randomBytes(48).toString("base64url");
    const form = new URLSearchParams({ grant_type: "authorization_code", code: "kod", client_id: "nfk_AAAAAAAAAAAAAAAAAAAAAA", code_verifier: sent });
    const answer = await server.send("/v1/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form });
    expect(answer.status).toBe(400);
    await expectNoSecretsAtRest(db);
    for (const leak of [made, sent]) {
      await owner.query("UPDATE access.identities SET name = $2 WHERE id = $1", [person.id, leak]);
      await expect(expectNoSecretsAtRest(db)).rejects.toThrow("The database holds a token or a secret in clear.");
      await expect(expectNoSecretsAtRestFromSignInApps(db)).rejects.toThrow("The database holds a token or a secret in clear.");
    }
    await owner.query("UPDATE access.identities SET name = 'Ebba Holm' WHERE id = $1", [person.id]);
    await expectNoSecretsAtRest(db);
    expectNoTokensFromSignInApps();
  });

  it("fails on a token of any kind, once it is in clear in a table", async () => {
    const person = await addSignInIdentity(owner);
    await expectNoSecretsAtRest(db);
    await expectNoSecretsAtRestFromSignInApps(db);
    for (const leak of [newToken("session"), newToken("challenge")]) {
      await owner.query("UPDATE access.identities SET name = $2 WHERE id = $1", [person.id, leak]);
      await expect(expectNoSecretsAtRest(db)).rejects.toThrow("The database holds a token or a secret in clear.");
      await expect(expectNoSecretsAtRestFromSignInApps(db)).rejects.toThrow("The database holds a token or a secret in clear.");
    }
    await owner.query("UPDATE access.identities SET name = 'Tove Lind' WHERE id = $1", [person.id]);
    await expectNoSecretsAtRest(db);
    await expectNoSecretsAtRestFromSignInApps(db);
  });

  it("fails on a BankID auto-start token anywhere, and on a QR start token outside its order's own row, though the test names neither", async () => {
    const server = signInApp(pool.database);
    const answer = await jsonOf<{ autoStartToken: string }>(await startLogin(server));
    const { started } = server.bankId.orderOf(answer);
    const person = await addSignInIdentity(owner);
    // The order's own row keeps its QR start token, to make each collect's QR data: no hit.
    await expectNoSecretsAtRestFromSignInApps(db);
    for (const leak of [started.autoStartToken, started.qrStartToken]) {
      await owner.query("UPDATE access.identities SET name = $2 WHERE id = $1", [person.id, leak]);
      await expect(expectNoSecretsAtRestFromSignInApps(db)).rejects.toThrow("The database holds a token or a secret in clear.");
    }
    await owner.query("UPDATE access.identities SET name = 'Signe Ek' WHERE id = $1", [person.id]);
    await expectNoSecretsAtRestFromSignInApps(db);
  });

  it("fails on a QR start secret, an auto-start token or a QR start token of a provider that a test gave a sign-in app, the stand-in's, in a row, a report or an answer, though the test names none", async () => {
    const stand = await standIn();
    try {
      const server = signInApp(pool.database, { options: { bankId: relyingParty(stand.endpoint, stand.credentials) } });
      expect((await startLogin(server, { kind: "this-device" })).status).toBe(200);
      expect((await startLogin(server)).status).toBe(200);
      const [thisDevice, otherDevice] = server.providerStarts;
      if (thisDevice === undefined || otherDevice === undefined) {
        throw new Error("The stand-in answered no start.");
      }
      const person = await addSignInIdentity(owner);
      // The answers give the auto-start token and the QR data, and the orders' own rows keep their QR start tokens: no hit.
      await expectNoSecretsAtRestFromSignInApps(db);
      expectNoSecretsFromSignInApps();
      for (const leak of [thisDevice.qrStartSecret, otherDevice.qrStartSecret, thisDevice.autoStartToken, otherDevice.qrStartToken]) {
        await owner.query("UPDATE access.identities SET name = $2 WHERE id = $1", [person.id, leak]);
        await expect(expectNoSecretsAtRestFromSignInApps(db)).rejects.toThrow("The database holds a token or a secret in clear.");
      }
      await owner.query("UPDATE access.identities SET name = 'Signe Ek' WHERE id = $1", [person.id]);
      await expectNoSecretsAtRestFromSignInApps(db);
      // An answer or a report that holds a QR start secret or an auto-start token where none belongs.
      for (const leak of [thisDevice.qrStartSecret, otherDevice.autoStartToken]) {
        server.reports.push(new Error(`made up: ${leak}`));
        expect(expectNoSecretsFromSignInApps).toThrow();
        server.reports.pop();
        server.bodies.push(JSON.stringify({ status: "failed", note: leak }));
        expect(expectNoSecretsFromSignInApps).toThrow();
        server.bodies.pop();
      }
      expectNoSecretsFromSignInApps();
    } finally {
      await stand.close();
    }
  });

  it("fails on an OIDC provider's code, ID token or access token, and on a code that a test sent the callback, in a row, a report, an answer or a mail, though the test names none", async () => {
    const idp = await TestIdentityProvider.start(TEST_ORIGIN);
    try {
      // The token endpoint's answer, as NortFox got it.
      const given: string[] = [];
      const fetch: CustomFetch = async (url, options) => {
        const answer = await idp.hereFetch(url, options);
        if (new URL(url).pathname.endsWith("/token") && answer.ok) {
          const body = (await answer.clone().json()) as Readonly<Record<string, unknown>>;
          given.push(String(body["id_token"]), String(body["access_token"]));
        }
        return answer;
      };
      const server = signInApp(pool.database, { options: { oidc: new OidcProviders(idp.entries(), { fetch }) } });
      const account = idp.addAccount("test-idp", { id: `account-${randomUUID()}`, email: "konto.skanning@example.org" }).id;
      const started = await startOidc(server, "test-idp");
      const back = await backAt(server, await idp.browse(started.location, account));
      const code = back.searchParams.get("code") ?? "";
      // No identity linked the account: NortFox exchanges the code, checks the ID token, and sends the browser to the login page.
      await expectRefusedTo(await callbackOidc(server, "test-idp", back.search, started.login), "oidc-account-not-linked");
      expect(given).toHaveLength(2);
      // A code that no provider gave, which the test sends the callback itself.
      const madeUp = `made-up-code-of-the-scan-${randomUUID()}`;
      await expectRefusedTo(await callbackOidc(server, "test-idp", `?code=${madeUp}&state=${newToken("oidcState")}`, started.login), "sign-in-failed");
      await server.app.afterAnswer.idle();
      const person = await addSignInIdentity(owner);
      await expectNoSecretsAtRestFromSignInApps(db);
      expectNoSecretsFromSignInApps();
      for (const leak of [code, ...given, madeUp]) {
        expect(leak.length).toBeGreaterThanOrEqual(20);
        await owner.query("UPDATE access.identities SET name = $2 WHERE id = $1", [person.id, leak]);
        await expect(expectNoSecretsAtRestFromSignInApps(db)).rejects.toThrow("The database holds a token or a secret in clear.");
        server.reports.push(new Error(`The exchange failed with ${leak}.`));
        expect(() => {
          expectNoSecretsFromSignInApps();
        }).toThrow("A password or a code reached a report.");
        server.reports.pop();
        server.bodies.push(JSON.stringify({ code: "sign-in-failed", detail: `Not ${leak}.` }));
        expect(() => {
          expectNoSecretsFromSignInApps();
        }).toThrow("A password or a code reached an answer.");
        server.bodies.pop();
        server.mail.messages.push(emailCodeMail({ to: "signe.ny@example.com", name: `Signe ${leak}`, code: "604213" }, "sv"));
        expect(() => {
          expectNoSecretsFromSignInApps();
        }).toThrow("A secret reached a mail that does not carry it.");
        server.mail.messages.pop();
      }
      await owner.query("UPDATE access.identities SET name = 'Signe Ek' WHERE id = $1", [person.id]);
      await expectNoSecretsAtRestFromSignInApps(db);
      expectNoSecretsFromSignInApps();
    } finally {
      await idp.close();
    }
  });

  // A nonce or a PKCE challenge is 43 characters of base64url made at
  // random, which holds nf, a letter, an underscore and 28 characters more
  // by chance about once in 50,000 (#172). The scan reads such a column by
  // its form, and every other column for a token's pattern.
  it("takes an OIDC request's nonce and an MCP request's and code's PKCE challenge that hold a token's pattern by chance for no token, but finds the pattern in another column", async () => {
    // A made-up value of 43 characters of base64url, with nfs_ in its middle.
    const byChance = "Gq7XbLw2PzRnfs_Vt8kHy3MaJc6EoQ1uWd9iBx-Zr4F";
    const at = new Date("2090-03-15T10:00:00.000Z");
    const app = await db.connect("app");
    try {
      // The verifier, sealed as the server seals it: version 1, a key id, and 71 bytes more.
      const sealed = Buffer.concat([Buffer.from([1, 1]), randomBytes(71)]);
      await anonymously(app, "SELECT access.open_oidc_login($1, $2, $3, 'test-idp', $4, NULL, NULL, $5, $6)", [tokenHash(), byChance, sealed, tokenHash(), at, later(at, 10)]);
      const made = await addCompanyWithOwner(app);
      const client = await registerClient(app);
      const request = await openRequest(app, client.id, { challenge: byChance, at });
      const approval = await approve(app, { company: made.row.company_id, membership: made.membership, who: { actor: made.owner, kind: "user" } }, request);
      expect(approval.codeId).not.toBeNull();
      const admin = await db.admin();
      const held = await admin.query<{ held: string }>(
        `SELECT 'nonce' AS held FROM access.oidc_requests WHERE nonce = $1
         UNION ALL SELECT 'request' FROM access.oauth_requests WHERE code_challenge = $1
         UNION ALL SELECT 'code' FROM access.oauth_codes WHERE code_challenge = $1`,
        [byChance],
      );
      await admin.end();
      expect(held.rows.map((row) => row.held)).toEqual(["nonce", "request", "code"]);
      await expectNoSecretsAtRest(db);
      await owner.query("UPDATE access.identities SET name = $2 WHERE id = $1", [made.owner, byChance]);
      await expect(expectNoSecretsAtRest(db)).rejects.toThrow("The database holds a token or a secret in clear.");
      await owner.query("UPDATE access.identities SET name = 'Dagny Lund' WHERE id = $1", [made.owner]);
      await expectNoSecretsAtRest(db);
    } finally {
      await app.end();
    }
  });

  // PostgreSQL writes an xid8 as a JSON string of digits. A code with the
  // digits of a transaction id is no hit in audit.history or
  // ledger.transaction_actors, at any count of digits, but still is in any
  // other column.
  it("takes no transaction id for a code, but finds its digits in another column", async () => {
    const app = await db.connect("app");
    const made = await addCompanyWithOwner(app);
    await app.end();
    const admin = await db.admin();
    const ids = await admin.query<{ source: string; id: string }>(
      `SELECT 'audit.history' AS source, transaction_id::text AS id FROM audit.history
       UNION SELECT 'ledger.transaction_actors', transaction_id::text FROM ledger.transaction_actors`,
    );
    await admin.end();
    expect(new Set(ids.rows.map((row) => row.source))).toEqual(new Set(["audit.history", "ledger.transaction_actors"]));
    const codes = [...new Set(ids.rows.map((row) => row.id))];
    await expectNoSecretsAtRest(db, { codes });
    for (const leak of codes) {
      await owner.query("UPDATE access.identities SET name = $2 WHERE id = $1", [made.owner, leak]);
      await expect(expectNoSecretsAtRest(db, { codes })).rejects.toThrow("The database holds a token or a secret in clear.");
    }
    await owner.query("UPDATE access.identities SET name = 'Dagny Lund' WHERE id = $1", [made.owner]);
    await expectNoSecretsAtRest(db, { codes });
  });

  // The scan skips the value of a column by the name of an xid8 column. A
  // text column of that name could then hide a code, so the scan refuses
  // one in each scanned schema, with any of the names.
  it.each([
    ["ledger", "transaction_id"],
    ["access", "created_xact"],
    ["audit", "deleted_xact"],
  ])("fails on a column in %s of another type than xid8 with the name %s, which would hide a code", async (schema, column) => {
    const code = "476399";
    const table = `${schema}.name_clash`;
    const admin = await db.admin();
    try {
      await admin.query(`CREATE TABLE ${table} (${column} text NOT NULL)`);
      await admin.query(`INSERT INTO ${table} VALUES ($1)`, [code]);
      // The assertion's message, and the clash it names.
      await expect(expectNoSecretsAtRest(db, { codes: [code] })).rejects.toThrow(
        new RegExp(`A column of another type has the name of an xid8 column, whose value the scan takes for a transaction id\\..*'${schema}\\.name_clash\\.${column}'`, "s"),
      );
    } finally {
      await admin.query(`DROP TABLE IF EXISTS ${table}`);
      await admin.end();
    }
    await expectNoSecretsAtRest(db, { codes: [code] });
  });
});
