// SPDX-License-Identifier: AGPL-3.0-only

// The token step of the compatible API, POST /oauth-v1/token (slice 2e,
// Tokens; plan 2.14, D36, D50, D54; P8's, L1's, L13's, L20's, L21's and
// L24's halves). A program proves its client with HTTP Basic, and trades a
// code, and later each refresh token, for an access token and a refresh
// token. Each answer has the established status, body and headers, and a
// text that repeats what the program sent is never served as a page.
// A code belongs to its request, its redirect URI and its challenge, and one
// that comes back stops every token that it gave. The companies, the people
// and the programs are made up.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool, type ProblemBody } from "../../../../test/api.ts";
import { PROGRAM_REDIRECT_URI, basicHeader, someCompatibleSecret, type MadeClient } from "../../../../test/clients.ts";
import {
  PROGRAM_HTML,
  PROGRAM_PLAIN,
  PROGRAM_REFUSALS,
  TOKEN_PATH,
  approveProgram,
  exchangeProgramCode,
  expectNamesNobody,
  expectProgramRefused,
  invalidProgramRequest,
  logInProgram,
  makeProgram,
  postAsProgram,
  programTokensOf,
  readAsProgram,
  refreshProgram,
  type ProgramRefusal,
} from "../../../../test/compatible-login.ts";
import { freshDatabase, type TestDatabase } from "../../../../test/database.ts";
import { challengeOf, expectNoTokensButIssuedFromSignInApps, someVerifier } from "../../../../test/oauth.ts";
import { MINUTE, SECOND, expectNoSecretsAtRestFromSignInApps, jsonOf, signInApp, testClock, writeAs, type SignInApp } from "../../../../test/sign-in.ts";
import { apiCompany, calls, newMember, sessionIn, type ApiCompany } from "../../../../test/users.ts";
import { newCompatibleCode, newCompatibleRefreshToken } from "../../../auth/client-credentials.ts";
import { purgeExpired } from "../../auth/purge.ts";

const { client: INVALID_CLIENT, code: CODE_REFUSED, usedCode: CODE_USED, refreshToken: REFRESH_REFUSED } = PROGRAM_REFUSALS;

const GRANT_TYPE_MISSING = invalidProgramRequest("grant_type is required: authorization_code, refresh_token or client_credentials.");

function unsupported(grant: string): ProgramRefusal {
  return { type: PROGRAM_PLAIN, body: `{"error":"unsupported_grant_type","error_description":"Grant type \\"${grant}\\" not supported"}` };
}

// Client credentials, the third grant type, have a file of their own (client-credentials.db.test.ts).
describe("the token step of the compatible API", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  /** Reads every row past row level security, for the checks. */
  let superuser: Client;
  let pool: AppPool;
  let server: SignInApp;
  let alfa: ApiCompany;
  /** A program that needs no challenge, another, and one that must send a challenge. */
  let program: MadeClient;
  let other: MadeClient;
  let strict: MadeClient;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    superuser = await db.admin();
    pool = appPool(db, 4);
    // The database's clock ends an invitation, so the server's starts there.
    server = signInApp(pool.database, { clock: testClock(new Date()) });
    alfa = await apiCompany(server, { app, owner }, "Testbolaget Alfa AB");
    program = await makeProgram(server, alfa.session);
    other = await makeProgram(server, alfa.session, { name: "Lönesystemet" });
    strict = await makeProgram(server, alfa.session, { name: "Kassasystemet", pkceRequired: true });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  /** How many tokens the install holds. */
  async function tokenCount(): Promise<number> {
    const found = await superuser.query<{ count: number }>(
      "SELECT ((SELECT count(*) FROM access.compatible_access_tokens) + (SELECT count(*) FROM access.compatible_refresh_tokens))::integer AS count",
    );
    return found.rows[0]?.count ?? 0;
  }

  /** The status that /3 gives an access token. */
  async function statusOf(accessToken: string): Promise<number> {
    return (await readAsProgram(server, accessToken)).status;
  }

  describe("a good answer", () => {
    it("has the established head, and its five keys in the established order, for a code and for a refresh token", async () => {
      const code = await approveProgram(server, program, alfa, { scope: "profile companyinformation" });
      const exchanged = await exchangeProgramCode(server, program, code);
      const first = await exchanged.clone().text();
      const { refresh_token: refreshToken } = await programTokensOf(exchanged.clone());
      const refreshed = await refreshProgram(server, program, refreshToken);
      const second = await refreshed.clone().text();
      for (const [response, text] of [
        [exchanged, first],
        [refreshed, second],
      ] as const) {
        expect(response.status).toBe(200);
        expect([...response.headers]).toEqual([
          ["cache-control", "no-store"],
          ["content-type", "application/json"],
          ["pragma", "no-cache"],
        ]);
        const tokens = JSON.parse(text) as Record<string, unknown>;
        expect(text).toBe(
          `{"access_token":"${String(tokens["access_token"])}","expires_in":3600,"token_type":"bearer","scope":"profile companyinformation","refresh_token":"${String(tokens["refresh_token"])}"}`,
        );
        expect(tokens["access_token"]).toMatch(/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{342}$/);
        expect(tokens["refresh_token"]).toMatch(/^nfh_[0-9a-f]{36}$/);
      }
      expect(second).not.toBe(first);
    });

    it("gives an access token that reads the company the person chose, and whose tenantId is the company's DatabaseNumber", async () => {
      const { access_token: accessToken } = await logInProgram(server, program, alfa);
      const answer = await jsonOf<{ CompanyInformation: { DatabaseNumber: number; CompanyName: string } }>(await readAsProgram(server, accessToken));
      expect(answer.CompanyInformation).toMatchObject({ DatabaseNumber: alfa.row.database_number, CompanyName: "Testbolaget Alfa AB" });
      const claims = JSON.parse(Buffer.from(accessToken.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
      const [person] = (await superuser.query<{ number: number }>("SELECT number FROM access.identities WHERE id = $1", [alfa.creator.id])).rows;
      expect(claims).toMatchObject({
        userId: person?.number,
        tenantId: alfa.row.database_number,
        clientId: program.clientId,
        scopes: ["companyinformation", "profile"],
        scope: "companyinformation profile",
        iat: Math.floor(server.clock.now().getTime() / 1000),
      });
    });

    it("gives a refresh token also for a request that did not ask for offline access", async () => {
      const tokens = await logInProgram(server, program, alfa, { access_type: undefined });
      expect(tokens.refresh_token).toMatch(/^nfh_[0-9a-f]{36}$/);
      await programTokensOf(await refreshProgram(server, program, tokens.refresh_token));
    });
  });

  describe("a code", () => {
    it("wants the redirect URI that its request named, and works once it comes", async () => {
      const code = await approveProgram(server, program, alfa, { redirect_uri: PROGRAM_REDIRECT_URI });
      const before = await tokenCount();
      for (const extra of [{}, { redirect_uri: `${PROGRAM_REDIRECT_URI}/` }, { redirect_uri: "https://elsewhere.example.com/callback" }]) {
        await expectProgramRefused(await exchangeProgramCode(server, program, code, extra), CODE_REFUSED);
      }
      expect(await tokenCount()).toBe(before);
      await programTokensOf(await exchangeProgramCode(server, program, code, { redirect_uri: PROGRAM_REDIRECT_URI }));
    });

    it("needs no redirect URI when its request named none, and then takes the client's own, and no other", async () => {
      await programTokensOf(await exchangeProgramCode(server, program, await approveProgram(server, program, alfa)));
      const code = await approveProgram(server, program, alfa);
      await expectProgramRefused(await exchangeProgramCode(server, program, code, { redirect_uri: "https://elsewhere.example.com/callback" }), CODE_REFUSED);
      await programTokensOf(await exchangeProgramCode(server, program, code, { redirect_uri: PROGRAM_REDIRECT_URI }));
    });

    it("wants the verifier of the challenge that its request sent, and works once it comes", async () => {
      const verifier = someVerifier();
      const code = await approveProgram(server, strict, alfa, { code_challenge: challengeOf(verifier), code_challenge_method: "S256" });
      for (const extra of [{}, { code_verifier: "" }, { code_verifier: someVerifier() }, { code_verifier: "too-short" }]) {
        await expectProgramRefused(await exchangeProgramCode(server, strict, code, extra), CODE_REFUSED);
      }
      await programTokensOf(await exchangeProgramCode(server, strict, code, { code_verifier: verifier }));
    });

    it("takes no verifier when its request sent no challenge, so a request whose challenge was taken out on the way is found (RFC 9700, 4.8.2)", async () => {
      const code = await approveProgram(server, program, alfa);
      await expectProgramRefused(
        await exchangeProgramCode(server, program, code, { code_verifier: someVerifier() }),
        invalidProgramRequest("code_verifier was sent, but the authorization request had no code_challenge."),
      );
      await programTokensOf(await exchangeProgramCode(server, program, code));
    });

    it("tells a verifier nothing of a code that names nothing, or that is another client's", async () => {
      const code = await approveProgram(server, program, alfa);
      await expectProgramRefused(await exchangeProgramCode(server, program, newCompatibleCode(), { code_verifier: someVerifier() }), CODE_REFUSED);
      await expectProgramRefused(await exchangeProgramCode(server, other, code, { code_verifier: someVerifier() }), CODE_REFUSED);
    });

    it("works for ten minutes, and not after", async () => {
      const inTime = await approveProgram(server, program, alfa);
      server.clock.advance(10 * MINUTE - SECOND);
      await programTokensOf(await exchangeProgramCode(server, program, inTime));
      const late = await approveProgram(server, program, alfa);
      server.clock.advance(10 * MINUTE);
      await expectProgramRefused(await exchangeProgramCode(server, program, late), CODE_REFUSED);
    });

    it("that names nothing, or is no code by its form, is refused, and so is another client's, which its own client can still use", async () => {
      for (const code of [newCompatibleCode(), "made-up", "nfe_"]) {
        await expectProgramRefused(await exchangeProgramCode(server, program, code), CODE_REFUSED);
      }
      const code = await approveProgram(server, program, alfa);
      await expectProgramRefused(await exchangeProgramCode(server, other, code), CODE_REFUSED);
      await programTokensOf(await exchangeProgramCode(server, program, code));
    });

    it("that comes back is refused, and stops every token that it gave, with those of its rotations, and no other", async () => {
      const code = await approveProgram(server, program, alfa);
      const first = await programTokensOf(await exchangeProgramCode(server, program, code));
      const rotated = await programTokensOf(await refreshProgram(server, program, first.refresh_token));
      const again = await programTokensOf(await refreshProgram(server, program, first.refresh_token));
      const elsewhere = await logInProgram(server, other, alfa);
      expect(await Promise.all([first, rotated, again].map((tokens) => statusOf(tokens.access_token)))).toEqual([200, 200, 200]);
      await expectProgramRefused(await exchangeProgramCode(server, program, code), CODE_USED);
      for (const tokens of [first, rotated, again]) {
        await expectNamesNobody(server, tokens.access_token);
        await expectProgramRefused(await refreshProgram(server, program, tokens.refresh_token), REFRESH_REFUSED);
      }
      expect(await statusOf(elsewhere.access_token)).toBe(200);
      // The consent stays: the person withdrew nothing.
      const consents = await superuser.query<{ revoked: boolean }>(
        `SELECT k.revoked_at IS NOT NULL AS revoked FROM access.compatible_consents AS k JOIN access.compatible_codes AS c ON c.consent_id = k.id
         WHERE c.token_hash = pg_catalog.sha256(pg_catalog.convert_to($1, 'UTF8'))`,
        [code],
      );
      expect(consents.rows).toEqual([{ revoked: false }]);
      // It is refused the same way each time, also with a redirect URI and a verifier that are not its own, and after its ten minutes.
      server.clock.advance(11 * MINUTE);
      await expectProgramRefused(await exchangeProgramCode(server, program, code, { redirect_uri: "https://elsewhere.example.com/callback", code_verifier: someVerifier() }), CODE_USED);
      // For another client it names nothing.
      await expectProgramRefused(await exchangeProgramCode(server, other, code), CODE_REFUSED);
    });

    it("that comes back after its ten minutes, and after the purge that ends the unused ones, still stops the tokens that it gave", async () => {
      const code = await approveProgram(server, program, alfa);
      const first = await programTokensOf(await exchangeProgramCode(server, program, code));
      const second = await programTokensOf(await refreshProgram(server, program, first.refresh_token));
      server.clock.advance(11 * MINUTE);
      await purgeExpired(pool.database, server.clock.now());
      expect(await Promise.all([first, second].map((tokens) => statusOf(tokens.access_token)))).toEqual([200, 200]);
      await expectProgramRefused(await exchangeProgramCode(server, program, code), CODE_USED);
      for (const tokens of [first, second]) {
        await expectNamesNobody(server, tokens.access_token);
      }
      await expectProgramRefused(await refreshProgram(server, program, second.refresh_token), REFRESH_REFUSED);
    });
  });

  describe("a refresh token", () => {
    it("that names nothing, or is none by its form, is refused", async () => {
      for (const token of [newCompatibleRefreshToken(), "made-up", newCompatibleCode()]) {
        await expectProgramRefused(await refreshProgram(server, program, token), REFRESH_REFUSED);
      }
    });

    it("works for its own client only, also within the time it is taken again, and stays as it was for that client", async () => {
      const { refresh_token: refreshToken } = await logInProgram(server, program, alfa);
      await expectProgramRefused(await refreshProgram(server, other, refreshToken), REFRESH_REFUSED);
      await programTokensOf(await refreshProgram(server, program, refreshToken));
      await expectProgramRefused(await refreshProgram(server, other, refreshToken), REFRESH_REFUSED);
      await programTokensOf(await refreshProgram(server, program, refreshToken));
    });
  });

  it("gives a member who is not active nothing, and leaves the code and the refresh token unused, so both work once the member is active again (L21)", async () => {
    const member = await newMember(server, { app, owner }, alfa);
    const approver = { session: await sessionIn(server, member.person, alfa.id), id: alfa.id };
    const { refresh_token: refreshToken } = await logInProgram(server, other, approver);
    const code = await approveProgram(server, program, approver);
    await jsonOf(await calls.updateUser(server, alfa.session, member.id, { active: false }));
    const before = await tokenCount();
    await expectProgramRefused(await exchangeProgramCode(server, program, code), CODE_REFUSED);
    await expectProgramRefused(await refreshProgram(server, other, refreshToken), REFRESH_REFUSED);
    expect(await tokenCount()).toBe(before);
    // A used refresh token is taken again for 60 seconds. After them, only one that the refusal left unused works.
    server.clock.advance(MINUTE + SECOND);
    await jsonOf(await calls.updateUser(server, alfa.session, member.id, { active: true }));
    const tokens = await programTokensOf(await exchangeProgramCode(server, program, code));
    expect(await statusOf(tokens.access_token)).toBe(200);
    await programTokensOf(await refreshProgram(server, other, refreshToken));
    // A used code that comes back stops its tokens whatever the member's state.
    await jsonOf(await calls.updateUser(server, alfa.session, member.id, { active: false }));
    await expectProgramRefused(await exchangeProgramCode(server, program, code), CODE_USED);
    await jsonOf(await calls.updateUser(server, alfa.session, member.id, { active: true }));
    await expectNamesNobody(server, tokens.access_token);
  });

  describe("the grant type", () => {
    it.each(["foo", "password", "Authorization_Code", "Client_Credentials"])("%s is not supported, and the text names it", async (grant) => {
      await expectProgramRefused(await postAsProgram(server, TOKEN_PATH, program, { grant_type: grant }), unsupported(grant));
    });

    it("that holds markup comes back in plain text only, never as a page (D20, L24)", async () => {
      const grant = "<script>alert('marker-9f2c')</script>";
      const response = await postAsProgram(server, TOKEN_PATH, program, { grant_type: grant });
      const text = await response.clone().text();
      expect((JSON.parse(text) as { error_description: string }).error_description).toBe(`Grant type "${grant}" not supported`);
      expect(response.headers.get("content-type")).toBe(PROGRAM_PLAIN);
      await expectProgramRefused(response, unsupported(grant.replaceAll("/", "\\/")));
    });

    it("is required, as the code and the refresh token are", async () => {
      await expectProgramRefused(await postAsProgram(server, TOKEN_PATH, program, {}), GRANT_TYPE_MISSING);
      await expectProgramRefused(await postAsProgram(server, TOKEN_PATH, program, { grant_type: "" }), GRANT_TYPE_MISSING);
      await expectProgramRefused(await postAsProgram(server, TOKEN_PATH, program, { grant_type: "authorization_code" }), invalidProgramRequest("code is required."));
      await expectProgramRefused(await postAsProgram(server, TOKEN_PATH, program, { grant_type: "refresh_token", refresh_token: "" }), invalidProgramRequest("refresh_token is required."));
    });
  });

  it("repeats nothing of the request in an answer that a browser would show as a page (L24)", async () => {
    const marker = "marker-7d41";
    const used = await approveProgram(server, program, alfa);
    await programTokensOf(await exchangeProgramCode(server, program, used));
    const sent = { redirect_uri: `https://${marker}.example.com/`, code_verifier: marker, scope: marker, [marker]: marker, client_id: marker };
    const pages = [
      await exchangeProgramCode(server, program, used, sent),
      await postAsProgram(server, TOKEN_PATH, program, { grant_type: "refresh_token", refresh_token: marker, ...sent }),
      await postAsProgram(server, TOKEN_PATH, { clientId: "nfg_AbCd1234", clientSecret: marker }, { grant_type: marker, ...sent }),
    ];
    for (const page of pages) {
      expect(page.headers.get("content-type")).toBe(PROGRAM_HTML);
      const text = await page.text();
      expect(text).not.toContain(marker);
      expect(text).not.toContain(used);
      expect(text).not.toContain("nfg_");
    }
  });

  describe("the client", () => {
    const FORM = { grant_type: "refresh_token", refresh_token: "made-up" };

    it("proves itself with HTTP Basic alone: any other way, a wrong secret and an unknown client get one answer, with no challenge (D36, L20)", async () => {
      const wrong = { clientId: program.clientId, clientSecret: someCompatibleSecret() };
      await expectProgramRefused(await postAsProgram(server, TOKEN_PATH, undefined, FORM), INVALID_CLIENT);
      await expectProgramRefused(await postAsProgram(server, TOKEN_PATH, undefined, { ...FORM, client_id: program.clientId, client_secret: program.clientSecret }), INVALID_CLIENT);
      await expectProgramRefused(await postAsProgram(server, TOKEN_PATH, wrong, FORM), INVALID_CLIENT);
      await expectProgramRefused(await postAsProgram(server, TOKEN_PATH, { clientId: "nfg_AbCd1234", clientSecret: program.clientSecret }, FORM), INVALID_CLIENT);
      await expectProgramRefused(await postAsProgram(server, TOKEN_PATH, { clientId: program.clientId, clientSecret: other.clientSecret }, FORM), INVALID_CLIENT);
      await expectProgramRefused(await postAsProgram(server, TOKEN_PATH, undefined, FORM, { authorization: "Bearer x" }), INVALID_CLIENT);
      await expectProgramRefused(await postAsProgram(server, TOKEN_PATH, undefined, FORM, { authorization: basicHeader(program.clientId, program.clientSecret).toLowerCase() }), INVALID_CLIENT);
    });

    it("comes before the grant and the form: a wrong secret is told first", async () => {
      const wrong = { clientId: program.clientId, clientSecret: someCompatibleSecret() };
      await expectProgramRefused(await postAsProgram(server, TOKEN_PATH, wrong, { grant_type: "foo" }), INVALID_CLIENT);
      await expectProgramRefused(await postAsProgram(server, TOKEN_PATH, wrong, "grant_type=foo&grant_type=foo"), INVALID_CLIENT);
      await expectProgramRefused(await postAsProgram(server, TOKEN_PATH, wrong, "{}", { "content-type": "application/json" }), INVALID_CLIENT);
    });

    it("that is deleted no longer proves itself, and its code, its refresh token and its access token name nothing (L20)", async () => {
      const gone = await makeProgram(server, alfa.session, { name: "Det gamla programmet" });
      const tokens = await logInProgram(server, gone, alfa);
      const code = await approveProgram(server, gone, alfa);
      expect((await writeAs(server, alfa.session, "DELETE", `/v1/clients/${gone.clientId}`, undefined)).status).toBe(204);
      await expectProgramRefused(await exchangeProgramCode(server, gone, code), INVALID_CLIENT);
      await expectProgramRefused(await refreshProgram(server, gone, tokens.refresh_token), INVALID_CLIENT);
      await expectNamesNobody(server, tokens.access_token);
    });

    it("may prove itself in any letter case of the scheme", async () => {
      const code = await approveProgram(server, program, alfa);
      const authorization = basicHeader(program.clientId, program.clientSecret).replace("Basic", "bASIC");
      await programTokensOf(await postAsProgram(server, TOKEN_PATH, undefined, { grant_type: "authorization_code", code }, { authorization }));
    });
  });

  describe("the form", () => {
    it.each([
      ["another media type", '{"grant_type":"refresh_token"}', { "content-type": "application/json" }, "The body must be a form, application/x-www-form-urlencoded."],
      ["more than 100 parameters, empty ones too", `grant_type=refresh_token&refresh_token=a${"&".repeat(99)}`, {}, "The form holds more than 100 parameters."],
      ["half a million parameters in 1 MiB", "a&".repeat(512 * 1024), {}, "The form holds more than 100 parameters."],
      ["a parameter twice", "grant_type=refresh_token&refresh_token=a&refresh_token=a", {}, "A parameter is given more than once."],
      ["a grant type twice", "grant_type=refresh_token&refresh_token=a&grant_type=foo", {}, "A parameter is given more than once."],
      ["bytes that are no UTF-8", "grant_type=refresh_token&refresh_token=%FF", {}, "The form must be text in UTF-8, without U+0000."],
      ["U+0000", "grant_type=refresh_token&refresh_token=a%00", {}, "The form must be text in UTF-8, without U+0000."],
    ])("with %s is refused with a text of NortFox's own", async (_what, body, headers, text) => {
      await expectProgramRefused(await postAsProgram(server, TOKEN_PATH, program, body, headers), invalidProgramRequest(text));
    });

    it("with two faults is told the first, in the order that docs/api.md gives them", async () => {
      const verifier = `code_verifier=${someVerifier()}`;
      const elsewhere = `redirect_uri=${encodeURIComponent("https://elsewhere.example.com/callback")}`;
      const live = await approveProgram(server, program, alfa);
      const late = await approveProgram(server, other, alfa);
      const json = { "content-type": "application/json" };
      const send = async (body: string, headers: Readonly<Record<string, string>> = {}, client = program): Promise<Response> => postAsProgram(server, TOKEN_PATH, client, body, headers);
      const many = "&".repeat(100);
      await expectProgramRefused(await send(`a=%FF${many}`, json), invalidProgramRequest("The body must be a form, application/x-www-form-urlencoded."));
      await expectProgramRefused(await send(`grant_type=foo&a=1&a=2&b=%FF${many}`), invalidProgramRequest("The form holds more than 100 parameters."));
      await expectProgramRefused(await send("grant_type=foo&a=1&a=2&b=%FF"), invalidProgramRequest("The form must be text in UTF-8, without U+0000."));
      await expectProgramRefused(await send("a=1&a=2"), invalidProgramRequest("A parameter is given more than once."));
      await expectProgramRefused(await send(`code=${live}&${verifier}`), GRANT_TYPE_MISSING);
      await expectProgramRefused(await send(`grant_type=foo&code=${live}&${verifier}`), unsupported("foo"));
      await expectProgramRefused(await send(`grant_type=authorization_code&${verifier}`), invalidProgramRequest("code is required."));
      await expectProgramRefused(
        await send(`grant_type=authorization_code&code=${live}&${verifier}&${elsewhere}`),
        invalidProgramRequest("code_verifier was sent, but the authorization request had no code_challenge."),
      );
      // A code that no longer lives is told as that, whatever came with it.
      server.clock.advance(10 * MINUTE);
      await expectProgramRefused(await send(`grant_type=authorization_code&code=${late}&${verifier}`, {}, other), CODE_REFUSED);
    });

    it("of 100 parameters is read as any other (issue #268)", async () => {
      const code = await approveProgram(server, program, alfa);
      const others = Array.from({ length: 98 }, (_, index) => `&x${String(index)}=${String(index)}`).join("");
      await programTokensOf(await postAsProgram(server, TOKEN_PATH, program, `grant_type=authorization_code&code=${code}${others}`));
    });

    it("past 1 MiB gets 413 with no body, whoever sends it, and is not read further (D54)", async () => {
      for (const client of [program, undefined]) {
        const response = await postAsProgram(server, TOKEN_PATH, client, `grant_type=${"a".repeat(1024 * 1024)}`);
        expect(response.status).toBe(413);
        expect(await response.text()).toBe("");
        expect([...response.headers]).toEqual([["cache-control", "no-store"]]);
      }
      const whole = `grant_type=foo&x=`.padEnd(1024 * 1024, "a");
      await expectProgramRefused(await postAsProgram(server, TOKEN_PATH, program, whole), unsupported("foo"));
    });
  });

  it("answers no other method, no other path and no page of another site: each gets the app's 404", async () => {
    for (const [method, path] of [
      ["GET", TOKEN_PATH],
      ["HEAD", TOKEN_PATH],
      ["PUT", TOKEN_PATH],
      ["OPTIONS", TOKEN_PATH],
      ["POST", `${TOKEN_PATH}/`],
      ["POST", "/OAUTH-V1/token"],
    ] as const) {
      const response = await server.send(path, { method, headers: { origin: "https://elsewhere.example", "access-control-request-method": "POST" } });
      expect(response.status, `${method} ${path}`).toBe(404);
      if (method !== "HEAD") {
        expect((await response.json()) as ProblemBody).toMatchObject({ status: 404, code: "not-found" });
      }
      expect([...response.headers.keys()].filter((name) => name.startsWith("access-control-"))).toEqual([]);
    }
  });

  it("counts in no limit of the request's address: a program that serves many companies sends from one (D35)", async () => {
    const limited = signInApp(pool.database, { clock: testClock(server.clock.now()), options: { trustProxy: true } });
    for (let count = 0; count < 40; count += 1) {
      const response = await postAsProgram(limited, TOKEN_PATH, undefined, {}, { "x-forwarded-for": "198.51.100.7" });
      expect(response.status).toBe(400);
    }
    expect((await limited.send("/oauth-v1/auth", { method: "GET", headers: { "x-forwarded-for": "198.51.100.7" } })).status).toBe(400);
  });

  it("answers a fault of the server with the app's 500, once reported, which holds no secret of the request", async () => {
    const fault = new Error("The test's database is gone.");
    const broken = signInApp({ ...pool.database, lookup: () => Promise.reject(fault) }, { clock: testClock() });
    const code = newCompatibleCode();
    const response = await exchangeProgramCode(broken, program, code);
    expect(response.status).toBe(500);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect((await response.json()) as ProblemBody).toMatchObject({ status: 500, code: "internal-error" });
    expect(broken.reports).toEqual([fault]);
  });

  it("writes nothing in the behandlingshistorik or the Kontoaktivitet, since a token is no change of the company's (D46)", async () => {
    const counts = async (): Promise<unknown> =>
      (await superuser.query("SELECT (SELECT count(*) FROM access.events)::integer AS events, (SELECT count(*) FROM access.account_events)::integer AS account, (SELECT count(*) FROM audit.history)::integer AS history")).rows;
    const code = await approveProgram(server, program, alfa);
    const before = await counts();
    const tokens = await programTokensOf(await exchangeProgramCode(server, program, code));
    await programTokensOf(await refreshProgram(server, program, tokens.refresh_token));
    await expectProgramRefused(await exchangeProgramCode(server, program, code), CODE_USED);
    await expectProgramRefused(await refreshProgram(server, program, tokens.refresh_token), REFRESH_REFUSED);
    expect(await counts()).toEqual(before);
  });

  it("leaves no token in an answer that does not give it or in a report, and none in clear in the database", async () => {
    await server.app.afterAnswer.idle();
    expect(server.reports).toEqual([]);
    expectNoTokensButIssuedFromSignInApps();
    await expectNoSecretsAtRestFromSignInApps(db);
  });
});
