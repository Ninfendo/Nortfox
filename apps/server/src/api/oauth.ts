// SPDX-License-Identifier: AGPL-3.0-only

// The HTTP side of the MCP login (plan 2.12; modules/oauth): the four
// metadata documents under /.well-known, and the OAuth endpoints under
// /v1/oauth. They speak OAuth's own forms, a query, a form or RFC 7591's
// JSON in and RFC 6749's JSON or a redirect out, so they are not operations
// of the registry: the route guard pins them (route-guard.ts).
//
// Each route is a chain:
//
// 1. the headers of every answer of these routes, its errors too: no cache
//    keeps it (Cache-Control: no-store), and a page of any site may read it
//    without credentials (Access-Control-Allow-Origin: *), so an MCP client
//    in a browser can use them. No route reads a cookie but the
//    authorization step's own operations, which are registry operations.
// 2. the limit of the request's address (rate-limit.ts).
// 3. for a POST, the body limit of /v1: 1 MiB (limitBody).
// 4. the endpoint: the authorization endpoint reads the query; the token and
//    revocation endpoints a form, application/x-www-form-urlencoded in
//    UTF-8 (otherwise invalid_request); the registration endpoint JSON
//    (otherwise invalid_client_metadata). A body that ends early, as when
//    its client closes the connection before the body's end, is neither: it
//    is the client's failure, not the server's, so nothing is reported.
//
// Each path answers a CORS preflight with 204, and any other method with
// 405 and Allow.

import type { Hono, MiddlewareHandler } from "hono";
import { setCookieHeader } from "../auth/cookies.ts";
import type { Database } from "../db/database.ts";
import { authorize } from "../modules/oauth/authorize.ts";
import { OAUTH_ENDPOINTS, WELL_KNOWN, authorizationServerMetadata, protectedResourceMetadata } from "../modules/oauth/metadata.ts";
import { Params, oauthError, type OAuthAnswer } from "../modules/oauth/protocol.ts";
import { notClientMetadata, registerClient } from "../modules/oauth/register.ts";
import { revoke } from "../modules/oauth/revoke.ts";
import { token } from "../modules/oauth/token.ts";
import { methodNotAllowed, problemResponse } from "./problem.ts";
import { clientAddress, limitRequests, type AddressLimit } from "./rate-limit.ts";
import { limitBody, readBody, type V1Env } from "./v1.ts";

/** What the OAuth routes need. */
export interface OAuthDeps {
  readonly database: Database;
  /** The server's clock. */
  readonly now: () => Date;
  /** The install's public origin: the issuer, and the origin of the resource /mcp. */
  readonly publicOrigin: string;
  /** Whether a proxy that adds X-Forwarded-For stands in front of the server (NORTFOX_TRUST_PROXY). */
  readonly trustProxy: boolean;
  /** The limit of each address (rate-limit.ts). */
  readonly limit: AddressLimit;
}

/** A form as the token and revocation endpoints take it: application/x-www-form-urlencoded, with any parameters, in any case. */
const FORM_MEDIA_TYPE = /^application\/x-www-form-urlencoded[ \t]*(;|$)/i;

const UTF8 = new TextDecoder("utf-8", { fatal: true });

/** A request's form, or undefined when its body is not one in UTF-8, as one whose read fails, such as one that ends early. */
async function readForm(request: Request): Promise<Params | undefined> {
  if (!FORM_MEDIA_TYPE.test(request.headers.get("content-type") ?? "")) {
    return undefined;
  }
  try {
    return new Params(new URLSearchParams(UTF8.decode(await request.arrayBuffer())));
  } catch {
    return undefined;
  }
}

function notAForm(): OAuthAnswer {
  return oauthError("invalid_request", "The body must be a form, application/x-www-form-urlencoded, in UTF-8.");
}

/** An endpoint's answer as HTTP: JSON, a redirect with 303 and its cookies, or 200 with no body. */
function responseOf(answer: OAuthAnswer): Response {
  switch (answer.kind) {
    case "json":
      return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "Content-Type": "application/json" } });
    case "redirect": {
      const headers = new Headers({ Location: answer.location });
      for (const cookie of answer.cookies) {
        headers.append("Set-Cookie", setCookieHeader(cookie));
      }
      return new Response(null, { status: 303, headers });
    }
    case "empty":
      return new Response(null, { status: 200 });
  }
}

/** The headers of every answer of these routes. */
const crossOrigin: MiddlewareHandler<V1Env> = async (c, next) => {
  await next();
  c.res.headers.set("Access-Control-Allow-Origin", "*");
  c.res.headers.set("Cache-Control", "no-store");
};

/** The answer to a CORS preflight of a path that takes `method`, from any site, with any header, without credentials. */
function preflight(method: string): () => Response {
  return () => new Response(null, { status: 204, headers: { "Access-Control-Allow-Methods": method, "Access-Control-Allow-Headers": "*" } });
}

/** The answer to a method that the path does not take. */
function otherMethod(allow: readonly string[]): () => Response {
  return () => problemResponse(methodNotAllowed(allow));
}

/** Mounts the metadata documents and the OAuth endpoints. */
export function mountOAuth(app: Hono<V1Env>, deps: OAuthDeps): void {
  const issuer = deps.publicOrigin;
  const limit = limitRequests<V1Env>(deps.limit);
  const resource = JSON.stringify(protectedResourceMetadata(issuer));
  const server = JSON.stringify(authorizationServerMetadata(issuer));
  const documents: readonly (readonly [string, string])[] = [
    [WELL_KNOWN.protectedResourceMcp, resource],
    [WELL_KNOWN.protectedResource, resource],
    [WELL_KNOWN.authorizationServer, server],
    [WELL_KNOWN.openidConfiguration, server],
  ];
  for (const [path, body] of documents) {
    app.get(path, crossOrigin, limit, () => new Response(body, { headers: { "Content-Type": "application/json" } }));
    app.options(path, crossOrigin, preflight("GET"));
    app.all(path, crossOrigin, otherMethod(["GET", "HEAD"]));
  }

  const oauth = { database: deps.database, now: deps.now, issuer };

  app.get(OAUTH_ENDPOINTS.authorize, crossOrigin, limit, async (c) => responseOf(await authorize(oauth, new Params(new URL(c.req.url).searchParams))));
  app.options(OAUTH_ENDPOINTS.authorize, crossOrigin, preflight("GET"));
  app.all(OAUTH_ENDPOINTS.authorize, crossOrigin, otherMethod(["GET", "HEAD"]));

  app.post(OAUTH_ENDPOINTS.token, crossOrigin, limit, limitBody, async (c) => {
    const form = await readForm(c.req.raw);
    if (form === undefined) {
      return responseOf(notAForm());
    }
    const ipAddress = clientAddress(c.req.raw.headers, c.env, deps.trustProxy);
    return responseOf(await token(oauth, form, ipAddress === undefined ? {} : { ipAddress }));
  });

  app.post(OAUTH_ENDPOINTS.revoke, crossOrigin, limit, limitBody, async (c) => {
    const form = await readForm(c.req.raw);
    if (form === undefined) {
      return responseOf(notAForm());
    }
    const ipAddress = clientAddress(c.req.raw.headers, c.env, deps.trustProxy);
    return responseOf(await revoke(oauth, form, ipAddress === undefined ? {} : { ipAddress }));
  });

  app.post(OAUTH_ENDPOINTS.register, crossOrigin, limit, limitBody, async (c) => {
    // The OAuth endpoints know no person: a refusal of the body is OAuth's own JSON.
    const read = await readBody(c.req.raw, "sv");
    return responseOf(read.ok ? await registerClient(oauth, read.value) : notClientMetadata());
  });

  for (const path of [OAUTH_ENDPOINTS.token, OAUTH_ENDPOINTS.revoke, OAUTH_ENDPOINTS.register]) {
    app.options(path, crossOrigin, preflight("POST"));
    app.all(path, crossOrigin, otherMethod(["POST"]));
  }
}
