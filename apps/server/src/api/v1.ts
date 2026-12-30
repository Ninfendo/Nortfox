// SPDX-License-Identifier: AGPL-3.0-only

// The /v1 surface: the REST routes of the registry, with NortFox's own
// reader and writer. Each operation's route is a chain that checks the
// caller before it reads anything:
//
// 1. for an operation that runs before sign-in, the limit of the request's
//    address, or for the BankID sign-in's collect and cancel of its login
//    cookie beside a looser one of its address (rate-limit.ts): 429
//    too-many-requests when a bucket is empty, before anything else of the
//    request is read. Then the
//    cross-site check (auth/origin.ts), from the headers alone: a write with
//    the session cookie and no bearer token needs the install's own Origin,
//    and an operation that runs before sign-in refuses any other Origin. A
//    refusal is 403 origin-not-allowed, before the resolver reads the
//    cookie.
// 2. authorize: the resolver reads the credential from the request's headers,
//    and the runner's authorize answers 401 (with the operation's challenge) or
//    403 at once. No query parameter and no byte of the body is read first.
//    A refusal of a request with a bearer token names RFC 6750's error code
//    in its Bearer challenge, but the 401 of an operation without a scope,
//    which takes no bearer token and names the cookie alone (refusalAnswer).
// 3. the body limit, for an operation that takes a body: a body over 1 MiB
//    gets 413. A Content-Length over the limit is refused before a byte is
//    read; a body without one is counted as it comes, and refused once it
//    passes the limit (limitBody).
// 4. serve: the body reader, the path parameters, the query reader and the
//    idempotency key, then the runner, then the writer.
//
// A route's path holds each path parameter as :name, as Hono reads it; the
// registry writes it {name}, as OpenAPI does. Hono gives each parameter
// decoded, and the runner checks it by the operation's schema, so a bad one
// is a field problem at /<name>.
//
// The writer answers 200 and 201 with plain JSON, 202 and 204 with no body,
// and 303 with Location and the same location as JSON. It writes each cookie
// effect of the handler as a Set-Cookie header. Every /v1 answer, a problem
// too, carries Cache-Control: no-store, since it may hold the request's own
// data. Work that the handler queued for after the answer is released once
// the answer is built (after-answer.ts).
//
// The body reader takes application/json only, with any parameters (415
// otherwise), and JSON in UTF-8 (400 malformed-json otherwise). A body that
// ends early, as when its client closes the connection before the body's
// end, is not JSON either: that is the client's failure, not the server's,
// so nothing is reported, and the client that left reads no answer. It gives
// the runner the parsed value, so a body that is not an object is a field
// problem at the root pointer. Slice 2e's compatible surface brings a reader
// of its own, which takes each amount from its own text.
//
// The query reader takes only the parameters the operation declares, by
// their exact names: an unknown name is unknown-parameter and a name given
// twice is repeated-parameter, each at the pointer /<name> in the
// operation's flat input. A declared number parameter whose text is a
// decimal number is read as JSON would read it, so limit=501 reaches the
// paging rule and limit=1.5 is not-an-integer; any other text stays a string
// for the schema to refuse. The OIDC sign-in's callback is where a provider
// brings the browser back, and a provider may add parameters of its own:
// such as Google's scope and authuser. Its reader ignores the parameters it
// does not declare, as the target of a redirect must (RFC 6749, 4.1.2), and
// still refuses a declared one given twice. No other operation does: the
// sign-in's start, whose address NortFox's own page builds, refuses them as
// every other operation does (REDIRECT_TARGETS). A GET that writes, which
// only an operation that runs before sign-in and answers 303 may be (the
// OIDC sign-in's start and callback), is a browser's top-level navigation:
// its handler answers a refusal by a rule with 303 to a page that shows it
// (oidc-login.ts). A known path with
// another method gets 405 with Allow. A HEAD request to a GET that writes
// gets 405 too, with the path's other methods in Allow, and runs nothing:
// Hono sends every HEAD request through the GET route, so the GET route's
// first step answers it. Every other GET path answers HEAD as GET does.
//
// A route that is not the registry's may share a registry path, such as the
// form POST of Apple's sign-in at completeOidcLogin's path (oidc-callbacks.ts):
// mountV1 mounts it among the path's methods, before the 405, and its method
// joins the path's Allow.
//
// A write's idempotency key is the Idempotency-Key header, in the draft's
// quoted form or bare. The surface passes it to the runner for every write,
// so a write without one is 400 (idempotency.ts).

import {
  IDEMPOTENCY_KEY_HEADER,
  NONE,
  PUBLIC,
  bearerChallenge,
  bodySchema,
  challengeOf,
  completeOidcLogin,
  fieldIssue,
  jsonPointer,
  jsonSchemaOf,
  paramsSchema,
  querySchema,
  type FieldIssue,
  type Operation,
} from "@nortfox/contract";
import type { Language } from "@nortfox/i18n";
import type { Context, Hono, Handler as RouteHandler, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { z } from "zod";
import { DEVICE_COOKIE, LOGIN_COOKIE, readCookie, setCookieHeader } from "../auth/cookies.ts";
import { deviceKindOf } from "../auth/device-kind.ts";
import { carriesBearer, crossSiteRefused } from "../auth/origin.ts";
import { parseJsonFloats } from "../modules/compatible-api/wire/parse.ts";
import type { AfterAnswerQueue } from "./after-answer.ts";
import { isToken, type ContextResolver, type Principal, type RequestContext } from "./context.ts";
import { readKeyHeader } from "./idempotency.ts";
import { authorize, runOperation, type Handler, type OperationCall, type Outcome, type Refusal, type RequestFacts, type RunnerDeps } from "./operation.ts";
import {
  NO_STORE,
  crossSiteRequest,
  languageOf,
  malformedJson,
  methodNotAllowed,
  payloadTooLarge,
  problemOf,
  problemResponse,
  serverFailed,
  unsupportedMediaType,
  type ProblemAnswer,
  type Reporter,
} from "./problem.ts";
import { clientAddress, type AddressLimit } from "./rate-limit.ts";

/** What a /v1 request carries from one step of its chain to the next. */
export interface V1Env {
  Variables: { principal: Principal | undefined };
}

export interface V1Deps extends RunnerDeps {
  readonly resolve: ContextResolver;
  /** The browser origins of the install, each as a browser serialises it: /v1's cross-site check and /mcp's Origin check. */
  readonly allowedOrigins: ReadonlySet<string>;
  /** Told of every error that answers 500, with an error id: the one that /v1's 500 carries, or a new one for /3's 500, which carries none. Also told of work after an answer that fails. */
  readonly report: Reporter;
  /** Where each call's work for after its answer goes. */
  readonly afterAnswer: AfterAnswerQueue;
  /** Whether a proxy that adds X-Forwarded-For stands in front of the server (NORTFOX_TRUST_PROXY). */
  readonly trustProxy: boolean;
  /** The limit of each address, which the operations that run before sign-in check first (rate-limit.ts). */
  readonly limit: AddressLimit;
}

/** The kind of each query parameter an operation declares: a number is read from its text. */
export type QueryFields = ReadonlyMap<string, "number" | "text">;

/** The parameters an operation's query declares, each with its kind. */
export function queryFields(operation: Operation): QueryFields {
  const shape: Readonly<Record<string, unknown>> = querySchema(operation)?.shape ?? {};
  return new Map(
    Object.entries(shape).map(([name, field]) => {
      const { type } = jsonSchemaOf(field as z.ZodType, "input");
      return [name, type === "integer" || type === "number" ? "number" : "text"] as const;
    }),
  );
}

/** A query as /v1 reads it: the declared parameters, and what is wrong with the others. */
export interface QueryRead {
  readonly values: Readonly<Record<string, unknown>>;
  readonly problems: readonly FieldIssue[];
}

/** A decimal number, as JSON writes one but for leading zeros. */
const DECIMAL = /^-?[0-9]+(\.[0-9]+)?$/;

/**
 * Reads the query of a request URL against the parameters an operation
 * declares. With `others` "ignore", a parameter it does not declare is left
 * out, as a redirect's target leaves out what it does not know (RFC 6749,
 * 4.1.2); otherwise it is a problem.
 */
export function readQuery(url: string, fields: QueryFields, others: "refuse" | "ignore" = "refuse"): QueryRead {
  const given = new Map<string, string[]>();
  for (const [name, text] of new URL(url).searchParams) {
    const texts = given.get(name);
    if (texts === undefined) {
      given.set(name, [text]);
    } else {
      texts.push(text);
    }
  }
  const values: Record<string, unknown> = {};
  const problems: FieldIssue[] = [];
  for (const [name, texts] of given) {
    const pointer = jsonPointer([name]);
    const [text] = texts as [string, ...string[]];
    const kind = fields.get(name);
    if (kind === undefined) {
      if (others === "refuse") {
        problems.push(fieldIssue("unknown-parameter", pointer, { value: text }));
      }
      continue;
    }
    if (texts.length > 1) {
      problems.push(fieldIssue("repeated-parameter", pointer, { value: text }));
    }
    values[name] = kind === "number" && DECIMAL.test(text) ? Number(text) : text;
  }
  return { values, problems };
}

/** The largest body /v1 reads: 1 MiB. */
export const BODY_LIMIT = 1024 * 1024;

/** A body as /v1 reads it: the parsed JSON, or the answer that refuses it. */
export type BodyRead = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly answer: ProblemAnswer };

/** application/json, with any parameters, in any case (RFC 9110: the type and subtype are case-insensitive). */
const JSON_MEDIA_TYPE = /^application\/json[ \t]*(;|$)/i;

const UTF8 = new TextDecoder("utf-8", { fatal: true });

/**
 * Parses bytes as JSON in UTF-8. Throws on bytes that are not UTF-8, as on
 * text that is not JSON: /v1 and /mcp read a body the same way.
 *
 * The read is split, for #164. Node's JSON.parse may give a key that is
 * written with an escape the key of an earlier object: one that holds a
 * backslash and is as long once read (compatible-api/wire/parse.ts). Every
 * escape starts with a backslash. So a text with no backslash cannot meet
 * that fault, and JSON.parse reads it, which costs least. A text with a
 * backslash is read by the reader of NortFox's own, in its plain-number
 * mode. That reader reads each key from its own text, and gives every
 * other value as JSON.parse does, at about twice JSON.parse's cost.
 */
export function parseJsonBytes(bytes: ArrayBuffer | Uint8Array): unknown {
  const text = UTF8.decode(bytes);
  return text.includes("\\") ? parseJsonFloats(text) : (JSON.parse(text) as unknown);
}

/**
 * Reads a request's body as JSON: application/json in UTF-8, and nothing
 * else. A body whose read fails, as one that ends early, is not JSON. A
 * refusal is in `language`, the request's.
 */
export async function readBody(request: Request, language: Language): Promise<BodyRead> {
  if (!JSON_MEDIA_TYPE.test(request.headers.get("content-type") ?? "")) {
    return { ok: false, answer: unsupportedMediaType(language) };
  }
  try {
    return { ok: true, value: parseJsonBytes(await request.arrayBuffer()) };
  } catch {
    return { ok: false, answer: malformedJson(language) };
  }
}

/**
 * A success as /v1 answers it: plain UTF-8 JSON, no body for 202 and 204,
 * and Location with the JSON for 303. Each cookie effect is a Set-Cookie
 * header.
 */
function successResponse(outcome: Extract<Outcome, { readonly ok: true }>): Response {
  const { status, output } = outcome;
  const headers = new Headers(NO_STORE);
  for (const effect of outcome.effects ?? []) {
    headers.append("Set-Cookie", setCookieHeader(effect));
  }
  if (status === 202 || status === 204) {
    return new Response(null, { status, headers });
  }
  if (status === 303) {
    // The output passed the Redirect schema: the location is a string.
    headers.set("Location", (output as { readonly location: string }).location);
  }
  headers.set("Content-Type", "application/json");
  return new Response(JSON.stringify(output), { status, headers });
}

/**
 * What /v1 knows of a request besides its input: its Origin, its address,
 * its device cookie, the browser and the platform that its User-Agent header
 * tells of, whether its Sec-Fetch-Site header says that another site started
 * it, and its login cookie. The User-Agent header's text stops here: no
 * handler gets it (auth/device-kind.ts). The address is the socket's, when
 * the server runs on Node, or the proxy's hop of X-Forwarded-For with
 * NORTFOX_TRUST_PROXY (rate-limit.ts); none through app.request, as in most
 * tests. The server listens on IPv6 and IPv4 at once, so the socket gives an
 * IPv4 client's address in the IPv4-mapped form, ::ffff:a.b.c.d. That
 * address is given as IPv4, a.b.c.d, as the client has it. Any other address
 * is given as it came.
 */
function factsOf(c: Context<V1Env>, trustProxy: boolean): RequestFacts {
  const { headers } = c.req.raw;
  const origin = headers.get("origin");
  const ipAddress = clientAddress(headers, c.env, trustProxy);
  const device = readCookie(headers, DEVICE_COOKIE);
  const userAgent = headers.get("user-agent");
  const login = readCookie(headers, LOGIN_COOKIE);
  return {
    ...(origin === null ? {} : { origin }),
    ...(ipAddress === undefined ? {} : { ipAddress }),
    ...(device === undefined ? {} : { device }),
    ...(userAgent === null ? {} : { deviceKind: deviceKindOf(userAgent) }),
    ...(headers.get("sec-fetch-site") === "cross-site" ? { crossSite: true } : {}),
    ...(login === undefined ? {} : { login }),
  };
}

/** The refusals of authorize that a token gets when it may not call the operation. */
const TOKEN_FORBIDDEN: ReadonlySet<Refusal["kind"]> = new Set(["session-required", "scope-missing", "company-required", "permission-missing"]);

/**
 * A refusal as /v1 answers it. A request with a bearer token gets RFC
 * 6750's error code (3.1) in its Bearer challenge. A 401 to one, whose token
 * names no actor, is invalid_token on an operation that names a scope, with
 * the same text whatever the token was: unknown, revoked, of another kind,
 * not in the bearer form, or of a membership that is not active. An
 * operation without a scope takes no bearer token, so its 401 has the
 * cookie's challenge alone, and no invalid_token. A 403 that authorize
 * gives a token is insufficient_scope, with the scope it lacks for
 * scope-missing. A request without a bearer token gets the operation's
 * plain challenge on a 401 and none on a 403.
 */
export function refusalAnswer(operation: Operation, refusal: Refusal, headers: Headers, principal: Principal | undefined): ProblemAnswer {
  const language = languageOf(principal);
  if (refusal.kind === "authentication-required" && carriesBearer(headers)) {
    return problemOf({ ...refusal, challenge: challengeOf(operation, { invalidToken: true }) }, language);
  }
  const answer = problemOf(refusal, language);
  if (principal === undefined || !isToken(principal.credential) || !TOKEN_FORBIDDEN.has(refusal.kind)) {
    return answer;
  }
  const challenge = bearerChallenge("insufficient_scope", refusal.kind === "scope-missing" ? refusal.scope : undefined);
  return { ...answer, headers: { ...answer.headers, "WWW-Authenticate": challenge } };
}

/**
 * The chain's first step: for an operation that runs before sign-in, the
 * limit of the request's address, or for the BankID sign-in's collect and
 * cancel of its login cookie beside a looser one of its address
 * (rate-limit.ts); then whether another site may have
 * started the request, then who acts, and whether they may call the
 * operation. Nothing of the request but its headers is read. A public
 * operation reads nothing of anyone's, so neither check touches it.
 */
function authorizeRequest(operation: Operation, deps: V1Deps): MiddlewareHandler<V1Env> {
  const isPublic = operation["x-nortfox"].permission === PUBLIC;
  const limited = operation["x-nortfox"].permission === NONE;
  return async (c, next) => {
    const over = limited ? deps.limit(c.req.raw, c.env, operation.operationId) : undefined;
    if (over !== undefined) {
      return problemResponse(over);
    }
    if (!isPublic && crossSiteRefused(operation, c.req.raw, deps.allowedOrigins)) {
      return problemResponse(crossSiteRequest());
    }
    const principal = isPublic ? undefined : await deps.resolve(c.req.raw, "rest");
    let refusal: Refusal | undefined;
    try {
      refusal = authorize(operation, principal);
    } catch (error) {
      // A principal whose company access the one membership function did not give: a fault of the server, as through MCP.
      return problemResponse(serverFailed(deps.report, error, languageOf(principal)));
    }
    if (refusal !== undefined) {
      return problemResponse(refusalAnswer(operation, refusal, c.req.raw.headers, principal));
    }
    c.set("principal", principal);
    await next();
    return undefined;
  };
}

/** The chain's last step: the body, the path parameters, the query and the key, the runner and the answer. */
function serve(handler: Handler, fields: QueryFields, deps: V1Deps): RouteHandler<V1Env> {
  const { operation } = handler;
  const takesBody = bodySchema(operation) !== undefined;
  const takesParams = paramsSchema(operation) !== undefined;
  const writes = operation["x-nortfox"].writes;
  const others = REDIRECT_TARGETS.has(operation.operationId) ? "ignore" : "refuse";
  return async (c) => {
    let body: unknown;
    if (takesBody) {
      const read = await readBody(c.req.raw, languageOf(c.get("principal")));
      if (!read.ok) {
        return problemResponse(read.answer);
      }
      body = read.value;
    }
    const params: Readonly<Record<string, string>> = takesParams ? c.req.param() : {};
    const query = readQuery(c.req.url, fields, others);
    const idempotency: OperationCall["idempotency"] = writes ? { key: readKeyHeader(c.req.raw.headers.get(IDEMPOTENCY_KEY_HEADER)) } : "none";
    const principal = c.get("principal");
    const context: RequestContext | undefined = principal === undefined ? undefined : { ...principal, channel: "rest" };
    const batch = deps.afterAnswer.batch();
    try {
      let outcome: Outcome;
      try {
        const input = { params, query: query.values, body, problems: query.problems };
        outcome = await runOperation(handler, { context, input, idempotency, request: factsOf(c, deps.trustProxy), later: batch.later }, deps);
      } catch (error) {
        return problemResponse(serverFailed(deps.report, error, languageOf(principal)));
      }
      return outcome.ok ? successResponse(outcome) : problemResponse(refusalAnswer(operation, outcome.refusal, c.req.raw.headers, principal));
    } finally {
      batch.release();
    }
  };
}

/** The methods in the order Allow names them. Hono answers HEAD from a GET route. */
const METHOD_ORDER = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"];

/** Hono's body limit: 413 for a body over the limit. */
const limitBodySize = bodyLimit({ maxSize: BODY_LIMIT, onError: (c) => problemResponse(payloadTooLarge(languageOf((c as Context<V1Env>).get("principal")))) });

/**
 * The chain's step before a route reads a body, between authorize and serve
 * for an operation that takes one, and on the OAuth endpoints that take one
 * (oauth.ts): 413 for a body over the limit. It reads a body without a
 * Content-Length whole, as it comes. When that read fails, as when the
 * client closes its connection before the body's end, the next step gets a
 * body whose read fails the same way, and its reader refuses it as a body
 * that is not what it takes: the client's failure, not the server's, so
 * nothing is reported. Hono answers a failure of a later step at that step,
 * so the one failure that reaches this step is its own read's.
 */
export const limitBody: MiddlewareHandler<V1Env> = async (c, next) => {
  try {
    return await limitBodySize(c, next);
  } catch (error) {
    c.req.raw = new Request(c.req.raw, { body: failingBody(error), duplex: "half" });
    return next();
  }
};

/** A body whose read fails with `error`. */
function failingBody(error: unknown): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.error(error);
    },
  });
}

/**
 * A path's place among the paths: each segment a 0 when it is fixed and a 1
 * when it is a parameter. At the first segment where two paths that could
 * match one request differ, the fixed one sorts first, so it answers that
 * request, as OpenAPI matches a concrete path before a templated one.
 */
function pathOrder(path: string): string {
  return path
    .split("/")
    .map((segment) => (segment.startsWith(":") ? "1" : "0"))
    .join("");
}

/**
 * The operations where another site sends the browser back, which may add
 * parameters of its own: only the OIDC sign-in's callback, the target of the
 * provider's redirect. No other site sends the browser to the sign-in's
 * start, whose address NortFox's own page builds.
 */
const REDIRECT_TARGETS: ReadonlySet<string> = new Set([completeOidcLogin.operationId]);

/** Whether an operation is a GET that writes: only one that runs before sign-in and answers 303 may be (the registry guard). */
function getThatWrites(operation: Operation): boolean {
  return operation.method === "get" && operation["x-nortfox"].writes;
}

/** A route that is not the registry's, at a registry path: its method, its path as Hono routes it, and how it mounts itself there. */
export interface SharedRoute {
  readonly method: string;
  readonly path: string;
  readonly mount: (app: Hono<V1Env>) => void;
}

/**
 * Mounts the handlers path by path, the most concrete first: at each path
 * its operations' methods, each route in `shared` at that path, then its 405
 * answer. Hono answers a request with the first route that matches it, so a
 * method that a concrete path does not take gets that path's 405, never an
 * operation of a path with a parameter in its place: PATCH
 * /v1/me/companies/recent is not updateMyMembership. A GET that writes
 * refuses HEAD first, with the path's other methods in Allow. A shared route
 * at a path that the registry does not serve is a fault of the server.
 */
export function mountV1(app: Hono<V1Env>, handlers: readonly Handler[], deps: V1Deps, shared: readonly SharedRoute[] = []): void {
  const byPath = new Map<string, Handler[]>();
  for (const handler of handlers) {
    const path = handler.operation.getRoutingPath();
    byPath.set(path, [...(byPath.get(path) ?? []), handler]);
  }
  for (const route of shared.filter((each) => !byPath.has(each.path))) {
    throw new Error(`The route ${route.method} ${route.path} shares no path of the registry.`);
  }
  const paths = [...byPath].sort(([a], [b]) => {
    const [first, second] = [pathOrder(a), pathOrder(b)];
    return first < second ? -1 : first > second ? 1 : 0;
  });
  for (const [path, served] of paths) {
    const others = shared.filter((route) => route.path === path);
    const writingGet = served.some((handler) => getThatWrites(handler.operation));
    const methods = new Set<string>([...served.map((handler) => handler.operation.method.toUpperCase()), ...others.map((route) => route.method)]);
    if (methods.has("GET") && !writingGet) {
      methods.add("HEAD");
    }
    const allow = METHOD_ORDER.filter((method) => methods.has(method));
    for (const handler of served) {
      const { operation } = handler;
      const method = operation.method.toUpperCase();
      const first = authorizeRequest(operation, deps);
      const last = serve(handler, queryFields(operation), deps);
      if (getThatWrites(operation)) {
        // A GET takes no body.
        app.on(method, path, headRefused(allow), first, last);
      } else if (bodySchema(operation) === undefined) {
        app.on(method, path, first, last);
      } else {
        app.on(method, path, first, limitBody, last);
      }
    }
    for (const route of others) {
      route.mount(app);
    }
    app.all(path, () => problemResponse(methodNotAllowed(allow)));
  }
}

/** The first step of a GET that writes: a HEAD request, which Hono sends through the GET route, gets 405 with the path's methods, and runs nothing. */
function headRefused(allow: readonly string[]): MiddlewareHandler<V1Env> {
  return async (c, next) => {
    if (c.req.method === "HEAD") {
      return problemResponse(methodNotAllowed(allow));
    }
    await next();
    return undefined;
  };
}
