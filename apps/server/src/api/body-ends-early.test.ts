// SPDX-License-Identifier: AGPL-3.0-only

// A client that closes its connection before its body ends (issue 89). The
// read of the body fails, and that is the client's failure, not the
// server's: the server reports nothing, so anyone who drops a request
// writes no false server failure into the log. It holds for each route that
// reads a body: the OAuth token, revocation and registration endpoints, the
// token step and the revoke endpoint of the compatible API, a /v1 operation
// that takes one, and /mcp; for a body with a Content-Length, which the route
// reads, and for a chunked one, which the body limit reads first (/mcp and the
// compatible API's two have none). On the real server, through a socket that
// the test closes once the server has taken the request and part of its body.

import { randomUUID } from "node:crypto";
import { connect, type Socket } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { buildTestApp, principalOf, testResolver, untouchedDatabase } from "../../test/api.ts";
import { startServer } from "../start.ts";

const TOKENS = { reader: await principalOf(randomUUID()) };

/** A route that reads a body: its path, the media type of its body, the start of a body, and the headers beside them. */
interface BodyRoute {
  readonly path: string;
  readonly mediaType: string;
  readonly start: string;
  readonly headers?: Readonly<Record<string, string>>;
}

const FORM = "application/x-www-form-urlencoded";
const JSON_TYPE = "application/json";
const AS_PROGRAM = { authorization: "Bearer reader" };

const ROUTES: readonly (readonly [string, BodyRoute])[] = [
  ["the token endpoint", { path: "/v1/oauth/token", mediaType: FORM, start: "grant_type=authorization_code&code=" }],
  ["the revocation endpoint", { path: "/v1/oauth/revoke", mediaType: FORM, start: "token=" }],
  ["the registration endpoint", { path: "/v1/oauth/register", mediaType: JSON_TYPE, start: '{"client_name":"Kodassistenten","redirect_uris":["http://127.0.0.1' }],
  ["the compatible API's token step", { path: "/oauth-v1/token", mediaType: FORM, start: "grant_type=authorization_code&code=" }],
  ["the compatible API's revoke endpoint", { path: "/oauth-v1/revoke", mediaType: FORM, start: "token_type_hint=refresh_token&token=" }],
  ["a /v1 operation", { path: "/v1/test-vouchers", mediaType: JSON_TYPE, start: '{"description":"Kontorsmaterial","amount":"1', headers: { ...AS_PROGRAM, "idempotency-key": randomUUID() } }],
];

/** The bytes of the request's head: its line and its headers, with a Content-Length of `length`, or chunked when it is undefined. */
function headOf(route: BodyRoute, length: number | undefined): string {
  const headers: Record<string, string> = {
    host: "127.0.0.1",
    "content-type": route.mediaType,
    // The server answers 100 Continue once it has taken the head, and the route runs.
    expect: "100-continue",
    ...(length === undefined ? { "transfer-encoding": "chunked" } : { "content-length": String(length) }),
    ...route.headers,
  };
  const lines = Object.entries(headers).map(([name, value]) => `${name}: ${value}\r\n`);
  return `POST ${route.path} HTTP/1.1\r\n${lines.join("")}\r\n`;
}

/** Until `socket` has read `text`. */
function untilRead(socket: Socket, text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let read = "";
    socket.on("data", (chunk: Buffer) => {
      read += chunk.toString("latin1");
      if (read.includes(text)) {
        resolve();
      }
    });
    socket.once("error", reject);
  });
}

/**
 * Sends `route` the head of a request whose body is longer than what comes,
 * with a Content-Length or chunked, waits until the server has taken it,
 * sends the start of the body, and closes the connection.
 */
async function cutShort(port: number, route: BodyRoute, framing: "with a Content-Length" | "chunked"): Promise<void> {
  const socket = connect(port, "127.0.0.1");
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("error", reject);
    });
    const taken = untilRead(socket, "100 Continue");
    socket.write(headOf(route, framing === "chunked" ? undefined : route.start.length + 5000));
    await taken;
    const part = Buffer.from(route.start, "utf8");
    socket.write(framing === "chunked" ? `${part.length.toString(16)}\r\n${route.start}\r\n` : route.start);
    // The server reads the part, and waits for the rest.
    await delay(50);
  } finally {
    socket.destroy();
  }
}

describe("a body that ends early, as its client closes the connection", () => {
  const cases = [
    ...ROUTES.flatMap(([name, route]) => [
      [name, "with a Content-Length", route] as const,
      [name, "chunked", route] as const,
    ]),
    ["/mcp", "with a Content-Length", { path: "/mcp", mediaType: JSON_TYPE, start: '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":', headers: AS_PROGRAM }] as const,
    ["/mcp", "chunked", { path: "/mcp", mediaType: JSON_TYPE, start: '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":', headers: AS_PROGRAM }] as const,
  ];

  it.each(cases)("at %s, with a body that comes %s, is the client's failure: the server reports nothing", async (_name, framing, route) => {
    const reports: unknown[] = [];
    const app = buildTestApp({ database: untouchedDatabase(), resolve: testResolver(TOKENS), report: (error) => reports.push(error) });
    const server = await startServer({ app, port: 0 });
    try {
      await cutShort(server.port, route, framing);
    } finally {
      // The close waits for every request that still runs, and for the work queued after the answers.
      await server.close();
    }
    expect(reports.map((error) => String(error))).toEqual([]);
  });

  it("is told apart from a failure of the route after the body limit read a chunked body whole, which is the server's and is reported once", async () => {
    const reports: unknown[] = [];
    const app = buildTestApp({ database: untouchedDatabase(), resolve: testResolver(TOKENS), report: (error) => reports.push(error) });
    const metadata = { client_name: "Kodassistenten", redirect_uris: ["http://127.0.0.1:33418/callback"], grant_types: ["authorization_code"], response_types: ["code"] };
    // A body without a Content-Length, which the body limit reads whole before the route.
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(JSON.stringify(metadata)));
        controller.close();
      },
    });
    const answer = await app.hono.request("/v1/oauth/register", { method: "POST", headers: { "content-type": JSON_TYPE }, body, duplex: "half" });
    // The registration asks the database, which this test's refuses.
    expect(answer.status).toBe(500);
    expect(reports.map((error) => String(error))).toEqual([expect.stringContaining("this test must not touch it")]);
  });
});
