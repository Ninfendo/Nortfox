// SPDX-License-Identifier: AGPL-3.0-only

// The authorization requests and the codes of the compatible API's login
// (slice 2e, Clients and Tokens 6; plan 2.11, D16, D22, D47; L15's half).
// Both tables are secret: a request and a code are each kept only as a hash,
// no query of the app reads or writes a row, and each function gives the
// one row that its caller holds the hash of. The lookup by a client id gives
// a live client of any company, which the app's own reading of the clients
// does not. A request lives until it is used, its end, the deletion of its
// client, or a change of its client that a new request would be refused for,
// whichever comes first: another redirect URI, so a browser is never sent to
// an address that the client no longer has, a scope asked that is registered
// no longer, PKCE required of a request without a challenge, and no service
// accounts for a request of one. It works once, also for two calls at once,
// and a deletion of its client waits for the approval. A code comes from a
// used request and a live consent of the person at the call, in that
// company, to the same client, of the kind and with the scopes that the
// request asked for. A request and its code keep where the browser goes, and
// whether the program named it.
// The companies, the people and the programs are made up.

import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PROGRAM_REDIRECT_URI,
  addCompatibleClient,
  addCompatibleConsent,
  addServiceAccount,
  someCompatibleClientId,
  type CompatibleClientRow,
  type NewCompatibleClient,
} from "../../../../test/clients.ts";
import {
  compatibleClientOf,
  compatibleRequestOf,
  issueCompatibleCode,
  openCompatibleRequest,
  useCompatibleRequest,
  type CompatibleRequestRow,
  type NewCompatibleRequest,
  type OpenedCompatibleRequest,
} from "../../../../test/compatible-login.ts";
import {
  CHECK_VIOLATION,
  INSUFFICIENT_PRIVILEGE,
  UNIQUE_VIOLATION,
  backendPid,
  begin,
  expectError,
  expectRefusal,
  freshDatabase,
  inTransaction,
  untilWaitingForLock,
  type TestDatabase,
} from "../../../../test/database.ts";
import { addIdentity, anonymously, later, tokenHash } from "../../../../test/identities.ts";
import type { Actor } from "../../../../test/ledger.ts";
import { aCompany, addMembership, asMember, type Company } from "../../../../test/memberships.ts";

/** The server's clock when the rows are made. */
const T0 = new Date("2090-03-15T10:00:00.000Z");

/** The secret tables of the step, which the app reaches only through the functions. */
const SECRET_TABLES = ["access.compatible_requests", "access.compatible_codes"] as const;

/** A made-up code challenge in its form: 43 characters of base64url. */
const CHALLENGE = "a-made_up-challenge-of-a-program-000000000A";

/** Another address of the program, which it may change its redirect URI to. */
const OTHER_URI = "https://program.example.com/annan";

/** Each change of a client that ends a request opened before it: the change in words, what the request asked for, and the column's new value. */
const ENDING_CHANGES: readonly [string, NewCompatibleRequest, string, unknown][] = [
  ["its client is deleted", {}, "deleted_at", later(T0, 1)],
  ["its client gets another redirect URI", { redirectUri: PROGRAM_REDIRECT_URI }, "redirect_uri", OTHER_URI],
  ["its client loses a scope that it asks for", { scopes: ["bookkeeping", "companyinformation"] }, "scopes", ["companyinformation"]],
  ["its client begins to require PKCE, and it has no challenge", { challenge: null }, "pkce_required", true],
  ["its client allows service accounts no longer, and it asks for one", { accountType: "service" }, "service_accounts_allowed", false],
];

describe("the authorization requests and the codes of the compatible API", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Connections of their own as the app, for the parallel calls. */
  const parallel: Client[] = [];
  const pair = (): [Client, Client] => {
    const [one, two] = parallel;
    if (one === undefined || two === undefined) {
      throw new Error("The parallel connections are not open.");
    }
    return [one, two];
  };
  /** Alfa registers the programs. Beta activates them, with Gunnar as its member. */
  let alfa: Company;
  let beta: Company;
  let gunnar: Actor;
  let gunnarInBeta: string;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    for (let count = 0; count < 2; count += 1) {
      parallel.push(await db.connect("app"));
    }
    alfa = await aCompany(app, "Testbolaget Alfa AB");
    beta = await aCompany(app, "Testbolaget Beta AB");
    const gunnarId = await addIdentity(owner, { name: "Gunnar Holm" });
    gunnar = { actor: gunnarId, kind: "user" };
    gunnarInBeta = await addMembership(app, owner, beta, { user: gunnarId });
  });

  afterAll(async () => {
    await db.close();
  });

  /** A client that Alfa registered. */
  async function aClient(wanted: NewCompatibleClient = {}): Promise<CompatibleClientRow> {
    return (await addCompatibleClient(app, alfa.id, alfa.asOwner, wanted, T0)).row;
  }

  /** Changes Alfa's client `id` as its system administrator does. */
  async function changeClient(id: string, set: string, value: unknown): Promise<void> {
    await asMember(app, alfa.id, alfa.asOwner, `UPDATE access.compatible_clients SET ${set} WHERE id = $1`, [id, value]);
  }

  const deleteClient = (id: string): Promise<void> => changeClient(id, "deleted_at = $2", later(T0, 1));

  /** What the database keeps of a request, as its owner reads it. */
  async function keptRequest(id: string | null): Promise<Record<string, unknown> | undefined> {
    return (await owner.query<Record<string, unknown>>("SELECT * FROM access.compatible_requests WHERE id = $1", [id])).rows[0];
  }

  /** What the database keeps of a code, as its owner reads it. */
  async function keptCode(id: string | null): Promise<Record<string, unknown> | undefined> {
    return (await owner.query<Record<string, unknown>>("SELECT * FROM access.compatible_codes WHERE id = $1", [id])).rows[0];
  }

  describe("the tables", () => {
    async function columnsOf(table: string): Promise<{ name: string; type: string; nullable: boolean }[]> {
      const found = await owner.query<{ name: string; type: string; nullable: boolean }>(
        `SELECT a.attname::text AS name, pg_catalog.format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable
         FROM pg_catalog.pg_attribute AS a
         WHERE a.attrelid = $1::pg_catalog.regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`,
        [table],
      );
      return found.rows;
    }

    it("keep a request, a code and a login cookie only as their hashes: no column holds one in clear", async () => {
      const column = (name: string, type: string, nullable = false): { name: string; type: string; nullable: boolean } => ({ name, type, nullable });
      const uuid = "uuid";
      const time = "timestamp with time zone";
      expect(await columnsOf("access.compatible_requests")).toEqual([
        column("id", uuid),
        column("token_hash", "bytea"),
        column("compatible_client_id", uuid),
        column("redirect_uri", "text"),
        column("redirect_uri_sent", "boolean"),
        column("scopes", "text[]"),
        column("state", "text"),
        column("code_challenge", "text", true),
        column("account_type", "text", true),
        column("binding_hash", "bytea"),
        column("created_at", time),
        column("expires_at", time),
        column("used_at", time, true),
      ]);
      expect(await columnsOf("access.compatible_codes")).toEqual([
        column("id", uuid),
        column("token_hash", "bytea"),
        column("request_id", uuid),
        column("consent_id", uuid),
        column("compatible_client_id", uuid),
        column("redirect_uri", "text"),
        column("redirect_uri_sent", "boolean"),
        column("code_challenge", "text", true),
        column("created_at", time),
        column("expires_at", time),
        column("used_at", time, true),
      ]);
    });

    it("cannot be read or written by the app, and a reader reaches no table and no function of the step", async () => {
      for (const table of SECRET_TABLES) {
        await expectError(app.query(`SELECT * FROM ${table}`), INSUFFICIENT_PRIVILEGE, /permission denied for table/);
        await expectError(app.query(`INSERT INTO ${table} DEFAULT VALUES`), INSUFFICIENT_PRIVILEGE, /permission denied for table/);
        await expectError(app.query(`UPDATE ${table} SET id = id`), INSUFFICIENT_PRIVILEGE, /permission denied for table/);
        await expectError(app.query(`DELETE FROM ${table}`), INSUFFICIENT_PRIVILEGE, /permission denied for table/);
      }
      const reader = await db.connect("readerA");
      try {
        for (const table of SECRET_TABLES) {
          await expectError(reader.query(`SELECT * FROM ${table}`), INSUFFICIENT_PRIVILEGE, /permission denied for table/);
        }
        const denied = /permission denied for function/;
        await expectError(reader.query("SELECT * FROM access.compatible_client_by_id($1)", [someCompatibleClientId()]), INSUFFICIENT_PRIVILEGE, denied);
        await expectError(reader.query("SELECT * FROM access.compatible_request_by_token($1, $2, $3)", [tokenHash(), tokenHash(), T0]), INSUFFICIENT_PRIVILEGE, denied);
        await expectError(reader.query("SELECT * FROM access.use_compatible_request($1, $2, $3)", [tokenHash(), tokenHash(), T0]), INSUFFICIENT_PRIVILEGE, denied);
        await expectError(reader.query("SELECT * FROM access.compatible_client_of_request($1, $2, $3)", [randomUUID(), tokenHash(), T0]), INSUFFICIENT_PRIVILEGE, denied);
      } finally {
        await reader.end();
      }
    });
  });

  describe("the client by its id alone", () => {
    const byId = (clientId: string): Promise<Record<string, unknown>[]> => anonymously(app, "SELECT * FROM access.compatible_client_by_id($1)", [clientId]);

    it("gives a live client of any company, with what the step checks, and nothing for an unknown or a deleted one", async () => {
      const client = await aClient({ clientId: "nfg_Ab3dE5gH", name: "Lönesystemet", scopes: ["salary", "bookkeeping"], pkceRequired: true, serviceAccountsAllowed: false });
      const other = await aClient({ name: "Kassasystemet", redirectUri: "http://127.0.0.1:53682/callback" });
      const row = {
        id: client.id,
        client_id: client.client_id,
        name: "Lönesystemet",
        redirect_uri: PROGRAM_REDIRECT_URI,
        scopes: ["salary", "bookkeeping"],
        pkce_required: true,
        service_accounts_allowed: false,
      };
      // Before any sign-in, with no company, and in another company than the one that registered it.
      expect(await byId(client.client_id)).toEqual([row]);
      expect(await asMember(app, beta.id, beta.asOwner, "SELECT * FROM access.compatible_client_by_id($1)", [client.client_id])).toEqual([row]);
      expect(await asMember(app, beta.id, beta.asOwner, "SELECT id FROM access.compatible_clients WHERE client_id = $1", [client.client_id])).toEqual([]);
      expect(await byId(someCompatibleClientId())).toEqual([]);
      expect(await byId("")).toEqual([]);
      expect(await byId("nfg_ab3de5gh")).toEqual([]);
      await deleteClient(client.id);
      expect(await byId(client.client_id)).toEqual([]);
      expect(await byId(other.client_id)).toMatchObject([{ id: other.id, service_accounts_allowed: true, pkce_required: false }]);
    });
  });

  describe("a request", () => {
    it("is opened for a live client, and found by its hash and its login cookie alone, with its client", async () => {
      const client = await aClient({ name: "Lönesystemet", scopes: ["bookkeeping", "salary"] });
      const request = await openCompatibleRequest(app, client.id, { scopes: ["salary", "bookkeeping"], state: "abc 123", challenge: CHALLENGE });
      const live: CompatibleRequestRow = {
        request_id: request.id ?? "",
        compatible_client_id: client.id,
        client_id: client.client_id,
        client_name: "Lönesystemet",
        redirect_uri: PROGRAM_REDIRECT_URI,
        scopes: ["salary", "bookkeeping"],
        state: "abc 123",
        account_type: null,
      };
      expect(await compatibleRequestOf(app, request)).toEqual([live]);
      expect(await keptRequest(request.id)).toEqual({
        id: request.id,
        token_hash: request.hash,
        compatible_client_id: client.id,
        redirect_uri: PROGRAM_REDIRECT_URI,
        redirect_uri_sent: false,
        scopes: ["salary", "bookkeeping"],
        state: "abc 123",
        code_challenge: CHALLENGE,
        account_type: null,
        binding_hash: request.binding,
        created_at: T0,
        expires_at: later(T0, 10),
        used_at: null,
      });
      // Nothing by another hash, with another browser's cookie, or from its end on.
      expect(await compatibleRequestOf(app, { ...request, hash: tokenHash() })).toEqual([]);
      expect(await compatibleRequestOf(app, { ...request, binding: tokenHash() })).toEqual([]);
      expect(await compatibleRequestOf(app, request, later(T0, 9))).toEqual([live]);
      expect(await compatibleRequestOf(app, request, later(T0, 10))).toEqual([]);
      // Each request gives itself alone.
      const second = await openCompatibleRequest(app, client.id, { accountType: "service" });
      expect(await compatibleRequestOf(app, second)).toMatchObject([{ request_id: second.id, account_type: "service", state: "made-up-state" }]);
      expect(await compatibleRequestOf(app, { hash: second.hash, binding: request.binding })).toEqual([]);
    });

    it("keeps where the browser goes and whether the program named it, and is not opened for another address, an unknown client or a deleted one", async () => {
      const client = await aClient();
      const named = await openCompatibleRequest(app, client.id, { redirectUri: PROGRAM_REDIRECT_URI });
      expect(await keptRequest(named.id)).toMatchObject({ redirect_uri: PROGRAM_REDIRECT_URI, redirect_uri_sent: true });
      const unnamed = await openCompatibleRequest(app, client.id, { redirectUri: null });
      expect(await keptRequest(unnamed.id)).toMatchObject({ redirect_uri: PROGRAM_REDIRECT_URI, redirect_uri_sent: false });
      const loopback = await aClient({ redirectUri: "http://127.0.0.1:53682/callback" });
      for (const [id, redirectUri] of [
        [client.id, OTHER_URI],
        [client.id, `${PROGRAM_REDIRECT_URI}/`],
        [client.id, ""],
        // Its one address matches character for character, the port of a loopback one too.
        [loopback.id, "http://127.0.0.1:53683/callback"],
        [randomUUID(), PROGRAM_REDIRECT_URI],
      ] as const) {
        expect((await openCompatibleRequest(app, id, { redirectUri })).id, redirectUri).toBeNull();
      }
      await deleteClient(client.id);
      expect((await openCompatibleRequest(app, client.id)).id).toBeNull();
    });

    it("is not opened with a scope that the client is not registered for, without a challenge when it requires PKCE, or for a service account when it allows none", async () => {
      const strict = await aClient({ scopes: ["bookkeeping", "salary"], pkceRequired: true, serviceAccountsAllowed: false });
      const open = async (request: NewCompatibleRequest): Promise<string | null> => (await openCompatibleRequest(app, strict.id, { challenge: CHALLENGE, ...request })).id;
      expect(await open({ scopes: ["salary", "bookkeeping"] })).toEqual(expect.any(String));
      expect(await open({ scopes: ["bookkeeping", "companyinformation"] })).toBeNull();
      expect(await open({ challenge: null })).toBeNull();
      expect(await open({ accountType: "service" })).toBeNull();
    });

    it("keeps any state that is text, of any length, byte for byte, and none that is empty", async () => {
      const client = await aClient();
      for (const state of ["x", "x".repeat(1001), "å".repeat(10_000), "a&b=c+d#e%f g\u00a0ä å ö", "rad\nbrytning", "\u{feff}märke", "\u{1f600}"]) {
        const request = await openCompatibleRequest(app, client.id, { state });
        expect((await compatibleRequestOf(app, request))[0]?.state).toBe(state);
      }
      await expectError(openCompatibleRequest(app, client.id, { state: "" }), CHECK_VIOLATION, /compatible_requests_state_there/);
    });

    it("takes hashes of 32 bytes, each once, a challenge of 43 base64url characters, scopes as words, and no account type but service", async () => {
      const client = await aClient();
      const open = (request: NewCompatibleRequest): Promise<OpenedCompatibleRequest> => openCompatibleRequest(app, client.id, request);
      for (const hash of [Buffer.alloc(0), Buffer.alloc(31, 7), Buffer.alloc(33, 7)]) {
        await expectError(open({ hash }), CHECK_VIOLATION, /compatible_requests_token_hash_form/);
        await expectError(open({ binding: hash }), CHECK_VIOLATION, /compatible_requests_binding_hash_form/);
      }
      const made = await open({});
      await expectError(open({ hash: made.hash }), UNIQUE_VIOLATION, /compatible_requests_token_hash_key/);
      await expectError(open({ binding: made.binding }), UNIQUE_VIOLATION, /compatible_requests_binding_hash_key/);
      for (const challenge of ["", CHALLENGE.slice(1), `${CHALLENGE}A`, `${CHALLENGE.slice(1)}=`, `${CHALLENGE.slice(1)}+`]) {
        await expectError(open({ challenge }), CHECK_VIOLATION, /compatible_requests_code_challenge_form/);
      }
      await expectError(open({ scopes: [] }), CHECK_VIOLATION, /compatible_requests_scopes_form/);
      for (const accountType of ["", "user", "Service"]) {
        await expectError(open({ accountType }), CHECK_VIOLATION, /compatible_requests_account_type_known/);
      }
      // A redirect URI and a scope of another form never come from a client, so only a write past the function shows their checks.
      const insert = (redirectUri: string, scopes: readonly string[]): Promise<unknown> =>
        owner.query(
          `INSERT INTO access.compatible_requests (token_hash, compatible_client_id, redirect_uri, redirect_uri_sent, scopes, state, binding_hash, created_at, expires_at)
           VALUES ($1, $2, $3, true, $4, 'x', $5, $6, $6)`,
          [tokenHash(), client.id, redirectUri, scopes, tokenHash(), T0],
        );
      await expectError(insert("https://program.example.com/callback#x", ["bookkeeping"]), CHECK_VIOLATION, /compatible_requests_redirect_uri_form/);
      for (const scopes of [["Bookkeeping"], ["book keeping"], ["bookkeeping", ""], ["åäö"]]) {
        expect((await open({ scopes })).id).toBeNull();
        await expectError(insert(PROGRAM_REDIRECT_URI, scopes), CHECK_VIOLATION, /compatible_requests_scopes_form/);
      }
      await insert(PROGRAM_REDIRECT_URI, ["bookkeeping"]);
    });

    it("works once, also from two calls at once, only with its login cookie and before its end", async () => {
      const client = await aClient({ name: "Lönesystemet" });
      const request = await openCompatibleRequest(app, client.id);
      expect(await useCompatibleRequest(app, { ...request, binding: tokenHash() })).toEqual([]);
      expect(await useCompatibleRequest(app, { ...request, hash: tokenHash() })).toEqual([]);
      const used = await Promise.all(pair().map((connection) => useCompatibleRequest(connection, request, later(T0, 1))));
      expect(used.map((rows) => rows.length).sort()).toEqual([0, 1]);
      expect(used.flat()).toEqual([
        {
          request_id: request.id,
          compatible_client_id: client.id,
          client_id: client.client_id,
          client_name: "Lönesystemet",
          redirect_uri: PROGRAM_REDIRECT_URI,
          scopes: ["bookkeeping"],
          state: "made-up-state",
          account_type: null,
        },
      ]);
      expect(await keptRequest(request.id)).toMatchObject({ used_at: later(T0, 1) });
      expect(await useCompatibleRequest(app, request, later(T0, 2))).toEqual([]);
      expect(await compatibleRequestOf(app, request, later(T0, 2))).toEqual([]);
      const ended = await openCompatibleRequest(app, client.id);
      expect(await useCompatibleRequest(app, ended, later(T0, 10))).toEqual([]);
      expect(await useCompatibleRequest(app, ended, later(T0, 9))).toHaveLength(1);
    });

    it("keeps the time it was used once it is set, for every role", async () => {
      const request = await openCompatibleRequest(app, (await aClient()).id);
      await useCompatibleRequest(app, request, later(T0, 1));
      for (const value of [later(T0, 2), null]) {
        await expectRefusal(owner.query("UPDATE access.compatible_requests SET used_at = $2 WHERE id = $1", [request.id, value]), "immutable_field", {
          field: "used_at",
          operation: "update",
        });
      }
    });

    it("names its client to a sign-in by its id and its login cookie, and none for another cookie, an unknown, an ended or a used request", async () => {
      const client = await aClient({ name: "Lönesystemet" });
      const request = await openCompatibleRequest(app, client.id);
      expect(await compatibleClientOf(app, request.id, request.binding)).toEqual([{ client_id: client.client_id, client_name: "Lönesystemet" }]);
      expect(await compatibleClientOf(app, request.id, tokenHash())).toEqual([]);
      expect(await compatibleClientOf(app, randomUUID(), request.binding)).toEqual([]);
      expect(await compatibleClientOf(app, null, request.binding)).toEqual([]);
      expect(await compatibleClientOf(app, request.id, request.binding, later(T0, 10))).toEqual([]);
      await useCompatibleRequest(app, request, later(T0, 1));
      expect(await compatibleClientOf(app, request.id, request.binding, later(T0, 2))).toEqual([]);
    });

    it("lives on through a change of its client that leaves what it asks for as it was", async () => {
      const client = await aClient();
      const request = await openCompatibleRequest(app, client.id, { scopes: ["bookkeeping"], challenge: CHALLENGE });
      for (const [column, value] of [
        ["name", "Lönesystemet 2"],
        ["scopes", ["salary", "bookkeeping"]],
        ["pkce_required", true],
        ["service_accounts_allowed", false],
      ] as const) {
        await changeClient(client.id, `${column} = $2`, value);
        expect(await compatibleRequestOf(app, request), column).toMatchObject([{ client_name: "Lönesystemet 2", scopes: ["bookkeeping"] }]);
        expect(await compatibleClientOf(app, request.id, request.binding), column).toHaveLength(1);
      }
      expect(await useCompatibleRequest(app, request, later(T0, 1))).toHaveLength(1);
    });

    it.each(ENDING_CHANGES)("is dead once %s: no read, no use and no sign-in finds it", async (_name, asked, column, value) => {
      const client = await aClient();
      const request = await openCompatibleRequest(app, client.id, asked);
      expect(await compatibleRequestOf(app, request)).toHaveLength(1);
      await changeClient(client.id, `${column} = $2`, value);
      expect(await compatibleRequestOf(app, request)).toEqual([]);
      expect(await compatibleClientOf(app, request.id, request.binding)).toEqual([]);
      expect(await useCompatibleRequest(app, request)).toEqual([]);
      expect(await keptRequest(request.id)).toMatchObject({ used_at: null });
    });

    it.each(ENDING_CHANGES)("is not used when %s while the use waits for the change", async (_name, asked, column, value) => {
      const client = await aClient();
      const request = await openCompatibleRequest(app, client.id, asked);
      const [changing, using] = pair();
      const pid = await backendPid(using);
      await begin(changing, { company: alfa.id, ...alfa.asOwner, channel: "rest" });
      try {
        await changing.query(`UPDATE access.compatible_clients SET ${column} = $2 WHERE id = $1`, [client.id, value]);
        const waited = useCompatibleRequest(using, request, later(T0, 1));
        await untilWaitingForLock(app, pid);
        await changing.query("COMMIT");
        expect(await waited).toEqual([]);
      } catch (error) {
        await changing.query("ROLLBACK");
        throw error;
      }
      expect(await keptRequest(request.id)).toMatchObject({ used_at: null });
    });

    it("holds its client from its use to the approval's end, so a deletion of the client waits for the consent and its code", async () => {
      const client = await aClient();
      const request = await openCompatibleRequest(app, client.id);
      const [approving, deleting] = pair();
      const pid = await backendPid(deleting);
      await begin(approving, { company: beta.id, ...gunnar, channel: "rest" });
      try {
        expect(await useCompatibleRequest(approving, request)).toHaveLength(1);
        const deletion = inTransaction(deleting, { company: alfa.id, ...alfa.asOwner, channel: "rest" }, () =>
          deleting.query("UPDATE access.compatible_clients SET deleted_at = $2 WHERE id = $1", [client.id, later(T0, 1)]),
        );
        await untilWaitingForLock(app, pid);
        const consent = await approving.query<{ id: string }>(
          "INSERT INTO access.compatible_consents (consent_company_id, kind, membership_id, compatible_client_id, scopes) VALUES ($1, 'user', $2, $3, '{bookkeeping}') RETURNING id",
          [beta.id, gunnarInBeta, client.id],
        );
        const code = await approving.query<{ id: string | null }>("SELECT access.issue_compatible_code($1, $2, $3, $4, $5) AS id", [
          tokenHash(),
          request.id,
          consent.rows[0]?.id,
          T0,
          later(T0, 10),
        ]);
        expect(code.rows).toEqual([{ id: expect.any(String) as unknown }]);
        await approving.query("COMMIT");
        expect((await deletion).rowCount).toBe(1);
      } catch (error) {
        await approving.query("ROLLBACK");
        throw error;
      }
    });
  });

  describe("a code", () => {
    /** A used request of `client`. */
    async function usedRequest(client: string, request: NewCompatibleRequest = {}): Promise<string | null> {
      const opened = await openCompatibleRequest(app, client, request);
      await useCompatibleRequest(app, opened, later(T0, 1));
      return opened.id;
    }

    /** Gunnar's consent of `client` in Beta. */
    const gunnarsConsent = async (client: string, scopes: readonly string[] = ["bookkeeping"]): Promise<string> =>
      (await addCompatibleConsent(app, beta.id, gunnarInBeta, gunnar, { clientRowId: client, scopes })).id;

    it.each([
      ["named its redirect URI", PROGRAM_REDIRECT_URI, true],
      ["named none", null, false],
    ])("comes from a used request that %s, with that, its challenge and its client, once per request", async (_name, redirectUri, sent) => {
      const client = await aClient();
      const request = await usedRequest(client.id, { redirectUri, challenge: CHALLENGE });
      const consent = await gunnarsConsent(client.id);
      const hash = tokenHash();
      const code = await issueCompatibleCode(app, beta.id, gunnar, request, consent, hash, later(T0, 1));
      expect(await keptCode(code)).toEqual({
        id: code,
        token_hash: hash,
        request_id: request,
        consent_id: consent,
        compatible_client_id: client.id,
        redirect_uri: PROGRAM_REDIRECT_URI,
        redirect_uri_sent: sent,
        code_challenge: CHALLENGE,
        created_at: later(T0, 1),
        expires_at: later(T0, 11),
        used_at: null,
      });
      expect(await issueCompatibleCode(app, beta.id, gunnar, request, consent)).toBeNull();
      // A request without a challenge gives a code without one.
      const plain = await issueCompatibleCode(app, beta.id, gunnar, await usedRequest(client.id), consent);
      expect(await keptCode(plain)).toMatchObject({ code_challenge: null });
    });

    it("is not issued for a request that is not used, or for a consent of another client, person or company, a revoked one, or one with other scopes", async () => {
      const client = await aClient({ scopes: ["bookkeeping", "companyinformation"] });
      const consent = await gunnarsConsent(client.id);
      const issue = async (request: string | null, given: string, company = beta.id, who = gunnar): Promise<string | null> => issueCompatibleCode(app, company, who, request, given);
      expect(await issue((await openCompatibleRequest(app, client.id)).id, consent)).toBeNull();
      expect(await issue(randomUUID(), consent)).toBeNull();
      expect(await issue(await usedRequest((await aClient()).id), consent)).toBeNull();
      // As Beta's owner, who did not give it; and as Gunnar in another company.
      expect(await issue(await usedRequest(client.id), consent, beta.id, beta.asOwner)).toBeNull();
      expect(await issue(await usedRequest(client.id), consent, alfa.id)).toBeNull();
      // The scopes are the request's own, in its order.
      expect(await issue(await usedRequest(client.id, { scopes: ["companyinformation"] }), consent)).toBeNull();
      expect(await issue(await usedRequest(client.id, { scopes: ["bookkeeping", "companyinformation"] }), consent)).toBeNull();
      await asMember(app, beta.id, gunnar, "UPDATE access.compatible_consents SET revoked_at = pg_catalog.clock_timestamp() WHERE id = $1", [consent]);
      expect(await issue(await usedRequest(client.id), consent)).toBeNull();
      const live = await gunnarsConsent(client.id);
      expect(await issue(await usedRequest(client.id), live)).toEqual(expect.any(String));
    });

    it("comes from a consent of the kind that the request asked for", async () => {
      const client = await aClient();
      const account = await addServiceAccount(owner, beta.id, client.id);
      const service = await addCompatibleConsent(app, beta.id, gunnarInBeta, gunnar, { clientRowId: client.id, kind: "serviceAccount", serviceAccountId: account.id });
      const person = await gunnarsConsent(client.id);
      expect(await issueCompatibleCode(app, beta.id, gunnar, await usedRequest(client.id), service.id)).toBeNull();
      expect(await issueCompatibleCode(app, beta.id, gunnar, await usedRequest(client.id, { accountType: "service" }), person)).toBeNull();
      expect(await issueCompatibleCode(app, beta.id, gunnar, await usedRequest(client.id), person)).toEqual(expect.any(String));
      expect(await issueCompatibleCode(app, beta.id, gunnar, await usedRequest(client.id, { accountType: "service" }), service.id)).toEqual(expect.any(String));
    });

    it("has a hash of 32 bytes, once in the install, and keeps the time it is used once it is set", async () => {
      const client = await aClient();
      const consent = await gunnarsConsent(client.id);
      for (const hash of [Buffer.alloc(0), Buffer.alloc(31, 7), Buffer.alloc(33, 7)]) {
        await expectError(issueCompatibleCode(app, beta.id, gunnar, await usedRequest(client.id), consent, hash), CHECK_VIOLATION, /compatible_codes_token_hash_form/);
      }
      const hash = tokenHash();
      const code = await issueCompatibleCode(app, beta.id, gunnar, await usedRequest(client.id), consent, hash);
      await expectError(issueCompatibleCode(app, beta.id, gunnar, await usedRequest(client.id), consent, hash), UNIQUE_VIOLATION, /compatible_codes_token_hash_key/);
      await owner.query("UPDATE access.compatible_codes SET used_at = $2 WHERE id = $1", [code, later(T0, 2)]);
      for (const value of [later(T0, 3), null]) {
        await expectRefusal(owner.query("UPDATE access.compatible_codes SET used_at = $2 WHERE id = $1", [code, value]), "immutable_field", {
          field: "used_at",
          operation: "update",
        });
      }
    });

    it("keeps its redirect URI and its challenge in their forms, also from a write past the function", async () => {
      const client = await aClient();
      const consent = await gunnarsConsent(client.id);
      const insert = (redirectUri: string, challenge: string | null): Promise<unknown> =>
        owner.query(
          `INSERT INTO access.compatible_codes (token_hash, request_id, consent_id, compatible_client_id, redirect_uri, redirect_uri_sent, code_challenge, created_at, expires_at)
           VALUES ($1, $2, $3, $4, $5, true, $6, $7, $7)`,
          [tokenHash(), randomUUID(), consent, client.id, redirectUri, challenge, T0],
        );
      await expectError(insert("https://program.example.com/callback#x", CHALLENGE), CHECK_VIOLATION, /compatible_codes_redirect_uri_form/);
      await expectError(insert(PROGRAM_REDIRECT_URI, "kort"), CHECK_VIOLATION, /compatible_codes_code_challenge_form/);
      await insert(PROGRAM_REDIRECT_URI, CHALLENGE);
    });
  });
});
