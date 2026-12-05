// SPDX-License-Identifier: AGPL-3.0-only

// The clients of the compatible API through a token (slice 2e, Clients 2;
// plan D32; P11's half; L17). Through MCP, and through /v1 with an API
// token, a system administrator lists, reads, changes and deletes the
// company's clients, with the scope integrations. Registering a client and
// giving it a new secret answer with the secret, so they need a browser
// session: an API token gets 403 session-required, and their MCP tools
// refuse every call, so no token ever gets a client's secret (decision 3;
// the owner's choice A on Q1 of 2026-12-01). A token without integrations
// is refused the other four. The people, the companies and the programs
// are made up.

import { REGISTRY, SCOPES, type Operation } from "@nortfox/contract";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, callTool, mcpClient, type AppPool, type ProblemBody } from "../../../test/api.ts";
import { makeClient, secretHash } from "../../../test/clients.ts";
import { freshDatabase, inTransaction, type TestDatabase } from "../../../test/database.ts";
import { expectNoTokensButIssuedFromSignInApps, mcpLogin } from "../../../test/oauth.ts";
import { OPERATION_ARGUMENTS, type ArgumentsFixture } from "../../../test/operation-arguments.ts";
import { expectNoSecretsAtRestFromSignInApps, getAs, jsonOf, signInApp, testClock, type SignInApp } from "../../../test/sign-in.ts";
import { callWithToken, makeApiToken } from "../../../test/tokens.ts";
import { apiCompany, type ApiCompany } from "../../../test/users.ts";

/** The answer to a token's call of an operation that needs a browser session. */
const SESSION_REQUIRED: ProblemBody = {
  type: "about:blank",
  title: "Forbidden",
  status: 403,
  detail: "Åtgärden kräver en webbläsarsession, och begäran kom med en token. Logga in med en webbläsare för att anropa den.",
  code: "session-required",
};

/** An operation of the registry by its id. */
function operationOf(id: string): Operation {
  const found = REGISTRY.find((operation) => operation.operationId === id);
  if (found === undefined) {
    throw new Error(`${id} is not in the registry.`);
  }
  return found;
}

describe("the clients of the compatible API through a token", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let alfa: ApiCompany;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    alfa = await apiCompany(server, { app, owner });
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

  /** The clients and their secrets, as the install holds them. */
  async function clientRows(): Promise<string> {
    const found = await superuser.query<{ rows: string }>(
      `SELECT pg_catalog.jsonb_build_array(
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.compatible_clients AS t),
         (SELECT pg_catalog.jsonb_agg(t ORDER BY t.id) FROM access.compatible_client_secrets AS t)
       )::text AS rows`,
    );
    return found.rows[0]?.rows ?? "";
  }

  it("lists, reads, changes and deletes as MCP tools, with a token that holds integrations", async () => {
    const made = await makeClient(server, alfa.session, { name: "Lagersystemet" });
    const { tokens } = await mcpLogin(server, alfa.session, alfa.id, ["integrations"]);
    const client = await mcpClient(server.app, { token: tokens.access_token });
    try {
      const listed = await callTool(client, "listClients");
      expect(listed.isError).toBe(false);
      expect((listed.structured as { items: { clientId: string }[] }).items.map((item) => item.clientId)).toContain(made.clientId);
      const read = await callTool(client, "getClient", { clientId: made.clientId });
      expect(read).toEqual({ isError: false, structured: expect.objectContaining({ clientId: made.clientId, name: "Lagersystemet" }) as unknown });
      expect(JSON.stringify(read)).not.toContain(made.clientSecret);
      const changed = await callTool(client, "updateClient", { clientId: made.clientId, name: "Lager och inköp", idempotencyKey: "rename-over-mcp" });
      expect(changed).toEqual({ isError: false, structured: expect.objectContaining({ clientId: made.clientId, name: "Lager och inköp" }) as unknown });
      expect(await callTool(client, "deleteClient", { clientId: made.clientId, idempotencyKey: "delete-over-mcp" })).toEqual({ isError: false, structured: {} });
      expect(await bySecret(made.clientId, made.clientSecret)).toEqual([]);
      const gone = await callTool(client, "getClient", { clientId: made.clientId });
      expect(gone.isError).toBe(true);
      expect(gone.structured).toMatchObject({ status: 422, code: "client-not-found" });
    } finally {
      await client.close();
    }
  });

  it("lists, reads, changes and deletes through /v1 with an API token that holds integrations", async () => {
    const made = await makeClient(server, alfa.session, { name: "Inköpssystemet" });
    const { token } = await makeApiToken(server, alfa.session, { scopes: ["integrations"] });
    expect((await callWithToken(server, token, operationOf("listClients"), {})).status).toBe(200);
    expect(await jsonOf(await callWithToken(server, token, operationOf("getClient"), { clientId: made.clientId }))).toMatchObject({ clientId: made.clientId });
    expect(await jsonOf(await callWithToken(server, token, operationOf("updateClient"), { clientId: made.clientId, pkceRequired: true, idempotencyKey: "turn-pkce-on" }))).toMatchObject({ pkceRequired: true });
    expect((await callWithToken(server, token, operationOf("deleteClient"), { clientId: made.clientId, idempotencyKey: "delete-over-v1" })).status).toBe(204);
    expect((await getAs(server, alfa.session, `/v1/clients/${made.clientId}`)).status).toBe(422);
  });

  it("refuses an API token, of every scope, createClient and rotateClientSecret with 403 session-required, and writes nothing (L17)", async () => {
    const made = await makeClient(server, alfa.session, { name: "Fakturaprogrammet" });
    const { token } = await makeApiToken(server, alfa.session, { scopes: [...SCOPES] });
    const fixture = { clientOf: () => Promise.resolve(made.clientId) } as Partial<ArgumentsFixture> as ArgumentsFixture;
    const before = await clientRows();
    for (const id of ["createClient", "rotateClientSecret"]) {
      const argumentsOf = OPERATION_ARGUMENTS[id];
      if (argumentsOf === undefined) {
        throw new Error(`${id} has no arguments in test/operation-arguments.ts.`);
      }
      const answer = await callWithToken(server, token, operationOf(id), await argumentsOf(fixture, alfa.creator));
      expect(await jsonOf(answer, 403), id).toEqual(SESSION_REQUIRED);
    }
    expect(await clientRows()).toBe(before);
    expect(await bySecret(made.clientId, made.clientSecret)).toEqual([made.clientId]);
  });

  it("refuses every call of the tools of createClient and rotateClientSecret, with every scope, and writes nothing (L17)", async () => {
    const made = await makeClient(server, alfa.session, { name: "Bokslutsprogrammet" });
    const { tokens } = await mcpLogin(server, alfa.session, alfa.id);
    const client = await mcpClient(server.app, { token: tokens.access_token });
    const before = await clientRows();
    try {
      for (const [id, args] of [
        ["createClient", { name: "Via MCP", redirectUri: "https://program.example.com/callback", scopes: ["bookkeeping"], pkceRequired: false, serviceAccountsAllowed: false, idempotencyKey: "via-mcp" }],
        ["rotateClientSecret", { clientId: made.clientId, idempotencyKey: "renew-via-mcp" }],
        ["createClient", {}],
        ["rotateClientSecret", {}],
      ] as const) {
        const answer = await callTool(client, id, args);
        expect(answer, id).toEqual({ isError: true, structured: SESSION_REQUIRED });
        expect(JSON.stringify(answer)).not.toMatch(/nfx_/);
      }
    } finally {
      await client.close();
    }
    expect(await clientRows()).toBe(before);
    expect(await bySecret(made.clientId, made.clientSecret)).toEqual([made.clientId]);
  });

  it("refuses a token without integrations the four acts, with scope-missing", async () => {
    const made = await makeClient(server, alfa.session);
    const { token } = await makeApiToken(server, alfa.session, { scopes: SCOPES.filter((scope) => scope !== "integrations") });
    for (const [id, args] of [
      ["listClients", {}],
      ["getClient", { clientId: made.clientId }],
      ["updateClient", { clientId: made.clientId, name: "Annat" }],
      ["deleteClient", { clientId: made.clientId }],
    ] as const) {
      expect(await jsonOf(await callWithToken(server, token, operationOf(id), args), 403), id).toMatchObject({ code: "scope-missing", scope: "integrations" });
    }
    expect((await getAs(server, alfa.session, `/v1/clients/${made.clientId}`)).status).toBe(200);
  });

  it("leaves no token or secret in an answer but the one that gives it, none in a report, and none in clear in the database", async () => {
    await server.app.afterAnswer.idle();
    expect(server.reports).toEqual([]);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
