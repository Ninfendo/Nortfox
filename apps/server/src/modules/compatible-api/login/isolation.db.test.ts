// SPDX-License-Identifier: AGPL-3.0-only

// The authorization requests, the codes and the tokens of the compatible
// API's login (slice 2e, Clients and Tokens 6; plan 2.11, D16, D22, D23,
// D24, D47, D50; L15's half). The tables are secret: a request, a code and a
// token are each kept only as a hash, no query of the app reads or writes a
// row, and each function gives the one row that its caller holds the hash
// of. The lookup by a client id gives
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
// whether the program named it. A code gives its client one pair of tokens,
// and a refresh token of it a new pair, also for a minute after its first
// use. A code that comes back stops every token of its grant, also those of
// a refresh that has not committed yet. A consent that another replaced
// keeps its access tokens to their end, while the last consent of the chain
// lives; nothing else of it works. A service account's code and tokens name
// the account and its company alone, and nothing of the person who approved
// it. Its client's own credentials find its live consent by the company's
// number, for their own client alone, and their token goes back to no code.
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
  activateServiceAccount,
  approveCompatible,
  compatibleAccessOf,
  compatibleClientOf,
  compatibleCodeGrant,
  compatibleRefreshGrant,
  compatibleRequestOf,
  issueCompatibleCode,
  issueServiceAccountToken,
  logInCompatible,
  openCompatibleRequest,
  redeemCompatibleCode,
  redeemCompatibleRefresh,
  reuseCompatibleCode,
  revokeCompatibleRefresh,
  serviceAccountConsentOf,
  somePair,
  useCompatibleRequest,
  type CompatibleApprover,
  type CompatibleLogin,
  type CompatibleRequestRow,
  type NewCompatibleRequest,
  type OpenedCompatibleRequest,
  type SentWithCode,
  type TokenPair,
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
import { addIdentity, anonymously, deleteIdentity, later, tokenHash } from "../../../../test/identities.ts";
import type { Actor } from "../../../../test/ledger.ts";
import { aCompany, addMembership, asMember, changeMembership, type Company } from "../../../../test/memberships.ts";

/** The server's clock when the rows are made. */
const T0 = new Date("2090-03-15T10:00:00.000Z");

/** The secret tables of the login, which the app reaches only through the functions. */
const SECRET_TABLES = ["access.compatible_requests", "access.compatible_codes", "access.compatible_access_tokens", "access.compatible_refresh_tokens"] as const;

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
      expect(await columnsOf("access.compatible_access_tokens")).toEqual([
        column("id", uuid),
        column("token_hash", "bytea"),
        column("consent_id", uuid),
        column("compatible_client_id", uuid),
        // The code's id; none for a token of the client's own credentials.
        column("grant_id", uuid, true),
        column("scopes", "text[]"),
        column("created_at", time),
        column("expires_at", time),
        column("revoked_at", time, true),
      ]);
      expect(await columnsOf("access.compatible_refresh_tokens")).toEqual([
        column("id", uuid),
        column("token_hash", "bytea"),
        column("consent_id", uuid),
        column("compatible_client_id", uuid),
        column("grant_id", uuid),
        column("created_at", time),
        column("expires_at", time),
        column("used_at", time, true),
        column("revoked_at", time, true),
      ]);
    });

    it("cannot be read or written by the app, and a reader reaches no table and no function of the login", async () => {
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
        await expectError(reader.query("SELECT * FROM access.compatible_code_grant($1, $2, $3)", [tokenHash(), randomUUID(), T0]), INSUFFICIENT_PRIVILEGE, denied);
        await expectError(reader.query("SELECT * FROM access.compatible_refresh_grant($1, $2, $3, $3)", [tokenHash(), randomUUID(), T0]), INSUFFICIENT_PRIVILEGE, denied);
        await expectError(reader.query("SELECT * FROM access.compatible_access_token_by_token($1, $2)", [tokenHash(), T0]), INSUFFICIENT_PRIVILEGE, denied);
        await expectError(redeemCompatibleCode(reader, randomUUID(), tokenHash()), INSUFFICIENT_PRIVILEGE, denied);
        await expectError(redeemCompatibleRefresh(reader, randomUUID(), tokenHash()), INSUFFICIENT_PRIVILEGE, denied);
        await expectError(reuseCompatibleCode(reader, randomUUID(), tokenHash()), INSUFFICIENT_PRIVILEGE, denied);
        await expectError(revokeCompatibleRefresh(reader, randomUUID(), tokenHash()), INSUFFICIENT_PRIVILEGE, denied);
        await expectError(reader.query("SELECT access.activate_service_account($1)", [randomUUID()]), INSUFFICIENT_PRIVILEGE, denied);
        await expectError(reader.query("SELECT * FROM access.compatible_service_account_consent($1, $2)", [randomUUID(), alfa.row.database_number]), INSUFFICIENT_PRIVILEGE, denied);
        await expectError(issueServiceAccountToken(reader, randomUUID(), randomUUID(), ["bookkeeping"]), INSUFFICIENT_PRIVILEGE, denied);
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

  describe("a token", () => {
    /** Gunnar, who approves in Beta. */
    let approver: CompatibleApprover;
    /** Gunnar's user number, which the token's claims name. */
    let gunnarsNumber: number;

    beforeAll(async () => {
      approver = { company: beta.id, membership: gunnarInBeta, who: gunnar };
      gunnarsNumber = (await owner.query<{ number: number }>("SELECT number FROM access.identities WHERE id = $1", [gunnar.actor])).rows[0]?.number ?? 0;
    });

    /** A code of Gunnar's for `client`, approved at T0. */
    const aCode = async (client: string, request: NewCompatibleRequest = {}): Promise<Buffer> => (await approveCompatible(app, client, approver, { at: T0, ...request })).code;

    /** A login of Gunnar's with `client` at T0: a consent, its code and the pair it gave. */
    const aLogin = (client: string, request: NewCompatibleRequest = {}): ReturnType<typeof logInCompatible> => logInCompatible(app, client, approver, { at: T0, ...request });

    /** Whether each access token of `pairs` still works at `at`. */
    async function works(pairs: readonly TokenPair[], at: Date): Promise<boolean[]> {
      const found: boolean[] = [];
      for (const { access } of pairs) {
        found.push((await compatibleAccessOf(app, access, at)).length === 1);
      }
      return found;
    }

    /** Whether each refresh token of `pairs` is still taken at `at`. It uses none of them. */
    async function taken(client: string, pairs: readonly TokenPair[], at: Date): Promise<boolean[]> {
      const found: boolean[] = [];
      for (const { refresh } of pairs) {
        found.push((await compatibleRefreshGrant(app, client, refresh, at)).length === 1);
      }
      return found;
    }

    /** What the database keeps of a refresh token, as its owner reads it. */
    async function keptRefresh({ refresh }: TokenPair): Promise<Record<string, unknown> | undefined> {
      return (await owner.query<Record<string, unknown>>("SELECT * FROM access.compatible_refresh_tokens WHERE token_hash = $1", [refresh])).rows[0];
    }

    const revokeConsent = (consent: string): Promise<unknown> =>
      asMember(app, beta.id, gunnar, "UPDATE access.compatible_consents SET revoked_at = pg_catalog.clock_timestamp() WHERE id = $1", [consent]);

    it("comes from a live code for its own client, once, with the consent's scopes in their order, and each lookup gives its own row alone", async () => {
      const client = await aClient({ name: "Lönesystemet", scopes: ["bookkeeping", "salary"] });
      const other = await aClient();
      const { code, codeId, consent } = await approveCompatible(app, client.id, approver, { at: T0, scopes: ["salary", "bookkeeping"] });
      const grant = {
        kind: "user",
        identity_id: gunnar.actor,
        user_number: gunnarsNumber,
        consent_company_id: beta.id,
        membership_id: gunnarInBeta,
        database_number: null,
        scopes: ["salary", "bookkeeping"],
      };
      expect(await compatibleCodeGrant(app, client.id, code, T0)).toEqual([{ ...grant, used: false, challenged: false }]);
      // Another client, another code, and none.
      expect(await compatibleCodeGrant(app, other.id, code, T0)).toEqual([]);
      expect(await compatibleCodeGrant(app, client.id, tokenHash(), T0)).toEqual([]);
      expect(await redeemCompatibleCode(app, other.id, code)).toBeNull();
      expect(await redeemCompatibleCode(app, client.id, tokenHash())).toBeNull();
      expect(await keptCode(codeId)).toMatchObject({ used_at: null });

      const pair = somePair();
      expect(await redeemCompatibleCode(app, client.id, code, pair, { at: later(T0, 1) })).toBe("issued");
      expect(await keptCode(codeId)).toMatchObject({ used_at: later(T0, 1) });
      const access = (await owner.query<Record<string, unknown>>("SELECT * FROM access.compatible_access_tokens WHERE token_hash = $1", [pair.access])).rows[0];
      const token = { consent_id: consent, compatible_client_id: client.id, grant_id: codeId, created_at: later(T0, 1), revoked_at: null };
      expect(access).toEqual({ id: access?.["id"], token_hash: pair.access, ...token, scopes: ["salary", "bookkeeping"], expires_at: later(T0, 61) });
      const refresh = await keptRefresh(pair);
      expect(refresh).toEqual({ id: refresh?.["id"], token_hash: pair.refresh, ...token, expires_at: later(T0, 45 * 24 * 60 + 1), used_at: null });
      // The lookup by the access token's hash, and nothing by the refresh token's, the code's or another.
      expect(await compatibleAccessOf(app, pair.access, later(T0, 2))).toEqual([
        {
          token_id: access?.["id"],
          kind: "user",
          identity_id: gunnar.actor,
          status: "active",
          consent_id: consent,
          consent_company_id: beta.id,
          membership_id: gunnarInBeta,
          service_account_id: null,
          account_number: null,
          database_number: null,
          compatible_client_id: client.id,
          client_id: client.client_id,
          client_name: "Lönesystemet",
          scopes: ["salary", "bookkeeping"],
          language: "sv",
        },
      ]);
      for (const hash of [pair.refresh, code, tokenHash()]) {
        expect(await compatibleAccessOf(app, hash, later(T0, 2))).toEqual([]);
      }
      // The refresh token's grant, for its own client alone.
      expect(await compatibleRefreshGrant(app, client.id, pair.refresh, later(T0, 2))).toEqual([grant]);
      expect(await compatibleRefreshGrant(app, other.id, pair.refresh, later(T0, 2))).toEqual([]);
      expect(await compatibleRefreshGrant(app, client.id, pair.access, later(T0, 2))).toEqual([]);
    });

    it("is not given for a code past its end, of a revoked or a replaced consent, or of a deleted client, and the code stays unused", async () => {
      const cases: (readonly [string, (client: CompatibleClientRow, consent: string) => Promise<unknown>, Date])[] = [
        ["past its end", () => Promise.resolve(), later(T0, 10)],
        ["of a revoked consent", (_client, consent) => revokeConsent(consent), later(T0, 1)],
        ["of a replaced consent", (client) => addCompatibleConsent(app, beta.id, gunnarInBeta, gunnar, { clientRowId: client.id }), later(T0, 1)],
        ["of a deleted client", (client) => deleteClient(client.id), later(T0, 1)],
      ];
      for (const [name, change, at] of cases) {
        const client = await aClient();
        const { code, codeId, consent } = await approveCompatible(app, client.id, approver, { at: T0 });
        await change(client, consent);
        expect(await compatibleCodeGrant(app, client.id, code, at), name).toEqual([]);
        expect(await redeemCompatibleCode(app, client.id, code, somePair(), { at }), name).toBeNull();
        expect(await keptCode(codeId), name).toMatchObject({ used_at: null });
      }
    });

    it("wants the redirect URI that the program sent, and the challenge of the request, and the code stays unused otherwise", async () => {
      const client = await aClient();
      const refused = async (code: Buffer, sent: readonly SentWithCode[]): Promise<void> => {
        for (const each of sent) {
          expect(await redeemCompatibleCode(app, client.id, code, somePair(), { at: T0, ...each }), JSON.stringify(each)).toBeNull();
        }
      };
      const named = await aCode(client.id, { redirectUri: PROGRAM_REDIRECT_URI });
      await refused(named, [{}, { redirectUri: OTHER_URI }, { redirectUri: `${PROGRAM_REDIRECT_URI}/` }, { redirectUri: "" }]);
      expect(await redeemCompatibleCode(app, client.id, named, somePair(), { at: T0, redirectUri: PROGRAM_REDIRECT_URI })).toBe("issued");
      // A program that named none need not name it here, and may name the registered one alone.
      const unnamed = await aCode(client.id);
      await refused(unnamed, [{ redirectUri: OTHER_URI }, { redirectUri: "" }]);
      expect(await redeemCompatibleCode(app, client.id, unnamed, somePair(), { at: T0 })).toBe("issued");
      const alsoUnnamed = await aCode(client.id);
      expect(await redeemCompatibleCode(app, client.id, alsoUnnamed, somePair(), { at: T0, redirectUri: PROGRAM_REDIRECT_URI })).toBe("issued");
      const challenged = await aCode(client.id, { challenge: CHALLENGE });
      expect(await compatibleCodeGrant(app, client.id, challenged, T0)).toMatchObject([{ challenged: true, used: false }]);
      await refused(challenged, [{}, { challenge: `${CHALLENGE.slice(1)}A` }]);
      expect(await redeemCompatibleCode(app, client.id, challenged, somePair(), { at: T0, challenge: CHALLENGE })).toBe("issued");
      // A challenge for a code without one is refused here too.
      await refused(await aCode(client.id), [{ challenge: CHALLENGE }]);
    });

    it("stops with every other of its grant when the code comes back, a used refresh token within its minute too, and the consent and other grants live on", async () => {
      const client = await aClient();
      const elsewhere = await aLogin((await aClient()).id);
      const login = await aLogin(client.id);
      const rotated = somePair();
      const again = somePair();
      expect(await redeemCompatibleRefresh(app, client.id, login.pair.refresh, rotated, later(T0, 1))).toBe(true);
      expect(await redeemCompatibleRefresh(app, client.id, login.pair.refresh, again, later(T0, 1.5))).toBe(true);
      const pairs = [login.pair, rotated, again];
      const back = later(T0, 1.6);
      expect(await works(pairs, back)).toEqual([true, true, true]);
      expect(await taken(client.id, pairs, back)).toEqual([true, true, true]);
      // Another client's call with the code stops nothing.
      await reuseCompatibleCode(app, (await aClient()).id, login.code, back);
      expect(await works(pairs, back)).toEqual([true, true, true]);
      expect(await compatibleCodeGrant(app, client.id, login.code, back)).toMatchObject([{ used: true }]);
      expect(await redeemCompatibleCode(app, client.id, login.code, somePair(), { at: back })).toBe("reused");
      expect(await works(pairs, back)).toEqual([false, false, false]);
      expect(await taken(client.id, pairs, back)).toEqual([false, false, false]);
      for (const pair of pairs) {
        expect(await redeemCompatibleRefresh(app, client.id, pair.refresh, somePair(), back)).toBe(false);
      }
      expect((await owner.query("SELECT revoked_at FROM access.compatible_consents WHERE id = $1", [login.consent])).rows).toEqual([{ revoked_at: null }]);
      expect(await works([elsewhere.pair], back)).toEqual([true]);
      // A used code is told as used also past its end and when its consent is revoked, and an unused one never stops a token.
      const second = await aLogin(client.id);
      const unused = await aCode((await aClient()).id);
      await reuseCompatibleCode(app, client.id, unused, back);
      expect(await works([second.pair], later(T0, 11))).toEqual([true]);
      expect(await compatibleCodeGrant(app, client.id, second.code, later(T0, 11))).toMatchObject([{ used: true }]);
      await reuseCompatibleCode(app, client.id, second.code, later(T0, 11));
      expect(await works([second.pair], later(T0, 11))).toEqual([false]);
    });

    it("of two redemptions of one code at once, gives one alone, and the other stops what it gave", async () => {
      const client = await aClient();
      const code = await aCode(client.id);
      const [winning, losing] = pair();
      const pid = await backendPid(losing);
      const [given, never] = [somePair(), somePair()];
      await begin(winning, { channel: "compatible" });
      try {
        expect(await redeemCompatibleCode(winning, client.id, code, given, { at: later(T0, 1) })).toBe("issued");
        const waited = redeemCompatibleCode(losing, client.id, code, never, { at: later(T0, 1) });
        await untilWaitingForLock(app, pid);
        await winning.query("COMMIT");
        expect(await waited).toBe("reused");
      } catch (error) {
        await winning.query("ROLLBACK");
        throw error;
      }
      expect(await works([given, never], later(T0, 1))).toEqual([false, false]);
      expect(await taken(client.id, [given], later(T0, 1))).toEqual([false]);
    });

    it.each([
      ["reuse_compatible_code", async (connection: Client, client: string, code: Buffer, at: Date) => reuseCompatibleCode(connection, client, code, at)],
      [
        "redeem_compatible_code",
        async (connection: Client, client: string, code: Buffer, at: Date) => {
          expect(await redeemCompatibleCode(connection, client, code, somePair(), { at })).toBe("reused");
        },
      ],
    ] as const)("of a refresh that has not committed when its login's used code comes back through %s stops too: the code waits for the grant's turn", async (_name, comeBack) => {
      const client = await aClient();
      const login = await aLogin(client.id);
      const [refreshing, returning] = pair();
      const pid = await backendPid(returning);
      const next = somePair();
      const at = later(T0, 1);
      await begin(refreshing, { channel: "compatible" });
      try {
        expect(await redeemCompatibleRefresh(refreshing, client.id, login.pair.refresh, next, at)).toBe(true);
        const waited = comeBack(returning, client.id, login.code, at);
        await untilWaitingForLock(app, pid);
        await refreshing.query("COMMIT");
        await waited;
      } catch (error) {
        await refreshing.query("ROLLBACK");
        throw error;
      }
      expect(await works([login.pair, next], at)).toEqual([false, false]);
      expect(await taken(client.id, [login.pair, next], at)).toEqual([false, false]);
    });

    it("gives a new pair for a refresh token, also for a minute after its first use, which no later use moves, and leaves the pairs before", async () => {
      const client = await aClient();
      const other = await aClient();
      const { pair: first } = await aLogin(client.id);
      const [second, third, late] = [somePair(), somePair(), somePair()];
      const use = (at: Date, given: TokenPair, by = client.id): Promise<boolean> => redeemCompatibleRefresh(app, by, first.refresh, given, at);
      expect(await use(later(T0, 5), late, other.id)).toBe(false);
      expect(await keptRefresh(first)).toMatchObject({ used_at: null, revoked_at: null });
      expect(await use(later(T0, 5), second)).toBe(true);
      expect(await use(later(T0, 5.5), third)).toBe(true);
      expect(await keptRefresh(first)).toMatchObject({ used_at: later(T0, 5), revoked_at: null });
      expect(await works([first, second, third], later(T0, 6))).toEqual([true, true, true]);
      expect(await use(later(T0, 5.9), late, other.id)).toBe(false);
      expect(await taken(client.id, [first], later(T0, 5.99))).toEqual([true]);
      expect(await taken(client.id, [first], later(T0, 6))).toEqual([false]);
      expect(await use(later(T0, 6), late)).toBe(false);
      // A use past the minute stops nothing.
      expect(await works([first, second, third], later(T0, 7))).toEqual([true, true, true]);
      expect(await taken(client.id, [second, third], later(T0, 7))).toEqual([true, true]);
      expect(await works([late], later(T0, 7))).toEqual([false]);
    });

    it("ends an access token after its hour and a refresh token after its 45 days, also one within its minute", async () => {
      const client = await aClient();
      const { pair: first } = await aLogin(client.id);
      expect(await works([first], later(T0, 59))).toEqual([true]);
      expect(await works([first], later(T0, 60))).toEqual([false]);
      const end = later(T0, 45 * 24 * 60);
      expect(await redeemCompatibleRefresh(app, client.id, first.refresh, somePair(), later(end, -0.5))).toBe(true);
      expect(await taken(client.id, [first], later(end, -0.1))).toEqual([true]);
      expect(await taken(client.id, [first], end)).toEqual([false]);
      expect(await redeemCompatibleRefresh(app, client.id, first.refresh, somePair(), end)).toBe(false);
    });

    it("stops at once with its consent's revoke, and with its client's deletion, a used refresh token within its minute too", async () => {
      for (const stop of ["revoke", "deletion"] as const) {
        const client = await aClient();
        const login = await aLogin(client.id);
        const next = somePair();
        expect(await redeemCompatibleRefresh(app, client.id, login.pair.refresh, next, later(T0, 1))).toBe(true);
        await (stop === "revoke" ? revokeConsent(login.consent) : deleteClient(client.id));
        const at = later(T0, 1.5);
        expect(await works([login.pair, next], at), stop).toEqual([false, false]);
        expect(await taken(client.id, [login.pair, next], at), stop).toEqual([false, false]);
        expect(await redeemCompatibleRefresh(app, client.id, next.refresh, somePair(), at), stop).toBe(false);
        expect(await redeemCompatibleRefresh(app, client.id, login.pair.refresh, somePair(), at), stop).toBe(false);
      }
    });

    it("of a replaced consent lives to its end while the last consent of the chain does: only the access tokens, and none after a revoke of the last", async () => {
      const client = await aClient({ scopes: ["bookkeeping", "salary"] });
      const first = await aLogin(client.id);
      const second = await aLogin(client.id, { scopes: ["salary"] });
      const third = await aLogin(client.id);
      const at = later(T0, 1);
      expect(await works([first.pair, second.pair, third.pair], at)).toEqual([true, true, true]);
      // Each keeps the scopes of its own consent, and names that consent.
      expect(await compatibleAccessOf(app, second.pair.access, at)).toMatchObject([{ consent_id: second.consent, scopes: ["salary"] }]);
      expect(await taken(client.id, [first.pair, second.pair, third.pair], at)).toEqual([false, false, true]);
      expect(await redeemCompatibleRefresh(app, client.id, first.pair.refresh, somePair(), at)).toBe(false);
      expect(await works([first.pair], later(T0, 60))).toEqual([false]);
      await revokeConsent(third.consent);
      expect(await works([first.pair, second.pair, third.pair], at)).toEqual([false, false, false]);
      // A new consent after the revoke is no part of the chain, so it wakes none of them.
      const fourth = await aLogin(client.id);
      expect(await works([first.pair, second.pair, third.pair, fourth.pair], at)).toEqual([false, false, false, true]);
      await deleteClient(client.id);
      expect(await works([fourth.pair], at)).toEqual([false]);
    });

    it("is revoked by its own client alone, one live unused refresh token at a time, and its access token lives on", async () => {
      const client = await aClient();
      const other = await aClient();
      const { pair: first } = await aLogin(client.id);
      const at = later(T0, 1);
      await revokeCompatibleRefresh(app, other.id, first.refresh, at);
      expect(await taken(client.id, [first], at)).toEqual([true]);
      const next = somePair();
      expect(await redeemCompatibleRefresh(app, client.id, first.refresh, next, at)).toBe(true);
      // A used one within its minute stays as it is, and so does an access token, by its hash.
      await revokeCompatibleRefresh(app, client.id, first.refresh, at);
      expect(await taken(client.id, [first, next], at)).toEqual([true, true]);
      await revokeCompatibleRefresh(app, client.id, next.access, at);
      await revokeCompatibleRefresh(app, client.id, tokenHash(), at);
      expect(await works([first, next], at)).toEqual([true, true]);
      await revokeCompatibleRefresh(app, client.id, next.refresh, at);
      expect(await taken(client.id, [first, next], at)).toEqual([true, false]);
      expect(await works([first, next], at)).toEqual([true, true]);
      expect(await keptRefresh(next)).toMatchObject({ used_at: null, revoked_at: at });
      await revokeCompatibleRefresh(app, client.id, next.refresh, later(T0, 2));
      expect(await keptRefresh(next)).toMatchObject({ revoked_at: at });
    });

    it("has a hash of 32 bytes, once in the install, scopes as words, and keeps the times of its use and its revoke once they are set", async () => {
      const client = await aClient();
      const { pair: made } = await aLogin(client.id);
      for (const bad of [Buffer.alloc(0), Buffer.alloc(31, 7), Buffer.alloc(33, 7)]) {
        const code = await aCode(client.id);
        await expectError(redeemCompatibleCode(app, client.id, code, { ...somePair(), access: bad }, { at: T0 }), CHECK_VIOLATION, /compatible_access_tokens_token_hash_form/);
        await expectError(redeemCompatibleCode(app, client.id, code, { ...somePair(), refresh: bad }, { at: T0 }), CHECK_VIOLATION, /compatible_refresh_tokens_token_hash_form/);
      }
      const code = await aCode(client.id);
      await expectError(redeemCompatibleCode(app, client.id, code, { ...somePair(), access: made.access }, { at: T0 }), UNIQUE_VIOLATION, /compatible_access_tokens_token_hash_key/);
      await expectError(redeemCompatibleCode(app, client.id, code, { ...somePair(), refresh: made.refresh }, { at: T0 }), UNIQUE_VIOLATION, /compatible_refresh_tokens_token_hash_key/);
      await expectError(
        owner.query("INSERT INTO access.compatible_access_tokens (token_hash, consent_id, compatible_client_id, scopes, created_at, expires_at) SELECT $1, consent_id, compatible_client_id, '{}', created_at, expires_at FROM access.compatible_access_tokens WHERE token_hash = $2", [
          tokenHash(),
          made.access,
        ]),
        CHECK_VIOLATION,
        /compatible_access_tokens_scopes_form/,
      );
      await owner.query("UPDATE access.compatible_access_tokens SET revoked_at = $2 WHERE token_hash = $1", [made.access, T0]);
      await owner.query("UPDATE access.compatible_refresh_tokens SET used_at = $2, revoked_at = $2 WHERE token_hash = $1", [made.refresh, T0]);
      for (const [table, hash, field] of [
        ["access.compatible_access_tokens", made.access, "revoked_at"],
        ["access.compatible_refresh_tokens", made.refresh, "used_at"],
        ["access.compatible_refresh_tokens", made.refresh, "revoked_at"],
      ] as const) {
        for (const value of [later(T0, 3), null]) {
          await expectRefusal(owner.query(`UPDATE ${table} SET ${field} = $2 WHERE token_hash = $1`, [hash, value]), "immutable_field", { field, operation: "update" });
        }
      }
    });

    it.each(["repeatable read", "serializable"] as const)("is neither given nor used at %s, where a use would not see another's", async (isolation) => {
      const client = await aClient();
      const code = await aCode(client.id);
      const login = await aLogin((await aClient()).id);
      const uses: readonly (() => Promise<unknown>)[] = [
        () => redeemCompatibleCode(app, client.id, code, somePair(), { at: T0 }),
        () => reuseCompatibleCode(app, client.id, code, T0),
        () => redeemCompatibleRefresh(app, client.id, login.pair.refresh, somePair(), T0),
      ];
      for (const use of uses) {
        await expectRefusal(inTransaction(app, { channel: "compatible", isolation }, use), "read_committed_only", { isolation });
      }
    });
  });

  describe("a service account", () => {
    /** Gunnar, who activates in Beta. */
    let approver: CompatibleApprover;

    beforeAll(() => {
      approver = { company: beta.id, membership: gunnarInBeta, who: gunnar };
    });

    /** A client of Alfa's with its service account in Beta, and a login of it at T0: a consent, its code and the pair it gave. */
    async function aServiceLogin(
      wanted: NewCompatibleClient = {},
      request: NewCompatibleRequest = {},
    ): Promise<{ readonly client: CompatibleClientRow; readonly account: { readonly id: string; readonly number: number }; readonly by: CompatibleApprover; readonly login: CompatibleLogin }> {
      const client = await aClient(wanted);
      const id = await activateServiceAccount(app, client.id, approver);
      const [row] = await asMember<{ id: string; number: number }>(app, beta.id, gunnar, "SELECT id, number FROM access.service_accounts WHERE compatible_client_id = $1", [client.id]);
      if (row === undefined) {
        throw new Error("The activation made no service account.");
      }
      expect(id).toBe(row.id);
      const by = { ...approver, serviceAccount: row.id };
      return { client, account: row, by, login: await logInCompatible(app, client.id, by, { at: T0, ...request }) };
    }

    const works = async (access: Buffer, at: Date): Promise<boolean> => (await compatibleAccessOf(app, access, at)).length === 1;

    const revoke = (consent: string): Promise<unknown> =>
      asMember(app, beta.id, gunnar, "UPDATE access.compatible_consents SET revoked_at = pg_catalog.clock_timestamp() WHERE id = $1", [consent]);

    it("is made once for a client and a company, with one user number, and found from then on, only in the transaction's company", async () => {
      const client = await aClient();
      const id = await activateServiceAccount(app, client.id, approver);
      expect(id).toEqual(expect.any(String));
      const accounts = async (): Promise<Record<string, unknown>[]> =>
        (
          await owner.query<Record<string, unknown>>(
            "SELECT id, account_company_id, number, database_number FROM access.service_accounts WHERE compatible_client_id = $1 ORDER BY number",
            [client.id],
          )
        ).rows;
      const [made] = await accounts();
      expect(made).toEqual({ id, account_company_id: beta.id, number: expect.any(Number) as unknown, database_number: beta.row.database_number });
      // A second activation finds the same one and burns no user number.
      expect(await activateServiceAccount(app, client.id, approver)).toBe(id);
      const next = await activateServiceAccount(app, client.id, { company: alfa.id, membership: alfa.membership, who: alfa.asOwner });
      expect(next).not.toBe(id);
      expect(await accounts()).toEqual([made, { id: next, account_company_id: alfa.id, number: Number(made?.["number"]) + 1, database_number: alfa.row.database_number }]);
      // With no company there is none to make it in.
      await expectError(anonymously(app, "SELECT access.activate_service_account($1)", [client.id]), INSUFFICIENT_PRIVILEGE);
    });

    it("is neither made nor found for a client that is unknown, deleted or allows none, and an account that is there stays", async () => {
      expect(await activateServiceAccount(app, randomUUID(), approver)).toBeNull();
      const never = await aClient({ serviceAccountsAllowed: false });
      expect(await activateServiceAccount(app, never.id, approver)).toBeNull();
      const deleted = await aClient();
      await deleteClient(deleted.id);
      expect(await activateServiceAccount(app, deleted.id, approver)).toBeNull();
      expect((await owner.query("SELECT FROM access.service_accounts WHERE compatible_client_id = ANY ($1)", [[never.id, deleted.id]])).rowCount).toBe(0);
      const { client, login } = await aServiceLogin();
      await changeClient(client.id, "service_accounts_allowed = $2", false);
      expect(await activateServiceAccount(app, client.id, approver)).toBeNull();
      // The setting decides new activations alone: the account and its tokens go on.
      expect(await works(login.pair.access, later(T0, 1))).toBe(true);
      expect(await serviceAccountConsentOf(app, client.id, beta.row.database_number)).toHaveLength(1);
    });

    it("of two activations at once is made by one, and the other waits for the client's row and finds it", async () => {
      const client = await aClient();
      const [first, second] = pair();
      const pid = await backendPid(second);
      const settings = { company: beta.id, ...gunnar, channel: "rest" } as const;
      const activate = async (connection: Client): Promise<string | null | undefined> =>
        (await connection.query<{ id: string | null }>("SELECT access.activate_service_account($1) AS id", [client.id])).rows[0]?.id;
      await begin(first, settings);
      await begin(second, settings);
      try {
        const id = await activate(first);
        const waited = activate(second);
        await untilWaitingForLock(app, pid);
        await first.query("COMMIT");
        expect(await waited).toBe(id);
        await second.query("COMMIT");
      } finally {
        await first.query("ROLLBACK");
        await second.query("ROLLBACK");
      }
      expect((await owner.query("SELECT FROM access.service_accounts WHERE compatible_client_id = $1", [client.id])).rowCount).toBe(1);
      await expectRefusal(
        inTransaction(app, { ...settings, isolation: "serializable" }, () => activate(app)),
        "read_committed_only",
        { isolation: "serializable" },
      );
    });

    it("gives its own number and its company's with its code, its refresh token and its access token, and nothing of the person who approved it", async () => {
      const client = await aClient({ name: "Lönesystemet", scopes: ["bookkeeping", "salary"] });
      const serviceAccount = await activateServiceAccount(app, client.id, approver);
      const number = (await owner.query<{ number: number }>("SELECT number FROM access.service_accounts WHERE id = $1", [serviceAccount])).rows[0]?.number;
      const by = { ...approver, serviceAccount: serviceAccount ?? "" };
      const { code, consent } = await approveCompatible(app, client.id, by, { at: T0, scopes: ["salary", "bookkeeping"] });
      const grant = {
        kind: "serviceAccount",
        identity_id: null,
        user_number: number,
        consent_company_id: beta.id,
        membership_id: null,
        database_number: beta.row.database_number,
        scopes: ["salary", "bookkeeping"],
      };
      expect(await compatibleCodeGrant(app, client.id, code, T0)).toEqual([{ ...grant, used: false, challenged: false }]);
      expect(await compatibleCodeGrant(app, (await aClient()).id, code, T0)).toEqual([]);
      const [first, second] = [somePair(), somePair()];
      expect(await redeemCompatibleCode(app, client.id, code, first, { at: T0 })).toBe("issued");
      expect(await compatibleRefreshGrant(app, client.id, first.refresh, later(T0, 1))).toEqual([grant]);
      expect(await redeemCompatibleRefresh(app, client.id, first.refresh, second, later(T0, 1))).toBe(true);
      for (const given of [first, second]) {
        expect(await compatibleAccessOf(app, given.access, later(T0, 2))).toEqual([
          {
            token_id: expect.any(String) as unknown,
            kind: "serviceAccount",
            identity_id: null,
            status: null,
            consent_id: consent,
            consent_company_id: beta.id,
            membership_id: null,
            service_account_id: serviceAccount,
            account_number: number,
            database_number: beta.row.database_number,
            compatible_client_id: client.id,
            client_id: client.client_id,
            client_name: "Lönesystemet",
            scopes: ["salary", "bookkeeping"],
            language: null,
          },
        ]);
      }
      // Its code that comes back stops its grant, as a person's does.
      expect(await compatibleCodeGrant(app, client.id, code, later(T0, 2))).toMatchObject([{ kind: "serviceAccount", used: true }]);
      await reuseCompatibleCode(app, client.id, code, later(T0, 2));
      expect([await works(first.access, later(T0, 2)), await works(second.access, later(T0, 2))]).toEqual([false, false]);
      expect(await redeemCompatibleRefresh(app, client.id, second.refresh, somePair(), later(T0, 2))).toBe(false);
    });

    it("has its live consent found by its client and its company's number, and by no other client, number or company", async () => {
      const { client, account, login } = await aServiceLogin({ scopes: ["bookkeeping", "salary"] }, { scopes: ["salary", "bookkeeping"] });
      const found = { consent_id: login.consent, user_number: account.number, scopes: ["salary", "bookkeeping"] };
      const number = beta.row.database_number;
      expect(await serviceAccountConsentOf(app, client.id, number)).toEqual([found]);
      expect(await serviceAccountConsentOf(app, client.id, alfa.row.database_number)).toEqual([]);
      expect(await serviceAccountConsentOf(app, client.id, 2_147_483_647)).toEqual([]);
      const other = await aServiceLogin();
      expect(await serviceAccountConsentOf(app, other.client.id, number)).toEqual([{ consent_id: other.login.consent, user_number: other.account.number, scopes: ["bookkeeping"] }]);
      // A client that a person alone uses in the company has none there.
      const persons = await aClient();
      await logInCompatible(app, persons.id, approver, { at: T0 });
      expect(await serviceAccountConsentOf(app, persons.id, number)).toEqual([]);
      // The company of the transaction changes nothing: the token step has none.
      expect(await asMember(app, alfa.id, alfa.asOwner, "SELECT consent_id FROM access.compatible_service_account_consent($1, $2)", [client.id, number])).toEqual([{ consent_id: login.consent }]);
      // A second activation keeps the account and its number, and gives the new consent.
      const second = await approveCompatible(app, client.id, { ...approver, serviceAccount: account.id }, { at: T0, scopes: ["bookkeeping"] });
      expect(await serviceAccountConsentOf(app, client.id, number)).toEqual([{ consent_id: second.consent, user_number: account.number, scopes: ["bookkeeping"] }]);
      await revoke(second.consent);
      expect(await serviceAccountConsentOf(app, client.id, number)).toEqual([]);
      await deleteClient(other.client.id);
      expect(await serviceAccountConsentOf(app, other.client.id, number)).toEqual([]);
    });

    it("gives a token of its client's own credentials, of no code and with no refresh token, with the scopes asked in the given order, for its live consent alone", async () => {
      const { client, account, login } = await aServiceLogin({ scopes: ["bookkeeping", "salary"] }, { scopes: ["salary", "bookkeeping"] });
      const refreshTokens = async (): Promise<number | null> => (await owner.query("SELECT FROM access.compatible_refresh_tokens WHERE compatible_client_id = $1", [client.id])).rowCount;
      const before = await refreshTokens();
      const access = tokenHash();
      expect(await issueServiceAccountToken(app, client.id, login.consent, ["salary"], access, T0)).toBe(true);
      expect((await owner.query("SELECT * FROM access.compatible_access_tokens WHERE token_hash = $1", [access])).rows).toEqual([
        {
          id: expect.any(String) as unknown,
          token_hash: access,
          consent_id: login.consent,
          compatible_client_id: client.id,
          grant_id: null,
          scopes: ["salary"],
          created_at: T0,
          expires_at: later(T0, 60),
          revoked_at: null,
        },
      ]);
      expect(await refreshTokens()).toBe(before);
      expect(await compatibleAccessOf(app, access, later(T0, 1))).toMatchObject([{ kind: "serviceAccount", service_account_id: account.id, consent_id: login.consent, scopes: ["salary"], identity_id: null }]);
      expect(await works(access, later(T0, 60))).toBe(false);
      // The code that comes back stops its own grant, not this token.
      await reuseCompatibleCode(app, client.id, login.code, later(T0, 1));
      expect([await works(login.pair.access, later(T0, 1)), await works(access, later(T0, 1))]).toEqual([false, true]);

      // Another client's, a scope that the consent lacks, a person's consent, an unknown one, and a revoked one give nothing.
      const given = async (byClient: string, consent: string, scopes: readonly string[]): Promise<boolean> => {
        const hash = tokenHash();
        const issued = await issueServiceAccountToken(app, byClient, consent, scopes, hash, T0);
        expect((await owner.query("SELECT FROM access.compatible_access_tokens WHERE token_hash = $1", [hash])).rowCount).toBe(issued ? 1 : 0);
        return issued;
      };
      const persons = await logInCompatible(app, client.id, approver, { at: T0 });
      expect(await given((await aServiceLogin()).client.id, login.consent, ["salary"])).toBe(false);
      expect(await given(client.id, login.consent, ["salary", "invoice"])).toBe(false);
      expect(await given(client.id, persons.consent, ["bookkeeping"])).toBe(false);
      expect(await given(client.id, randomUUID(), ["bookkeeping"])).toBe(false);
      expect(await given(client.id, login.consent, ["salary", "bookkeeping"])).toBe(true);
      // A second activation keeps the old consent's token to its end, and only its own consent gives a new one.
      const second = await approveCompatible(app, client.id, { ...approver, serviceAccount: account.id }, { at: T0 });
      expect(await works(access, later(T0, 2))).toBe(true);
      expect(await given(client.id, login.consent, ["salary"])).toBe(false);
      expect(await given(client.id, second.consent, ["bookkeeping"])).toBe(true);
      await revoke(second.consent);
      expect(await works(access, later(T0, 2))).toBe(false);
      expect(await given(client.id, second.consent, ["bookkeeping"])).toBe(false);
      // The person's own consent of the same client goes on.
      expect(await works(persons.pair.access, later(T0, 2))).toBe(true);
      const gone = await aServiceLogin();
      await deleteClient(gone.client.id);
      expect(await given(gone.client.id, gone.login.consent, ["bookkeeping"])).toBe(false);
    });

    it("lives on when the person who activated it is removed and deletes the login", async () => {
      const leaver = await addIdentity(owner, { name: "Hedda Sjö" });
      const inBeta = await addMembership(app, owner, beta, { user: leaver });
      const by = { company: beta.id, membership: inBeta, who: { actor: leaver, kind: "user" } } as const;
      const client = await aClient();
      const serviceAccount = (await activateServiceAccount(app, client.id, by)) ?? "";
      const login = await logInCompatible(app, client.id, { ...by, serviceAccount }, { at: T0 });
      const own = tokenHash();
      expect(await issueServiceAccountToken(app, client.id, login.consent, ["bookkeeping"], own, T0)).toBe(true);
      await changeMembership(app, beta, inBeta, "status = 'removed'");
      await deleteIdentity(app, leaver);
      const at = later(T0, 1);
      expect([await works(login.pair.access, at), await works(own, at)]).toEqual([true, true]);
      const next = somePair();
      expect(await redeemCompatibleRefresh(app, client.id, login.pair.refresh, next, at)).toBe(true);
      expect(await works(next.access, at)).toBe(true);
      expect(await serviceAccountConsentOf(app, client.id, beta.row.database_number)).toHaveLength(1);
      // Another administrator activates it again: the same account, and the old access tokens live on (D24).
      const again = await approveCompatible(app, client.id, { ...approver, serviceAccount }, { at: T0 });
      expect([await works(login.pair.access, at), await works(own, at)]).toEqual([true, true]);
      expect(await redeemCompatibleRefresh(app, client.id, next.refresh, somePair(), at)).toBe(false);
      await revoke(again.consent);
      expect([await works(login.pair.access, at), await works(own, at)]).toEqual([false, false]);
    });
  });
});
