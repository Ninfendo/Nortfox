// SPDX-License-Identifier: AGPL-3.0-only

// The fourth guard of the registry: the server serves /v1 from the registry
// only, and beside it the routes that the guard pins: the OAuth endpoints of
// the MCP login (plan 2.12). The compatible API serves /3 through one
// catch-all, which routes each established path to a registry operation
// with a scope, and /oauth-v1 holds only the endpoints that the guard pins
// (slice 2e, plan 2.3). The guard reads the finished app's routes, so a
// route added anywhere after createApp is found. startServer runs it before
// it listens (start.test.ts), and so do the test app builders.

import { REGISTRY, getCompany, listRecentCompanies } from "@nortfox/contract";
import { describe, expect, it } from "vitest";
import { buildTestApp, testListAccounts, untouchedDatabase, testResolver } from "../../test/api.ts";
import { COMPATIBLE_TEST_REGISTRY, COMPATIBLE_TEST_ROUTES, TEST_LIST_ROUTE, TEST_NUMBERED_ROUTE, compatibleTestApp, compatibleTestHandlers } from "../../test/compatible.ts";
import { TEST_CHANGE_CARD_ROUTE } from "../../test/compatible-cards.ts";
import { SHAPES_REGISTRY } from "../../test/shapes.ts";
import { compatibleRoute, type CompatibleRoute } from "../modules/compatible-api/route.ts";
import { COMPATIBLE_ROUTES } from "../modules/compatible-api/routes.ts";
import {
  PINNED_COMPATIBLE_ROUTES,
  PINNED_V1_ROUTES,
  assertCompatibleRoutes,
  assertV1Routes,
  compatibleRouteProblems,
  compatibleListProblems,
  compatibleTableProblems,
  v1RouteProblems,
  type Route,
} from "./route-guard.ts";

const SERVED: Route[] = [
  { method: "GET", path: "/v1/health" },
  { method: "GET", path: "/v1/company" },
  { method: "GET", path: "/v1/company" },
  { method: "ALL", path: "/v1/health" },
  { method: "ALL", path: "/v1/company" },
  { method: "GET", path: "/openapi.json" },
];

describe("v1RouteProblems", () => {
  it("accepts the registry's routes, each with its chain, and their 405 answers", () => {
    expect(v1RouteProblems(SERVED, REGISTRY)).toEqual([]);
  });

  it("names a /v1 route that is not in the registry", () => {
    expect(v1RouteProblems([...SERVED, { method: "GET", path: "/v1/stray" }], REGISTRY)).toEqual([
      "GET /v1/stray is a route under /v1 that no operation of the registry declares.",
    ]);
  });

  it.each([
    ["POST", "/v1/company"],
    ["ALL", "/v1/stray"],
    ["ALL", "/v1/*"],
    ["GET", "/v1"],
    ["GET", "/v1/"],
    ["ALL", "*"],
    ["ALL", "/*"],
    ["GET", "/:version/company"],
    ["GET", "/:version{v1}/company"],
    ["GET", "/v*/company"],
  ])("names %s %s", (method, path) => {
    expect(v1RouteProblems([{ method, path }], REGISTRY)).toEqual([
      `${method} ${path} is a route under /v1 that no operation of the registry declares.`,
    ]);
  });

  it("accepts a route with a path parameter as Hono names it, and names the registry's own spelling as a stray route", () => {
    const routes: Route[] = [
      { method: "GET", path: "/v1/test-things/:thingId" },
      { method: "DELETE", path: "/v1/test-things/:thingId" },
      { method: "ALL", path: "/v1/test-things/:thingId" },
    ];
    expect(v1RouteProblems(routes, SHAPES_REGISTRY)).toEqual([]);
    expect(v1RouteProblems([{ method: "GET", path: "/v1/test-things/{thingId}" }], SHAPES_REGISTRY)).toEqual([
      "GET /v1/test-things/{thingId} is a route under /v1 that no operation of the registry declares.",
    ]);
  });

  it.each([
    ["GET", "/openapi.json"],
    ["ALL", "/mcp"],
    ["GET", "/v10/company"],
    ["GET", "/V1/company"],
    ["GET", "/health"],
    ["GET", "/.well-known/oauth-authorization-server"],
    ["ALL", "/.well-known/openid-configuration"],
  ])("lets %s %s through: it serves no /v1 path", (method, path) => {
    expect(v1RouteProblems([{ method, path }], REGISTRY)).toEqual([]);
  });
});

describe("the pinned routes outside the registry", () => {
  /** The OAuth endpoints of the MCP login (plan 2.12), each with its method, its preflight and its 405 answer. */
  const OAUTH: Route[] = [
    ...[
      ["GET", "/v1/oauth/authorize"],
      ["POST", "/v1/oauth/token"],
      ["POST", "/v1/oauth/revoke"],
      ["POST", "/v1/oauth/register"],
    ].flatMap(([method, path]) => [
      { method: String(method), path: String(path) },
      { method: "OPTIONS", path: String(path) },
      { method: "ALL", path: String(path) },
    ]),
  ];

  /**
   * The form POSTs of an OIDC provider that answers by form, as Apple does
   * (plan 2.17): the sign-in's at completeOidcLogin's path, whose 405 answer
   * is the registry's, and the link's, with a 405 answer of its own.
   */
  const OIDC_FORMS: Route[] = [
    { method: "POST", path: "/v1/auth/oidc/:provider/callback" },
    { method: "POST", path: "/v1/me/oidc/apple/callback" },
    { method: "ALL", path: "/v1/me/oidc/apple/callback" },
  ];

  it("are the four OAuth endpoints, each with its method, its preflight and its 405 answer, and the two form POSTs of an OIDC provider's answer, and nothing else", () => {
    expect([...PINNED_V1_ROUTES].sort((a, b) => `${a.path} ${a.method}`.localeCompare(`${b.path} ${b.method}`))).toEqual(
      [...OAUTH, ...OIDC_FORMS].sort((a, b) => `${a.path} ${a.method}`.localeCompare(`${b.path} ${b.method}`)),
    );
  });

  it("pass the guard, each with its chain", () => {
    expect(v1RouteProblems([...OAUTH, ...OAUTH, ...OIDC_FORMS, ...SERVED], REGISTRY)).toEqual([]);
  });

  it.each([
    ["GET", "/v1/me/oidc/apple/callback"],
    ["POST", "/v1/me/oidc/google/callback"],
    ["POST", "/v1/me/oidc/:provider/callback"],
    ["PUT", "/v1/auth/oidc/:provider/callback"],
    ["OPTIONS", "/v1/me/oidc/apple/callback"],
  ])("still names %s %s beside the form POSTs", (method, path) => {
    expect(v1RouteProblems([...OIDC_FORMS, { method, path }], REGISTRY)).toEqual([`${method} ${path} is a route under /v1 that no operation of the registry declares.`]);
  });

  it.each([
    ["POST", "/v1/oauth/authorize"],
    ["GET", "/v1/oauth/token"],
    ["PUT", "/v1/oauth/revoke"],
    ["DELETE", "/v1/oauth/register"],
    ["GET", "/v1/oauth/stray"],
    ["OPTIONS", "/v1/oauth/stray"],
    ["ALL", "/v1/oauth/*"],
    ["ALL", "/v1/oauth"],
    ["GET", "/v1/oauth/authorize/"],
    ["GET", "/v1/oauth/Authorize"],
    ["OPTIONS", "/v1/company"],
    ["GET", "/v1/oauth/:endpoint"],
  ])("still names %s %s, which no pin and no operation declares", (method, path) => {
    expect(v1RouteProblems([...OAUTH, { method, path }], REGISTRY)).toEqual([`${method} ${path} is a route under /v1 that no operation of the registry declares.`]);
  });

  it("serve each one in the app as createApp builds it", () => {
    const { hono } = buildTestApp({ database: untouchedDatabase(), resolve: testResolver({}) });
    const served = new Set(hono.routes.map((route) => `${route.method} ${route.path}`));
    for (const route of PINNED_V1_ROUTES) {
      expect(served, `${route.method} ${route.path}`).toContain(`${route.method} ${route.path}`);
    }
  });
});

describe("assertV1Routes", () => {
  function app() {
    return buildTestApp({ database: untouchedDatabase(), resolve: testResolver({}) });
  }

  it("passes the app as createApp builds it", () => {
    expect(() => {
      assertV1Routes(app());
    }).not.toThrow();
  });

  it("throws on an app with a /v1 route added after createApp, and names it", () => {
    const built = app();
    built.hono.get("/v1/stray", (c) => c.text("stray"));
    built.hono.use("/v1/*", async (_c, next) => {
      await next();
    });
    expect(() => {
      assertV1Routes(built);
    }).toThrow(
      "The app serves routes under /v1 that are not in the registry:\n" +
        "- GET /v1/stray is a route under /v1 that no operation of the registry declares.\n" +
        "- ALL /v1/* is a route under /v1 that no operation of the registry declares.",
    );
  });

  it("throws on an app with a route beside the pinned OAuth endpoints, and names it", () => {
    const built = app();
    built.hono.get("/v1/oauth/introspect", (c) => c.text("stray"));
    expect(() => {
      assertV1Routes(built);
    }).toThrow(
      "The app serves routes under /v1 that are not in the registry:\n" + "- GET /v1/oauth/introspect is a route under /v1 that no operation of the registry declares.",
    );
  });
});


describe("compatibleRouteProblems (plan 2.3)", () => {
  it("pins only the catch-all of /3, the authorization step's two methods, the token step and the revoke endpoint: /oauth-v1 has no other endpoint", () => {
    expect(PINNED_COMPATIBLE_ROUTES).toEqual([
      { method: "ALL", path: "/3" },
      { method: "ALL", path: "/3/*" },
      { method: "GET", path: "/oauth-v1/auth" },
      { method: "POST", path: "/oauth-v1/auth" },
      { method: "POST", path: "/oauth-v1/token" },
      { method: "POST", path: "/oauth-v1/revoke" },
    ]);
  });

  it("accepts the pinned routes, each with its chain, and the routes of the rest of the app", () => {
    expect(compatibleRouteProblems([...PINNED_COMPATIBLE_ROUTES, ...PINNED_COMPATIBLE_ROUTES, ...SERVED])).toEqual([]);
  });

  it.each([
    ["GET", "/3/companyinformation"],
    ["GET", "/3"],
    ["ALL", "/3/companyinformation/*"],
    ["GET", "/3/:resource"],
    ["POST", "/3/*"],
  ])("names %s %s, a route under /3 beside the catch-all", (method, path) => {
    expect(compatibleRouteProblems([...PINNED_COMPATIBLE_ROUTES, { method, path }])).toEqual([`${method} ${path} is a route under /3 that is not the compatible API's catch-all.`]);
  });

  it.each([
    ["PUT", "/oauth-v1/auth"],
    ["ALL", "/oauth-v1/auth"],
    ["GET", "/oauth-v1/auth/"],
    ["GET", "/oauth-v1/:endpoint"],
    ["GET", "/oauth-v1/token"],
    ["ALL", "/oauth-v1/token"],
    ["GET", "/oauth-v1/revoke"],
    ["ALL", "/oauth-v1/revoke"],
    ["ALL", "/oauth-v1/*"],
    ["GET", "/oauth-v1"],
  ])("names %s %s, a route under /oauth-v1 that the guard does not pin", (method, path) => {
    expect(compatibleRouteProblems([{ method, path }])).toEqual([`${method} ${path} is a route under /oauth-v1 that the compatible API does not pin.`]);
  });

  it.each([
    ["GET", "/3x"],
    ["GET", "/30/companyinformation"],
    ["GET", "/oauth-v1x/token"],
    ["GET", "/OAUTH-V1/token"],
    ["GET", "/v1/company"],
    ["GET", "/openapi.json"],
  ])("lets %s %s through: it serves no path under /3 or /oauth-v1", (method, path) => {
    expect(compatibleRouteProblems([{ method, path }])).toEqual([]);
  });

  it("serves each pinned route in the app as createApp builds it", () => {
    const { hono } = buildTestApp({ database: untouchedDatabase(), resolve: testResolver({}) });
    const served = hono.routes.map((route) => `${route.method} ${route.path}`);
    for (const route of PINNED_COMPATIBLE_ROUTES) {
      expect(served).toContain(`${route.method} ${route.path}`);
    }
  });
});

describe("compatibleTableProblems (plan 2.3)", () => {
  /** A row of the company read, with another path. */
  function companyRow(path: string): CompatibleRoute {
    return compatibleRoute({ method: "GET", path, operation: getCompany, query: { names: [], others: "ignore" }, input: () => ({ query: {}, body: undefined }), output: (company) => company });
  }

  it("accepts the shipped table, and the test-only route beside it in the tests' registry", () => {
    expect(compatibleTableProblems(COMPATIBLE_ROUTES, REGISTRY)).toEqual([]);
    expect(compatibleTableProblems([...COMPATIBLE_ROUTES, TEST_NUMBERED_ROUTE], COMPATIBLE_TEST_REGISTRY)).toEqual([]);
  });

  it("ships the company read and the user read, operations of the registry with a scope, and no test-only row", () => {
    expect(COMPATIBLE_ROUTES.map((row) => [row.method, row.path, row.operation.operationId])).toEqual([
      ["GET", "/3/companyinformation", "getCompany"],
      ["GET", "/3/me", "getMe"],
    ]);
    for (const row of COMPATIBLE_ROUTES) {
      expect(REGISTRY).toContain(row.operation);
    }
  });

  it("names a row whose operation is not in the registry", () => {
    expect(compatibleTableProblems([TEST_NUMBERED_ROUTE], REGISTRY)).toEqual([
      "The compatible route GET /3/testthings/{number} calls testReadNumbered, which is not in the registry.",
    ]);
  });

  it("names a row whose operation names no scope, which a token can never call", () => {
    const row = compatibleRoute({ method: "GET", path: "/3/recent", operation: listRecentCompanies, query: { names: [], others: "ignore" }, input: () => ({ query: {}, body: undefined }), output: (recent) => recent });
    expect(compatibleTableProblems([row], REGISTRY)).toEqual(["The compatible route GET /3/recent calls listRecentCompanies, which names no scope."]);
  });

  it("names a row with a path id and no answer for an id that names nothing", () => {
    const { method, path, operation, query, input, output } = TEST_NUMBERED_ROUTE;
    const row: CompatibleRoute = { method, path, operation, query, input, output };
    expect(compatibleTableProblems([row], COMPATIBLE_TEST_REGISTRY)).toEqual([
      "The compatible route GET /3/testthings/{number} has a path id and no answer for an id that names nothing.",
    ]);
  });

  it("names a key field whose path id its path does not have, which no number would match", () => {
    const keyed: CompatibleRoute = { ...TEST_CHANGE_CARD_ROUTE, body: { wrapper: "TestCard", mode: "change", fields: { "@url": { readOnly: true }, Number: { kind: "integer", key: "card" }, Size: { kind: "integer" } } } };
    expect(compatibleTableProblems([keyed], COMPATIBLE_TEST_REGISTRY)).toEqual([
      "The compatible route PUT /3/testcards/{number} has the key field Number, whose path id card its path does not have.",
    ]);
    expect(compatibleTableProblems([TEST_CHANGE_CARD_ROUTE], COMPATIBLE_TEST_REGISTRY)).toEqual([]);
  });

  it.each(["/v1/company", "3/companyinformation", "/3", "/3/", "/3x/companyinformation", "/3/company/", "/3//company"])("names a row whose path %s is not one under /3/ with a name in each segment", (path) => {
    expect(compatibleTableProblems([companyRow(path)], REGISTRY)).toEqual([`The compatible route GET ${path} is not a path under /3/ with a name or a {name} in each segment.`]);
  });

  it("names a second row of one method and path", () => {
    expect(compatibleTableProblems([companyRow("/3/companyinformation"), companyRow("/3/companyinformation")], REGISTRY)).toEqual([
      "The compatible route GET /3/companyinformation comes twice.",
    ]);
  });

  it("names a row to a list with no paging variant, a list whose handler takes no offset, and a paging variant on a route that is no list (plan 2.6)", () => {
    const handlers = compatibleTestHandlers();
    expect(compatibleListProblems(COMPATIBLE_TEST_ROUTES, handlers)).toEqual([]);
    const { paging, ...unpaged } = TEST_LIST_ROUTE;
    expect(paging).toBe("first-page");
    const noOffset = compatibleRoute({ ...TEST_LIST_ROUTE, path: "/3/accountsbycursor", operation: testListAccounts });
    const pagedRead: CompatibleRoute = { ...TEST_NUMBERED_ROUTE, paging: "refuse" };
    expect(compatibleListProblems([unpaged, noOffset, pagedRead], handlers)).toEqual([
      "The compatible route GET /3/testaccounts calls testListYearAccounts, a list, and names no paging variant.",
      "The compatible route GET /3/accountsbycursor calls testListAccounts, a list whose handler takes no offset.",
      "The compatible route GET /3/testthings/{number} names a paging variant, and testReadNumbered is no list.",
    ]);
    // A row whose operation has no handler is named as not in the registry, and not here.
    expect(compatibleListProblems([TEST_LIST_ROUTE], [])).toEqual([]);
  });

  it("stops createApp at a route to a list whose handler takes no offset", () => {
    const noOffset = compatibleRoute({ ...TEST_LIST_ROUTE, path: "/3/accountsbycursor", operation: testListAccounts });
    expect(() =>
      buildTestApp({ database: untouchedDatabase(), resolve: testResolver({}), registry: COMPATIBLE_TEST_REGISTRY, handlers: compatibleTestHandlers(), compatibleRoutes: [noOffset] }),
    ).toThrow("The compatible routes have problems:\n- The compatible route GET /3/accountsbycursor calls testListAccounts, a list whose handler takes no offset.");
  });

  it("stops createApp, which names each problem", () => {
    const row = compatibleRoute({ method: "GET", path: "/3/recent", operation: listRecentCompanies, query: { names: [], others: "ignore" }, input: () => ({ query: {}, body: undefined }), output: (recent) => recent });
    expect(() => buildTestApp({ database: untouchedDatabase(), resolve: testResolver({}), compatibleRoutes: [row, TEST_NUMBERED_ROUTE] })).toThrow(
      "The compatible routes have problems:\n" +
        "- The compatible route GET /3/recent calls listRecentCompanies, which names no scope.\n" +
        "- The compatible route GET /3/testthings/{number} calls testReadNumbered, which is not in the registry.",
    );
  });
});

describe("assertCompatibleRoutes", () => {
  it("passes the app as createApp builds it, with a test-only route of its registry", () => {
    expect(() => {
      assertCompatibleRoutes(compatibleTestApp({ resolve: testResolver({}) }));
    }).not.toThrow();
  });

  it("throws on an app with a route under /3 or /oauth-v1 added after createApp, and names each", () => {
    const built = buildTestApp({ database: untouchedDatabase(), resolve: testResolver({}) });
    built.hono.get("/3/stray", (c) => c.text("stray"));
    built.hono.post("/oauth-v1/introspect", (c) => c.text("stray"));
    expect(() => {
      assertCompatibleRoutes(built);
    }).toThrow(
      "The app serves routes under /3 or /oauth-v1 that are not the compatible API's:\n" +
        "- GET /3/stray is a route under /3 that is not the compatible API's catch-all.\n" +
        "- POST /oauth-v1/introspect is a route under /oauth-v1 that the compatible API does not pin.",
    );
  });
});
