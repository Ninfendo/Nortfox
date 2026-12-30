// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Every /v1 error is problem details (RFC 9457): application/problem+json
 * with `type`, `title`, `status`, `detail` and a stable `code`. Clients rely
 * on the code. The server writes `detail` from packages/i18n, in the language
 * of the request's person, and in Swedish when the request names none.
 *
 * A request that does not fit its operation gets one problem with a field
 * problem per field, up to FIELD_PROBLEMS_MAX of them. Each field problem has
 * a JSON Pointer (RFC 6901) into the operation's flat input: the one object
 * an MCP tool takes, with the path parameters, the query parameters, the
 * body's fields and, for a write, `idempotencyKey`. So a field problem is the
 * same by REST and by MCP.
 */

import { z } from "zod";

/** A value JSON can hold. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

/** Every code a field problem can have. */
export const FIELD_PROBLEM_CODES = [
  "unknown-parameter",
  "repeated-parameter",
  "unknown-field",
  "missing-field",
  "invalid-type",
  "invalid-value",
  "too-short",
  "too-long",
  "not-an-integer",
  "bad-format",
  "fraction-of-ore",
  "unknown-currency",
  "out-of-range",
  "cursor-invalid",
  "idempotency-key-missing",
  "idempotency-key-invalid",
] as const;

export type FieldProblemCode = (typeof FIELD_PROBLEM_CODES)[number];

/** A text of a field problem: its code, and the facts its words may use beside the field. */
interface FieldTextEntry {
  readonly code: FieldProblemCode;
  readonly facts: readonly string[];
}

/**
 * The texts of the field problems, by their id. Each has the code of its
 * problems, and the facts of its `data` that its words may use beside the
 * field. packages/i18n holds the words of each, as field.<id>, in Swedish
 * and English, and the server writes a field problem's detail from them in
 * the request's language: the type check fails on a text that the
 * catalogues lack. A text whose words count, such as too-short-characters,
 * counts its first fact. A check of NortFox's own names its text in its
 * params, and its code follows from it.
 */
export const FIELD_TEXTS = {
  "unknown-field": { code: "unknown-field", facts: [] },
  "unknown-parameter": { code: "unknown-parameter", facts: [] },
  "repeated-parameter": { code: "repeated-parameter", facts: [] },
  missing: { code: "missing-field", facts: [] },
  type: { code: "invalid-type", facts: ["expected"] },
  "wrong-type": { code: "invalid-type", facts: [] },
  "too-short-characters": { code: "too-short", facts: ["minimum"] },
  "too-long-characters": { code: "too-long", facts: ["maximum"] },
  "too-few-items": { code: "too-short", facts: ["minimum"] },
  "too-many-items": { code: "too-long", facts: ["maximum"] },
  "more-than": { code: "out-of-range", facts: ["exclusiveMinimum"] },
  "less-than": { code: "out-of-range", facts: ["exclusiveMaximum"] },
  "at-least": { code: "out-of-range", facts: ["minimum"] },
  "at-most": { code: "out-of-range", facts: ["maximum"] },
  "one-of": { code: "invalid-value", facts: ["allowed"] },
  format: { code: "bad-format", facts: ["format"] },
  "multiple-of": { code: "invalid-value", facts: ["multipleOf"] },
  "no-form": { code: "invalid-value", facts: [] },
  "key-not-allowed": { code: "invalid-value", facts: [] },
  "element-not-allowed": { code: "invalid-value", facts: [] },
  "not-valid": { code: "invalid-value", facts: [] },
  nul: { code: "invalid-value", facts: [] },
  "lone-surrogate": { code: "invalid-value", facts: [] },
  "control-character": { code: "invalid-value", facts: [] },
  "outer-space": { code: "invalid-value", facts: [] },
  blank: { code: "invalid-value", facts: [] },
  "characters-not-allowed": { code: "invalid-value", facts: [] },
  "angle-brackets": { code: "invalid-value", facts: [] },
  "password-marks": { code: "invalid-value", facts: [] },
  "email-stored-length": { code: "too-long", facts: ["maximum"] },
  "email-mailbox": { code: "bad-format", facts: [] },
  "email-domain": { code: "bad-format", facts: [] },
  "email-local-ascii": { code: "bad-format", facts: [] },
  "email-case-fold": { code: "bad-format", facts: [] },
  personnummer: { code: "bad-format", facts: [] },
  "amount-form": { code: "bad-format", facts: [] },
  "amount-decimals": { code: "fraction-of-ore", facts: ["maximum"] },
  "amount-range": { code: "out-of-range", facts: ["minimum", "maximum"] },
  currency: { code: "unknown-currency", facts: ["allowed"] },
  "whole-number": { code: "not-an-integer", facts: [] },
  "permissions-missing": { code: "missing-field", facts: [] },
  "permissions-with-full": { code: "invalid-value", facts: [] },
  "name-both": { code: "missing-field", facts: [] },
  "recovery-change-missing": { code: "missing-field", facts: [] },
  "recovery-change-several": { code: "invalid-value", facts: [] },
  "return-path-this-device-only": { code: "invalid-value", facts: [] },
  "path-control-character": { code: "invalid-value", facts: [] },
  "return-url-too-long": { code: "too-long", facts: ["maximum"] },
  cursor: { code: "cursor-invalid", facts: [] },
  "idempotency-key-missing": { code: "idempotency-key-missing", facts: [] },
  "idempotency-key-form": { code: "idempotency-key-invalid", facts: [] },
  "not-a-form": { code: "invalid-type", facts: [] },
} as const satisfies Readonly<Record<string, FieldTextEntry>>;

/** The id of a field problem's text. */
export type FieldText = keyof typeof FIELD_TEXTS;

/** Whether `value` is the id of a field problem's text. */
function isFieldText(value: unknown): value is FieldText {
  return typeof value === "string" && Object.hasOwn(FIELD_TEXTS, value);
}

/**
 * What is wrong with one field of a request: its code, its text, its
 * pointer and its facts. `data` holds the facts that the text's words use,
 * and that a second surface needs for its own message: `expected` (the JSON
 * type the field takes), `minimum`, `maximum`, `allowed`, and `value`, the
 * value received when it is a JSON scalar. The /v1 and MCP answers leave
 * `value` out, so a field problem never echoes its input. A rule's refusal
 * is not a field problem: its facts may name the value the rule refused.
 */
export interface FieldIssue {
  readonly code: string;
  readonly text: FieldText;
  readonly pointer: string;
  readonly data: Readonly<Record<string, JsonValue>>;
}

/** A field problem of `text` at `pointer`, with its facts: the code follows from the text. */
export function fieldIssue(text: FieldText, pointer: string, data: Readonly<Record<string, JsonValue>> = {}): FieldIssue {
  return { code: FIELD_TEXTS[text].code, text, pointer, data };
}

const Facts = z.record(z.string(), z.unknown());

export const FieldProblem = z
  .strictObject({
    code: z.string().meta({ description: "What is wrong with the field, as a stable kebab-case code." }),
    detail: z.string().meta({ description: "The same in a sentence, in the language of the request's person, or in Swedish when the request names none." }),
    pointer: z.string().meta({
      description:
        "A JSON Pointer to the field in the operation's input: the path parameters, the query parameters, the body's fields and, for a write, idempotencyKey. An empty pointer is the whole input.",
      examples: ["/amount/amount"],
    }),
    data: Facts.optional().meta({
      description: "The facts behind the code, such as expected, minimum, maximum or allowed. Absent when there are none.",
    }),
  })
  .meta({ id: "FieldProblem", description: "What is wrong with one field of a request." });

export type FieldProblem = z.infer<typeof FieldProblem>;

/** The most field problems that one answer names: the first ones, in the order they were found. */
export const FIELD_PROBLEMS_MAX = 100;

export const Problem = z
  .strictObject({
    type: z.string().meta({ description: "A URI for the kind of problem. NortFox sends about:blank, and the code says what went wrong." }),
    title: z.string().meta({ description: "The status in words, such as Bad Request." }),
    status: z.int().meta({ description: "The HTTP status." }),
    detail: z.string().meta({
      description: "What went wrong, in a sentence in the language of the request's person: sv or en, and Swedish when the request names no person.",
    }),
    code: z.string().meta({ description: "What went wrong, as a stable kebab-case code. Clients rely on this." }),
    errors: z
      .array(FieldProblem)
      .optional()
      .meta({ description: `For invalid-request: what is wrong with each field, the first ${String(FIELD_PROBLEMS_MAX)} when there are more.` }),
    permission: z.string().optional().meta({ description: "For permission-missing: the permission the operation needs." }),
    scope: z.string().optional().meta({ description: "For scope-missing: the scope the operation needs, which the token lacks." }),
    answer: Facts.optional().meta({
      description: "For answer-shown-once: the first answer to the idempotency key without the secret it held, such as the id of what it made.",
    }),
    pointer: z.string().optional().meta({ description: "For a rule's refusal that concerns one field: that field's JSON Pointer." }),
    data: Facts.optional().meta({ description: "For a rule's refusal: the facts behind it." }),
    errorId: z.uuid().optional().meta({
      description: "For internal-error: the error's id, which the server's log of the error holds too, so the install's operator can find it.",
    }),
  })
  .meta({ id: "Problem", description: "Problem details (RFC 9457) with a stable code." });

export type Problem = z.infer<typeof Problem>;

/** The ledger's rules a request can break: each a refusal by the database, answered with 422. */
export const LEDGER_RULES = [
  "unbalanced",
  "too-few-rows",
  "account-missing",
  "account-inactive",
  "series-missing",
  "series-not-manual",
  "no-fiscal-year",
  "date-outside-fiscal-year",
  "description-missing",
  "value-too-long",
  "period-locked-manual",
  "period-locked-automatic",
  "not-last-in-series",
  "reversing-voucher-exists",
  "reversing-other-module",
  "account-has-rows",
  "series-code-invalid",
  "series-code-duplicate",
  "series-code-changed",
  "immutable-field",
  "install-not-empty",
  "last-system-administrator",
  "view-permission-missing",
  "not-in-program",
  "identity-has-memberships",
  "account-used",
  "period-outside-fiscal-year",
  "fiscal-year-strands-rows",
] as const;

/** Every code a problem can have, with its status. */
export const PROBLEM_CODES = {
  "invalid-request": 400,
  "malformed-json": 400,
  "authentication-required": 401,
  "permission-missing": 403,
  "company-required": 403,
  "origin-not-allowed": 403,
  "browser-only": 403,
  "session-required": 403,
  "scope-missing": 403,
  "not-found": 404,
  "method-not-allowed": 405,
  "idempotency-key-in-use": 409,
  "answer-shown-once": 409,
  "payload-too-large": 413,
  "unsupported-media-type": 415,
  "idempotency-key-reused": 422,
  "sign-in-failed": 422,
  "setup-link-invalid": 422,
  "company-not-available": 422,
  "user-not-found": 422,
  "user-invited": 422,
  "cannot-remove-yourself": 422,
  "program-not-administered": 422,
  "program-not-granted": 422,
  "program-already-granted": 422,
  "not-in-grant": 422,
  "right-not-covered": 422,
  "user-not-invited": 422,
  "already-member": 422,
  "mail-not-configured": 422,
  "work-email-not-mailable": 422,
  "invitation-link-invalid": 422,
  "sign-in-required": 422,
  "email-taken": 422,
  "personal-identity-number-taken": 422,
  "api-token-not-found": 422,
  "authorization-request-invalid": 422,
  "scope-not-requested": 422,
  "scopes-as-asked": 422,
  "consent-not-found": 422,
  "client-not-found": 422,
  "verification-required": 422,
  "verification-failed": 422,
  "personal-identity-number-set": 422,
  "reset-link-invalid": 422,
  "recovery-failed": 422,
  "bankid-not-configured": 422,
  "bankid-unknown-person": 422,
  "bankid-login-required": 422,
  "password-verification-required": 422,
  "bankid-session-not-allowed": 422,
  "bankid-already-in-progress": 422,
  "oidc-not-configured": 422,
  "oidc-link-failed": 422,
  "oidc-account-taken": 422,
  "oidc-provider-linked": 422,
  "oidc-link-not-found": 422,
  "contrast-too-low": 422,
  "too-many-attempts": 429,
  "too-many-requests": 429,
  "internal-error": 500,
  "bankid-failed": 502,
  "server-busy": 503,
  "bankid-unavailable": 503,
  ...(Object.fromEntries(LEDGER_RULES.map((code) => [code, 422])) as Record<(typeof LEDGER_RULES)[number], 422>),
} as const;

export type ProblemCode = keyof typeof PROBLEM_CODES;


/** A path as a JSON Pointer in RFC 6901's string form: "/rows/0/debit". The root is "". */
export function jsonPointer(path: readonly PropertyKey[]): string {
  return path
    .map((segment) => {
      const name = typeof segment === "symbol" ? (segment.description ?? "") : String(segment);
      return `/${name.replaceAll("~", "~0").replaceAll("/", "~1")}`;
    })
    .join("");
}

/** A value as JSON holds it, or undefined when JSON cannot. A bigint becomes its digits. */
function jsonScalar(value: unknown): JsonValue | undefined {
  switch (typeof value) {
    case "string":
    case "boolean":
      return value;
    case "number":
      return Number.isFinite(value) ? value : undefined;
    case "bigint":
      return value.toString();
    case "object":
      return value === null ? null : undefined;
    case "undefined":
    case "symbol":
    case "function":
      return undefined;
  }
}

/** A limit as JSON holds it: a bigint becomes its digits. */
function limitOf(value: number | bigint): JsonValue {
  return typeof value === "bigint" ? value.toString() : value;
}

/** The JSON types, by zod's name for what a schema expects. */
const JSON_TYPES: Readonly<Record<string, string>> = {
  string: "string",
  number: "number",
  int: "integer",
  boolean: "boolean",
  null: "null",
  object: "object",
  record: "object",
  array: "array",
  tuple: "array",
};

interface Mapped {
  readonly text: FieldText;
  readonly data: Readonly<Record<string, JsonValue>>;
}

/** The texts of a length's bound, by what the length counts. */
const LENGTH_TEXTS: Readonly<Record<string, { readonly minimum: FieldText; readonly maximum: FieldText }>> = {
  string: { minimum: "too-short-characters", maximum: "too-long-characters" },
  array: { minimum: "too-few-items", maximum: "too-many-items" },
  set: { minimum: "too-few-items", maximum: "too-many-items" },
};

function bound(side: "minimum" | "maximum", issue: { readonly origin: string; readonly inclusive?: boolean }, limit: number | bigint): Mapped {
  const low = side === "minimum";
  const length = LENGTH_TEXTS[issue.origin];
  if (length !== undefined) {
    return { text: length[side], data: { [side]: limitOf(limit) } };
  }
  if (issue.inclusive === false) {
    return { text: low ? "more-than" : "less-than", data: { [low ? "exclusiveMinimum" : "exclusiveMaximum"]: limitOf(limit) } };
  }
  return { text: low ? "at-least" : "at-most", data: { [side]: limitOf(limit) } };
}

function isFacts(value: unknown): value is Readonly<Record<string, JsonValue>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One zod issue, but unrecognized_keys, as a text and its data. */
function mapIssue(issue: Exclude<z.core.$ZodIssue, z.core.$ZodIssueUnrecognizedKeys>): Mapped {
  switch (issue.code) {
    case "invalid_type": {
      const expected = JSON_TYPES[issue.expected];
      const data = expected === undefined ? {} : { expected };
      if (issue.input === undefined) {
        return { text: "missing", data };
      }
      return { text: expected === undefined ? "wrong-type" : "type", data };
    }
    case "too_small":
      return bound("minimum", issue, issue.minimum);
    case "too_big":
      return bound("maximum", issue, issue.maximum);
    case "invalid_value":
      return { text: "one-of", data: { allowed: issue.values.map(jsonScalar).filter((value) => value !== undefined) } };
    case "invalid_format":
      return { text: "format", data: { format: issue.format } };
    case "not_multiple_of":
      return { text: "multiple-of", data: { multipleOf: limitOf(issue.divisor) } };
    case "invalid_union":
      // A field of several forms that is not there is missing, as a field of one form is.
      return { text: issue.input === undefined ? "missing" : "no-form", data: {} };
    case "invalid_key":
      return { text: "key-not-allowed", data: {} };
    case "invalid_element":
      return { text: "element-not-allowed", data: {} };
    case "custom": {
      // A check of NortFox's own names its text and its facts in params; any other is not-valid.
      const params: Readonly<Record<string, unknown>> = issue.params ?? {};
      const text = params["text"];
      const facts = params["data"];
      return isFieldText(text) ? { text, data: isFacts(facts) ? facts : {} } : { text: "not-valid", data: {} };
    }
  }
}

/**
 * The field issues of a failed parse, one per field, in zod's order. Parse
 * with `reportInput: true`: a field issue then holds the value received, and
 * a missing field is told from one of the wrong type. A field issue names
 * its field by its pointer and its text by its id, and no surface, so the
 * same input gives the same problem by REST and by MCP. Of one object's
 * unknown fields it names the first FIELD_PROBLEMS_MAX, as an answer holds no
 * more.
 */
export function fieldIssues(issues: readonly z.core.$ZodIssue[]): FieldIssue[] {
  return issues.flatMap((issue): FieldIssue[] => {
    if (issue.code === "unrecognized_keys") {
      return issue.keys.slice(0, FIELD_PROBLEMS_MAX).map((key) => fieldIssue("unknown-field", jsonPointer([...issue.path, key])));
    }
    const { text, data } = mapIssue(issue);
    const value = jsonScalar(issue.input);
    return [fieldIssue(text, jsonPointer(issue.path), value === undefined ? data : { ...data, value })];
  });
}
