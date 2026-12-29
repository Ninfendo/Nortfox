// SPDX-License-Identifier: AGPL-3.0-only

// Each code of the catalogue, given by a request through a test-only or a
// real endpoint on a real database, with its status, its shape and its
// message as the wire writes them (issue #14, W4; plan 2.4). A 404 and the
// 403 have capitalised keys, a 400 and the 500 lower-case ones, and the
// routing errors and the one of a path id that is not an integer no
// wrapper. A code that the catalogue adds fails the last test here until a
// request gives it. The 404's shape comes from a test-only row with
// 2000424, a code seen live (plan D44).
//
// The login's answers have no code of the catalogue, so they come after it,
// each from a real request: every fixed text of the authorization step, and
// every answer of the token step and of the revoke endpoint, with its status,
// its content type and its body, byte for byte. An answer that the login
// gains fails here until a request gives it. The rules behind them are tested
// beside the login itself (../login).

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, bearer, buildTestApp, testResolver, tokenPrincipalOf, type AppPool } from "../../../../test/api.ts";
import { someCompatibleSecret, type MadeClient } from "../../../../test/clients.ts";
import {
  PROGRAM_HTML,
  PROGRAM_PLAIN,
  REVOKE_PATH,
  TOKEN_PATH,
  approveProgram,
  approveServiceAccount,
  askForAccount,
  compatibleQuery,
  exchangeProgramCode,
  expectNamesNobody,
  expectReads,
  getAuthorizationStep,
  logInProgram,
  makeProgram,
  postAsProgram,
  programTokensOf,
  refreshProgram,
  revokeAsProgram,
} from "../../../../test/compatible-login.ts";
import { COMPATIBLE_TEST_REGISTRY, COMPATIBLE_TEST_ROUTES, FAILING_NUMBER, compatibleTestHandlers } from "../../../../test/compatible.ts";
import { freshDatabase, type TestDatabase } from "../../../../test/database.ts";
import { addCompany, addFiscalYear, someUser } from "../../../../test/ledger.ts";
import { expectNoTokensButIssuedFromSignInApps, someVerifier } from "../../../../test/oauth.ts";
import { HOUR, expectNoSecretsAtRestFromSignInApps, signInApp, testClock, type SignInApp } from "../../../../test/sign-in.ts";
import { apiCompany, type ApiCompany } from "../../../../test/users.ts";
import type { ServerApp } from "../../../app.ts";
import { newCompatibleCode } from "../../../auth/client-credentials.ts";
import * as answers from "../login/answers.ts";
import { REDIRECT_URI_MISMATCH, REFUSALS } from "../login/refusals.ts";
import { CATALOGUE } from "./catalogue.ts";

/** The start of an escape, a backslash and u, so each expected escape below names its code unit in hex. */
const U = "\\u";

/** A request, and the answer it gets. */
interface Case {
  readonly method?: string;
  readonly path: string;
  /** The token: the reader's by default, none for null. */
  readonly token?: string | null;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly status: number;
  readonly text: string;
}

function lower(code: number, message: string, path: string, more: Omit<Case, "path" | "status" | "text"> = {}): Case {
  return { path, ...more, status: 400, text: `{"ErrorInformation":{"error":1,"message":"${message}","code":${String(code)}}}` };
}

const JSON_BODY = { "content-type": "application/json" };

/** A request that makes a test-only card with `fields`, written as JSON text. */
function card(fields: string): Omit<Case, "path" | "status" | "text"> {
  return { method: "POST", headers: JSON_BODY, body: `{"TestCard":${fields}}` };
}

/** The request that gives each code of the catalogue. */
const CASES: Readonly<Record<keyof typeof CATALOGUE, Case>> = {
  noSuchRoute: { path: "/3/nosuch", token: null, status: 400, text: '{"error":1,"message":"No such route.(method: GET, path: 3\\/nosuch)","code":2000764}' },
  idNotInteger: { path: "/3/testthings/abc", token: null, status: 400, text: `{"error":1,"message":"F${U}00e4ltet id ${U}00e4r inte ett heltal","code":2004968}` },
  unknownParameter: lower(2000588, "Ogiltig parameter i anropet.", "/3/testaccounts?foo=bar"),
  notAnInteger: lower(2002585, `V${U}00e4rdet m${U}00e5ste vara ett heltal (abc).`, "/3/testaccounts?limit=abc"),
  tooLarge: lower(2001357, `V${U}00e4rdet har ett f${U}00f6r stort v${U}00e4rde (9223372036854775807)`, "/3/testaccounts?offset=99999999999999999999"),
  badSortOrder: lower(2000866, "Felaktig sorteringsordning har angivits.", "/3/testaccounts?sortorder=asc"),
  badSortField: lower(2000865, `Ett felaktigt f${U}00e4lt f${U}00f6r sortering har anv${U}00e4nts.`, "/3/testaccounts?sortby=nosuch"),
  badFilter: lower(2000587, `Ett ogiltigt filter har anv${U}00e4nts.`, "/3/testaccounts?filter=nosuch"),
  pageNotFound: lower(2001889, "Angiven sida hittades ej (7).", "/3/testpagedaccounts?page=7"),
  badTimestamp: lower(2000734, `Ogiltig tidst${U}00e4mpel.`, "/3/testaccounts?lastmodified=2026-11-01T21:47"),
  badDate: lower(2000302, "Failed to format date. Not given in any of the valid formats.", "/3/testaccounts?lastmodified=2026-13-45"),
  yearNotNumeric: lower(2000647, `Endast numeriskt id ${U}00e4r till${U}00e5tet.`, "/3/testaccounts?financialyear=abc"),
  yearNotFound: lower(2000689, `Bokf${U}00f6rings${U}00e5ret existerar inte.`, "/3/testaccounts?financialyear=99"),
  internalError: lower(1000029, "Internal error", "/3/testaccounts?financialyear=12345678901"),
  yearDateForm: lower(2000690, `Felaktigt datumformat f${U}00f6r GET-parameter financialyeardate.`, "/3/testaccounts?financialyeardate=20260615"),
  noYearForDate: lower(2001415, `Inget bokf${U}00f6rings${U}00e5r existerar f${U}00f6r valt datum.`, "/3/testaccounts?financialyeardate=2099-01-01"),
  scopeMissing: lower(2000663, `Har inte beh${U}00f6righet f${U}00f6r scope.`, "/3/companyinformation", { token: "reader" }),
  noToken: { path: "/3/companyinformation", token: null, status: 403, text: '{"ErrorInformation":{"Error":1,"Message":"Kan inte logga in, access-token eller client-secret saknas.","Code":2000311}}' },
  noData: lower(2001392, "Ingen eller felaktig typ av data.", "/3/testthings", { method: "POST", headers: JSON_BODY, body: '{"Thing":{}}' }),
  unknownField: lower(2001399, `Felaktigt f${U}00e4ltnamn (Colour)`, "/3/testthings", { method: "POST", headers: JSON_BODY, body: '{"TestThing":{"Colour":"red"}}' }),
  notAFloat: lower(2000996, `F${U}00e4ltet ${U}00e4r av typen float. (Amount)`, "/3/testthings", { method: "POST", headers: JSON_BODY, body: '{"TestThing":{"Amount":"abc"}}' }),
  readOnlyOnCreate: lower(2000321, `F${U}00e4ltet Number ${U}00e4r endast l${U}00e4sbart.`, "/3/testthings", { method: "POST", headers: JSON_BODY, body: '{"TestThing":{"Number":1}}' }),
  readOnlyOnChange: lower(2000320, `F${U}00e4ltet Number ${U}00e4r endast l${U}00e4sbart.`, "/3/testthings/1", { method: "PUT", headers: JSON_BODY, body: '{"TestThing":{"Number":1}}' }),
  notJson: lower(2002115, "Error deserializing JSON: JSON_ERROR_SYNTAX", "/3/testthings", { method: "POST", headers: JSON_BODY, body: '{"TestThing":' }),
  invalidResponseType: lower(1000030, "Invalid response type", "/3/testaccounts", { headers: { accept: "application/xml" } }),
  invalidContentType: lower(1000031, "Invalid content type", "/3/testthings", { method: "POST", headers: { "content-type": "application/xml", "content-length": "2" }, body: "<a" }),
  notWhole: lower(2000995, `F${U}00e4ltet f${U}00e5r endast inneh${U}00e5lla numeriska v${U}00e4rden utan decimaler. (Number)`, "/3/testcards", card('{"Number":"12a4"}')),
  numberLength: lower(2001452, `Kontot m${U}00e5ste vara numeriskt och mellan ett till fyra tecken l${U}00e5ngt.`, "/3/testcards/01930", { ...card("{}"), method: "PUT" }),
  keyChanged: lower(2000342, `Nyckelf${U}00e4ltet Number f${U}00e5r inte ${U}00e4ndras.`, "/3/testcards/1097", { ...card('{"Number":1098}'), method: "PUT" }),
  notABoolean: lower(2000134, `V${U}00e4rdet m${U}00e5ste vara en boolean (true)`, "/3/testcards", card('{"Active":"true"}')),
  missingField: lower(0, `F${U}00e4ltet Name saknas`, "/3/testcards", card('{"Number":1097}')),
  valueTooLong: lower(2000107, `V${U}00e4rdet ${U}00e4r f${U}00f6r l${U}00e5ngt (Kontorsmaterial och 1)`, "/3/testcards", card('{"Number":1097,"Name":"Kontorsmaterial och 1"}')),
  badCharacters: lower(2000359, `V${U}00e4rdet inneh${U}00e5ller ej till${U}00e5tna tecken. ( Bank)`, "/3/testcards", card('{"Number":1097,"Name":" Bank"}')),
  riskyCharacters: lower(1000002, `Ett av f${U}00e4lten inneh${U}00e5ller ej till${U}00e5tna tecken eller klassas som riskfylld.`, "/3/testcards", card(String.raw`{"Number":1097,"Name":"a\tb"}`)),
  systemException: { path: `/3/testthings/${String(FAILING_NUMBER)}`, status: 500, text: '{"ErrorInformation":{"error":1,"message":"System exception","code":1000003}}' },
};

describe("every code of the compatible catalogue", () => {
  let db: TestDatabase;
  let app: Client;
  let pool: AppPool;
  let server: ServerApp;
  const reports: unknown[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    const who = someUser();
    const company = await addCompany(app, who);
    await addFiscalYear(app, company, { from: "2026-01-01", to: "2026-12-31" }, who);
    pool = appPool(db, 2);
    server = buildTestApp({
      database: pool.database,
      registry: COMPATIBLE_TEST_REGISTRY,
      handlers: compatibleTestHandlers(),
      compatibleRoutes: COMPATIBLE_TEST_ROUTES,
      report: (error) => reports.push(error),
      resolve: testResolver({
        reader: await tokenPrincipalOf(company, { scopes: ["bookkeeping"] }),
      }),
    });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  async function send(request: Omit<Case, "status" | "text">): Promise<{ status: number; type: string | null; text: string }> {
    const token = request.token === undefined ? "reader" : request.token;
    const headers = { ...(token === null ? {} : bearer(token)), ...request.headers };
    const answer = await server.hono.request(request.path, { method: request.method ?? "GET", headers, ...(request.body === undefined ? {} : { body: request.body }) });
    return { status: answer.status, type: answer.headers.get("content-type"), text: await answer.text() };
  }

  // Each test counts its own reports, so it holds in any order, and run alone.
  it.each(Object.entries(CASES))("gives %s through a request, with its status, its shape and its message, and reports the server's error alone", async (name, { status, text, ...request }) => {
    const before = reports.length;
    expect(await send(request)).toEqual({ status, type: "application/json", text });
    expect(reports.length - before).toBe(name === "systemException" ? 1 : 0);
  });

  it("gives the 401 of a token that names nothing, and reports nothing", async () => {
    const before = reports.length;
    expect(await send({ path: "/3/companyinformation", token: "unknown" })).toEqual({ status: 401, type: "application/json", text: '{"message":"unauthorized"}' });
    expect(reports.length).toBe(before);
  });

  it("gives a 404 capitalised, through the test-only row with 2000424, and reports nothing", async () => {
    const before = reports.length;
    expect(await send({ path: "/3/testthings/2" })).toEqual({
      status: 404,
      type: "application/json",
      text: `{"ErrorInformation":{"Error":1,"Message":"Kan inte hitta bokf${U}00f6rings${U}00e5ret.","Code":2000424}}`,
    });
    expect(reports.length).toBe(before);
  });

  it("gives each code by its row", () => {
    for (const [name, { text }] of Object.entries(CASES)) {
      expect(text, name).toContain(String(CATALOGUE[name as keyof typeof CATALOGUE].code));
    }
  });

  it("has a request for each code of the catalogue", () => {
    expect(Object.keys(CASES).sort()).toEqual(Object.keys(CATALOGUE).sort());
  });
});

/** The programs of the login's cases, and who lets them in: one that sends no challenge, one that must, and one that allows no service accounts. */
interface Login {
  readonly server: SignInApp;
  /** Reads the service account that a case activates. */
  readonly superuser: Client;
  readonly alfa: ApiCompany;
  readonly program: MadeClient;
  readonly strict: MadeClient;
  readonly personal: MadeClient;
}

/** A request of the login, and the answer it gets: no content type is null, and no body "". */
interface LoginCase {
  readonly send: (login: Login) => Promise<Response>;
  readonly status: number;
  readonly type: string | null;
  readonly text: string;
}

/** A request to the authorization step that gets a fixed text: `extra` changes a good query (compatibleQuery), and `raw` goes after it. */
function step(text: string, extra: Readonly<Record<string, string | undefined>>, raw = "", which: "program" | "strict" | "personal" = "program"): LoginCase {
  return {
    send: ({ server, ...programs }) => getAuthorizationStep(server, `${compatibleQuery(programs[which].clientId, { scope: "companyinformation", ...extra })}${raw}`),
    status: 400,
    type: "text/plain; charset=utf-8",
    text,
  };
}

/** The request that gives each fixed text of the authorization step. */
const STEP_CASES: Readonly<Record<keyof typeof REFUSALS, LoginCase>> = {
  unknownClient: step("Invalid client: The client id supplied is invalid", { client_id: "nfg_AbCd1234" }),
  implicitGrant: step("implicit grant type not supported", { response_type: "token" }),
  stateMissing: step("The state parameter is required", { state: undefined }),
  scopeUnsupported: step("An unsupported scope was requested", { scope: "salary" }),
  serviceAccountNotAllowed: step("Client does not allow service account", { account_type: "service" }, "", "personal"),
  repeatedParameter: step("A parameter is given more than once: only state may be.", {}, "&scope=companyinformation"),
  responseTypeMissing: step("response_type is required, and is code.", { response_type: undefined }),
  responseTypeOther: step("response_type must be code.", { response_type: "id_token" }),
  stateNoText: step("state must be text in UTF-8, without U+0000.", { state: undefined }, "&state=%FF"),
  scopeMissing: step("scope is required: the names of the scopes, separated by spaces.", { scope: undefined }),
  accessTypeOther: step("access_type must be offline, or be left out.", { access_type: "online" }),
  accountTypeOther: step("account_type must be service, or be left out.", { account_type: "person" }),
  challengeMissing: step("code_challenge is required: PKCE with the method S256.", {}, "", "strict"),
  challengeMethod: step("code_challenge_method is required, and is S256.", { code_challenge: "a".repeat(43), code_challenge_method: "plain" }),
  challengeForm: step("code_challenge must be BASE64URL(SHA256(code_verifier)) without padding: 43 characters.", { code_challenge: "a".repeat(42), code_challenge_method: "S256" }),
};

/** A refusal of the token step or of the revoke endpoint, a 400 by default, with its code and its text as the wire writes them. */
function refused(type: typeof PROGRAM_HTML | typeof PROGRAM_PLAIN, error: string, description: string, send: LoginCase["send"], status = 400): LoginCase {
  return { send, status, type, text: `{"error":"${error}","error_description":"${description}"}` };
}

/** Posts a form to the token step, as the program. */
function post(form: Readonly<Record<string, string>> | string, headers: Readonly<Record<string, string>> = {}): LoginCase["send"] {
  return ({ server, program }) => postAsProgram(server, TOKEN_PATH, program, form, headers);
}

/** A form that ends before its end, as when its client closes the connection: the read of its body fails. */
function cutForm({ server }: Login): Promise<Response> {
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.error(new Error("The test's client closed its connection."));
    },
  });
  return server.send(TOKEN_PATH, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body, duplex: "half" });
}

/** The established text of a code that is refused. */
const NO_CODE = "Authorization code doesn't exist or is invalid for the client";

/** An answer of the token step or of the revoke endpoint: a function of login/answers.ts, and for invalidRequest each of its texts. */
type LoginAnswer = Exclude<keyof typeof answers, "FORM_REFUSALS" | "invalidRequest"> | `invalidRequest ${keyof typeof answers.FORM_REFUSALS}`;

/** The request that gives each of them. The good answer's tokens are written as their kinds. */
const LOGIN_CASES: Readonly<Record<LoginAnswer, LoginCase>> = {
  tokensAnswer: {
    send: async ({ server, program, alfa }) => exchangeProgramCode(server, program, await approveProgram(server, program, alfa)),
    status: 200,
    type: "application/json",
    text: '{"access_token":"<JWT>","expires_in":3600,"token_type":"bearer","scope":"companyinformation profile","refresh_token":"<nfh>"}',
  },
  revokedAnswer: {
    send: async ({ server, program, alfa }) => revokeAsProgram(server, program, (await logInProgram(server, program, alfa)).refresh_token),
    status: 200,
    type: PROGRAM_HTML,
    text: '{"revoked":true}',
  },
  invalidClient: refused(PROGRAM_HTML, "invalid_client", "The client credentials are invalid", ({ server, program }) =>
    postAsProgram(server, REVOKE_PATH, { clientId: program.clientId, clientSecret: someCompatibleSecret() }, { token: "made-up" }),
  ),
  invalidCode: refused(PROGRAM_PLAIN, "invalid_grant", NO_CODE, ({ server, program }) => exchangeProgramCode(server, program, newCompatibleCode())),
  usedCode: refused(PROGRAM_HTML, "invalid_grant", NO_CODE, async ({ server, program, alfa }) => {
    const code = await approveProgram(server, program, alfa);
    await programTokensOf(await exchangeProgramCode(server, program, code));
    return exchangeProgramCode(server, program, code);
  }),
  invalidRefreshToken: refused(PROGRAM_HTML, "invalid_grant", "Invalid refresh token", ({ server, program }) => refreshProgram(server, program, "made-up")),
  unknownTenant: refused(PROGRAM_PLAIN, "invalid_request", "Tenant does not exist.", ({ server, program }) => askForAccount(server, program, 2147483647), 403),
  invalidScope: refused(PROGRAM_PLAIN, "invalid_scope", "An unsupported scope was requested", async ({ server, superuser, program, alfa }) => {
    await approveServiceAccount(server, superuser, program, alfa, ["profile"]);
    return askForAccount(server, program, alfa.row.database_number, { scope: "companyinformation" });
  }),
  unsupportedGrantType: refused(PROGRAM_PLAIN, "unsupported_grant_type", String.raw`Grant type \"password\" not supported`, post({ grant_type: "password" })),
  tooLarge: { send: post("a".repeat(1024 * 1024 + 1)), status: 413, type: null, text: "" },
  "invalidRequest cut": refused(PROGRAM_PLAIN, "invalid_request", "The body ended before its end.", cutForm),
  "invalidRequest not-a-form": refused(
    PROGRAM_PLAIN,
    "invalid_request",
    String.raw`The body must be a form, application\/x-www-form-urlencoded.`,
    post("{}", { "content-type": "application/json" }),
  ),
  "invalidRequest too-many": refused(PROGRAM_PLAIN, "invalid_request", "The form holds more than 100 parameters.", post("&".repeat(100))),
  "invalidRequest no-text": refused(PROGRAM_PLAIN, "invalid_request", "The form must be text in UTF-8, without U+0000.", post("grant_type=%FF")),
  "invalidRequest repeated": refused(PROGRAM_PLAIN, "invalid_request", "A parameter is given more than once.", post("code=a&code=a")),
  "invalidRequest grantTypeMissing": refused(PROGRAM_PLAIN, "invalid_request", "grant_type is required: authorization_code, refresh_token or client_credentials.", post({})),
  "invalidRequest codeMissing": refused(PROGRAM_PLAIN, "invalid_request", "code is required.", post({ grant_type: "authorization_code" })),
  "invalidRequest refreshTokenMissing": refused(PROGRAM_PLAIN, "invalid_request", "refresh_token is required.", post({ grant_type: "refresh_token" })),
  "invalidRequest verifierUnasked": refused(
    PROGRAM_PLAIN,
    "invalid_request",
    "code_verifier was sent, but the authorization request had no code_challenge.",
    async ({ server, program, alfa }) => exchangeProgramCode(server, program, await approveProgram(server, program, alfa), { code_verifier: someVerifier() }),
  ),
};

describe("every answer of the compatible API's login", () => {
  let db: TestDatabase;
  let pool: AppPool;
  let login: Login;

  beforeAll(async () => {
    db = await freshDatabase();
    pool = appPool(db, 4);
    const server = signInApp(pool.database, { clock: testClock(new Date()) });
    const alfa = await apiCompany(server, { app: await db.connect("app"), owner: await db.connect("owner") }, "Testbolaget Alfa AB");
    const program = await makeProgram(server, alfa.session);
    login = {
      server,
      superuser: await db.admin(),
      alfa,
      program,
      strict: await makeProgram(server, alfa.session, { name: "Kassasystemet", pkceRequired: true }),
      personal: await makeProgram(server, alfa.session, { name: "Tidsystemet", serviceAccountsAllowed: false }),
    };
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** What a program gets, with a token in its body written as its kind, and whether a cache may keep it. */
  async function answerOf(response: Response): Promise<Omit<LoginCase, "send"> & { readonly cache: string | null }> {
    const text = (await response.text()).replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/, "<JWT>").replace(/nfh_[0-9a-f]{36}/, "<nfh>");
    return { status: response.status, type: response.headers.get("content-type"), text, cache: response.headers.get("cache-control") };
  }

  it.each(Object.entries(STEP_CASES))("gives the authorization step's text %s through a request", async (_name, { send, ...wanted }) => {
    expect(await answerOf(await send(login))).toEqual({ ...wanted, cache: "no-store" });
  });

  it("gives the authorization step's JSON of a redirect URI that differs, and its bare 403 of a code", async () => {
    const differs = await getAuthorizationStep(login.server, compatibleQuery(login.program.clientId, { redirect_uri: "https://elsewhere.example.com/callback" }));
    expect(await answerOf(differs)).toEqual({ status: 400, type: "application/json", text: REDIRECT_URI_MISMATCH, cache: "no-store" });
    const code = await getAuthorizationStep(login.server, `code=${newCompatibleCode()}`);
    expect(await answerOf(code)).toEqual({ status: 403, type: null, text: "", cache: "no-store" });
  });

  it.each(Object.entries(LOGIN_CASES))("gives %s of the token step and the revoke endpoint through a request, byte for byte", async (_name, { send, ...wanted }) => {
    expect(await answerOf(await send(login))).toEqual({ ...wanted, cache: "no-store" });
  });

  it("gives a service account's token for the client's own credentials, byte for byte, with no refresh token", async () => {
    const { server, superuser, program, alfa } = login;
    await approveServiceAccount(server, superuser, program, alfa);
    expect(await answerOf(await askForAccount(server, program, alfa.row.database_number))).toEqual({
      status: 200,
      type: "application/json",
      text: '{"access_token":"<JWT>","expires_in":3600,"token_type":"bearer","scope":"companyinformation profile"}',
      cache: "no-store",
    });
  });

  it("has a request for each text and each answer", () => {
    expect(Object.keys(STEP_CASES).sort()).toEqual(Object.keys(REFUSALS).sort());
    const named = Object.keys(answers).filter((name) => name !== "FORM_REFUSALS" && name !== "invalidRequest");
    expect(Object.keys(LOGIN_CASES).sort()).toEqual([...named, ...Object.keys(answers.FORM_REFUSALS).map((fault) => `invalidRequest ${fault}`)].sort());
  });

  it("gives a wrong, an old and a stopped access token of the login the 401 of /3", async () => {
    const { server, alfa, program } = login;
    const old = await logInProgram(server, program, alfa);
    await expectReads(server, old.access_token);
    await expectNamesNobody(server, `${old.access_token}x`);
    server.clock.advance(HOUR);
    await expectNamesNobody(server, old.access_token);
    const code = await approveProgram(server, program, alfa);
    const { access_token: stopped } = await programTokensOf(await exchangeProgramCode(server, program, code));
    await expectReads(server, stopped);
    await exchangeProgramCode(server, program, code);
    await expectNamesNobody(server, stopped);
  });

  it("leaves no token in an answer that does not give it or in a report, and none in clear in the database", async () => {
    await login.server.app.afterAnswer.idle();
    expect(login.server.reports).toEqual([]);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
