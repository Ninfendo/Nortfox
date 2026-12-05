// SPDX-License-Identifier: AGPL-3.0-only

// Each code of the catalogue, given by a request through a test-only or a
// real endpoint on a real database, with its status, its shape and its
// message as the wire writes them (issue #14, W4; plan 2.4). A 404 and the
// 403 have capitalised keys, a 400 and the 500 lower-case ones, and the
// routing and path-id errors no wrapper. A code that the catalogue adds
// fails the last test here until a request gives it. The 404's shape comes
// from a test-only row with 2000424, a code seen live (plan D44). Part 4b
// of the slice adds the login's answers, which have no code of the
// catalogue.

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, bearer, buildTestApp, testResolver, tokenPrincipalOf, type AppPool } from "../../../../test/api.ts";
import { COMPATIBLE_TEST_REGISTRY, COMPATIBLE_TEST_ROUTES, FAILING_NUMBER, compatibleTestHandlers } from "../../../../test/compatible.ts";
import { freshDatabase, type TestDatabase } from "../../../../test/database.ts";
import { addCompany, addFiscalYear, someUser } from "../../../../test/ledger.ts";
import type { ServerApp } from "../../../app.ts";
import { CATALOGUE } from "./catalogue.ts";

/** The start of an escape, a backslash and u, so each expected escape below names its code unit in hex. */
const U = "\\u";

/** A request, and the answer it gets. */
interface Case {
  readonly method?: string;
  readonly path: string;
  /** The token: the reader's by default, none for null. */
  readonly token?: string | null;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly status: number;
  readonly text: string;
}

function lower(code: number, message: string, path: string, more: Omit<Case, "path" | "status" | "text"> = {}): Case {
  return { path, ...more, status: 400, text: `{"ErrorInformation":{"error":1,"message":"${message}","code":${String(code)}}}` };
}

const JSON_BODY = { "content-type": "application/json" };

/** The request that gives each code of the catalogue. */
const CASES: Readonly<Record<keyof typeof CATALOGUE, Case>> = {
  noSuchRoute: { path: "/3/nosuch", token: null, status: 400, text: '{"error":1,"message":"No such route.(method: GET, path: 3\\/nosuch)","code":2000764}' },
  idNotInteger: { path: "/3/testthings/abc", token: null, status: 400, text: `{"error":1,"message":"F${U}00e4ltet id ${U}00e4r inte ett heltal","code":2004968}` },
  unknownParameter: lower(2000588, "Ogiltig parameter i anropet.", "/3/testaccounts?foo=bar"),
  notAnInteger: lower(2002585, `V${U}00e4rdet m${U}00e5ste vara ett heltal (abc).`, "/3/testaccounts?limit=abc"),
  tooLarge: lower(2001357, `V${U}00e4rdet har ett f${U}00f6r stort v${U}00e4rde (9223372036854775807)`, "/3/testaccounts?offset=99999999999999999999"),
  badSortOrder: lower(2000866, "Felaktig sorteringsordning har angivits.", "/3/testaccounts?sortorder=asc"),
  badSortField: lower(2000865, `Ett felaktigt f${U}00e4lt f${U}00f6r sortering har anv${U}00e4nts.`, "/3/testaccounts?sortby=nosuch"),
  badFilter: lower(2000587, `Ett ogiltigt filter har anv${U}00e4nts.`, "/3/testaccounts?filter=nosuch"),
  pageNotFound: lower(2001889, "Angiven sida hittades ej (7).", "/3/testpagedaccounts?page=7"),
  badTimestamp: lower(2000734, `Ogiltig tidst${U}00e4mpel.`, "/3/testaccounts?lastmodified=2026-11-01T21:47"),
  badDate: lower(2000302, "Failed to format date. Not given in any of the valid formats.", "/3/testaccounts?lastmodified=2026-13-45"),
  yearNotNumeric: lower(2000647, `Endast numeriskt id ${U}00e4r till${U}00e5tet.`, "/3/testaccounts?financialyear=abc"),
  yearNotFound: lower(2000689, `Bokf${U}00f6rings${U}00e5ret existerar inte.`, "/3/testaccounts?financialyear=99"),
  internalError: lower(1000029, "Internal error", "/3/testaccounts?financialyear=12345678901"),
  yearDateForm: lower(2000690, `Felaktigt datumformat f${U}00f6r GET-parameter financialyeardate.`, "/3/testaccounts?financialyeardate=20260615"),
  noYearForDate: lower(2001415, `Inget bokf${U}00f6rings${U}00e5r existerar f${U}00f6r valt datum.`, "/3/testaccounts?financialyeardate=2099-01-01"),
  scopeMissing: lower(2000663, `Har inte beh${U}00f6righet f${U}00f6r scope.`, "/3/companyinformation", { token: "reader" }),
  noToken: { path: "/3/companyinformation", token: null, status: 403, text: '{"ErrorInformation":{"Error":1,"Message":"Kan inte logga in, access-token eller client-secret saknas.","Code":2000311}}' },
  noData: lower(2001392, "Ingen eller felaktig typ av data.", "/3/testthings", { method: "POST", headers: JSON_BODY, body: '{"Thing":{}}' }),
  unknownField: lower(2001399, `Felaktigt f${U}00e4ltnamn (Colour)`, "/3/testthings", { method: "POST", headers: JSON_BODY, body: '{"TestThing":{"Colour":"red"}}' }),
  notAFloat: lower(2000996, `F${U}00e4ltet ${U}00e4r av typen float. (Amount)`, "/3/testthings", { method: "POST", headers: JSON_BODY, body: '{"TestThing":{"Amount":"abc"}}' }),
  readOnlyOnCreate: lower(2000321, `F${U}00e4ltet Number ${U}00e4r endast l${U}00e4sbart.`, "/3/testthings", { method: "POST", headers: JSON_BODY, body: '{"TestThing":{"Number":1}}' }),
  readOnlyOnChange: lower(2000320, `F${U}00e4ltet Number ${U}00e4r endast l${U}00e4sbart.`, "/3/testthings/1", { method: "PUT", headers: JSON_BODY, body: '{"TestThing":{"Number":1}}' }),
  notJson: lower(2002115, "Error deserializing JSON: JSON_ERROR_SYNTAX", "/3/testthings", { method: "POST", headers: JSON_BODY, body: '{"TestThing":' }),
  invalidResponseType: lower(1000030, "Invalid response type", "/3/testaccounts", { headers: { accept: "application/xml" } }),
  invalidContentType: lower(1000031, "Invalid content type", "/3/testthings", { method: "POST", headers: { "content-type": "application/xml", "content-length": "2" }, body: "<a" }),
  systemException: { path: `/3/testthings/${String(FAILING_NUMBER)}`, status: 500, text: '{"ErrorInformation":{"error":1,"message":"System exception","code":1000003}}' },
};

describe("every code of the compatible catalogue", () => {
  let db: TestDatabase;
  let app: Client;
  let pool: AppPool;
  let server: ServerApp;
  const reports: unknown[] = [];

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    const who = someUser();
    const company = await addCompany(app, who);
    await addFiscalYear(app, company, { from: "2026-01-01", to: "2026-12-31" }, who);
    pool = appPool(db, 2);
    server = buildTestApp({
      database: pool.database,
      registry: COMPATIBLE_TEST_REGISTRY,
      handlers: compatibleTestHandlers(),
      compatibleRoutes: COMPATIBLE_TEST_ROUTES,
      report: (error) => reports.push(error),
      resolve: testResolver({
        reader: await tokenPrincipalOf(company, { scopes: ["bookkeeping"] }),
      }),
    });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  async function send(request: Omit<Case, "status" | "text">): Promise<{ status: number; type: string | null; text: string }> {
    const token = request.token === undefined ? "reader" : request.token;
    const headers = { ...(token === null ? {} : bearer(token)), ...request.headers };
    const answer = await server.hono.request(request.path, { method: request.method ?? "GET", headers, ...(request.body === undefined ? {} : { body: request.body }) });
    return { status: answer.status, type: answer.headers.get("content-type"), text: await answer.text() };
  }

  // Each test counts its own reports, so it holds in any order, and run alone.
  it.each(Object.entries(CASES))("gives %s through a request, with its status, its shape and its message, and reports the server's error alone", async (name, { status, text, ...request }) => {
    const before = reports.length;
    expect(await send(request)).toEqual({ status, type: "application/json", text });
    expect(reports.length - before).toBe(name === "systemException" ? 1 : 0);
  });

  it("gives the 401 of a token that names nothing, and reports nothing", async () => {
    const before = reports.length;
    expect(await send({ path: "/3/companyinformation", token: "unknown" })).toEqual({ status: 401, type: "application/json", text: '{"message":"unauthorized"}' });
    expect(reports.length).toBe(before);
  });

  it("gives a 404 capitalised, through the test-only row with 2000424, and reports nothing", async () => {
    const before = reports.length;
    expect(await send({ path: "/3/testthings/2" })).toEqual({
      status: 404,
      type: "application/json",
      text: `{"ErrorInformation":{"Error":1,"Message":"Kan inte hitta bokf${U}00f6rings${U}00e5ret.","Code":2000424}}`,
    });
    expect(reports.length).toBe(before);
  });

  it("gives each code by its row", () => {
    for (const [name, { text }] of Object.entries(CASES)) {
      expect(text, name).toContain(String(CATALOGUE[name as keyof typeof CATALOGUE].code));
    }
  });

  it("has a request for each code of the catalogue", () => {
    expect(Object.keys(CASES).sort()).toEqual(Object.keys(CATALOGUE).sort());
  });
});
