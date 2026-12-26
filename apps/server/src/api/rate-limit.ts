// SPDX-License-Identifier: AGPL-3.0-only

// The limit per address on the work that anyone may ask for before signing
// in (plan 2.20, choice 23): every operation that runs before sign-in
// (permission none), every OAuth endpoint and every metadata document of the
// MCP login (api/oauth.ts), and the compatible API's authorization step
// (modules/compatible-api/mount.ts). The rows that anyone can make, such as
// authorization requests, registered clients and login challenges, end and
// are purged, and this limit bounds how fast they come. The limits of an
// account's guessing are the database's (modules/auth/limits.ts).
//
// Each address has a bucket of 20 requests, which refills one a second, in
// parts. A request takes one, before anything else of it is read: its
// Origin, its credential or its body. An empty bucket answers 429
// too-many-requests, with Retry-After in the whole seconds until the next
// request comes. An IPv6 address counts with its /64, the block that one
// host or one home is given, so a client cannot step past the limit by
// changing the last 64 bits. The buckets live in the process, since NortFox
// runs one server process (decision 3), and they hold at most 10,000
// addresses: a new one lets go of the bucket used longest ago, which is
// full again after 20 seconds unless 10,000 addresses came since.
//
// The address is the socket's. Behind a proxy, such as the stack's Caddy,
// every request comes from the proxy, which writes the client's address as
// the last hop of X-Forwarded-For. The server reads that hop only when
// NORTFOX_TRUST_PROXY says that a proxy stands in front of it (config.ts),
// since a client that reaches the server itself can write the header as it
// likes. The same address goes to the sign-in's entries (v1.ts). A request
// with no address, as through app.request in most tests, takes nothing.
//
// The BankID sign-in's collect and cancel (LOGIN_COOKIE_OPERATIONS; slice
// 2f, the owner's answer 8) count in the bucket of the login cookie they
// bring instead, keyed by the cookie's SHA-256, each cookie its own: 20 at
// once and one more a second, so one person's page that collects once a
// second never runs dry. Beside it they count in a looser bucket per
// address, 300 at once and 10 more a second, so a client that makes new
// cookies cannot pass it. Both figures are provisional. The 429 of the
// cookie's bucket names the browser's BankID sign-in, not the address. A call
// with no login cookie counts in the address's bucket of 20, as before, and
// so do the start and the password step, so a client makes cookies at most
// one a second. A cookie's bucket that no request used for the order's 10
// minutes is let go.

import { createHash } from "node:crypto";
import { isIP, isIPv4, isIPv6 } from "node:net";
import type { Env, MiddlewareHandler } from "hono";
import { LOGIN_COOKIE, readCookie } from "../auth/cookies.ts";
import { tokenKind } from "../auth/tokens.ts";
import { problemResponse, tooManyRequests, type ProblemAnswer } from "./problem.ts";

/** How many requests a bucket holds, and how many it gets back each second. */
export interface RequestLimit {
  readonly capacity: number;
  readonly refillPerSecond: number;
}

/** The production limit: 20 requests at once, and one more each second (choice 23). */
export const REQUEST_LIMIT: RequestLimit = { capacity: 20, refillPerSecond: 1 };

/** The most buckets the limiter holds at once. */
export const MAX_BUCKETS = 10_000;

/** The operations that count in the bucket of their login cookie, beside the looser cap per address (the owner's answer 8). */
export const LOGIN_COOKIE_OPERATIONS: ReadonlySet<string> = new Set(["collectBankIdLogin", "cancelBankIdLogin"]);

/** The limit of one login cookie: 20 requests at once, and one more each second (provisional). */
export const LOGIN_COOKIE_LIMIT: RequestLimit = { capacity: 20, refillPerSecond: 1 };

/** The looser cap per address beside the login cookies' buckets: 300 requests at once, and 10 more each second (provisional). */
export const LOGIN_COOKIE_ADDRESS_LIMIT: RequestLimit = { capacity: 300, refillPerSecond: 10 };

/** How long a login cookie's bucket is kept with no request: a BankID order's 10 minutes. */
export const LOGIN_COOKIE_IDLE_MS = 10 * 60 * 1000;

/** Whether a request may go on, or the whole seconds it must wait. */
export type Taken = { readonly ok: true } | { readonly ok: false; readonly retryAfterSeconds: number };

/** A bucket: the requests it held at a moment of the clock, in milliseconds. */
interface Bucket {
  readonly requests: number;
  readonly at: number;
}

/** The buckets of the addresses, or of the login cookies, on a clock. */
export class RequestLimiter {
  readonly #now: () => Date;
  readonly #limit: RequestLimit;
  readonly #max: number;
  /** How long a bucket is kept with no request, or undefined to keep it until the limiter holds too many. */
  readonly #idleMs: number | undefined;
  /** In the order of their last use: the first is the one used longest ago. */
  readonly #buckets = new Map<string, Bucket>();

  constructor(now: () => Date, limit: RequestLimit = REQUEST_LIMIT, maxBuckets: number = MAX_BUCKETS, idleMs?: number) {
    this.#now = now;
    this.#limit = limit;
    this.#max = maxBuckets;
    this.#idleMs = idleMs;
  }

  /** How many buckets the limiter holds. */
  get size(): number {
    return this.#buckets.size;
  }

  /** Takes one request from the bucket of `key`. A clock that goes back refills nothing until it has passed the bucket's last moment again. */
  take(key: string): Taken {
    const { capacity, refillPerSecond } = this.#limit;
    this.#dropIdle(this.#now().getTime());
    const bucket = this.#buckets.get(key);
    const at = Math.max(this.#now().getTime(), bucket?.at ?? 0);
    const held = bucket === undefined ? capacity : Math.min(capacity, bucket.requests + ((at - bucket.at) / 1000) * refillPerSecond);
    const taken: Taken = held >= 1 ? { ok: true } : { ok: false, retryAfterSeconds: Math.ceil((1 - held) / refillPerSecond) };
    this.#buckets.delete(key);
    if (this.#buckets.size >= this.#max) {
      this.#dropOldest();
    }
    this.#buckets.set(key, { requests: taken.ok ? held - 1 : held, at });
    return taken;
  }

  /** Lets go of each bucket that no request used for the idle time, from the one used longest ago. */
  #dropIdle(now: number): void {
    const idleMs = this.#idleMs;
    if (idleMs === undefined) {
      return;
    }
    for (const [key, bucket] of this.#buckets) {
      if (bucket.at + idleMs > now) {
        return;
      }
      this.#buckets.delete(key);
    }
  }

  /** Lets go of the bucket used longest ago: the first in the map's order. */
  #dropOldest(): void {
    for (const oldest of this.#buckets.keys()) {
      this.#buckets.delete(oldest);
      return;
    }
  }
}

/** The prefix of an IPv4 address in the IPv4-mapped IPv6 form (RFC 4291, 2.5.5.2), in any letter case. */
const IPV4_MAPPED = /^::ffff:/i;

/** An address as the server gives it: an IPv4 address in the IPv4-mapped form as IPv4, a.b.c.d, as the client has it; any other as it is. */
function plainAddress(address: string): string {
  const mapped = address.replace(IPV4_MAPPED, "");
  return mapped !== address && isIPv4(mapped) ? mapped : address;
}

/** The address of the socket, when the server runs on Node; none through app.request. */
function socketAddress(env: unknown): string | undefined {
  const bindings = env as { readonly incoming?: { readonly socket: { readonly remoteAddress?: string } } } | undefined;
  return bindings?.incoming?.socket.remoteAddress;
}

/**
 * The address a request came from: with `trustProxy`, the last hop of
 * X-Forwarded-For when it is an address, which the proxy in front of the
 * server adds; otherwise, and when it is none, the socket's.
 */
export function clientAddress(headers: Headers, env: unknown, trustProxy: boolean): string | undefined {
  const hop = trustProxy ? (headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "") : "";
  const address = isIP(hop) === 0 ? socketAddress(env) : hop;
  return address === undefined ? undefined : plainAddress(address);
}

/** The eight groups of an IPv6 address, without its zone, each as it is written; an embedded IPv4 address counts as two. */
function groupsOf(address: string): string[] {
  const [head = "", tail] = address.replace(/%.*$/s, "").split("::");
  const split = (part: string): string[] => (part === "" ? [] : part.split(":").flatMap((group) => (group.includes(".") ? ["0", "0"] : [group])));
  const left = split(head);
  if (tail === undefined) {
    return left;
  }
  const right = split(tail);
  return [...left, ...Array.from({ length: 8 - left.length - right.length }, () => "0"), ...right];
}

/** The bucket of an address: an IPv4 address itself, and an IPv6 address its /64, in one written form. */
export function bucketOf(address: string): string {
  if (!isIPv6(address)) {
    return address;
  }
  const prefix = groupsOf(address)
    .slice(0, 4)
    .map((group) => group.toLowerCase().padStart(4, "0"));
  return `${prefix.join(":")}::/64`;
}

/**
 * The limit as a check of a request, with the bindings that give its socket
 * and, for an operation of /v1, the operation's id: it takes one request from
 * the bucket of the request's address, or for an operation of
 * LOGIN_COOKIE_OPERATIONS with a login cookie from the cookie's bucket and
 * the looser one of its address, and gives the answer 429
 * too-many-requests when a bucket is empty.
 */
export type AddressLimit = (request: Request, env: unknown, operationId?: string) => ProblemAnswer | undefined;

/** The buckets of the limit: each address's, each login cookie's, and the looser one of each address beside the cookies'. */
export interface RequestLimiters {
  readonly address: RequestLimiter;
  readonly loginCookie: RequestLimiter;
  readonly loginCookieAddress: RequestLimiter;
}

/** The production buckets on the server's clock. */
export function requestLimiters(now: () => Date): RequestLimiters {
  return {
    address: new RequestLimiter(now),
    loginCookie: new RequestLimiter(now, LOGIN_COOKIE_LIMIT, MAX_BUCKETS, LOGIN_COOKIE_IDLE_MS),
    loginCookieAddress: new RequestLimiter(now, LOGIN_COOKIE_ADDRESS_LIMIT),
  };
}

/** The login cookie that a request of `operationId` counts by, or undefined: only an operation of LOGIN_COOKIE_OPERATIONS, and only a login token in it. */
function countedCookie(request: Request, operationId: string | undefined): string | undefined {
  if (operationId === undefined || !LOGIN_COOKIE_OPERATIONS.has(operationId)) {
    return undefined;
  }
  const login = readCookie(request.headers, LOGIN_COOKIE);
  return login !== undefined && tokenKind(login) === "login" ? login : undefined;
}

/**
 * Takes one request from the login cookie's bucket, and then from the looser
 * bucket of its address, and gives the answer 429 when one is empty: the
 * cookie's names the browser's BankID sign-in, the address's the address. A
 * request that its cookie's bucket refuses takes nothing from the address's,
 * so one cookie over its limit takes no turn from the others behind the
 * address.
 */
function limitForCookie(limiters: RequestLimiters, login: string, address: string): ProblemAnswer | undefined {
  const own = limiters.loginCookie.take(createHash("sha256").update(login, "utf8").digest("base64url"));
  if (!own.ok) {
    return tooManyRequests(own.retryAfterSeconds, "login-cookie");
  }
  const shared = limiters.loginCookieAddress.take(address);
  return shared.ok ? undefined : tooManyRequests(shared.retryAfterSeconds);
}

/** The limit of each address and each login cookie, on `limiters`' buckets, reading X-Forwarded-For only with `trustProxy`. */
export function addressLimit(limiters: RequestLimiters, trustProxy: boolean): AddressLimit {
  return (request, env, operationId) => {
    const address = clientAddress(request.headers, env, trustProxy);
    if (address === undefined) {
      return undefined;
    }
    const login = countedCookie(request, operationId);
    if (login !== undefined) {
      return limitForCookie(limiters, login, bucketOf(address));
    }
    const taken = limiters.address.take(bucketOf(address));
    return taken.ok ? undefined : tooManyRequests(taken.retryAfterSeconds);
  };
}

/** The step of a route's chain that checks the limit of each address, and answers a request over it. */
export function limitRequests<E extends Env>(limit: AddressLimit): MiddlewareHandler<E> {
  return async (c, next) => {
    const refused = limit(c.req.raw, c.env);
    if (refused !== undefined) {
      return problemResponse(refused);
    }
    await next();
    return undefined;
  };
}
