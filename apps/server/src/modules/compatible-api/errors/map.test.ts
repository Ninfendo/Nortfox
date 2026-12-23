// SPDX-License-Identifier: AGPL-3.0-only

// The compatible surface maps each refusal of the runner by its kind, code
// and data, never by its detail, which is a text of packages/i18n (plan 2.4,
// D8). A missing scope and a call that the person's role may not make get
// 2000663 (check point 15's default), a credential that names no actor the
// 401, and a rule's refusal the answer that the route names for its code.
// Anything else, a busy server too, is a fault of the server: 500 with
// 1000003, reported with a new error id, which the answer does not carry.

import { fieldIssue, getCompany } from "@nortfox/contract";
import { message } from "@nortfox/i18n";
import { describe, expect, it } from "vitest";
import type { Refusal } from "../../../api/operation.ts";
import { compatibleRoute, type CompatibleRoute } from "../route.ts";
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
