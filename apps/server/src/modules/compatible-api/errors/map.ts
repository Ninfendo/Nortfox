// SPDX-License-Identifier: AGPL-3.0-only

// The compatible surface's answer to a refusal of the runner (plan 2.4). It
// maps each refusal by its kind, its code and its data, never by its
// detail, which is a text of packages/i18n in the person's language (plan
// D8):
//
// - a token without the operation's scope gets 2000663;
// - a call that the person's role may not make gets 2000663 too, check
//   point 15's default;
// - a credential that stopped naming an actor while the call ran, which the
//   runner gives as authentication-required, gets the 401 of a token that
//   names nothing (plan D57);
// - a rule's refusal gets the answer that the route names for its code;
// - fields that the operation refuses get the answer that the route names
//   for the first one's pointer, naming its established field, such as
//   2000996 for an amount that the operation cannot keep.
//
// Anything else is a fault of the server, which the answer does not
// explain: 500 with 1000003. A compatible call never meets most of them:
// it stores no idempotency key, a route's operation names a scope and works
// in the token's company, and no route calls a sign-in. A busy server is
// one too: the wire has no Retry-After, so a 503 would tell a program
// nothing more. A rule's code, or a first field problem, that the route
// does not map is one as well, so a test that reaches it fails, and each slice that
// adds an endpoint adds its codes. A fault is reported, as /v1's 500 is,
// with a new error id, which the answer does not carry.

import { randomUUID } from "node:crypto";
import type { FieldIssue } from "@nortfox/contract";
import type { Refusal } from "../../../api/operation.ts";
import type { Reporter } from "../../../api/problem.ts";
import type { CompatibleRoute } from "../route.ts";
import type { CompatibleAnswer } from "../wire/json.ts";
import { CATALOGUE, UNAUTHORIZED, compatibleError, type CatalogueEntry } from "./catalogue.ts";

/** The row of a refusal and its message's values. */
interface RowOf {
  readonly entry: CatalogueEntry;
  readonly values?: Readonly<Record<string, string>>;
}

/** The answer that the route names for the first field problem, naming its established field. */
function fieldRowOf(problems: readonly FieldIssue[], route: CompatibleRoute): RowOf | undefined {
  const answers = route.fieldProblems ?? {};
  const [first] = problems;
  const answer = first !== undefined && Object.hasOwn(answers, first.pointer) ? answers[first.pointer] : undefined;
  return answer === undefined ? undefined : { entry: answer.entry, values: { field: answer.field } };
}

/** The row of a refusal, or undefined for one that the route does not answer. */
function rowOf(refusal: Refusal, route: CompatibleRoute): RowOf | undefined {
  switch (refusal.kind) {
    case "scope-missing":
    case "permission-missing":
      return { entry: CATALOGUE.scopeMissing };
    case "authentication-required":
      return { entry: UNAUTHORIZED };
    case "rule": {
      const { code } = refusal.refusal;
      const refusals = route.refusals ?? {};
      const entry = Object.hasOwn(refusals, code) ? refusals[code] : undefined;
      return entry === undefined ? undefined : { entry };
    }
    case "invalid":
      return fieldRowOf(refusal.problems, route);
    case "session-required":
    case "company-required":
    case "idempotency-key-in-use":
    case "idempotency-key-reused":
    case "answer-shown-once":
    case "too-many-attempts":
    case "server-busy":
    case "bankid-failed":
    case "bankid-unavailable":
      return undefined;
  }
}

/** The name of a refusal in a report: a rule's code, or the kind. */
function refusalName(refusal: Refusal): string {
  return refusal.kind === "rule" ? refusal.refusal.code : refusal.kind;
}

/** Reports `error` with a new error id, and answers 500 with 1000003, which does not carry the id. */
export function serverFault(report: Reporter, error: unknown): CompatibleAnswer {
  report(error, randomUUID());
  return compatibleError(CATALOGUE.systemException);
}

/** The answer of a refusal of `route`'s operation; a refusal that the route does not answer is a fault of the server. */
export function refusalAnswer(refusal: Refusal, route: CompatibleRoute, report: Reporter): CompatibleAnswer {
  const row = rowOf(refusal, route);
  if (row === undefined) {
    const { operationId } = route.operation;
    return serverFault(report, new Error(`The compatible route ${route.method} ${route.path} has no answer for the refusal ${refusalName(refusal)} of ${operationId}.`));
  }
  return compatibleError(row.entry, row.values);
}
