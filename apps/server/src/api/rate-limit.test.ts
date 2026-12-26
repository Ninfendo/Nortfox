// SPDX-License-Identifier: AGPL-3.0-only

// The limit per address on the work that anyone may ask for (plan 2.20,
// choice 23): every operation that runs before sign-in, every OAuth endpoint
// and every metadata document of the MCP login. Each address gets 20 such
// requests at once, and one more each second; an IPv6 address counts with
// its /64, since one host holds a whole /64. The 21st request gets 429
// too-many-requests with Retry-After, before anything else of it is read.
// The server reads the address from the socket, and from the hop that the
// proxy adds to X-Forwarded-For only when NORTFOX_TRUST_PROXY says that a
// proxy stands in front of it (deploy/README.md). The BankID sign-in's
// collect and cancel with a login cookie count in the bucket of their cookie
// instead, beside a looser one of the address (slice 2f). Every address is
// from the ranges kept for documentation (RFC 5737 and RFC 3849).

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { TEST_PUBLIC_ORIGIN, bearer, buildTestApp, principalOf, testResolver } from "../../test/api.ts";
import { SHAPES_REGISTRY, fakeDatabase, shapeLog, shapesHandlers, type ShapeLog } from "../../test/shapes.ts";
import type { ServerApp } from "../app.ts";
import { REGISTRY } from "@nortfox/contract";
import {
  LOGIN_COOKIE_ADDRESS_LIMIT,
  LOGIN_COOKIE_IDLE_MS,
  LOGIN_COOKIE_LIMIT,
  LOGIN_COOKIE_OPERATIONS,
  MAX_BUCKETS,
  REQUEST_LIMIT,
  RequestLimiter,
  addressLimit,
  bucketOf,
  clientAddress,
  requestLimiters,
} from "./rate-limit.ts";

/** A clock that a test moves by hand. */
function handClock(start = Date.parse("2090-03-15T10:00:00.000Z")): { readonly now: () => Date; set(ms: number): void; advance(ms: number): void } {
  let at = start;
  return {
    now: () => new Date(at),
    set: (ms) => {
      at = ms;
    },
    advance: (ms) => {
      at += ms;
    },
  };
}

/** The bindings that give the server a request's socket address, as @hono/node-server does. */
function socket(remoteAddress: string): { incoming: { socket: { remoteAddress: string } } } {
  return { incoming: { socket: { remoteAddress } } };
}

describe("RequestLimiter", () => {
  it("holds the production limit: 20 requests at once, and one more a second", () => {
    expect(REQUEST_LIMIT).toEqual({ capacity: 20, refillPerSecond: 1 });
    expect(MAX_BUCKETS).toBe(10_000);
  });

  it("gives a bucket 20 requests at once, and refuses the 21st with the whole seconds to wait", () => {
    const clock = handClock();
    const limiter = new RequestLimiter(clock.now);
    for (let count = 0; count < 20; count += 1) {
      expect(limiter.take("192.0.2.1")).toEqual({ ok: true });
    }
    expect(limiter.take("192.0.2.1")).toEqual({ ok: false, retryAfterSeconds: 1 });
    expect(limiter.take("192.0.2.1")).toEqual({ ok: false, retryAfterSeconds: 1 });
  });

  it("refills one request a second, part by part, and never holds more than 20", () => {
    const clock = handClock();
    const limiter = new RequestLimiter(clock.now);
    for (let count = 0; count < 20; count += 1) {
      limiter.take("192.0.2.1");
    }
    clock.advance(500);
    expect(limiter.take("192.0.2.1")).toEqual({ ok: false, retryAfterSeconds: 1 });
    clock.advance(500);
    expect(limiter.take("192.0.2.1")).toEqual({ ok: true });
    expect(limiter.take("192.0.2.1")).toEqual({ ok: false, retryAfterSeconds: 1 });
    clock.advance(3000);
    for (let count = 0; count < 3; count += 1) {
      expect(limiter.take("192.0.2.1")).toEqual({ ok: true });
    }
    expect(limiter.take("192.0.2.1").ok).toBe(false);
    clock.advance(60 * 60 * 1000);
    for (let count = 0; count < 20; count += 1) {
      expect(limiter.take("192.0.2.1")).toEqual({ ok: true });
    }
    expect(limiter.take("192.0.2.1").ok).toBe(false);
  });

  it("gives the seconds until the next request comes, rounded up, at a slower refill", () => {
    const clock = handClock();
    const limiter = new RequestLimiter(clock.now, { capacity: 2, refillPerSecond: 0.25 });
    expect(limiter.take("192.0.2.1").ok).toBe(true);
    expect(limiter.take("192.0.2.1").ok).toBe(true);
    expect(limiter.take("192.0.2.1")).toEqual({ ok: false, retryAfterSeconds: 4 });
    clock.advance(1500);
    expect(limiter.take("192.0.2.1")).toEqual({ ok: false, retryAfterSeconds: 3 });
    clock.advance(2500);
    expect(limiter.take("192.0.2.1")).toEqual({ ok: true });
  });

  it("keeps each bucket apart", () => {
    const limiter = new RequestLimiter(handClock().now);
    for (let count = 0; count < 20; count += 1) {
      limiter.take("192.0.2.1");
    }
    expect(limiter.take("192.0.2.1").ok).toBe(false);
    expect(limiter.take("192.0.2.2")).toEqual({ ok: true });
  });

  it("refills nothing while the clock goes back", () => {
    const clock = handClock();
    const limiter = new RequestLimiter(clock.now);
    for (let count = 0; count < 20; count += 1) {
      limiter.take("192.0.2.1");
    }
    clock.advance(-5000);
    expect(limiter.take("192.0.2.1").ok).toBe(false);
    clock.advance(1000);
    expect(limiter.take("192.0.2.1").ok).toBe(false);
  });

  it("holds at most its number of buckets, and lets go of the one used longest ago", () => {
    const clock = handClock();
    const limiter = new RequestLimiter(clock.now, REQUEST_LIMIT, 3);
    for (let count = 0; count < 20; count += 1) {
      limiter.take("192.0.2.1");
      limiter.take("192.0.2.2");
    }
    limiter.take("192.0.2.3");
    // 192.0.2.1 is used again, so 192.0.2.2 is now the one used longest ago.
    expect(limiter.take("192.0.2.1").ok).toBe(false);
    expect(limiter.size).toBe(3);
    limiter.take("192.0.2.4");
    expect(limiter.size).toBe(3);
    expect(limiter.take("192.0.2.2")).toEqual({ ok: true });
    expect(limiter.size).toBe(3);
    expect(limiter.take("192.0.2.1").ok).toBe(false);
  });
});

describe("the bucket of a login cookie (slice 2f, the owner's answer 8)", () => {
  it("gives each login cookie 20 at once and one more a second, beside a cap per address of 300 at once and 10 more a second, and drops an idle cookie's bucket after 10 minutes", () => {
    expect(LOGIN_COOKIE_LIMIT).toEqual({ capacity: 20, refillPerSecond: 1 });
    expect(LOGIN_COOKIE_ADDRESS_LIMIT).toEqual({ capacity: 300, refillPerSecond: 10 });
    expect(LOGIN_COOKIE_IDLE_MS).toBe(10 * 60 * 1000);
  });

  it("names operations of the registry that run before sign-in: the sign-in's collect and cancel", () => {
    expect([...LOGIN_COOKIE_OPERATIONS]).toEqual(["collectBankIdLogin", "cancelBankIdLogin"]);
    for (const id of LOGIN_COOKIE_OPERATIONS) {
      expect(REGISTRY.find((operation) => operation.operationId === id)?.["x-nortfox"].permission, id).toBe("none");
    }
  });

  it("drops a bucket that no request used for its idle time, so an idle cookie holds no memory, and keeps one in use", () => {
    const clock = handClock();
    const limiter = new RequestLimiter(clock.now, LOGIN_COOKIE_LIMIT, MAX_BUCKETS, LOGIN_COOKIE_IDLE_MS);
    limiter.take("idle");
    clock.advance(60_000);
    limiter.take("used");
    expect(limiter.size).toBe(2);
    clock.advance(LOGIN_COOKIE_IDLE_MS - 60_000);
    limiter.take("used");
    // The idle bucket was last used 10 minutes ago: the next take lets it go.
    expect(limiter.size).toBe(1);
    clock.advance(LOGIN_COOKIE_IDLE_MS - 1);
    limiter.take("other");
    expect(limiter.size).toBe(2);
    // A limiter with no idle time keeps every bucket.
    const keeping = new RequestLimiter(clock.now);
    keeping.take("a");
    clock.advance(24 * 60 * 60 * 1000);
    keeping.take("b");
    expect(keeping.size).toBe(2);
  });

  // The server's own buckets (requestLimiters), as app.ts makes them: no answer shows the key or the idle drop, so the test reads the limiters.
  it("keeps the server's bucket of a login cookie by the cookie's SHA-256, never the cookie, and lets it go after 10 idle minutes, while the address's buckets stay", () => {
    const clock = handClock();
    const limiters = requestLimiters(clock.now);
    const limit = addressLimit(limiters, false);
    const login = `nfl_${"A".repeat(43)}`;
    const request = new Request("http://localhost/v1/auth/bankid/order/collect", { headers: { cookie: `__Host-nortfox-login=${login}` } });
    for (let count = 0; count < 20; count += 1) {
      expect(limit(request, socket("192.0.2.1"), "collectBankIdLogin")).toBeUndefined();
    }
    expect(limit(request, socket("192.0.2.1"), "collectBankIdLogin")?.status).toBe(429);
    expect(limiters.loginCookie.size).toBe(1);
    // The one bucket is the hash's, and empty; the cookie in clear has none, so its take finds a full one.
    expect(limiters.loginCookie.take(createHash("sha256").update(login, "utf8").digest("base64url"))).toEqual({ ok: false, retryAfterSeconds: 1 });
    expect(limiters.loginCookie.take(login)).toEqual({ ok: true });
    // The idle drop, on a new set of the server's buckets.
    const fresh = requestLimiters(clock.now);
    fresh.loginCookie.take("idle");
    fresh.address.take("192.0.2.1");
    fresh.loginCookieAddress.take("192.0.2.1");
    clock.advance(LOGIN_COOKIE_IDLE_MS - 1);
    fresh.loginCookie.take("used");
    expect(fresh.loginCookie.size).toBe(2);
    clock.advance(1);
    fresh.loginCookie.take("other");
    expect(fresh.loginCookie.size).toBe(2);
    fresh.address.take("192.0.2.2");
    fresh.loginCookieAddress.take("192.0.2.2");
    expect(fresh.address.size).toBe(2);
    expect(fresh.loginCookieAddress.size).toBe(2);
  });
});

describe("bucketOf", () => {
  it("gives an IPv4 address as it is", () => {
    expect(bucketOf("192.0.2.1")).toBe("192.0.2.1");
    expect(bucketOf("198.51.100.200")).toBe("198.51.100.200");
  });

  it.each([
    ["2001:db8:1:2::1", "2001:0db8:0001:0002::/64"],
    ["2001:db8:1:2:ffff:eeee:dddd:cccc", "2001:0db8:0001:0002::/64"],
    ["2001:0DB8:0001:0002:0000:0000:0000:0001", "2001:0db8:0001:0002::/64"],
    ["2001:db8::1", "2001:0db8:0000:0000::/64"],
    ["2001:db8:0:0:1::", "2001:0db8:0000:0000::/64"],
    ["::1", "0000:0000:0000:0000::/64"],
    ["::", "0000:0000:0000:0000::/64"],
    ["2001:db8:a:b:c:d:192.0.2.1", "2001:0db8:000a:000b::/64"],
    ["::ffff:192.0.2.1", "0000:0000:0000:0000::/64"],
    ["fe80::1%eth0", "fe80:0000:0000:0000::/64"],
  ])("gives the IPv6 address %s its /64, %s", (address, bucket) => {
    expect(bucketOf(address)).toBe(bucket);
  });

  it("keeps two /64s apart", () => {
    expect(bucketOf("2001:db8:1:2::1")).not.toBe(bucketOf("2001:db8:1:3::1"));
  });
});

describe("clientAddress", () => {
  const plain = new Headers();
  const forwarded = new Headers({ "x-forwarded-for": "203.0.113.9, 198.51.100.7" });

  it("reads the socket's address, an IPv4 client's in the IPv4-mapped form as IPv4", () => {
    expect(clientAddress(plain, socket("192.0.2.1"), false)).toBe("192.0.2.1");
    expect(clientAddress(plain, socket("::ffff:192.0.2.1"), false)).toBe("192.0.2.1");
    expect(clientAddress(plain, socket("2001:db8::1"), false)).toBe("2001:db8::1");
  });

  it("knows no address through app.request, which has no socket", () => {
    expect(clientAddress(plain, undefined, false)).toBeUndefined();
    expect(clientAddress(plain, {}, true)).toBeUndefined();
  });

  it("never reads X-Forwarded-For without NORTFOX_TRUST_PROXY", () => {
    expect(clientAddress(forwarded, socket("192.0.2.1"), false)).toBe("192.0.2.1");
    expect(clientAddress(forwarded, undefined, false)).toBeUndefined();
  });

  it("reads the last hop of X-Forwarded-For, the one the proxy adds, with NORTFOX_TRUST_PROXY", () => {
    expect(clientAddress(forwarded, socket("192.0.2.1"), true)).toBe("198.51.100.7");
    expect(clientAddress(new Headers({ "x-forwarded-for": "198.51.100.7" }), undefined, true)).toBe("198.51.100.7");
    expect(clientAddress(new Headers({ "x-forwarded-for": "2001:db8::5" }), socket("192.0.2.1"), true)).toBe("2001:db8::5");
    expect(clientAddress(new Headers({ "x-forwarded-for": " ::ffff:198.51.100.8 " }), socket("192.0.2.1"), true)).toBe("198.51.100.8");
  });

  it("reads the last hop of two X-Forwarded-For headers", () => {
    const two = new Headers();
    two.append("x-forwarded-for", "203.0.113.9");
    two.append("x-forwarded-for", "198.51.100.7");
    expect(clientAddress(two, socket("192.0.2.1"), true)).toBe("198.51.100.7");
  });

  it.each(["", "unknown", "198.51.100.7:4711", "203.0.113.9, ", "[2001:db8::5]"])("falls back to the socket for a last hop that is no address, %j", (header) => {
    expect(clientAddress(new Headers({ "x-forwarded-for": header }), socket("192.0.2.1"), true)).toBe("192.0.2.1");
  });
});

describe("the limit in the app", () => {
  interface LimitedApp {
    readonly app: ServerApp;
    readonly log: ShapeLog;
    readonly clock: ReturnType<typeof handClock>;
  }

  async function limitedApp(trustProxy?: boolean): Promise<LimitedApp> {
    const log = shapeLog();
    const clock = handClock();
    const app = buildTestApp({
      database: fakeDatabase(),
      resolve: testResolver({ reader: await principalOf("6f5e4d3c-2b1a-4c9d-8e7f-0a1b2c3d4e5f") }),
      registry: SHAPES_REGISTRY,
      handlers: shapesHandlers(log),
      allowedOrigins: [TEST_PUBLIC_ORIGIN],
      now: clock.now,
      ...(trustProxy === undefined ? {} : { trustProxy }),
    });
    return { app, log, clock };
  }

  function signIn(limited: LimitedApp, bindings: unknown, headers: Record<string, string> = {}): Promise<Response> {
    const init = { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ email: "anna@example.com" }) };
    return Promise.resolve(limited.app.hono.request("/v1/test-sign-ins", init, bindings));
  }

  function badToken(limited: LimitedApp, bindings: unknown, headers: Record<string, string> = {}): Promise<Response> {
    return Promise.resolve(limited.app.hono.request("/v1/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: "" }, bindings));
  }

  /** The detail of a 429 that the address's bucket gives, and the one that a login cookie's bucket gives. */
  const ADDRESS_DETAIL = "För många begäranden från den här adressen. Vänta så många sekunder som Retry-After anger innan nästa.";
  const COOKIE_DETAIL = "För många begäranden för den här webbläsarens inloggning med BankID. Vänta så många sekunder som Retry-After anger innan nästa.";

  async function expectLimited(response: Response, detail = ADDRESS_DETAIL): Promise<void> {
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("1");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      type: "about:blank",
      title: "Too Many Requests",
      status: 429,
      detail,
      code: "too-many-requests",
    });
  }

  it("gives an operation that runs before sign-in 20 requests from one address, and the 21st 429 too-many-requests", async () => {
    const limited = await limitedApp();
    for (let count = 0; count < 20; count += 1) {
      expect((await signIn(limited, socket("192.0.2.1"))).status).toBe(200);
    }
    await expectLimited(await signIn(limited, socket("192.0.2.1")));
    expect(limited.log.calls).toHaveLength(20);
    expect((await signIn(limited, socket("192.0.2.2"))).status).toBe(200);
    limited.clock.advance(1000);
    expect((await signIn(limited, socket("192.0.2.1"))).status).toBe(200);
    expect((await signIn(limited, socket("192.0.2.1"))).status).toBe(429);
  });

  it("counts a request before its Origin, its credential and its body are read", async () => {
    const limited = await limitedApp();
    for (let count = 0; count < 10; count += 1) {
      expect((await signIn(limited, socket("192.0.2.1"), { origin: "https://elsewhere.example" })).status).toBe(403);
    }
    for (let count = 0; count < 10; count += 1) {
      const response = await limited.app.hono.request("/v1/test-sign-ins", { method: "POST", headers: { "content-type": "application/json" }, body: "{" }, socket("192.0.2.1"));
      expect(response.status).toBe(400);
    }
    await expectLimited(await signIn(limited, socket("192.0.2.1"), { origin: "https://elsewhere.example" }));
    expect(limited.log.calls).toEqual([]);
  });

  it("shares one bucket of an address between the operations before sign-in, the OAuth endpoints and the metadata", async () => {
    const limited = await limitedApp();
    for (let count = 0; count < 8; count += 1) {
      expect((await signIn(limited, socket("192.0.2.1"))).status).toBe(200);
    }
    for (let count = 0; count < 8; count += 1) {
      expect((await badToken(limited, socket("192.0.2.1"))).status).toBe(400);
    }
    for (const path of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-authorization-server", "/v1/oauth/authorize", "/v1/oauth/register"]) {
      const response = await limited.app.hono.request(path, path === "/v1/oauth/register" ? { method: "POST" } : {}, socket("192.0.2.1"));
      expect(response.status, path).not.toBe(429);
    }
    const refused = await badToken(limited, socket("192.0.2.1"));
    await expectLimited(refused);
    expect(refused.headers.get("access-control-allow-origin")).toBe("*");
    await expectLimited(await limited.app.hono.request("/.well-known/openid-configuration", {}, socket("192.0.2.1")));
    await expectLimited(await limited.app.hono.request("/v1/oauth/revoke", { method: "POST" }, socket("192.0.2.1")));
    await expectLimited(await signIn(limited, socket("192.0.2.1")));
  });

  it("counts an IPv6 address with its /64", async () => {
    const limited = await limitedApp();
    for (let count = 0; count < 20; count += 1) {
      expect((await signIn(limited, socket(`2001:db8:1:2::${count.toString(16)}`))).status).toBe(200);
    }
    await expectLimited(await signIn(limited, socket("2001:db8:1:2:ffff::1")));
    expect((await signIn(limited, socket("2001:db8:1:3::1"))).status).toBe(200);
  });

  it("leaves the operations that need an actor, and a request with no address, as they are", async () => {
    const limited = await limitedApp();
    for (let count = 0; count < 25; count += 1) {
      const response = await limited.app.hono.request("/v1/test-things/7d0e5a6c-3b2f-4e19-9a8d-1c2b3a4f5e6d", { headers: bearer("reader") }, socket("192.0.2.1"));
      expect(response.status).toBe(200);
    }
    for (let count = 0; count < 25; count += 1) {
      expect((await signIn(limited, undefined)).status).toBe(200);
    }
    expect((await signIn(limited, socket("192.0.2.1"))).status).toBe(200);
  });

  it("reads X-Forwarded-For only with NORTFOX_TRUST_PROXY: without it, every hop counts as the socket", async () => {
    const limited = await limitedApp();
    for (let count = 0; count < 20; count += 1) {
      expect((await signIn(limited, socket("192.0.2.1"), { "x-forwarded-for": `198.51.100.${String(count)}` })).status).toBe(200);
    }
    await expectLimited(await signIn(limited, socket("192.0.2.1"), { "x-forwarded-for": "198.51.100.99" }));
    expect(limited.log.calls.map((call) => call.request)).toEqual(Array.from({ length: 20 }, () => ({ ipAddress: "192.0.2.1" })));
  });

  it("reads the proxy's hop of X-Forwarded-For with NORTFOX_TRUST_PROXY, for the limit and for the request's address", async () => {
    const limited = await limitedApp(true);
    for (let count = 0; count < 20; count += 1) {
      expect((await signIn(limited, socket("192.0.2.1"), { "x-forwarded-for": "203.0.113.50, 198.51.100.7" })).status).toBe(200);
    }
    await expectLimited(await signIn(limited, socket("192.0.2.1"), { "x-forwarded-for": "203.0.113.51, 198.51.100.7" }));
    expect((await signIn(limited, socket("192.0.2.1"), { "x-forwarded-for": "198.51.100.8" })).status).toBe(200);
    expect(limited.log.calls.at(-1)?.request).toEqual({ ipAddress: "198.51.100.8" });
    expect(limited.log.calls[0]?.request).toEqual({ ipAddress: "198.51.100.7" });
  });

  describe("the BankID sign-in", () => {
    const ORDER = "nfb_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

    /** The test app with the server's own registry and handlers, and no BankID provider, so no call reaches the database. */
    function bankIdApp(): { readonly app: ServerApp; readonly clock: ReturnType<typeof handClock> } {
      const clock = handClock();
      const app = buildTestApp({ database: fakeDatabase(), resolve: testResolver({}), allowedOrigins: [TEST_PUBLIC_ORIGIN], now: clock.now });
      return { app, clock };
    }

    function bankIdCall(app: ServerApp, step: "start" | "collect" | "confirm", bindings: unknown): Promise<Response> {
      const path = step === "start" ? "/v1/auth/bankid" : `/v1/auth/bankid/${ORDER}/${step}`;
      // Each as the web app sends it: a start names its kind, and a collect sends {} (slice 2f).
      const body = step === "start" ? { kind: "other-device" } : step === "confirm" ? { password: "ett-lösenord" } : {};
      const headers = { origin: TEST_PUBLIC_ORIGIN, "content-type": "application/json" };
      return Promise.resolve(app.hono.request(path, { method: "POST", headers, body: JSON.stringify(body) }, bindings));
    }

    it.each(["start", "collect", "confirm"] as const)("counts each %s of a BankID sign-in in the bucket of its address", async (step) => {
      const { app } = bankIdApp();
      for (let count = 0; count < 20; count += 1) {
        expect((await bankIdCall(app, step, socket("192.0.2.1"))).status).toBe(422);
      }
      await expectLimited(await bankIdCall(app, step, socket("192.0.2.1")));
      expect((await bankIdCall(app, step, socket("192.0.2.2"))).status).toBe(422);
    });

    /** A made-up login cookie of the form NortFox writes, one for each letter. */
    const loginOf = (letter: string): string => `nfl_${letter.repeat(43)}`;

    /** A sign-in's call from `address` with the login cookie `login`, or none. */
    function withCookie(app: ServerApp, step: "start" | "collect" | "cancel" | "confirm", address: string, login?: string): Promise<Response> {
      const path = step === "start" ? "/v1/auth/bankid" : `/v1/auth/bankid/${ORDER}/${step}`;
      const body = step === "start" ? JSON.stringify({ kind: "other-device" }) : step === "confirm" ? JSON.stringify({ password: "ett-lösenord" }) : step === "collect" ? "{}" : undefined;
      const headers = { origin: TEST_PUBLIC_ORIGIN, ...(body === undefined ? {} : { "content-type": "application/json" }), ...(login === undefined ? {} : { cookie: `__Host-nortfox-login=${login}` }) };
      return Promise.resolve(app.hono.request(path, { method: "POST", headers, ...(body === undefined ? {} : { body }) }, socket(address)));
    }

    it("counts collectBankIdLogin and cancelBankIdLogin in the bucket of their login cookie, each cookie its own, and not in the address's bucket of 20", async () => {
      const { app } = bankIdApp();
      for (let count = 0; count < 10; count += 1) {
        expect((await withCookie(app, "collect", "192.0.2.1", loginOf("A"))).status).toBe(422);
        expect((await withCookie(app, "cancel", "192.0.2.1", loginOf("A"))).status).toBe(422);
      }
      // The cookie's bucket refused them, not the address's: the detail names the browser's BankID sign-in.
      await expectLimited(await withCookie(app, "collect", "192.0.2.1", loginOf("A")), COOKIE_DETAIL);
      await expectLimited(await withCookie(app, "cancel", "192.0.2.1", loginOf("A")), COOKIE_DETAIL);
      // Another cookie behind the same address has its own bucket, and the address's bucket of 20 is whole.
      expect((await withCookie(app, "collect", "192.0.2.1", loginOf("B"))).status).toBe(422);
      for (let count = 0; count < 20; count += 1) {
        expect((await withCookie(app, "start", "192.0.2.1", loginOf("A"))).status).toBe(422);
      }
      await expectLimited(await withCookie(app, "start", "192.0.2.1", loginOf("A")));
    });

    it("holds the looser cap per address across cookies: 300 at once, and 10 more a second", async () => {
      const { app, clock } = bankIdApp();
      const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
      for (let count = 0; count < 300; count += 1) {
        // Fifteen calls with each cookie, each cookie under its own 20.
        expect((await withCookie(app, count % 2 === 0 ? "collect" : "cancel", "192.0.2.1", loginOf(letters.charAt(Math.floor(count / 15))))).status, String(count)).toBe(422);
      }
      await expectLimited(await withCookie(app, "collect", "192.0.2.1", loginOf("Z")));
      expect((await withCookie(app, "collect", "192.0.2.2", loginOf("Z"))).status).toBe(422);
      clock.advance(1000);
      for (let count = 0; count < 10; count += 1) {
        expect((await withCookie(app, "collect", "192.0.2.1", loginOf("Y"))).status).toBe(422);
      }
      await expectLimited(await withCookie(app, "collect", "192.0.2.1", loginOf("Y")));
    });

    it("counts a collect or a cancel with no login cookie, or one of another form, in the address's bucket of 20", async () => {
      const { app } = bankIdApp();
      for (let count = 0; count < 10; count += 1) {
        expect((await withCookie(app, "collect", "192.0.2.1")).status).toBe(422);
        expect((await withCookie(app, "cancel", "192.0.2.1", `nfs_${"S".repeat(43)}`)).status).toBe(422);
      }
      await expectLimited(await withCookie(app, "start", "192.0.2.1"));
      await expectLimited(await withCookie(app, "collect", "192.0.2.1"));
    });

    it("keeps startBankIdLogin and confirmBankIdLogin in the address's bucket of 20, whatever login cookie they bring", async () => {
      const { app } = bankIdApp();
      for (let count = 0; count < 20; count += 1) {
        expect((await withCookie(app, count % 2 === 0 ? "start" : "confirm", "192.0.2.1", loginOf("ABCDEFGHIJKLMNOPQRSTUVWXYZ".charAt(count)))).status).toBe(422);
      }
      await expectLimited(await withCookie(app, "start", "192.0.2.1", loginOf("V")));
      await expectLimited(await withCookie(app, "confirm", "192.0.2.1", loginOf("W")));
      // A collect with its cookie still has its own bucket.
      expect((await withCookie(app, "collect", "192.0.2.1", loginOf("V"))).status).toBe(422);
    });

    // O8 with the test clock. The 30 minutes run on the server's own limiters, as app.ts makes them, with each request's operation
    // id, as v1.ts passes it: through the whole app, 1,860 requests took up to 5 seconds, Vitest's limit, on a loaded machine.
    // The app then shows the same pace for two minutes: the limit stands before the database, so the server's own registry and
    // handlers, with no provider, answer 422 behind it.
    it("lets one login cookie collect once a second for 30 minutes with no 429, and a start every 30 seconds beside it none either", async () => {
      const clock = handClock();
      const limit = addressLimit(requestLimiters(clock.now), false);
      const headers = { origin: TEST_PUBLIC_ORIGIN, cookie: `__Host-nortfox-login=${loginOf("A")}` };
      const collect = new Request(`http://localhost/v1/auth/bankid/${ORDER}/collect`, { method: "POST", headers });
      const start = new Request("http://localhost/v1/auth/bankid", { method: "POST", headers });
      const refused: string[] = [];
      for (let second = 1; second <= 30 * 60; second += 1) {
        clock.advance(1000);
        if (limit(collect, socket("192.0.2.1"), "collectBankIdLogin") !== undefined) {
          refused.push(`the collect at ${String(second)} s`);
        }
        if (second % 30 === 0 && limit(start, socket("192.0.2.1"), "startBankIdLogin") !== undefined) {
          refused.push(`the start at ${String(second)} s`);
        }
      }
      expect(refused).toEqual([]);
      const { app, clock: appClock } = bankIdApp();
      for (let second = 1; second <= 2 * 60; second += 1) {
        appClock.advance(1000);
        expect((await withCookie(app, "collect", "192.0.2.1", loginOf("A"))).status, `the collect at ${String(second)} s`).toBe(422);
        if (second % 30 === 0) {
          expect((await withCookie(app, "start", "192.0.2.1", loginOf("A"))).status, `the start at ${String(second)} s`).toBe(422);
        }
      }
    });

    it("lets two cookies behind one address each collect once a second, and gives a 21st start within a second 429, whatever cookies it brings", async () => {
      const { app, clock } = bankIdApp();
      for (let second = 1; second <= 120; second += 1) {
        clock.advance(1000);
        for (const letter of ["A", "B"]) {
          expect((await withCookie(app, "collect", "192.0.2.1", loginOf(letter))).status, `${letter} at ${String(second)} s`).toBe(422);
        }
      }
      for (let count = 0; count < 20; count += 1) {
        expect((await withCookie(app, "start", "192.0.2.1", loginOf("ABCDEFGHIJKLMNOPQRSTUVWXYZ".charAt(count)))).status).toBe(422);
      }
      await expectLimited(await withCookie(app, "start", "192.0.2.1", loginOf("Z")));
    });

    it("lets one browser poll its order once a second for the order's whole life, after its start, with no refusal", async () => {
      const { app, clock } = bankIdApp();
      expect((await bankIdCall(app, "start", socket("192.0.2.1"))).status).toBe(422);
      // An order works for 10 minutes; the web app polls collect about once a second.
      for (let second = 1; second <= 10 * 60; second += 1) {
        clock.advance(1000);
        expect((await bankIdCall(app, "collect", socket("192.0.2.1"))).status, `the collect at ${String(second)} s`).toBe(422);
      }
      // The password step of a first BankID login comes after it.
      expect((await bankIdCall(app, "confirm", socket("192.0.2.1"))).status).toBe(422);
    });
  });

  // A path segment that is the route's own parameter, as in /v1/invitations/:token, is one more text in the
  // parameter's place, and the limit counts its request once. Hono 4's TrieRouter matched such a segment both as
  // itself and as the parameter, so the route's steps before its last ran twice, and the limit counted the request
  // twice: the 11th request got 429.
  it.each([
    ["GET", "/v1/invitations/:token", 400],
    ["GET", "/v1/invitations/abc", 400],
    ["POST", "/v1/auth/oidc/:provider/callback", 303],
    ["POST", "/v1/auth/oidc/google/callback", 303],
  ] as const)("gives %s %s 20 requests from one address, and the 21st 429", async (method, path, status) => {
    const clock = handClock();
    const app = buildTestApp({ database: fakeDatabase(), resolve: testResolver({}), allowedOrigins: [TEST_PUBLIC_ORIGIN], now: clock.now });
    // The sign-in's form POST of a provider's answer (oidc-callbacks.ts), and a GET.
    const init = method === "POST" ? { method, headers: { "content-type": "application/x-www-form-urlencoded" }, body: "code=c0de&state=s" } : {};
    for (let count = 1; count <= 20; count += 1) {
      expect((await app.hono.request(path, init, socket("192.0.2.1"))).status, `request ${String(count)}`).toBe(status);
    }
    await expectLimited(await app.hono.request(path, init, socket("192.0.2.1")));
  });

  it("trusts no proxy by default", async () => {
    const limited = await limitedApp();
    expect((await signIn(limited, socket("192.0.2.1"), { "x-forwarded-for": "198.51.100.7" })).status).toBe(200);
    expect(limited.log.calls[0]?.request).toEqual({ ipAddress: "192.0.2.1" });
  });
});
