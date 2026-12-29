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
// - a rule's refusal gets the answer that the route names for its code, its
//   message with the facts that the route names, such as the account's number
//   and how many vouchers use it;
// - fields that the operation refuses get the answer that the route names
//   for the first one's pointer, and for its text where the field has more
//   than one, naming the established field and the value as sent, such as
//   2000996 for an amount that the operation cannot keep.
//
// A message whose value the refusal does not hold is a fault of the server,
// which throws.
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
import type { FieldIssue, JsonValue } from "@nortfox/contract";
import type { Refusal } from "../../../api/operation.ts";
import type { Reporter } from "../../../api/problem.ts";
import type { BodyValues } from "../body/fields.ts";
import type { CompatibleRoute, FactPath, RuleAnswer } from "../route.ts";
import type { CompatibleAnswer } from "../wire/json.ts";
import { CATALOGUE, UNAUTHORIZED, compatibleError, type CatalogueEntry } from "./catalogue.ts";
import { valueText } from "./value-text.ts";

/** The row of a refusal and its message's values. */
interface RowOf {
  readonly entry: CatalogueEntry;
  readonly values?: Readonly<Record<string, string>>;
}

/** The fact at `path` among a refusal's facts, as a message names it, or undefined when there is no number and no text there. */
function factText(facts: Readonly<Record<string, JsonValue>> | undefined, path: FactPath): string | undefined {
  let found: unknown = facts;
  for (const step of path) {
    if (typeof found !== "object" || found === null || !Object.hasOwn(found, step)) {
      return undefined;
    }
    found = (found as Readonly<Record<string | number, unknown>>)[step];
  }
  return typeof found === "number" || typeof found === "string" ? String(found) : undefined;
}

/** A rule's row, with its message's values from the refusal's facts. A fact that is not there gives no value. */
function ruleRowOf(answer: CatalogueEntry | RuleAnswer, facts: Readonly<Record<string, JsonValue>> | undefined): RowOf {
  if (!("entry" in answer)) {
    return { entry: answer };
  }
  const values: Record<string, string> = {};
  for (const [name, path] of Object.entries(answer.values)) {
    const text = factText(facts, path);
    if (text !== undefined) {
      values[name] = text;
    }
  }
  return { entry: answer.entry, values };
}

/**
 * The value that a field's message names: the one that the operation
 * refused, which a field problem holds when it is a JSON scalar, or else what
 * the body sent for the field, such as a number in a text's field. The body
 * has the fields of the wrapper alone, so a problem further in, such as one
 * of a row's field, gets no value from it: the wrapper may have a field of
 * the same name, whose value was not refused.
 */
function refusedValue(issue: FieldIssue, field: string, body: BodyValues | undefined): string | undefined {
  if (issue.data["value"] !== undefined) {
    return valueText(issue.data["value"]);
  }
  const sent = issue.pointer.lastIndexOf("/") === 0 ? body?.get(field) : undefined;
  return sent?.kind === "value" ? valueText(sent.value) : undefined;
}

/** The answer that the route names for the first field problem, by its pointer and its text, naming its established field and its value. */
function fieldRowOf(problems: readonly FieldIssue[], route: CompatibleRoute, body: BodyValues | undefined): RowOf | undefined {
  const answers = route.fieldProblems ?? {};
  const [first] = problems;
  const answer = first !== undefined && Object.hasOwn(answers, first.pointer) ? answers[first.pointer] : undefined;
  if (first === undefined || answer === undefined) {
    return undefined;
  }
  const entry = answer.texts?.[first.text] ?? answer.entry;
  const value = refusedValue(first, answer.field, body);
  return entry === undefined ? undefined : { entry, values: { field: answer.field, ...(value === undefined ? {} : { value }) } };
}

/** The row of a refusal, or undefined for one that the route does not answer. */
function rowOf(refusal: Refusal, route: CompatibleRoute, body: BodyValues | undefined): RowOf | undefined {
  switch (refusal.kind) {
    case "scope-missing":
    case "permission-missing":
      return { entry: CATALOGUE.scopeMissing };
    case "authentication-required":
      return { entry: UNAUTHORIZED };
    case "rule": {
      const { code, data } = refusal.refusal;
      const refusals = route.refusals ?? {};
      const answer = Object.hasOwn(refusals, code) ? refusals[code] : undefined;
      return answer === undefined ? undefined : ruleRowOf(answer, data);
    }
    case "invalid":
      return fieldRowOf(refusal.problems, route, body);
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

/**
 * The answer of a refusal of `route`'s operation, to a request with the
 * fields `body` where the route reads one; a refusal that the route does not
 * answer is a fault of the server. It throws when the answer's message names
 * a value that the refusal lacks, which is one too.
 */
export function refusalAnswer(refusal: Refusal, route: CompatibleRoute, report: Reporter, body?: BodyValues): CompatibleAnswer {
  const row = rowOf(refusal, route, body);
  if (row === undefined) {
    const { operationId } = route.operation;
    return serverFault(report, new Error(`The compatible route ${route.method} ${route.path} has no answer for the refusal ${refusalName(refusal)} of ${operationId}.`));
  }
  return compatibleError(row.entry, row.values);
}
