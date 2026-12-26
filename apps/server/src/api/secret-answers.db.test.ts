// SPDX-License-Identifier: AGPL-3.0-only

// A write whose answer holds a secret (plan 2.2, "Answers that hold a
// secret"): the runner keeps its key with the fingerprint, the status and
// the answer less each secret field, and never the secret. A repeat of the
// same request with the key gets 409 answer-shown-once, with the answer it
// kept as the problem's answer, so a client can end what the first call made
// and try again with a new key. The same key with another request gets 422,
// as for any write. These run through /v1 as nortfox_app, with
// createApiToken: a token shown once, which the database keeps only as its
// hash, and which no MCP token reaches (session-required); and through /v1
// with approveAuthorizationRequest, whose redirect
// back to the MCP client carries the code, denyAuthorizationRequest,
// whose redirect carries the client's state, and startBankIdVerification,
// whose answer carries the BankID order's id, with the fake provider and with
// the stand-in of BankID's relying party API. The scan of the database at the
// end finds no token anywhere, the stored answers and the
// behandlingshistorik included.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { appPool, callTool, mcpClient, type AppPool, type ProblemBody } from "../../test/api.ts";
import { BANKID_PACE_MS, bankIdSignIn, collectVerification, startVerification, turnOnBankId } from "../../test/bankid.ts";
import { standIn } from "../../test/bankid-stand-in.ts";
import { freshDatabase, type TestDatabase } from "../../test/database.ts";
import { PERSONAL_IDENTITY_NUMBERS } from "../../test/identities.ts";
import { approveRequest, authorizeOverHttp, denyRequest, exchangeCode, expectNoTokensButIssuedFromSignInApps, mcpLogin, redirectParams, registerOverHttp, someVerifier, tokensOf } from "../../test/oauth.ts";
import { expectNoTokens, tokensIn } from "../../test/secrets.ts";
import {
  TEST_ORIGIN,
  addSignInIdentity,
  chooseCompany,
  cookieHeader,
  expectNoSecretsAtRestFromSignInApps,
  jsonOf,
  signIn,
  signInApp,
  writeAs,
  type SignInApp,
} from "../../test/sign-in.ts";
import { tokenHash } from "../auth/tokens.ts";
import { relyingParty } from "../modules/auth/bankid/relying-party.ts";
import { clientBody, sendSecretWrite } from "../../test/clients.ts";

/** What createApiToken answers: the token's facts, and the token, shown once. */
const MadeToken = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  scopes: z.array(z.string()),
  userId: z.uuid(),
  createdAt: z.string(),
  token: z.string(),
});

/** The answer that createApiToken keeps with its key: the same, without the token. */
function keptOf(made: z.infer<typeof MadeToken>): Record<string, unknown> {
  return { id: made.id, name: made.name, scopes: made.scopes, userId: made.userId, createdAt: made.createdAt };
}

describe("a write whose answer holds a secret", () => {
  let db: TestDatabase;
  let owner: Client;
  /** Reads the company tables past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let session: string;
  let companyId: string;

  beforeAll(async () => {
    db = await freshDatabase();
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    server = signInApp(pool.database);
    const person = await addSignInIdentity(owner);
    session = (await signIn(server, person)).session;
    companyId = (await jsonOf<{ id: string }>(await writeAs(server, session, "POST", "/v1/companies", { name: "Testbolaget Alfa AB", organizationNumber: "556000-0167" }), 201)).id;
    await jsonOf(await chooseCompany(server, session, companyId));
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** The first call, past the sign-in app's record of answers: its answer holds the token, as it must, so the scan of the other answers stays strict. */
  async function firstCall(key: string, name: string): Promise<Response> {
    return server.app.hono.request("/v1/api-tokens", {
      method: "POST",
      headers: { origin: TEST_ORIGIN, "content-type": "application/json", "idempotency-key": key, ...cookieHeader({ session }) },
      body: JSON.stringify({ name, scopes: ["bookkeeping"] }),
    });
  }

  async function keptAnswers(key: string): Promise<unknown[]> {
    return (await superuser.query<{ response_body: unknown }>("SELECT response_body FROM ledger.idempotency_keys WHERE idempotency_key = $1", [key])).rows.map(
      (row) => row.response_body,
    );
  }

  async function tokensNamed(name: string): Promise<{ id: string; token_hash: Buffer }[]> {
    return (await superuser.query<{ id: string; token_hash: Buffer }>("SELECT id, token_hash FROM access.api_tokens WHERE name = $1", [name])).rows;
  }

  it("answers the token once, and keeps the answer of its key without it", async () => {
    const made = MadeToken.parse(await jsonOf(await firstCall("make-export", "Bokföringsexport"), 201));
    expect(made).toMatchObject({ name: "Bokföringsexport", scopes: ["bookkeeping"] });
    expect(made.token).toMatch(/^nft_[A-Za-z0-9_-]{43}$/);
    expect(await tokensNamed("Bokföringsexport")).toEqual([{ id: made.id, token_hash: tokenHash(made.token) }]);
    expect(await keptAnswers("make-export")).toEqual([keptOf(made)]);
  });

  it("refuses a repeat of the same request with 409 answer-shown-once and the token's id, and makes no second token; by MCP a token gets session-required", async () => {
    const made = MadeToken.parse(await jsonOf(await firstCall("make-import", "Bankimport"), 201));
    const kept = keptOf(made);
    const shownOnce: ProblemBody & { readonly answer: unknown } = {
      type: "about:blank",
      title: "Conflict",
      status: 409,
      detail:
        "Det första svaret på den här idempotensnyckeln innehöll en hemlighet, som bara visas en gång. answer ger resten av svaret, till exempel id för det som skapades. " +
        "Har hemligheten kommit bort, avsluta det som skapades och skicka begäran igen med en ny nyckel.",
      code: "answer-shown-once",
      answer: kept,
    };
    const again = await writeAs(server, session, "POST", "/v1/api-tokens", { name: "Bankimport", scopes: ["bookkeeping"] }, { key: "make-import" });
    expect(again.headers.get("content-type")).toBe("application/problem+json");
    expect(await jsonOf(again, 409)).toEqual(shownOnce);
    // An MCP token of the same person is refused the operation, before its key is read: it holds no browser session.
    const client = await mcpClient(server.app, { token: (await mcpLogin(server, session, companyId)).tokens.access_token });
    expect(await callTool(client, "createApiToken", { name: "Bankimport", scopes: ["bookkeeping"], idempotencyKey: "make-import" })).toMatchObject({
      isError: true,
      structured: { status: 403, code: "session-required" },
    });
    await client.close();
    expect((await tokensNamed("Bankimport")).map((row) => row.id)).toEqual([made.id]);
    expect(await keptAnswers("make-import")).toEqual([kept]);
  });

  it("refuses the same key with another request with 422 idempotency-key-reused, and makes no token", async () => {
    await jsonOf(await firstCall("make-payroll", "Lönefil"), 201);
    const other = await writeAs(server, session, "POST", "/v1/api-tokens", { name: "Lönefil två", scopes: ["bookkeeping"] }, { key: "make-payroll" });
    expect((await jsonOf<ProblemBody>(other, 422)).code).toBe("idempotency-key-reused");
    expect(await tokensNamed("Lönefil två")).toEqual([]);
  });

  /** The answers that the person's keys keep for `key`. */
  async function keptPersonAnswers(key: string): Promise<unknown[]> {
    return (await superuser.query<{ response_body: unknown }>("SELECT response_body FROM access.idempotency_keys WHERE idempotency_key = $1", [key])).rows.map(
      (row) => row.response_body,
    );
  }

  /** The problem of a repeat of a write whose first answer held a secret, with the rest of that answer. */
  function shownOnceWith(answer: Record<string, unknown>): ProblemBody & { readonly answer: unknown } {
    return {
      type: "about:blank",
      title: "Conflict",
      status: 409,
      detail:
        "Det första svaret på den här idempotensnyckeln innehöll en hemlighet, som bara visas en gång. answer ger resten av svaret, till exempel id för det som skapades. " +
        "Har hemligheten kommit bort, avsluta det som skapades och skicka begäran igen med en ny nyckel.",
      code: "answer-shown-once",
      answer,
    };
  }

  it("keeps the answer of an approval's key without the redirect that holds the code, and refuses its repeat with answer-shown-once", async () => {
    const clientId = await registerOverHttp(server);
    const verifier = someVerifier();
    const opened = await authorizeOverHttp(server, clientId, verifier);
    const body = { companyId, scopes: ["companyinformation"] };
    const first = await jsonOf<{ redirectTo: string }>(await approveRequest(server, session, opened.request, body, { login: opened.binding, key: "approve-once" }));
    const code = redirectParams(first.redirectTo)["code"] ?? "";
    expect(code).toMatch(/^nfa_[A-Za-z0-9_-]{43}$/);
    expect(await keptAnswers("approve-once")).toEqual([{}]);
    const again = await approveRequest(server, session, opened.request, body, { login: opened.binding, key: "approve-once" });
    expect(await jsonOf(again, 409)).toEqual(shownOnceWith({}));
    // The same key with another request is another request's.
    const other = await approveRequest(server, session, opened.request, { ...body, scopes: ["profile"] }, { login: opened.binding, key: "approve-once" });
    expect((await jsonOf<ProblemBody>(other, 422)).code).toBe("idempotency-key-reused");
    // The code works, once.
    expect((await tokensOf(await exchangeCode(server, clientId, code, verifier))).scope).toBe("companyinformation");
  });

  it("keeps the answer of a denial's key without the redirect that holds the state, and refuses its repeat with answer-shown-once", async () => {
    const opened = await authorizeOverHttp(server, await registerOverHttp(server), someVerifier());
    const first = await jsonOf<{ redirectTo: string }>(await denyRequest(server, session, opened.request, { login: opened.binding, key: "deny-once" }));
    expect(redirectParams(first.redirectTo)).toMatchObject({ error: "access_denied", state: "made-up-state" });
    expect(await keptPersonAnswers("deny-once")).toEqual([{}]);
    expect(await jsonOf(await denyRequest(server, session, opened.request, { login: opened.binding, key: "deny-once" }), 409)).toEqual(shownOnceWith({}));
  });

  it("keeps the answer of a BankID verification's start without the order's id, the auto-start token and the QR data, and refuses its repeat with answer-shown-once, starting no second order", async () => {
    const person = await addSignInIdentity(owner, { personalIdentityNumber: PERSONAL_IDENTITY_NUMBERS[0] });
    await turnOnBankId(owner, person.id);
    const bankIdSession = await bankIdSignIn(server, server.bankId, { ...person, personalIdentityNumber: PERSONAL_IDENTITY_NUMBERS[0] });
    const first = await jsonOf<{ orderId: string; kind: string; qrData: string }>(
      await startVerification(server, bankIdSession, "updateMe", { firstName: "Alva", lastName: "Ny" }, "start-once"),
      201,
    );
    expect(first.orderId).toMatch(/^nfb_[A-Za-z0-9_-]{43}$/);
    const { started } = server.bankId.orderOf(first);
    expect(first.qrData).toContain(started.qrStartToken);
    // The key keeps the answer without its secrets: the order's kind alone, which is none (slice 2f).
    expect(await keptPersonAnswers("start-once")).toEqual([{ kind: "other-device" }]);
    const orders = server.bankId.orders.size;
    const again = await jsonOf(await startVerification(server, bankIdSession, "updateMe", { firstName: "Alva", lastName: "Ny" }, "start-once"), 409);
    expect(again).toEqual(shownOnceWith({ kind: "other-device" }));
    expect(JSON.stringify(again)).not.toContain(started.autoStartToken);
    expect(JSON.stringify(again)).not.toContain(started.qrStartToken);
    expect(server.bankId.orders.size).toBe(orders);
    expect((await superuser.query("SELECT 1 FROM access.bankid_orders WHERE purpose = 'verification'")).rowCount).toBe(1);
    expect(tokensIn(await keptPersonAnswers("start-once"))).toEqual([]);
    // A pending collect gives fresh QR data. It asks BankID two seconds after the start (slice 2f). It takes no idempotency key (slice 2f,
    // part 3b): a key sent with it is ignored, no answer of it is kept, and a repeat with the same key runs again, with the QR data of its own second.
    server.clock.advance(BANKID_PACE_MS);
    const pending = await jsonOf<{ status: string; hintCode: string; qrData: string }>(await collectVerification(server, bankIdSession, first.orderId, "collect-once"));
    expect(pending).toMatchObject({ status: "pending", hintCode: "outstandingTransaction" });
    expect(pending.qrData).toContain(started.qrStartToken);
    expect(await keptPersonAnswers("collect-once")).toEqual([]);
    server.clock.advance(1000);
    const repeated = await jsonOf<{ status: string; hintCode: string; qrData: string }>(await collectVerification(server, bankIdSession, first.orderId, "collect-once"));
    expect(repeated).toMatchObject({ status: "pending", hintCode: "outstandingTransaction" });
    expect(repeated.qrData).toContain(started.qrStartToken);
    expect(repeated.qrData).not.toBe(pending.qrData);
    expect(await keptPersonAnswers("collect-once")).toEqual([]);
  });

  // The stand-in of BankID's relying party API gives the QR start secret over mutual TLS, as BankID does (slice 2f, part 3a; PL4 and PL9).
  it("keeps the answers of a BankID verification through the stand-in without the QR data, and no answer, kept answer or row holds the stand-in's QR start secret", async () => {
    const stand = await standIn();
    try {
      const person = await addSignInIdentity(owner, { personalIdentityNumber: PERSONAL_IDENTITY_NUMBERS[1] });
      await turnOnBankId(owner, person.id);
      const bankIdSession = await bankIdSignIn(server, server.bankId, { ...person, personalIdentityNumber: PERSONAL_IDENTITY_NUMBERS[1] });
      const standServer = signInApp(pool.database, { clock: server.clock, options: { bankId: relyingParty(stand.endpoint, stand.credentials) } });
      const first = await jsonOf<{ orderId: string; kind: string; qrData: string }>(
        await startVerification(standServer, bankIdSession, "updateMe", { firstName: "Alva", lastName: "Stand" }, "stand-start-once"),
        201,
      );
      const [started] = standServer.providerStarts;
      if (started === undefined) {
        throw new Error("The stand-in answered no start.");
      }
      expect(first.qrData).toContain(started.qrStartToken);
      expect(await keptPersonAnswers("stand-start-once")).toEqual([{ kind: "other-device" }]);
      server.clock.advance(BANKID_PACE_MS);
      const pending = await jsonOf<{ status: string; hintCode: string; qrData: string }>(await collectVerification(standServer, bankIdSession, first.orderId, "stand-collect-once"));
      expect(pending).toMatchObject({ status: "pending", hintCode: "outstandingTransaction" });
      expect(pending.qrData).toContain(started.qrStartToken);
      // The collect takes no idempotency key (slice 2f, part 3b), so no answer of it is kept.
      expect(await keptPersonAnswers("stand-collect-once")).toEqual([]);
      const secretHex = Buffer.from(started.qrStartSecret, "utf8").toString("hex");
      for (const kept of [await keptPersonAnswers("stand-start-once"), await keptPersonAnswers("stand-collect-once")]) {
        expect(JSON.stringify(kept)).not.toContain(started.qrStartSecret);
        expect(JSON.stringify(kept)).not.toContain(started.qrStartToken);
      }
      for (const body of standServer.bodies) {
        expect(body).not.toContain(started.qrStartSecret);
        expect(body.toLowerCase()).not.toContain(secretHex);
      }
      // The file's last scan reads the stand-in's QR start secret in every row too, as the sign-in app kept it.
      expect(standServer.providerStarts.map((each) => each.qrStartSecret)).toEqual([started.qrStartSecret]);
    } finally {
      await stand.close();
    }
  });

  // A compatible client's secret (slice 2e, L17): registering a client and giving it a new secret answer with it, once.
  it("keeps the answers of createClient's and rotateClientSecret's keys without the secret, refuses their repeats with answer-shown-once, and makes nothing twice", async () => {
    const first = await sendSecretWrite(server, session, "/v1/clients", clientBody({ name: "Lönesystemet" }), "register-payroll");
    expect(first.status).toBe(201);
    const { clientSecret, ...client } = first.body;
    expect(clientSecret).toMatch(/^nfx_[A-Za-z0-9]{28}$/);
    expect(await keptAnswers("register-payroll")).toEqual([client]);
    const again = await writeAs(server, session, "POST", "/v1/clients", clientBody({ name: "Lönesystemet" }), { key: "register-payroll" });
    expect(await jsonOf(again, 409)).toMatchObject({ code: "answer-shown-once", answer: client });
    const path = `/v1/clients/${String(client["clientId"])}/secret`;
    const renewed = await sendSecretWrite(server, session, path, undefined, "renew-payroll");
    expect(renewed.status).toBe(200);
    expect(await keptAnswers("renew-payroll")).toEqual([client]);
    const repeated = await writeAs(server, session, "POST", path, undefined, { key: "renew-payroll" });
    expect(await jsonOf(repeated, 409)).toMatchObject({ code: "answer-shown-once", answer: client });
    // Two secrets in all: the first, replaced, and the one new secret; the repeat made none.
    const rows = await superuser.query(
      "SELECT s.replaced_at IS NULL AS live, count(*)::integer AS count FROM access.compatible_client_secrets AS s JOIN access.compatible_clients AS c ON c.id = s.compatible_client_id WHERE c.name = 'Lönesystemet' GROUP BY 1 ORDER BY 1",
    );
    expect(rows.rows).toEqual([
      { live: false, count: 1 },
      { live: true, count: 1 },
    ]);
    expect(tokensIn(await keptAnswers("register-payroll"))).toEqual([]);
    expect(tokensIn(await keptAnswers("renew-payroll"))).toEqual([]);
  });

  it("leaves no token in any answer but the first, nor in the database: the kept answers and the behandlingshistorik hold none", async () => {
    const histories = (await superuser.query<{ row: string }>("SELECT pg_catalog.to_jsonb(h)::text AS row FROM audit.history AS h WHERE company_id = $1", [companyId])).rows;
    expect(histories.length).toBeGreaterThan(0);
    expectNoTokens(histories.map((history) => history.row));
    expect(tokensIn(await keptAnswers("make-export"))).toEqual([]);
    expect(tokensIn(await keptAnswers("approve-once"))).toEqual([]);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
