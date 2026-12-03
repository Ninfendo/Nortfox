// SPDX-License-Identifier: AGPL-3.0-only

// /mcp: every registry entry as an MCP tool, through the official SDK's
// server (createMcpHandler). It serves the 2026-07-28 revision and, as a
// stateless fallback, clients of the 2025 era. Every JSON-RPC message is its
// own HTTP request, and nothing is kept between them. The SDK answers a
// 2026-07-28 request with one JSON body, since no handler here sends a
// message before its result, and a 2025 request with an event stream that
// holds its one answer. GET and DELETE, the 2025 session operations, get 405
// from the SDK.
//
// The order on each request:
//
// 1. The Origin check, before anything else, as the MCP specification asks of
//    its HTTP transport against DNS rebinding. A request whose Origin is not
//    on the allowed list gets 403 origin-not-allowed as problem details, and
//    nothing runs for it. A request with no Origin is not refused for that,
//    since programs other than browsers send none. The list holds whole
//    origins, compared as a browser serialises them.
// 2. Who acts, before the message is read, as the MCP authorization
//    specification asks: a request without Authorization gets HTTP 401 with
//    WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/
//    oauth-protected-resource/mcp", where the client's discovery of the
//    login starts. Otherwise the resolver reads the credential from the
//    headers, and takes only an MCP client's live access token
//    (auth/mcp-token.ts). A bearer token that names no actor gets the same
//    401 with error="invalid_token" beside it (RFC 6750, 3.1). So no message
//    runs without an actor, initialize and tools/list neither. The principal
//    rides to the SDK's server factory in authInfo, the Caller, which the SDK
//    passes on as it is and never reads from a header itself.
// 3. /mcp reads the body of a POST itself, as /v1 reads one: JSON in UTF-8,
//    of at most 1 MiB. A Content-Length over the limit is refused before a
//    byte is read, and a body without one as it comes, with HTTP 413; bytes
//    that are not UTF-8, text that is not JSON, and a body that ends early,
//    as when its client closes the connection, with HTTP 400 and the
//    JSON-RPC parse error, -32700. The last is the client's failure, not the
//    server's, so nothing is reported. Each answer is a JSON-RPC error with
//    no id, as the SDK writes its own. So the SDK never turns a byte that is
//    not UTF-8 into U+FFFD: it gets the parsed message, and reads no body of
//    its own. A POST of another media type goes to the SDK unread, which
//    answers it 415, and a GET or a DELETE 405.
// 4. The SDK reads the JSON-RPC message. tools/list lists exactly the
//    registry: the tool name is the operation id, the title its summary, the
//    description its tool text, and the input and output schemas the
//    contract's (tool-schema.ts). tools/call of an unknown name is a protocol
//    error. A tool of an operation that serves the browser's session, such
//    as a sign-in, refuses every call with 403 browser-only before any
//    argument is read: an MCP client signs in through OAuth. For any other
//    tool, the actor, a token's scope and the permission are checked before
//    any argument is read, as on /v1: a tool of an operation that needs a
//    browser session refuses a token's call with 403 session-required. A
//    principal whose company access the one membership function did not
//    give is a fault of the server: 500 internal-error.
// 5. The arguments are the operation's flat input: a path parameter goes to
//    the path parameters, a query field to the query, idempotencyKey to a
//    write's key, and every other argument to the body, or to the query of an
//    operation without a body, where the operation's strict schema names it
//    as an unknown field. Then the runner runs the call with the channel mcp
//    and, for a write, the key as the caller sent it. An MCP token's call
//    runs as its person, an integration, with the client as the via.
//
// A tool call answers the same JSON as the REST call, as structured content
// and as text, and an empty object for an operation that answers with no
// body. A refusal, and an error the server did not expect, answer the same
// problem details as /v1, in a result marked isError. Every structured
// content is an object, which both eras carry as it is. Work that a handler
// queued for after its answer is released once the result is built.
//
// The SDK's low-level server is used, not McpServer's registerTool, because
// registerTool checks the arguments itself and answers a bad one with its
// own text, while a field problem here must be the same as on /v1. The SDK
// reaches the low-level server through McpServer's server property, as its
// documentation says for custom request handlers.

import {
  McpServer,
  ProtocolError,
  ProtocolErrorCode,
  createMcpHandler,
  isJsonContentType,
  type AuthInfo,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/server";
import {
  IDEMPOTENCY_KEY_ARGUMENT,
  bodySchema,
  paramsSchema,
  querySchema,
  takesIdempotencyKey,
  toolInputSchema,
  toolOutputSchema,
} from "@nortfox/contract";
import type { Hono } from "hono";
import { WELL_KNOWN, resourceOf } from "../modules/oauth/metadata.ts";
import type { Principal, RequestContext } from "./context.ts";
import { authorize, runOperation, type Handler, type Outcome, type Refusal } from "./operation.ts";
import { browserOnly, mcpAuthenticationRequired, originNotAllowed, problemOf, problemResponse, serverFailed } from "./problem.ts";
import { BODY_LIMIT, parseJsonBytes, type V1Deps, type V1Env } from "./v1.ts";

/** Where the app serves MCP. */
export const MCP_PATH = "/mcp";

export interface McpDeps extends V1Deps {
  /** The version the server reports to an MCP client. */
  readonly version: string;
}

/**
 * The caller of one /mcp request, as the surface hands it to the SDK, which
 * passes it on to the server factory as it is. For an MCP token: the token's
 * id, never the token itself, the client's public id, the token's scopes and
 * the resource, /mcp. A test's resolver may give another credential: an API
 * token's id and scopes, or nothing for a session.
 */
export class Caller implements AuthInfo {
  readonly token: string;
  readonly clientId: string;
  readonly scopes: string[];
  readonly resource: URL;
  readonly principal: Principal;

  constructor(principal: Principal, resource: URL) {
    const { credential } = principal;
    this.token = credential.kind === "session" ? "" : credential.tokenId;
    this.clientId = credential.kind === "mcp-token" ? credential.clientId : "";
    this.scopes = credential.kind === "session" ? [] : [...credential.scopes];
    this.resource = resource;
    this.principal = principal;
  }
}

/** The principal of the request the SDK serves, from the caller that /mcp passed with it. */
export function callerPrincipal(authInfo: AuthInfo | undefined): Principal {
  if (!(authInfo instanceof Caller)) {
    throw new Error("The MCP server got no caller. /mcp passes one with every request.");
  }
  return authInfo.principal;
}

/**
 * The challenge of /mcp to a request that names no actor: the protected
 * resource metadata of the install, with RFC 6750's invalid_token for a
 * bearer token that names none.
 */
export function mcpChallenge(publicOrigin: string, error?: "invalid_token"): string {
  const metadata = `Bearer resource_metadata="${publicOrigin}${WELL_KNOWN.protectedResourceMcp}"`;
  return error === undefined ? metadata : `${metadata}, error="${error}"`;
}

/** One tool: its operation's handler, its listing, and the names of its path parameters and its query's fields. */
interface ServedTool {
  readonly handler: Handler;
  readonly tool: Tool;
  readonly paramFields: ReadonlySet<string>;
  readonly queryFields: ReadonlySet<string>;
  readonly takesBody: boolean;
  readonly writes: boolean;
  /** Whether its operation serves the browser's session, so its tool refuses every call. */
  readonly browserOnly: boolean;
}

function servedTool(handler: Handler): ServedTool {
  const { operation } = handler;
  const meta = operation["x-nortfox"];
  return {
    handler,
    tool: {
      name: operation.operationId,
      title: operation.summary,
      description: meta.tool,
      inputSchema: { ...toolInputSchema(operation), type: "object" },
      outputSchema: { ...toolOutputSchema(operation), type: "object" },
      annotations: { readOnlyHint: !meta.writes },
    },
    paramFields: new Set(Object.keys(paramsSchema(operation)?.shape ?? {})),
    queryFields: new Set(Object.keys(querySchema(operation)?.shape ?? {})),
    takesBody: bodySchema(operation) !== undefined,
    writes: takesIdempotencyKey(operation),
    browserOnly: meta.session === "flow",
  };
}

/** A call's arguments as the runner takes them: the path parameters, the query, the body and a write's key. */
interface SplitArguments {
  readonly params: Readonly<Record<string, unknown>>;
  readonly query: Readonly<Record<string, unknown>>;
  readonly body: unknown;
  readonly key: unknown;
}

/**
 * Splits a tool's arguments by the names its operation declares. An argument
 * named __proto__ never gets here: the SDK's check of the request drops it
 * before any tool sees it, so /mcp neither refuses nor uses it, where /v1
 * refuses such a body field as unknown. The objects are built with
 * Object.fromEntries, so no name sets a prototype.
 */
function splitArguments(served: ServedTool, args: Readonly<Record<string, unknown>>): SplitArguments {
  const params: [string, unknown][] = [];
  const query: [string, unknown][] = [];
  const body: [string, unknown][] = [];
  let key: unknown;
  for (const [name, value] of Object.entries(args)) {
    if (served.paramFields.has(name)) {
      params.push([name, value]);
    } else if (served.queryFields.has(name)) {
      query.push([name, value]);
    } else if (served.writes && name === IDEMPOTENCY_KEY_ARGUMENT) {
      key = value;
    } else if (served.takesBody) {
      body.push([name, value]);
    } else {
      query.push([name, value]);
    }
  }
  return {
    params: Object.fromEntries(params),
    query: Object.fromEntries(query),
    body: served.takesBody ? Object.fromEntries(body) : undefined,
    key,
  };
}

/** A tool's answer: the JSON as structured content, and as text. */
function toolAnswer(structured: object, isError: boolean): CallToolResult {
  const answer = { content: [{ type: "text" as const, text: JSON.stringify(structured) }], structuredContent: structured as Record<string, unknown> };
  return isError ? { ...answer, isError: true } : answer;
}

/**
 * Runs one tool call for the principal: the refusal of an operation that
 * serves the browser's session, then authorize, both before any argument is
 * read, then the runner.
 */
async function callTool(served: ServedTool, principal: Principal, args: Readonly<Record<string, unknown>>, deps: McpDeps): Promise<CallToolResult> {
  const { handler } = served;
  const { language } = principal;
  if (served.browserOnly) {
    return toolAnswer(browserOnly(language).body, true);
  }
  let denied: Refusal | undefined;
  try {
    denied = authorize(handler.operation, principal);
  } catch (error) {
    // A principal whose company access the one membership function did not give: a fault of the server.
    return toolAnswer(serverFailed(deps.report, error, language).body, true);
  }
  if (denied !== undefined) {
    return toolAnswer(problemOf(denied, language).body, true);
  }
  const { params, query, body, key } = splitArguments(served, args);
  const context: RequestContext = { ...principal, channel: "mcp" };
  const batch = deps.afterAnswer.batch();
  try {
    let outcome: Outcome;
    try {
      const idempotency = served.writes ? { key } : "none";
      outcome = await runOperation(handler, { context, input: { params, query, body }, idempotency, later: batch.later }, deps);
    } catch (error) {
      return toolAnswer(serverFailed(deps.report, error, language).body, true);
    }
    return outcome.ok ? toolAnswer(outcome.output as object, false) : toolAnswer(problemOf(outcome.refusal, language).body, true);
  } finally {
    batch.release();
  }
}

/** The MCP server for one request of the principal: tools/list and tools/call over the served tools. */
function serverFor(principal: Principal, tools: readonly ServedTool[], deps: McpDeps): McpServer["server"] {
  const byName = new Map(tools.map((served) => [served.tool.name, served]));
  const listed = tools.map((served) => served.tool);
  const { server } = new McpServer({ name: "nortfox", version: deps.version });
  server.registerCapabilities({ tools: {} });
  server.setRequestHandler("tools/list", () => ({ tools: listed }));
  server.setRequestHandler("tools/call", (request) => {
    const { name, arguments: args = {} } = request.params;
    const served = byName.get(name);
    if (served === undefined) {
      throw new ProtocolError(ProtocolErrorCode.InvalidParams, `There is no tool named ${JSON.stringify(name)}.`);
    }
    return callTool(served, principal, args, deps);
  });
  return server;
}

/** A refusal of a body before its message is read, as the SDK writes one: a JSON-RPC error with no id. */
function bodyRefusal(status: 400 | 413, code: number, message: string): Response {
  return Response.json({ jsonrpc: "2.0", error: { code, message }, id: null }, { status });
}

/**
 * The bytes of a body of at most BODY_LIMIT bytes, or undefined for a larger
 * one: a Content-Length over the limit before a byte is read, and a body
 * without one as it comes.
 */
async function limitedBytes(request: Request): Promise<Uint8Array | undefined> {
  if (Number(request.headers.get("content-length")) > BODY_LIMIT) {
    return undefined;
  }
  if (request.body === null) {
    return new Uint8Array();
  }
  // undici types a body as a stream of any; its chunks are bytes.
  const reader: ReadableStreamDefaultReader<Uint8Array> = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    size += read.value.byteLength;
    if (size > BODY_LIMIT) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(read.value);
  }
  return Buffer.concat(chunks);
}

/** The refusal of a body that is not JSON in UTF-8: JSON-RPC's parse error. */
function parseError(): Response {
  return bodyRefusal(400, ProtocolErrorCode.ParseError, "Parse error: the body is not valid JSON in UTF-8.");
}

/**
 * Reads a POST's message as /v1 reads a body: JSON in UTF-8, of at most 1
 * MiB. Gives the parsed message, or the answer that refuses the body. A body
 * whose read fails, as one that ends early when its client closes the
 * connection, is not JSON either: the client's failure, not the server's, so
 * nothing is reported.
 */
async function readMessage(request: Request): Promise<{ readonly ok: true; readonly message: unknown } | { readonly ok: false; readonly answer: Response }> {
  let bytes: Uint8Array | undefined;
  try {
    bytes = await limitedBytes(request);
  } catch {
    return { ok: false, answer: parseError() };
  }
  if (bytes === undefined) {
    return { ok: false, answer: bodyRefusal(413, -32000, `Payload Too Large: Request body must not exceed ${String(BODY_LIMIT)} bytes`) };
  }
  try {
    return { ok: true, message: parseJsonBytes(bytes) };
  } catch {
    return { ok: false, answer: parseError() };
  }
}

/** Mounts /mcp, with a tool for each handler's operation. */
export function mountMcp(app: Hono<V1Env>, handlers: readonly Handler[], deps: McpDeps): void {
  const tools = handlers.map(servedTool);
  // The SDK gets each POST of JSON parsed, so it reads no body itself; the limit holds should it ever read one.
  const mcp = createMcpHandler((context) => serverFor(callerPrincipal(context.authInfo), tools, deps), {
    legacy: "stateless",
    maxRequestBodySize: BODY_LIMIT,
  });
  const { publicOrigin } = deps.services;
  const resource = new URL(resourceOf(publicOrigin));
  app.all(MCP_PATH, async (c) => {
    const { headers } = c.req.raw;
    const origin = headers.get("origin");
    if (origin !== null && !deps.allowedOrigins.has(origin)) {
      return problemResponse(originNotAllowed());
    }
    if (!headers.has("authorization")) {
      return problemResponse(mcpAuthenticationRequired(mcpChallenge(publicOrigin)));
    }
    const principal = await deps.resolve(c.req.raw, "mcp");
    if (principal === undefined) {
      return problemResponse(mcpAuthenticationRequired(mcpChallenge(publicOrigin, "invalid_token")));
    }
    const authInfo = new Caller(principal, resource);
    const { raw } = c.req;
    if (raw.method !== "POST" || !isJsonContentType(headers.get("content-type"))) {
      // The SDK answers these without reading a body: a POST of another media type 415, and a GET or a DELETE 405.
      return mcp.fetch(raw, { authInfo });
    }
    const read = await readMessage(raw);
    return read.ok ? mcp.fetch(raw, { authInfo, parsedBody: read.message }) : read.answer;
  });
}
