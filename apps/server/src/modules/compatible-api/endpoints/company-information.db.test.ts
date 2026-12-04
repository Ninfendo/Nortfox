// SPDX-License-Identifier: AGPL-3.0-only

// GET /3/companyinformation (issue #14, P1 and E1; plan 2.19): the company
// read of the compatible API calls getCompany, the same operation and the
// same handler as GET /v1/company, and answers in the established shape:
// {"CompanyInformation":{...}} with its eleven keys in their order,
// DatabaseNumber as a JSON number, the organisation number with its hyphen,
// and "" or null for each field that the company has not filled in.
// The company and its details are made up; the request comes with a test
// token of a real member, whose scope and permission let it read the
// company.

import { getCompany } from "@nortfox/contract";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, bearer, buildTestApp, testHandlers, testResolver, tokenPrincipalOf, type AppPool } from "../../../../test/api.ts";
import { freshDatabase, inTransaction, type TestDatabase } from "../../../../test/database.ts";
import { addCompanyWithOwner, someUser } from "../../../../test/ledger.ts";
import type { DataHandler } from "../../../api/operation.ts";
import type { ServerApp } from "../../../app.ts";
import { getCompanyHandler } from "../../companies/get-company.ts";

/** The start of an escape, a backslash and u, so each expected escape below names its code unit in hex. */
const U = "\\u";

/** The eleven keys of the established company read, in its order. */
const KEYS = ["Address", "City", "CountryCode", "DatabaseNumber", "CompanyName", "OrganizationNumber", "VisitAddress", "VisitCity", "VisitCountryCode", "VisitZipCode", "ZipCode"];

describe("GET /3/companyinformation", () => {
  let db: TestDatabase;
  let app: Client;
  let pool: AppPool;
  let server: ServerApp;
  /** The channel of each call of getCompany's handler, in order. */
  const ran: string[] = [];
  let empty: { id: string; number: number };
  let filled: { id: string; number: number };

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    const first = someUser();
    const second = someUser();
    const made = await addCompanyWithOwner(app, first);
    const other = await addCompanyWithOwner(app, second, { name: "Testbolaget Beta AB", organizationNumber: "599999-0129" });
    await inTransaction(app, { company: other.row.company_id, ...second, channel: "rest" }, () =>
      app.query(
        `UPDATE ledger.companies SET address = 'Storgatan 1', zip_code = '111 22', city = 'Stockholm', country_code = 'SE', visit_address = 'Lilla torget 3',
           visit_zip_code = '411 18', visit_city = 'Göteborg', visit_country_code = 'SE', phone = '070-174 06 13', email = 'info@example.com'
         WHERE company_id = $1`,
        [other.row.company_id],
      ),
    );
    empty = { id: made.row.company_id, number: made.row.database_number };
    filled = { id: other.row.company_id, number: other.row.database_number };
    const spied: DataHandler = {
      ...getCompanyHandler,
      run: (call, input) => {
        ran.push(call.context.channel);
        return getCompanyHandler.run(call, input);
      },
    };
    pool = appPool(db, 2);
    server = buildTestApp({
      database: pool.database,
      handlers: testHandlers().map((handler) => (handler.operation === getCompany ? spied : handler)),
      resolve: testResolver({
        empty: await tokenPrincipalOf(empty.id, { personId: first.actor, scopes: ["companyinformation"], permissions: ["company:read"] }),
        filled: await tokenPrincipalOf(filled.id, { personId: second.actor, scopes: ["companyinformation"], permissions: ["company:read"] }),
      }),
    });
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  async function read(token: string, path = "/3/companyinformation"): Promise<{ status: number; headers: [string, string][]; text: string }> {
    const response = await server.hono.request(path, { headers: bearer(token) });
    return { status: response.status, headers: [...response.headers], text: await response.text() };
  }

  it("answers a company with no address with its eleven keys in order, \"\" or null per field, as application/json with no charset and no-store", async () => {
    expect(await read("empty")).toEqual({
      status: 200,
      headers: [
        ["cache-control", "no-store"],
        ["content-type", "application/json"],
      ],
      text:
        '{"CompanyInformation":{"Address":"","City":"","CountryCode":null,' +
        `"DatabaseNumber":${String(empty.number)},"CompanyName":"Testbolaget Alfa AB","OrganizationNumber":"556000-0167",` +
        '"VisitAddress":null,"VisitCity":"","VisitCountryCode":null,"VisitZipCode":null,"ZipCode":null}}',
    });
  });

  it("answers each filled field, and leaves out the phone and the e-mail, which the established read does not have", async () => {
    expect((await read("filled")).text).toBe(
      '{"CompanyInformation":{"Address":"Storgatan 1","City":"Stockholm","CountryCode":"SE",' +
        `"DatabaseNumber":${String(filled.number)},"CompanyName":"Testbolaget Beta AB","OrganizationNumber":"599999-0129",` +
        `"VisitAddress":"Lilla torget 3","VisitCity":"G${U}00f6teborg","VisitCountryCode":"SE","VisitZipCode":"411 18","ZipCode":"111 22"}}`,
    );
  });

  it("gives DatabaseNumber, the tenant id, as a JSON number, and the keys in the established order", async () => {
    const body = JSON.parse((await read("empty")).text) as { CompanyInformation: Record<string, unknown> };
    expect(Object.keys(body)).toEqual(["CompanyInformation"]);
    expect(Object.keys(body.CompanyInformation)).toEqual(KEYS);
    expect(body.CompanyInformation["DatabaseNumber"]).toBe(empty.number);
    expect(typeof body.CompanyInformation["DatabaseNumber"]).toBe("number");
    expect(empty.number).toBeGreaterThan(0);
  });

  it("answers with a trailing slash as without it", async () => {
    expect(await read("empty", "/3/companyinformation/")).toEqual(await read("empty"));
  });

  describe("its query (Q1, plan D43): it checks limit, page, offset and lastmodified, and ignores every other name", () => {
    it("refuses limit=abc with 2002585, and lastmodified=abc with 2000734, as seen", async () => {
      expect(await read("empty", "/3/companyinformation?limit=abc")).toEqual({
        status: 400,
        headers: [
          ["cache-control", "no-store"],
          ["content-type", "application/json"],
        ],
        text: `{"ErrorInformation":{"error":1,"message":"V${U}00e4rdet m${U}00e5ste vara ett heltal (abc).","code":2002585}}`,
      });
      expect((await read("empty", "/3/companyinformation?lastmodified=abc")).text).toBe('{"ErrorInformation":{"error":1,"message":"Ogiltig tidst\\u00e4mpel.","code":2000734}}');
    });

    it.each([
      "limit=1",
      "page=-1",
      "foo=bar",
      "FinancialYear=1",
      "financialyear=99",
      "financialyear=abc",
      "financialyeardate=2026-06-15",
      "financialyeardate=2025-06-15",
      "financialyeardate=abc",
      "sortorder=asc",
    ])("gives the normal answer, byte for byte, for %s, as seen", async (search) => {
      expect(await read("empty", `/3/companyinformation?${search}`)).toEqual(await read("empty"));
    });
  });

  it("runs the same handler as GET /v1/company, through the channel compatible", async () => {
    ran.length = 0;
    await read("empty");
    const v1 = await server.hono.request("/v1/company", { headers: bearer("empty") });
    expect(v1.status).toBe(200);
    expect(ran).toEqual(["compatible", "rest"]);
  });
});
