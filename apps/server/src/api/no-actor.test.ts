// SPDX-License-Identifier: AGPL-3.0-only

// With no actor, every operation that needs one answers 401 with the
// challenge of each credential it takes: every operation with a permission,
// and every signed-in one. Each takes the session cookie, and one that a
// token may call by its scope takes a bearer token too. An
// actor without the operation's permission gets 403. Both come before any
// part of the request is read, so a bad request gets them too, a refused
// body is never read, and the database is never asked. The health check and
// the API description stay open. The operations that run before sign-in
// need no actor (modules/auth). /mcp answers every request that names no
// actor with HTTP 401 before it reads the message, as the MCP authorization
// specification asks: with no token, its challenge names the protected
// resource metadata, and with a token that names no actor, invalid_token
// too. So no tool runs without an actor, the public ones included; a tool
// call with an actor that lacks the permission gets 403 in its result. The
// tools of the browser's session refuse every call with browser-only first
// (mcp-session-tools).

import { NONE, OPEN_PERMISSIONS, PUBLIC, challengeOf, type Operation } from "@nortfox/contract";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  MCP_ERAS,
  TEST_PUBLIC_ORIGIN,
  TEST_REGISTRY,
  bearer,
  buildTestApp,
  callTool,
  mcpClient,
  postToolCall,
  principalOf,
  problemIn,
  testResolver,
  untouchedDatabase,
  voucherBody,
} from "../../test/api.ts";
import type { ServerApp } from "../app.ts";
import { resolveNoActor } from "./context.ts";

const COMPANY = randomUUID();
const TOKENS = { nobody: await principalOf(COMPANY, { permissions: [] }) };

/** The operations that need an actor: every one but the public ones and those that run before sign-in. */
const DATA_OPERATIONS = TEST_REGISTRY.filter((operation) => ![PUBLIC, NONE].includes(operation["x-nortfox"].permission));

/** The operations that need a permission in the credential's company. */
const PERMISSION_OPERATIONS = DATA_OPERATIONS.filter((operation) => !(OPEN_PERMISSIONS as readonly string[]).includes(operation["x-nortfox"].permission));

/** A well-formed query, and each bad one that must get the same answer. */
const QUERIES = ["", "?unknown=1", "?limit=1&limit=2", "?limit=abc", "?Limit=1", "?cursor=garbage"];

/** One more than the largest body /v1 reads. */
const TOO_LARGE = 1024 * 1024 + 1;

/** A request as a test sends it, but for its credential. */
interface Sent {
  readonly path: string;
  readonly init: { readonly method: string; readonly headers: Readonly<Record<string, string>>; readonly body?: string };
}

const JSON_TYPE = { "content-type": "application/json" };
const KEY = { "idempotency-key": "8e03978e-40d5-43e8-bc93-6894a57f9324" };

/** The requests to an operation: a well-formed one and each bad one, with a write's bad bodies and its missing key. */
function requestsTo(operation: Operation): [string, Sent][] {
  const method = operation.method.toUpperCase();
  const writes = operation["x-nortfox"].writes;
  const good: Sent["init"] = writes ? { method, headers: { ...JSON_TYPE, ...KEY }, body: JSON.stringify(voucherBody()) } : { method, headers: {} };
  const sent: [string, Sent][] = QUERIES.map((query) => [`${method} ${operation.path}${query}`, { path: `${operation.path}${query}`, init: good }]);
  if (writes) {
    const path = operation.path;
    sent.push(
      [`${method} ${path} with no body`, { path, init: { method, headers: { ...JSON_TYPE, ...KEY } } }],
      [`${method} ${path} with text/plain`, { path, init: { method, headers: { "content-type": "text/plain", ...KEY }, body: "Kontorsmaterial" } }],
      [`${method} ${path} with malformed JSON`, { path, init: { method, headers: { ...JSON_TYPE, ...KEY }, body: '{"description": ' } }],
      [`${method} ${path} with a body over 1 MiB`, { path, init: { method, headers: { ...JSON_TYPE, ...KEY }, body: " ".repeat(TOO_LARGE) } }],
      [`${method} ${path} with no key`, { path, init: { method, headers: JSON_TYPE, body: JSON.stringify(voucherBody()) } }],
    );
  }
  return sent;
}

const CASES = DATA_OPERATIONS.flatMap((operation) => requestsTo(operation).map(([label, sent]) => [label, sent, operation] as const));

const PERMISSION_CASES = CASES.filter(([, , operation]) => PERMISSION_OPERATIONS.includes(operation));

/** Sends `sent` with `credential` to `app`. */
function sendTo(app: ServerApp, sent: Sent, credential: Readonly<Record<string, string>>) {
  return app.hono.request(sent.path, { ...sent.init, headers: { ...sent.init.headers, ...credential } });
}

function send(database: ReturnType<typeof untouchedDatabase>, sent: Sent, credential: Readonly<Record<string, string>>, resolve = testResolver(TOKENS)) {
  return sendTo(buildTestApp({ database, resolve }), sent, credential);
}

describe("no actor", () => {
  it("covers every operation that needs an actor, and a write's bad bodies and missing key", () => {
    expect(DATA_OPERATIONS.map((operation) => operation.operationId)).toEqual([
      "getCompany",
      "logout",
      "getSession",
      "getMe",
      "createCompany",
      "listCompanies",
      "listRecentCompanies",
      "selectCompany",
      "updateMyMembership",
      "updateCompany",
      "listPermissions",
      "listUsers",
      "getUser",
      "updateUser",
      "removeUser",
      "assignProgram",
      "removeProgram",
      "moveProgram",
      "updateUserRights",
      "inviteUser",
      "resendInvitation",
      "disconnectUserIdentity",
      "leaveCompany",
      "createApiToken",
      "listApiTokens",
      "revokeApiToken",
      "getAuthorizationRequest",
      "approveAuthorizationRequest",
      "denyAuthorizationRequest",
      "listConsents",
      "revokeConsent",
      "createClient",
      "listClients",
      "getClient",
      "updateClient",
      "rotateClientSecret",
      "deleteClient",
      "updateMe",
      "confirmPersonalEmail",
      "addPersonalIdentityNumber",
      "changePassword",
      "enrolTotp",
      "confirmTotp",
      "updateTwoStep",
      "createRecoveryCode",
      "listMyActivity",
      "deleteMe",
      "startBankIdVerification",
      "collectBankIdVerification",
      "cancelBankIdVerification",
      "startOidcLink",
      "linkOidc",
      "unlinkOidc",
      "getMyAppearance",
      "updateMyAppearance",
      "resetMyAppearance",
      "getAppearanceCatalogue",
      "testBookVoucher",
      "testListAccounts",
    ]);
    expect(PERMISSION_OPERATIONS.map((operation) => operation.operationId)).toEqual([
      "getCompany",
      "updateCompany",
      "listUsers",
      "getUser",
      "updateUser",
      "removeUser",
      "assignProgram",
      "removeProgram",
      "moveProgram",
      "updateUserRights",
      "inviteUser",
      "resendInvitation",
      "disconnectUserIdentity",
      "createApiToken",
      "listApiTokens",
      "revokeApiToken",
      "listConsents",
      "revokeConsent",
      "createClient",
      "listClients",
      "getClient",
      "updateClient",
      "rotateClientSecret",
      "deleteClient",
      "testBookVoucher",
      "testListAccounts",
    ]);
    const writeLabels = (path: string, method = "POST"): string[] => [
      ...QUERIES.map((query) => `${method} ${path}${query}`),
      `${method} ${path} with no body`,
      `${method} ${path} with text/plain`,
      `${method} ${path} with malformed JSON`,
      `${method} ${path} with a body over 1 MiB`,
      `${method} ${path} with no key`,
    ];
    expect(CASES.filter(([, , operation]) => operation["x-nortfox"].writes).map(([label]) => label)).toEqual([
      ...writeLabels("/v1/auth/logout"),
      ...writeLabels("/v1/companies"),
      ...writeLabels("/v1/session/company"),
      ...writeLabels("/v1/me/companies/{companyId}", "PATCH"),
      ...writeLabels("/v1/company", "PATCH"),
      ...writeLabels("/v1/users/{memberId}", "PATCH"),
      ...writeLabels("/v1/users/{memberId}", "DELETE"),
      ...writeLabels("/v1/users/{memberId}/programs/{program}", "PUT"),
      ...writeLabels("/v1/users/{memberId}/programs/{program}", "DELETE"),
      ...writeLabels("/v1/users/{memberId}/programs/{program}/move"),
      ...writeLabels("/v1/users/{memberId}/rights", "PUT"),
      ...writeLabels("/v1/users"),
      ...writeLabels("/v1/users/{memberId}/invitation"),
      ...writeLabels("/v1/users/{memberId}/disconnect"),
      ...writeLabels("/v1/me/companies/{companyId}/leave"),
      ...writeLabels("/v1/api-tokens"),
      ...writeLabels("/v1/api-tokens/{tokenId}", "DELETE"),
      ...writeLabels("/v1/oauth/requests/{requestId}/approve"),
      ...writeLabels("/v1/oauth/requests/{requestId}/deny"),
      ...writeLabels("/v1/consents/{consentId}", "DELETE"),
      ...writeLabels("/v1/clients"),
      ...writeLabels("/v1/clients/{clientId}", "PATCH"),
      ...writeLabels("/v1/clients/{clientId}/secret"),
      ...writeLabels("/v1/clients/{clientId}", "DELETE"),
      ...writeLabels("/v1/me", "PATCH"),
      ...writeLabels("/v1/me/email/confirm"),
      ...writeLabels("/v1/me/personal-identity-number"),
      ...writeLabels("/v1/me/password"),
      ...writeLabels("/v1/me/totp"),
      ...writeLabels("/v1/me/totp/confirm"),
      ...writeLabels("/v1/me/two-step", "PUT"),
      ...writeLabels("/v1/me/recovery-code"),
      ...writeLabels("/v1/me", "DELETE"),
      ...writeLabels("/v1/me/verifications/bankid"),
      ...writeLabels("/v1/me/verifications/bankid/{orderId}/collect"),
      ...writeLabels("/v1/me/verifications/bankid/{orderId}/cancel"),
      ...writeLabels("/v1/me/oidc/{provider}/start"),
      ...writeLabels("/v1/me/oidc/{provider}"),
      ...writeLabels("/v1/me/oidc/{provider}", "DELETE"),
      ...writeLabels("/v1/me/appearance", "PUT"),
      ...writeLabels("/v1/me/appearance", "DELETE"),
      ...writeLabels("/v1/test-vouchers"),
    ]);
  });

  it("names the session cookie's challenge, and beside it the bearer token's for an operation that a token may call", () => {
    const cookie = `Cookie realm="NortFox", cookie-name="__Host-nortfox-session"`;
    for (const operation of DATA_OPERATIONS) {
      const scoped = operation["x-nortfox"].scope !== null;
      expect(challengeOf(operation), operation.operationId).toBe(scoped ? `${cookie}, Bearer realm="NortFox"` : cookie);
    }
  });

  // One test app and one database for the five credentials of a case
  // (#199). A build of the test app costs 0.1 to 0.5 seconds on a loaded
  // machine. The first in a process costs 0.5 to 1 second, since it also
  // checks the registry. A request costs 2 to 12 ms. Five builds in the
  // file's first case ran past Vitest's 5 seconds under load. The database
  // keeps every question it is asked, so the check after each request still
  // holds for that request.
  it.each(CASES)("%s answers 401 with the challenge of each credential it takes, and asks no database", async (_label, sent, operation) => {
    const database = untouchedDatabase();
    const app = buildTestApp({ database, resolve: testResolver(TOKENS) });
    // A request with a bearer token that names no actor gets RFC 6750's invalid_token in the Bearer challenge; any other, the plain challenge.
    for (const [credential, invalidToken] of [
      [{}, false],
      [{ authorization: "Basic YTpi" }, false],
      [bearer("unknown-token"), true],
      [{ authorization: "Bearer a b" }, true],
      [{ authorization: "bearer   unknown-token" }, true],
    ] as const) {
      const response = await sendTo(app, sent, credential);
      expect(response.status).toBe(401);
      const plain = challengeOf(operation);
      const bearerTaken = operation["x-nortfox"].scope !== null;
      expect(response.headers.get("www-authenticate")).toBe(invalidToken && bearerTaken ? `${plain}, error="invalid_token"` : plain);
      expect(await problemIn(response)).toEqual({
        type: "about:blank",
        title: "Unauthorized",
        status: 401,
        detail: "Begäran anger ingen aktör. Logga in först: en webbläsare skickar sin sessionscookie och ett program sin token i huvudet Authorization.",
        code: "authentication-required",
      });
      expect(database.asked).toEqual([]);
    }
  });

  it.each(CASES)("%s answers 401 from the server's own resolver, which knows no actor", async (_label, sent) => {
    const database = untouchedDatabase();
    const response = await send(database, sent, bearer("nobody"), resolveNoActor);
    expect(response.status).toBe(401);
    expect(database.asked).toEqual([]);
  });
});

describe("an actor without the permission", () => {
  it.each(PERMISSION_CASES)("%s answers 403 permission-missing with the permission, and asks no database", async (_label, sent, operation) => {
    const database = untouchedDatabase();
    const response = await send(database, sent, bearer("nobody"));
    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toBeNull();
    const permission = operation["x-nortfox"].permission;
    expect(await problemIn(response)).toEqual({
      type: "about:blank",
      title: "Forbidden",
      status: 403,
      detail: `Aktören saknar behörigheten ${permission}, som den här åtgärden kräver.`,
      code: "permission-missing",
      permission,
    });
    expect(database.asked).toEqual([]);
  });
});

describe("a refused write's body", () => {
  it.each([
    ["no actor", {}, 401],
    ["an actor without the permission", bearer("nobody"), 403],
  ] as const)("is never read for %s", async (_who, credential, status) => {
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulls += 1;
          controller.enqueue(new TextEncoder().encode("{}"));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const database = untouchedDatabase();
    const response = await buildTestApp({ database, resolve: testResolver(TOKENS) }).hono.request("/v1/test-vouchers", {
      method: "POST",
      headers: { ...JSON_TYPE, ...KEY, ...credential },
      body,
      duplex: "half",
    });
    expect(response.status).toBe(status);
    expect(pulls).toBe(0);
    expect(body.locked).toBe(false);
    expect(database.asked).toEqual([]);
  });
});

/** A tool's arguments: none, a well-formed write, an unknown one, and every field with the wrong type. */
const ARGUMENTS: readonly [string, Readonly<Record<string, unknown>>][] = [
  ["no arguments", {}],
  ["a well-formed write", { ...voucherBody(), idempotencyKey: KEY["idempotency-key"] }],
  ["an unknown argument", { unknown: 1 }],
  ["badly typed arguments", { limit: "abc", cursor: 5, description: 5, amount: 125, idempotencyKey: 7 }],
];

/** The tools that need an actor and read their call: by MCP, a tool of the browser's session refuses every call before that. */
const TOOL_OPERATIONS = DATA_OPERATIONS.filter((operation) => operation["x-nortfox"].session !== "flow");

const TOOL_CASES = MCP_ERAS.flatMap((era) =>
  TOOL_OPERATIONS.flatMap((operation) => ARGUMENTS.map(([label, args]) => [`${operation.operationId} with ${label} (${era})`, operation, args, era] as const)),
);

const PERMISSION_TOOL_CASES = TOOL_CASES.filter(([, operation]) => PERMISSION_OPERATIONS.includes(operation));

/** Calls a tool as the token's actor on an app over `database`. */
async function callAs(database: ReturnType<typeof untouchedDatabase>, token: string, operation: Operation, args: Readonly<Record<string, unknown>>, era: (typeof MCP_ERAS)[number]) {
  const client = await mcpClient(buildTestApp({ database, resolve: testResolver(TOKENS) }), { era, token });
  try {
    return await callTool(client, operation.operationId, args);
  } finally {
    await client.close();
  }
}

/** The challenge of /mcp to a request with no token: the protected resource metadata of the test app's origin. */
const NO_TOKEN = `Bearer resource_metadata="${TEST_PUBLIC_ORIGIN}/.well-known/oauth-protected-resource/mcp"`;

/** The problem of /mcp to a request that names no actor. */
const MCP_NO_ACTOR = {
  type: "about:blank",
  title: "Unauthorized",
  status: 401,
  detail: "Begäran anger ingen aktör. En MCP-klient skickar en åtkomsttoken för MCP i huvudet Authorization: metadata för den skyddade resursen, som WWW-Authenticate anger, säger var den fås.",
  code: "authentication-required",
};

describe("no actor by MCP", () => {
  it("covers every operation that needs an actor but those of the browser's session, by both eras", () => {
    expect(TOOL_OPERATIONS.map((operation) => operation.operationId)).toEqual([
      "getCompany",
      "getMe",
      "createCompany",
      "listCompanies",
      "listRecentCompanies",
      "updateMyMembership",
      "updateCompany",
      "listPermissions",
      "listUsers",
      "getUser",
      "updateUser",
      "removeUser",
      "assignProgram",
      "removeProgram",
      "moveProgram",
      "updateUserRights",
      "inviteUser",
      "resendInvitation",
      "disconnectUserIdentity",
      "leaveCompany",
      "createApiToken",
      "listApiTokens",
      "revokeApiToken",
      "listConsents",
      "revokeConsent",
      "createClient",
      "listClients",
      "getClient",
      "updateClient",
      "rotateClientSecret",
      "deleteClient",
      "updateMe",
      "confirmPersonalEmail",
      "addPersonalIdentityNumber",
      "changePassword",
      "enrolTotp",
      "confirmTotp",
      "updateTwoStep",
      "createRecoveryCode",
      "listMyActivity",
      "deleteMe",
      "startBankIdVerification",
      "collectBankIdVerification",
      "cancelBankIdVerification",
      "startOidcLink",
      "linkOidc",
      "unlinkOidc",
      "getMyAppearance",
      "updateMyAppearance",
      "resetMyAppearance",
      "getAppearanceCatalogue",
      "testBookVoucher",
      "testListAccounts",
    ]);
    expect(TOOL_CASES).toHaveLength(MCP_ERAS.length * TOOL_OPERATIONS.length * ARGUMENTS.length);
  });

  it.each(TOOL_CASES)(
    "%s answers HTTP 401 with the protected resource metadata before it reads the message, with no token and with one that names no actor, and asks no database",
    async (_label, operation, args, era) => {
      for (const [token, resolve] of [
        [undefined, testResolver(TOKENS)],
        ["unknown-token", testResolver(TOKENS)],
        ["nobody", resolveNoActor],
      ] as const) {
        const database = untouchedDatabase();
        const answer = await postToolCall(buildTestApp({ database, resolve }), era, operation.operationId, args, token === undefined ? {} : bearer(token));
        expect(answer.status).toBe(401);
        expect(answer.headers.get("www-authenticate")).toBe(token === undefined ? NO_TOKEN : `${NO_TOKEN}, error="invalid_token"`);
        expect(answer.headers.get("content-type")).toBe("application/problem+json");
        expect(await answer.json()).toEqual(MCP_NO_ACTOR);
        expect(database.asked).toEqual([]);
      }
    },
  );

  it.each(MCP_ERAS)("gives the SDK's client of the %s era no connection without a token", async (era) => {
    const database = untouchedDatabase();
    await expect(mcpClient(buildTestApp({ database, resolve: testResolver(TOKENS) }), { era })).rejects.toThrow();
    expect(database.asked).toEqual([]);
  });
});

describe("an actor without the permission by MCP", () => {
  it.each(PERMISSION_TOOL_CASES)("%s answers isError with 403 permission-missing before it reads an argument, and asks no database", async (_label, operation, args, era) => {
    const database = untouchedDatabase();
    const permission = operation["x-nortfox"].permission;
    expect(await callAs(database, "nobody", operation, args, era)).toEqual({
      isError: true,
      structured: {
        type: "about:blank",
        title: "Forbidden",
        status: 403,
        detail: `Aktören saknar behörigheten ${permission}, som den här åtgärden kräver.`,
        code: "permission-missing",
        permission,
      },
    });
    expect(database.asked).toEqual([]);
  });
});

describe("what stays open", () => {
  it("answers GET /v1/health and /openapi.json with no actor, and asks no database", async () => {
    const database = untouchedDatabase();
    const { hono } = buildTestApp({ database, resolve: resolveNoActor });
    const health = await hono.request("/v1/health");
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: "ok", version: "0.0.0-test" });
    const description = await hono.request("/openapi.json");
    expect(description.status).toBe(200);
    expect(await description.json()).toMatchObject({ openapi: "3.1.0" });
    expect(database.asked).toEqual([]);
  });

  it("lists the tools and answers getHealth by MCP to an actor with no permission, and asks no database", async () => {
    const database = untouchedDatabase();
    const client = await mcpClient(buildTestApp({ database, resolve: testResolver(TOKENS) }), { token: "nobody" });
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(TEST_REGISTRY.map((operation) => operation.operationId));
    expect(await callTool(client, "getHealth")).toEqual({ isError: false, structured: { status: "ok", version: "0.0.0-test" } });
    expect(database.asked).toEqual([]);
    await client.close();
  });
});
