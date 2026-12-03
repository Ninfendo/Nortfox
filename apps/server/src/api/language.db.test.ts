// SPDX-License-Identifier: AGPL-3.0-only

// The server writes the detail of its problem details from packages/i18n,
// in the language of the request's person, and in Swedish when the request
// names no person, such as a failed sign-in (issue #13, S1 and the server's
// half of I3; plan D8). The same holds by REST and through MCP, where the
// person is the token's. The title stays the status's phrase, and the code
// never changes with the language: programs read the code. The people and
// the companies are made up.

import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, callTool, mcpClient, type AppPool } from "../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../test/database.ts";
import { expectNoTokensButIssuedFromSignInApps, mcpLogin } from "../../test/oauth.ts";
import { profile } from "../../test/profile.ts";
import { chooseCompany, getAs, jsonOf, passwordStep, signInApp, testClock, type SignInApp } from "../../test/sign-in.ts";
import { apiCompany, type ApiCompany } from "../../test/users.ts";

const SWEDISH = {
  signInFailed: "Inloggningen misslyckades: e-postadressen, personnumret eller lösenordet är fel.",
  notAvailable: "Personen är ingen aktiv användare i företaget som companyId anger, eller så finns det inte.",
  invalid: "Begäran passar inte åtgärden. Varje fältfel anger sitt fält.",
  unknown: "Fältet /zz hör inte till den här åtgärden.",
};

const ENGLISH = {
  signInFailed: "The sign-in failed: the identifier or the password is wrong.",
  notAvailable: "The person is no active member of the company that companyId names, or it does not exist.",
  invalid: "The request does not fit the operation. Each field problem names its field.",
  unknown: "The field /zz is not part of this operation.",
};

describe("the language of the server's texts", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let pool: AppPool;
  let server: SignInApp;
  let company: ApiCompany;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    pool = appPool(db, 4);
    server = signInApp(pool.database, { clock: testClock() });
    company = await apiCompany(server, { app, owner }, "Testbolaget Språk AB");
  });

  afterAll(async () => {
    expectNoTokensButIssuedFromSignInApps();
    await pool.pool.end();
    await db.close();
  });

  async function setLanguage(language: "sv" | "en"): Promise<void> {
    await jsonOf(await profile.updateMe(server, company.session, { language }));
  }

  /** A refusal by a rule and a refusal of a field, both on /v1, as the company's creator. */
  async function refusals(): Promise<{ readonly rule: unknown; readonly field: unknown }> {
    const rule = await jsonOf(await chooseCompany(server, company.session, randomUUID()), 422);
    const field = await jsonOf(await getAs(server, company.session, "/v1/me?zz=1"), 400);
    return { rule, field };
  }

  it("gives a failed sign-in, which names no person, its text in Swedish", async () => {
    const failed = await passwordStep(server, "nobody@example.com", "fel-lösenord-här");
    expect(await jsonOf(failed, 422)).toEqual({ type: "about:blank", title: "Unprocessable Content", status: 422, detail: SWEDISH.signInFailed, code: "sign-in-failed" });
  });

  it("gives a person whose language is sv the Swedish texts on /v1, and one whose language is en the English, with the same title and code", async () => {
    await setLanguage("sv");
    const swedish = await refusals();
    expect(swedish.rule).toEqual({
      type: "about:blank",
      title: "Unprocessable Content",
      status: 422,
      detail: SWEDISH.notAvailable,
      code: "company-not-available",
      pointer: "/companyId",
    });
    expect(swedish.field).toEqual({
      type: "about:blank",
      title: "Bad Request",
      status: 400,
      detail: SWEDISH.invalid,
      code: "invalid-request",
      errors: [{ code: "unknown-parameter", detail: SWEDISH.unknown, pointer: "/zz" }],
    });
    await setLanguage("en");
    const english = await refusals();
    expect(english.rule).toEqual({ ...(swedish.rule as object), detail: ENGLISH.notAvailable });
    expect(english.field).toEqual({ ...(swedish.field as object), detail: ENGLISH.invalid, errors: [{ code: "unknown-parameter", detail: ENGLISH.unknown, pointer: "/zz" }] });
    await setLanguage("sv");
  });

  it("gives sign-in-failed in English to a browser whose session is an English person's", async () => {
    await setLanguage("en");
    const failed = await passwordStep(server, "nobody@example.com", "fel-lösenord-här", { cookies: { session: company.session } });
    expect(await jsonOf(failed, 422)).toEqual({ type: "about:blank", title: "Unprocessable Content", status: 422, detail: ENGLISH.signInFailed, code: "sign-in-failed" });
    await setLanguage("sv");
  });

  it("gives the token's person's language through MCP, read again on each request", async () => {
    const token = (await mcpLogin(server, company.session, company.id)).tokens.access_token;
    const client = await mcpClient(server.app, { token });
    const swedish = await callTool(client, "getMe", { zz: 1 });
    expect(swedish).toEqual({
      isError: true,
      structured: {
        type: "about:blank",
        title: "Bad Request",
        status: 400,
        detail: SWEDISH.invalid,
        code: "invalid-request",
        errors: [{ code: "unknown-field", detail: SWEDISH.unknown, pointer: "/zz" }],
      },
    });
    await setLanguage("en");
    const english = await callTool(client, "getMe", { zz: 1 });
    expect(english).toEqual({
      isError: true,
      structured: { ...(swedish.structured as object), detail: ENGLISH.invalid, errors: [{ code: "unknown-field", detail: ENGLISH.unknown, pointer: "/zz" }] },
    });
    await client.close();
    await setLanguage("sv");
  });
});
