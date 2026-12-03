// SPDX-License-Identifier: AGPL-3.0-only

// A 500's problem details carry an error id, and the server's report of the
// error holds the same id (issue #13; plan D17), so "Kopiera fel-ID" on a
// screen gives the operator what to look for in the log. The answer holds
// nothing else of the error, by REST and through MCP.

import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bearer, buildTestApp, callTool, mcpClient, principalOf, problemIn, testResolver, untouchedDatabase } from "../../test/api.ts";
import type { Principal } from "./context.ts";
import { reportSafely } from "./report.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const SECRET = "the secret detail of the failure";
const SWEDISH_FAILURE = "Servern misslyckades. Svaret innehåller ingenting om felet. Servern har loggat det under felets id, errorId.";
const ENGLISH_FAILURE = "The server failed. The answer holds nothing of the error. The server has logged it under the error's id, errorId.";
const TOKENS = { reader: await principalOf(randomUUID()), english: await principalOf(randomUUID(), { language: "en" }) };

interface Report {
  readonly error: unknown;
  readonly errorId: string | undefined;
}

function appReporting(reports: Report[], resolve = testResolver(TOKENS)) {
  return buildTestApp({ database: untouchedDatabase(), resolve, report: (error, errorId) => reports.push({ error, errorId }) });
}

/** The problem of a 500, after checking that it holds exactly the fields of an internal error and an id. */
function failure(answer: object): string {
  const problem = answer as Readonly<Record<string, unknown>>;
  expect(Object.keys(problem).sort()).toEqual(["code", "detail", "errorId", "status", "title", "type"]);
  expect(problem).toMatchObject({ type: "about:blank", title: "Internal Server Error", status: 500, code: "internal-error" });
  expect(problem["errorId"]).toMatch(UUID);
  expect(JSON.stringify(problem)).not.toContain("secret");
  return String(problem["errorId"]);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the error id of a 500", () => {
  it("is in the answer on /v1, and the report holds the same id", async () => {
    const reports: Report[] = [];
    const response = await appReporting(reports).hono.request("/v1/company", { headers: bearer("reader") });
    expect(response.status).toBe(500);
    const id = failure(await problemIn(response));
    expect(reports).toEqual([{ error: new Error("The database was asked to read, and this test must not touch it."), errorId: id }]);
  });

  it("is in the answer of an error that the app's own handler catches, such as a resolver that fails", async () => {
    const reports: Report[] = [];
    const response = await appReporting(reports, () => Promise.reject(new Error(SECRET))).hono.request("/v1/company", { headers: bearer("reader") });
    expect(response.status).toBe(500);
    const id = failure(await problemIn(response));
    expect(reports).toEqual([{ error: new Error(SECRET), errorId: id }]);
  });

  it("is in the answer through MCP, and the report holds the same id", async () => {
    const reports: Report[] = [];
    const client = await mcpClient(appReporting(reports), { token: "reader" });
    const answer = await callTool(client, "getCompany");
    expect(answer.isError).toBe(true);
    const id = failure(answer.structured as object);
    expect(reports.map((report) => report.errorId)).toEqual([id]);
    await client.close();
  });

  it("is a new id for each failure", async () => {
    const reports: Report[] = [];
    const app = appReporting(reports);
    const first = failure(await problemIn(await app.hono.request("/v1/company", { headers: bearer("reader") })));
    const second = failure(await problemIn(await app.hono.request("/v1/company", { headers: bearer("reader") })));
    expect(first).not.toBe(second);
    expect(reports.map((report) => report.errorId)).toEqual([first, second]);
  });

  it("comes with the detail in the person's language", async () => {
    const reports: Report[] = [];
    const app = appReporting(reports);
    const swedish = await problemIn(await app.hono.request("/v1/company", { headers: bearer("reader") }));
    const english = await problemIn(await app.hono.request("/v1/company", { headers: bearer("english") }));
    expect(swedish.detail).toBe(SWEDISH_FAILURE);
    expect(english.detail).toBe(ENGLISH_FAILURE);
  });

  it("comes in the person's language when authorize finds a fault in the person's principal", async () => {
    // A company access that the one membership function did not make: authorize throws, as it does through MCP.
    const plain = { ...TOKENS.english, company: { companyId: randomUUID(), permissions: new Set(["company:read"]) } } as unknown as Principal;
    const reports: Report[] = [];
    const response = await appReporting(reports, testResolver({ plain })).hono.request("/v1/company", { headers: bearer("plain") });
    expect(response.status).toBe(500);
    const problem = await problemIn(response);
    const id = failure(problem);
    expect(problem.detail).toBe(ENGLISH_FAILURE);
    expect(reports.map((report) => report.errorId)).toEqual([id]);
  });

  it("comes in the person's language from the app's own handler, once the person is known", async () => {
    // A principal that throws when the request's context is made from it, after authorize: only the app's own handler catches that.
    const trap = Object.defineProperty({ ...TOKENS.english }, "trap", {
      enumerable: true,
      get: () => {
        throw new Error(SECRET);
      },
    });
    const reports: Report[] = [];
    const response = await appReporting(reports, testResolver({ trap })).hono.request("/v1/company", { headers: bearer("trap") });
    expect(response.status).toBe(500);
    const problem = await problemIn(response);
    const id = failure(problem);
    expect(problem.detail).toBe(ENGLISH_FAILURE);
    expect(reports).toEqual([{ error: new Error(SECRET), errorId: id }]);
  });
});

describe("the safe report", () => {
  it("writes the error id beside the report, and no id when there is none", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const id = randomUUID();
    reportSafely(new Error("boom"), id);
    reportSafely(new Error("boom"));
    const [[withId], [withoutId]] = logged.mock.calls as unknown as [[string], [string]];
    expect(withId).toMatch(new RegExp(`^The server failed, error id ${id}: Error: boom\n`, "u"));
    expect(withoutId).toMatch(/^The server failed: Error: boom\n/u);
  });
});
