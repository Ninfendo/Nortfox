// SPDX-License-Identifier: AGPL-3.0-only

// The web app's files through Caddy (slice 2d, part 3b; plan 2.16; issue #13
// L2, L3 and I38's half). run.sh runs it against Caddy's HTTPS port, with
// Caddy's own root certificate in NODE_EXTRA_CA_CERTS, once the server is up
// again at the end of the compose test. It checks, in order:
//
// 1. The page carries the web app's Content-Security-Policy and the other
//    four browser headers, and no-cache, so an upgrade shows at once.
// 2. A hashed file that the page loads is cached for a year, as immutable,
//    and its br copy is served to a browser that takes br. A hashed file
//    that does not exist gets 404 with no-cache, never the page.
// 3. The token pages' paths answer the page: /invitations/<token>,
//    /password-reset/<token> and /oauth/authorize, and so does the link
//    page's, /me/oidc/<provider>/callback (issue #148, L5).
// 4. A brand logo that the folder lacks, and any other name under
//    /brand-logos/, get 404, never the page, and not with a logo's SVG
//    type, which goes only with a file that is there. The made-up logo
//    that run.sh put in the test's logo folder is served as it is, with
//    UTF-8 as its charset, no-cache, with the logo path's own CSP, which
//    keeps frame-ancestors 'none'.
// 5. A POST form in UTF-8 to an OIDC sign-in's callback, as Apple sends it,
//    gets the server's answer, not Caddy's 405 or the page: a 303 to the GET
//    callback at the install's origin, with only the code and the state. So
//    does the one to Apple's link callback, whose 303 goes to the link page
//    (issue #148, L5).
//
// The token, the code and the state are made up. It prints a line for each
// check that passed, and stops at the first that fails.

import { readFileSync } from "node:fs";
import { join } from "node:path";

/** A setting that run.sh gives the script. */
function setting(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") {
    throw new Error(`${name} is not set. run.sh sets it.`);
  }
  return value;
}

/** The install's origin, Caddy's HTTPS port on localhost. */
const ORIGIN = setting("NORTFOX_COMPOSE_ORIGIN");
/** The test's logo folder, which holds google.svg alone. */
const LOGOS = setting("NORTFOX_TEST_LOGOS");

/** The web app's CSP (deploy/caddy/Caddyfile; scripts/guards/deploy.ts). */
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
/** The logo path's own CSP. */
const LOGO_CSP = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; sandbox";
/** A logo's type, with UTF-8 as its charset, which wins over the encoding that the file's XML declaration names. */
const LOGO_TYPE = "image/svg+xml; charset=utf-8";
/** The other four headers that Caddy sets on every answer over HTTPS. */
const OTHER_HEADERS: readonly (readonly [string, string])[] = [
  ["Strict-Transport-Security", "max-age=31536000"],
  ["X-Frame-Options", "DENY"],
  ["Referrer-Policy", "no-referrer"],
  ["X-Content-Type-Options", "nosniff"],
];

function check(ok: boolean, problem: string): asserts ok {
  if (!ok) {
    throw new Error(`web: ${problem}`);
  }
}

function passed(what: string): void {
  console.log(`web: ok, ${what}`);
}

/** The answer's media type, without its parameters. */
function mediaTypeOf(answer: Response): string {
  return (answer.headers.get("content-type") ?? "").replace(/;.*$/s, "").trim().toLowerCase();
}

/** Checks the answer's CSP and the other four headers. */
function expectHeaders(answer: Response, path: string, csp: string): void {
  check(answer.headers.get("content-security-policy") === csp, `${path} carries the CSP ${String(answer.headers.get("content-security-policy"))}, not ${csp}.`);
  for (const [name, value] of OTHER_HEADERS) {
    check(answer.headers.get(name) === value, `${path} carries ${name} ${String(answer.headers.get(name))}, not ${value}.`);
  }
}

/** Checks that the answer is a 404 with no-cache, not the web app's page, and not labelled as a logo: the SVG type goes only with a file that is there (#162). */
async function expectMissing(path: string): Promise<void> {
  const answer = await fetch(`${ORIGIN}${path}`);
  const body = await answer.text();
  check(answer.status === 404, `${path} answers ${String(answer.status)}, not 404.`);
  check(answer.headers.get("cache-control") === "no-cache", `${path} carries Cache-Control ${String(answer.headers.get("cache-control"))}, not no-cache.`);
  check(mediaTypeOf(answer) !== "text/html" && !body.includes("<title>NortFox</title>"), `${path} answers the web app's page in place of 404.`);
  check(mediaTypeOf(answer) !== "image/svg+xml", `${path} answers 404 as ${String(answer.headers.get("content-type"))}, a logo's type.`);
}

async function thePage(): Promise<string> {
  const answer = await fetch(`${ORIGIN}/`);
  const page = await answer.text();
  check(answer.status === 200 && page.includes("<title>NortFox</title>"), `/ answers ${String(answer.status)}, not the web app's page.`);
  expectHeaders(answer, "/", CSP);
  check(answer.headers.get("cache-control") === "no-cache", `/ carries Cache-Control ${String(answer.headers.get("cache-control"))}, not no-cache.`);
  passed("the page carries the web app's CSP, the other four headers and no-cache.");
  return page;
}

async function theAssets(page: string): Promise<void> {
  const script = /src="(\/assets\/index-[\w-]+\.js)"/.exec(page)?.[1];
  check(script !== undefined, "the page loads no hashed script under /assets/.");
  const answer = await fetch(`${ORIGIN}${script}`, { headers: { "accept-encoding": "br" } });
  await answer.body?.cancel();
  check(answer.status === 200, `${script} answers ${String(answer.status)}, not 200.`);
  check(answer.headers.get("cache-control") === "public, max-age=31536000, immutable", `${script} carries Cache-Control ${String(answer.headers.get("cache-control"))}.`);
  check(answer.headers.get("content-encoding") === "br", `${script} comes with Content-Encoding ${String(answer.headers.get("content-encoding"))}, not its br copy.`);
  expectHeaders(answer, script, CSP);
  passed("a hashed file is cached for a year, as immutable, and comes as its br copy.");
  await expectMissing("/assets/missing.js");
  await expectMissing("/assets/index-missing.css");
  passed("a hashed file that does not exist gets 404 with no-cache, never the page.");
}

async function theTokenPages(): Promise<void> {
  for (const path of ["/invitations/made-up-token", "/password-reset/made-up-token", "/oauth/authorize", "/me/oidc/google/callback"]) {
    const answer = await fetch(`${ORIGIN}${path}`);
    const page = await answer.text();
    check(answer.status === 200 && mediaTypeOf(answer) === "text/html" && page.includes("<title>NortFox</title>"), `${path} answers ${String(answer.status)}, not the web app's page.`);
    check(answer.headers.get("cache-control") === "no-cache", `${path} carries Cache-Control ${String(answer.headers.get("cache-control"))}, not no-cache.`);
  }
  passed("the token pages' paths and the link page's answer the web app's page.");
}

async function theLogos(): Promise<void> {
  await expectMissing("/brand-logos/microsoft.svg");
  await expectMissing("/brand-logos/other.svg");
  await expectMissing("/brand-logos/");
  passed("a missing logo and any other name under /brand-logos/ get 404, never the page and never as SVG.");
  const answer = await fetch(`${ORIGIN}/brand-logos/google.svg`);
  const body = await answer.text();
  check(answer.status === 200 && body === readFileSync(join(LOGOS, "google.svg"), "utf8"), `/brand-logos/google.svg answers ${String(answer.status)}, not the made-up logo.`);
  check(answer.headers.get("content-type") === LOGO_TYPE, `/brand-logos/google.svg answers ${String(answer.headers.get("content-type"))}, not ${LOGO_TYPE}.`);
  check(answer.headers.get("cache-control") === "no-cache", `/brand-logos/google.svg carries Cache-Control ${String(answer.headers.get("cache-control"))}, not no-cache.`);
  expectHeaders(answer, "/brand-logos/google.svg", LOGO_CSP);
  passed("the made-up logo is served as it is, in UTF-8, no-cache, with the logo path's own CSP.");
}

/** Posts a form as Apple does to the server's `path`, and checks that the 303 goes to `page` with only the code and the state. */
async function appleReturn(what: string, path: string, page: string): Promise<void> {
  const code = `made-up-code-${String(Date.now())}`;
  const state = `made-up-state-${String(Date.now())}`;
  const answer = await fetch(`${ORIGIN}${path}`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded; charset=UTF-8" },
    body: new URLSearchParams({ code, state, user: '{"name":{"firstName":"Made","lastName":"Up"}}' }).toString(),
  });
  await answer.body?.cancel();
  check(answer.status === 303, `a POST form to ${path} answers ${String(answer.status)}, not the server's 303.`);
  const wanted = `${ORIGIN}${page}?${new URLSearchParams({ code, state }).toString()}`;
  check(answer.headers.get("location") === wanted, `the 303 of a POST form to ${path} goes to ${String(answer.headers.get("location"))}, not ${wanted}.`);
  passed(`a POST form to ${what}, as Apple sends it, gets the server's 303 to ${page} with only the code and the state.`);
}

async function main(): Promise<void> {
  await theAssets(await thePage());
  await theTokenPages();
  await theLogos();
  await appleReturn("an OIDC sign-in's callback", "/v1/auth/oidc/apple/callback", "/v1/auth/oidc/apple/callback");
  await appleReturn("Apple's link callback", "/v1/me/oidc/apple/callback", "/me/oidc/apple/callback");
}

// A failure sets the exit code and lets the process end by itself, as in mcp-login.ts.
try {
  await main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
