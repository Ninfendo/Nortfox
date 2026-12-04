// SPDX-License-Identifier: AGPL-3.0-only

// The format of a compatible request (issue #14, E3; plan D41). The
// compatible API speaks JSON only, as the owner chose on 2026-12-03 (Q9's
// A): an Accept that allows no JSON gets 1000030, also one that asks only
// for XML, which the established API answers in XML. A body with a
// Content-Type that is not JSON gets 1000031, on a GET too, as seen for */*
// and text/plain. A body with no Content-Type is read as JSON. The headers
// tell whether a request has a body, never its stream, which the server's
// adapter gives every POST, PUT and DELETE. The format is checked after the
// token and the scope (request.test.ts).

import { request } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bearer, testResolver, tokenPrincipalOf } from "../../../../test/api.ts";
import { TEST_NUMBERED_ROUTE, compatibleTestApp } from "../../../../test/compatible.ts";
import type { ServerApp } from "../../../app.ts";
import { startServer, type RunningServer } from "../../../start.ts";
import { CATALOGUE } from "../errors/catalogue.ts";
import { COMPATIBLE_ROUTES } from "../routes.ts";
import { formatProblem } from "./format.ts";

const COMPANY = "7d8e9f0a-1b2c-4d3e-8f4a-5b6c7d8e9f0a";

/** A GET of /3/testthings/1 with `headers`. */
function get(headers: Record<string, string>): Request {
  return new Request("https://nortfox.example/3/testthings/1", { headers });
}

describe("formatProblem: Accept", () => {
  it.each([
    ["none", {}],
    ["a blank one", { accept: " " }],
    ["*/*", { accept: "*/*" }],
    ["application/*", { accept: "application/*" }],
    ["application/json", { accept: "application/json" }],
    ["application/json with a charset", { accept: "application/json; charset=utf-8" }],
    ["application/json in capitals", { accept: "APPLICATION/JSON" }],
    ["JSON beside XML", { accept: "application/xml, application/json;q=0.5" }],
    ["XML first and anything after it", { accept: "application/xml;q=1, */*;q=0.1" }],
    ["JSON allowed by a more specific range than the one that refuses everything", { accept: "*/*;q=0, application/json" }],
  ])("passes %s", (_case, headers) => {
    expect(formatProblem(get(headers))).toBeUndefined();
  });

  it.each([
    ["application/xml", "application/xml"],
    ["XML of both types", "application/xml, text/xml"],
    ["text/html", "text/html"],
    ["JSON refused by q=0", "application/json;q=0"],
    ["JSON refused by q=0.000, beside anything", "application/json; q=0.000, */*"],
    ["JSON's family refused, beside anything", "application/*;q=0, */*;q=1"],
    ["anything refused", "*/*;q=0"],
    ["a q that is no number", "application/json;q=abc"],
    ["a type that is not JSON", "application/problem+json"],
    ["text that names no type", "json"],
  ])("refuses %s with 1000030", (_case, accept) => {
    expect(formatProblem(get({ accept }))).toBe(CATALOGUE.invalidResponseType);
  });
});

describe("formatProblem: Content-Type", () => {
  it.each(["*/*", "text/plain", "application/xml", "text/xml", "text/json", "application/jsonx", "multipart/form-data; boundary=x"])(
    "refuses a body sent as %s with 1000031",
    (type) => {
      expect(formatProblem(get({ "content-type": type, "content-length": "5" }))).toBe(CATALOGUE.invalidContentType);
    },
  );

  it.each(["application/json", "application/json; charset=utf-8", "Application/JSON", "application/json;charset=UTF-8"])("passes a body sent as %s", (type) => {
    expect(formatProblem(get({ "content-type": type, "content-length": "5" }))).toBeUndefined();
  });

  it("reads a body with no Content-Type as JSON", () => {
    expect(formatProblem(get({ "content-length": "5" }))).toBeUndefined();
  });

  it("reads the Content-Type of a request with a body only: none, and a length of 0", () => {
    expect(formatProblem(get({ "content-type": "text/plain" }))).toBeUndefined();
    expect(formatProblem(get({ "content-type": "text/plain", "content-length": "0" }))).toBeUndefined();
    expect(formatProblem(get({ "content-type": "text/plain", "content-length": "00" }))).toBeUndefined();
  });

  it.each(["POST", "PUT", "DELETE"])("finds a %s's body by its headers, not by its stream, which the server's adapter gives every such request", (method) => {
    /** A request of `method` with a stream and `headers`. */
    const streamed = (headers: Record<string, string>): Request =>
      new Request("https://nortfox.example/3/testthings/1", { method, headers: { "content-type": "text/plain", ...headers }, body: "" });
    expect(formatProblem(streamed({}))).toBeUndefined();
    expect(formatProblem(streamed({ "content-length": "0" }))).toBeUndefined();
    expect(formatProblem(streamed({ "content-length": "5" }))).toBe(CATALOGUE.invalidContentType);
  });

  it("finds a body by a Content-Length that is not 0, and by Transfer-Encoding, which overrides a Content-Length (RFC 9112, 6.3)", () => {
    expect(formatProblem(get({ "content-type": "text/plain", "content-length": "5" }))).toBe(CATALOGUE.invalidContentType);
    expect(formatProblem(get({ "content-type": "text/plain", "transfer-encoding": "chunked" }))).toBe(CATALOGUE.invalidContentType);
    expect(formatProblem(get({ "content-type": "text/plain", "transfer-encoding": "chunked", "content-length": "0" }))).toBe(CATALOGUE.invalidContentType);
  });

  it("checks the Accept first", () => {
    expect(formatProblem(get({ accept: "application/xml", "content-type": "application/xml", "content-length": "5" }))).toBe(CATALOGUE.invalidResponseType);
  });
});

describe("the format through a server", () => {
  let app: ServerApp;
  let server: RunningServer;

  beforeAll(async () => {
    // The server's adapter gives every POST, PUT and DELETE a body stream, also one with no body. Test-only rows of
    // these methods call the test-only read: the format step does not ask what the operation does.
    const written = (["POST", "PUT", "DELETE"] as const).map((method) => ({ ...TEST_NUMBERED_ROUTE, method }));
    app = compatibleTestApp({
      resolve: testResolver({ reader: await tokenPrincipalOf(COMPANY, { scopes: ["bookkeeping"] }) }),
      compatibleRoutes: [...COMPATIBLE_ROUTES, TEST_NUMBERED_ROUTE, ...written],
    });
    server = await startServer({ app, port: 0 });
  });

  afterAll(async () => {
    await server.close();
  });

  /** Sends a request of `method` with `body` and `headers` over a socket, as a program does, and gives the status and the body of the answer. */
  function send(headers: Record<string, string>, body?: string, method = "GET"): Promise<string> {
    // A request with a body names its length, as a program sends one: Node frames none for a GET or a DELETE by itself.
    const length = body === undefined ? {} : { "content-length": String(Buffer.byteLength(body)) };
    return new Promise((resolve, reject) => {
      const sent = request({ host: "127.0.0.1", port: server.port, path: "/3/testthings/1", method, headers: { ...bearer("reader"), ...length, ...headers } }, (answer) => {
        let text = "";
        answer.setEncoding("utf8");
        answer.on("data", (chunk: string) => {
          text += chunk;
        });
        answer.on("end", () => {
          resolve(`${String(answer.statusCode)} ${String(answer.headers["content-type"])} ${text}`);
        });
      });
      sent.on("error", reject);
      sent.end(body);
    });
  }

  const THING = '200 application/json {"TestThing":{"Number":1,"Name":"Kontorsmaterial","Amount":125}}';
  const CONTENT_TYPE = '400 application/json {"ErrorInformation":{"error":1,"message":"Invalid content type","code":1000031}}';

  it.each(["*/*", "text/plain", "application/xml"])("refuses a GET with a body sent as %s with 1000031, as seen", async (type) => {
    expect(await send({ "content-type": type }, "hello")).toBe(CONTENT_TYPE);
  });

  it("serves a GET with a body sent as JSON, or with no Content-Type, and one with none", async () => {
    expect(await send({ "content-type": "application/json" }, "{}")).toBe(THING);
    expect(await send({}, "hello")).toBe(THING);
    expect(await send({})).toBe(THING);
  });

  it.each(["POST", "PUT"])("passes an empty %s with a Content-Length of 0, sent as text or as a form", async (method) => {
    expect(await send({ "content-type": "text/plain", "content-length": "0" }, undefined, method)).toBe(THING);
    expect(await send({ "content-type": "application/x-www-form-urlencoded", "content-length": "0" }, undefined, method)).toBe(THING);
  });

  it("passes a DELETE with no body, sent as text", async () => {
    expect(await send({ "content-type": "text/plain" }, undefined, "DELETE")).toBe(THING);
  });

  it.each(["POST", "PUT", "DELETE"])("refuses a %s with a body sent as text with 1000031", async (method) => {
    expect(await send({ "content-type": "text/plain" }, "hello", method)).toBe(CONTENT_TYPE);
  });

  it("refuses an Accept that allows no JSON with 1000030, and one that asks only for XML", async () => {
    const refused = '400 application/json {"ErrorInformation":{"error":1,"message":"Invalid response type","code":1000030}}';
    expect(await send({ accept: "text/html" })).toBe(refused);
    expect(await send({ accept: "application/xml" })).toBe(refused);
  });
});
