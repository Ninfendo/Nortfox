// SPDX-License-Identifier: AGPL-3.0-only

// The fourth guard of the registry: the server serves /v1 from the registry
// only, and beside it the routes that the guard pins: the OAuth endpoints of
// the MCP login (plan 2.12). The guard reads the finished app's routes, so a
// route added anywhere after createApp is found. startServer runs it before
// it listens (start.test.ts), and so do the test app builders.

import { REGISTRY } from "@nortfox/contract";
import { describe, expect, it } from "vitest";
import { buildTestApp, untouchedDatabase, testResolver } from "../../test/api.ts";
import { SHAPES_REGISTRY } from "../../test/shapes.ts";
import { PINNED_V1_ROUTES, assertV1Routes, v1RouteProblems, type Route } from "./route-guard.ts";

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
