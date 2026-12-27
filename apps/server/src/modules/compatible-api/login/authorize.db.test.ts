// SPDX-License-Identifier: AGPL-3.0-only

// The authorization step of the compatible API, GET /oauth-v1/auth (slice
// 2e, Authorization; plan 2.13, D20, D22, D35, D53; P8's, L13's and L19's
// halves; L6). A program sends a person's browser there, for a person's
// login or, with account_type=service, for the company's service account of
// a client that allows them. A good request is kept for 10 minutes, bound
// to a new login cookie, and the browser goes to the web app's page. A
// faulty one gets a fixed text in the browser, which
// repeats nothing of the request, and the browser goes nowhere, since anyone
// who registers a client could otherwise make the install's own link send a
// browser to any address (RFC 9700, 4.11.2). A state of any length and in
// any letters is kept as it came; every other parameter comes once. A code
// sent here, and any POST, gets a bare 403. Each address has 2c's limit, no
// page of another site may read an answer, and no cache keeps one. The
// company and the programs are made up.

import { CLIENT_SCOPES } from "@nortfox/contract";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, appPoolHolding, untilAtGate, type AppPool, type ProblemBody } from "../../../../test/api.ts";
import { PROGRAM_REDIRECT_URI, makeClient, someCompatibleClientId, type MadeClient } from "../../../../test/clients.ts";
import { AUTHORIZATION_PATH, compatibleQuery, compatibleRequestOf, getAuthorizationStep, openedStepOf } from "../../../../test/compatible-login.ts";
import { freshDatabase, type TestDatabase } from "../../../../test/database.ts";
import { challengeOf, expectNoTokensButIssuedFromSignInApps, someVerifier } from "../../../../test/oauth.ts";
import { MINUTE, TEST_ORIGIN, expectNoSecretsAtRestFromSignInApps, signInApp, testClock, writeAs, type SignInApp } from "../../../../test/sign-in.ts";
import { apiCompany, type ApiCompany } from "../../../../test/users.ts";
import { tokenHash } from "../../../auth/tokens.ts";

/** The fixed texts, byte for byte. The first five are the established ones; the rest are NortFox's own. */
const TEXT = {
  unknownClient: "Invalid client: The client id supplied is invalid",
  implicitGrant: "implicit grant type not supported",
  noState: "The state parameter is required",
  unknownScope: "An unsupported scope was requested",
  noServiceAccount: "Client does not allow service account",
  repeated: "A parameter is given more than once: only state may be.",
  noResponseType: "response_type is required, and is code.",
  otherResponseType: "response_type must be code.",
  stateNoText: "state must be text in UTF-8, without U+0000.",
  noScope: "scope is required: the names of the scopes, separated by spaces.",
  otherAccessType: "access_type must be offline, or be left out.",
  otherAccountType: "account_type must be service, or be left out.",
  noMethod: "code_challenge_method is required, and is S256.",
  noChallenge: "code_challenge is required: PKCE with the method S256.",
  badChallenge: "code_challenge must be BASE64URL(SHA256(code_verifier)) without padding: 43 characters.",
} as const;

/** The answer to a redirect URI that differs, byte for byte as the established one. */
const REDIRECT_URI_MISMATCH = String.raw`{"error":"redirect_uri_mismatch","error_description":"The redirect URI provided is missing or does not match","error_uri":"http:\/\/tools.ietf.org\/html\/rfc6749#section-3.1.2"}`;

/** A stored request, as the superuser reads it. */
interface StoredRequest {
  readonly client_id: string;
  readonly redirect_uri: string;
  readonly redirect_uri_sent: boolean;
  readonly scopes: string[];
  readonly state: string;
  readonly code_challenge: string | null;
  readonly account_type: string | null;
  readonly binding: string;
  readonly minutes: string;
  readonly made: string;
}

/** A made-up challenge with its method, as a query's parameters. */
function someChallenge(): Readonly<Record<string, string>> {
  return { code_challenge: challengeOf(someVerifier()), code_challenge_method: "S256" };
}

describe("the authorization step of the compatible API", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let alfa: ApiCompany;
  /** A program that sends no challenge, one that must, one whose redirect URI has a port, and one that allows no service accounts. The others allow them. */
  let program: MadeClient;
  let strict: MadeClient;
  let local: MadeClient;
  let personal: MadeClient;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    server = signInApp(pool.database, { clock: testClock(), mail: "none" });
    alfa = await apiCompany(server, { app, owner }, "Testbolaget Alfa AB");
    program = await makeClient(server, alfa.session);
    strict = await makeClient(server, alfa.session, { name: "Lönesystemet", pkceRequired: true });
    local = await makeClient(server, alfa.session, { name: "Kassasystemet", redirectUri: "http://localhost:4711/callback" });
    personal = await makeClient(server, alfa.session, { name: "Programmet utan servicekonto", serviceAccountsAllowed: false });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** How many requests the install holds. */
  async function requestCount(): Promise<number> {
    const found = await superuser.query<{ count: number }>("SELECT count(*)::integer AS count FROM access.compatible_requests");
    return found.rows[0]?.count ?? 0;
  }

  /** The stored request of an id, by its hash. */
  async function storedOf(request: string): Promise<StoredRequest | undefined> {
    const found = await superuser.query<StoredRequest>(
      `SELECT c.client_id, r.redirect_uri, r.redirect_uri_sent, r.scopes, r.state, r.code_challenge, r.account_type,
         pg_catalog.encode(r.binding_hash, 'hex') AS binding, (extract(epoch FROM r.expires_at - r.created_at) / 60)::integer::text AS minutes,
         pg_catalog.to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS made
       FROM access.compatible_requests AS r JOIN access.compatible_clients AS c ON c.id = r.compatible_client_id
       WHERE r.token_hash = $1`,
      [tokenHash(request)],
    );
    return found.rows[0];
  }

  /** Expects a refusal: 400 with exactly `body`, in the browser, which goes nowhere and gets no cookie, and nothing stored. Gives the answer. */
  async function expectRefused(query: string, body: string, contentType = "text/plain; charset=utf-8"): Promise<Response> {
    const before = await requestCount();
    const response = await getAuthorizationStep(server, query);
    expect(await response.text()).toBe(body);
    expect(response.status).toBe(400);
    expect(response.headers.get("content-type")).toBe(contentType);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(await requestCount()).toBe(before);
    return response;
  }

  /** Expects a good request, and gives it as it is stored. */
  async function expectOpened(query: string): Promise<StoredRequest> {
    const opened = openedStepOf(await getAuthorizationStep(server, query));
    const stored = await storedOf(opened.request);
    if (stored === undefined) {
      throw new Error("The step stored no request.");
    }
    return stored;
  }

  describe("a good request", () => {
    it("is kept for 10 minutes, bound to a new login cookie, and the browser goes to the web app's page", async () => {
      const response = await getAuthorizationStep(server, compatibleQuery(program.clientId, { redirect_uri: PROGRAM_REDIRECT_URI }));
      expect(response.status).toBe(303);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
      expect(await response.clone().text()).toBe("");
      const { request, binding } = openedStepOf(response);
      expect(response.headers.get("location")).toBe(`${TEST_ORIGIN}/oauth/authorize?request=${request}`);
      expect(await storedOf(request)).toEqual({
        client_id: program.clientId,
        redirect_uri: PROGRAM_REDIRECT_URI,
        redirect_uri_sent: true,
        scopes: ["bookkeeping", "companyinformation"],
        state: "made-up-state",
        code_challenge: null,
        account_type: null,
        binding: tokenHash(binding).toString("hex"),
        minutes: "10",
        made: server.clock.now().toISOString(),
      });
    });

    it("without a redirect URI, or with an empty one, holds the client's registered one, and that none was sent", async () => {
      for (const extra of [{}, { redirect_uri: "" }]) {
        expect(await expectOpened(compatibleQuery(program.clientId, extra))).toMatchObject({ redirect_uri: PROGRAM_REDIRECT_URI, redirect_uri_sent: false });
      }
    });

    it("needs no access_type", async () => {
      expect(await expectOpened(compatibleQuery(program.clientId, { access_type: undefined }))).toMatchObject({ client_id: program.clientId });
    });

    it("keeps the scopes in the order asked, each once", async () => {
      const wide = await makeClient(server, alfa.session, { name: "Tidsystemet", scopes: [...CLIENT_SCOPES] });
      const { scopes } = await expectOpened(compatibleQuery(wide.clientId, { scope: " salary bookkeeping  profile salary" }));
      expect(scopes).toEqual(["salary", "bookkeeping", "profile"]);
      expect((await expectOpened(compatibleQuery(wide.clientId, { scope: [...CLIENT_SCOPES].reverse().join(" ") }))).scopes).toEqual([...CLIENT_SCOPES].reverse());
    });

    it("for the client's service account keeps that it is one, and any other keeps none", async () => {
      expect([program.serviceAccountsAllowed, strict.serviceAccountsAllowed]).toEqual([true, true]);
      expect((await expectOpened(compatibleQuery(program.clientId, { account_type: "service" }))).account_type).toBe("service");
      expect(await expectOpened(compatibleQuery(strict.clientId, { account_type: "service", access_type: undefined, ...someChallenge() }))).toMatchObject({
        client_id: strict.clientId,
        account_type: "service",
        scopes: ["bookkeeping", "companyinformation"],
      });
      for (const extra of [{}, { account_type: "" }]) {
        expect((await expectOpened(compatibleQuery(program.clientId, extra))).account_type).toBeNull();
      }
    });

    it("keeps its challenge, from a client that requires PKCE and from one that does not", async () => {
      for (const { clientId } of [strict, program]) {
        const challenge = challengeOf(someVerifier());
        expect(await expectOpened(compatibleQuery(clientId, { code_challenge: challenge, code_challenge_method: "S256" }))).toMatchObject({ code_challenge: challenge });
      }
    });

    it("gets its own request and its own login cookie, also when the same one comes twice", async () => {
      const query = compatibleQuery(program.clientId);
      const first = openedStepOf(await getAuthorizationStep(server, query));
      const second = openedStepOf(await getAuthorizationStep(server, query));
      expect(second.request).not.toBe(first.request);
      expect(second.binding).not.toBe(first.binding);
    });

    it("lives for the browser that holds its login cookie, until its 10 minutes end", async () => {
      const { request, binding } = openedStepOf(await getAuthorizationStep(server, compatibleQuery(program.clientId)));
      const other = openedStepOf(await getAuthorizationStep(server, compatibleQuery(program.clientId)));
      const live = async (cookie: string): Promise<number> =>
        (await compatibleRequestOf(app, { hash: tokenHash(request), binding: tokenHash(cookie) }, server.clock.now())).length;
      expect(await live(binding)).toBe(1);
      expect(await live(other.binding)).toBe(0);
      server.clock.advance(10 * MINUTE);
      expect(await live(binding)).toBe(0);
    });

    it("may carry a parameter that the step does not know, as OAuth asks (RFC 6749, 3.1)", async () => {
      expect(await expectOpened(compatibleQuery(program.clientId, { prompt: "consent", Scope: "salary", utm_source: "" }))).toMatchObject({ scopes: ["bookkeeping", "companyinformation"] });
    });
  });

  describe("the state (D22)", () => {
    it.each([
      ["1001 characters", "s".repeat(1001)],
      ["10,000 characters", "0123456789".repeat(1000)],
      ["letters outside ASCII", "Räksmörgås på ön \u{1F98A}"],
      ["the characters that a query is made of", "a=1&b=2+3 4%35#6?7/;,"],
      ["a line feed, a tab and a quotation mark", "a\nb\tc\"d'e<f>"],
      ["spaces alone", "  "],
      ["a byte order mark first", "\uFEFFa"],
      ["the character that stands for a fault, U+FFFD", "a\uFFFDb"],
    ])("of %s is kept as it came", async (_name, state) => {
      expect((await expectOpened(compatibleQuery(program.clientId, { state }))).state).toBe(state);
    });

    it("reads + as a space, as a form does", async () => {
      expect((await expectOpened(`${compatibleQuery(program.clientId, { state: undefined })}&state=a+b%2Bc`)).state).toBe("a b+c");
    });

    it("sent twice counts with its last value, whatever the first one is", async () => {
      const without = compatibleQuery(program.clientId, { state: undefined });
      for (const first of ["first", "", "%FF", "%00"]) {
        expect((await expectOpened(`state=${first}&${without}&state=last`)).state).toBe("last");
      }
    });

    it.each([
      ["none at all", ""],
      ["an empty one", "&state="],
      ["an empty one after another", "&state=first&state="],
    ])("is required: %s gets the fixed text", async (_name, given) => {
      await expectRefused(`${compatibleQuery(program.clientId, { state: undefined })}${given}`, TEXT.noState);
    });

    it.each([
      ["U+0000", "a%00b"],
      ["a byte that is not UTF-8", "a%FFb"],
      ["a letter in Latin-1", "sm%F6rg%E5s"],
      ["U+0000 after another value", "first&state=%00"],
    ])("with %s gets a fixed text of its own", async (_name, value) => {
      await expectRefused(`${compatibleQuery(program.clientId, { state: undefined })}&state=${value}`, TEXT.stateNoText);
    });
  });

  describe("a faulty request gets its fixed text in the browser, which goes nowhere", () => {
    it.each([
      ["no client_id", { client_id: undefined }],
      ["an empty client_id", { client_id: "" }],
      ["a client_id in its form that names no client", { client_id: "nfg_AAAAAAAA" }],
      ["a client_id that has another form", { client_id: "Testprogrammet" }],
      ["a client_id with a line feed after it", { client_id: "nfg_AAAAAAAA\n" }],
      ["a client_id with U+0000", { client_id: "nfg_AAAAAAA\u0000" }],
      ["an MCP client's id", { client_id: "nfk_AAAAAAAAAAAAAAAAAAAAAA" }],
    ])("%s", async (_name, extra) => {
      await expectRefused(compatibleQuery(someCompatibleClientId(), extra), TEXT.unknownClient);
    });

    it("a client_id in other letters than the client's", async () => {
      const swapped = program.clientId.replace(/[A-Za-z]/g, (letter) => (letter === letter.toLowerCase() ? letter.toUpperCase() : letter.toLowerCase()));
      await expectRefused(compatibleQuery(swapped), TEXT.unknownClient);
      await expectRefused(compatibleQuery(`nfg_${swapped.slice(4)}`), TEXT.unknownClient);
    });

    it("a deleted client's id", async () => {
      const gone = await makeClient(server, alfa.session, { name: "Det gamla programmet" });
      await expectOpened(compatibleQuery(gone.clientId));
      const deleted = await writeAs(server, alfa.session, "DELETE", `/v1/clients/${gone.clientId}`, undefined);
      expect(deleted.status).toBe(204);
      await expectRefused(compatibleQuery(gone.clientId), TEXT.unknownClient);
    });

    it.each([
      ["in its path", "https://program.example.com/other"],
      ["in that it only begins as it", `${PROGRAM_REDIRECT_URI}/more`],
      ["in a query", `${PROGRAM_REDIRECT_URI}?x=1`],
      ["in a port", "https://program.example.com:444/callback"],
      ["in the port that https has anyway", "https://program.example.com:443/callback"],
      ["in its host", "https://program.example.org/callback"],
      ["in its letters", PROGRAM_REDIRECT_URI.toUpperCase()],
      ["in a space after it", `${PROGRAM_REDIRECT_URI} `],
    ])("a redirect URI that differs from the registered one %s", async (_name, redirectUri) => {
      await expectRefused(compatibleQuery(program.clientId, { redirect_uri: redirectUri }), REDIRECT_URI_MISMATCH, "application/json");
    });

    it("a loopback redirect URI that differs only in its port, and one that is no text", async () => {
      expect(await expectOpened(compatibleQuery(local.clientId, { redirect_uri: "http://localhost:4711/callback" }))).toMatchObject({ redirect_uri_sent: true });
      await expectRefused(compatibleQuery(local.clientId, { redirect_uri: "http://localhost:4712/callback" }), REDIRECT_URI_MISMATCH, "application/json");
      await expectRefused(`${compatibleQuery(local.clientId)}&redirect_uri=http://localhost:4711/callback%FF`, REDIRECT_URI_MISMATCH, "application/json");
    });

    it("the redirect URI that the client had before it was changed", async () => {
      const moved = await makeClient(server, alfa.session, { name: "Det flyttade programmet" });
      const changed = await writeAs(server, alfa.session, "PATCH", `/v1/clients/${moved.clientId}`, { redirectUri: "https://program.example.com/new" });
      expect(changed.status).toBe(200);
      await expectRefused(compatibleQuery(moved.clientId, { redirect_uri: PROGRAM_REDIRECT_URI }), REDIRECT_URI_MISMATCH, "application/json");
      expect(await expectOpened(compatibleQuery(moved.clientId))).toMatchObject({ redirect_uri: "https://program.example.com/new" });
    });

    it.each([
      ["deleted", "DELETE", undefined, 204, {}],
      ["given another redirect URI", "PATCH", { redirectUri: "https://program.example.com/new" }, 200, {}],
      ["registered for fewer scopes", "PATCH", { scopes: ["companyinformation"] }, 200, {}],
      ["made to require PKCE", "PATCH", { pkceRequired: true }, 200, {}],
      ["made to allow no service accounts, by a request for one,", "PATCH", { serviceAccountsAllowed: false }, 200, { account_type: "service" }],
    ] as const)("the id of a client that is %s while its request opens, as one that names no client", async (_name, method, body, status, asked) => {
      const racing = await makeClient(server, alfa.session, { name: "Programmet i kapplöpningen" });
      const held = appPoolHolding(db, 2, /access\.open_compatible_request/);
      const racer = signInApp(held.database, { clock: testClock(server.clock.now()), mail: "none" });
      try {
        const before = await requestCount();
        const answer = getAuthorizationStep(racer, compatibleQuery(racing.clientId, { redirect_uri: PROGRAM_REDIRECT_URI, ...asked }));
        await untilAtGate(held.gate, answer);
        expect((await writeAs(server, alfa.session, method, `/v1/clients/${racing.clientId}`, body)).status).toBe(status);
        held.gate.open();
        const response = await answer;
        expect(await response.text()).toBe(TEXT.unknownClient);
        expect(response.status).toBe(400);
        expect(response.headers.get("location")).toBeNull();
        expect(response.headers.get("set-cookie")).toBeNull();
        expect(await requestCount()).toBe(before);
      } finally {
        await held.pool.end();
      }
    });

    it.each([
      ["no response_type", { response_type: undefined }, TEXT.noResponseType],
      ["an empty response_type", { response_type: "" }, TEXT.noResponseType],
      ["response_type=token", { response_type: "token" }, TEXT.implicitGrant],
      ["another response_type", { response_type: "code token" }, TEXT.otherResponseType],
      ["response_type in other letters", { response_type: "Code" }, TEXT.otherResponseType],
      ["no scope", { scope: undefined }, TEXT.noScope],
      ["an empty scope", { scope: "" }, TEXT.noScope],
      ["a scope of spaces alone", { scope: "  " }, TEXT.noScope],
      ["a scope that is not registered for the client", { scope: "bookkeeping salary" }, TEXT.unknownScope],
      ["a scope that no client has", { scope: "bookkeeping everything" }, TEXT.unknownScope],
      ["a scope of the MCP login alone", { scope: "users" }, TEXT.unknownScope],
      ["a scope in other letters", { scope: "Bookkeeping" }, TEXT.unknownScope],
      ["scopes separated by a comma", { scope: "bookkeeping,companyinformation" }, TEXT.unknownScope],
      ["another access_type", { access_type: "online" }, TEXT.otherAccessType],
      ["another account_type", { account_type: "user" }, TEXT.otherAccountType],
      ["account_type in other letters", { account_type: "Service" }, TEXT.otherAccountType],
      ["the method plain", { code_challenge: challengeOf(someVerifier()), code_challenge_method: "plain" }, TEXT.noMethod],
      ["the method s256 in small letters", { code_challenge: challengeOf(someVerifier()), code_challenge_method: "s256" }, TEXT.noMethod],
      ["a challenge with no method", { code_challenge: challengeOf(someVerifier()) }, TEXT.noMethod],
      ["a challenge with an empty method", { code_challenge: challengeOf(someVerifier()), code_challenge_method: "" }, TEXT.noMethod],
      ["a method with no challenge", { code_challenge_method: "S256" }, TEXT.noChallenge],
      ["a method with an empty challenge", { code_challenge: "", code_challenge_method: "S256" }, TEXT.noChallenge],
      ["a challenge of 42 characters", { code_challenge: challengeOf(someVerifier()).slice(1), code_challenge_method: "S256" }, TEXT.badChallenge],
      ["a challenge with padding", { code_challenge: `${challengeOf(someVerifier())}=`, code_challenge_method: "S256" }, TEXT.badChallenge],
      ["a challenge with a line feed after it", { code_challenge: `${challengeOf(someVerifier())}\n`, code_challenge_method: "S256" }, TEXT.badChallenge],
    ])("%s", async (_name, extra, text) => {
      await expectRefused(compatibleQuery(program.clientId, extra), text);
    });

    it("a value that is no text in any parameter but state, as a value that is wrong", async () => {
      const challenge = challengeOf(someVerifier());
      for (const [name, others, text] of [
        ["client_id", {}, TEXT.unknownClient],
        ["response_type", {}, TEXT.otherResponseType],
        ["scope", {}, TEXT.unknownScope],
        ["access_type", {}, TEXT.otherAccessType],
        ["account_type", {}, TEXT.otherAccountType],
        ["code_challenge", { code_challenge_method: "S256" }, TEXT.badChallenge],
        ["code_challenge_method", { code_challenge: challenge }, TEXT.noMethod],
      ] as const) {
        await expectRefused(`${compatibleQuery(program.clientId, { ...others, [name]: undefined })}&${name}=a%FF`, text);
      }
    });

    it("no challenge, or one with no method or the method plain, from a client that requires PKCE", async () => {
      await expectRefused(compatibleQuery(strict.clientId), TEXT.noChallenge);
      await expectRefused(compatibleQuery(strict.clientId, { code_challenge: challengeOf(someVerifier()) }), TEXT.noMethod);
      await expectRefused(compatibleQuery(strict.clientId, { code_challenge: challengeOf(someVerifier()), code_challenge_method: "plain" }), TEXT.noMethod);
    });

    // D53, narrowed: only such a client's.
    it("account_type=service from a client that does not allow service accounts, also one that allowed them before", async () => {
      await expectRefused(compatibleQuery(personal.clientId, { account_type: "service" }), TEXT.noServiceAccount);
      expect((await expectOpened(compatibleQuery(personal.clientId))).account_type).toBeNull();
      const changed = await makeClient(server, alfa.session, { name: "Det ändrade programmet" });
      await expectOpened(compatibleQuery(changed.clientId, { account_type: "service" }));
      expect((await writeAs(server, alfa.session, "PATCH", `/v1/clients/${changed.clientId}`, { serviceAccountsAllowed: false })).status).toBe(200);
      await expectRefused(compatibleQuery(changed.clientId, { account_type: "service" }), TEXT.noServiceAccount);
    });

    it("any parameter but state sent twice: with the same value, with an empty one, and with its name written in another way", async () => {
      const every = compatibleQuery(program.clientId, {
        redirect_uri: PROGRAM_REDIRECT_URI,
        code_challenge: challengeOf(someVerifier()),
        code_challenge_method: "S256",
      });
      await expectOpened(every);
      for (const name of ["client_id", "redirect_uri", "response_type", "scope", "access_type", "code_challenge", "code_challenge_method"]) {
        const value = encodeURIComponent(new URLSearchParams(every).get(name) ?? "");
        const escaped = `%${name.charCodeAt(0).toString(16)}${name.slice(1)}`;
        for (const again of [`${name}=${value}`, `${name}=`, name, `${escaped}=${value}`]) {
          await expectRefused(`${every}&${again}`, TEXT.repeated);
        }
      }
      await expectRefused(`${every}&account_type=&account_type=`, TEXT.repeated);
      await expectRefused(`${every}&prompt=a&prompt=b`, TEXT.repeated);
    });

    it("the first fault in the step's order, when there are more", async () => {
      const faults: [Readonly<Record<string, string | undefined>>, string, string?][] = [
        [{ client_id: "nfg_AAAAAAAA" }, TEXT.unknownClient],
        [{ redirect_uri: "https://program.example.com/other" }, REDIRECT_URI_MISMATCH, "application/json"],
        [{ response_type: "token" }, TEXT.implicitGrant],
        [{ state: undefined }, TEXT.noState],
        [{ scope: "everything" }, TEXT.unknownScope],
        [{ access_type: "online" }, TEXT.otherAccessType],
        [{ account_type: "service" }, TEXT.noServiceAccount],
        [{ code_challenge: "x" }, TEXT.noMethod],
      ];
      for (const [index, [, text, contentType]] of faults.entries()) {
        const extra = Object.assign({}, ...faults.slice(index).map(([fault]) => fault)) as Readonly<Record<string, string | undefined>>;
        await expectRefused(compatibleQuery(personal.clientId, extra), text, contentType);
      }
    });
  });

  it("repeats nothing of a request in any answer: neither markup nor a word of it", async () => {
    const marker = "omtagning7431";
    const value = `<script>${marker}</script>`;
    const names = ["client_id", "redirect_uri", "response_type", "state", "scope", "access_type", "account_type", "code_challenge", "code_challenge_method", "prompt", value];
    for (const name of names) {
      for (const query of [
        compatibleQuery(program.clientId, { [name]: value }),
        compatibleQuery(program.clientId, { [name]: value, response_type: value }),
        `${compatibleQuery(program.clientId, { [name]: value })}&${encodeURIComponent(name)}=${encodeURIComponent(value)}`,
        `${compatibleQuery(program.clientId, { [name]: value })}&code=${encodeURIComponent(value)}`,
      ]) {
        const response = await getAuthorizationStep(server, query);
        const answer = [await response.text(), ...[...response.headers].flat()].join("\n");
        expect(answer, query).not.toContain(marker);
        expect(answer, query).not.toMatch(/[<>]|%3c/i);
      }
    }
  });

  describe("a bare 403 (L13)", () => {
    async function expectBare403(response: Response): Promise<void> {
      expect(response.status).toBe(403);
      expect(await response.text()).toBe("");
      expect(response.headers.get("content-type")).toBeNull();
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("set-cookie")).toBeNull();
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    }

    it("goes to a code sent here, before any other check", async () => {
      const before = await requestCount();
      const good = compatibleQuery(program.clientId);
      for (const query of [`${good}&code=made-up`, `${good}&code=`, `${good}&code`, `${good}&%63ode=%FF`, `${good}&code=a&code=b`, "code=made-up", "grant_type=authorization_code&code=made-up"]) {
        await expectBare403(await getAuthorizationStep(server, query));
      }
      expect(await requestCount()).toBe(before);
    });

    it("goes to any POST, whatever it holds", async () => {
      const before = await requestCount();
      const form = { "content-type": "application/x-www-form-urlencoded" };
      const good = compatibleQuery(program.clientId);
      await expectBare403(await server.send(AUTHORIZATION_PATH, { method: "POST" }));
      await expectBare403(await server.send(AUTHORIZATION_PATH, { method: "POST", headers: form, body: good }));
      await expectBare403(await server.send(`${AUTHORIZATION_PATH}?${good}`, { method: "POST", headers: { origin: "https://elsewhere.example" } }));
      await expectBare403(await server.send(AUTHORIZATION_PATH, { method: "POST", headers: form, body: `grant_type=authorization_code&code=${"x".repeat(2 * 1024 * 1024)}` }));
      expect(await requestCount()).toBe(before);
    });
  });

  it("answers a HEAD as a GET, with no body", async () => {
    const good = compatibleQuery(program.clientId);
    for (const [query, status] of [
      [good, 303],
      [`${good}&scope=salary`, 400],
      [`${good}&code=made-up`, 403],
    ] as const) {
      const response = await server.send(`${AUTHORIZATION_PATH}?${query}`, { method: "HEAD" });
      expect(response.status).toBe(status);
      expect(await response.text()).toBe("");
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("answers any other method, and any other path beside it, with the app's 404, and has no CORS preflight", async () => {
    const good = compatibleQuery(program.clientId);
    const preflight = { origin: "https://elsewhere.example", "access-control-request-method": "GET" };
    for (const [method, path] of [
      ["OPTIONS", AUTHORIZATION_PATH],
      ["PUT", AUTHORIZATION_PATH],
      ["DELETE", AUTHORIZATION_PATH],
      ["PATCH", AUTHORIZATION_PATH],
      ["GET", `${AUTHORIZATION_PATH}/`],
      ["GET", "/OAUTH-V1/auth"],
      ["GET", "/oauth-v1"],
      ["GET", "/oauth-v1/token"],
      ["GET", "/oauth-v1/revoke"],
    ] as const) {
      const response = await server.send(`${path}?${good}`, { method, headers: preflight });
      expect(response.status, `${method} ${path}`).toBe(404);
      expect((await response.json()) as ProblemBody).toMatchObject({ status: 404, code: "not-found" });
      expect([...response.headers.keys()].filter((name) => name.startsWith("access-control-"))).toEqual([]);
    }
  });

  it("counts in the limit of the request's address, with every other request before sign-in (D35)", async () => {
    const limited = signInApp(pool.database, { clock: testClock(), mail: "none", options: { trustProxy: true } });
    const from = (address: string, path: string, method = "GET"): Promise<Response> => limited.send(path, { method, headers: { "x-forwarded-for": address } });
    const good = `${AUTHORIZATION_PATH}?${compatibleQuery(program.clientId)}`;
    const mcp = "/v1/oauth/authorize";
    for (const [path, method, status] of [
      [good, "GET", 303],
      [AUTHORIZATION_PATH, "GET", 400],
      [`${AUTHORIZATION_PATH}?code=made-up`, "GET", 403],
      [AUTHORIZATION_PATH, "POST", 403],
      [mcp, "GET", 400],
    ] as const) {
      for (let count = 0; count < 4; count += 1) {
        expect((await from("198.51.100.7", path, method)).status).toBe(status);
      }
    }
    const before = await requestCount();
    for (const [path, method] of [
      [good, "GET"],
      [`${AUTHORIZATION_PATH}?code=made-up`, "GET"],
      [AUTHORIZATION_PATH, "POST"],
    ] as const) {
      const refused = await from("198.51.100.7", path, method);
      expect(refused.status).toBe(429);
      expect(refused.headers.get("retry-after")).toBe("1");
      expect(refused.headers.get("cache-control")).toBe("no-store");
      expect(refused.headers.get("location")).toBeNull();
      expect(refused.headers.get("set-cookie")).toBeNull();
      expect(refused.headers.get("access-control-allow-origin")).toBeNull();
      expect((await refused.json()) as ProblemBody).toMatchObject({ status: 429, code: "too-many-requests" });
    }
    expect(await requestCount()).toBe(before);
    expect((await from("198.51.100.8", good)).status).toBe(303);
  });

  it("leaves no token in an answer's body or a report, and none in clear in the database", async () => {
    await server.app.afterAnswer.idle();
    expect(server.reports).toEqual([]);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
