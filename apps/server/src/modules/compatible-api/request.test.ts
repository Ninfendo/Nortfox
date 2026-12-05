// SPDX-License-Identifier: AGPL-3.0-only

// The order of a compatible request's checks (issue #14, W5; plan D42, 2.3),
// on the fake database: the route, the token, the scope and the
// permission, the Accept and the Content-Type, the query's names, then its
// values. A request with two problems gets only the first. Seen on the
// established API: the route comes before the token and before the query's
// values, and the scope before the query. request.db.test.ts shows the
// boundaries that need a real database: a value before the year, and the
// year before the body. A body past 1 MiB gets 413 with no body in the
// body's place (#152): after the route, the token, the scope, the format
// and the query, and before a path id past PostgreSQL's integer.

import { request } from "node:http";
import { getMe } from "@nortfox/contract";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bearer, personOf, testResolver, tokenPrincipalOf } from "../../../test/api.ts";
import { COMPATIBLE_TEST_ROUTES, compatibleTestApp } from "../../../test/compatible.ts";
import { BODY_LIMIT } from "../../api/v1.ts";
import type { ServerApp } from "../../app.ts";
import { startServer, type RunningServer } from "../../start.ts";
import { compatibleRoute } from "./route.ts";

const COMPANY = "3c1d2e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

const CODE = /"[Cc]ode":([0-9]+)/;

describe("the order of a compatible request's checks", () => {
  let app: ServerApp;

  beforeAll(async () => {
    app = compatibleTestApp({
      resolve: testResolver({
        reader: await tokenPrincipalOf(COMPANY, { scopes: ["bookkeeping", "companyinformation"] }),
        profile: await tokenPrincipalOf(COMPANY, { scopes: ["profile"] }),
        powerless: await tokenPrincipalOf(COMPANY, { scopes: ["bookkeeping"], permissions: [] }),
      }),
    });
  });

  /** The status and the code of an answer, or its body when it has no code. */
  async function outcome(path: string, headers: Record<string, string> = {}): Promise<string> {
    const answer = await app.hono.request(path, { headers });
    const text = await answer.text();
    return `${String(answer.status)} ${CODE.exec(text)?.[1] ?? text}`;
  }

  it.each([
    ["no token", {}],
    ["a token that names nothing", bearer("unknown")],
    ["a token without the scope", bearer("profile")],
  ])("gives a wrong route with %s 2000764, also with limit=abc", async (_case, headers) => {
    expect(await outcome("/3/nosuch", headers)).toBe("400 2000764");
    expect(await outcome("/3/nosuch?limit=abc", headers)).toBe("400 2000764");
    expect(await outcome("/3/companyinformation/1?limit=abc", headers)).toBe("400 2000764");
  });

  it("gives no token 2000311 before a missing scope and before the format", async () => {
    expect(await outcome("/3/companyinformation")).toBe("403 2000311");
    expect(await outcome("/3/testthings/1", { accept: "application/xml" })).toBe("403 2000311");
  });

  it("gives a token that names nothing the 401 before the scope and the format", async () => {
    expect(await outcome("/3/testthings/1", { ...bearer("unknown"), accept: "application/xml" })).toBe('401 {"message":"unauthorized"}');
  });

  it("gives a token without the scope 2000663, before the format", async () => {
    expect(await outcome("/3/companyinformation", bearer("profile"))).toBe("400 2000663");
    expect(await outcome("/3/testthings/1", { ...bearer("profile"), accept: "application/xml" })).toBe("400 2000663");
  });

  it("gives a call that the person's role may not make 2000663, check point 15's default, before the format", async () => {
    expect(await outcome("/3/testthings/1", bearer("powerless"))).toBe("400 2000663");
    expect(await outcome("/3/testthings/1", { ...bearer("powerless"), accept: "application/xml" })).toBe("400 2000663");
  });

  it("gives the format's problem once the token may call the route", async () => {
    expect(await outcome("/3/testthings/1", { ...bearer("reader"), accept: "application/xml" })).toBe("400 1000030");
    expect(await outcome("/3/testthings/1", bearer("reader"))).toBe("200 " + '{"TestThing":{"Number":1,"Name":"Kontorsmaterial","Amount":125}}');
  });

  it("gives the format's problem before an unknown name and before a bad value", async () => {
    expect(await outcome("/3/testthings/1?foo=bar", { ...bearer("reader"), accept: "application/xml" })).toBe("400 1000030");
    expect(await outcome("/3/testthings/1?limit=abc", { ...bearer("reader"), accept: "text/html" })).toBe("400 1000030");
    const body = { "content-type": "text/plain", "content-length": "2" };
    expect(await outcome("/3/testthings/1?foo=bar", { ...bearer("reader"), ...body })).toBe("400 1000031");
  });

  it("gives an unknown name before a bad value, and a bad value once the names pass", async () => {
    expect(await outcome("/3/testthings/1?limit=abc&foo=bar", bearer("reader"))).toBe("400 2000588");
    expect(await outcome("/3/testthings/1?Limit=1", bearer("reader"))).toBe("400 2000588");
    expect(await outcome("/3/testthings/1?limit=abc", bearer("reader"))).toBe("400 2002585");
    expect(await outcome("/3/testthings/1?limit=1", bearer("reader"))).toBe("200 " + '{"TestThing":{"Number":1,"Name":"Kontorsmaterial","Amount":125}}');
  });

  it("gives the scope's problem before an unknown name and before a bad value", async () => {
    expect(await outcome("/3/testthings/1?foo=bar", bearer("profile"))).toBe("400 2000663");
    expect(await outcome("/3/testthings/1?limit=abc", bearer("profile"))).toBe("400 2000663");
  });
});

describe("the place of the 413 of a body past 1 MiB among the checks", () => {
  let app: ServerApp;

  beforeAll(async () => {
    app = compatibleTestApp({
      resolve: testResolver({
        reader: await tokenPrincipalOf(COMPANY, { scopes: ["bookkeeping"] }),
        profile: await tokenPrincipalOf(COMPANY, { scopes: ["profile"] }),
        powerless: await tokenPrincipalOf(COMPANY, { scopes: ["bookkeeping"], permissions: [] }),
      }),
    });
  });

  /** A JSON body whose Content-Length is one byte past the limit. */
  const PAST = { "content-type": "application/json", "content-length": String(BODY_LIMIT + 1) };

  /** The status and the code of an answer to `method` and `path` with `headers` and `body`, or its body when it has no code. */
  async function outcome(method: string, path: string, headers: Record<string, string>, body = "{}"): Promise<string> {
    const answer = await app.hono.request(path, { method, headers, body });
    const text = await answer.text();
    return `${String(answer.status)} ${CODE.exec(text)?.[1] ?? text}`;
  }

  it("gives the route's problems before it: no route 2000764, and a path id that is not an integer 2004968", async () => {
    expect(await outcome("POST", "/3/nosuch", { ...bearer("reader"), ...PAST })).toBe("400 2000764");
    expect(await outcome("PATCH", "/3/testthings/1", { ...bearer("reader"), ...PAST })).toBe("400 2000764");
    expect(await outcome("PUT", "/3/testthings/abc", { ...bearer("reader"), ...PAST })).toBe("400 2004968");
  });

  it("gives the token's problems before it: no token 2000311, and a token that names nothing the 401", async () => {
    expect(await outcome("POST", "/3/testthings", PAST)).toBe("403 2000311");
    expect(await outcome("POST", "/3/testthings", { ...bearer("unknown"), ...PAST })).toBe('401 {"message":"unauthorized"}');
  });

  it("gives a missing scope, and a call that the person's role may not make, 2000663 before it", async () => {
    expect(await outcome("POST", "/3/testthings", { ...bearer("profile"), ...PAST })).toBe("400 2000663");
    expect(await outcome("POST", "/3/testthings", { ...bearer("powerless"), ...PAST })).toBe("400 2000663");
  });

  it("gives the Accept's and the Content-Type's problems before it", async () => {
    expect(await outcome("POST", "/3/testthings", { ...bearer("reader"), ...PAST, accept: "application/xml" })).toBe("400 1000030");
    expect(await outcome("POST", "/3/testthings", { ...bearer("reader"), ...PAST, "content-type": "text/plain" })).toBe("400 1000031");
  });

  it("gives an unknown name in the query 2000588 before it", async () => {
    expect(await outcome("POST", "/3/testthings?foo=bar", { ...bearer("reader"), ...PAST })).toBe("400 2000588");
  });

  it("gives 413 with no body once the checks before the body pass, before a path id past PostgreSQL's integer, by the Content-Length and by the bytes", async () => {
    expect(await outcome("POST", "/3/testthings", { ...bearer("reader"), ...PAST })).toBe("413 ");
    expect(await outcome("PUT", "/3/testthings/2147483648", { ...bearer("reader"), ...PAST })).toBe("413 ");
    const json = { ...bearer("reader"), "content-type": "application/json" };
    expect(await outcome("POST", "/3/testthings", json, " ".repeat(BODY_LIMIT + 1))).toBe("413 ");
    expect(await outcome("PUT", "/3/testthings/2147483648", json, " ".repeat(BODY_LIMIT + 1))).toBe("413 ");
    // At the limit, the body is read as before: whitespace alone is an empty body.
    expect(await outcome("POST", "/3/testthings", json, " ".repeat(BODY_LIMIT))).toBe("400 2001392");
  });

  it("answers 413 by the Content-Length without reading the body", async () => {
    const body = new ReadableStream<Uint8Array>({
      pull() {
        throw new Error("The body was read.");
      },
    });
    const answer = await app.hono.request("/3/testthings", { method: "POST", headers: { ...bearer("reader"), ...PAST }, body, duplex: "half" });
    expect(answer.status).toBe(413);
    expect(await answer.text()).toBe("");
    expect(body.locked).toBe(false);
  });
});

describe("the 413 of a body past 1 MiB through a server", () => {
  let server: RunningServer;

  beforeAll(async () => {
    const app = compatibleTestApp({ resolve: testResolver({ reader: await tokenPrincipalOf(COMPANY, { scopes: ["bookkeeping"] }) }) });
    server = await startServer({ app, port: 0 });
  });

  afterAll(async () => {
    await server.close();
  });

  /** A chunk of 64 KiB of JSON's whitespace. */
  const CHUNK = Buffer.alloc(64 * 1024, 0x20);

  /**
   * Sends a POST of /3/testthings with `headers` over a socket, writes
   * `chunks` and never ends the body, as a client that is still sending.
   * Gives the answer's status, its two headers and its body, once it has
   * come, and then closes the connection.
   */
  function send(headers: Record<string, string>, chunks: readonly Buffer[]): Promise<string> {
    return new Promise((resolve, reject) => {
      const sent = request(
        { host: "127.0.0.1", port: server.port, path: "/3/testthings", method: "POST", headers: { ...bearer("reader"), "content-type": "application/json", ...headers } },
        (answer) => {
          let text = "";
          answer.setEncoding("utf8");
          answer.on("data", (chunk: string) => {
            text += chunk;
          });
          answer.on("end", () => {
            resolve(`${String(answer.statusCode)} ${String(answer.headers["content-type"])} ${String(answer.headers["cache-control"])} [${text}]`);
            sent.destroy();
          });
        },
      );
      sent.on("error", reject);
      sent.flushHeaders();
      for (const chunk of chunks) {
        sent.write(chunk);
      }
    });
  }

  it("answers a Content-Length past the limit before the client has sent a byte of the body", async () => {
    expect(await send({ "content-length": String(BODY_LIMIT + 1) }, [])).toBe("413 application/json no-store []");
  });

  it("answers a body with no Content-Length once its bytes pass the limit, before the client ends it", async () => {
    const chunks = Array.from({ length: BODY_LIMIT / CHUNK.length + 1 }, () => CHUNK);
    expect(await send({ "transfer-encoding": "chunked" }, chunks)).toBe("413 application/json no-store []");
  });
});

describe("a compatible request that names a fiscal year", () => {
  it("is a fault of the server when its principal has no company, which no compatible token lacks", async () => {
    const reports: unknown[] = [];
    // A test-only route to an operation of a signed-in person, which works in the credential's company and checks no permission.
    const route = compatibleRoute({
      method: "GET",
      path: "/3/testme",
      operation: getMe,
      query: { names: ["financialyear"], others: "refuse" },
      input: () => ({ query: {}, body: undefined }),
      output: (me) => me,
    });
    const app = compatibleTestApp({ resolve: testResolver({ nobody: personOf() }), compatibleRoutes: [...COMPATIBLE_TEST_ROUTES, route], report: (error) => reports.push(error) });
    const answer = await app.hono.request("/3/testme?financialyear=1", { headers: bearer("nobody") });
    expect(answer.status).toBe(500);
    expect(await answer.text()).toBe('{"ErrorInformation":{"error":1,"message":"System exception","code":1000003}}');
    expect(reports).toEqual([new Error("A compatible request that names a fiscal year has a principal with no company.")]);
  });
});
