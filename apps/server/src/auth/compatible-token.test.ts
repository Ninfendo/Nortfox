// SPDX-License-Identifier: AGPL-3.0-only

// The token on the compatible API (issue #14, L8's first half; plan D57),
// through the server's own resolver. /3 reads Authorization: Bearer alone,
// never the session cookie. A request with no bearer token, one with HTTP
// Basic and one with only a cookie get 403 with 2000311 and capitalised
// keys. A bearer token that names no compatible access token gets 401 with
// {"message":"unauthorized"}, no code and no WWW-Authenticate. No compatible
// token is live before the slice's login (part 4b), so every bearer token
// gets the 401 here, and the database is never asked.

import { describe, expect, it } from "vitest";
import { buildTestApp, untouchedDatabase } from "../../test/api.ts";
import { compatibleTokenPrincipal } from "./compatible-token.ts";
import { SESSION_COOKIE } from "./cookies.ts";
import { credentialResolver } from "./resolver.ts";

/** 43 characters of a token's random part, made up. */
const RANDOM = "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v";

const NO_TOKEN = '{"ErrorInformation":{"Error":1,"Message":"Kan inte logga in, access-token eller client-secret saknas.","Code":2000311}}';

/** The app with the server's resolver, on a database that fails the test when it is asked. */
function app(): { readonly hono: ReturnType<typeof buildTestApp>["hono"]; readonly asked: readonly string[] } {
  const database = untouchedDatabase();
  const built = buildTestApp({ database, resolve: credentialResolver({ database, now: () => new Date("2090-03-15T10:00:00.000Z") }) });
  return { hono: built.hono, asked: database.asked };
}

async function answer(headers: Record<string, string>): Promise<{ status: number; headers: [string, string][]; text: string }> {
  const { hono, asked } = app();
  const response = await hono.request("/3/companyinformation", { headers });
  expect(asked).toEqual([]);
  return { status: response.status, headers: [...response.headers], text: await response.text() };
}

describe("the token on /3", () => {
  it.each([
    ["no Authorization", {}],
    ["HTTP Basic", { authorization: "Basic bmZnX0FiQ2QxMjM0OnNlY3JldA==" }],
    ["the Bearer scheme with no token", { authorization: "Bearer " }],
    ["only a session cookie", { cookie: `${SESSION_COOKIE}=nfs_${RANDOM}` }],
    ["only an Access-Token header, as the established API's older login sends it", { "access-token": "a-made-up-access-token" }],
  ])("gives %s 403 with 2000311 and capitalised keys, as application/json", async (_case, headers) => {
    expect(await answer(headers)).toEqual({
      status: 403,
      headers: [
        ["cache-control", "no-store"],
        ["content-type", "application/json"],
      ],
      text: NO_TOKEN,
    });
  });

  it.each([
    ["a made-up value", "Bearer x"],
    ["an API token of /v1", `Bearer nft_${RANDOM}`],
    ["an MCP client's access token", `Bearer nfo_${RANDOM}`],
    ["a session's token", `Bearer nfs_${RANDOM}`],
    ["a made-up JWT", "Bearer eyJhbGciOiJSUzI1NiJ9.eyJ0ZW5hbnRJZCI6MTAwMDAxfQ.c2lnbmF0dXJl"],
    ["the scheme in lower case", "bearer x"],
    ["two values", "Bearer x y"],
  ])("gives %s as the bearer token 401 with {\"message\":\"unauthorized\"}, no code and no WWW-Authenticate", async (_case, authorization) => {
    expect(await answer({ authorization, cookie: `${SESSION_COOKIE}=nfs_${RANDOM}` })).toEqual({
      status: 401,
      headers: [
        ["cache-control", "no-store"],
        ["content-type", "application/json"],
      ],
      text: '{"message":"unauthorized"}',
    });
  });
});

describe("credentialResolver on the compatible surface", () => {
  it("names no actor for a bearer token, an MCP token's or an API token's too, nor for a cookie, and asks the database nothing", async () => {
    const database = untouchedDatabase();
    const resolve = credentialResolver({ database, now: () => new Date("2090-03-15T10:00:00.000Z") });
    expect(await resolve(new Request("https://nortfox.example/3/me", { headers: { authorization: `Bearer nfo_${RANDOM}` } }), "compatible")).toBeUndefined();
    expect(await resolve(new Request("https://nortfox.example/3/me", { headers: { authorization: `Bearer nft_${RANDOM}` } }), "compatible")).toBeUndefined();
    expect(await resolve(new Request("https://nortfox.example/3/me", { headers: { cookie: `${SESSION_COOKIE}=nfs_${RANDOM}` } }), "compatible")).toBeUndefined();
    expect(database.asked).toEqual([]);
  });
});

describe("compatibleTokenPrincipal", () => {
  it("names no actor: no compatible token is live before the slice's login", async () => {
    expect(await compatibleTokenPrincipal()).toBeUndefined();
  });
});
