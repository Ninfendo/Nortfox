// SPDX-License-Identifier: AGPL-3.0-only

// Every /v1 error is problem details (RFC 9457): application/problem+json
// with type, title, status, detail and a stable code. The type is
// about:blank, so the title is the status's phrase (RFC 9110), and the code
// says what went wrong. The detail is a text of packages/i18n, in the
// language of the request's person, and in Swedish when the request names
// no person (plan D8): a refusal carries its text's key and its facts, and
// the surface writes it in the request's language. The title and the code
// never change with the language. A field problem's detail is its text,
// field.<text>, in the same language, and leaves out the value received, so
// it never echoes its input; the runner's refusal keeps it for a surface
// that names it in its own message. A rule's refusal, 422, passes its facts
// through as they are, and they may name the value the rule refused, such
// as the text of value-too-long (ledger-refusals.ts). A 500 carries the
// error's id, which the server's report of the error holds too (plan D17).
// Every problem answer carries Cache-Control: no-store, as every /v1 answer
// does. A refusal that may be sent again later, 429 and 503, carries
// Retry-After in whole seconds. BankID's failure is 502 bankid-failed, final.

import { FIELD_PROBLEMS_MAX, FIELD_TEXTS, type FieldIssue, type FieldProblem, type JsonValue, type Problem, type ProblemCode } from "@nortfox/contract";
import { message, sv, translator, type Language, type Message, type TextKey, type Translator } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { randomUUID } from "node:crypto";
import type { Refusal } from "./operation.ts";

export const PROBLEM_CONTENT_TYPE = "application/problem+json";

/** The texts of each language. */
const TEXTS: Readonly<Record<Language, Translator>> = { sv: translator("sv", sv), en: translator("en", en) };

/** The texts of a language. */
export function textsOf(language: Language): Translator {
  return TEXTS[language];
}

/** The language of a request's texts: its person's, and Swedish when it names none, as before sign-in (plan D8). */
export function languageOf(principal: { readonly language: Language } | undefined): Language {
  return principal?.language ?? "sv";
}

/** What the server tells of an error it did not expect: the error, and the error id of a 500. /v1's 500 carries that id. /3's 500 carries none, so its id is a new one. */
export type Reporter = (error: unknown, errorId?: string) => void;

/** A refusal as an HTTP answer: its status, its problem details and its headers. */
export interface ProblemAnswer {
  readonly status: number;
  readonly body: Problem;
  readonly headers: Readonly<Record<string, string>>;
}

/** The statuses of the problems the surfaces answer with. */
type Status = 400 | 401 | 403 | 404 | 405 | 409 | 413 | 415 | 422 | 429 | 500 | 502 | 503;

/** The phrase of each status, from RFC 9110, and RFC 6585 for 429. */
const TITLES: Readonly<Record<Status, string>> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  409: "Conflict",
  413: "Content Too Large",
  415: "Unsupported Media Type",
  422: "Unprocessable Content",
  429: "Too Many Requests",
  500: "Internal Server Error",
  502: "Bad Gateway",
  503: "Service Unavailable",
};

/** Every /v1 answer may hold the request's own data, so no cache keeps it. */
export const NO_STORE = { "Cache-Control": "no-store" } as const;

const PROBLEM_HEADERS = { "Content-Type": PROBLEM_CONTENT_TYPE, ...NO_STORE };

function answer(
  status: Status,
  code: string,
  detail: Message,
  language: Language,
  extra: Partial<Problem> = {},
  headers: Readonly<Record<string, string>> = {},
): ProblemAnswer {
  return {
    status,
    body: { type: "about:blank", title: TITLES[status], status, detail: textsOf(language).text(detail), code, ...extra },
    headers: { ...PROBLEM_HEADERS, ...headers },
  };
}

/** The facts as the wire holds them: absent when there are none. */
function facts(data: Readonly<Record<string, unknown>> | undefined): { data?: Record<string, unknown> } {
  return data === undefined || Object.keys(data).length === 0 ? {} : { data: { ...data } };
}

/** The words of each JSON type, in the text of a field that takes it. */
const JSON_TYPE_TEXTS: Readonly<Record<string, TextKey>> = {
  string: "json-type.string",
  number: "json-type.number",
  integer: "json-type.integer",
  boolean: "json-type.boolean",
  null: "json-type.null",
  object: "json-type.object",
  array: "json-type.array",
};

/** A fact as a field problem's text names it: the allowed values as JSON, the type a field takes in words, a number or a text as it is, any other as JSON. */
function factText(name: string, value: JsonValue | undefined, texts: Translator): string | number {
  if (name === "allowed" && Array.isArray(value)) {
    return value.map((allowed) => JSON.stringify(allowed)).join(", ");
  }
  const type = name === "expected" && typeof value === "string" ? JSON_TYPE_TEXTS[value] : undefined;
  if (type !== undefined) {
    return texts.text({ key: type });
  }
  return typeof value === "number" || typeof value === "string" ? value : JSON.stringify(value ?? null);
}

/**
 * The words of a field problem: its text, field.<text>, in `language`, from
 * the text's facts, where `field` says where the problem is. A count text
 * counts its first fact.
 */
export function fieldWords(issue: FieldIssue, field: string, language: Language): string {
  const texts = textsOf(language);
  const named = FIELD_TEXTS[issue.text].facts;
  const values = Object.fromEntries(named.map((name) => [name, factText(name, issue.data[name], texts)]));
  const [counted] = named;
  const count = counted === undefined ? undefined : issue.data[counted];
  return texts.text({ key: `field.${issue.text}`, values: { ...values, field, ...(typeof count === "number" ? { count } : {}) } });
}

/** The detail of a field problem in `language`: its words, which name the field by its pointer. */
function fieldDetail(issue: FieldIssue, language: Language): string {
  const texts = textsOf(language);
  return fieldWords(issue, issue.pointer === "" ? texts.t("field.subject-input") : texts.t("field.subject", { pointer: issue.pointer }), language);
}

/** A field issue as the wire holds it, in `language`: without the value received, and without empty facts. */
export function fieldProblemOf(issue: FieldIssue, language: Language): FieldProblem {
  const data = Object.fromEntries(Object.entries(issue.data).filter(([name]) => name !== "value"));
  return { code: issue.code, detail: fieldDetail(issue, language), pointer: issue.pointer, ...facts(data) };
}

const CODES = {
  invalid: "invalid-request",
  malformed: "malformed-json",
  authentication: "authentication-required",
  permission: "permission-missing",
  company: "company-required",
  browserOnly: "browser-only",
  sessionRequired: "session-required",
  scope: "scope-missing",
  shownOnce: "answer-shown-once",
  notFound: "not-found",
  method: "method-not-allowed",
  keyInUse: "idempotency-key-in-use",
  tooLarge: "payload-too-large",
  mediaType: "unsupported-media-type",
  keyReused: "idempotency-key-reused",
  internal: "internal-error",
  origin: "origin-not-allowed",
  attempts: "too-many-attempts",
  requests: "too-many-requests",
  busy: "server-busy",
  bankIdFailed: "bankid-failed",
  bankIdUnavailable: "bankid-unavailable",
} as const satisfies Record<string, ProblemCode>;

/** The header of a refusal that the caller may send again later: its whole seconds. */
function retryAfter(seconds: number): Readonly<Record<string, string>> {
  return { "Retry-After": String(seconds) };
}

/** A refusal of the runner as problem details, in `language`. */
export function problemOf(refusal: Refusal, language: Language): ProblemAnswer {
  switch (refusal.kind) {
    case "authentication-required":
      return answer(401, CODES.authentication, message("problem.authentication-required"), language, {}, { "WWW-Authenticate": refusal.challenge });
    case "session-required":
      return answer(403, CODES.sessionRequired, message("problem.session-required"), language);
    case "scope-missing":
      return answer(403, CODES.scope, message("problem.scope-missing", { scope: refusal.scope }), language, { scope: refusal.scope });
    case "company-required":
      return answer(403, CODES.company, message("problem.company-required"), language);
    case "permission-missing":
      return answer(403, CODES.permission, message("problem.permission-missing", { permission: refusal.permission }), language, {
        permission: refusal.permission,
      });
    case "invalid":
      return answer(400, CODES.invalid, message("problem.invalid-request"), language, {
        errors: refusal.problems.slice(0, FIELD_PROBLEMS_MAX).map((problem) => fieldProblemOf(problem, language)),
      });
    case "rule": {
      const { code, detail, pointer, data } = refusal.refusal;
      return answer(422, code, detail, language, { ...(pointer === undefined ? {} : { pointer }), ...facts(data) });
    }
    case "idempotency-key-in-use":
      return answer(409, CODES.keyInUse, message("problem.idempotency-key-in-use"), language);
    case "idempotency-key-reused":
      return answer(422, CODES.keyReused, message("problem.idempotency-key-reused"), language);
    case "answer-shown-once":
      return answer(409, CODES.shownOnce, message("problem.answer-shown-once"), language, { answer: { ...refusal.answer } });
    case "too-many-attempts":
      return answer(429, CODES.attempts, message("problem.too-many-attempts"), language, {}, retryAfter(refusal.retryAfterSeconds));
    case "server-busy":
      return answer(503, CODES.busy, message("problem.server-busy"), language, {}, retryAfter(refusal.retryAfterSeconds));
    case "bankid-failed":
      return answer(502, CODES.bankIdFailed, message("problem.bankid-failed"), language);
    case "bankid-unavailable":
      return answer(503, CODES.bankIdUnavailable, message("problem.bankid-unavailable"), language, {}, retryAfter(refusal.retryAfterSeconds));
  }
}

/** Problem details as an HTTP answer. */
export function problemResponse(answer: ProblemAnswer): Response {
  return new Response(JSON.stringify(answer.body), { status: answer.status, headers: answer.headers });
}

/**
 * The answer to a request over a limit of rate-limit.ts, before anyone is
 * known: in Swedish. Its detail names the bucket that refused it: the
 * address's, or the login cookie's of the BankID sign-in's collect and cancel.
 */
export function tooManyRequests(retryAfterSeconds: number, bucket: "address" | "login-cookie" = "address"): ProblemAnswer {
  const detail = message(bucket === "address" ? "problem.too-many-requests" : "problem.too-many-requests.login-cookie");
  return answer(429, CODES.requests, detail, "sv", {}, retryAfter(retryAfterSeconds));
}

/** The answer to a body that is not JSON, or not in UTF-8. */
export function malformedJson(language: Language): ProblemAnswer {
  return answer(400, CODES.malformed, message("problem.malformed-json"), language);
}

/** The answer to a body over the limit of 1 MiB. */
export function payloadTooLarge(language: Language): ProblemAnswer {
  return answer(413, CODES.tooLarge, message("problem.payload-too-large"), language);
}

/** The answer to a body that is not application/json. */
export function unsupportedMediaType(language: Language): ProblemAnswer {
  return answer(415, CODES.mediaType, message("problem.unsupported-media-type"), language);
}

/** The answer to a path that no operation has, before anyone is known: in Swedish. */
export function notFound(): ProblemAnswer {
  return answer(404, CODES.notFound, message("problem.not-found"), "sv");
}

/** The answer to a known path with a method it does not take, before anyone is known: in Swedish. */
export function methodNotAllowed(allow: readonly string[]): ProblemAnswer {
  const methods = allow.join(", ");
  return answer(405, CODES.method, message("problem.method-not-allowed", { methods }), "sv", {}, { Allow: methods });
}

/**
 * The answer of /mcp to a request that names no actor, before its message is
 * read: 401, with the challenge that names the protected resource metadata,
 * where an MCP client's discovery of the login starts. It names no person,
 * so it is in Swedish.
 */
export function mcpAuthenticationRequired(challenge: string): ProblemAnswer {
  return answer(401, CODES.authentication, message("problem.authentication-required.mcp"), "sv", {}, { "WWW-Authenticate": challenge });
}

/** The answer to a request to /mcp from a browser origin that may not call it, before anyone is known: in Swedish. */
export function originNotAllowed(): ProblemAnswer {
  return answer(403, CODES.origin, message("problem.origin-not-allowed.mcp"), "sv");
}

/** The answer of /v1 to a request that another site may have started (auth/origin.ts), before anyone is known: in Swedish. */
export function crossSiteRequest(): ProblemAnswer {
  return answer(403, CODES.origin, message("problem.origin-not-allowed"), "sv");
}

/** The answer to an MCP call of an operation that serves the browser's session. */
export function browserOnly(language: Language): ProblemAnswer {
  return answer(403, CODES.browserOnly, message("problem.browser-only"), language);
}

/** The answer to an error the server did not expect: nothing of the error reaches it but the id that the report holds too. */
export function internalError(errorId: string, language: Language): ProblemAnswer {
  return answer(500, CODES.internal, message("problem.internal-error"), language, { errorId });
}

/** Reports an error that the server did not expect under a new id, and gives the 500 that carries the same id. */
export function serverFailed(report: Reporter, error: unknown, language: Language): ProblemAnswer {
  const errorId = randomUUID();
  report(error, errorId);
  return internalError(errorId, language);
}
