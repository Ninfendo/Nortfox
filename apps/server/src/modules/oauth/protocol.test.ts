// SPDX-License-Identifier: AGPL-3.0-only

// What the OAuth endpoints share: how they read a request's parameters
// (RFC 6749, 3.1), the forms of a client id, a redirect URI, a scope list and
// a state, and how a redirect URI takes its parameters while its own query
// stays as the client wrote it (RFC 6749, 3.1.2).

import { SCOPES } from "@nortfox/contract";
import { describe, expect, it } from "vitest";
import { LIFETIMES, Params, isClientId, isRedirectUri, isState, newClientId, redirectUriMatches, scopesOf, withEncodedParams, withParams } from "./protocol.ts";

describe("Params", () => {
  const params = new Params(new URLSearchParams("a=1&b=&c=2&c=3&d=&d=4&e=&e="));

  it("gives a parameter's first value", () => {
    expect(params.get("a")).toBe("1");
    expect(params.get("c")).toBe("2");
  });

  it("takes a parameter sent without a value as if it were not sent", () => {
    expect(params.get("b")).toBeUndefined();
    expect(params.get("e")).toBeUndefined();
    expect(params.get("d")).toBe("4");
    expect(params.repeated(["d", "e"])).toBeUndefined();
  });

  it("names the first of the names that came more than once", () => {
    expect(params.repeated(["a", "c", "d"])).toBe("c");
    expect(params.repeated(["a", "b", "z"])).toBeUndefined();
  });

  it("counts a name with one value and one empty one as sent once, in either order", () => {
    const mixed = new Params(new URLSearchParams("a=&a=1&b=1&b=&c=1&c=&c=2"));
    expect([mixed.get("a"), mixed.get("b"), mixed.get("c")]).toEqual(["1", "1", "1"]);
    expect(mixed.repeated(["a", "b"])).toBeUndefined();
    expect(mixed.repeated(["a", "b", "c"])).toBe("c");
  });

  it("reads a form in one pass, however often a name comes", () => {
    const search = new URLSearchParams("a=1&".repeat(60_000));
    const from = performance.now();
    expect(new Params(search).repeated(["a"])).toBe("a");
    expect(performance.now() - from).toBeLessThan(4_000);
  }, 120_000);
});

describe("the client id", () => {
  it("is nfk_ and 22 characters of base64url, new each time", () => {
    const made = Array.from({ length: 50 }, newClientId);
    for (const id of made) {
      expect(id).toMatch(/^nfk_[A-Za-z0-9_-]{22}$/);
      expect(isClientId(id)).toBe(true);
    }
    expect(new Set(made).size).toBe(50);
  });

  it.each(["nfk_AAAAAAAAAAAAAAAAAAAAA", "nfk_AAAAAAAAAAAAAAAAAAAAAAA", "NFK_AAAAAAAAAAAAAAAAAAAAAA", "nfk_AAAAAAAAAAAAAAAAAAAAA=", "Testklienten", ""])("refuses %j", (id) => {
    expect(isClientId(id)).toBe(false);
  });
});

describe("a redirect URI", () => {
  it.each([
    "https://klient.example/callback",
    "https://klient.example",
    "https://klient.example:8443/a/b?c=d&e=f~g",
    "https://192.0.2.7/cb",
    "https://[2001:db8::1]:8443/cb",
    "http://127.0.0.1:33418/callback",
    "http://[::1]/callback",
    "http://localhost:6274/oauth/callback",
    "https://klient.example/callback?",
  ])("may be %s", (uri) => {
    expect(isRedirectUri(uri)).toBe(true);
  });

  it.each([
    "http://klient.example/callback",
    "http://127.0.0.2/callback",
    "https://klient.example/callback#here",
    "https://anna@klient.example/callback",
    "https://klient.example/call back",
    "https://klient.example/\"x\"",
    "https://-klient.example/cb",
    "https://[::::]/cb",
    "https://klient.example:99999/cb",
    "HTTPS://klient.example/cb",
    "com.example.klient:/callback",
    `https://klient.example/${"a".repeat(1978)}`,
  ])("is never %s", (uri) => {
    expect(isRedirectUri(uri)).toBe(false);
  });
});

// RFC 8252 7.3 and OAuth 2.1: a loopback redirect URI matches with any port,
// or none; every other part, and every other URI, character for character.
describe("redirectUriMatches", () => {
  it.each([
    ["https://klient.example/callback", "https://klient.example/callback"],
    ["http://127.0.0.1:33418/callback", "http://127.0.0.1:50123/callback"],
    ["http://127.0.0.1:33418/callback", "http://127.0.0.1/callback"],
    ["http://127.0.0.1/callback", "http://127.0.0.1:1/callback"],
    ["http://[::1]:8080/cb?app=x", "http://[::1]/cb?app=x"],
    ["http://localhost", "http://localhost:4711"],
    ["http://localhost/", "http://localhost:4711/"],
  ])("takes %s for %s", (registered, asked) => {
    expect(redirectUriMatches(registered, asked)).toBe(true);
  });

  it.each([
    ["https://klient.example/callback", "https://klient.example:443/callback"],
    ["https://klient.example/callback", "https://klient.example:8443/callback"],
    ["http://127.0.0.1:33418/callback", "http://localhost:33418/callback"],
    ["http://127.0.0.1:33418/callback", "https://127.0.0.1:33418/callback"],
    ["http://127.0.0.1:33418/callback", "http://127.0.0.1:33418/callback/"],
    ["http://127.0.0.1:33418/callback", "http://127.0.0.1:50123/callback?x=1"],
    ["http://127.0.0.1:33418/callback", "http://127.0.0.1:/callback"],
    ["http://127.0.0.1:33418/callback", "http://127.0.0.1:123456/callback"],
    ["http://127.0.0.1:33418/callback", "http://127.0.0.1.example:33418/callback"],
    ["http://localhost", "http://localhost.example"],
    // The loopback exception is http's alone: https to a loopback host stays exact, port and all.
    ["https://127.0.0.1:8443/cb", "https://127.0.0.1:9443/cb"],
    ["https://127.0.0.1:8443/cb", "https://127.0.0.1/cb"],
    ["https://localhost/cb", "https://localhost:8443/cb"],
    ["https://[::1]:8443/cb", "https://[::1]:9443/cb"],
  ])("refuses %s for %s", (registered, asked) => {
    expect(redirectUriMatches(registered, asked)).toBe(false);
  });
});

describe("withParams", () => {
  const added = { error: "invalid_request", state: "a b&c", iss: "https://nortfox.example" };
  const query = "error=invalid_request&state=a+b%26c&iss=https%3A%2F%2Fnortfox.example";

  it("adds a query to a URI that has none", () => {
    expect(withParams("http://127.0.0.1:33418/callback", added)).toBe(`http://127.0.0.1:33418/callback?${query}`);
  });

  it("adds its parameters after the URI's own query, which stays as it is", () => {
    expect(withParams("https://klient.example/cb?next=/a~b", added)).toBe(`https://klient.example/cb?next=/a~b&${query}`);
  });

  it("adds no separator after a query that ends with one", () => {
    expect(withParams("https://klient.example/cb?", added)).toBe(`https://klient.example/cb?${query}`);
    expect(withParams("https://klient.example/cb?x=1&", added)).toBe(`https://klient.example/cb?x=1&${query}`);
  });
});

// A compatible client's redirect (slice 2e, D22): every value comes back byte for byte, so a program that decodes only
// percent signs reads a space as one that decodes a form does.
describe("withEncodedParams", () => {
  const added = { error: "access_denied", error_description: "Not licensed for requested scope", state: "a b&c=d+e#f%20å/?" };
  const query = "error=access_denied&error_description=Not%20licensed%20for%20requested%20scope&state=a%20b%26c%3Dd%2Be%23f%2520%C3%A5%2F%3F";

  it("writes each value percent-encoded as UTF-8, a space as %20, in the parameters' order", () => {
    expect(withEncodedParams("https://program.example.com/callback", added)).toBe(`https://program.example.com/callback?${query}`);
    expect(Object.fromEntries(new URL(withEncodedParams("https://program.example.com/callback", added)).searchParams)).toEqual(added);
  });

  it("keeps the URI's own query before them, and adds no separator after one that ends with it", () => {
    expect(withEncodedParams("https://program.example.com/cb?next=/a~b", added)).toBe(`https://program.example.com/cb?next=/a~b&${query}`);
    expect(withEncodedParams("https://program.example.com/cb?", added)).toBe(`https://program.example.com/cb?${query}`);
    expect(withEncodedParams("https://program.example.com/cb?x=1&", added)).toBe(`https://program.example.com/cb?x=1&${query}`);
  });
});

describe("scopesOf", () => {
  it("gives the scopes of SCOPES that the text names, each once, in SCOPES's order", () => {
    expect(scopesOf("profile companyinformation")).toEqual(["companyinformation", "profile"]);
    expect(scopesOf("users  users profile")).toEqual(["profile", "users"]);
    expect(scopesOf(SCOPES.join(" "))).toEqual([...SCOPES]);
  });

  it.each(["", "   ", "offline_access", "Profile", "profile openid", "profile,users"])("gives nothing for %j", (text) => {
    expect(scopesOf(text)).toBeUndefined();
  });
});

describe("isState", () => {
  it.each(["s", "made-up state with spaces ~!", "x".repeat(1000)])("takes %j", (state) => {
    expect(isState(state)).toBe(true);
  });

  it.each(["", "x".repeat(1001), "tillstånd", "a\nb", "a\tb"])("refuses %j", (state) => {
    expect(isState(state)).toBe(false);
  });
});

describe("LIFETIMES", () => {
  it("are open point 9's: the request and the code 10 minutes, the access token an hour, the refresh token 45 days", () => {
    expect(LIFETIMES).toEqual({ requestMinutes: 10, codeMinutes: 10, accessTokenSeconds: 3600, refreshTokenDays: 45, refreshReuseSeconds: 60 });
  });
});
