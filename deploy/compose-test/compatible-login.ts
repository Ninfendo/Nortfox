// SPDX-License-Identifier: AGPL-3.0-only

// The compatible API through the compose stack (issue #14, P13; slice 2e).
// run.sh starts the install's compose file, with Caddy in front of the
// server, and runs this script twice against Caddy's HTTPS port, with
// Caddy's own root certificate in NODE_EXTRA_CA_CERTS.
//
// `paths` runs first, before the install has a person. It checks, in order:
//
// 1. /3/companyinformation with no token answers the server's 403 with
//    2000311 as JSON through Caddy, never the web app's page, and a made-up
//    bearer token the server's 401.
// 2. A path under /3 in other letters, /3/CompanyInformation, reaches the
//    server, which answers its own 2000764.
// 3. /3x, and a path under /3 with a dot segment, /3/../v1/health, get the
//    web app's page: Caddy passes neither to the server.
// 4. /oauth-v1/auth with no client id answers the server's 400 with its
//    fixed text; the login's paths in other letters, and /oauth-v1x, get the
//    page.
// 5. Every answer carries the five browser headers.
//
// `login` runs once the person that mcp-login.ts made is there and the
// server's limits have started again. It is a whole login, as a program
// written for the established system makes it:
//
// 1. The person signs in with a password and a TOTP code, and registers the
//    program as a client in the company, in that browser session.
// 2. The program sends the person's browser to the authorization step, and
//    the person approves the request for the company, by the operations that
//    the web app's page calls. The browser goes back with a code and the
//    program's state.
// 3. The token step gives the program its tokens for the code. The access
//    token names the company's number, and reads the company on /3.
// 4. A refresh gives new tokens, and the first access token goes on.
// 5. A wrong secret is refused, with no challenge.
// 6. After the revoke, the refresh token is refused, and its access token
//    still reads.
//
// Every answer of the login's endpoints has its established status, content
// type and body, no-store and the five browser headers. The script then
// waits until the limit of this machine's address is full again, for the
// browser suite. The program is made up. It prints a line for each check
// that passed, and stops at the first that fails.

import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { request } from "node:https";
import { setTimeout as delay } from "node:timers/promises";
import { createClient, type Company, type NewClient, type Operations } from "@nortfox/client";
import { BROWSER_HEADERS, Browser, check, expectBrowserHeaders, passed, setting, totpCode, totpStep, type Person } from "./support.ts";

/** The install's origin, Caddy's HTTPS port on localhost. */
const ORIGIN = setting("NORTFOX_COMPOSE_ORIGIN");

/** An answer as `get` reads it. */
interface Answer {
  readonly status: number;
  readonly type: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly text: string;
}

/** A GET of `path` as it is, through Caddy: fetch would resolve a dot segment before it sends the request, so this goes through node:https. */
function get(path: string, headers: Readonly<Record<string, string>> = {}): Promise<Answer> {
  const { hostname, port } = new URL(ORIGIN);
  return new Promise((resolve, reject) => {
    const sent = request({ hostname, port, path, method: "GET", headers }, (answer) => {
      let text = "";
      answer.setEncoding("utf8");
      answer.on("data", (chunk: string) => {
        text += chunk;
      });
      answer.on("end", () => {
        resolve({ status: answer.statusCode ?? 0, type: String(answer.headers["content-type"]), headers: answer.headers, text });
      });
    });
    sent.on("error", reject);
    sent.end();
  });
}

function expectHeadersOf(path: string, answer: Answer): void {
  for (const [name, value] of BROWSER_HEADERS) {
    const found = answer.headers[name.toLowerCase()];
    check(found === value, `the answer to ${path} has ${name}: ${String(found)}, not ${value}.`);
  }
}

/** The server's own answer to `path`: its status, its body, and its type, application/json but at the authorization step. */
async function expectServer(path: string, headers: Readonly<Record<string, string>>, status: number, text: string, type = "application/json"): Promise<void> {
  const answer = await get(path, headers);
  check(answer.status === status, `${path} answered ${String(answer.status)}, not the server's ${String(status)}.`);
  check(answer.type === type, `${path} answered ${answer.type}, not the server's ${type}.`);
  check(answer.text === text, `${path} answered ${answer.text}, not the server's ${text}.`);
  check(answer.headers["cache-control"] === "no-store", `${path} answered without Cache-Control: no-store.`);
  expectHeadersOf(path, answer);
  passed(`${path} answers the server's ${String(status)}, with the five browser headers.`);
}

/** The web app's page for `path`: Caddy did not pass it to the server. */
async function expectPage(path: string): Promise<void> {
  const answer = await get(path);
  check(answer.status === 200 && answer.type.startsWith("text/html"), `${path} answered ${String(answer.status)} ${answer.type}, not the web app's page.`);
  expectHeadersOf(path, answer);
  passed(`${path} gets the web app's page, with the five browser headers.`);
}

/** The first run: which paths reach the server. */
async function thePaths(): Promise<void> {
  await expectServer(
    "/3/companyinformation",
    {},
    403,
    '{"ErrorInformation":{"Error":1,"Message":"Kan inte logga in, access-token eller client-secret saknas.","Code":2000311}}',
  );
  await expectServer("/3/companyinformation", { authorization: "Bearer a-made-up-token" }, 401, '{"message":"unauthorized"}');
  await expectServer("/3/CompanyInformation", {}, 400, String.raw`{"error":1,"message":"No such route.(method: GET, path: 3\/CompanyInformation)","code":2000764}`);
  await expectPage("/3x");
  await expectPage("/3/../v1/health");
  await expectServer("/oauth-v1/auth", {}, 400, "Invalid client: The client id supplied is invalid", "text/plain; charset=utf-8");
  for (const path of ["/OAUTH-V1/auth", "/OAUTH-V1/token", "/oauth-v1/Revoke", "/oauth-v1x"]) {
    await expectPage(path);
  }
  passed("the compatible API answers through Caddy, and only on its own paths.");
}

/** The established content types of a program's answers, byte for byte. */
const JSON_TYPE = "application/json";
const PAGE_TYPE = "text/html; charset=UTF-8";

/** Where the program says the browser comes back. Nothing listens there: the script takes the redirect itself. */
const REDIRECT_URI = "http://127.0.0.1:33419/callback";
/** The scopes that the program asks for, in this order. */
const SCOPES = ["bookkeeping", "companyinformation"] as const;
/** The program's state, with characters that a query gives a meaning, and letters outside ASCII. */
const STATE = "made up & state=1 + 100 % # åäö";

/** How many requests of the login count in the limit of this machine's address: the password, the TOTP code and the authorization step. The address gets one more each second. */
const COUNTED = 3;

const key = (): { readonly idempotencyKey: string } => ({ idempotencyKey: randomUUID() });

/** A code of the person's TOTP secret at a step that no sign-in has used, and keeps that step in the person's file for the browser suite. The server takes one step on each side of now. */
async function freshCode(file: string, person: Person): Promise<string> {
  let step = Math.max(totpStep(Date.now()), person.totpStepUsed + 1);
  while (step > totpStep(Date.now()) + 1) {
    await delay(1000);
    step = Math.max(totpStep(Date.now()), person.totpStepUsed + 1);
  }
  writeFileSync(file, JSON.stringify({ ...person, totpStepUsed: step }), { mode: 0o600 });
  return totpCode(person.totpSecret, step);
}

/** 1. The person signs in and registers the program in its company. */
async function theProgram(client: Operations): Promise<{ readonly company: Company; readonly program: NewClient }> {
  const file = setting("NORTFOX_E2E_PERSON");
  const person = JSON.parse(readFileSync(file, "utf8")) as Person;
  const signIn = await client.loginWithPassword({ identifier: person.email, password: person.password });
  check(signIn.outcome === "totp-required" && signIn.challenge !== undefined, `the password login answered ${signIn.outcome}, not the TOTP step.`);
  await client.verifyTotp({ challenge: signIn.challenge, code: await freshCode(file, person) });
  const company = (await client.listCompanies()).items[0]?.company;
  check(company !== undefined, "the person has no company: mcp-login.ts makes one.");
  await client.selectCompany({ companyId: company.id }, key());
  const program = await client.createClient(
    { name: "Testprogrammet i compose-testet", redirectUri: REDIRECT_URI, scopes: [...SCOPES], pkceRequired: false, serviceAccountsAllowed: false },
    key(),
  );
  check(/^nfg_[A-Za-z0-9]{8}$/.test(program.clientId) && /^nfx_[A-Za-z0-9]{28}$/.test(program.clientSecret), "the program got no client id or no secret in its form.");
  passed("the person registers a program in a browser session through Caddy.");
  return { company, program };
}

/** 2. The authorization step, and the person's approval for the company. Gives the code. */
async function theCode(browser: Browser, client: Operations, company: Company, program: NewClient): Promise<string> {
  const query = new URLSearchParams({ client_id: program.clientId, redirect_uri: REDIRECT_URI, scope: SCOPES.join(" "), state: STATE, access_type: "offline", response_type: "code" });
  const opened = await browser.fetch(`${ORIGIN}/oauth-v1/auth?${query.toString()}`, { method: "GET" });
  expectBrowserHeaders(opened, "/oauth-v1/auth");
  const page = new URL(opened.headers.get("location") ?? "", ORIGIN);
  const requestId = page.searchParams.get("request") ?? "";
  check(
    opened.status === 303 && `${page.origin}${page.pathname}` === `${ORIGIN}/oauth/authorize` && opened.headers.get("cache-control") === "no-store",
    `the authorization step answered ${String(opened.status)} to ${page.origin}${page.pathname}.`,
  );
  check(/^nfw_[A-Za-z0-9_-]{43}$/.test(requestId) && browser.cookies.has("__Host-nortfox-login"), "the authorization step gave no request with a login cookie.");
  const asked = await client.getAuthorizationRequest({ requestId });
  check(asked.kind === "compatible" && asked.clientName === program.name && asked.scopes.join(" ") === SCOPES.join(" "), "the request does not name the program and its scopes as asked.");
  const approved = await client.approveAuthorizationRequest({ requestId, companyId: company.id, scopes: asked.scopes }, key());
  const back = new URL(approved.redirectTo);
  const code = back.searchParams.get("code") ?? "";
  check(`${back.origin}${back.pathname}` === REDIRECT_URI, `the approval sends the browser to ${back.origin}${back.pathname}.`);
  check([...back.searchParams.keys()].join(" ") === "code state" && back.searchParams.get("state") === STATE, "the approval's redirect does not hold the code and the program's state alone.");
  check(/^nfe_[0-9a-f]{36}$/.test(code), "the approval gave no code in its form.");
  passed("the authorization step and the person's approval send the browser back with a code and the program's state.");
  return code;
}

/** Posts a form to an endpoint of the login, as the program does with HTTP Basic, and gives the answer's body after its status, its headers and, when `wanted` names one, its text. */
async function postForm(path: string, program: Pick<NewClient, "clientId" | "clientSecret">, form: Readonly<Record<string, string>>, wanted: { readonly status: number; readonly type: string; readonly text?: string }): Promise<string> {
  const answer = await fetch(`${ORIGIN}${path}`, {
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`${program.clientId}:${program.clientSecret}`, "utf8").toString("base64")}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(form).toString(),
  });
  const text = await answer.text();
  const what = `${path} with ${form["grant_type"] ?? "a refresh token"}`;
  check(answer.status === wanted.status, `${what} answered ${String(answer.status)}, not ${String(wanted.status)}.`);
  check(answer.headers.get("content-type") === wanted.type, `${what} answered ${String(answer.headers.get("content-type"))}, not ${wanted.type}.`);
  check(answer.headers.get("cache-control") === "no-store", `${what} answered without Cache-Control: no-store.`);
  check(answer.headers.get("www-authenticate") === null, `${what} answered a challenge in WWW-Authenticate.`);
  check(wanted.text === undefined || text === wanted.text, `${what} did not answer ${String(wanted.text)}.`);
  expectBrowserHeaders(answer, what);
  return text;
}

/** The two tokens of a good answer. */
interface Tokens {
  readonly access: string;
  readonly refresh: string;
}

/** 3, 4. The token step's good answer to a grant: its five members in the established order, and the tokens. */
async function tokensFor(program: NewClient, form: Readonly<Record<string, string>>): Promise<Tokens> {
  const text = await postForm("/oauth-v1/token", program, form, { status: 200, type: JSON_TYPE });
  const [, access, refresh] =
    /^\{"access_token":"(eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)","expires_in":3600,"token_type":"bearer","scope":"bookkeeping companyinformation","refresh_token":"(nfh_[0-9a-f]{36})"\}$/.exec(text) ?? [];
  check(access !== undefined && refresh !== undefined, `the token step's answer to ${String(form["grant_type"])} has not the established form.`);
  return { access, refresh };
}

/** The company as an access token reads it on /3. */
async function expectReads(access: string, company: Company, which: string): Promise<void> {
  const answer = await get("/3/companyinformation", { authorization: `Bearer ${access}` });
  check(answer.status === 200 && answer.type === JSON_TYPE, `/3/companyinformation with ${which} answered ${String(answer.status)} ${answer.type}.`);
  expectHeadersOf("/3/companyinformation", answer);
  const { CompanyInformation: read } = JSON.parse(answer.text) as { readonly CompanyInformation?: { readonly CompanyName?: unknown; readonly DatabaseNumber?: unknown } };
  check(read?.CompanyName === company.name && read.DatabaseNumber === company.databaseNumber, `/3/companyinformation with ${which} answered another company.`);
}

/** The second run: a whole login of a program. */
async function theLogin(): Promise<void> {
  const browser = new Browser(ORIGIN);
  const client = createClient({ baseUrl: ORIGIN, fetch: browser.fetch });
  const { company, program } = await theProgram(client);
  const code = await theCode(browser, client, company, program);

  const first = await tokensFor(program, { grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI });
  const claims = JSON.parse(Buffer.from(first.access.split(".")[1] ?? "", "base64url").toString("utf8")) as { readonly tenantId?: unknown };
  check(claims.tenantId === company.databaseNumber, "the access token does not name the company's number.");
  await expectReads(first.access, company, "the first access token");
  passed("the token step gives the program its tokens for the code, and the access token reads the company on /3.");

  const second = await tokensFor(program, { grant_type: "refresh_token", refresh_token: first.refresh });
  await expectReads(second.access, company, "the second access token");
  await expectReads(first.access, company, "the first access token after a refresh");
  passed("a refresh gives new tokens, and the first access token goes on.");

  const stranger = { clientId: program.clientId, clientSecret: `nfx_${"A".repeat(28)}` };
  await postForm("/oauth-v1/token", stranger, { grant_type: "refresh_token", refresh_token: second.refresh }, {
    status: 400,
    type: PAGE_TYPE,
    text: '{"error":"invalid_client","error_description":"The client credentials are invalid"}',
  });
  passed("a wrong secret is refused, with no challenge.");

  await postForm("/oauth-v1/revoke", program, { token_type_hint: "refresh_token", token: second.refresh }, { status: 200, type: PAGE_TYPE, text: '{"revoked":true}' });
  await postForm("/oauth-v1/token", program, { grant_type: "refresh_token", refresh_token: second.refresh }, {
    status: 400,
    type: PAGE_TYPE,
    text: '{"error":"invalid_grant","error_description":"Invalid refresh token"}',
  });
  await expectReads(second.access, company, "the access token of a revoked refresh token");
  passed("a revoked refresh token is refused, and the access token that came with it still reads.");

  await client.logout(key());
  await delay(COUNTED * 1000);
  passed("a program written for the established system logs in through Caddy, from the authorization step to the revoke.");
}

const RUNS: Readonly<Record<string, () => Promise<void>>> = { paths: thePaths, login: theLogin };

// A failure sets the exit code and lets the process end by itself, as in mcp-login.ts.
try {
  const run = RUNS[process.argv[2] ?? ""];
  check(run !== undefined, "compatible-login.ts takes one argument: paths or login.");
  await run();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
