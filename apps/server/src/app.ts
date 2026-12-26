// SPDX-License-Identifier: AGPL-3.0-only

// The app: /v1 from the registry, /mcp with a tool for each of its
// operations, the MCP login's metadata documents and OAuth endpoints, which
// the install's public origin issues (api/oauth.ts), the form POSTs of an
// OIDC provider's answer (api/oidc-callbacks.ts), the compatible API under /3
// (modules/compatible-api: the established API's paths and answers over the
// same operations, decision 12), the API description at
// /openapi.json, and problem details for an unknown path and for an error
// the server did not expect. The operations that run before sign-in and the
// OAuth routes share one limit per address (api/rate-limit.ts), but for the
// BankID sign-in's collect and cancel with a login cookie: they count in the
// bucket of their cookie, beside a looser one of the address. createApp
// checks what it is given: the registry guard runs on the registry, each
// operation must have exactly one handler, each compatible route must call
// an operation of the registry that names a scope, and each allowed origin
// must be an origin as a browser sends it. It never listens; startServer
// does that, after it checks the app's routes under /v1, /3 and /oauth-v1.
//
// /v1, /mcp and /3 share the runner's dependencies, above all the idempotency
// keys in flight, so a key that a REST request holds gives 409 to an MCP
// call, and the other way round. They share the allowed origins too: /v1's
// cross-site check and /mcp's Origin check take the same list. The install
// secret gives the key of each write's request fingerprint, and the sign-in
// seals each TOTP secret with it. The one password wrapper hashes and checks
// every password, at most as many at once as the host has cores. The
// install's mail, when it has one set up, sends the invitations.
//
// An error that the server did not expect goes to the reporter, with an
// error id: the one that /v1's 500 carries, and a new one for /3's 500,
// which carries none. The default one logs only what api/report.ts lets
// through: never a database error's detail, a token, a personnummer or an
// e-mail address.

import { PERMISSIONS, REGISTRY, registryProblems, type BrandLogo, type Operation, type OperatorLinks } from "@nortfox/contract";
import { SHADCN_THEMES, type ThemeData } from "@nortfox/engine";
import { Hono } from "hono";
import { AfterAnswerQueue } from "./api/after-answer.ts";
import type { ContextResolver } from "./api/context.ts";
import { KeysInFlight } from "./api/idempotency.ts";
import { CompanyTurns } from "./api/turns.ts";
import { operationRightsOf, type Handler } from "./api/operation.ts";
import { mountMcp } from "./api/mcp.ts";
import { mountOAuth } from "./api/oauth.ts";
import { languageOf, notFound, problemResponse, serverFailed, type Reporter } from "./api/problem.ts";
import { addressLimit, requestLimiters } from "./api/rate-limit.ts";
import { reportSafely } from "./api/report.ts";
import { mountV1, type V1Env } from "./api/v1.ts";
import type { InstallKey } from "./auth/install-key.ts";
import { allowedOrigins, isOrigin } from "./auth/origin.ts";
import { PasswordHasher } from "./auth/password.ts";
import type { Database } from "./db/database.ts";
import type { InstallMail } from "./mail/mailer.ts";
import { guardedBankId, type BankIdProvider } from "./modules/auth/bankid/provider.ts";
import { OidcProviders } from "./modules/auth/oidc.ts";
import { signingKeyOf, type SigningKey } from "./modules/compatible-api/login/jwt.ts";
import { mountCompatible } from "./modules/compatible-api/mount.ts";
import type { CompatibleRoute } from "./modules/compatible-api/route.ts";
import { COMPATIBLE_ROUTES } from "./modules/compatible-api/routes.ts";
import { loginFormRoute, mountLinkForm } from "./api/oidc-callbacks.ts";
import { serverHandlers } from "./handlers.ts";
import { openApiDocument } from "./openapi.ts";

export interface AppOptions {
  /** The version the server reports, from its package.json. */
  readonly version: string;
  /** Reads who acts from a request's headers. */
  readonly resolve: ContextResolver;
  readonly database: Database;
  /** The key that signs each list's cursors: at least 32 bytes. */
  readonly cursorKey: Uint8Array;
  /** The install secret (auth/install-key.ts). */
  readonly installKey: InstallKey;
  /** The operations to serve. By default the registry. */
  readonly registry?: readonly Operation[];
  /** One handler per operation. By default the server's own. */
  readonly handlers?: readonly Handler[];
  /**
   * The compatible API's routes under /3, each a registry operation's. By
   * default the table that ships (modules/compatible-api/routes.ts). A test
   * passes its own test-only routes (plan D44).
   */
  readonly compatibleRoutes?: readonly CompatibleRoute[];
  /**
   * The key that signs the compatible API's access tokens
   * (modules/compatible-api/login/jwt.ts). By default the app makes its own
   * when it signs its first token. The server makes one at its start, so no
   * request waits for it (server-options.ts).
   */
  readonly accessTokenKey?: SigningKey;
  /** The permissions an operation may need besides "public". By default the contract's. */
  readonly permissions?: readonly string[];
  /** Told of every error that answers 500, with an error id: the one that /v1's 500 carries, or a new one for /3's 500, which carries none. Also told of work after an answer that fails. By default the safe report on console.error (api/report.ts). */
  readonly report?: Reporter;
  /** The server's clock. By default the system's. */
  readonly now?: () => Date;
  /**
   * The one wrapper of passwords. By default one at the production cost
   * (auth/password.ts). The tests that only need some password pass a small
   * cost; the production cost has its own test.
   */
  readonly passwordHasher?: PasswordHasher;
  /**
   * The browser origins of the install, such as https://nortfox.example: the
   * origins that may call /mcp, and that /v1's writes with the session
   * cookie, and its sign-ins, must come from. By default none: such a
   * request with an Origin header gets 403, and one without, from a program
   * that is not a browser, is served.
   */
  readonly allowedOrigins?: readonly string[];
  /**
   * The install's mail: the mailer and the origin its links start with. By
   * default none, and the operations that send a mail refuse with
   * mail-not-configured.
   */
  readonly mail?: InstallMail;
  /**
   * The install's BankID provider. By default none, as an install has
   * without its three BankID settings (modules/auth/bankid/settings.ts,
   * config.ts), and the BankID operations refuse with bankid-not-configured.
   * The tests pass their fake or the real provider against the stand-in
   * (in apps/server/test), which no setting of an install selects.
   */
  readonly bankId?: BankIdProvider;
  /**
   * The install's OIDC providers (modules/auth/oidc.ts), from its providers
   * file. By default none, and the OIDC operations refuse with
   * oidc-not-configured. The tests pass providers that point at their
   * identity provider in the test's process (apps/server/test).
   */
  readonly oidc?: OidcProviders;
  /**
   * The brands whose logo file the install serves, which the server checked
   * at start (modules/auth/brand-logos.ts). By default none, and the login
   * page shows each brand's button as NortFox's own, with the brand's title.
   */
  readonly brandLogos?: readonly BrandLogo[];
  /**
   * The addresses of the operator's privacy notice and terms
   * (modules/status/operator-links.ts). By default neither, and no screen
   * and no mail has a link to one.
   */
  readonly operatorLinks?: OperatorLinks;
  /**
   * The origin people open NortFox at, such as https://nortfox.example: the
   * issuer of the MCP login, and the origin of its resource, /mcp. Its web
   * app's page takes the person's step of an authorization request.
   */
  readonly publicOrigin: string;
  /**
   * The token values of the appearance's colours, which a save of a
   * person's appearance resolves and checks for contrast. By default
   * shadcn's, which the engine ships. A test passes values that fail a pair
   * (issue #13, I6).
   */
  readonly appearanceThemes?: ThemeData;
  /**
   * Whether a proxy that adds X-Forwarded-For, such as the stack's Caddy,
   * stands in front of the server (NORTFOX_TRUST_PROXY). Then the server
   * reads a request's address from the proxy's hop of that header, for the
   * limit of each address and for a sign-in's entries. By default none does,
   * and the address is the socket's.
   */
  readonly trustProxy?: boolean;
}

/** The app as the server serves it: the Hono app, the registry it serves under /v1, and the work it runs after its answers. */
export interface ServerApp {
  readonly hono: Hono<V1Env>;
  readonly registry: readonly Operation[];
  /** The work after the answers. A served request holds a batch while it runs; a stop and the tests wait in idle(). */
  readonly afterAnswer: Pick<AfterAnswerQueue, "batch" | "idle">;
}

/** The shortest key that signs the cursors. */
const CURSOR_KEY_BYTES = 32;

function listed(heading: string, problems: readonly string[]): string {
  return `${heading}\n${problems.map((problem) => `- ${problem}`).join("\n")}`;
}

/** Each operation's one handler, in the registry's order. Throws on an operation with none or more, and on a handler of no operation. */
function handlersOf(registry: readonly Operation[], handlers: readonly Handler[]): Handler[] {
  const problems: string[] = [];
  const served: Handler[] = [];
  for (const operation of registry) {
    const [first, ...more] = handlers.filter((handler) => handler.operation === operation);
    if (first === undefined) {
      problems.push(`${operation.operationId} has no handler.`);
    } else if (more.length > 0) {
      problems.push(`${operation.operationId} has more than one handler.`);
    } else {
      served.push(first);
    }
  }
  for (const handler of handlers.filter((each) => !registry.includes(each.operation))) {
    problems.push(`The handler of ${handler.operation.operationId} serves an operation that is not in the registry.`);
  }
  if (problems.length > 0) {
    throw new Error(listed("The app cannot serve its registry:", problems));
  }
  return served;
}

function systemClock(): Date {
  return new Date();
}

/**
 * What was thrown, from the error that reaches the app's own handler. Hono 5
 * gives that handler a thrown value that is not an Error wrapped in a plain
 * Error, whose cause is the value and whose message is the value when it is a
 * string, and empty otherwise. The reporter gets the value as it was thrown,
 * so the safe report names only its type, never a string's text
 * (api/report.ts). Any other Error is reported as it is.
 */
function thrownValue(error: Error): unknown {
  const wrapped =
    Object.getPrototypeOf(error) === Error.prototype &&
    Object.hasOwn(error, "cause") &&
    !(error.cause instanceof Error) &&
    error.message === (typeof error.cause === "string" ? error.cause : "");
  return wrapped ? error.cause : error;
}

/**
 * The registry guard's problems, by registry and by the permissions it is
 * checked against. The guard is pure and walks every operation's schemas,
 * so each registry is checked once in a process: the tests build many apps
 * of one registry.
 */
const registryChecks = new WeakMap<readonly Operation[], Map<string, readonly string[]>>();

function problemsOf(registry: readonly Operation[], permissions: readonly string[]): readonly string[] {
  const byPermissions = registryChecks.get(registry) ?? new Map<string, readonly string[]>();
  registryChecks.set(registry, byPermissions);
  const key = permissions.join(" ");
  const problems = byPermissions.get(key) ?? registryProblems(registry, permissions);
  byPermissions.set(key, problems);
  return problems;
}

/** Builds the app with every route. */
export function createApp(options: AppOptions): ServerApp {
  const registry = options.registry ?? REGISTRY;
  const report = options.report ?? reportSafely;
  const problems = problemsOf(registry, options.permissions ?? Object.keys(PERMISSIONS));
  if (problems.length > 0) {
    throw new Error(listed("The registry has problems:", problems));
  }
  const handlers = handlersOf(registry, options.handlers ?? serverHandlers(options.version));
  if (options.cursorKey.length < CURSOR_KEY_BYTES) {
    throw new Error(`The cursor key must be at least ${String(CURSOR_KEY_BYTES)} bytes long.`);
  }
  if (!isOrigin(options.publicOrigin)) {
    throw new Error(`The public origin "${options.publicOrigin}" is not an origin as a browser sends it, such as https://nortfox.example.`);
  }

  const hono = new Hono<V1Env>();
  const afterAnswer = new AfterAnswerQueue(report);
  const now = options.now ?? systemClock;
  const trustProxy = options.trustProxy ?? false;
  const deps = {
    resolve: options.resolve,
    database: options.database,
    cursorKey: options.cursorKey,
    fingerprintKey: options.installKey.key("idempotency-fingerprint v1"),
    keysInFlight: new KeysInFlight(),
    turns: new CompanyTurns(),
    now,
    services: {
      passwords: options.passwordHasher ?? new PasswordHasher(),
      installKey: options.installKey,
      mail: options.mail,
      bankId: options.bankId === undefined ? undefined : guardedBankId(options.bankId),
      oidc: options.oidc ?? new OidcProviders([]),
      brandLogos: options.brandLogos ?? [],
      operatorLinks: options.operatorLinks ?? {},
      publicOrigin: options.publicOrigin,
      appearance: options.appearanceThemes ?? SHADCN_THEMES,
      operationRights: operationRightsOf(registry),
    },
    report,
    afterAnswer,
    allowedOrigins: allowedOrigins(options.allowedOrigins ?? []),
    trustProxy,
    limit: addressLimit(requestLimiters(now), trustProxy),
  };
  const callbacks = { publicOrigin: options.publicOrigin, limit: deps.limit };
  mountV1(hono, handlers, deps, [loginFormRoute(callbacks)]);
  mountLinkForm(hono, callbacks);
  mountOAuth(hono, { database: options.database, now, publicOrigin: options.publicOrigin, trustProxy, limit: deps.limit });
  mountMcp(hono, handlers, { ...deps, version: options.version });
  mountCompatible(hono, options.compatibleRoutes ?? COMPATIBLE_ROUTES, handlers, { ...deps, signingKey: signingKeyOf(options.accessTokenKey) });
  // The description is rendered once, at start.
  const description = JSON.stringify(openApiDocument(registry, options.version));
  hono.get("/openapi.json", () => new Response(description, { headers: { "Content-Type": "application/json" } }));
  hono.notFound(() => problemResponse(notFound()));
  // An error that reaches the app's own handler: in the language of the person, once /v1 knows who acts, and in
  // Swedish when it came before that, such as a resolver that failed. A thrown value that is not an Error comes here
  // too, and is reported as it was thrown (thrownValue).
  hono.onError((error, c) => problemResponse(serverFailed(report, thrownValue(error), languageOf(c.get("principal")))));
  return { hono, registry, afterAnswer };
}
