// SPDX-License-Identifier: AGPL-3.0-only

// The token on the compatible API (issue #14, L8's first half; plan D57),
// through the server's own resolver. /3 reads Authorization: Bearer alone,
// never the session cookie. A request with no bearer token, one with HTTP
// Basic and one with only a cookie get 403 with 2000311 and capitalised
// keys. A bearer token that names no live compatible access token gets 401
// with {"message":"unauthorized"}, no code and no WWW-Authenticate. Only a
// value in the form of such a token, a JWT, is looked up: any other names no
// actor, and the database is not asked. The tokens of the login are in
// modules/compatible-api/login/tokens.db.test.ts.

import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildTestApp, emptyLookups, untouchedDatabase } from "../../test/api.ts";
import type { Channel, Database, LookupQueryable, LookupWork } from "../db/database.ts";
import { compatibleTokenPrincipal } from "./compatible-token.ts";
import { SESSION_COOKIE } from "./cookies.ts";
import { credentialResolver } from "./resolver.ts";

/** 43 characters of a token's random part, made up. */
const RANDOM = "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v";

/** A JWT that nobody issued. */
const MADE_UP_JWT = "eyJhbGciOiJSUzI1NiJ9.eyJ0ZW5hbnRJZCI6MTAwMDAxfQ.c2lnbmF0dXJl";

/** What the lookup of a value in a JWT's form asks the database. */
const LOOKED_UP: readonly unknown[] = ["lookup on compatible", expect.stringContaining("access.compatible_access_token_by_token(")];

const UNAUTHORIZED = {
  status: 401,
  headers: [
    ["cache-control", "no-store"],
    ["content-type", "application/json"],
  ],
  text: '{"message":"unauthorized"}',
};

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
    ["a compatible refresh token", `Bearer nfh_${"0".repeat(36)}`],
    ["a JWT cut after its claims", `Bearer ${MADE_UP_JWT.split(".").slice(0, 2).join(".")}`],
    ["the scheme in lower case", "bearer x"],
    ["two values", "Bearer x y"],
  ])("gives %s as the bearer token 401 with {\"message\":\"unauthorized\"}, no code and no WWW-Authenticate, and asks the database nothing", async (_case, authorization) => {
    expect(await answer({ authorization, cookie: `${SESSION_COOKIE}=nfs_${RANDOM}` })).toEqual(UNAUTHORIZED);
  });

  it("looks a made-up JWT up, and gives it the same 401", async () => {
    const { database, asked } = emptyLookups();
    const { hono } = buildTestApp({ database, resolve: credentialResolver({ database, now: () => new Date("2090-03-15T10:00:00.000Z") }) });
    const response = await hono.request("/3/companyinformation", { headers: { authorization: `Bearer ${MADE_UP_JWT}` } });
    expect({ status: response.status, headers: [...response.headers], text: await response.text() }).toEqual(UNAUTHORIZED);
    expect(asked).toEqual(LOOKED_UP);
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
  it("looks a token up on every call, on the channel of /3, and names no actor for one that the database does not know", async () => {
    const { database, asked } = emptyLookups();
    const at = new Date("2090-03-15T10:00:00.000Z");
    expect(await compatibleTokenPrincipal(database, MADE_UP_JWT, at)).toBeUndefined();
    expect(await compatibleTokenPrincipal(database, MADE_UP_JWT, at)).toBeUndefined();
    expect(asked).toEqual([...LOOKED_UP, ...LOOKED_UP]);
  });

  // The one membership function also needs an active identity, so only a lookup that gives the status by itself shows the token's own check.
  // "locked" stands for any status that is not active, such as one a later release adds.
  it.each([["deleted"], ["locked"]])("names no actor when the person of the token's consent has an identity that is %s, and goes no further than the lookup", async (status) => {
    const asked: string[] = [];
    const row = {
      token_id: randomUUID(),
      kind: "user",
      identity_id: randomUUID(),
      status,
      consent_id: randomUUID(),
      consent_company_id: randomUUID(),
      membership_id: randomUUID(),
      service_account_id: null,
      account_number: null,
      compatible_client_id: randomUUID(),
      client_id: "nfg_AbCd1234",
      client_name: "Orderprogrammet",
      scopes: ["companyinformation"],
      language: "sv",
    };
    const further = (what: string) => (): Promise<never> => Promise.reject(new Error(`The token names no actor, and the lookup went on to ${what}.`));
    const tx = {
      query: (text: string) => {
        asked.push(text);
        return Promise.resolve({ rows: [row] });
      },
      actAs: further("actAs"),
      enter: further("enter"),
    } as unknown as LookupQueryable;
    const database: Database = {
      ...untouchedDatabase(),
      lookup: async <T>(_channel: Channel, work: LookupWork<T>): Promise<T> => (await work(tx)).value,
    };
    expect(await compatibleTokenPrincipal(database, MADE_UP_JWT, new Date("2090-03-15T10:00:00.000Z"))).toBeUndefined();
    expect(asked).toEqual([expect.stringContaining("access.compatible_access_token_by_token(")]);
  });

  it("asks nothing for a value of another form", async () => {
    const database = untouchedDatabase();
    for (const token of ["", "x", `nfo_${RANDOM}`, `${MADE_UP_JWT}.x`]) {
      expect(await compatibleTokenPrincipal(database, token, new Date("2090-03-15T10:00:00.000Z"))).toBeUndefined();
    }
    expect(database.asked).toEqual([]);
  });
});
