// SPDX-License-Identifier: AGPL-3.0-only

// The form POST of an OIDC provider that answers by form, as Apple does
// (response_mode=form_post; plan 2.17; I21). Apple's page posts the form to
// NortFox from its own site, and a browser sends no SameSite=Lax cookie with
// such a request, so the login cookie does not come with it (auth/cookies.ts).
// So each POST reads no cookie, uses no request and writes nothing: it
// answers 303 to a GET with only the form's code or error and its state,
// which the browser follows as a top-level GET that carries the login
// cookie. The GET checks the state and the cookie, unchanged.
//
// - POST /v1/auth/oidc/{provider}/callback, a sign-in, answers 303 to the
//   GET of the same path, completeOidcLogin. It shares the registry's path,
//   so mountV1 mounts it there, and its 405 answer names GET and POST.
// - POST /v1/me/oidc/apple/callback, a link, answers 303 to the web app's
//   page /me/oidc/apple/callback, which takes no POST behind Caddy, and
//   which sends linkOidc the code and the state.
//
// A body that is not a form in UTF-8 gets 400, and so does a code, an error
// or a state that comes twice or holds more than 4096 characters. Every
// other field of the form is read nowhere and kept nowhere, so it is not
// checked either: it may come twice or be of any length. Apple's user,
// which holds the person's name at the first consent, reaches no address,
// log or row. Both routes run
// under the limit of the request's address, as the OAuth endpoints do
// (rate-limit.ts), and are pinned beside them (route-guard.ts).

import { jsonPointer, type FieldIssue } from "@nortfox/contract";
import type { Hono, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { NO_STORE, methodNotAllowed, payloadTooLarge, problemOf, problemResponse } from "./problem.ts";
import { limitRequests, type AddressLimit } from "./rate-limit.ts";
import { BODY_LIMIT, type SharedRoute, type V1Env } from "./v1.ts";

/** What the callbacks need: the install's public origin, which each 303 names, and the limit of each address. */
export interface OidcCallbackDeps {
  readonly publicOrigin: string;
  readonly limit: AddressLimit;
}

/** The path of the sign-in's form POST: completeOidcLogin's, as Hono routes it. */
export const LOGIN_FORM_PATH = "/v1/auth/oidc/:provider/callback";

/** The path of Apple's link's form POST. */
export const LINK_FORM_PATH = "/v1/me/oidc/apple/callback";

/** The fields of the form that the 303 carries on, in this order: the only ones that the routes read and check. */
export const FORWARDED = ["code", "error", "state"] as const;

/** The longest field that the 303 carries on. A field that it does not carry on may be longer. */
export const FIELD_MAX = 4096;

/** A form as these routes take it: application/x-www-form-urlencoded, with any parameters, in any case. */
const FORM_MEDIA_TYPE = /^application\/x-www-form-urlencoded[ \t]*(;|$)/i;

const UTF8 = new TextDecoder("utf-8", { fatal: true });

/** The answer to a form that cannot be carried on: 400 with each field's problem. */
function invalid(problems: readonly FieldIssue[]): Response {
  return problemResponse(problemOf({ kind: "invalid", problems }));
}

/** The query that the 303 carries: the form's code or error, and its state; or the answer to a form that is not one. */
async function forwardedQuery(request: Request): Promise<URLSearchParams | Response> {
  const notAForm = { code: "invalid-type", detail: "The body is not a form, application/x-www-form-urlencoded, in UTF-8.", pointer: "", data: {} };
  if (!FORM_MEDIA_TYPE.test(request.headers.get("content-type") ?? "")) {
    return invalid([notAForm]);
  }
  let form: URLSearchParams;
  try {
    form = new URLSearchParams(UTF8.decode(await request.arrayBuffer()));
  } catch {
    return invalid([notAForm]);
  }
  const query = new URLSearchParams();
  const problems: FieldIssue[] = [];
  for (const name of FORWARDED) {
    const pointer = jsonPointer([name]);
    const values = form.getAll(name);
    const [value] = values;
    if (values.length > 1) {
      problems.push({ code: "repeated-parameter", detail: `The field ${pointer} is given more than once.`, pointer, data: {} });
    } else if (value !== undefined && value.length > FIELD_MAX) {
      problems.push({ code: "too-long", detail: `The field ${pointer} is longer than ${String(FIELD_MAX)} characters.`, pointer, data: { maximum: FIELD_MAX } });
    } else if (value !== undefined) {
      query.set(name, value);
    }
  }
  return problems.length > 0 ? invalid(problems) : query;
}

/** A 303 to `target` with the form's code or error and its state. */
function forward(target: (c: { readonly req: { param(name: string): string | undefined } }) => string): MiddlewareHandler<V1Env> {
  return async (c) => {
    const query = await forwardedQuery(c.req.raw);
    if (query instanceof Response) {
      return query;
    }
    return new Response(null, { status: 303, headers: { Location: `${target(c)}?${query.toString()}` } });
  };
}

/** The headers of every answer of these routes: no cache keeps one. */
const noStore: MiddlewareHandler<V1Env> = async (c, next) => {
  await next();
  c.res.headers.set("Cache-Control", NO_STORE["Cache-Control"]);
};

/** The step of the chain that refuses a body over 1 MiB, as /v1's. */
const limitBody = bodyLimit({ maxSize: BODY_LIMIT, onError: () => problemResponse(payloadTooLarge()) });

/** The sign-in's form POST, which mountV1 mounts at completeOidcLogin's path. */
export function loginFormRoute(deps: OidcCallbackDeps): SharedRoute {
  const target = (c: { readonly req: { param(name: string): string | undefined } }): string =>
    `${deps.publicOrigin}/v1/auth/oidc/${encodeURIComponent(String(c.req.param("provider")))}/callback`;
  return {
    method: "POST",
    path: LOGIN_FORM_PATH,
    mount: (app) => {
      app.post(LOGIN_FORM_PATH, noStore, limitRequests<V1Env>(deps.limit), limitBody, forward(target));
    },
  };
}

/** Mounts Apple's link's form POST, and the 405 answer of its path to any other method. */
export function mountLinkForm(app: Hono<V1Env>, deps: OidcCallbackDeps): void {
  app.post(LINK_FORM_PATH, noStore, limitRequests<V1Env>(deps.limit), limitBody, forward(() => `${deps.publicOrigin}/me/oidc/apple/callback`));
  app.all(LINK_FORM_PATH, () => problemResponse(methodNotAllowed(["POST"])));
}
