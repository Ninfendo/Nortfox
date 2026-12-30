// SPDX-License-Identifier: AGPL-3.0-only

import { CHALLENGES, PROBLEM_CODES, Problem, fieldIssue } from "@nortfox/contract";
import { message } from "@nortfox/i18n";
import { describe, expect, it } from "vitest";
import {
  browserOnly,
  crossSiteRequest,
  fieldProblemOf,
  internalError,
  languageOf,
  mcpAuthenticationRequired,
  serverFailed,
  textsOf,
  tooManyRequests,
  malformedJson,
  methodNotAllowed,
  notFound,
  originNotAllowed,
  payloadTooLarge,
  problemOf,
  unsupportedMediaType,
  type ProblemAnswer,
} from "./problem.ts";

/** A made-up error id. */
const ERROR_ID = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";

/** Every problem answer is application/problem+json, and no cache keeps it. */
/** The challenge of the session cookie, the one credential in this part. */
const CHALLENGE = CHALLENGES.sessionCookie;

const JSON_PROBLEM = { "Content-Type": "application/problem+json", "Cache-Control": "no-store" };

/** Every answer is problem details that the contract's schema takes, with a code it lists at its status. */
function expectProblem(answer: ProblemAnswer): void {
  expect(Problem.safeParse(answer.body).success, JSON.stringify(answer.body)).toBe(true);
  expect(answer.body.status).toBe(answer.status);
  expect(answer.body.type).toBe("about:blank");
  if (Object.hasOwn(PROBLEM_CODES, answer.body.code)) {
    expect(PROBLEM_CODES[answer.body.code as keyof typeof PROBLEM_CODES]).toBe(answer.status);
  }
}

describe("problemOf", () => {
  it("answers no actor with 401, the operation's challenge and authentication-required", () => {
    const answer = problemOf({ kind: "authentication-required", challenge: CHALLENGE }, "en");
    expectProblem(answer);
    expect(answer).toEqual({
      status: 401,
      headers: { ...JSON_PROBLEM, "WWW-Authenticate": CHALLENGE },
      body: {
        type: "about:blank",
        title: "Unauthorized",
        status: 401,
        detail: "The request names no actor. Sign in first: a browser sends its session cookie, and a program its token in the Authorization header.",
        code: "authentication-required",
      },
    });
  });

  it("answers a missing permission with 403, permission-missing and the permission", () => {
    const answer = problemOf({ kind: "permission-missing", permission: "company:read" }, "en");
    expectProblem(answer);
    expect(answer).toEqual({
      status: 403,
      headers: JSON_PROBLEM,
      body: {
        type: "about:blank",
        title: "Forbidden",
        status: 403,
        detail: "The actor lacks the permission company:read, which this operation needs.",
        code: "permission-missing",
        permission: "company:read",
      },
    });
  });

  it("answers a credential that names no company with 403 company-required, for an operation in the credential's company", () => {
    const answer = problemOf({ kind: "company-required" }, "en");
    expectProblem(answer);
    expect(answer).toEqual({
      status: 403,
      headers: JSON_PROBLEM,
      body: {
        type: "about:blank",
        title: "Forbidden",
        status: 403,
        detail: "The operation works in a company, and the request's credential names none. Choose a company first.",
        code: "company-required",
      },
    });
  });

  it("answers a token's call of an operation that needs a browser session with 403 session-required", () => {
    const answer = problemOf({ kind: "session-required" }, "en");
    expectProblem(answer);
    expect(answer).toEqual({
      status: 403,
      headers: JSON_PROBLEM,
      body: {
        type: "about:blank",
        title: "Forbidden",
        status: 403,
        detail: "The operation needs a browser session, and the request came with a token. Sign in with a browser to call it.",
        code: "session-required",
      },
    });
  });

  it("answers a token that lacks the operation's scope with 403 scope-missing and the scope", () => {
    const answer = problemOf({ kind: "scope-missing", scope: "companyinformation" }, "en");
    expectProblem(answer);
    expect(answer).toEqual({
      status: 403,
      headers: JSON_PROBLEM,
      body: {
        type: "about:blank",
        title: "Forbidden",
        status: 403,
        detail: "The token lacks the scope companyinformation, which this operation needs.",
        code: "scope-missing",
        scope: "companyinformation",
      },
    });
  });

  it("answers a repeat of a write whose answer held a secret with 409 answer-shown-once and the answer it kept, without the secret", () => {
    const kept = { id: "0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e", name: "Bokföringsexport", scopes: ["bookkeeping"] };
    const answer = problemOf({ kind: "answer-shown-once", answer: kept }, "en");
    expectProblem(answer);
    expect(answer).toEqual({
      status: 409,
      headers: JSON_PROBLEM,
      body: {
        type: "about:blank",
        title: "Conflict",
        status: 409,
        detail:
          "The first answer to this idempotency key held a secret, which is shown only once. answer gives the rest of it, such as the id of what it made. " +
          "If the secret is lost, end what it made and send the request again with a new key.",
        code: "answer-shown-once",
        answer: kept,
      },
    });
  });

  it("answers an invalid request with 400 and a field problem per issue, without the value received", () => {
    const answer = problemOf({
      kind: "invalid",
      problems: [
        fieldIssue("unknown-parameter", "/Limit", { value: "5" }),
        fieldIssue("type", "/limit", { expected: "number", value: "abc" }),
        fieldIssue("missing", "/name"),
      ],
    }, "en");
    expectProblem(answer);
    expect(answer).toEqual({
      status: 400,
      headers: JSON_PROBLEM,
      body: {
        type: "about:blank",
        title: "Bad Request",
        status: 400,
        detail: "The request does not fit the operation. Each field problem names its field.",
        code: "invalid-request",
        errors: [
          { code: "unknown-parameter", detail: "The field /Limit is not part of this operation.", pointer: "/Limit" },
          { code: "invalid-type", detail: "The field /limit must be a number.", pointer: "/limit", data: { expected: "number" } },
          { code: "missing-field", detail: "The field /name is missing.", pointer: "/name" },
        ],
      },
    });
  });

  it("names every field problem up to 100, and the first 100 of more", () => {
    const problems = Array.from({ length: 101 }, (_, index) => fieldIssue("unknown-field", `/x${String(index)}`));
    const named = (count: number): string[] | undefined =>
      problemOf({ kind: "invalid", problems: problems.slice(0, count) }, "en").body.errors?.map((error) => error.pointer);
    const pointers = problems.map((problem) => problem.pointer);
    expect(named(100)).toEqual(pointers.slice(0, 100));
    expect(named(101)).toEqual(pointers.slice(0, 100));
  });

  it("answers a rule's refusal with 422, its code, its pointer and its facts", () => {
    const answer = problemOf({
      kind: "rule",
      refusal: { code: "amount-not-positive", detail: message("field.more-than", { field: "/amount", exclusiveMinimum: "0.00" }), pointer: "/amount", data: { amount: "0.00" } },
    }, "en");
    expectProblem(answer);
    expect(answer).toEqual({
      status: 422,
      headers: JSON_PROBLEM,
      body: {
        type: "about:blank",
        title: "Unprocessable Content",
        status: 422,
        detail: "/amount must be more than 0.00.",
        code: "amount-not-positive",
        pointer: "/amount",
        data: { amount: "0.00" },
      },
    });
  });

  it("answers a key that a running request holds with 409 idempotency-key-in-use", () => {
    const answer = problemOf({ kind: "idempotency-key-in-use" }, "en");
    expectProblem(answer);
    expect(answer).toEqual({
      status: 409,
      headers: JSON_PROBLEM,
      body: {
        type: "about:blank",
        title: "Conflict",
        status: 409,
        detail: "Another request with this idempotency key is still running. Send the request again when it has ended.",
        code: "idempotency-key-in-use",
      },
    });
  });

  it("answers a key that belongs to another request with 422 idempotency-key-reused", () => {
    const answer = problemOf({ kind: "idempotency-key-reused" }, "en");
    expectProblem(answer);
    expect(answer).toEqual({
      status: 422,
      headers: JSON_PROBLEM,
      body: {
        type: "about:blank",
        title: "Unprocessable Content",
        status: 422,
        detail: "This idempotency key belongs to another request. A new request takes a new key.",
        code: "idempotency-key-reused",
      },
    });
  });

  it("answers too many attempts with 429 too-many-attempts and the seconds to wait in Retry-After", () => {
    const answer = problemOf({ kind: "too-many-attempts", retryAfterSeconds: 32 }, "en");
    expectProblem(answer);
    expect(answer).toEqual({
      status: 429,
      headers: { ...JSON_PROBLEM, "Retry-After": "32" },
      body: {
        type: "about:blank",
        title: "Too Many Requests",
        status: 429,
        detail: "Too many failed attempts. Wait the seconds that Retry-After gives before the next one.",
        code: "too-many-attempts",
      },
    });
  });

  it("answers a full queue of password checks with 503 server-busy and Retry-After", () => {
    const answer = problemOf({ kind: "server-busy", retryAfterSeconds: 1 }, "en");
    expectProblem(answer);
    expect(answer).toEqual({
      status: 503,
      headers: { ...JSON_PROBLEM, "Retry-After": "1" },
      body: {
        type: "about:blank",
        title: "Service Unavailable",
        status: 503,
        detail: "The server checks as many passwords as it can at once. Send the request again after the seconds that Retry-After gives.",
        code: "server-busy",
      },
    });
  });

  it("answers BankID's failure with 502 bankid-failed, and BankID's maintenance with 503 bankid-unavailable and Retry-After (slice 2f)", () => {
    const failed = problemOf({ kind: "bankid-failed" }, "en");
    expectProblem(failed);
    expect(failed).toEqual({
      status: 502,
      headers: JSON_PROBLEM,
      body: {
        type: "about:blank",
        title: "Bad Gateway",
        status: 502,
        detail: "The BankID order failed: BankID answered with an error, could not be reached, or answered in a form that the server cannot read. Start a new order.",
        code: "bankid-failed",
      },
    });
    const unavailable = problemOf({ kind: "bankid-unavailable", retryAfterSeconds: 5 }, "sv");
    expectProblem(unavailable);
    expect(unavailable).toEqual({
      status: 503,
      headers: { ...JSON_PROBLEM, "Retry-After": "5" },
      body: {
        type: "about:blank",
        title: "Service Unavailable",
        status: 503,
        detail: "BankID har underhåll just nu. Försök igen efter så många sekunder som Retry-After anger.",
        code: "bankid-unavailable",
      },
    });
  });

  it("leaves out a rule's pointer and facts when it has none", () => {
    const answer = problemOf({ kind: "rule", refusal: { code: "description-missing", detail: message("problem.description-missing"), data: {} } }, "en");
    expectProblem(answer);
    expect(answer.body).toEqual({
      type: "about:blank",
      title: "Unprocessable Content",
      status: 422,
      detail: "The description is missing.",
      code: "description-missing",
    });
    expect(problemOf({ kind: "rule", refusal: { code: "no-fiscal-year", detail: message("problem.no-fiscal-year") } }, "en").body).toEqual({
      type: "about:blank",
      title: "Unprocessable Content",
      status: 422,
      detail: "The date is in no fiscal year of the company.",
      code: "no-fiscal-year",
    });
  });
});

describe("fieldProblemOf", () => {
  it("keeps the code, the pointer and the facts, writes the detail from the text in the language, and leaves out the value", () => {
    expect(fieldProblemOf(fieldIssue("too-long-characters", "/a", { maximum: 200, value: "x" }), "en")).toEqual({
      code: "too-long",
      detail: "The field /a must be at most 200 characters long.",
      pointer: "/a",
      data: { maximum: 200 },
    });
    expect(fieldProblemOf(fieldIssue("unknown-field", ""), "en")).toEqual({ code: "unknown-field", detail: "The input is not part of this operation.", pointer: "" });
    expect(fieldProblemOf(fieldIssue("too-long-characters", "/a", { maximum: 1 }), "sv")).toEqual({
      code: "too-long",
      detail: "Fältet /a får vara högst 1 tecken långt.",
      pointer: "/a",
      data: { maximum: 1 },
    });
    expect(fieldProblemOf(fieldIssue("one-of", "/view", { allowed: ["short", "long"], value: "x" }), "sv").detail).toBe('Fältet /view måste vara ett av: "short", "long".');
    expect(fieldProblemOf(fieldIssue("type", "", { expected: "object" }), "sv").detail).toBe("Indata måste vara ett objekt.");
    expect(fieldProblemOf(fieldIssue("type", "/x", { expected: "date" }), "en").detail).toBe("The field /x must be date.");
    expect(fieldProblemOf(fieldIssue("at-most", "/x", { maximum: "9223372036854775807" }), "en").detail).toBe("The field /x must be at most 9223372036854775807.");
    expect(fieldProblemOf(fieldIssue("at-most", "/x", { maximum: null }), "en").detail).toBe("The field /x must be at most null.");
    // A fact that the issue lacks is written as null, never as a hole in the text.
    expect(fieldProblemOf(fieldIssue("at-most", "/x"), "en").detail).toBe("The field /x must be at most null.");
  });
});

describe("the answers of the surface itself", () => {
  it("answers an unknown path with 404 not-found", () => {
    const answer = notFound();
    expectProblem(answer);
    expect(answer).toEqual({
      status: 404,
      headers: JSON_PROBLEM,
      body: {
        type: "about:blank",
        title: "Not Found",
        status: 404,
        detail: "Ingen åtgärd har den här sökvägen. Sökvägar skiljer på stora och små bokstäver och slutar inte med ett snedstreck.",
        code: "not-found",
      },
    });
  });

  it("answers another method with 405 method-not-allowed and the methods in Allow", () => {
    const answer = methodNotAllowed(["GET", "HEAD"]);
    expectProblem(answer);
    expect(answer).toEqual({
      status: 405,
      headers: { ...JSON_PROBLEM, Allow: "GET, HEAD" },
      body: {
        type: "about:blank",
        title: "Method Not Allowed",
        status: 405,
        detail: "Sökvägen tar bara GET, HEAD.",
        code: "method-not-allowed",
      },
    });
  });

  it("answers a body that is not JSON with 400 malformed-json", () => {
    const answer = malformedJson("en");
    expectProblem(answer);
    expect(answer).toEqual({
      status: 400,
      headers: JSON_PROBLEM,
      body: { type: "about:blank", title: "Bad Request", status: 400, detail: "The body is not valid JSON in UTF-8.", code: "malformed-json" },
    });
  });

  it("answers a body over the limit with 413 payload-too-large", () => {
    const answer = payloadTooLarge("en");
    expectProblem(answer);
    expect(answer).toEqual({
      status: 413,
      headers: JSON_PROBLEM,
      body: { type: "about:blank", title: "Content Too Large", status: 413, detail: "The body is larger than 1 MiB.", code: "payload-too-large" },
    });
  });

  it("answers a body that is not application/json with 415 unsupported-media-type", () => {
    const answer = unsupportedMediaType("en");
    expectProblem(answer);
    expect(answer).toEqual({
      status: 415,
      headers: JSON_PROBLEM,
      body: {
        type: "about:blank",
        title: "Unsupported Media Type",
        status: 415,
        detail: "The body must be application/json.",
        code: "unsupported-media-type",
      },
    });
  });

  it("answers a request to /mcp from an origin that may not call it with 403 origin-not-allowed", () => {
    const answer = originNotAllowed();
    expectProblem(answer);
    expect(answer).toEqual({
      status: 403,
      headers: JSON_PROBLEM,
      body: {
        type: "about:blank",
        title: "Forbidden",
        status: 403,
        detail: "Huvudet Origin anger en webbplats som inte får anropa /mcp. Ett program som inte är en webbläsare skickar ingen Origin.",
        code: "origin-not-allowed",
      },
    });
  });

  it("answers an MCP call of an operation that serves the browser's session with 403 browser-only", () => {
    const answer = browserOnly("en");
    expectProblem(answer);
    expect(answer).toEqual({
      status: 403,
      headers: JSON_PROBLEM,
      body: {
        type: "about:blank",
        title: "Forbidden",
        status: 403,
        detail: "This operation serves the browser's sign-in. An MCP client signs in through OAuth.",
        code: "browser-only",
      },
    });
  });

  it("answers an error of the server with 500 internal-error, a fixed detail and the error's id", () => {
    const answer = internalError(ERROR_ID, "en");
    expectProblem(answer);
    expect(answer).toEqual({
      status: 500,
      headers: JSON_PROBLEM,
      body: {
        type: "about:blank",
        title: "Internal Server Error",
        status: 500,
        detail: "The server failed. The answer holds nothing of the error. The server has logged it under the error's id, errorId.",
        code: "internal-error",
        errorId: ERROR_ID,
      },
    });
  });
});

describe("the language of a problem", () => {
  it("is the person's, and Swedish when the request names none", () => {
    expect(languageOf({ language: "en" })).toBe("en");
    expect(languageOf({ language: "sv" })).toBe("sv");
    expect(languageOf(undefined)).toBe("sv");
    expect(textsOf("en").language).toBe("en");
  });

  it("writes the detail in the language, with the same title and code", () => {
    const swedish = problemOf({ kind: "permission-missing", permission: "company:read" }, "sv");
    const english = problemOf({ kind: "permission-missing", permission: "company:read" }, "en");
    expect(swedish.body).toEqual({ ...english.body, detail: "Aktören saknar behörigheten company:read, som den här åtgärden kräver." });
  });

  it("answers in Swedish where no person is known: the limit of an address, a request from another site, and /mcp without a token", () => {
    expect(tooManyRequests(3)).toEqual({
      status: 429,
      headers: { ...JSON_PROBLEM, "Retry-After": "3" },
      body: {
        type: "about:blank",
        title: "Too Many Requests",
        status: 429,
        detail: "För många begäranden från den här adressen. Vänta så många sekunder som Retry-After anger innan nästa.",
        code: "too-many-requests",
      },
    });
    // The bucket of a BankID sign-in's login cookie (slice 2f, the owner's answer 8) names the browser's sign-in, not the address.
    expect(tooManyRequests(1, "login-cookie").body.detail).toBe("För många begäranden för den här webbläsarens inloggning med BankID. Vänta så många sekunder som Retry-After anger innan nästa.");
    expect(crossSiteRequest().body.detail).toBe(
      "Begärans Origin är inte installationens egen webbplats. En webbläsares skrivning med sessionscookien, och en inloggning, kommer bara därifrån.",
    );
    const mcp = mcpAuthenticationRequired("Bearer x");
    expectProblem(mcp);
    expect(mcp.headers["WWW-Authenticate"]).toBe("Bearer x");
    expect(mcp.body.detail).toMatch(/^Begäran anger ingen aktör. En MCP-klient skickar/u);
  });
});

describe("serverFailed", () => {
  it("reports the error under a new id, and answers 500 with the same id", () => {
    const reported: { error: unknown; errorId: string | undefined }[] = [];
    const error = new Error("boom");
    const answer = serverFailed((failed, errorId) => reported.push({ error: failed, errorId }), error, "sv");
    expectProblem(answer);
    expect(answer.status).toBe(500);
    expect(reported).toEqual([{ error, errorId: answer.body.errorId }]);
    expect(answer.body.errorId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
    expect(answer.body.detail).toBe("Servern misslyckades. Svaret innehåller ingenting om felet. Servern har loggat det under felets id, errorId.");
  });
});
