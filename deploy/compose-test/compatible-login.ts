// SPDX-License-Identifier: AGPL-3.0-only

// The compatible API through the compose stack (issue #14, P13; slice 2e).
// run.sh starts the install's compose file, with Caddy in front of the
// server, and runs this script against Caddy's HTTPS port, with Caddy's own
// root certificate in NODE_EXTRA_CA_CERTS. This is its first half, of the
// slice's parts 1 and 4a: no compatible client and no whole login yet. It
// checks, in order:
//
// 1. /3/companyinformation with no token answers the server's 403 with
//    2000311 as JSON through Caddy, never the web app's page, and a made-up
//    bearer token the server's 401.
// 2. A path under /3 in other letters, /3/CompanyInformation, reaches the
//    server, which answers its own 2000764.
// 3. /3x, and a path under /3 with a dot segment, /3/../v1/health, get the
//    web app's page: Caddy passes neither to the server.
// 4. /oauth-v1/auth with no client id answers the server's 400 with its
//    fixed text; the path in other letters, and /oauth-v1x, get the page.
// 5. Every answer carries the five browser headers.
//
// Part 4b of the slice adds the login: a client made in a session, the
// authorization step, the code, the token, the company read with it, a
// refresh and the revoke. It prints a line for each check that passed, and
// stops at the first that fails.

import { request } from "node:https";

/** A setting that run.sh gives the script. */
function setting(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") {
    throw new Error(`${name} is not set. run.sh sets it.`);
  }
  return value;
}

/** The install's origin, Caddy's HTTPS port on localhost. */
const ORIGIN = new URL(setting("NORTFOX_COMPOSE_ORIGIN"));

/** The headers that Caddy sets on every answer over HTTPS (deploy/caddy/Caddyfile; scripts/guards/deploy.ts). */
const BROWSER_HEADERS: readonly (readonly [string, string])[] = [
  ["strict-transport-security", "max-age=31536000"],
  [
    "content-security-policy",
    "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  ],
  ["x-frame-options", "DENY"],
  ["referrer-policy", "no-referrer"],
  ["x-content-type-options", "nosniff"],
];

function check(ok: boolean, problem: string): asserts ok {
  if (!ok) {
    throw new Error(`compose-test: ${problem}`);
  }
}

function passed(what: string): void {
  console.log(`compose-test: ok, ${what}`);
}

/** An answer as the script reads it. */
interface Answer {
  readonly status: number;
  readonly type: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly text: string;
}

/** A GET of `path` as it is, through Caddy: fetch would resolve a dot segment before it sends the request, so this goes through node:https. */
function get(path: string, headers: Readonly<Record<string, string>> = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const sent = request({ hostname: ORIGIN.hostname, port: ORIGIN.port, path, method: "GET", headers }, (answer) => {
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

function expectBrowserHeaders(path: string, answer: Answer): void {
  for (const [name, value] of BROWSER_HEADERS) {
    check(answer.headers[name] === value, `the answer to ${path} has ${name}: ${String(answer.headers[name])}, not ${value}.`);
  }
}

/** The server's own answer to `path`: its status, its body, and its type, application/json but at the authorization step. */
async function expectServer(path: string, headers: Readonly<Record<string, string>>, status: number, text: string, type = "application/json"): Promise<void> {
  const answer = await get(path, headers);
  check(answer.status === status, `${path} answered ${String(answer.status)}, not the server's ${String(status)}.`);
  check(answer.type === type, `${path} answered ${answer.type}, not the server's ${type}.`);
  check(answer.text === text, `${path} answered ${answer.text}, not the server's ${text}.`);
  check(answer.headers["cache-control"] === "no-store", `${path} answered without Cache-Control: no-store.`);
  expectBrowserHeaders(path, answer);
  passed(`${path} answers the server's ${String(status)}, with the five browser headers.`);
}

/** The web app's page for `path`: Caddy did not pass it to the server. */
async function expectPage(path: string): Promise<void> {
  const answer = await get(path);
  check(answer.status === 200 && answer.type.startsWith("text/html"), `${path} answered ${String(answer.status)} ${answer.type}, not the web app's page.`);
  expectBrowserHeaders(path, answer);
  passed(`${path} gets the web app's page, with the five browser headers.`);
}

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
await expectPage("/OAUTH-V1/auth");
await expectPage("/oauth-v1x");
passed("the compatible API answers through Caddy, and only on its own paths.");
