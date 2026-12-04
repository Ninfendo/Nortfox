// SPDX-License-Identifier: AGPL-3.0-only

// The clients of the compatible API through /v1 (slice 2e, Clients; plan
// 2.12, D17, D32; P11's half; L17). A system administrator registers a
// client in a browser session, and lists, reads, changes, gives a new
// secret and deletes. NortFox gives the client its id, nfg_ and 8 letters
// and digits, and its secret, nfx_ and 28 (the owner's choice B of
// 2026-12-03); an id that another client holds is drawn again. The secret
// is in the answer once and stored only as its hash; after a new secret the
// old one fails the lookup. A repeat of either write with its key gets 409
// answer-shown-once, with the client and no secret. A client of another
// company, a deleted one and an id that names none get the same 422
// client-not-found. A session from a BankID login neither registers a
// client nor gives one a new secret: 422 bankid-session-not-allowed, and
// nothing is written (the owner's choice N of 2026-12-01). The people, the
// companies and the programs are made up.

import { CLIENT_SCOPES } from "@nortfox/contract";
import type * as ClientCredentials from "../../auth/client-credentials.ts";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { appPool, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { bankIdSignIn, turnOnBankId } from "../../../test/bankid.ts";
import { clientBody, makeClient, secretHash, sendSecretWrite, type MadeClient } from "../../../test/clients.ts";
import { freshDatabase, inTransaction, type TestDatabase } from "../../../test/database.ts";
import { PERSONAL_IDENTITY_NUMBERS } from "../../../test/identities.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../test/oauth.ts";
import {
  addSignInIdentity,
  chooseCompany,
  expectNoSecretsAtRestFromSignInApps,
  getAs,
  jsonOf,
  signInApp,
  testClock,
  writeAs,
  type SignInApp,
} from "../../../test/sign-in.ts";
import { apiCompany, newMember, sessionIn, type ApiCompany } from "../../../test/users.ts";

/** The client ids that the next registrations draw first, and how many ids were drawn: a test makes a draw meet a taken id. */
const draws = vi.hoisted(() => ({ queued: [] as string[], count: 0 }));

vi.mock("../../auth/client-credentials.ts", async (importOriginal) => {
  const real = await importOriginal<typeof ClientCredentials>();
  return {
    ...real,
    newClientId: (): string => {
      draws.count += 1;
      return draws.queued.shift() ?? real.newClientId();
    },
  };
});

/** The answer to a client id that names no live client of the company. */
const CLIENT_NOT_FOUND: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail: "Företaget har ingen giltig klient med det klient-id som clientId anger.",
  code: "client-not-found",
  pointer: "/clientId",
};

/** The answer to a session from a BankID login. */
const BANKID_SESSION_NOT_ALLOWED: ProblemBody = {
  type: "about:blank",
  title: "Unprocessable Content",
  status: 422,
  detail:
    "En session från en inloggning med BankID skapar ingen API-token, registrerar ingen klient, ger ingen klient en ny hemlighet och godkänner ingen MCP-klient. Logga in med lösenordet för att göra det.",
  code: "bankid-session-not-allowed",
};

/** A client as the API gives it without its secret. */
function withoutSecret(made: MadeClient): Record<string, unknown> {
  return Object.fromEntries(Object.entries(made).filter(([key]) => key !== "clientSecret"));
}

describe("the clients of the compatible API", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  /** Alfa, whose owner holds a personnummer, so the owner can sign in with BankID; and Beta. */
  let alfa: ApiCompany;
  let beta: ApiCompany;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    const creator = await addSignInIdentity(owner, { personalIdentityNumber: PERSONAL_IDENTITY_NUMBERS[0] });
    alfa = await apiCompany(server, { app, owner }, "Testbolaget Alfa AB", creator);
    beta = await apiCompany(server, { app, owner }, "Testbolaget Beta AB");
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** A live client by its id and secret, as the token step will ask it: its client id, or none. */
  async function bySecret(clientId: string, secret: string): Promise<string[]> {
    return inTransaction(app, {}, async () =>
      (await app.query<{ client_id: string }>("SELECT client_id FROM access.compatible_client_by_secret($1, $2)", [clientId, secretHash(secret)])).rows.map((row) => row.client_id),
    );
  }

  /**
   * What the install holds that a client's act writes: the clients, the
   * secrets, the entries but sign-ins, and, unless `keys` says not, the
   * stored keys, which a write that changes nothing keeps too.
   */
  async function written(keys = true): Promise<string> {
    const found = await superuser.query<{ rows: string }>(
      `SELECT pg_catalog.jsonb_build_array(
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.compatible_clients AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.compatible_client_secrets AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.events AS t WHERE t.heading <> 'sign-in'),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.account_events AS t WHERE t.kind <> 'sign-in'),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.idempotency_keys AS t WHERE $1)
       )::text AS rows`,
      [keys],
    );
    return found.rows[0]?.rows ?? "";
  }

  it("lets a system administrator register a client in a session: its id and its secret in their forms, the secret shown once and kept only as its hash", async () => {
    const made = await makeClient(server, alfa.session, {
      name: "Lönesystemet",
      scopes: ["salary", "bookkeeping", "salary", "companyinformation"],
      pkceRequired: true,
      serviceAccountsAllowed: false,
    });
    expect(made).toEqual({
      clientId: expect.stringMatching(/^nfg_[A-Za-z0-9]{8}$/) as unknown,
      name: "Lönesystemet",
      redirectUri: "https://program.example.com/callback",
      // Each once, in the order of CLIENT_SCOPES.
      scopes: ["bookkeeping", "companyinformation", "salary"],
      pkceRequired: true,
      serviceAccountsAllowed: false,
      createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) as unknown,
      clientSecret: expect.stringMatching(/^nfx_[A-Za-z0-9]{28}$/) as unknown,
    });
    expect(Object.keys(made)).toEqual(["clientId", "name", "redirectUri", "scopes", "pkceRequired", "serviceAccountsAllowed", "createdAt", "clientSecret"]);
    const stored = await superuser.query<{ client_company_id: string; secret_hash: Buffer }>(
      `SELECT c.client_company_id, s.secret_hash FROM access.compatible_clients AS c JOIN access.compatible_client_secrets AS s ON s.compatible_client_id = c.id WHERE c.client_id = $1`,
      [made.clientId],
    );
    expect(stored.rows).toEqual([{ client_company_id: alfa.id, secret_hash: secretHash(made.clientSecret) }]);
    expect(await bySecret(made.clientId, made.clientSecret)).toEqual([made.clientId]);
  });

  it("draws the ids and the secrets from every letter and digit", async () => {
    // A company of its own, so the other tests' lists stay short.
    const fresh = await apiCompany(server, { app, owner }, "Testbolaget Delta AB");
    const seen = new Set<string>();
    for (let count = 0; count < 40; count += 1) {
      const made = await makeClient(server, fresh.session);
      for (const character of `${made.clientId.slice(4)}${made.clientSecret.slice(4)}`) {
        seen.add(character);
      }
    }
    // 40 clients draw 40 x (8 + 28) = 1,440 characters. The chance that one of the 62 never comes up is
    // at most 62 x (61/62)^1440, about 4 in 10^9. With 12 clients, 432 characters, it was about 1 in 18.
    expect([...seen].sort().join("")).toBe(Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789").sort().join(""));
  });

  it("draws a client id again when another client, of any company, holds it, and gives up as a fault after five", async () => {
    const taken = await makeClient(server, beta.session);
    draws.count = 0;
    draws.queued.push(taken.clientId);
    const made = await makeClient(server, alfa.session);
    expect(draws.count).toBe(2);
    expect(made.clientId).not.toBe(taken.clientId);
    const holders = await superuser.query("SELECT client_company_id FROM access.compatible_clients WHERE client_id = $1", [taken.clientId]);
    expect(holders.rows).toEqual([{ client_company_id: beta.id }]);
    // Five taken ids in a row: the server fails, and registers nothing.
    const before = await superuser.query("SELECT count(*)::integer AS count FROM access.compatible_clients");
    draws.queued.push(...Array.from({ length: 5 }, () => taken.clientId));
    const failed = await sendSecretWrite(server, alfa.session, "/v1/clients", clientBody());
    expect(failed.status).toBe(500);
    expect(failed.body["code"]).toBe("internal-error");
    expect(draws.queued).toEqual([]);
    expect((await superuser.query("SELECT count(*)::integer AS count FROM access.compatible_clients")).rows).toEqual(before.rows);
    expect(server.reports.map((report) => String(report)).join()).toContain("5 client ids in a row were taken.");
    server.reports.splice(0);
  });

  it("lists, reads, changes, gives a new secret and deletes, each without the secret but the new secret's answer", async () => {
    const made = await makeClient(server, alfa.session, { name: "Kassasystemet" });
    const listed = await jsonOf<{ items: Record<string, unknown>[]; total: number }>(await getAs(server, alfa.session, "/v1/clients"));
    expect(listed.items).toContainEqual(withoutSecret(made));
    expect(listed.items.every((item) => !Object.hasOwn(item, "clientSecret"))).toBe(true);
    expect(listed.total).toBe(listed.items.length);
    expect(await jsonOf(await getAs(server, alfa.session, `/v1/clients/${made.clientId}`))).toEqual(withoutSecret(made));
    const changed = await jsonOf(
      await writeAs(server, alfa.session, "PATCH", `/v1/clients/${made.clientId}`, { name: "Kassa och lager", scopes: ["warehouse", "bookkeeping", "warehouse"], pkceRequired: true }),
    );
    const renamed = { ...withoutSecret(made), name: "Kassa och lager", scopes: ["bookkeeping", "warehouse"], pkceRequired: true };
    expect(changed).toEqual(renamed);
    // The redirect URI alone, and then the service accounts alone: each takes effect, and each writes its change, from and to.
    const moved = await jsonOf(await writeAs(server, alfa.session, "PATCH", `/v1/clients/${made.clientId}`, { redirectUri: "http://127.0.0.1:53682/callback" }));
    expect(moved).toEqual({ ...renamed, redirectUri: "http://127.0.0.1:53682/callback" });
    const after = { ...renamed, redirectUri: "http://127.0.0.1:53682/callback", serviceAccountsAllowed: false };
    expect(await jsonOf(await writeAs(server, alfa.session, "PATCH", `/v1/clients/${made.clientId}`, { serviceAccountsAllowed: false }))).toEqual(after);
    expect(await jsonOf(await getAs(server, alfa.session, `/v1/clients/${made.clientId}`))).toEqual(after);
    const changes = await superuser.query<{ details: unknown }>(
      `SELECT e.details FROM access.events AS e
       JOIN audit.history AS h ON h.table_name = 'access.events' AND h.row_id = e.id AND h.operation = 'INSERT'
       WHERE e.heading = 'client-changed' AND e.details ->> 'clientId' = $1 ORDER BY h.id`,
      [made.clientId],
    );
    const named = { clientId: made.clientId, name: "Kassa och lager" };
    expect(changes.rows.map((row) => row.details)).toEqual([
      { ...named, from: { name: "Kassasystemet", scopes: ["bookkeeping", "companyinformation"], pkceRequired: false }, to: { name: "Kassa och lager", scopes: ["bookkeeping", "warehouse"], pkceRequired: true } },
      { ...named, from: { redirectUri: "https://program.example.com/callback" }, to: { redirectUri: "http://127.0.0.1:53682/callback" } },
      { ...named, from: { serviceAccountsAllowed: true }, to: { serviceAccountsAllowed: false } },
    ]);
    // A change that changes nothing answers the client as it is, and writes nothing.
    const before = await written(false);
    expect(await jsonOf(await writeAs(server, alfa.session, "PATCH", `/v1/clients/${made.clientId}`, { name: "Kassa och lager", scopes: ["bookkeeping", "warehouse"] }))).toEqual(after);
    expect(await jsonOf(await writeAs(server, alfa.session, "PATCH", `/v1/clients/${made.clientId}`, {}))).toEqual(after);
    expect(await written(false)).toBe(before);
    const renewed = await sendSecretWrite(server, alfa.session, `/v1/clients/${made.clientId}/secret`, undefined);
    expect(renewed.status).toBe(200);
    expect(renewed.body).toEqual({ ...after, clientSecret: expect.stringMatching(/^nfx_[A-Za-z0-9]{28}$/) as unknown });
    const secret = String(renewed.body["clientSecret"]);
    expect(secret).not.toBe(made.clientSecret);
    // The old secret fails the lookup from then on; the new one passes.
    expect(await bySecret(made.clientId, made.clientSecret)).toEqual([]);
    expect(await bySecret(made.clientId, secret)).toEqual([made.clientId]);
    expect((await writeAs(server, alfa.session, "DELETE", `/v1/clients/${made.clientId}`, undefined)).status).toBe(204);
    expect(await bySecret(made.clientId, secret)).toEqual([]);
    expect(await jsonOf(await getAs(server, alfa.session, `/v1/clients/${made.clientId}`), 422)).toEqual(CLIENT_NOT_FOUND);
    // The list leaves the deleted client out, and so does its total.
    const relisted = await jsonOf<{ items: { clientId: string }[]; total: number; nextCursor?: string }>(await getAs(server, alfa.session, "/v1/clients"));
    expect(relisted.items.map((item) => item.clientId)).not.toContain(made.clientId);
    expect(relisted.nextCursor).toBeUndefined();
    expect(relisted.total).toBe(relisted.items.length);
  });

  it("pages the list by when each client was registered", async () => {
    const fresh = await apiCompany(server, { app, owner }, "Testbolaget Gamma AB");
    const made: MadeClient[] = [];
    for (const name of ["Första", "Andra", "Tredje"]) {
      made.push(await makeClient(server, fresh.session, { name }));
    }
    const first = await jsonOf<{ items: { name: string }[]; total: number; nextCursor?: string }>(await getAs(server, fresh.session, "/v1/clients?limit=2"));
    expect(first.items.map((item) => item.name)).toEqual(["Första", "Andra"]);
    expect(first.total).toBe(3);
    const second = await jsonOf<{ items: { name: string }[]; total: number; nextCursor?: string }>(
      await getAs(server, fresh.session, `/v1/clients?limit=2&cursor=${encodeURIComponent(String(first.nextCursor))}`),
    );
    expect(second.items.map((item) => item.name)).toEqual(["Tredje"]);
    expect(second.nextCursor).toBeUndefined();
  });

  it("gives the same client-not-found for another company's client, a deleted one and an id that names none, and changes none of them", async () => {
    const betas = await makeClient(server, beta.session, { name: "Betas program" });
    const deleted = await makeClient(server, alfa.session, { name: "Borttaget" });
    expect((await writeAs(server, alfa.session, "DELETE", `/v1/clients/${deleted.clientId}`, undefined)).status).toBe(204);
    const before = await written(false);
    for (const clientId of [betas.clientId, deleted.clientId, "nfg_Nosuch12"]) {
      const answers = [
        await getAs(server, alfa.session, `/v1/clients/${clientId}`),
        await writeAs(server, alfa.session, "PATCH", `/v1/clients/${clientId}`, { name: "Ett annat namn" }),
        await writeAs(server, alfa.session, "DELETE", `/v1/clients/${clientId}`, undefined),
      ];
      for (const answer of answers) {
        expect(await jsonOf(answer, 422), clientId).toEqual(CLIENT_NOT_FOUND);
      }
      const rotated = await sendSecretWrite(server, alfa.session, `/v1/clients/${clientId}/secret`, undefined);
      expect(rotated, clientId).toEqual({ status: 422, body: CLIENT_NOT_FOUND });
    }
    expect(await written(false)).toBe(before);
    expect(await bySecret(betas.clientId, betas.clientSecret)).toEqual([betas.clientId]);
    // An id in another form is refused at its field.
    const malformed = await jsonOf<ProblemBody>(await getAs(server, alfa.session, "/v1/clients/nfg_short"), 400);
    expect(malformed.code).toBe("invalid-request");
  });

  it("answers a repeat of either write with its key 409 answer-shown-once, with the client and no secret, and makes nothing twice", async () => {
    const key = "register-the-payroll-program";
    const first = await sendSecretWrite(server, alfa.session, "/v1/clients", clientBody({ name: "Personalsystemet" }), key);
    expect(first.status).toBe(201);
    const made = first.body as unknown as MadeClient;
    const again = await sendSecretWrite(server, alfa.session, "/v1/clients", clientBody({ name: "Personalsystemet" }), key);
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: "answer-shown-once", answer: withoutSecret(made) });
    expect(JSON.stringify(again.body)).not.toContain(made.clientSecret);
    const named = await superuser.query("SELECT client_id FROM access.compatible_clients WHERE name = 'Personalsystemet'");
    expect(named.rows).toEqual([{ client_id: made.clientId }]);
    const renewKey = "renew-the-payroll-secret";
    const renewed = await sendSecretWrite(server, alfa.session, `/v1/clients/${made.clientId}/secret`, undefined, renewKey);
    expect(renewed.status).toBe(200);
    const secrets = await superuser.query<{ count: number }>(
      "SELECT count(*)::integer AS count FROM access.compatible_client_secrets AS s JOIN access.compatible_clients AS c ON c.id = s.compatible_client_id WHERE c.client_id = $1",
      [made.clientId],
    );
    const renewedAgain = await sendSecretWrite(server, alfa.session, `/v1/clients/${made.clientId}/secret`, undefined, renewKey);
    expect(renewedAgain.status).toBe(409);
    expect(renewedAgain.body).toMatchObject({ code: "answer-shown-once", answer: withoutSecret(made) });
    expect(JSON.stringify(renewedAgain.body)).not.toContain(String(renewed.body["clientSecret"]));
    const recounted = await superuser.query<{ count: number }>(
      "SELECT count(*)::integer AS count FROM access.compatible_client_secrets AS s JOIN access.compatible_clients AS c ON c.id = s.compatible_client_id WHERE c.client_id = $1",
      [made.clientId],
    );
    expect(recounted.rows).toEqual(secrets.rows);
    expect(await bySecret(made.clientId, String(renewed.body["clientSecret"]))).toEqual([made.clientId]);
  });

  it("refuses a session from a BankID login both writes with bankid-session-not-allowed, and writes nothing; the same member's password session then does both (L17, N)", async () => {
    const made = await makeClient(server, alfa.session, { name: "Bokslutsprogrammet" });
    await turnOnBankId(owner, alfa.creator.id);
    const session = await bankIdSignIn(server, server.bankId, { ...alfa.creator, personalIdentityNumber: PERSONAL_IDENTITY_NUMBERS[0] });
    expect((await chooseCompany(server, session, alfa.id)).status).toBe(200);
    const before = await written();
    const registered = await sendSecretWrite(server, session, "/v1/clients", clientBody({ name: "Via BankID" }));
    expect(registered).toEqual({ status: 422, body: BANKID_SESSION_NOT_ALLOWED });
    const rotated = await sendSecretWrite(server, session, `/v1/clients/${made.clientId}/secret`, undefined);
    expect(rotated).toEqual({ status: 422, body: BANKID_SESSION_NOT_ALLOWED });
    // No client, no secret, no entry and no stored key: the old secret still passes.
    expect(await written()).toBe(before);
    expect(await bySecret(made.clientId, made.clientSecret)).toEqual([made.clientId]);
    // The same session lists, reads, changes and deletes, as any browser session may.
    expect((await getAs(server, session, `/v1/clients/${made.clientId}`)).status).toBe(200);
    // The same member's password session does both.
    const password = await sessionIn(server, alfa.creator, alfa.id);
    const again = await sendSecretWrite(server, password, "/v1/clients", clientBody({ name: "Via lösenord" }));
    expect(again.status).toBe(201);
    const renewed = await sendSecretWrite(server, password, `/v1/clients/${made.clientId}/secret`, undefined);
    expect(renewed.status).toBe(200);
    expect(await bySecret(made.clientId, made.clientSecret)).toEqual([]);
  });

  it("refuses a member who is no system administrator every act, with permission-missing", async () => {
    const member = await newMember(server, { app, owner }, alfa);
    const session = await sessionIn(server, member.person, alfa.id);
    const made = await makeClient(server, alfa.session);
    const before = await written(false);
    for (const answer of [
      await getAs(server, session, "/v1/clients"),
      await getAs(server, session, `/v1/clients/${made.clientId}`),
      await writeAs(server, session, "PATCH", `/v1/clients/${made.clientId}`, { name: "Ett annat namn" }),
      await writeAs(server, session, "DELETE", `/v1/clients/${made.clientId}`, undefined),
    ]) {
      expect(await jsonOf<ProblemBody>(answer, 403)).toMatchObject({ code: "permission-missing", permission: "clients:admin" });
    }
    for (const [path, body] of [
      ["/v1/clients", clientBody()],
      [`/v1/clients/${made.clientId}/secret`, undefined],
    ] as const) {
      const refused = await sendSecretWrite(server, session, path, body);
      expect(refused.status).toBe(403);
      expect(refused.body).toMatchObject({ code: "permission-missing", permission: "clients:admin" });
    }
    expect(await written(false)).toBe(before);
  });

  it("takes every scope of CLIENT_SCOPES, and keeps them in its order", async () => {
    const made = await makeClient(server, alfa.session, { scopes: [...CLIENT_SCOPES].reverse() });
    expect(made.scopes).toEqual([...CLIENT_SCOPES]);
  });

  it("leaves no token or secret in an answer but the one that gives it, none in a report, and none in clear in the database", async () => {
    await server.app.afterAnswer.idle();
    expect(server.reports).toEqual([]);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
