// SPDX-License-Identifier: AGPL-3.0-only

// The compatible surface maps each refusal of the runner by its kind, code
// and data, never by its detail, which is a text of packages/i18n (plan 2.4,
// D8). A missing scope and a call that the person's role may not make get
// 2000663 (check point 15's default), a credential that names no actor the
// 401, and a rule's refusal the answer that the route names for its code. A
// message gets its values from the refusal's facts, or from the field's
// problem and the body (message-values.test.ts shows it through requests).
// Anything else, a busy server too, is a fault of the server: 500 with
// 1000003, reported with a new error id, which the answer does not carry.

import { fieldIssue, getCompany, type FieldIssue, type JsonValue } from "@nortfox/contract";
import { message } from "@nortfox/i18n";
import { describe, expect, it } from "vitest";
import type { Refusal } from "../../../api/operation.ts";
import { compatibleRoute, type CompatibleRoute } from "../route.ts";
import { JsonNumber } from "../wire/parse.ts";
import { CATALOGUE, UNAUTHORIZED, compatibleError, type CodedEntry } from "./catalogue.ts";
import { refusalAnswer, serverFault } from "./map.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** A not-found refusal's row that a test passes in (plan D44). */
const NOT_FOUND: CodedEntry = { code: 2000424, status: 404, shape: "upper", message: "Kan inte hitta bokföringsåret." };

const ROUTE: CompatibleRoute = compatibleRoute({
  method: "GET",
  path: "/3/companyinformation",
  operation: getCompany,
  refusals: { "test-not-found": NOT_FOUND },
  fieldProblems: { "/amount": { entry: CATALOGUE.notAFloat, field: "Amount" } },
  query: { names: [], others: "ignore" },
  input: () => ({ query: {}, body: undefined }),
  output: (company) => company,
});

/** A reporter that keeps what it was told. */
function reporter(): { readonly reports: { error: unknown; errorId: string | undefined }[]; readonly report: (error: unknown, errorId?: string) => void } {
  const reports: { error: unknown; errorId: string | undefined }[] = [];
  return { reports, report: (error, errorId) => reports.push({ error, errorId }) };
}

const SYSTEM_EXCEPTION = compatibleError(CATALOGUE.systemException);

describe("refusalAnswer", () => {
  it.each<[string, Refusal, ReturnType<typeof compatibleError>]>([
    ["a missing scope", { kind: "scope-missing", scope: "companyinformation" }, compatibleError(CATALOGUE.scopeMissing)],
    ["a call that the person's role may not make (check point 15)", { kind: "permission-missing", permission: "company:read" }, compatibleError(CATALOGUE.scopeMissing)],
    ["a credential that names no actor, as the runner gives a handler's credential-ended", { kind: "authentication-required", challenge: "Bearer" }, compatibleError(UNAUTHORIZED)],
    [
      "a field problem at a pointer that the route maps, naming its established field",
      { kind: "invalid", problems: [fieldIssue("not-valid", "/amount", { value: "1.23456" }), fieldIssue("unknown-parameter", "/foo", { value: "bar" })] },
      compatibleError(CATALOGUE.notAFloat, { field: "Amount" }),
    ],
    [
      "a rule's refusal whose code the route names",
      { kind: "rule", refusal: { code: "test-not-found", detail: message("problem.sign-in-failed") } },
      compatibleError(NOT_FOUND),
    ],
  ])("maps %s to its row, and reports nothing", (_case, refusal, answer) => {
    const { reports, report } = reporter();
    expect(refusalAnswer(refusal, ROUTE, report)).toEqual(answer);
    expect(reports).toEqual([]);
  });

  it.each<[string, Refusal]>([
    ["a busy server", { kind: "server-busy", retryAfterSeconds: 1 }],
    ["BankID's failure, which no route of the compatible API reaches", { kind: "bankid-failed" }],
    ["BankID's maintenance, which no route of the compatible API reaches", { kind: "bankid-unavailable", retryAfterSeconds: 5 }],
    ["a rule's refusal whose code the route does not name", { kind: "rule", refusal: { code: "company-not-available", detail: message("problem.sign-in-failed") } }],
    ["a rule's code that only the prototype of the route's refusals holds", { kind: "rule", refusal: { code: "toString", detail: message("problem.sign-in-failed") } }],
    ["a field problem whose pointer the route does not map", { kind: "invalid", problems: [fieldIssue("unknown-parameter", "/foo", { value: "bar" })] }],
    ["a field problem below a pointer that the route maps", { kind: "invalid", problems: [fieldIssue("not-valid", "/amount/amount", { value: "1.234" })] }],
    ["a field problem at a pointer that only the prototype of the route's answers holds", { kind: "invalid", problems: [fieldIssue("not-valid", "toString", { value: "x" })] }],
    ["no field problem at all", { kind: "invalid", problems: [] }],
    ["a token's call of an operation that needs a browser session", { kind: "session-required" }],
    ["a credential that names no company", { kind: "company-required" }],
    ["a key in use, which no compatible call has", { kind: "idempotency-key-in-use" }],
    ["a key reused", { kind: "idempotency-key-reused" }],
    ["an answer shown once", { kind: "answer-shown-once", answer: {} }],
    ["too many attempts", { kind: "too-many-attempts", retryAfterSeconds: 1 }],
    ["a kind it does not know", { kind: "a-new-kind" } as unknown as Refusal],
  ])("answers %s with 500 and 1000003, and reports it with a new error id that the answer does not hold", (_case, refusal) => {
    const { reports, report } = reporter();
    const answer = refusalAnswer(refusal, ROUTE, report);
    expect(answer).toEqual(SYSTEM_EXCEPTION);
    expect(reports).toHaveLength(1);
    const [told] = reports;
    expect(told?.errorId).toMatch(UUID);
    expect(told?.error).toBeInstanceOf(Error);
    expect((told?.error as Error).message).toContain("getCompany");
    expect(JSON.stringify(answer)).not.toContain(String(told?.errorId));
  });

  it("answers a rule's refusal on a route that names no code with 500 and 1000003", () => {
    const { reports, report } = reporter();
    const bare: CompatibleRoute = { method: ROUTE.method, path: ROUTE.path, operation: ROUTE.operation, query: ROUTE.query, input: ROUTE.input, output: ROUTE.output };
    expect(refusalAnswer({ kind: "rule", refusal: { code: "test-not-found", detail: message("problem.sign-in-failed") } }, bare, report)).toEqual(SYSTEM_EXCEPTION);
    expect(reports).toHaveLength(1);
  });

  it("answers a field problem on a route that names no field's answer with 500 and 1000003", () => {
    const { reports, report } = reporter();
    const bare: CompatibleRoute = { method: ROUTE.method, path: ROUTE.path, operation: ROUTE.operation, query: ROUTE.query, input: ROUTE.input, output: ROUTE.output };
    expect(refusalAnswer({ kind: "invalid", problems: [fieldIssue("not-valid", "/amount", { value: "1.23456" })] }, bare, report)).toEqual(SYSTEM_EXCEPTION);
    expect(reports).toHaveLength(1);
  });

  it("names the rule's code in the report of a code with no row", () => {
    const { reports, report } = reporter();
    refusalAnswer({ kind: "rule", refusal: { code: "company-not-available", detail: message("problem.sign-in-failed") } }, ROUTE, report);
    expect((reports[0]?.error as Error).message).toBe("The compatible route GET /3/companyinformation has no answer for the refusal company-not-available of getCompany.");
  });

  it("names the kind in the report of a refusal that a compatible call never meets", () => {
    const { reports, report } = reporter();
    refusalAnswer({ kind: "server-busy", retryAfterSeconds: 1 }, ROUTE, report);
    expect((reports[0]?.error as Error).message).toBe("The compatible route GET /3/companyinformation has no answer for the refusal server-busy of getCompany.");
  });
});

describe("the values of a refusal's message", () => {
  /** A row of a rule and a row of a field, each naming its values. */
  const TAKEN: CodedEntry = { code: 2001266, status: 400, shape: "lower", message: "Konto {number} existerar redan." };
  const USED: CodedEntry = { code: 2001251, status: 400, shape: "lower", message: { one: "{number}: {count} verifikation", other: "{number}: {count} verifikationer" } };

  const NAMING: CompatibleRoute = {
    ...ROUTE,
    refusals: {
      "test-taken": { entry: TAKEN, values: { number: ["number"] } },
      "test-used": { entry: USED, values: { number: ["accounts", 0, "number"], count: ["accounts", 0, "count"] } },
    },
    fieldProblems: {
      "/name": { field: "Name", texts: { "too-long-characters": CATALOGUE.valueTooLong, "control-character": CATALOGUE.riskyCharacters } },
      "/rows/0/name": { field: "Name", entry: CATALOGUE.badCharacters },
    },
  };

  function rule(code: string, data?: Readonly<Record<string, JsonValue>>): Refusal {
    return { kind: "rule", refusal: { code, detail: message("problem.sign-in-failed"), ...(data === undefined ? {} : { data }) } };
  }

  function invalid(...problems: readonly FieldIssue[]): Refusal {
    return { kind: "invalid", problems };
  }

  it.each<[string, Refusal, ReturnType<typeof compatibleError>]>([
    ["a fact that is a number", rule("test-taken", { number: 1097 }), compatibleError(TAKEN, { number: "1097" })],
    ["a fact that is a text", rule("test-taken", { number: "0999" }), compatibleError(TAKEN, { number: "0999" })],
    ["facts inside a list", rule("test-used", { accounts: [{ number: 3097, count: 2 }] }), compatibleError(USED, { number: "3097", count: "2" })],
    ["a field's problem by its text", invalid(fieldIssue("too-long-characters", "/name", { maximum: 3, value: "Bank" })), compatibleError(CATALOGUE.valueTooLong, { value: "Bank" })],
    ["another text of the field", invalid(fieldIssue("control-character", "/name", { value: "a\tb" })), compatibleError(CATALOGUE.riskyCharacters)],
    ["a field inside a list, whose value the problem holds", invalid(fieldIssue("outer-space", "/rows/0/name", { value: " Bank" })), compatibleError(CATALOGUE.badCharacters, { value: " Bank" })],
    ["null, as the operation got it", invalid(fieldIssue("type", "/rows/0/name", { value: null })), compatibleError(CATALOGUE.badCharacters, { value: "null" })],
  ])("fills %s, and reports nothing", (_case, refusal, answer) => {
    const { reports, report } = reporter();
    expect(refusalAnswer(refusal, NAMING, report)).toEqual(answer);
    expect(reports).toEqual([]);
  });

  it.each<[string, Refusal, string]>([
    ["no facts at all", rule("test-taken"), "2001266 needs the value number"],
    ["facts without the one that the message names", rule("test-taken", { code: "R1" }), "2001266 needs the value number"],
    ["a fact that only the prototype of the facts holds", rule("test-taken", Object.create({ number: 1097 }) as Readonly<Record<string, JsonValue>>), "2001266 needs the value number"],
    ["a fact that is neither a number nor a text", rule("test-taken", { number: [1097] }), "2001266 needs the value number"],
    ["an empty list of facts", rule("test-used", { accounts: [] }), "2001251 needs the value number"],
    ["a list whose entry has no count", rule("test-used", { accounts: [{ number: 3097 }] }), "2001251 needs the value count"],
    ["a field's problem that holds no value", invalid(fieldIssue("outer-space", "/rows/0/name")), "2000359 needs the value value"],
  ])("throws for %s: a fault of the server", (_case, refusal, told) => {
    expect(() => refusalAnswer(refusal, NAMING, () => undefined)).toThrow(`The message of ${told}, and the call gave none.`);
  });

  it("answers a text of the field that the route does not name, where it has no row for the others, with 500 and 1000003", () => {
    const { reports, report } = reporter();
    expect(refusalAnswer(invalid(fieldIssue("outer-space", "/name", { value: " Bank" })), NAMING, report)).toEqual(SYSTEM_EXCEPTION);
    expect(reports).toHaveLength(1);
  });

  it("names the value that the operation refused, also when the body holds another in a field of the same name", () => {
    const refusal = invalid(fieldIssue("outer-space", "/rows/0/name", { value: " Bank" }));
    const body = new Map([["Name", { kind: "value", value: "Kassa" }]] as const);
    expect(refusalAnswer(refusal, NAMING, () => undefined, body)).toEqual(compatibleError(CATALOGUE.badCharacters, { value: " Bank" }));
  });

  it("never names the body's own field for a value inside a list that the problem does not hold: a fault of the server", () => {
    // The problem of a list, an object or a number that the reader kept as text holds no value.
    const refusal = invalid(fieldIssue("type", "/rows/0/name", { expected: "string" }));
    const body = new Map([["Name", { kind: "value", value: "Kassa" }]] as const);
    expect(() => refusalAnswer(refusal, NAMING, () => undefined, body)).toThrow("The message of 2000359 needs the value value, and the call gave none.");
  });

  it("names a value that is no JSON scalar as the body sent it: a number by its own text, a list and an object by their kind", () => {
    const rows: CompatibleRoute = { ...NAMING, fieldProblems: { "/name": { field: "Name", entry: CATALOGUE.badCharacters } } };
    const refusal = invalid(fieldIssue("type", "/name", { expected: "string" }));
    for (const [sent, named] of [
      [new JsonNumber("1.0"), "1.0"],
      [[1], "array"],
      [{ a: 1 }, "object"],
    ] as const) {
      expect(refusalAnswer(refusal, rows, () => undefined, new Map([["Name", { kind: "value", value: sent }]]))).toEqual(compatibleError(CATALOGUE.badCharacters, { value: named }));
    }
    // A field that the body cleared was sent no value of its own.
    expect(() => refusalAnswer(refusal, rows, () => undefined, new Map([["Name", { kind: "clear" }]]))).toThrow("2000359 needs the value value");
  });
});

describe("serverFault", () => {
  it("reports the error with a new error id, and answers 500 with 1000003 and no id", () => {
    const { reports, report } = reporter();
    const error = new Error("The test failed the handler.");
    const first = serverFault(report, error);
    const second = serverFault(report, error);
    expect(first).toEqual(SYSTEM_EXCEPTION);
    expect(second).toEqual(SYSTEM_EXCEPTION);
    expect(reports.map((told) => told.error)).toEqual([error, error]);
    expect(reports[0]?.errorId).toMatch(UUID);
    expect(reports[1]?.errorId).toMatch(UUID);
    expect(reports[0]?.errorId).not.toBe(reports[1]?.errorId);
  });
});
