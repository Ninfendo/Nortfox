// SPDX-License-Identifier: AGPL-3.0-only

// The scan of the database at the end of each sign-in test file is a guard
// of its own. It must fail on every password and TOTP code that a sign-in app
// of the file sent, right or wrong, once it is stored in clear, also when the
// test names only the right passwords. It must fail on every TOTP secret that
// the file made for a person, or that an answer gave, also when the test
// names none. It must fail on every PKCE verifier that the file made or
// that a sign-in app sent, also when the test names none. It must fail on a
// token of any kind in clear, on a BankID auto-start token anywhere, and on a
// QR start token outside its order's own row. And it must take no
// transaction id for a code, and fail on a column of another type with the
// name of an xid8 column, whose value it would skip.

import { randomBytes } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool } from "../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../test/database.ts";
import { addCompanyWithOwner } from "../../test/ledger.ts";
import { startLogin } from "../../test/bankid.ts";
import { someVerifier } from "../../test/oauth.ts";
import { expectNoSecretsAtRest } from "../../test/secrets.ts";
import {
  addSignInIdentity,
  challengeOf,
  expectNoSecretsAtRestFromSignInApps,
  expectNoTokensFromSignInApps,
  jsonOf,
  passwordStep,
  sentSecrets,
  signInApp,
  totpStep,
  wrongCodeOf,
} from "../../test/sign-in.ts";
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
    const { started } = server.bankId.orderOf(answer.autoStartToken);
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
