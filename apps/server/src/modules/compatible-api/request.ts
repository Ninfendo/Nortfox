// SPDX-License-Identifier: AGPL-3.0-only

// The steps of a compatible request (issue #14, A request through the
// compatible API; plan 2.3, D42), in this order. Each step passes, or gives
// the first problem, so a request with two problems gets only the first:
//
// 1. The route: the request's method, and its path as it came, in its exact
//    letter case and with its escapes, after one trailing slash is dropped,
//    against the route table. No row of that method and path gets the bare
//    400 with 2000764, which names the method and the path as sent, without
//    its leading slash and its query. HEAD, OPTIONS and PATCH have no row:
//    Hono sends a HEAD through the routes of GET, and drops the answer's
//    body. A path id that is not an integer gets the bare 400 with 2004968.
// 2. The token, from Authorization: Bearer alone (plan D57): a request
//    without one gets 403 with 2000311; one whose bearer token names no
//    actor gets the 401. The session cookie is never read.
// 3. The scope and the permission: the runner's authorize, mapped
//    (errors/map.ts).
// 4. The Accept and the Content-Type (wire/format.ts).
// 5. The query's names: one that the route neither reads nor ignores gets
//    2000588 (query/names.ts).
// 6. The query's values, in their order, the shared names' and then the
//    route's own (query/read.ts).
// 7. The fiscal year that the query names: it must be one of the company's,
//    which a short read transaction of its own checks (query/year.ts).
// 8. The body, for a route that reads one: its size, its JSON, its wrapper,
//    its fields' names and their values (body/read.ts). A body past 1 MiB
//    gets 413 with no body (wire/read.ts, #152).
// 9. A path id past PostgreSQL's integer gets the route's answer for an id
//    that names nothing, and never reaches the operation (plan D52): after
//    every check of the request, since it stands for the endpoint's own
//    answer. So does the length of a path number, on a route that names the
//    most characters it takes: a longer one, sign and leading zeros
//    included, gets the route's answer for that, whatever its size, and a
//    negative one names nothing, since the operation takes digits alone
//    (issue #294, The answers 7).
// 10. The runner, with the route's input, no idempotency key ("none": a
//     compatible write runs on every call), and the channel compatible; a
//     list by the offset of its page, with its MetaInformation
//     (query/paging.ts). Its refusal is mapped; its output goes through the
//     route's mapper, which also gets the names of the fields that the body
//     cleared, and the writer (wire/json.ts).
//
// The surface answers each path under /3 itself and catches its own
// errors, since the app's 404 and 500 are /v1's problem details: an error
// is reported with a new error id and answered 500 with 1000003.

import type { Context } from "hono";
import { actorOf, type Principal } from "../../api/context.ts";
import { authorize, runOperation, type Handler, type Outcome } from "../../api/operation.ts";
import type { V1Deps, V1Env } from "../../api/v1.ts";
import { carriesBearer } from "../../auth/origin.ts";
import { commit } from "../../db/database.ts";
import type { BodyValues } from "./body/fields.ts";
import { readBody } from "./body/read.ts";
import { CATALOGUE, UNAUTHORIZED, compatibleError, type CatalogueEntry } from "./errors/catalogue.ts";
import { refusalAnswer, serverFault } from "./errors/map.ts";
import { runPage, type MetaInformation } from "./query/paging.ts";
import { readQuery } from "./query/read.ts";
import { findYear, type FiscalYearFound, type YearAsked } from "./query/year.ts";
import type { CompatibleRoute } from "./route.ts";
import { passes, type Step } from "./step.ts";
import { formatProblem } from "./wire/format.ts";
import { wireResponse, type CompatibleAnswer } from "./wire/json.ts";

/** A segment of a route's path: a name, or a path id. */
export type Segment = { readonly id: false; readonly text: string } | { readonly id: true; readonly name: string };

/** A row of the table as the surface serves it: the route, its operation's handler, its path's segments, and its answer for an id that names nothing. */
export interface ServedRoute {
  readonly route: CompatibleRoute;
  readonly handler: Handler;
  readonly segments: readonly Segment[];
  /** A route with no path id never gives it. */
  readonly unknownId: CatalogueEntry;
}

/** A path id of the request: its name, its text as sent, and its number, whatever its size. */
interface PathId {
  readonly name: string;
  readonly text: string;
  readonly value: bigint;
}

/** How a request's method and path match the table. */
type Match =
  | { readonly kind: "none" }
  | { readonly kind: "not-integer" }
  /** The row, and its path ids. */
  | { readonly kind: "route"; readonly served: ServedRoute; readonly ids: readonly PathId[] };

/** An integer, as a path id must be one. */
const INTEGER = /^-?[0-9]+$/;

/** PostgreSQL's integer. */
const INTEGER_MIN = -(2n ** 31n);
const INTEGER_MAX = 2n ** 31n - 1n;

/** The first row of `method` whose path matches `path`, after one trailing slash is dropped, with its path ids read. */
function match(table: readonly ServedRoute[], method: string, path: string): Match {
  const parts = (path.endsWith("/") ? path.slice(0, -1) : path).split("/");
  const served = table.find(
    (row) =>
      row.route.method === method &&
      row.segments.length === parts.length &&
      row.segments.every((segment, index) => (segment.id ? parts[index] !== "" : segment.text === parts[index])),
  );
  if (served === undefined) {
    return { kind: "none" };
  }
  const ids: PathId[] = [];
  for (const [index, segment] of served.segments.entries()) {
    if (!segment.id) {
      continue;
    }
    const text = String(parts[index]);
    if (!INTEGER.test(text)) {
      return { kind: "not-integer" };
    }
    ids.push({ name: segment.name, text, value: BigInt(text) });
  }
  return { kind: "route", served, ids };
}

/** The answer of path ids that the operation never gets: one longer than the route takes, then one that names nothing. */
function idProblem({ route: { idLength }, unknownId }: ServedRoute, ids: readonly PathId[]): CatalogueEntry | undefined {
  if (idLength !== undefined && ids.some(({ text }) => text.length > idLength.most)) {
    return idLength.longer;
  }
  const least = idLength === undefined ? INTEGER_MIN : 0n;
  return ids.some(({ value }) => value < least || value > INTEGER_MAX) ? unknownId : undefined;
}

/**
 * The company's fiscal year that the query names, in a short read
 * transaction of its own in the request's company (plan D13), or undefined
 * when it names none. A route that reads a year calls an operation in the
 * credential's company, so a principal with no company is a fault.
 */
async function yearOf(asked: YearAsked | undefined, principal: Principal, deps: V1Deps): Promise<Step<FiscalYearFound | undefined>> {
  if (asked === undefined) {
    return passes(undefined);
  }
  const { company } = principal;
  if (company === undefined) {
    throw new Error("A compatible request that names a fiscal year has a principal with no company.");
  }
  return deps.database.read({ company, ...actorOf(principal), channel: "compatible" }, async (tx) => commit(await findYear(tx, asked)));
}

/** The fields that a body cleared, by their established names. */
function clearedBy(body: BodyValues | undefined): ReadonlySet<string> {
  return new Set([...(body ?? [])].filter(([, value]) => value.kind === "clear").map(([name]) => name));
}

/** The answer to a request, by the steps above. It throws on an error that the server did not expect. */
async function answer(request: Request, table: readonly ServedRoute[], deps: V1Deps): Promise<CompatibleAnswer> {
  const url = new URL(request.url);
  const found = match(table, request.method, url.pathname);
  if (found.kind === "none") {
    return compatibleError(CATALOGUE.noSuchRoute, { method: request.method, path: url.pathname.slice(1) });
  }
  if (found.kind === "not-integer") {
    return compatibleError(CATALOGUE.idNotInteger);
  }
  if (!carriesBearer(request.headers)) {
    return compatibleError(CATALOGUE.noToken);
  }
  const principal = await deps.resolve(request, "compatible");
  if (principal === undefined) {
    return compatibleError(UNAUTHORIZED);
  }
  const { route, handler } = found.served;
  const denied = authorize(route.operation, principal);
  if (denied !== undefined) {
    return refusalAnswer(denied, route, deps.report);
  }
  const format = formatProblem(request);
  if (format !== undefined) {
    return compatibleError(format);
  }
  const query = readQuery(url, route.query);
  if (!query.ok) {
    return query.answer;
  }
  const year = await yearOf(query.value.year, principal, deps);
  if (!year.ok) {
    return year.answer;
  }
  const body = route.body === undefined ? passes(undefined) : await readBody(request, route.body, new Map(found.ids.map(({ name, value }) => [name, value])));
  if (!body.ok) {
    return body.answer;
  }
  const badId = idProblem(found.served, found.ids);
  if (badId !== undefined) {
    return compatibleError(badId);
  }
  const ids = Object.fromEntries(found.ids.map(({ name, value }) => [name, Number(value)]));
  const batch = deps.afterAnswer.batch();
  const run = (offset?: bigint): Promise<Outcome> =>
    runOperation(
      handler,
      {
        context: { ...principal, channel: "compatible" },
        input: route.input({ ids, query: query.value, year: year.value, body: body.value }),
        idempotency: "none",
        later: batch.later,
        ...(offset === undefined ? {} : { offset }),
      },
      deps,
    );
  const answerOf = (outcome: Outcome, meta: MetaInformation | undefined): CompatibleAnswer =>
    outcome.ok
      ? { status: outcome.status, body: route.output(outcome.output, { meta, origin: deps.services.publicOrigin, cleared: clearedBy(body.value) }) }
      : refusalAnswer(outcome.refusal, route, deps.report, body.value);
  try {
    if (route.paging === undefined) {
      return answerOf(await run(), undefined);
    }
    const listed = await runPage(query.value, route.paging, run);
    return listed.ok ? answerOf(listed.value.outcome, listed.value.meta) : listed.answer;
  } finally {
    batch.release();
  }
}

/** The handler of every path under /3: the steps above, and 500 with 1000003 for an error that the server did not expect. */
export function serveCompatible(table: readonly ServedRoute[], deps: V1Deps): (c: Context<V1Env>) => Promise<Response> {
  return async (c) => {
    try {
      return wireResponse(await answer(c.req.raw, table, deps));
    } catch (error) {
      return wireResponse(serverFault(deps.report, error));
    }
  };
}
