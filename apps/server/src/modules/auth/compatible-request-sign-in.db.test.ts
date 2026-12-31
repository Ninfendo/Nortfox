// SPDX-License-Identifier: AGPL-3.0-only

// The compatible request that a sign-in serves (slice 2e, plan 2.21, fix B).
// A sign-in at the consent page serves one authorization request, of an MCP
// client (nfq_) or of a compatible one (nfw_). A login challenge, a BankID
// login order and an OIDC login request each keep the request's row id, in a
// column for each kind and never in both, and give it back only while the
// request lives: it is not used, it is before its end, and its client is
// there and may still make it as the client is now (its redirect URI, its
// scopes, PKCE and service accounts). An order and an OIDC request give it
// only to the login cookie that the request is bound to, as they do an MCP
// client's; a login challenge gives it with no look at the cookie, since the
// sign-in then names the client by the cookie. An OIDC request keeps the
// request's own id too, sealed. The people and the programs are made up.

import { randomBytes, randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addCompatibleClient, type CompatibleClientRow } from "../../../test/clients.ts";
import { openCompatibleRequest, useCompatibleRequest, type OpenedCompatibleRequest } from "../../../test/compatible-login.ts";
import { CHECK_VIOLATION, expectError, freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { addIdentity, anonymously, later, tokenHash } from "../../../test/identities.ts";
import { aCompany, asMember, type Company } from "../../../test/memberships.ts";
import { openRequest, registerClient } from "../../../test/oauth.ts";

/** The server's clock when the rows are made. */
const T0 = new Date("2090-03-15T10:00:00.000Z");

/** A made-up sealed value of `length` bytes in the sealed form: version 1, key id 1, then the rest. */
const sealedOf = (length: number): Buffer => Buffer.concat([Buffer.from([1, 1]), randomBytes(length - 2)]);

/** The requests that a sign-in serves: of a compatible client, of an MCP client, or none. */
interface Served {
  readonly compatible?: string | null;
  readonly mcp?: string | null;
}

/** What a sign-in gives back of the requests it serves; the sealed id only from an OIDC request. */
interface Given {
  readonly oauth_request_id: string | null;
  readonly compatible_request_id: string | null;
  readonly oauth_request_token?: Buffer | null;
}

/** A way to sign in: opens a row of it that serves `served`, in the browser of `binding`, and gives how to ask it back. */
type Way = (served: Served, binding: Buffer) => Promise<(at?: Date) => Promise<Given | undefined>>;

describe("the compatible request that a sign-in serves", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let alfa: Company;
  let person: string;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    alfa = await aCompany(app, "Testbolaget Alfa AB");
    person = await addIdentity(owner, { name: "Alva Berg" });
  });

  afterAll(async () => {
    await db.close();
  });

  const first = async (sql: string, params: readonly unknown[]): Promise<Given | undefined> => (await anonymously<Given>(app, sql, params))[0];

  const challenge: Way = async (served) => {
    const hash = tokenHash();
    await anonymously(app, "SELECT access.open_challenge($1, $2, 'password-email', NULL, $3, $4, $5, $6)", [hash, person, T0, later(T0, 20), served.mcp ?? null, served.compatible ?? null]);
    return (at = later(T0, 1)) => first("SELECT oauth_request_id, compatible_request_id FROM access.challenge_by_token($1, $2)", [hash, at]);
  };

  const bankId: Way = async (served, binding) => {
    const hash = tokenHash();
    await anonymously(app, "SELECT access.open_bankid_login($1, $2, $3, 'other-device', NULL, NULL, $4, $5, $6, $7, $8, $9)", [
      hash,
      binding,
      served.mcp ?? null,
      randomUUID(),
      randomUUID(),
      sealedOf(66),
      T0,
      later(T0, 20),
      served.compatible ?? null,
    ]);
    return (at = later(T0, 1)) => first("SELECT oauth_request_id, compatible_request_id FROM access.bankid_login_order($1, $2, $3)", [hash, binding, at]);
  };

  const oidc: Way = async (served, binding) => {
    const state = tokenHash();
    const sealed = (served.compatible ?? served.mcp ?? null) === null ? null : sealedOf(77);
    await anonymously(app, "SELECT access.open_oidc_login($1, $2, $3, 'test-idp', $4, $5, $6, $7, $8, $9)", [
      state,
      randomBytes(32).toString("base64url"),
      sealedOf(73),
      binding,
      served.mcp ?? null,
      sealed,
      T0,
      later(T0, 20),
      served.compatible ?? null,
    ]);
    return async (at = later(T0, 1)) => {
      const given = await first("SELECT oauth_request_id, compatible_request_id, oauth_request_token FROM access.use_oidc_login($1, $2, 'test-idp', $3)", [state, binding, at]);
      // The sealed id comes with the request's row id, and never without it.
      const named = (given?.oauth_request_id ?? given?.compatible_request_id ?? null) !== null;
      expect(given?.oauth_request_token).toEqual(named ? sealed : null);
      return given === undefined ? undefined : { oauth_request_id: given.oauth_request_id, compatible_request_id: given.compatible_request_id };
    };
  };

  const WAYS: readonly [string, Way][] = [
    ["a login challenge", challenge],
    ["a BankID login order", bankId],
    ["an OIDC login request", oidc],
  ];

  const NONE: Given = { oauth_request_id: null, compatible_request_id: null };

  async function aClient(): Promise<CompatibleClientRow> {
    return (await addCompatibleClient(app, alfa.id, alfa.asOwner, {}, T0)).row;
  }

  /** Changes Alfa's client `id` as its system administrator does. */
  async function changeClient(id: string, set: string, value: unknown): Promise<void> {
    await asMember(app, alfa.id, alfa.asOwner, `UPDATE access.compatible_clients SET ${set} WHERE id = $1`, [id, value]);
  }

  describe.each(WAYS)("%s", (_way, open) => {
    it("gives the live compatible request it serves, an MCP client's as before, and none when it serves none", async () => {
      const request = await openCompatibleRequest(app, (await aClient()).id, { at: T0 });
      expect(await (await open({ compatible: request.id }, request.binding))()).toEqual({ oauth_request_id: null, compatible_request_id: request.id });
      const mcp = await openRequest(app, (await registerClient(app, { at: T0 })).id, { at: T0 });
      expect(await (await open({ mcp: mcp.id }, mcp.binding))()).toEqual({ oauth_request_id: mcp.id, compatible_request_id: null });
      expect(await (await open({}, tokenHash()))()).toEqual(NONE);
      // Each id only in its own column: a compatible request's in the MCP one finds nothing, and the other way round.
      expect(await (await open({ mcp: request.id }, request.binding))()).toEqual(NONE);
      expect(await (await open({ compatible: mcp.id }, mcp.binding))()).toEqual(NONE);
    });

    it.each<[string, (request: OpenedCompatibleRequest, client: CompatibleClientRow) => Promise<unknown>, Date]>([
      ["has ended", async () => Promise.resolve(), later(T0, 10)],
      ["is used", (request) => useCompatibleRequest(app, request, later(T0, 1)), later(T0, 2)],
      ["has lost its client", (_request, client) => changeClient(client.id, "deleted_at = $2", later(T0, 1)), later(T0, 2)],
      ["has a client with another redirect URI", (_request, client) => changeClient(client.id, "redirect_uri = $2", "https://program.example.com/annan"), later(T0, 2)],
      ["has a client that lost a scope it asks for", (_request, client) => changeClient(client.id, "scopes = $2", ["companyinformation"]), later(T0, 2)],
    ])("gives none once the request %s", async (_name, change, at) => {
      const client = await aClient();
      const request = await openCompatibleRequest(app, client.id, { at: T0 });
      const ask = await open({ compatible: request.id }, request.binding);
      await change(request, client);
      expect(await ask(at)).toEqual(NONE);
    });

    it("serves one request at most", async () => {
      await expectError(open({ compatible: randomUUID(), mcp: randomUUID() }, tokenHash()), CHECK_VIOLATION, /_one_request/);
    });
  });

  it("is given by a BankID order and an OIDC request to the request's own login cookie alone, and by a login challenge with no look at it", async () => {
    const request = await openCompatibleRequest(app, (await aClient()).id, { at: T0 });
    expect(await (await bankId({ compatible: request.id }, tokenHash()))()).toEqual(NONE);
    expect(await (await oidc({ compatible: request.id }, tokenHash()))()).toEqual(NONE);
    expect(await (await challenge({ compatible: request.id }, tokenHash()))()).toMatchObject({ compatible_request_id: request.id });
  });

  /** Inserts a row of `table` as the owner, past the functions. */
  function insert(table: string, row: Readonly<Record<string, unknown>>): Promise<unknown> {
    const names = Object.keys(row);
    return owner.query(`INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map((_, place) => `$${String(place + 1)}`).join(", ")})`, Object.values(row));
  }

  it("has its id sealed on an OIDC login request, both or neither, and stands on no link request", async () => {
    const login = { state_hash: tokenHash(), nonce: randomBytes(32).toString("base64url"), code_verifier: sealedOf(73), provider: "test-idp", purpose: "login", binding_hash: tokenHash(), created_at: T0, expires_at: later(T0, 10) };
    await expectError(insert("access.oidc_requests", { ...login, compatible_request_id: randomUUID() }), CHECK_VIOLATION, /oidc_requests_oauth_request_whole/);
    await expectError(insert("access.oidc_requests", { ...login, oauth_request_token: sealedOf(77) }), CHECK_VIOLATION, /oidc_requests_oauth_request_whole/);
    await insert("access.oidc_requests", { ...login, compatible_request_id: randomUUID(), oauth_request_token: sealedOf(77) });
    const link = { ...login, state_hash: tokenHash(), purpose: "link", binding_hash: null, identity_id: person, session_id: randomUUID() };
    await expectError(
      insert("access.oidc_requests", { ...link, compatible_request_id: randomUUID(), oauth_request_token: sealedOf(77) }),
      CHECK_VIOLATION,
      /oidc_requests_link_form/,
    );
    await insert("access.oidc_requests", link);
  });

  it("stands on no verification order", async () => {
    const order = {
      token_hash: tokenHash(),
      purpose: "verification",
      identity_id: person,
      operation: "deleteMe",
      change_hash: randomBytes(32),
      binding_hash: tokenHash(),
      kind: "other-device",
      order_ref: randomUUID(),
      qr_start_token: randomUUID(),
      qr_start_secret: sealedOf(66),
      started_at: T0,
      collected_at: T0,
      expires_at: later(T0, 10),
    };
    await expectError(insert("access.bankid_orders", { ...order, compatible_request_id: randomUUID() }), CHECK_VIOLATION, /bankid_orders_verification_form/);
    await insert("access.bankid_orders", order);
  });

  // CREATE OR REPLACE with another argument list makes a second function, and the old one's grant keeps it callable.
  it("comes through each function once, by its new signature, which the app may call", async () => {
    const found = await owner.query<{ signature: string; app: boolean }>(
      `SELECT p.oid::pg_catalog.regprocedure::text AS signature, pg_catalog.has_function_privilege('nortfox_app', p.oid, 'EXECUTE') AS app
       FROM pg_catalog.pg_proc AS p JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
       WHERE n.nspname = 'access' AND p.proname IN ('open_challenge', 'challenge_by_token', 'open_oidc_login', 'use_oidc_login', 'open_bankid_login', 'bankid_login_order')
       ORDER BY 1`,
    );
    const TIME = "timestamp with time zone";
    expect(found.rows).toEqual([
      { signature: `access.bankid_login_order(bytea,bytea,${TIME})`, app: true },
      { signature: `access.challenge_by_token(bytea,${TIME})`, app: true },
      { signature: `access.open_bankid_login(bytea,bytea,uuid,text,bytea,bytea,text,text,bytea,${TIME},${TIME},uuid)`, app: true },
      { signature: `access.open_challenge(bytea,uuid,text,bytea,${TIME},${TIME},uuid,uuid)`, app: true },
      { signature: `access.open_oidc_login(bytea,text,bytea,text,bytea,uuid,bytea,${TIME},${TIME},uuid,bytea)`, app: true },
      { signature: `access.use_oidc_login(bytea,bytea,text,${TIME})`, app: true },
    ]);
  });
});
